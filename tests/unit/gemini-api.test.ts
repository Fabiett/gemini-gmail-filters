import { describe, expect, it, vi } from 'vitest';
import { buildGeminiPrompt, generateLabelingRules } from '../../src/background/gemini-api';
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
        model: 'gemini-2.5-flash',
        emails: sampleEmails,
        existingLabels: [],
        existingFilters: [],
      })
    ).rejects.toThrow(/Gemini API key/i);
  });
});
