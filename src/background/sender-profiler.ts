import { EmailSummary, SenderProfile } from '../shared/types';

const STOP_WORDS = new Set([
  // English
  'the', 'and', 'for', 'with', 'your', 'you', 'from', 'this', 'that', 'have', 'has',
  'are', 'was', 'were', 'been', 'will', 'can', 'not', 'but', 'all', 'our', 'out',
  'new', 'now', 'get', 'see', 'more', 'here', 'just', 'about', 'into', 'over', 'fwd',
  // Italian
  'con', 'per', 'del', 'della', 'delle', 'degli', 'dei', 'nel', 'nella', 'nelle',
  'sul', 'sulla', 'che', 'non', 'una', 'uno', 'gli', 'dal', 'dalla', 'alla', 'alle',
  'tuo', 'tua', 'tuoi', 'tue', 'suo', 'sua', 'sono', 'stato', 'stata', 'questo', 'questa',
  'come', 'piu', 'anche', 'solo', 'tutto', 'tutti',
]);

/**
 * Extracts a normalized lowercase exact email address from a From header.
 * Examples:
 *   "Stripe Receipts <receipts@stripe.com>" -> "receipts@stripe.com"
 *   "alerts@github.com" -> "alerts@github.com"
 */
export function extractSenderEmail(fromHeader: string): string {
  const raw = (fromHeader || '').trim();
  if (!raw) return 'unknown@unknown';

  const angleMatch = raw.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch) {
    return angleMatch[1].trim().toLowerCase();
  }

  const plainMatch = raw.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (plainMatch) {
    return plainMatch[1].trim().toLowerCase();
  }

  return raw.toLowerCase();
}

export function extractSenderDisplayName(fromHeader: string): string {
  const raw = (fromHeader || '').trim();
  const angleIdx = raw.indexOf('<');
  if (angleIdx > 0) {
    return raw.slice(0, angleIdx).replace(/^["']|["']$/g, '').trim();
  }
  return extractSenderEmail(raw);
}

function tokenize(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/^(re|fwd|fw|r|i):\s*/gi, '')
    .replace(/[^a-z0-9àèéìòù]+/g, ' ');
  const tokens = new Set<string>();
  for (const word of cleaned.split(/\s+/)) {
    if (word.length >= 3 && !/^\d+$/.test(word) && !STOP_WORDS.has(word)) {
      tokens.add(word);
    }
  }
  return tokens;
}

/**
 * Evaluates how coherent a sender's emails are based on recurring terms
 * and pairwise Jaccard similarity across subjects and snippets.
 */
export function computeSenderCoherence(emails: EmailSummary[]): {
  level: 'high' | 'medium' | 'low';
  score: number;
  commonTerms: string[];
} {
  if (emails.length === 0) {
    return { level: 'low', score: 0, commonTerms: [] };
  }

  const tokenSets = emails.map((e) => tokenize(`${e.subject} ${e.snippet.slice(0, 120)}`));

  // Count document frequency for each token
  const docFreq = new Map<string, number>();
  for (const set of tokenSets) {
    for (const tok of set) {
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
  }

  const minAppearances = emails.length >= 3 ? Math.ceil(emails.length * 0.4) : 2;
  const commonTerms = Array.from(docFreq.entries())
    .filter(([, count]) => count >= minAppearances)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([word]) => word);

  if (emails.length === 1) {
    return {
      level: 'medium',
      score: 0.5,
      commonTerms: Array.from(tokenSets[0]).slice(0, 4),
    };
  }

  // Average pairwise Jaccard similarity
  let pairCount = 0;
  let simSum = 0;
  for (let i = 0; i < tokenSets.length; i++) {
    for (let j = i + 1; j < tokenSets.length; j++) {
      const a = tokenSets[i];
      const b = tokenSets[j];
      if (a.size === 0 && b.size === 0) continue;
      let intersection = 0;
      for (const t of a) {
        if (b.has(t)) intersection++;
      }
      const union = a.size + b.size - intersection;
      if (union > 0) {
        simSum += intersection / union;
        pairCount++;
      }
    }
  }

  const avgJaccard = pairCount > 0 ? simSum / pairCount : 0;
  const hasConsistentListId =
    emails.some((e) => Boolean(e.listId)) &&
    new Set(emails.map((e) => e.listId).filter(Boolean)).size === 1;

  const score = Math.min(
    1,
    Math.round((avgJaccard + (hasConsistentListId ? 0.2 : 0)) * 100) / 100
  );

  let level: 'high' | 'medium' | 'low';
  if (score >= 0.24 || commonTerms.length >= 3) {
    level = 'high';
  } else if (score >= 0.1 || commonTerms.length >= 1) {
    level = 'medium';
  } else {
    level = 'low';
  }

  return { level, score, commonTerms };
}

/**
 * Groups emails by exact sender address (capped at maxPerSender) and builds
 * structured SenderProfile summaries with content coherence metadata.
 */
export function buildSenderProfiles(
  emails: EmailSummary[],
  labelIdToName: Map<string, string> = new Map(),
  userLabelIds: Set<string> = new Set(),
  maxPerSender: number = 10
): SenderProfile[] {
  const bySender = new Map<string, EmailSummary[]>();

  for (const email of emails) {
    const senderEmail = extractSenderEmail(email.from);
    const bucket = bySender.get(senderEmail) ?? [];
    if (bucket.length < maxPerSender) {
      bucket.push(email);
      bySender.set(senderEmail, bucket);
    }
  }

  const profiles: SenderProfile[] = [];
  for (const [senderEmail, list] of bySender.entries()) {
    const { level, score, commonTerms } = computeSenderCoherence(list);
    const labelSet = new Set<string>();
    for (const e of list) {
      for (const id of e.labelIds) {
        if (userLabelIds.has(id)) {
          labelSet.add(labelIdToName.get(id) ?? id);
        }
      }
    }

    profiles.push({
      senderEmail,
      displayName: extractSenderDisplayName(list[0]?.from ?? senderEmail),
      emailCount: list.length,
      coherence: level,
      coherenceScore: score,
      commonTerms,
      hasListId: list.some((e) => Boolean(e.listId)),
      currentLabels: Array.from(labelSet),
      samples: list.slice(0, 5).map((e) => ({
        subject: e.subject,
        snippet: e.snippet.slice(0, 140),
        hasAttachment: e.hasAttachment,
      })),
    });
  }

  return profiles.sort((a, b) => b.emailCount - a.emailCount || a.senderEmail.localeCompare(b.senderEmail));
}
