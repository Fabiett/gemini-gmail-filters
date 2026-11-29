import {
  deleteLabelDescription,
  loadLabelDescriptions,
  loadLabelNotes,
  loadSettings,
  mergeLabelNotes,
  renameLabelNotesKey,
  saveLabelDescription,
  saveLabelDescriptionsBatch,
  saveLabelSenderNotes,
  saveSettings,
} from '../shared/storage';
import {
  AnalysisResult,
  ApplyRuleResult,
  AuthStatus,
  ExtensionMessage,
  ExtensionResponse,
  InboxAlignmentPreview,
  InboxAlignmentResult,
} from '../shared/types';
import {
  checkOperationCoherence,
  generateAllLabelDescriptions,
  generateLabelDescription,
  generateLabelingRules,
  proposeLabelLogicChanges,
  refineLabelingRules,
} from './gemini-api';
import { GmailApiClient, GmailAuthError, UNLABELED_LABEL_NAME } from './gmail-api';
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

function rewriteSkipInboxDescription(desc: string): string {
  return desc
    .replace(
      /\b(?:typically|generally|automatically|predominantly)?\s*(?:archived|configured|set)\s+to\s+skip\s+the\s+inbox\b/gi,
      'kept in the inbox'
    )
    .replace(/\bwith\s+automated\s+notices\s+kept\s+in\s+the\s+inbox\b/gi, 'kept in the inbox')
    .replace(/\bwith\s+delivery\s+updates\s+kept\s+in\s+the\s+inbox\b/gi, 'with delivery updates kept in the inbox')
    .replace(/\bskip\s+the\s+inbox\b/gi, 'stay in the inbox');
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

    case 'SYNC_LABEL_NOTES': {
      return mergeLabelNotes(message.notes);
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
        const semanticLabels = existingLabels.filter(
          (l) => l.name.toLowerCase() !== UNLABELED_LABEL_NAME.toLowerCase()
        );
        return await generateAllLabelDescriptions({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          existingLabels: semanticLabels,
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
          ? `${rawQuery} (has:nouserlabels OR label:"${UNLABELED_LABEL_NAME}")`.trim()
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

        // Ensure the default "Unlabeled" catch-all visual marker rule exists (non-fatal)
        await gmail
          .ensureUnlabeledRule({
            applyRetroactively: false,
            existingLabels,
            existingFilters,
          })
          .catch(() => {});

        const labelIdToName = new Map<string, string>();
        for (const l of existingLabels) {
          labelIdToName.set(l.id, l.name);
        }
        const userLabelIds = new Set(
          existingLabels
            .filter(
              (l) =>
                l.type === 'user' &&
                l.name.toLowerCase() !== UNLABELED_LABEL_NAME.toLowerCase()
            )
            .map((l) => l.id)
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

    case 'CHANGE_LABEL_LOGIC': {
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

        onProgress?.('Asking Gemini for updated label logic & names...');
        return await proposeLabelLogicChanges({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          userPrompt: message.userPrompt,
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

    case 'RENAME_GMAIL_LABEL': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      const gmail = new GmailApiClient(token.accessToken);
      try {
        const renamed = await gmail.renameLabelByName(message.oldName, message.newName);
        let labelDescriptions = await loadLabelDescriptions();
        if (labelDescriptions[message.oldName]) {
          await saveLabelDescription(renamed.name, labelDescriptions[message.oldName].description);
          labelDescriptions = await deleteLabelDescription(message.oldName);
        }
        const labelNotes = await renameLabelNotesKey(message.oldName, renamed.name);
        return {
          oldName: message.oldName,
          newName: renamed.name,
          labelDescriptions,
          labelNotes,
        };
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
        const existingLabels = await gmail.listLabels();
        const unlabeledId = existingLabels.find(
          (l) => l.type === 'user' && l.name.toLowerCase() === UNLABELED_LABEL_NAME.toLowerCase()
        )?.id;
        const result = await gmail.applyRule(message.rule, {
          applyRetroactively: Boolean(message.applyRetroactively),
          existingLabels,
          unlabeledLabelId: unlabeledId,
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

    case 'PREVIEW_INBOX_ALIGNMENT': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      const gmail = new GmailApiClient(token.accessToken);
      try {
        onProgress?.('Inspecting filters & archived emails (dry run)...');
        const [plan, descriptions] = await Promise.all([
          gmail.computeInboxAlignmentPlan(message.skipInboxLabels, message.days),
          loadLabelDescriptions(),
        ]);
        const skipSet = new Set(
          message.skipInboxLabels.map((s) => s.trim().toLowerCase()).filter(Boolean)
        );
        const descriptionsToUpdate = Object.entries(descriptions)
          .filter(
            ([lbl, meta]) =>
              !skipSet.has(lbl.toLowerCase()) && /skip\s+the\s+inbox/i.test(meta.description)
          )
          .map(([lbl]) => lbl)
          .sort((a, b) => a.localeCompare(b));

        const preview: InboxAlignmentPreview = {
          skipInboxLabels: message.skipInboxLabels,
          days: message.days,
          filtersToUpdate: plan.filtersToUpdate.map((f) => ({
            id: f.filter.id,
            criteriaSummary: f.criteriaSummary,
            labelNames: f.labelNames,
            currentArchive: f.currentArchive,
            desiredArchive: f.desiredArchive,
          })),
          restoreByLabel: plan.restoreByLabel.map((r) => ({
            labelName: r.labelName,
            count: r.messageIds.length,
          })),
          totalMessagesToRestore: plan.allRestoreIds.length,
          descriptionsToUpdate,
        };
        return preview;
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'APPLY_INBOX_ALIGNMENT': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      const gmail = new GmailApiClient(token.accessToken);
      try {
        onProgress?.('Updating Gmail filters & restoring recent emails...');
        const applied = await gmail.applyInboxAlignment(message.skipInboxLabels, message.days);
        const skipSet = new Set(
          message.skipInboxLabels.map((s) => s.trim().toLowerCase()).filter(Boolean)
        );
        const existingDescs = await loadLabelDescriptions();
        const updates: Array<{ labelName: string; description: string }> = [];
        for (const [lbl, meta] of Object.entries(existingDescs)) {
          if (!skipSet.has(lbl.toLowerCase()) && /skip\s+the\s+inbox/i.test(meta.description)) {
            const rewritten = rewriteSkipInboxDescription(meta.description);
            if (rewritten !== meta.description) {
              updates.push({ labelName: lbl, description: rewritten });
            }
          }
        }
        const labelDescriptions =
          updates.length > 0 ? await saveLabelDescriptionsBatch(updates) : existingDescs;

        const result: InboxAlignmentResult = {
          updatedFiltersCount: applied.updatedFiltersCount,
          restoredMessagesCount: applied.restoredMessagesCount,
          updatedDescriptionsCount: updates.length,
          labelDescriptions,
        };
        return result;
      } catch (err) {
        if (err instanceof GmailAuthError) {
          await signOutFromGoogle();
        }
        throw err;
      }
    }

    case 'ENSURE_UNLABELED_RULE': {
      const token = await getValidAccessToken();
      if (!token) {
        throw new Error('Please connect your Gmail account first.');
      }
      const gmail = new GmailApiClient(token.accessToken);
      try {
        return await gmail.ensureUnlabeledRule({
          applyRetroactively: message.applyRetroactively !== false,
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
        const unlabeledId = existingLabels.find(
          (l) => l.type === 'user' && l.name.toLowerCase() === UNLABELED_LABEL_NAME.toLowerCase()
        )?.id;
        const results: ApplyRuleResult[] = [];
        for (const rule of message.rules) {
          const res = await gmail.applyRule(rule, {
            applyRetroactively: Boolean(message.applyRetroactively),
            existingLabels,
            unlabeledLabelId: unlabeledId,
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
