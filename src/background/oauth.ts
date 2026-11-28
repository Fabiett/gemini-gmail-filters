import { clearOAuthToken, loadOAuthToken, saveOAuthToken, StorageLike } from '../shared/storage';
import { OAuthTokenData } from '../shared/types';

export const GMAIL_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.settings.basic',
];

export interface IdentityLike {
  getRedirectURL(path?: string): string;
  launchWebAuthFlow(details: { url: string; interactive?: boolean }): Promise<string>;
}

function getBrowserIdentity(): IdentityLike {
  const g = globalThis as unknown as {
    browser?: { identity?: IdentityLike };
    chrome?: { identity?: IdentityLike };
  };
  const identity = g.browser?.identity ?? g.chrome?.identity;
  if (!identity) {
    throw new Error('Extension identity API is unavailable');
  }
  return identity;
}

export function getOAuthRedirectUri(identity: IdentityLike = getBrowserIdentity()): string {
  try {
    return identity.getRedirectURL();
  } catch {
    return 'https://<extension-id>.extensions.allizom.org/';
  }
}

export function generateOAuthState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  scopes?: string[];
  prompt?: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'token');
  url.searchParams.set('scope', (params.scopes ?? GMAIL_OAUTH_SCOPES).join(' '));
  url.searchParams.set('state', params.state);
  url.searchParams.set('include_granted_scopes', 'true');
  if (params.prompt) {
    url.searchParams.set('prompt', params.prompt);
  }
  return url.toString();
}

export function parseOAuthRedirectUrl(
  redirectResponseUrl: string,
  expectedState: string,
  nowMs: number = Date.now()
): OAuthTokenData {
  const parsed = new URL(redirectResponseUrl);
  const hash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash;
  const params = new URLSearchParams(hash);

  const error = params.get('error') ?? parsed.searchParams.get('error');
  if (error) {
    const desc = params.get('error_description') ?? parsed.searchParams.get('error_description');
    throw new Error(`Google OAuth error: ${error}${desc ? ` (${desc})` : ''}`);
  }

  const state = params.get('state');
  if (!state || state !== expectedState) {
    throw new Error('OAuth state mismatch. Please try signing in again.');
  }

  const accessToken = params.get('access_token');
  if (!accessToken) {
    throw new Error('Google OAuth did not return an access token.');
  }

  const expiresInSec = Number(params.get('expires_in') || '3600');
  const safeExpiresInSec = Number.isFinite(expiresInSec) && expiresInSec > 60 ? expiresInSec - 60 : 300;

  return {
    accessToken,
    expiresAt: nowMs + safeExpiresInSec * 1000,
  };
}

export async function getValidAccessToken(
  storage?: StorageLike,
  nowMs: number = Date.now()
): Promise<OAuthTokenData | null> {
  const token = await loadOAuthToken(storage);
  if (!token) return null;
  if (token.expiresAt <= nowMs) {
    await clearOAuthToken(storage);
    return null;
  }
  return token;
}

export interface TabsLike {
  onUpdated: {
    addListener(fn: (tabId: number, changeInfo: { url?: string }, tab: { url?: string }) => void): void;
    removeListener(fn: (tabId: number, changeInfo: { url?: string }, tab: { url?: string }) => void): void;
  };
  remove(tabId: number): Promise<void>;
}

function getBrowserTabs(): TabsLike | undefined {
  const g = globalThis as unknown as {
    browser?: { tabs?: TabsLike };
    chrome?: { tabs?: TabsLike };
  };
  return g.browser?.tabs ?? g.chrome?.tabs;
}

async function launchAuthFlowWithFallback(
  identity: IdentityLike,
  authUrl: string,
  redirectUri: string,
  tabs: TabsLike | undefined = getBrowserTabs()
): Promise<string> {
  if (!tabs?.onUpdated) {
    return identity.launchWebAuthFlow({ url: authUrl, interactive: true });
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      tabs.onUpdated.removeListener(onTabUpdated);
    };

    const onTabUpdated = (
      tabId: number,
      changeInfo: { url?: string },
      tab: { url?: string }
    ) => {
      const candidateUrl = changeInfo.url ?? tab?.url;
      if (!settled && candidateUrl && candidateUrl.startsWith(redirectUri)) {
        settled = true;
        cleanup();
        void tabs.remove(tabId).catch(() => {});
        resolve(candidateUrl);
      }
    };

    tabs.onUpdated.addListener(onTabUpdated);

    identity
      .launchWebAuthFlow({ url: authUrl, interactive: true })
      .then((callbackUrl) => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(callbackUrl);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      });
  });
}

export async function signInWithGoogle(params: {
  clientId: string;
  identity?: IdentityLike;
  storage?: StorageLike;
  tabs?: TabsLike;
  fetchProfileEmail?: (accessToken: string) => Promise<string | undefined>;
}): Promise<OAuthTokenData> {
  const clientId = params.clientId.trim();
  if (!clientId) {
    throw new Error('Please configure your Google OAuth Client ID in Settings first.');
  }

  const identity = params.identity ?? getBrowserIdentity();
  const redirectUri = identity.getRedirectURL();
  const state = generateOAuthState();
  const authUrl = buildGoogleAuthUrl({
    clientId,
    redirectUri,
    state,
    prompt: 'select_account',
  });

  const callbackUrl = await launchAuthFlowWithFallback(
    identity,
    authUrl,
    redirectUri,
    params.tabs
  );

  const tokenData = parseOAuthRedirectUrl(callbackUrl, state);

  if (params.fetchProfileEmail) {
    try {
      tokenData.email = await params.fetchProfileEmail(tokenData.accessToken);
    } catch {
      // Non-fatal: token is still valid even if profile lookup fails
    }
  }

  await saveOAuthToken(tokenData, params.storage);
  return tokenData;
}

export async function signOutFromGoogle(storage?: StorageLike): Promise<void> {
  await clearOAuthToken(storage);
}
