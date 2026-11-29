# Session Handoff (`SESSION_HANDOFF.md`)

A clean, self-contained handoff summary so you (or any future AI session) can resume this project immediately from another machine or conversation.

---

## 1. Repository & Current State

- **Repo:** `gemini-gmail-filters` (`main` branch)
- **What is built and working today:**
  1. **Production Firefox Manifest V3 Extension (`src/` → `dist/`):**
     - Gmail-native Material Design 3 Shadow DOM drawer (light & dark themes), OAuth2 via `browser.identity.launchWebAuthFlow` + Fission redirect fallback, Gmail REST API client with `429`/`403` retry backoff, exact-sender profiling (`src/background/sender-profiler.ts`), and Gemini (`gemini-3.8-flash`) structured JSON integration.
     - **2-tab live drawer:**
       - **New Rules:** analyzes unlabeled emails (`(has:nouserlabels OR label:"Unlabeled")`), defaults to **Inbox-first (`archive: false`)**, never uses Google automatic categories, supports **Refine proposals with Gemini**, and runs a **3-state Pre-Apply Coherence Check** (`coherent` / `needs_confirmation` / `incoherent`).
       - **Labels:** replaces the obsolete Refactor tab with **Change Label Logic**, **Auto-Describe All** (with explicit cross-label exceptions), single-label drafting, and visual **Rename Proposals (`Name ↔ Function`)** that rename labels in Gmail (`PATCH /labels/{id}`) and migrate descriptions + sender notes.
       - **Settings:** Gemini API & OAuth2 configuration + collapsible **AI Memory** inspector (saved per-sender notes, strictly hidden from **Labels**) + **Tag Unlabeled Mail** (`ENSURE_UNLABELED_RULE`) + **Align Existing Filters & Inbox (Dry Run)** safe wizard.
     - **Dual Persistence:** two-way sync between `browser.storage.local` and `mail.google.com` `window.localStorage` (`ggf_gmail_label_descriptions_v1` and `ggf_gmail_sender_notes_v1`).
     - **Default `Unlabeled` Visual Marker:** catch-all rule (`has:nouserlabels` → adds `Unlabeled` in Inbox) so uncategorized mail is visible at a glance; automatically stripped whenever a real label rule is applied, and never treated as a semantic category during analysis or `Auto-Describe All`.
  2. **Reimagined Self-Narrating Prototype (`app-v2/`):**
     - Standalone interactive prototype demonstrating the **two-surface architecture** approved in this session:
       - **Main Extension Page (`Gemini Label Studio`):** 4-chapter guided journey (**1. Start & Safety** → **2. Your Labels** → **3. Organize Mail** → **4. AI Memory & Sync**).
       - **In-Gmail Companion (`Gmail Companion Pill + Mini-Popover`):** top-header pill in Gmail with contextual open-email detection (new sender / known sender / divergence), new classifiable sender notifications, pending proposal/divergence alerts, Micro-Pulse status bar, and Quiet Mode toggle.
  3. **Canonical Documentation (Repo Root):**
     - [DESIGN.md](./DESIGN.md) — Core mental model, Inbox-first philosophy, human-in-the-loop rules, and two-surface UI architecture.
     - [SOFTWARE_LOGIC.md](./SOFTWARE_LOGIC.md) — Complete technical flows, storage contracts, Firefox MV3 invariants, and API logic.
     - [USER_STORIES.md](./USER_STORIES.md) — End-to-end user stories and acceptance criteria across 5 epics.

---

## 2. Locked Product Decisions (Do Not Contradict)

1. **Labels are Semantic Contracts (`Name ↔ Function`); Filters are Invisible Enforcement:** users think in Labels and how mail is categorized, never raw filter syntax.
2. **Inbox as Main Feed (`archive = false` by default):** emails stay in Inbox with their label; **Skip Inbox** is used only when explicitly requested (e.g., `Promotions`, `Newsletters`). Never use Google automatic categories (`CATEGORY_*`).
3. **Human-in-the-Loop Always:** never mutate Gmail silently. Always show visual diffs/proposals first, run the 3-state coherence gate, and flag known-sender divergences.
4. **Strict UI Context Separation:** internal per-sender behavioral notes are never shown in **Labels**; they are inspectable via collapsible panels in **Settings / AI Memory**.
5. **Default `Unlabeled` Visual Marker:** tags uncategorized mail as `Unlabeled` (kept in Inbox) and removes `Unlabeled` automatically when a real label is applied.
6. **Reload Hygiene:** always check that the extension is idle (no active analysis/generation) before reloading `dist/` in Firefox.

---

## 3. Quick Commands to Resume Anywhere

```bash
# Install dependencies
npm install

# Full verification suite
npm run typecheck && npm run build && npm test && npx web-ext lint --source-dir dist

# Run Playwright E2E test
npm run test:e2e

# Preview the app-v2 two-surface prototype locally
python3 -m http.server 4173 --directory app-v2
# -> Open http://localhost:4173/ in Firefox
```

To load the real Firefox extension:
1. Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on...** → select `dist/manifest.json`.
2. Open Gmail, click **Label Rules**, and enter your own Gemini API key + Google OAuth Client ID in **Settings** (never commit credentials to Git).

---

## 4. Recommended Next Steps

1. **Promote `app-v2/` into the real Firefox MV3 extension:**
   - Wire **Gemini Label Studio** (`app-v2` 4-chapter guided UI) as the extension's full-tab main page (`studio.html` / `studio.js`) connected to the real `src/background/` OAuth2 + Gmail API + Gemini API handlers.
   - Replace the heavy in-Gmail drawer with the lightweight **Gmail Companion Pill + Mini-Popover** mounted in Gmail's top header bar, reading the open Gmail thread's sender from the DOM and deep-linking straight to the relevant Studio chapter.
2. **Run Safe Inbox Alignment on your Gmail account (if not done yet):**
   - In **Settings → AI Memory → Align Existing Filters & Inbox (Dry Run)**, click **Preview Alignment (Dry Run)** (with `Promotions, Newsletters` as Skip Inbox and `30` days restore), verify the exact list, and click **Confirm & Apply Alignment**.
   - Click **Tag Unlabeled Mail** in **Settings** to tag existing uncategorized inbox messages with `Unlabeled`.
