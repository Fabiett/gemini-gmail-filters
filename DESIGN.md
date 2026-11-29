# Design Philosophy & Software Logic (`DESIGN.md`)

This document is the canonical source of truth for the mental model, domain logic, and UI principles of **Gemini Gmail Filters**. Every new feature, AI prompt, and UI change must align with the rules defined here.

---

## 1. Core Mental Model

The software organizes Gmail around **meaning**, not raw filter syntax:

1. **Labels are Semantic Contracts (`Name ↔ Function`):**
   - Every user label represents a clear purpose defined by:
     - **Name:** directly correlated to what the label does. If a label's logic evolves and its name no longer reflects its function, Gemini proposes a rename.
     - **Description:** what kinds of emails/senders belong in the label and any special handling.
     - **Explicit Exceptions:** clear boundaries against overlapping sibling labels (e.g., *"TLDR tech newsletters do NOT go in `Dev` because they are handled by `Newsletters/TLDR`"*).
2. **Senders have Persistent Behavioral Profiles:**
   - Every exact sender address accumulates a concise behavioral description (what that address sends and why it maps to a given label).
   - When new emails arrive from a known sender, Gemini compares the new content against that sender's saved description:
     - If consistent → classify consistently.
     - If divergent → **flag the divergence**, propose a narrower criterion (e.g., by subject/keyword) or a different label, and ask for confirmation before updating the sender's saved description.
3. **Filters are an Invisible Enforcement Mechanism:**
   - **Gmail filters are only the technical mechanism used to enforce label criteria based on what each sender sends.**
   - Users should think in terms of **Labels** and **how emails are categorized**, not raw Gmail filter syntax or manual filter maintenance.

---

## 2. Inbox & Gmail Categories Philosophy

- **Inbox as Main Feed (`archive = false` by default):**
  - Emails stay in the Inbox with their visual label applied by default.
  - **Skip Inbox (`archive = true`)** is applied **only** when explicitly requested by the user or specified in a label's saved description.
- **No Google Automatic Categories:**
  - Never rely on or generate rules targeting Google's automatic categories (`category:promotions`, `category:updates`, `category:social`, `category:forums`, `CATEGORY_*`).
  - Strip automatic Google category labels when retroactively organizing emails.
- **Default `Unlabeled` Visual Marker:**
  - A default catch-all rule (`has:nouserlabels` → adds `Unlabeled`, kept in Inbox) makes uncategorized emails immediately visible at a glance in Gmail.
  - `Unlabeled` is a transient **status marker**, not a semantic category: analysis still includes `(has:nouserlabels OR label:"Unlabeled")`, `Auto-Describe All` ignores `Unlabeled`, and applying any real label automatically removes `Unlabeled`.

---

## 3. Human-in-the-Loop & Coherence Rules

The AI **never mutates Gmail silently**. Every state-changing action follows a proposal-first workflow:

1. **Visual Proposals First:**
   - Always show **visually what will change** (before → after diff, chips, badges) with the explanatory text underneath.
   - Allow inline editing (label name, toggles, description text) and selective approval before applying.
2. **Three-State Pre-Apply Coherence Gate:**
   - Before applying any operation to a label with a saved description, Gemini checks coherence against that description:
     - **`coherent`:** apply directly and leave the label description untouched.
     - **`needs_confirmation` (borderline):** pause and ask the user to confirm, optionally offering to update the label description.
     - **`incoherent` (conflict) or user rejection:** prompt the user to redirect Gemini toward a better sorting strategy.
3. **Rename Proposals on Logic Drift:**
   - Whenever label logic changes (via **Change Label Logic**, **Auto-Describe All**, or single-label editing) and a label's name diverges from its new purpose, Gemini proposes a rename (`suggestedNewName` + `renameReason`) shown as a visual diff. Accepting renames the label in Gmail (`PATCH /labels/{id}`) and migrates both its saved description and sender notes.

---

## 4. Persistence & Storage Contract

User-defined label descriptions and per-sender behavioral notes must stay safe and survive extension reloads:

- **Dual Storage with Two-Way Sync:**
  - Extension storage (`browser.storage.local`) **and** Gmail's own origin `window.localStorage` (`mail.google.com`):
    - Label descriptions: `ggf_gmail_label_descriptions_v1`
    - Per-sender notes: `ggf_gmail_sender_notes_v1`
  - On panel open, the newest `updatedAt` entry wins and syncs bidirectionally.
- **No Sensitive Data in Git:**
  - API keys, OAuth Client IDs, tokens, and personal email data live exclusively in browser storage and are never committed.

---

## 5. UI Architecture & Principles (Two-Surface Self-Narrating Model)

Every UI decision must reflect the mental model above across **two coordinated surfaces**:

1. **Main Extension Page — `Gemini Label Studio` (Full-Tab Guided Workspace):**
   - A self-narrating, 4-chapter guided journey rail that walks the user through every decision with clear explanations and contextual **Next Step** cues:
     - **Chapter 1 · Start & Safety:** guided setup (or zero-risk Interactive Sandbox), clearly stating the human-in-the-loop and Inbox-first guarantees.
     - **Chapter 2 · Your Labels:** manages label semantics — **Change Label Logic**, **Auto-Describe All**, visual rename diffs (`Name ↔ Function`), and label contract cards showing `Stays in Inbox` / `Skips Inbox` and explicit `Excludes:` boundaries. *Never clutter this chapter with internal sender-memory lists.*
     - **Chapter 3 · Organize Mail:** displays unlabeled senders as visual routing flows (`[Sender] → [Target Label] + [Inbox status]`), inline 3-state Coherence Shield, Known-Sender Divergence alerts, and conversational refinement.
     - **Chapter 4 · AI Memory & Sync:** holds API/OAuth settings, **collapsible, transparent panels** for inspecting saved per-sender notes and `localStorage` sync status, and the **Safe Dry-Run Inbox Alignment** wizard.
2. **In-Gmail Companion — `Gmail Companion Pill + Mini-Popover`:**
   - A lightweight, non-intrusive pill integrated into Gmail's top header bar (next to search/settings) that adapts to Gmail light/dark themes and opens a compact popover with 5 focused capabilities:
     1. **New classifiable senders badge** → deep-links directly to Studio Chapter 3 (*Organize Mail*).
     2. **Pending proposals & divergence notifications** → highlights borderline confirmations, sender divergences, or label rename suggestions with direct links to the decision.
     3. **Contextual open-email card** → inspects the currently open Gmail thread's sender (`Known sender → Label + note`, `Divergence detected`, or `New sender → Classify with Gemini`).
     4. **Micro-Pulse status bar** → one-line health summary (`N labels · M senders · Sync OK`) + **Open Studio** button.
     5. **Quiet Mode (Snooze) toggle** → silences header notification badges whenever the user wants distraction-free reading.
3. **Visual Integrity:**
   - Isolated styling adapting automatically to Gmail light and dark themes.
   - **Zero horizontal overflow** (`scrollWidth <= clientWidth` enforced across all cards, buttons, diffs, popovers, and loading states).
   - **Zero layout shift:** notifications render as floating overlay snackbars; scroll position is preserved across re-renders.

---

## 6. Development & Reload Workflow

- After every code change, run `npm run typecheck`, `npm run build`, `npm test`, and `npx web-ext lint --source-dir dist`.
- Before reloading the live Firefox extension (`dist/`), verify the extension is **idle** (no active analysis/generation in progress); only reload when idle so in-flight work is never interrupted.
