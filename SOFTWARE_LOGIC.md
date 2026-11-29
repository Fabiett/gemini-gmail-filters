# Software Logic & Technical Specification (`SOFTWARE_LOGIC.md`)

This document describes the complete internal logic, data flows, AI pipelines, and invariants of **Gemini Gmail Filters**. For the guiding product philosophy, see [DESIGN.md](./DESIGN.md). For user-facing scenarios and acceptance criteria, see [USER_STORIES.md](./USER_STORIES.md).

---

## 1. High-Level Architecture

The extension is a **Firefox Manifest V3** add-on built with TypeScript and bundled via `esbuild` into `dist/`:

```
Gmail Web Page (mail.google.com)
 └── Content Script (src/content/index.ts, panel.ts, styles.ts, theme.ts)
      ├── Header Trigger Button (#ggf-gmail-toolbar-btn) mounted semantically in header[role="banner"]
      ├── Isolated Shadow DOM Drawer (#ggf-panel-host) with Material Design 3 (Light/Dark)
      └── Origin Backup Storage (window.localStorage on mail.google.com)
           ↕  runtime.sendMessage (fast ops) / runtime.connect('ggf-long-task') + 10s KEEPALIVE (long ops)
 Background Event Page (src/background/index.ts)
  ├── OAuth2 Manager (src/background/oauth.ts)          → Google OAuth2 (browser.identity.launchWebAuthFlow)
  ├── Gmail API Client (src/background/gmail-api.ts)    → Gmail REST API v1 (labels, messages, filters)
  ├── Sender Profiler (src/background/sender-profiler.ts) → Exact-sender grouping & coherence scoring
  ├── Gemini Client (src/background/gemini-api.ts)      → Gemini API (gemini-3.8-flash structured JSON)
  └── Extension Storage (src/shared/storage.ts)         → browser.storage.local
```

### Key Firefox MV3 Reliability Invariants
- **30-second event-page suspension protection:** Every multi-step Gmail/Gemini operation runs over a persistent port (`ggf-long-task`) with an **incoming** `{ type: 'KEEPALIVE' }` heartbeat sent from the content script every 10 seconds to reset Firefox's idle timer.
- **Fetch binding safety:** All network calls wrap `(input, init) => globalThis.fetch(input, init)` to avoid Firefox `Window.fetch` illegal invocation errors.
- **Quota & rate-limit resilience:** `GmailApiClient.request()` automatically retries HTTP `429` and rate-limit `403` responses using `Retry-After` or exponential backoff.

---

## 2. Domain Model & Data Entities

1. **User Label (`GmailLabel`):**
   - Represents a semantic category in Gmail (`type === 'user'`, supporting hierarchy via `Parent/Child`).
   - Paired with a saved **Label Description** (`LabelDescriptionsMap[labelName] = { description, updatedAt }`) specifying what belongs in the label, its Inbox handling, and explicit cross-label exceptions.
   - **Name ↔ Function invariant:** A label's name is directly correlated to its purpose; when its purpose changes, Gemini proposes a rename.
2. **Sender Profile & Behavioral Note (`SenderProfile`, `LabelSenderNotesMap`):**
   - Emails are grouped by **exact sender email address** (never collapsed to broad domains by default).
   - Each sender receives a local content-coherence score (`high` / `medium` / `low`) based on subject/snippet similarity across up to 10 sampled emails.
   - When rules are applied, Gemini's concise behavioral description for each sender is persisted under `LabelSenderNotesMap[labelName][senderEmail] = { note, updatedAt }`.
3. **Gmail Filter (`GmailFilter`):**
   - Treated strictly as the **technical enforcement layer** that applies label criteria based on what each sender sends.
   - Users interact with semantic proposals (visual chips, labels, toggles) rather than raw filter syntax.

---

## 3. End-to-End Workflows

### 3.1 Authentication (`SIGN_IN`, `SIGN_OUT`, `GET_AUTH_STATUS`)
- Uses OAuth 2.0 Implicit / Web Flow via `browser.identity.launchWebAuthFlow` requesting Gmail scopes (`gmail.readonly`, `gmail.labels`, `gmail.modify`, `gmail.settings.basic`).
- Races `launchWebAuthFlow` against a `browser.tabs.onUpdated` listener watching for the extension's `redirectUri` (handles Firefox Fission redirect edge cases and closes the auth tab cleanly).
- Stores the short-lived access token and expiration timestamp in `browser.storage.local` (`ggf_oauth_token`). Any HTTP `401` (`GmailAuthError`) clears the token cleanly.

