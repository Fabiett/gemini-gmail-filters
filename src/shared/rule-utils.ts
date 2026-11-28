import { GmailFilterCriteria, ProposedLabelRule, RuleCriteria } from './types';

/**
 * Builds a Gmail search query string from a rule's structured criteria.
 * Used both for "Preview in Gmail" and retroactive batch labeling.
 */
export function buildGmailSearchQuery(criteria: RuleCriteria): string {
  const parts: string[] = [];

  if (criteria.from?.trim()) {
    parts.push(`from:(${criteria.from.trim()})`);
  }
  if (criteria.to?.trim()) {
    parts.push(`to:(${criteria.to.trim()})`);
  }
  if (criteria.subject?.trim()) {
    parts.push(`subject:(${criteria.subject.trim()})`);
  }
  if (criteria.query?.trim()) {
    parts.push(criteria.query.trim());
  }
  if (criteria.negatedQuery?.trim()) {
    parts.push(`-(${criteria.negatedQuery.trim()})`);
  }
  if (criteria.hasAttachment) {
    parts.push('has:attachment');
  }

  return parts.join(' ').trim();
}

/**
 * Checks that a rule has at least one meaningful matching criterion and a label name.
 */
export function isValidRule(rule: ProposedLabelRule): boolean {
  if (!rule.actions?.labelName?.trim()) return false;
  const c = rule.criteria;
  if (!c) return false;
  return Boolean(
    c.from?.trim() ||
      c.to?.trim() ||
      c.subject?.trim() ||
      c.query?.trim() ||
      c.hasAttachment
  );
}

/**
 * Normalizes and sanitizes a Gmail label name (trims whitespace, collapses slashes).
 */
export function sanitizeLabelName(name: string): string {
  return name
    .trim()
    .replace(/\/+/g, '/')
    .replace(/^\/|\/$/g, '')
    .slice(0, 100);
}

/**
 * Converts our internal RuleCriteria into the Gmail API FilterCriteria payload.
 */
export function toGmailFilterCriteria(criteria: RuleCriteria): GmailFilterCriteria {
  const out: GmailFilterCriteria = {};
  if (criteria.from?.trim()) out.from = criteria.from.trim();
  if (criteria.to?.trim()) out.to = criteria.to.trim();
  if (criteria.subject?.trim()) out.subject = criteria.subject.trim();
  if (criteria.query?.trim()) out.query = criteria.query.trim();
  if (criteria.negatedQuery?.trim()) out.negatedQuery = criteria.negatedQuery.trim();
  if (criteria.hasAttachment) out.hasAttachment = true;
  return out;
}

/**
 * Escapes XML attribute/text content for Gmail mailFilters.xml export.
 */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Exports a list of proposed rules to Gmail's native mailFilters.xml format
 * so users can also back up or share their generated filter rules.
 */
export function exportRulesToGmailXml(rules: ProposedLabelRule[]): string {
  const validRules = rules.filter(isValidRule);
  const now = new Date().toISOString();
  const entries = validRules.map((rule, index) => {
    const props: Array<[string, string]> = [];
    if (rule.criteria.from?.trim()) props.push(['from', rule.criteria.from.trim()]);
    if (rule.criteria.to?.trim()) props.push(['to', rule.criteria.to.trim()]);
    if (rule.criteria.subject?.trim()) props.push(['subject', rule.criteria.subject.trim()]);
    if (rule.criteria.query?.trim()) props.push(['hasTheWord', rule.criteria.query.trim()]);
    if (rule.criteria.negatedQuery?.trim()) props.push(['doesNotHaveTheWord', rule.criteria.negatedQuery.trim()]);
    if (rule.criteria.hasAttachment) props.push(['hasAttachment', 'true']);

    props.push(['label', sanitizeLabelName(rule.actions.labelName)]);
    if (rule.actions.archive) props.push(['shouldArchive', 'true']);
    if (rule.actions.markRead) props.push(['shouldMarkAsRead', 'true']);
    if (rule.actions.star) props.push(['shouldStar', 'true']);
    if (rule.actions.neverSpam) props.push(['shouldNeverSpam', 'true']);

    const propLines = props
      .map(([name, val]) => `    <apps:property name='${escapeXml(name)}' value='${escapeXml(val)}'/>`)
      .join('\n');

    return [
      `  <entry>`,
      `    <category term='filter'></category>`,
      `    <title>Mail Filter</title>`,
      `    <id>tag:mail.google.com,2008:filter:${index + 1}</id>`,
      `    <updated>${now}</updated>`,
      `    <content></content>`,
      propLines,
      `  </entry>`,
    ].join('\n');
  });

  return [
    `<?xml version='1.0' encoding='UTF-8'?>`,
    `<feed xmlns='http://www.w3.org/2005/Atom' xmlns:apps='http://schemas.google.com/apps/2006'>`,
    `  <title>Mail Filters</title>`,
    `  <updated>${now}</updated>`,
    ...entries,
    `</feed>`,
  ].join('\n');
}
