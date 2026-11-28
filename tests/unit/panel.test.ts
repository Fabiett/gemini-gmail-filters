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
        case 'REFINE_RULES':
          return {
            ok: true,
            data: {
              summary: 'Refined rules per user prompt.',
              rules: [
                {
                  id: 'rule-1-refined',
                  title: 'GitHub Alerts (Refined)',
                  reasoning: 'Moved under Work/GitHub.',
                  confidence: 'high',
                  criteria: { from: 'notifications@github.com' },
                  actions: {
                    labelName: 'Work/GitHub',
                    archive: false,
                    markRead: false,
                    star: false,
                    neverSpam: true,
                  },
                  matchedSubjects: ['[repo] PR #42'],
                  selected: true,
                },
                {
                  id: 'rule-2-refined',
                  title: 'Newsletters',
                  reasoning: 'Archives newsletters.',
                  confidence: 'medium',
                  criteria: { from: '@newsletter.example.com' },
                  actions: {
                    labelName: 'Newsletters',
                    archive: true,
                    markRead: true,
                    star: false,
                    neverSpam: false,
                  },
                  matchedSubjects: ['Weekly Digest'],
                  selected: true,
                },
              ],
            },
          };
        case 'APPLY_RULES_BATCH':
          return {
            ok: true,
            data: msg.rules.map((r, idx) => ({
              ruleId: r.id,
              labelId: `Label_${idx + 1}`,
              labelName: r.actions.labelName,
              labelCreated: true,
              filterId: `filter-${idx + 1}`,
              retroactiveModifiedCount: 1,
            })),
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

  it('refines proposed rules via prompt and applies only selected rules', async () => {
    const runtime = createMockRuntime();
    const panel = new GmailFilterPanel({ runtime });

    await panel.open();
    const shadow = panel.getShadowRoot();
    shadow.querySelector<HTMLButtonElement>('[data-testid="analyze-btn"]')!.click();

    await vi.waitFor(() => {
      expect(shadow.querySelector('[data-testid="refine-input"]')).not.toBeNull();
    });

    const refineInput = shadow.querySelector<HTMLTextAreaElement>('[data-testid="refine-input"]')!;
    refineInput.value = 'Move GitHub under Work/GitHub';
    refineInput.dispatchEvent(new Event('input', { bubbles: true }));
    shadow.querySelector<HTMLButtonElement>('[data-testid="refine-btn"]')!.click();

    await vi.waitFor(() => {
      expect(shadow.textContent).toContain('GitHub Alerts (Refined)');
      expect(shadow.querySelector('[data-testid="selection-count"]')?.textContent).toBe('2 of 2 selected');
    });

    // Deselect the second rule
    const secondCb = shadow.querySelector<HTMLInputElement>('[data-testid="select-rule-rule-2-refined"]')!;
    secondCb.checked = false;
    secondCb.dispatchEvent(new Event('change', { bubbles: true }));

    expect(shadow.querySelector('[data-testid="selection-count"]')?.textContent).toBe('1 of 2 selected');
    const applySelectedBtn = shadow.querySelector<HTMLButtonElement>('[data-testid="apply-all-btn"]')!;
    expect(applySelectedBtn.textContent).toBe('Apply Selected (1)');

    applySelectedBtn.click();

    await vi.waitFor(() => {
      expect(shadow.textContent).toContain('Applied 1 Gmail filter rule(s).');
    });

    panel.destroy();
  });
});
