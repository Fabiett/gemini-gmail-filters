import { describe, expect, it, vi } from 'vitest';
import {
  buildFilterAction,
  GmailApiClient,
  GmailAuthError,
  parseMessageMetadata,
} from '../../src/background/gmail-api';
import { ProposedLabelRule } from '../../src/shared/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GmailApiClient', () => {
  it('parses Gmail message metadata headers and attachments', () => {
    const summary = parseMessageMetadata({
      id: 'm1',
      threadId: 't1',
      labelIds: ['INBOX', 'UNREAD'],
      snippet: 'Invoice attached',
      payload: {
        headers: [
          { name: 'From', value: 'billing@acme.com' },
          { name: 'To', value: 'me@gmail.com' },
          { name: 'Subject', value: 'Invoice #42' },
          { name: 'Date', value: 'Mon, 1 Jan 2026 10:00:00 +0000' },
          { name: 'List-Id', value: '<billing.acme.com>' },
        ],
        parts: [{ filename: 'invoice-42.pdf' }],
      },
    });

    expect(summary).toMatchObject({
      id: 'm1',
      from: 'billing@acme.com',
      subject: 'Invoice #42',
      listId: '<billing.acme.com>',
      hasAttachment: true,
    });
  });

  it('reuses existing label case-insensitively and creates missing labels', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        labels: [{ id: 'Label_1', name: 'Finance/Receipts', type: 'user' }],
      })
    );

    const client = new GmailApiClient('tok', fetchMock);
    const existing = await client.ensureLabel('finance/receipts');
    expect(existing).toEqual({
      label: { id: 'Label_1', name: 'Finance/Receipts', type: 'user' },
      created: false,
    });

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ labels: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: 'Label_2', name: 'Dev/GitHub', type: 'user' }));

    const created = await client.ensureLabel('Dev/GitHub');
    expect(created).toEqual({
      label: { id: 'Label_2', name: 'Dev/GitHub', type: 'user' },
      created: true,
    });
  });

  it('applies a rule by creating label, creating filter, and batch-modifying existing emails', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      // listLabels
      .mockResolvedValueOnce(jsonResponse({ labels: [] }))
      // createLabel
      .mockResolvedValueOnce(jsonResponse({ id: 'Label_99', name: 'Dev/GitHub', type: 'user' }))
      // createFilter
      .mockResolvedValueOnce(
        jsonResponse({
          id: 'filter_1',
          criteria: { from: 'notifications@github.com' },
          action: { addLabelIds: ['Label_99'], removeLabelIds: ['INBOX'] },
        })
      )
      // list messages for retroactive apply
      .mockResolvedValueOnce(jsonResponse({ messages: [{ id: 'm1' }, { id: 'm2' }] }))
      // batchModify
      .mockResolvedValueOnce(jsonResponse(null, 204));

    const rule: ProposedLabelRule = {
      id: 'r1',
      title: 'GitHub',
      reasoning: 'Organize GitHub notifications',
      confidence: 'high',
      criteria: { from: 'notifications@github.com' },
      actions: {
        labelName: 'Dev/GitHub',
        archive: true,
        markRead: false,
        star: false,
        neverSpam: false,
      },
      matchedSubjects: ['[repo] PR #1'],
    };

    const client = new GmailApiClient('tok', fetchMock);
    const result = await client.applyRule(rule, { applyRetroactively: true });

    expect(result).toEqual({
      ruleId: 'r1',
      labelId: 'Label_99',
      labelName: 'Dev/GitHub',
      labelCreated: true,
      filterId: 'filter_1',
      retroactiveModifiedCount: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('throws GmailAuthError on HTTP 401', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 401 }));
    const client = new GmailApiClient('expired', fetchMock);
    await expect(client.getProfile()).rejects.toBeInstanceOf(GmailAuthError);
  });

  it('renames a user label by name via renameLabelByName', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ id: 'L_subito', name: 'Shopping/Subito', type: 'user' }));

    const client = new GmailApiClient('tok', fetchMock);
    const renamed = await client.renameLabelByName('Subito', 'Shopping/Subito', [
      { id: 'L_subito', name: 'Subito', type: 'user' },
    ]);

    expect(renamed.id).toBe('L_subito');
    expect(renamed.name).toBe('Shopping/Subito');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('automatically retries HTTP 429 rate-limit responses with Retry-After', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '0.01' },
        })
      )
      .mockResolvedValueOnce(jsonResponse({ emailAddress: 'ok@gmail.com' }));

    const client = new GmailApiClient('tok', fetchMock);
    const profile = await client.getProfile();
    expect(profile.emailAddress).toBe('ok@gmail.com');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('creates default Unlabeled catch-all filter and removes Unlabeled when applying a real rule', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      // ensureLabel('Unlabeled') -> create label
      .mockResolvedValueOnce(jsonResponse({ id: 'L_unlabeled', name: 'Unlabeled', type: 'user' }))
      // create catch-all filter
      .mockResolvedValueOnce(
        jsonResponse({
          id: 'f_unlabeled',
          criteria: { query: 'has:nouserlabels' },
          action: { addLabelIds: ['L_unlabeled'] },
        })
      )
      // list in:inbox has:nouserlabels
      .mockResolvedValueOnce(jsonResponse({ messages: [{ id: 'm10' }, { id: 'm11' }] }))
      // batchModify to tag Unlabeled
      .mockResolvedValueOnce(jsonResponse(null, 204));

    const client = new GmailApiClient('tok', fetchMock);
    const res = await client.ensureUnlabeledRule({
      applyRetroactively: true,
      existingLabels: [],
      existingFilters: [],
    });
    expect(res.labelCreated).toBe(true);
    expect(res.filterCreated).toBe(true);
    expect(res.taggedMessagesCount).toBe(2);

    // Applying a real rule should automatically strip Unlabeled
    const action = buildFilterAction(
      {
        id: 'r2',
        title: 'Dev',
        reasoning: 'Dev alerts',
        confidence: 'high',
        criteria: { from: 'a@github.com' },
        actions: { labelName: 'Dev', archive: false, markRead: false, star: false, neverSpam: false },
        matchedSubjects: [],
      },
      'L_dev',
      'L_unlabeled'
    );
    expect(action.addLabelIds).toEqual(['L_dev']);
    expect(action.removeLabelIds).toEqual(['L_unlabeled']);
  });
});
