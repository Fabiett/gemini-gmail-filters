import { describe, expect, it, vi } from 'vitest';
import {
  buildGeminiPrompt,
  checkOperationCoherence,
  generateAllLabelDescriptions,
  generateLabelDescription,
  generateLabelingRules,
  proposeLabelLogicChanges,
  refineLabelingRules,
} from '../../src/background/gemini-api';
import { EmailSummary, GmailLabel } from '../../src/shared/types';

const sampleEmails: EmailSummary[] = [
  {
    id: '1',
    threadId: 't1',
    from: 'notifications@github.com',
    to: 'dev@example.com',
    subject: '[org/repo] Fix memory leak (#120)',
    date: '2026-11-28',
    snippet: 'Merged pull request #120',
    labelIds: ['INBOX'],
    hasAttachment: false,
  },
  {
    id: '2',
    threadId: 't2',
    from: 'receipts@stripe.com',
    to: 'dev@example.com',
    subject: 'Your receipt from CloudHost',
    date: '2026-11-27',
    snippet: 'Amount paid: $29.00',
    labelIds: ['INBOX'],
    hasAttachment: true,
  },
];

const existingLabels: GmailLabel[] = [
  { id: 'INBOX', name: 'INBOX', type: 'system' },
  { id: 'L1', name: 'Finance/Receipts', type: 'user' },
];

