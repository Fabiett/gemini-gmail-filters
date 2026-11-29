# User Stories (`USER_STORIES.md`)

This document captures the end-to-end user stories and acceptance criteria for **Gemini Gmail Filters**, aligned with [DESIGN.md](./DESIGN.md) and [SOFTWARE_LOGIC.md](./SOFTWARE_LOGIC.md).

---

## Primary Persona

**Gmail Power User** — Receives a mix of personal mail, university/work notices, financial statements, order tracking, developer alerts, newsletters, and promotions. Wants Gmail organized around clear, meaningful **labels** without manually writing Gmail filter syntax, without relying on Google's automatic categories, and without letting AI mutate their real inbox without explicit approval.

---

## Epic 1: Onboarding & Gmail-Native Integration

### US-1.1 — Two-Surface Experience: Guided Studio + Lightweight Gmail Companion
> **As a** Gmail user,  
> **I want** a full, self-narrating **Gemini Label Studio** page for guided setup and decisions, paired with a lightweight **Companion Pill + Mini-Popover** inside Gmail's top header bar,  
> **So that** I can read Gmail without clutter while still getting timely notifications and contextual actions right where I read my mail.

**Acceptance Criteria:**
- The **Gmail Companion Pill** mounts cleanly in Gmail's top header bar (next to search/settings), adapts automatically to light and dark mode, and never obscures Gmail's controls.
- Clicking the pill opens a compact **Mini-Popover** showing:
  1. **Contextual Open-Email Card:** identifies the currently open email's sender (`Known sender → Label + note` + *Change label logic*, `Divergence detected` + *Review in Studio*, or `New sender` + *Classify with Gemini*).
  2. **New Classifiable Senders** notification → opens Studio directly on **Chapter 3 (Organize Mail)**.
  3. **Pending Proposals & Divergences** notification → opens Studio directly on the relevant decision (**Chapter 2** or **Chapter 3**).
  4. **Micro-Pulse** status bar (`N labels · M senders · Sync OK`) + **Open Studio** button.
  5. **Quiet Mode** toggle to silence numeric/alert badges on the Gmail header pill whenever distraction-free reading is preferred.
- The main **Gemini Label Studio** page guides the user through 4 self-narrating chapters (**1. Start & Safety**, **2. Your Labels**, **3. Organize Mail**, **4. AI Memory & Sync**) with zero horizontal overflow (`scrollWidth <= clientWidth`).

### US-1.2 — Self-Contained Setup (Gemini + Gmail OAuth2)
> **As a** user,  
> **I want** to configure my Gemini API key and Google OAuth2 Client ID directly in **Settings** and connect my Gmail account with one click,  
> **So that** no external backend server is required and my credentials stay local in my browser.

**Acceptance Criteria:**
- **Settings** displays the extension's exact **Authorized Redirect URI** for easy copy-paste into Google Cloud Console.
- Clicking **Connect Gmail** completes OAuth2 sign-in and displays the connected email address in the drawer header.

---

## Epic 2: Organizing Unlabeled Emails (`New Rules`)

### US-2.1 — Analyze Unlabeled Emails with Exact-Sender Profiling
> **As a** user,  
> **I want** Gemini to scan my unlabeled emails (`has:nouserlabels`), study multiple emails per exact sender, and propose labeling rules that reuse my existing labels,  
> **So that** I get high-precision organization without duplicating existing rules or re-scanning already-labeled mail.

**Acceptance Criteria:**
- Default scope is `in:inbox` with `Skip already labeled emails (has:nouserlabels)` enabled and configurable email cap (5–500, default 200).
- Gemini receives existing user labels, existing filters, saved label descriptions, saved sender notes, and exact-sender profiles (up to 10 emails/sender with coherence rating).
- Proposed rules default to **keeping emails in the Inbox (`archive: false`)** unless the user or a label's description explicitly requests Skip Inbox.
- Proposed rules never use Google's automatic categories (`category:*` / `CATEGORY_*`).

### US-2.2 — Review, Preview, Edit, and Refine Proposals
> **As a** user,  
> **I want** to preview matching emails in Gmail, tweak label names or actions inline, or ask Gemini in plain language to refine the proposals before anything is applied,  
> **So that** I stay in full control without ever thinking about raw Gmail filter syntax.

**Acceptance Criteria:**
- Each proposal card shows clear visual criteria chips, an editable label input with live **Existing / New** badge, action toggles (`Skip Inbox`, `Mark read`, `Star`, `Never spam`), **Preview in Gmail**, and a selection checkbox.
- A follow-up **Refine proposals with Gemini** box updates all unapplied proposals conversationally without re-fetching emails.
- Users can apply individual rules, batch-apply selected rules (`Apply Selected (N)`), or export `mailFilters.xml`.
- Retroactive application strips Google automatic category labels (`CATEGORY_*`) from matched messages.

