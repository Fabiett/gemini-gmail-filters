import { describe, expect, it } from 'vitest';
import {
  buildGmailSearchQuery,
  exportRulesToGmailXml,
  isValidRule,
  sanitizeLabelName,
  toGmailFilterCriteria,
} from '../../src/shared/rule-utils';
import { ProposedLabelRule } from '../../src/shared/types';

const sampleRule: ProposedLabelRule = {
  id: 'r1',
  title: 'Stripe Receipts',
  reasoning: 'Groups all Stripe billing receipts under Finance/Receipts.',
  confidence: 'high',
  criteria: {
    from: 'receipts@stripe.com',
    subject: 'receipt OR invoice',
    hasAttachment: true,
  },
  actions: {
    labelName: 'Finance/Receipts',
    archive: true,
    markRead: false,
    star: false,
    neverSpam: true,
  },
  matchedSubjects: ['Your receipt from Acme #1024'],
};

describe('rule-utils', () => {
  it('builds a valid Gmail search query from structured criteria', () => {
    const query = buildGmailSearchQuery({
      from: '@github.com',
      subject: 'Pull Request',
      negatedQuery: 'dependabot',
      hasAttachment: true,
    });
    expect(query).toBe('from:(@github.com) subject:(Pull Request) -(dependabot) has:attachment');
  });

  it('validates rules requiring both labelName and at least one criterion', () => {
    expect(isValidRule(sampleRule)).toBe(true);
    expect(
      isValidRule({
        ...sampleRule,
        actions: { ...sampleRule.actions, labelName: '   ' },
      })
    ).toBe(false);
    expect(
      isValidRule({
        ...sampleRule,
        criteria: {},
      })
    ).toBe(false);
  });

  it('sanitizes label names cleanly', () => {
    expect(sanitizeLabelName('  /Finance//Receipts/  ')).toBe('Finance/Receipts');
  });

  it('converts criteria to Gmail API FilterCriteria omitting empty fields', () => {
    expect(
      toGmailFilterCriteria({
        from: '  @stripe.com ',
        subject: '   ',
        hasAttachment: false,
      })
    ).toEqual({ from: '@stripe.com' });
  });

  it('exports valid Gmail mailFilters.xml with XML escaping', () => {
    const xml = exportRulesToGmailXml([
      {
        ...sampleRule,
        actions: { ...sampleRule.actions, labelName: 'Finance & Tax/Receipts' },
      },
    ]);
    expect(xml).toContain("<feed xmlns='http://www.w3.org/2005/Atom'");
    expect(xml).toContain("name='from' value='receipts@stripe.com'");
    expect(xml).toContain("name='label' value='Finance &amp; Tax/Receipts'");
    expect(xml).toContain("name='shouldArchive' value='true'");
    expect(xml).toContain("name='shouldNeverSpam' value='true'");
  });
});
