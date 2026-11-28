# Build Prompt: Gemini Gmail Filters (Firefox Extension)

Build a Firefox Manifest V3 extension (`gemini-gmail-filters`) that integrates natively into Gmail's web UI and uses the **Gmail API (OAuth2)** and **Gemini** to understand my emails, generate Gmail labeling rules, and refactor my existing label/filter setup.

---

## 1. Core Architecture & Tech Stack
- **Language & Build:** TypeScript (`strict: true`), bundled with `esbuild` into `dist/` (`background.js`, `content.js`, `popup.js`, `popup.html`, `manifest.json`, SVG icon).
- **Firefox Manifest V3 (`src/manifest.json`):**
  - Pin a fixed `browser_specific_settings.gecko.id` (e.g. `gemini-gmail-filters@local.dev`, `strict_min_version: "121.0"`) so the Firefox OAuth redirect URI stays stable across reloads.
  - Permissions: `storage`, `identity`, `tabs`.
  - Host permissions: `https://mail.google.com/*`, `https://gmail.googleapis.com/*`, `https://generativelanguage.googleapis.com/*`.
  - Content script runs on `https://mail.google.com/*` at `document_idle`.
  - Use safe DOM construction (`createElement`, `textContent`, `createElementNS`) — no unsafe `innerHTML` with untrusted data, and verify 0 errors/0 warnings with `web-ext lint`.

---

## 2. Gmail-Native Material Design 3 UI
- **Button Injection (`src/content/index.ts`):**
  - Mount a Gmail-native **Label Rules** pill button semantically inside Gmail's `64px` top header (`header[role="banner"]`, located via `form[role="search"]` / `a[href*="SignOutOptions"]` rather than obfuscated `gb_*` classes so it works in any Gmail language and window width).
  - Wait for `header[role="banner"]` via `MutationObserver` rather than overlaying a `position: fixed` fallback on top of the user's profile avatar.
  - Track the last detected theme so the `MutationObserver` never triggers an infinite style-mutation loop.
