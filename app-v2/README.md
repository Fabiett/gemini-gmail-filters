# Gemini Label Studio (`app-v2`)

A reimagined, **self-narrating** standalone application built strictly from [DESIGN.md](../DESIGN.md), [SOFTWARE_LOGIC.md](../SOFTWARE_LOGIC.md), and [USER_STORIES.md](../USER_STORIES.md).

## Design Highlights
- **Two Live-Linked Surfaces (`Gmail + Companion` ↔ `Gemini Label Studio`):**
  - **Gmail + Companion:** realistic Gmail inbox & reader with an integrated top-header **Companion Pill + Mini-Popover** featuring contextual open-email detection (new sender / known sender / divergence), new classifiable sender notifications, pending proposal alerts, Micro-Pulse status bar, and Quiet Mode toggle.
  - **Guided 4-Chapter Journey Rail (`Gemini Label Studio`):** walks the user step by step (**1. Start & Safety** → **2. Your Labels** → **3. Organize Mail** → **4. AI Memory & Sync**) with live status pills and contextual "Next Step" prompts.
- **Visual Flows Instead of Filter Syntax:** Every proposal renders as `[Sender Avatar + exact@address] → [Target Label] + [Stays in Inbox / Skips Inbox]`.
- **Interactive Sandbox Mode:** Try every single workflow safely with zero risk to your real Gmail account — including **Rename Proposals** (`UniCa` → `Education`), the **3-state Coherence Shield** (`✓ Coherent`, `⚠ Borderline`, `✕ Conflict`), **Sender Divergence Detection**, **Conversational Refinement**, **AI Memory inspection**, and **Safe Dry-Run Inbox Alignment**.
- **Canonical `localStorage` Persistence:** Persists both `ggf_gmail_label_descriptions_v1` and `ggf_gmail_sender_notes_v1`.

## How to Open
Serve the folder locally (e.g. `npx serve app-v2` or `python3 -m http.server 4173 --directory app-v2`) and open `http://localhost:4173` in Firefox.
