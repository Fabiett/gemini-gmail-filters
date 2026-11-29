import {
  deleteLabelDescription,
  loadLabelDescriptions,
  loadLabelNotes,
  loadSettings,
  saveLabelDescription,
  saveLabelDescriptionsBatch,
  saveLabelSenderNotes,
  saveSettings,
} from '../shared/storage';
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
  checkOperationCoherence,
  generateAllLabelDescriptions,
  generateLabelDescription,
  generateLabelingRules,
  generateRefactorSuggestions,
  refineLabelingRules,
  refineRefactorSuggestions,
} from './gemini-api';
import { GmailApiClient, GmailAuthError } from './gmail-api';
import {
  getOAuthRedirectUri,
  getValidAccessToken,
  signInWithGoogle,
  signOutFromGoogle,
} from './oauth';
import { buildSenderProfiles } from './sender-profiler';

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

    case 'GET_LABEL_NOTES': {
      return loadLabelNotes();
    }

    case 'GET_LABEL_DESCRIPTIONS': {
      return loadLabelDescriptions();
    }

    case 'SAVE_LABEL_DESCRIPTION': {
      return saveLabelDescription(message.labelName, message.description);
    }

    case 'SAVE_LABEL_DESCRIPTIONS_BATCH': {
      return saveLabelDescriptionsBatch(message.items);
    }

    case 'DELETE_LABEL_DESCRIPTION': {
      return deleteLabelDescription(message.labelName);
    }

    case 'GET_USER_LABELS': {
      const token = await getValidAccessToken();
      if (!token) {
        return [];
      }
      const gmail = new GmailApiClient(token.accessToken);
      try {
        const labels = await gmail.listLabels();
        return labels
          .filter((l) => l.type === 'user')
          .sort((a, b) => a.name.localeCompare(b.name));
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'GENERATE_LABEL_DESCRIPTION': {
      const settings = await loadSettings();
      if (!settings.geminiApiKey) {
        throw new Error('Please add your Gemini API key in Settings first.');
      }
      const token = await getValidAccessToken();
      let existingLabels: Awaited<ReturnType<GmailApiClient['listLabels']>> = [];
      let existingFilters: Awaited<ReturnType<GmailApiClient['listFilters']>> = [];
      if (token) {
        const gmail = new GmailApiClient(token.accessToken);
        try {
          [existingLabels, existingFilters] = await Promise.all([
            gmail.listLabels(),
            gmail.listFilters(),
          ]);
        } catch (err) {
          if (err instanceof GmailAuthError) {
            await signOutFromGoogle();
          }
          // Non-fatal: still generate description even if Gmail fetch fails
        }
      }
      const existingLabelDescriptions = await loadLabelDescriptions();
      onProgress?.(`Generating description for ${message.labelName}...`);
      return generateLabelDescription({
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel,
        labelName: message.labelName,
        userPrompt: message.userPrompt,
        existingLabels,
        existingFilters,
        existingLabelDescriptions,
      });
    }

    case 'GENERATE_ALL_LABEL_DESCRIPTIONS': {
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
        onProgress?.('Reading labels & filters...');
        const [existingLabels, existingFilters, existingLabelNotes, existingLabelDescriptions] =
          await Promise.all([
            gmail.listLabels(),
            gmail.listFilters(),
            loadLabelNotes(),
            loadLabelDescriptions(),
          ]);

        onProgress?.('Asking Gemini to describe all labels & exceptions...');
        return await generateAllLabelDescriptions({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          existingLabels,
          existingFilters,
          existingLabelNotes,
          existingLabelDescriptions,
        });
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'CHECK_LABEL_COHERENCE': {
      const [settings, existingLabelDescriptions, existingLabelNotes] = await Promise.all([
        loadSettings(),
        loadLabelDescriptions(),
        loadLabelNotes(),
      ]);
      return checkOperationCoherence({
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel,
        labelName: message.labelName,
        operationSummary: message.operationSummary,
        existingLabelDescriptions,
        existingLabelNotes,
      });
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
        onProgress?.('Reading labels & existing filters...');
        const [existingLabels, existingFilters, existingLabelNotes, existingLabelDescriptions] =
          await Promise.all([
            gmail.listLabels(),
            gmail.listFilters(),
            loadLabelNotes(),
            loadLabelDescriptions(),
          ]);

        const labelIdToName = new Map<string, string>();
        for (const l of existingLabels) {
          labelIdToName.set(l.id, l.name);
        }
        const userLabelIds = new Set(
          existingLabels.filter((l) => l.type === 'user').map((l) => l.id)
        );

        const collected = await gmail.collectSenderProfiledEmails({
          maxEmails,
          query: effectiveQuery,
          skipUserLabelIds: skipLabeled ? userLabelIds : undefined,
          minPerSender: 5,
          maxPerSender: 10,
          onProgress,
        });

        const senderProfiles = buildSenderProfiles(
          collected.emails,
          labelIdToName,
          userLabelIds,
          10
        );

        onProgress?.(`Analyzing ${senderProfiles.length} senders with Gemini...`);
        const geminiResult = await generateLabelingRules({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          emails: collected.emails,
          senderProfiles,
          existingLabels,
          existingFilters,
          existingLabelNotes,
          existingLabelDescriptions,
          customInstructions: message.options?.customInstructions ?? settings.customInstructions,
        });

        const userLabelNames = existingLabels
          .filter((l) => l.type === 'user')
          .map((l) => l.name);

        const result: AnalysisResult = {
          analyzedCount: collected.emails.length,
          senderCount: collected.senderCount,
          skippedCount: collected.skippedCount,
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

    case 'REFINE_REFACTOR': {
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
        onProgress?.('Refining refactor proposals...');
        const [existingLabels, existingFilters] = await Promise.all([
          gmail.listLabels(),
          gmail.listFilters(),
        ]);

        const refined = await refineRefactorSuggestions({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          currentActions: message.currentActions,
          refinementPrompt: message.refinementPrompt,
          existingLabels,
          existingFilters,
        });

        const result: RefactorAnalysisResult = {
          existingLabelCount: existingLabels.filter((l) => l.type === 'user').length,
          existingFilterCount: existingFilters.length,
          summary: refined.summary,
          actions: refined.actions,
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
        const result = await gmail.applyRule(message.rule, {
          applyRetroactively: Boolean(message.applyRetroactively),
        });
        if (message.rule.senderNotes && message.rule.senderNotes.length > 0) {
          await saveLabelSenderNotes(result.labelName, message.rule.senderNotes);
        }
        return result;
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
          if (rule.senderNotes && rule.senderNotes.length > 0) {
            await saveLabelSenderNotes(res.labelName, rule.senderNotes);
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
