# Gemini Gmail Filters (Firefox Extension)

A Firefox Manifest V3 extension that integrates natively into Gmail's Material Design 3 UI (light & dark themes) and uses **Gemini** + the **Gmail API (OAuth2)** to analyze your emails and automatically create Gmail labels and filter rules.

## Features

- **Gmail-native UI**: Injects a `Label Rules` button into Gmail's top bar and opens a Material 3 right-side panel (isolated in Shadow DOM) that automatically matches Gmail's light and dark themes.
- **Gemini-powered rule generation**: Uses Gemini structured JSON output (`gemini-2.5-flash` by default) to inspect recent emails alongside your existing labels and filters, avoiding duplicates and reusing your label taxonomy.
- **Direct Gmail API integration**:
  - Reads emails, labels, and filters via OAuth2 (`browser.identity.launchWebAuthFlow`).
  - Automatically creates missing labels (including nested labels like `Finance/Receipts`).
  - Creates Gmail filters directly and optionally applies them retroactively to existing matching emails.
  - One-click **Preview in Gmail** to see matching emails in Gmail search before applying, plus **Export XML** (`mailFilters.xml`) backup.

## Setup

### 1. Build the Extension

```bash
npm install
npm run build
```

This builds the Firefox extension into `dist/`.

### 2. Load in Firefox

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on...** and select `dist/manifest.json`.
3. Open [Gmail](https://mail.google.com/) and click **Label Rules** in the top bar.

### 3. Configure Google OAuth2 Client ID & Gemini API Key

1. In [Google Cloud Console](https://console.cloud.google.com/):
   - Create/select a project and enable the **Gmail API**.
   - Configure the OAuth consent screen and add yourself as a Test User.
   - Create an **OAuth 2.0 Client ID** of type **Web application**.
   - Copy the **Authorized Redirect URI** shown inside the extension's **Settings** panel (`https://<id>.extensions.allizom.org/`) and add it to **Authorized redirect URIs**.
2. Get a **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/apikey).
3. Paste both into the extension's **Settings** panel, click **Save Settings**, and click **Connect Gmail**.

## Testing

```bash
# Typecheck, build, run unit tests (Vitest), and run Firefox E2E tests (Playwright)
npm run test:all
```

Or run individually:
- `npm test` — Unit tests for Gmail API client, Gemini client, OAuth2 flow, rule utilities, and panel UI.
- `npm run test:e2e` — Automated Firefox browser E2E test against a Gmail Material 3 fixture.
- `npm run package` — Builds a signed-ready `.zip` artifact via `web-ext`.