- **Right-Side Drawer Panel (`src/content/panel.ts`, `src/content/styles.ts`, `src/content/theme.ts`):**
  - Render inside an isolated Shadow DOM host (`400px` wide, flush below Gmail's `64px` header).
  - Automatically detect Gmail's Light and Dark themes from computed background luminance and apply authentic Gmail Material 3 tokens, typography (`"Google Sans", Roboto, Arial, sans-serif`), pill buttons, and chips.
  - **Tabs:** Two-tab strip below the header when signed in: **New Rules** and **Refactor Labels**, plus a Settings gear icon in the header.
  - **Loading states:** Gmail Material 3 indeterminate linear progress bar along the bottom edge of the header, pulsing 4-point Gemini sparkle inside the active button, and light/dark-aware shimmer skeleton cards (no generic CSS border spinner).
  - **Zero layout shift:** Preserve `.ggf-body.scrollTop` across re-renders, and render success/error notifications as floating bottom overlay snackbars (`position: absolute`) with a dismiss `×` button so popups never shift the UI.
  - **Compact controls once loaded:** Collapse the Email Scope / Instructions form into a single-row bar (`Scope` / `Re-analyze`) once rules are displayed so the refinement prompt, selection bar, and rule cards stay immediately visible above the fold.

---

## 3. Gmail API & OAuth2 Integration
- **OAuth2 (`src/background/oauth.ts`):**
  - Use `browser.identity.launchWebAuthFlow` with Google OAuth2 (`response_type=token`, CSRF `state` check, scopes `gmail.modify` and `gmail.settings.basic`) using a user-configured Google Cloud **Web application** Client ID and `browser.identity.getRedirectURL()` (displayed in Settings so the user can copy it into Google Cloud Console).
  - Race `launchWebAuthFlow` with a `browser.tabs.onUpdated` listener watching for `redirectUri` so if Firefox Fission misses intercepting the virtual `*.extensions.allizom.org` redirect, the extension still captures the token and closes the auth tab cleanly.
  - Cache token + expiry in `browser.storage.local` and clear on sign-out or HTTP `401`.
- **Gmail REST Client (`src/background/gmail-api.ts`):**
  - Wrap `globalThis.fetch` without a `this.` receiver (avoiding Firefox's `TypeError: 'fetch' called on an object that does not implement interface Window`).
  - Handle empty / `204 No Content` responses gracefully on list endpoints (`listLabels`, `listFilters`, `listRecentMessages`).
  - Support `nextPageToken` pagination up to 500 emails (default **200 emails**) with throttled metadata batches of 20 and live progress callbacks.
  - Support creating missing labels (case-insensitive reuse), creating filters, retroactive `batchModify`, and refactoring actions: `rename_label` (`PATCH /labels/{id}`), `merge_labels` (move messages + migrate filters + delete source label), `update_filter`, and `delete_filter`.
- **Firefox MV3 Keep-Alive (`src/shared/messaging.ts`, `src/background/index.ts`):**
  - Run long operations (`ANALYZE_EMAILS`, `REFINE_RULES`, `ANALYZE_REFACTOR`, batch apply) over a `browser.runtime.connect({ name: 'ggf-long-task' })` Port.
  - Send `{ type: 'KEEPALIVE' }` **from the content script to the background script every 10 seconds** so Firefox MV3's 30-second event-page idle timer resets and never disconnects mid-analysis, while streaming live progress text back to the UI.

---

## 4. Gemini Integration & User Workflows
- **Direct Gemini REST calls (`src/background/gemini-api.ts`):**
  - API key stored locally in `browser.storage.local`, default model `gemini-3.8-flash` (configurable in Settings with `gemini-3.8-pro`, etc.).
  - Use `responseMimeType: "application/json"` with strict `responseSchema` for deterministic structured outputs.
- **New Rules Workflow:**
  - **Skip already-labeled emails by default** (`has:nouserlabels` appended to the search query + client-side check) so analysis focuses on genuinely unorganized mail.
  - Before proposing rules, give Gemini the **complete list of existing user labels**, **all existing filter rules with label IDs resolved to human-readable label names and actions (`archive`, `markRead`, `star`, `neverSpam`)**, and any user labels already applied to emails — instructing it to match the user's naming style/language, reuse or nest under existing labels, and never duplicate existing filters.
  - Show an **Existing** vs **New** badge next to each rule's editable label input (updating live as edited), editable action toggles, criteria chips, sample matched subjects, **Preview in Gmail** (`#search/...`), **Export XML** (`mailFilters.xml`), per-rule checkboxes + `Select all / None`, **Create Filter**, and **Apply Selected (N)**.
  - Include a **Refine proposals with Gemini** prompt box above the rules so the user can iteratively adjust, rename, merge, or drop proposed rules in natural language without re-fetching emails.
- **Refactor Labels Workflow:**
  - Dedicated **Refactor Labels** tab where Gemini reviews existing user labels and filter rules (plus optional user goals) and proposes selectable `Rename`, `Merge`, `Update Filter`, and `Delete Filter` actions with individual and batch apply.

---

## 5. Self-Testing & Version Control
- **Unit Tests (Vitest + jsdom):** Cover rule utilities & XML export, OAuth URL/state/fallback handling, Gmail API client (metadata parsing, label reuse/creation, filter creation, retroactive labeling, label refactoring, 401 handling), Gemini prompt/refinement/schema parsing, and Shadow DOM panel interactions.
- **Automated Firefox E2E Tests (Playwright Firefox):** Test the built `dist/content.js` against a realistic Gmail Material 3 fixture (light & dark mode toggle, settings save, rule analysis, search preview, rule creation, batch apply).
- **Live Verification:** Test against a real signed-in Gmail session in official Mozilla Firefox (via `@mozilla/firefox-mcp` using a dedicated persistent profile) and verify zero console errors, proper header alignment, and end-to-end Gmail + Gemini execution.
- **GitHub Private Repo:** Initialize Git, commit clean history, and push to a private GitHub repository using `gh repo create --private`.
