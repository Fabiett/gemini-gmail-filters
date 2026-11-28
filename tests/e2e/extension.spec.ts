import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const fixturePath = path.resolve('tests/e2e/mock-gmail.html');
const builtContentScriptPath = path.resolve('dist/content.js');

test.describe('Gemini Gmail Filters (Firefox E2E)', () => {
  test('injects native button, runs full Gemini analysis & filter creation, and adapts to dark mode', async ({
    page,
  }) => {
    const fixtureHtml = fs.readFileSync(fixturePath, 'utf-8');
    const contentScript = fs.readFileSync(builtContentScriptPath, 'utf-8');

    // Provide a mocked Firefox WebExtension runtime before content.js runs
    await page.addInitScript(() => {
      const state = {
        settings: {
          geminiApiKey: '',
          geminiModel: 'gemini-2.5-flash',
          googleClientId: '',
          maxEmailsToAnalyze: 40,
          customInstructions: '',
        },
        signedIn: false,
        email: 'tester@gmail.com',
        createdFilters: [] as unknown[],
      };

      (window as unknown as { __GGF_TEST_STATE__: typeof state }).__GGF_TEST_STATE__ = state;

      (window as unknown as { browser: unknown }).browser = {
        runtime: {
          sendMessage: async (msg: { type: string; settings?: Record<string, unknown>; rule?: { id: string; actions: { labelName: string } }; rules?: Array<{ id: string; actions: { labelName: string } }> }) => {
            switch (msg.type) {
              case 'GET_SETTINGS':
                return { ok: true, data: { ...state.settings } };
              case 'SAVE_SETTINGS':
                state.settings = { ...state.settings, ...(msg.settings ?? {}) };
                return { ok: true, data: { ...state.settings } };
              case 'GET_AUTH_STATUS':
                return {
                  ok: true,
                  data: {
                    signedIn: state.signedIn,
                    email: state.signedIn ? state.email : undefined,
                    redirectUri: 'https://test-ext.extensions.allizom.org/',
                    hasClientId: Boolean(state.settings.googleClientId),
                    hasGeminiKey: Boolean(state.settings.geminiApiKey),
                  },
                };
              case 'SIGN_IN':
                state.signedIn = true;
                return {
                  ok: true,
                  data: {
                    signedIn: true,
                    email: state.email,
                    redirectUri: 'https://test-ext.extensions.allizom.org/',
                    hasClientId: true,
                    hasGeminiKey: Boolean(state.settings.geminiApiKey),
                  },
                };
              case 'ANALYZE_EMAILS':
                return {
                  ok: true,
                  data: {
                    analyzedCount: 25,
                    existingLabelCount: 4,
                    existingFilterCount: 2,
                    summary: 'Identified GitHub notifications and Stripe receipts.',
                    rules: [
                      {
                        id: 'rule-gh',
                        title: 'GitHub Notifications',
                        reasoning: 'Keeps repository PR and issue alerts organized.',
                        confidence: 'high',
                        criteria: { from: 'notifications@github.com' },
                        actions: {
                          labelName: 'Dev/GitHub',
                          archive: true,
                          markRead: false,
                          star: false,
                          neverSpam: true,
                        },
                        matchedSubjects: ['[acme/web] Fix OAuth callback handling (#84)'],
                      },
                      {
                        id: 'rule-stripe',
                        title: 'Stripe Receipts',
                        reasoning: 'Archives billing receipts under Finance/Receipts.',
                        confidence: 'high',
                        criteria: { from: 'receipts@stripe.com', hasAttachment: true },
                        actions: {
                          labelName: 'Finance/Receipts',
                          archive: true,
                          markRead: true,
                          star: false,
                          neverSpam: true,
                        },
                        matchedSubjects: ['Your receipt from CloudHost #2026-11'],
                      },
                    ],
                  },
                };
              case 'APPLY_RULE':
                state.createdFilters.push(msg.rule);
                return {
                  ok: true,
                  data: {
                    ruleId: msg.rule!.id,
                    labelId: `Label_${state.createdFilters.length}`,
                    labelName: msg.rule!.actions.labelName,
                    labelCreated: true,
                    filterId: `filter_${state.createdFilters.length}`,
                    retroactiveModifiedCount: 3,
                  },
                };
              case 'APPLY_RULES_BATCH':
                return {
                  ok: true,
                  data: (msg.rules ?? []).map((r) => {
                    state.createdFilters.push(r);
                    return {
                      ruleId: r.id,
                      labelId: `Label_${state.createdFilters.length}`,
                      labelName: r.actions.labelName,
                      labelCreated: true,
                      filterId: `filter_${state.createdFilters.length}`,
                      retroactiveModifiedCount: 2,
                    };
                  }),
                };
              default:
                return { ok: false, error: `Unhandled ${msg.type}` };
            }
          },
        },
      };
    });

    await page.route('https://mail.google.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: fixtureHtml,
      });
    });

    await page.goto('https://mail.google.com/mail/u/0/#inbox');
    await page.addScriptTag({ content: contentScript });

    // 1. Native Gmail toolbar button is injected
    const toolbarBtn = page.locator('#ggf-gmail-toolbar-btn');
    await expect(toolbarBtn).toBeVisible();
    await expect(toolbarBtn).toHaveText('Label Rules');

    // 2. Opening panel shows Settings when credentials aren't configured yet
    await toolbarBtn.click();
    const panel = page.locator('#ggf-panel-host');
    await expect(panel.locator('.ggf-root')).toBeVisible();
    await expect(panel.locator('.ggf-title')).toHaveText('Filter Settings');
    await expect(panel.locator('.ggf-root')).toHaveAttribute('data-theme', 'light');

    // 3. Save Gemini API Key & Google Client ID, then Connect Gmail
    await panel.locator('#ggf-gemini-key').fill('AIzaTestKey123');
    await panel.locator('#ggf-client-id').fill('12345.apps.googleusercontent.com');
    await panel.locator('[data-testid="save-settings-btn"]').click();
    await expect(panel.locator('.ggf-banner-success')).toContainText('Settings saved.');

    await panel.getByRole('button', { name: 'Connect Gmail' }).click();
    await expect(panel.locator('.ggf-subtitle')).toHaveText('tester@gmail.com');
    await expect(panel.locator('.ggf-title')).toHaveText('Gemini Label Rules');

    // 4. Analyze emails and inspect proposed rules
    await panel.locator('[data-testid="analyze-btn"]').click();
    await expect(panel.locator('[data-testid="rule-card-rule-gh"]')).toBeVisible();
    await expect(panel.locator('[data-testid="rule-card-rule-stripe"]')).toBeVisible();

    // 5. Preview rule in Gmail updates URL hash
    await panel
      .locator('[data-testid="rule-card-rule-gh"]')
      .getByRole('button', { name: 'Preview in Gmail' })
      .click();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('#search/');

    // 6. Apply first rule individually
    await panel.locator('[data-testid="apply-rule-rule-gh"]').click();
    await expect(panel.locator('[data-testid="apply-rule-rule-gh"]')).toHaveText('Filter Created');
    await expect(panel.locator('.ggf-banner-success')).toContainText('Dev/GitHub');

    // 7. Apply remaining rule via Apply All
    await panel.locator('[data-testid="apply-all-btn"]').click();
    await expect(panel.locator('[data-testid="apply-all-btn"]')).toHaveText('All Applied');
    const createdCount = await page.evaluate(
      () => (window as unknown as { __GGF_TEST_STATE__: { createdFilters: unknown[] } }).__GGF_TEST_STATE__.createdFilters.length
    );
    expect(createdCount).toBe(2);

    // 8. Switching Gmail to Dark Mode automatically switches the panel theme
    await page.locator('#toggle-theme-btn').click();
    await expect(panel.locator('.ggf-root')).toHaveAttribute('data-theme', 'dark');
  });
});