describe('gemini-api', () => {
  it('builds a prompt resolving existing user labels, filter label names/actions, and email currentLabels', () => {
    const prompt = buildGeminiPrompt({
      emails: [
        ...sampleEmails,
        {
          ...sampleEmails[1],
          id: '3',
          labelIds: ['INBOX', 'L1'],
        },
      ],
      existingLabels,
      existingFilters: [
        {
          id: 'f1',
          criteria: { from: 'receipts@stripe.com' },
          action: { addLabelIds: ['L1'], removeLabelIds: ['INBOX', 'UNREAD'] },
        },
      ],
      customInstructions: 'Archive all newsletters',
    });

    expect(prompt).toContain('Finance/Receipts');
    expect(prompt).toContain('"addLabels":["Finance/Receipts"]');
    expect(prompt).toContain('"archive":true');
    expect(prompt).toContain('"markRead":true');
    expect(prompt).toContain('"currentLabels":["Finance/Receipts"]');
    expect(prompt).toContain('notifications@github.com');
    expect(prompt).toContain('Archive all newsletters');
    expect(prompt).not.toContain('Existing User Labels (2)'); // system INBOX filtered out
  });

  it('parses structured JSON rules from Gemini and filters out invalid rules', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'Found GitHub and billing patterns.',
                      rules: [
                        {
                          title: 'GitHub Alerts',
                          reasoning: 'Groups GitHub PR notifications.',
                          confidence: 'high',
                          criteria: { from: 'notifications@github.com' },
                          actions: {
                            labelName: 'Dev/GitHub',
                            archive: false,
                            markRead: false,
                            star: false,
                            neverSpam: true,
                          },
                          matchedSubjects: ['[org/repo] Fix memory leak (#120)'],
                        },
                        {
                          title: 'Broken empty rule',
                          reasoning: 'Missing criteria',
                          confidence: 'low',
                          criteria: {},
                          actions: {
                            labelName: 'Invalid',
                            archive: false,
                            markRead: false,
                            star: false,
                            neverSpam: false,
                          },
                          matchedSubjects: [],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const output = await generateLabelingRules(
      {
        apiKey: 'test-key',
        model: 'gemini-2.5-flash',
        emails: sampleEmails,
        existingLabels,
        existingFilters: [],
      },
      fetchMock
    );

    expect(output.summary).toBe('Found GitHub and billing patterns.');
    expect(output.rules).toHaveLength(1);
    expect(output.rules[0].actions.labelName).toBe('Dev/GitHub');
    expect(output.rules[0].criteria.from).toBe('notifications@github.com');
  });

  it('rejects cleanly when Gemini API key is missing', async () => {
    await expect(
      generateLabelingRules({
        apiKey: '',
        model: 'gemini-3.8-flash',
        emails: sampleEmails,
        existingLabels: [],
        existingFilters: [],
      })
    ).rejects.toThrow(/Gemini API key/i);
  });

  it('refines proposed rules using user feedback prompt', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'Moved GitHub alerts under Work/GitHub and kept them in inbox.',
                      rules: [
                        {
                          title: 'GitHub Alerts',
                          reasoning: 'Adjusted per user feedback.',
                          confidence: 'high',
                          criteria: { from: 'notifications@github.com' },
                          actions: {
                            labelName: 'Work/GitHub',
                            archive: false,
                            markRead: false,
                            star: false,
                            neverSpam: true,
                          },
                          matchedSubjects: ['[org/repo] Fix memory leak (#120)'],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const refined = await refineLabelingRules(
      {
        apiKey: 'test-key',
        model: 'gemini-3.8-flash',
        currentRules: [
          {
            id: 'r1',
            title: 'GitHub Alerts',
            reasoning: 'Original',
            confidence: 'high',
            criteria: { from: 'notifications@github.com' },
            actions: {
              labelName: 'Dev/GitHub',
              archive: true,
              markRead: false,
              star: false,
              neverSpam: true,
            },
            matchedSubjects: ['[org/repo] Fix memory leak (#120)'],
          },
        ],
        refinementPrompt: 'Move GitHub under Work/GitHub and do not archive',
        existingLabels,
        existingFilters: [],
      },
      fetchMock
    );

    expect(refined.rules).toHaveLength(1);
    expect(refined.rules[0].actions.labelName).toBe('Work/GitHub');
    expect(refined.rules[0].actions.archive).toBe(false);
    expect(refined.rules[0].selected).toBe(true);
  });

  it('generates a label description from a user prompt and includes saved descriptions in prompts', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      description:
                        'Captures bank transfers, card alerts, and payment receipts. Excludes marketing promotions and always skips the inbox.',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res = await generateLabelDescription(
      {
        apiKey: 'test-key',
        model: 'gemini-3.8-flash',
        labelName: 'Finance/Banking',
        userPrompt: 'Bank transfers and card alerts, skip inbox',
        existingLabels,
        existingFilters: [],
      },
      fetchMock
    );

    expect(res.labelName).toBe('Finance/Banking');
    expect(res.description).toContain('bank transfers');

    const prompt = buildGeminiPrompt({
      emails: sampleEmails,
      existingLabels,
      existingFilters: [],
      existingLabelDescriptions: {
        'Finance/Banking': { description: res.description, updatedAt: Date.now() },
      },
    });
    expect(prompt).toContain('User Label Descriptions');
    expect(prompt).toContain('Captures bank transfers');
  });

  it('auto-describes all existing user labels with cross-label exceptions', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      descriptions: [
                        {
                          labelName: 'Dev',
                          description:
                            'Developer platform alerts, GitHub PRs, and CI notifications (Skip Inbox). Excludes TLDR tech newsletters, which belong in Newsletters/TLDR.',
                        },
                        {
                          labelName: 'Newsletters/TLDR',
                          description:
                            'Daily and weekly TLDR tech digests (Skip Inbox). Excludes direct GitHub/CI alerts handled by Dev.',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const results = await generateAllLabelDescriptions(
      {
        apiKey: 'test-key',
        model: 'gemini-3.8-flash',
        existingLabels: [
          { id: 'L1', name: 'Dev', type: 'user' },
          { id: 'L2', name: 'Newsletters/TLDR', type: 'user' },
        ],
        existingFilters: [],
      },
      fetchMock
    );

    expect(results).toHaveLength(2);
    expect(results[0].labelName).toBe('Dev');
    expect(results[0].description).toContain('Excludes TLDR');
    expect(results[0].selected).toBe(true);
  });

  it('checks operation coherence against saved label descriptions', async () => {
    // 1. No saved description -> immediately coherent without calling Gemini
    const noDescFetch = vi.fn<typeof fetch>();
    const fast = await checkOperationCoherence(
      {
        apiKey: 'test-key',
        model: 'gemini-3.8-flash',
        labelName: 'UnconfiguredLabel',
        operationSummary: 'from:a@b.com -> UnconfiguredLabel',
        existingLabelDescriptions: {},
      },
      noDescFetch
    );
    expect(fast.status).toBe('coherent');
    expect(noDescFetch).not.toHaveBeenCalled();

    // 2. Borderline operation -> needs_confirmation with suggestedDescription
    const borderlineFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      status: 'needs_confirmation',
                      reason: 'Dev currently excludes newsletters, but this is an engineering changelog.',
                      suggestedDescription:
                        'Developer alerts, GitHub PRs, CI notifications, and official engineering changelogs. Excludes TLDR newsletters.',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const check = await checkOperationCoherence(
      {
        apiKey: 'test-key',
        model: 'gemini-3.8-flash',
        labelName: 'Dev',
        operationSummary: 'from:changelog@vercel.com -> Dev',
        existingLabelDescriptions: {
          Dev: { description: 'Developer alerts and GitHub PRs. Excludes newsletters.', updatedAt: 1 },
        },
      },
      borderlineFetch
    );
    expect(check.status).toBe('needs_confirmation');
    expect(check.suggestedDescription).toContain('engineering changelogs');
  });

  it('proposes label logic changes and suggests renaming when a label name diverges from its function', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      descriptions: [
                        {
                          labelName: 'Uni',
                          description:
                            'Covers university notices, online courses, certifications, and learning workshops (Skip Inbox).',
                          suggestedNewName: 'Education',
                          renameReason:
                            'Expanded beyond university to include online courses and workshops.',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const proposals = await proposeLabelLogicChanges(
      {
        apiKey: 'test-key',
        model: 'gemini-3.8-flash',
        userPrompt: 'Expand Uni to also include online courses, certifications, and workshops',
        existingLabels: [{ id: 'L1', name: 'Uni', type: 'user' }],
        existingFilters: [],
      },
      fetchMock
    );

    expect(proposals).toHaveLength(1);
    expect(proposals[0].labelName).toBe('Uni');
    expect(proposals[0].suggestedNewName).toBe('Education');
    expect(proposals[0].renameReason).toContain('courses');
    expect(proposals[0].applyRename).toBe(true);
  });
});
