import { describe, expect, it } from 'vitest';
import {
  buildGoogleAuthUrl,
  parseOAuthRedirectUrl,
  signInWithGoogle,
} from '../../src/background/oauth';
import { StorageLike } from '../../src/shared/storage';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, unknown>();
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (map.has(k)) out[k] = map.get(k);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) map.set(k, v);
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) map.delete(k);
    },
  };
}

describe('oauth', () => {
  it('builds a Google OAuth2 URL with Gmail scopes and state', () => {
    const url = buildGoogleAuthUrl({
      clientId: 'client-123.apps.googleusercontent.com',
      redirectUri: 'https://abc.extensions.allizom.org/',
      state: 'state-xyz',
    });

    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://accounts.google.com');
    expect(parsed.searchParams.get('client_id')).toBe('client-123.apps.googleusercontent.com');
    expect(parsed.searchParams.get('response_type')).toBe('token');
    expect(parsed.searchParams.get('state')).toBe('state-xyz');
    expect(parsed.searchParams.get('scope')).toContain('gmail.modify');
    expect(parsed.searchParams.get('scope')).toContain('gmail.settings.basic');
  });

  it('parses access token and verifies state', () => {
    const token = parseOAuthRedirectUrl(
      'https://abc.extensions.allizom.org/#access_token=ya29.test&expires_in=3600&state=s123',
      's123',
      1_000_000
    );
    expect(token.accessToken).toBe('ya29.test');
    expect(token.expiresAt).toBe(1_000_000 + 3540 * 1000);

    expect(() =>
      parseOAuthRedirectUrl(
        'https://abc.extensions.allizom.org/#access_token=ya29.test&state=wrong',
        's123'
      )
    ).toThrow(/state mismatch/i);
  });

  it('completes signInWithGoogle and stores token + profile email', async () => {
    const storage = createMemoryStorage();
    const token = await signInWithGoogle({
      clientId: 'cid',
      storage,
      identity: {
        getRedirectURL: () => 'https://ext.extensions.allizom.org/',
        launchWebAuthFlow: async ({ url }) => {
          const state = new URL(url).searchParams.get('state')!;
          return `https://ext.extensions.allizom.org/#access_token=tok_abc&expires_in=3600&state=${state}`;
        },
      },
      fetchProfileEmail: async () => 'alice@gmail.com',
    });

    expect(token.accessToken).toBe('tok_abc');
    expect(token.email).toBe('alice@gmail.com');
  });

  it('falls back to tabs.onUpdated if launchWebAuthFlow misses the redirect', async () => {
    const storage = createMemoryStorage();
    let tabListener: ((tabId: number, changeInfo: { url?: string }, tab: { url?: string }) => void) | null = null;
    let closedTabId: number | null = null;

    const token = await signInWithGoogle({
      clientId: 'cid',
      storage,
      identity: {
        getRedirectURL: () => 'https://ext.extensions.allizom.org/',
        launchWebAuthFlow: async ({ url }) => {
          const state = new URL(url).searchParams.get('state')!;
          // Simulate Firefox Fission missing the intercept and loading the redirect URL in a tab
          setTimeout(() => {
            tabListener?.(
              42,
              { url: `https://ext.extensions.allizom.org/#access_token=tok_fallback&expires_in=3600&state=${state}` },
              {}
            );
          }, 10);
          return new Promise(() => {}); // hangs until tab is closed
        },
      },
      tabs: {
        onUpdated: {
          addListener: (fn) => {
            tabListener = fn;
          },
          removeListener: () => {
            tabListener = null;
          },
        },
        remove: async (id) => {
          closedTabId = id;
        },
      },
    });

    expect(token.accessToken).toBe('tok_fallback');
    expect(closedTabId).toBe(42);
  });
});
