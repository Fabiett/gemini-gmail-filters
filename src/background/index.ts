import { loadSettings, saveSettings } from '../shared/storage';
import {
  AnalysisResult,
  ApplyRefactorResult,
  ApplyRuleResult,
  AuthStatus,
  ExtensionMessage,
  ExtensionResponse,
  RefactorAnalysisResult,
} from '../shared/types';
import {
  generateLabelingRules,
  generateRefactorSuggestions,
  refineLabelingRules,
} from './gemini-api';
import { GmailApiClient, GmailAuthError } from './gmail-api';
import {
  getOAuthRedirectUri,
  getValidAccessToken,
  signInWithGoogle,
  signOutFromGoogle,
} from './oauth';

async function getAuthStatus(): Promise<AuthStatus> {
  const [settings, token] = await Promise.all([loadSettings(), getValidAccessToken()]);
  return {
    signedIn: Boolean(token),
    email: token?.email,
    expiresAt: token?.expiresAt,
    redirectUri: getOAuthRedirectUri(),
    hasClientId: Boolean(settings.googleClientId),
    hasGeminiKey: Boolean(settings.geminiApiKey),
  };
}

async function handleMessage(
  message: ExtensionMessage,
  onProgress?: (text: string) => void
): Promise<unknown> {
  switch (message.type) {
    case 'GET_SETTINGS': {
      return loadSettings();
    }

    case 'SAVE_SETTINGS': {
      return saveSettings(message.settings);
    }

    case 'GET_AUTH_STATUS': {
      return getAuthStatus();
    }

    case 'SIGN_IN': {
      const settings = await loadSettings();
      await signInWithGoogle({
        clientId: settings.googleClientId,
        fetchProfileEmail: async (accessToken) => {
          const client = new GmailApiClient(accessToken);
          const profile = await client.getProfile();
          return profile.emailAddress;
        },
      });
      return getAuthStatus();
    }

    case 'SIGN_OUT': {
      await signOutFromGoogle();
      return getAuthStatus();
    }

    case 'ANALYZE_EMAILS': {
      const settings = await loadSettings();
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      if (!settings.geminiApiKey) {
        throw new Error('Please add your Gemini API key in Settings first.');
      }

      const gmail = new GmailApiClient(token.accessToken);
      const maxEmails = message.options?.maxEmails ?? settings.maxEmailsToAnalyze;
      const skipLabeled = message.options?.skipLabeled !== false;
      const rawQuery = (message.options?.query ?? '').trim();
      const effectiveQuery =
        skipLabeled && !/\bhas:nouserlabels\b/i.test(rawQuery)
          ? `${rawQuery} has:nouserlabels`.trim()
          : rawQuery;

      try {
        onProgress?.('Reading labels, filters & unlabeled emails...');
        const [fetchedEmails, existingLabels, existingFilters] = await Promise.all([
          gmail.listRecentMessages(maxEmails, effectiveQuery, (fetched, total) => {
            onProgress?.(`Fetching unlabeled emails (${fetched}/${total})...`);
          }),
          gmail.listLabels(),
          gmail.listFilters(),
        ]);

        const userLabelIds = new Set(
          existingLabels.filter((l) => l.type === 'user').map((l) => l.id)
        );
        const emails = skipLabeled
          ? fetchedEmails.filter((e) => !e.labelIds.some((id) => userLabelIds.has(id)))
          : fetchedEmails;

        onProgress?.(`Asking Gemini to analyze ${emails.length} emails...`);
        const geminiResult = await generateLabelingRules({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          emails,
          existingLabels,
          existingFilters,
          customInstructions: message.options?.customInstructions ?? settings.customInstructions,
        });

        const userLabelNames = existingLabels
          .filter((l) => l.type === 'user')
          .map((l) => l.name);

        const result: AnalysisResult = {
          analyzedCount: emails.length,
          existingLabelCount: userLabelNames.length,
          existingFilterCount: existingFilters.length,
          existingLabelNames: userLabelNames,
          rules: geminiResult.rules,
          summary: geminiResult.summary,
        };
        return result;
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'REFINE_RULES': {
      const settings = await loadSettings();
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      if (!settings.geminiApiKey) {
        throw new Error('Please add your Gemini API key in Settings first.');
      }

      const gmail = new GmailApiClient(token.accessToken);
      try {
        onProgress?.('Refining proposed rules with Gemini...');
        const [existingLabels, existingFilters] = await Promise.all([
          gmail.listLabels(),
          gmail.listFilters(),
        ]);

        const refined = await refineLabelingRules({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          currentRules: message.currentRules,
          refinementPrompt: message.refinementPrompt,
          existingLabels,
          existingFilters,
        });

        return {
          summary: refined.summary,
          rules: refined.rules,
          existingLabelNames: existingLabels
            .filter((l) => l.type === 'user')
            .map((l) => l.name),
          existingLabelCount: existingLabels.filter((l) => l.type === 'user').length,
          existingFilterCount: existingFilters.length,
        };
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'ANALYZE_REFACTOR': {
      const settings = await loadSettings();
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      if (!settings.geminiApiKey) {
        throw new Error('Please add your Gemini API key in Settings first.');
      }

      const gmail = new GmailApiClient(token.accessToken);
      try {
        onProgress?.('Reading existing labels & filters...');
        const [existingLabels, existingFilters] = await Promise.all([
          gmail.listLabels(),
          gmail.listFilters(),
        ]);

        onProgress?.('Asking Gemini for label refactoring ideas...');
        const refactor = await generateRefactorSuggestions({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          existingLabels,
          existingFilters,
          customInstructions: message.customInstructions,
        });

        const result: RefactorAnalysisResult = {
          existingLabelCount: existingLabels.filter((l) => l.type === 'user').length,
          existingFilterCount: existingFilters.length,
          summary: refactor.summary,
          actions: refactor.actions,
        };
        return result;
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'APPLY_REFACTOR_ACTION': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      const gmail = new GmailApiClient(token.accessToken);
      try {
        return await gmail.applyRefactorAction(message.action);
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'APPLY_REFACTOR_BATCH': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      const gmail = new GmailApiClient(token.accessToken);
      try {
        const [existingLabels, existingFilters] = await Promise.all([
          gmail.listLabels(),
          gmail.listFilters(),
        ]);
        const results: ApplyRefactorResult[] = [];
        for (const action of message.actions) {
          const res = await gmail.applyRefactorAction(action, existingLabels, existingFilters);
          results.push(res);
        }
        return results;
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'APPLY_RULE': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }

      const gmail = new GmailApiClient(token.accessToken);
      try {
        return await gmail.applyRule(message.rule, {
          applyRetroactively: Boolean(message.applyRetroactively),
        });
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'APPLY_RULES_BATCH': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }

      const gmail = new GmailApiClient(token.accessToken);
      try {
        const existingLabels = await gmail.listLabels();
        const results: ApplyRuleResult[] = [];
        for (const rule of message.rules) {
          const res = await gmail.applyRule(rule, {
            applyRetroactively: Boolean(message.applyRetroactively),
            existingLabels,
          });
          if (res.labelCreated) {
            existingLabels.push({ id: res.labelId, name: res.labelName, type: 'user' });
          }
          results.push(res);
        }
        return results;
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    default: {
      throw new Error(`Unknown message type: ${(message as { type?: string }).type}`);
    }
  }
}

interface RuntimePortLike {
  name: string;
  onMessage: { addListener: (fn: (msg: { type?: string; message?: ExtensionMessage }) => void) => void };
  onDisconnect: { addListener: (fn: () => void) => void };
  postMessage: (msg: unknown) => void;
}

const browserRuntime = (
  globalThis as unknown as {
    browser?: {
      runtime?: {
        onMessage?: { addListener: (fn: (msg: ExtensionMessage) => Promise<ExtensionResponse>) => void };
        onConnect?: { addListener: (fn: (port: RuntimePortLike) => void) => void };
      };
    };
    chrome?: {
      runtime?: {
        onMessage?: { addListener: (fn: (msg: ExtensionMessage, sender: unknown, sendResponse: (res: ExtensionResponse) => void) => boolean) => void };
        onConnect?: { addListener: (fn: (port: RuntimePortLike) => void) => void };
      };
    };
  }
);

function attachPortListener(onConnect?: { addListener: (fn: (port: RuntimePortLike) => void) => void }) {
  if (!onConnect) return;
  onConnect.addListener((port) => {
    if (port.name !== 'ggf-long-task') return;
    let disconnected = false;
    port.onDisconnect.addListener(() => {
      disconnected = true;
    });

    port.onMessage.addListener((payload: { type?: string; message?: ExtensionMessage }) => {
      if (payload?.type === 'KEEPALIVE' || !payload?.message) {
        return;
      }

      handleMessage(payload.message, (text) => {
        if (!disconnected) {
          try {
            port.postMessage({ type: 'PROGRESS', text });
          } catch {
            // Port closed
          }
        }
      })
        .then((data) => {
          if (!disconnected) {
            port.postMessage({ type: 'RESULT', ok: true, data });
          }
        })
        .catch((err) => {
          if (!disconnected) {
            port.postMessage({
              type: 'RESULT',
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        });
    });
  });
}

if (browserRuntime.browser?.runtime?.onMessage) {
  browserRuntime.browser.runtime.onMessage.addListener((message: ExtensionMessage) => {
    return handleMessage(message)
      .then((data): ExtensionResponse => ({ ok: true, data }))
      .catch((err): ExtensionResponse => ({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }));
  });
  attachPortListener(browserRuntime.browser.runtime.onConnect);
} else if (browserRuntime.chrome?.runtime?.onMessage) {
  browserRuntime.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    handleMessage(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  });
  attachPortListener(browserRuntime.chrome.runtime.onConnect);
}

export { handleMessage };
