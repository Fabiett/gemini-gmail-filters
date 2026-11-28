import { describe, expect, it, vi } from 'vitest';
import { GmailFilterPanel } from '../../src/content/panel';
import { RuntimeLike } from '../../src/shared/messaging';
import { DEFAULT_SETTINGS, ExtensionMessage, ExtensionResponse } from '../../src/shared/types';

function createMockRuntime(): RuntimeLike {
  return {
    sendMessage: vi.fn(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      switch (msg.type) {
        case 'GET_SETTINGS':
          return {
            ok: true,
            data: { ...DEFAULT_SETTINGS, geminiApiKey: 'key-1', googleClientId: 'cid-1' },
          };
        case 'GET_AUTH_STATUS':
          return {
            ok: true,
            data: {
              signedIn: true,
              email: 'user@gmail.com',
              redirectUri: 'https://test.extensions.allizom.org/',
              hasClientId: true,
              hasGeminiKey: true,
            },
          };
        case 'ANALYZE_EMAILS':
          return {
            ok: true,
            data: {
              analyzedCount: 12,
              existingLabelCount: 3,
              existingFilterCount: 1,
              summary: 'Detected 1 high-confidence pattern.',
              rules: [
                {
                  id: 'rule-1',
                  title: 'GitHub Notifications',
                  reasoning: 'Groups repository activity.',
                  confidence: 'high',
                  criteria: { from: 'notifications@github.com' },
                  actions: {
                    labelName: 'Dev/GitHub',
                    archive: true,
                    markRead: false,
                    star: false,
                    neverSpam: true,
                  },
                  matchedSubjects: ['[repo] PR #42'],
                },
              ],
            },
          };
        case 'APPLY_RULE':
          return {
            ok: true,
            data: {
              ruleId: msg.rule.id,
              labelId: 'Label_1',
              labelName: msg.rule.actions.labelName,
              labelCreated: true,
              filterId: 'filter-1',
              retroactiveModifiedCount: 4,
            },
          };
        default:
          return { ok: true, data: {} };
      }
    }) as RuntimeLike['sendMessage'],
  };
}

describe('GmailFilterPanel', () => {
  it('opens, analyzes emails, previews search, and applies a generated rule', async () => {
    const previewSpy = vi.fn();
    const runtime = createMockRuntime();
    const panel = new GmailFilterPanel({ runtime, onPreviewSearch: previewSpy });

    await panel.open();
    const shadow = panel.getShadowRoot();
    expect(shadow.textContent).toContain('user@gmail.com');

    const analyzeBtn = shadow.querySelector<HTMLButtonElement>('[data-testid="analyze-btn"]');
    expect(analyzeBtn).not.toBeNull();
    analyzeBtn!.click();

    await vi.waitFor(() => {
      expect(shadow.textContent).toContain('GitHub Notifications');
    });

    const previewBtn = Array.from(shadow.querySelectorAll('button')).find(
      (b) => b.textContent === 'Preview in Gmail'
    );
    previewBtn!.click();
    expect(previewSpy).toHaveBeenCalledWith('from:(notifications@github.com)');

    const applyBtn = shadow.querySelector<HTMLButtonElement>('[data-testid="apply-rule-rule-1"]');
    applyBtn!.click();

    await vi.waitFor(() => {
      expect(shadow.textContent).toContain('Filter Created');
      expect(shadow.textContent).toContain('labeled 4 existing email(s)');
    });

    panel.destroy();
  });
});
