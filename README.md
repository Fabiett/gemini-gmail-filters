# Gemini Gmail Filters (Firefox Extension)

A Firefox Manifest V3 extension that integrates natively into Gmail's Material Design 3 UI (light & dark themes) and uses **Gemini** + the **Gmail API (OAuth2)** to understand your emails, generate labeling rules, refine proposals with natural-language prompts, and refactor existing labels and filters.

---

## Features

- **Gmail-Native Material 3 UI:**
  - Injects a **Label Rules** button directly into Gmail's top header bar (works across Gmail locales and window sizes).
  - Opens an isolated Shadow DOM right-side drawer that automatically adapts to Gmail's light and dark themes.
  - Material 3 indeterminate progress bar, pulsing Gemini sparkle, shimmer skeleton loaders, and floating overlay snackbar notifications.
- **Smart New-Rule Generation (`New Rules` tab):**
  - Analyzes up to **200 unlabeled emails by default** (configurable from **5 to 500**, using `has:nouserlabels` by default so already-organized mail isn't re-analyzed).
  - Resolves your existing Gmail user labels, existing filter rules (with label names and actions), and manually applied labels before calling Gemini (`gemini-3.8-flash` default) so proposals match your naming style and avoid duplicates.
  - Per-rule selection checkboxes + **Apply Selected (N)**, live **Existing / New** label badges, editable label names and actions, **Preview in Gmail**, and **Export XML** (`mailFilters.xml`).
  - **Refine proposals with Gemini:** Iteratively adjust, rename, merge, or drop proposed rules with a follow-up prompt without re-fetching emails.
- **Label & Filter Refactoring (`Refactor Labels` tab):**
  - Reviews your existing labels and filter rules and proposes selectable **Rename**, **Merge**, **Update Filter**, and **Delete Filter** actions executed directly through the Gmail API.

---

## Quick Start

### 1. Install & Build

```bash
npm install
npm run build
```

This bundles the Firefox Manifest V3 extension into `dist/`.

### 2. Load in Firefox

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on...** and select `dist/manifest.json`.
3. Open [Gmail](https://mail.google.com/) and click **Label Rules** in the top header bar.
4. Open **Settings** (gear icon) and copy the **Authorized Redirect URI** shown there (format: `https://<extension-hash>.extensions.allizom.org/`).

---

## Creating the Google OAuth 2.0 Client ID (Google Auth Platform)

The extension uses OAuth 2.0 (`browser.identity.launchWebAuthFlow`) to request a short-lived Gmail API access token directly in Firefox—no backend server or Client Secret is required.

### Step 1: Create a Google Cloud Project & Enable the Gmail API
1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Click the project selector at the top-left → **New Project** (e.g., `gemini-gmail-filters`) → **Create**, then select the new project.
3. Go to **APIs & Services → Library**, search for **Gmail API**, and click **Enable**.

### Step 2: Configure Google Auth Platform (OAuth Consent Screen)
1. In the left navigation menu, open **Google Auth Platform → Overview** (or **APIs & Services → OAuth consent screen**).
2. Click **Get Started** and complete the 4-step setup:
   - **App information:** Enter an app name (e.g., `Gemini Gmail Filters`) and select your Gmail address as **User support email**.
   - **Audience:** Select **External**.
   - **Contact information:** Enter your email address.
   - **Finish:** Accept the Google API Services User Data Policy and click **Create**.
3. Open **Google Auth Platform → Audience**:
   - Keep the publishing status in **Testing** (no Google app verification required for personal use).
   - Under **Test users**, click **+ Add users**, type your Gmail address, press **Enter** to add it as a chip, and click **Save**. Verify the counter updates to `1 test user`.

### Step 3: Create the OAuth 2.0 Client ID
1. Open **Google Auth Platform → Clients** (or **APIs & Services → Credentials → + Create Credentials → OAuth client ID**).
2. Set **Application type** to **Web application** and give it a name (e.g., `Firefox Extension`).
3. Under **Authorized redirect URIs**, click **+ Add URI** and paste the exact Redirect URI copied from the extension's **Settings** panel:
   ```text
   https://<your-extension-hash>.extensions.allizom.org/
   ```
   *(Include the trailing slash `/` exactly as displayed in Settings. Because `manifest.json` pins `browser_specific_settings.gecko.id`, this URI stays constant across reloads.)*
4. Click **Create** and copy the generated **Client ID** (`*.apps.googleusercontent.com`). You do **not** need the Client Secret.

### Step 4: Connect Gmail & Add Your Gemini API Key
1. Get a **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/apikey).
2. In Gmail, open **Label Rules → Settings**:
   - Paste your **Gemini API Key** and choose your model (`gemini-3.8-flash` default).
   - Paste your **Google OAuth Client ID**.
   - Click **Save Settings**, then click **Connect Gmail**.
3. On Google's consent screen:
   - Because your personal app is in **Testing** mode, Google shows an unverified-app warning. Click **Advanced → Go to ... (unsafe)** → **Continue** to grant the two requested scopes:
     - `https://www.googleapis.com/auth/gmail.modify` (read message metadata, manage labels, retroactively label matching emails)
     - `https://www.googleapis.com/auth/gmail.settings.basic` (list, create, and delete Gmail filters)
4. Once approved, the extension captures the OAuth access token automatically, closes the auth popup, and stores the token locally in `browser.storage.local` until expiry or **Disconnect Gmail**.

---

## Development & Testing

```bash
# Typecheck, build, run unit tests (Vitest), and run Firefox E2E tests (Playwright)
npm run test:all
```

Individual commands:
- `npm run typecheck` — TypeScript type checking (`tsc --noEmit`).
- `npm run build` / `npm run watch` — Bundle into `dist/` with `esbuild`.
- `npm test` — Run unit tests (rule utilities, OAuth flow, Gmail API client, Gemini client, Shadow DOM panel).
- `npm run test:e2e` — Run automated Playwright Firefox E2E tests against the Gmail Material 3 fixture.
- `npx web-ext lint --source-dir dist` — Validate the built extension against Mozilla's add-on linter.
- `npm run package` — Build a `.zip` package into `web-ext-artifacts/`.
