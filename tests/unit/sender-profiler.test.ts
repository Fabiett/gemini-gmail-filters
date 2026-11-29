import { describe, expect, it, vi } from 'vitest';
import { GmailApiClient } from '../../src/background/gmail-api';
import {
  buildSenderProfiles,
  computeSenderCoherence,
  extractSenderEmail,
} from '../../src/background/sender-profiler';
import { EmailSummary } from '../../src/shared/types';

function makeEmail(id: string, from: string, subject: string, snippet = ''): EmailSummary {
  return {
    id,
    threadId: `t-${id}`,
    from,
    to: 'me@gmail.com',
    subject,
    date: '2026-11-29',
    snippet,
    labelIds: ['INBOX'],
    hasAttachment: false,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('sender-profiler', () => {
  it('extracts exact lowercase sender email addresses without collapsing to domain', () => {
    expect(extractSenderEmail('Stripe Receipts <Receipts@Stripe.com>')).toBe('receipts@stripe.com');
    expect(extractSenderEmail('billing@stripe.com')).toBe('billing@stripe.com');
    expect(extractSenderEmail('Stripe Receipts <receipts@stripe.com>')).not.toBe(
      extractSenderEmail('billing@stripe.com')
    );
  });

  it('rates coherent sender emails as high coherence and mixed-topic emails as low coherence', () => {
    const coherent = [
      makeEmail('1', 'receipts@stripe.com', 'Your receipt from Acme #101', 'Amount paid $20 invoice'),
      makeEmail('2', 'receipts@stripe.com', 'Your receipt from Acme #102', 'Amount paid $25 invoice'),
      makeEmail('3', 'receipts@stripe.com', 'Your receipt from Acme #103', 'Amount paid $30 invoice'),
      makeEmail('4', 'receipts@stripe.com', 'Your receipt from Acme #104', 'Amount paid $35 invoice'),
      makeEmail('5', 'receipts@stripe.com', 'Your receipt from Acme #105', 'Amount paid $40 invoice'),
    ];
    const mixed = [
      makeEmail('1', 'info@store.com', 'Password reset code', 'Security alert verification'),
      makeEmail('2', 'info@store.com', 'Black Friday shoes sale', 'Discount sneakers today'),
      makeEmail('3', 'info@store.com', 'Annual privacy policy update', 'Terms agreement legal'),
      makeEmail('4', 'info@store.com', 'Survey feedback request', 'Rate customer experience'),
      makeEmail('5', 'info@store.com', 'Package delivered doorstep', 'Tracking courier parcel'),
    ];

    expect(computeSenderCoherence(coherent).level).toBe('high');
    expect(computeSenderCoherence(mixed).level).toBe('low');
  });

  it('groups by exact sender address and caps each sender at 10 emails', () => {
    const emails: EmailSummary[] = [];
    for (let i = 1; i <= 13; i++) {
      emails.push(makeEmail(`a-${i}`, 'alerts@acme.com', `Alert #${i}`, 'Server alert'));
    }
    emails.push(makeEmail('b-1', 'billing@acme.com', 'Invoice #1', 'Monthly invoice'));

    const profiles = buildSenderProfiles(emails);
    expect(profiles).toHaveLength(2);
    expect(profiles[0].senderEmail).toBe('alerts@acme.com');
    expect(profiles[0].emailCount).toBe(10);
    expect(profiles[1].senderEmail).toBe('billing@acme.com');
    expect(profiles[1].emailCount).toBe(1);
  });

  it('caps saturated senders at 10 during gathering and backfills sparse senders up to 5', async () => {
    // 12 emails from noisy@example.com + 2 emails from sparse@example.com in initial scan
    // Backfill for sparse@example.com finds 2 more historical emails (total 4 < 5, gracefully stops)
    const initialIds = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `noisy-${i + 1}`, threadId: `t-n-${i + 1}` })),
      { id: 'sparse-1', threadId: 't-s-1' },
      { id: 'sparse-2', threadId: 't-s-2' },
    ];

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('/messages?') && url.includes('from%3Asparse%40example.com')) {
        return jsonResponse({
          messages: [
            { id: 'sparse-1' },
            { id: 'sparse-2' },
            { id: 'sparse-3' },
            { id: 'sparse-4' },
          ],
        });
      }
      if (url.includes('/messages?')) {
        return jsonResponse({ messages: initialIds });
      }
      const idMatch = url.match(/\/messages\/([^?]+)/);
      const id = idMatch ? decodeURIComponent(idMatch[1]) : 'unknown';
      const isNoisy = id.startsWith('noisy-');
      return jsonResponse({
        id,
        threadId: `t-${id}`,
        labelIds: ['INBOX'],
        snippet: isNoisy ? 'Automated build alert' : 'Monthly statement summary',
        payload: {
          headers: [
            { name: 'From', value: isNoisy ? 'noisy@example.com' : 'sparse@example.com' },
            { name: 'Subject', value: isNoisy ? `Build ${id}` : `Statement ${id}` },
          ],
        },
      });
    });

    const client = new GmailApiClient('tok', fetchMock);
    const result = await client.collectSenderProfiledEmails({
      maxEmails: 20,
      query: 'in:inbox has:nouserlabels',
      minPerSender: 5,
      maxPerSender: 10,
    });

    expect(result.senderCount).toBe(2);
    expect(result.skippedCount).toBe(2); // 11th and 12th from noisy@example.com skipped
    const noisyCount = result.emails.filter((e) => e.from === 'noisy@example.com').length;
    const sparseCount = result.emails.filter((e) => e.from === 'sparse@example.com').length;
    expect(noisyCount).toBe(10);
    expect(sparseCount).toBe(4); // backfilled 2 extra, gracefully stopped at 4 (< 5)
  });
});