---

## Epic 3: Coherence Protection & Known-Sender Comparison

### US-3.1 — Pre-Apply Coherence Check Against Label Descriptions
> **As a** user,  
> **I want** Gemini to verify every proposed operation against my saved label descriptions before applying it,  
> **So that** rules never silently contradict what a label is supposed to do.

**Acceptance Criteria:**
- **Coherent:** applies immediately and leaves the label description untouched.
- **Borderline (`needs_confirmation`):** pauses and displays a confirmation box explaining the nuance, with an optional checkbox + preview to update the label description.
- **Conflicting (`incoherent`) or rejected by user:** opens a redirect prompt so the user can instruct Gemini how to sort the emails instead.

### US-3.2 — Compare New Emails from Known Senders Against Saved Sender Notes
> **As a** user,  
> **I want** the extension to silently remember a short description of what each sender sends,  
> **So that** future analyses recognize known senders and flag when a sender's new emails diverge from its previous behavior.

**Acceptance Criteria:**
- Every applied rule automatically saves per-sender behavioral notes (`sender → note`) in both `browser.storage.local` and Gmail's `window.localStorage` (`ggf_gmail_sender_notes_v1`).
- When a known sender appears in a future analysis with divergent content, Gemini flags the divergence and proposes narrower criteria (e.g., subject/keyword) or a different label.

---

## Epic 4: Semantic Label Management (`Labels`)

### US-4.1 — Auto-Describe All Labels with Cross-Label Exceptions
> **As a** user,  
> **I want** Gemini to generate a clear description for every one of my existing labels—explicitly noting exceptions against sibling labels,  
> **So that** boundaries between overlapping labels (e.g., `Dev` vs `Newsletters`) are unambiguous.

**Acceptance Criteria:**
- Clicking **Auto-Describe All** in the **Labels** tab generates selectable, inline-editable description proposals for every user label.
- Descriptions explicitly note cross-label exceptions (e.g., TLDR digests excluded from `Dev` because they belong in `Newsletters`).
- Nothing is saved until the user clicks **Accept & Save** or **Apply Selected (N)**.

### US-4.2 — Change Label Logic via Natural Language & Propose Label Renames
> **As a** user,  
> **I want** to describe how I want my labels' logic to change in plain language, and have Gemini propose renaming any label whose name no longer matches its function,  
> **So that** my label taxonomy evolves cleanly without an obsolete separate refactoring workflow.

**Acceptance Criteria:**
- The **Labels** tab features a **Change Label Logic** prompt card that updates affected label descriptions and sibling exceptions.
- Whenever a label's current name diverges from its actual purpose (`Name ↔ Function`), Gemini proposes `suggestedNewName` + `renameReason`.
- Rename proposals appear as a clear visual before → after diff (`Current label name` → `Suggested label name`) with an inline-editable **New name** field and a **Rename label in Gmail when saving** checkbox.
- Accepting renames the label in Gmail (`PATCH /labels/{id}`), migrates both its saved description and sender notes to the new name, and updates `localStorage`.

---

## Epic 5: Persistent AI Memory & Safe Inbox Alignment (`Settings`)

### US-5.1 — Safe Dual Persistence & Inspectable AI Memory
> **As a** user,  
> **I want** my label descriptions and per-sender notes safely backed up in Gmail's `localStorage` and inspectable in **Settings** without cluttering the **Labels** tab,  
> **So that** my AI context survives extension reloads and stays transparent yet out of the way.

**Acceptance Criteria:**
- Label descriptions (`ggf_gmail_label_descriptions_v1`) and sender notes (`ggf_gmail_sender_notes_v1`) sync bidirectionally between `browser.storage.local` and `mail.google.com` `window.localStorage` (newest timestamp wins).
- **Labels** never displays internal sender notes.
- **Settings** includes a collapsible **AI Memory → Inspect Saved Sender Notes** panel showing sync counts and saved sender notes grouped by label.

### US-5.2 — Safe Dry-Run Alignment of Existing Filters & Recent Inbox
> **As a** user testing on my real Gmail inbox,  
> **I want** a dry-run alignment tool in **Settings** that previews exact filter updates, recent archived emails to restore, and description updates before touching anything,  
> **So that** I can align my real inbox to my Inbox-first rules with zero risk of losing filters or flooding my inbox.

**Acceptance Criteria:**
- Users configure which labels should still **Skip Inbox** (default: `Promotions, Newsletters`) and how many days of archived labeled emails to restore (default: `30`, excluding skip-inbox labels, Trash, and Spam).
- **Preview Alignment (Dry Run)** makes zero mutations and lists every filter to update, email counts per label, and descriptions to rewrite.
- **Confirm & Apply Alignment** creates each updated filter *before* deleting the old filter, restores matching recent emails to `INBOX`, and syncs updated descriptions.