### 3.2 Email Collection & Exact-Sender Profiling (`ANALYZE_EMAILS`)
1. Fetches existing user labels, existing filter rules (resolving label IDs to human names), saved label descriptions, and saved sender notes.
2. Queries Gmail messages using the user's scope (default `in:inbox`) plus `has:nouserlabels` (unless unchecked), skipping messages that already have any user label.
3. Caps collection at **10 emails per exact sender** during the initial scan so high-volume senders don't crowd out the sample.
4. For sparse senders (fewer than 5 emails in the scan), performs a paced backfill search (`from:<exact-address>`) up to 5 emails per sender (max 60 sparse senders, 2 senders/batch with pacing) to build an accurate behavioral profile.
5. Computes `buildSenderProfiles()` with coherence ratings (`high` / `medium` / `low`).

### 3.3 Rule Generation & Refinement (`ANALYZE_EMAILS`, `REFINE_RULES`)
1. Sends Gemini (`gemini-3.8-flash`, `temperature: 0.2`, strict `responseSchema` JSON):
   - Existing User Labels
   - Saved User Label Descriptions (strictly respected)
   - Saved Label Sender Notes (for comparing new emails from known senders)
   - Existing Filter Rules (resolved to label names, to prevent duplicates)
   - Sender Profiles (1–10 emails per exact sender)
   - Optional user instructions
2. **Core AI Rules:**
   - **Default `archive = false`:** Emails stay in the Inbox with their label applied; `archive = true` (Skip Inbox) is set *only* if explicitly requested by the user or by the target label's saved description.
   - **Zero Google auto-categories:** Never use `category:*` or `CATEGORY_*`.
   - **Exact-sender precision:** Prefer exact sender addresses for `high`/`medium` coherence; add subject/query keywords or skip for `low` coherence.
   - **Known-sender divergence check:** If a known sender sends content that diverges from its saved note, tighten criteria (subject/keywords) or route to a more fitting label instead of blindly reusing the old rule.
   - **Populate `senderNotes`:** Every proposed rule includes a 3–8 word behavioral note per exact sender.
3. **Conversational Refinement (`REFINE_RULES`):**
   - Takes only unapplied proposed rules + the user's follow-up prompt + existing labels/filters, returning an updated proposal list without re-fetching emails.

### 3.4 Three-State Pre-Apply Coherence Gate (`CHECK_LABEL_COHERENCE`)
Before creating a filter for a label that has a saved description:
1. Gemini compares the proposed operation against the label's saved description and sibling descriptions:
   - **`coherent`:** Proceed immediately; leave the saved description untouched.
   - **`needs_confirmation`:** Pause and show an inline confirmation card explaining why it is borderline, with an optional checkbox + preview to update the label description.
   - **`incoherent`:** Block immediate apply and prompt the user to redirect Gemini (which feeds directly into `REFINE_RULES`).
2. If the user rejects a `needs_confirmation` prompt, the same redirect flow opens so the user can steer Gemini.

### 3.5 Applying Rules (`APPLY_RULE`, `APPLY_RULES_BATCH`)
1. `ensureLabel(labelName)` finds an existing user label (case-insensitive) or creates it via `POST /labels`.
2. Creates the Gmail filter via `POST /settings/filters` with `addLabelIds` (`[labelId]` + optional `STARRED`) and `removeLabelIds` (optional `INBOX`, `UNREAD`, `SPAM`).
3. If **Also apply to existing matching emails** is checked, searches matching messages (up to 100) and calls `POST /messages/batchModify` to apply the label actions while stripping `CATEGORY_PROMOTIONS`, `CATEGORY_SOCIAL`, `CATEGORY_UPDATES`, and `CATEGORY_FORUMS`.
4. Persists `rule.senderNotes` into `browser.storage.local` and syncs them to `mail.google.com` `window.localStorage`.

### 3.6 Semantic Label Management (`Labels` Tab)
- **Change Label Logic (`CHANGE_LABEL_LOGIC`):** Accepts a natural-language prompt describing how label responsibilities should change; Gemini updates affected label descriptions and sibling cross-label exceptions, and proposes renames (`suggestedNewName` + `renameReason`) whenever a label's name diverges from its new purpose.
- **Auto-Describe All (`GENERATE_ALL_LABEL_DESCRIPTIONS`):** Inspects all existing user labels, filters, sender notes, and descriptions, proposing a boundary-aware description (with explicit sibling exceptions) and optional rename for every label.
- **Single-Label Description (`GENERATE_LABEL_DESCRIPTION`):** Generates a draft description (and optional rename proposal) for one chosen or new label.
- **Accepting a Rename (`RENAME_GMAIL_LABEL`):**
  1. Calls `PATCH /labels/{id}` via `GmailApiClient.renameLabelByName()`.
  2. Migrates both the saved `labelDescriptions[oldName]` and `labelNotes[oldName]` keys to `newName`.
  3. Syncs both maps to Gmail's `window.localStorage` and refreshes `userLabels`.

### 3.7 Safe Dry-Run Inbox & Filter Alignment (`Settings` Tab)
- **`PREVIEW_INBOX_ALIGNMENT` (Read-only):**
  - Compares every existing user-label filter's current `INBOX` removal flag against the user's `skipInboxLabels` list (default: `Promotions, Newsletters`).
  - Queries `-in:inbox -in:trash -in:spam newer_than:<days>d label:"<label>"` (excluding `skipInboxLabels`) to count recent archived messages that should return to Inbox.
  - Identifies saved label descriptions on non-skip labels that still mention *"skip the inbox"*.
- **`APPLY_INBOX_ALIGNMENT` (Explicit confirmation required):**
  - **Atomic-safe filter update:** For each filter needing a change, creates the replacement filter **first** (`POST /settings/filters`) and **only after success** deletes the old filter (`DELETE /settings/filters/{id}`).
  - Restores deduplicated message IDs to `INBOX` via `batchModify` (chunks of 500) while stripping Google automatic category labels.
  - Rewrites outdated *"skip the inbox"* phrasing in saved label descriptions and syncs to `localStorage`.

---

## 4. Dual Persistence & Bidirectional Sync

Both **Label Descriptions** and **Per-Sender Notes** are stored in two places:
1. Extension storage (`browser.storage.local`): `ggf_label_descriptions` and `ggf_label_notes`.
2. Gmail origin storage (`window.localStorage` on `https://mail.google.com`): `ggf_gmail_label_descriptions_v1` and `ggf_gmail_sender_notes_v1`.

On every panel open (`refreshState()`):
- Entries from both stores are merged using `updatedAt` (newest timestamp wins per label or per `(label, sender)`).
- The merged result is written back to `window.localStorage`, and any entries that were newer in `window.localStorage` (e.g., after an extension reinstall) are synced back into `browser.storage.local` via `SAVE_LABEL_DESCRIPTIONS_BATCH` / `SYNC_LABEL_NOTES`.

---

## 5. UI Layout, Two-Surface Coordination & Presentation Invariants

- **Two Coordinated Surfaces (sharing one canonical state & `localStorage`):**
  1. **Main Extension Page (`Gemini Label Studio`):** full-tab 4-chapter self-narrating workspace (**1. Start & Safety**, **2. Your Labels**, **3. Organize Mail**, **4. AI Memory & Sync**). Deep-linkable to any chapter from the Gmail Companion. *(Interactive prototype lives in `app-v2/`.)*
  2. **In-Gmail Companion (`Gmail Companion Pill + Mini-Popover`):** mounted in Gmail's top header bar; reads the currently open thread's sender + pending proposal/alert counts and offers:
     - New classifiable senders badge → opens Studio Chapter 3.
     - Pending proposals / sender divergence alerts → opens Studio Chapter 2 or 3.
     - Contextual open-email status (`Known sender → Label`, `Divergence detected`, or `New sender → Classify with Gemini`).
     - Micro-Pulse status bar (`N labels · M senders · Sync OK`) + `Open Studio`.
     - Quiet Mode (Snooze) toggle to silence header badges without disabling manual popover access.
- **Strict Context Separation:**
  - `Your Labels` never displays internal per-sender behavioral notes.
  - `AI Memory & Sync` houses the collapsible sender-notes inspector and the dry-run Inbox Alignment wizard.
- **Visual Diffs & Flows First:** Routing proposals render as `[Sender] → [Label] + [Inbox status]`; rename proposals and alignment previews render structured visual diffs with explanatory text underneath.
- **Zero Overflow & Zero Layout Shift:**
  - All containers, cards, popovers, and loading buttons enforce `min-width: 0; max-width: 100%; overflow: hidden` (`scrollWidth <= clientWidth`).
  - Success/error notifications render as floating overlay snackbars, and scroll position is preserved across re-renders.
