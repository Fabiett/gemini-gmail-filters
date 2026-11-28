import { isValidRule, sanitizeLabelName } from '../shared/rule-utils';
import {
  EmailSummary,
  GmailFilter,
  GmailLabel,
  ProposedLabelRule,
} from '../shared/types';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiRuleGenerationInput {
  apiKey: string;
  model: string;
  emails: EmailSummary[];
  existingLabels: GmailLabel[];
  existingFilters: GmailFilter[];
  customInstructions?: string;
}

export interface GeminiRuleGenerationOutput {
  summary: string;
  rules: ProposedLabelRule[];
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: {
      type: 'STRING',
      description: 'A brief 1-2 sentence overview of the email patterns discovered and how the proposed rules organize them.',
    },
    rules: {
      type: 'ARRAY',
      description: 'Proposed Gmail labeling rules ordered from highest impact/confidence to lowest.',
      items: {
        type: 'OBJECT',
        properties: {
          title: {
            type: 'STRING',
            description: 'Short human-readable name for the rule (e.g. "GitHub Notifications").',
          },
          reasoning: {
            type: 'STRING',
            description: 'Concise explanation of why this rule helps organize the emails.',
          },
          confidence: {
            type: 'STRING',
            enum: ['high', 'medium', 'low'],
          },
          criteria: {
            type: 'OBJECT',
            properties: {
              from: { type: 'STRING', description: 'Sender email, domain, or OR-separated senders (e.g. "@github.com OR @gitlab.com").' },
              to: { type: 'STRING', description: 'Recipient address or alias if relevant.' },
              subject: { type: 'STRING', description: 'Subject keywords if relevant.' },
              query: { type: 'STRING', description: 'Additional Gmail search operators (e.g. "list:newsletter.example.com").' },
              negatedQuery: { type: 'STRING', description: 'Terms to exclude.' },
              hasAttachment: { type: 'BOOLEAN' },
            },
          },
          actions: {
            type: 'OBJECT',
            properties: {
              labelName: {
                type: 'STRING',
                description: 'Gmail label to apply. Reuse an existing user label when appropriate, or suggest a clean hierarchical label like "Finance/Receipts".',
              },
              archive: { type: 'BOOLEAN', description: 'Skip the inbox (true for automated digests/receipts/newsletters).' },
              markRead: { type: 'BOOLEAN', description: 'Mark as read automatically.' },
              star: { type: 'BOOLEAN', description: 'Star important emails.' },
              neverSpam: { type: 'BOOLEAN', description: 'Never send to Spam.' },
            },
            required: ['labelName', 'archive', 'markRead', 'star', 'neverSpam'],
          },
          matchedSubjects: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Up to 3 example subject lines from the provided emails that this rule would match.',
          },
        },
        required: ['title', 'reasoning', 'confidence', 'criteria', 'actions', 'matchedSubjects'],
      },
    },
  },
  required: ['summary', 'rules'],
};

export function buildGeminiPrompt(input: Omit<GeminiRuleGenerationInput, 'apiKey' | 'model'>): string {
  const userLabels = input.existingLabels
    .filter((l) => l.type === 'user')
    .map((l) => l.name)
    .sort();

  const filterDigest = input.existingFilters.slice(0, 40).map((f) => ({
    criteria: f.criteria,
    addLabelIds: f.action.addLabelIds ?? [],
  }));

  const emailDigest = input.emails.map((e) => ({
    from: e.from,
    to: e.to,
    subject: e.subject,
    snippet: e.snippet.slice(0, 160),
    listId: e.listId,
    hasAttachment: e.hasAttachment,
  }));

  const sections = [
    'You are an expert Gmail organization assistant.',
    'Analyze the user\'s recent emails and propose practical, high-precision Gmail filter rules to organize their inbox with labels.',
    '',
    'Guidelines:',
    '- Reuse existing user labels when a clear match exists; otherwise propose clean, intuitive labels (e.g. "Finance/Receipts", "Dev/Notifications", "Newsletters", "Shopping/Orders").',
    '- Avoid duplicating rules that already exist in Existing Filters.',
    '- Prefer durable, generalizable criteria (domains like "@stripe.com", List-Id via query, or clear sender patterns) rather than overly narrow one-off subjects.',
    '- Only set archive=true for low-urgency automated emails (newsletters, receipts, CI alerts) unless the user asks otherwise.',
    '- Propose between 2 and 8 high-value rules (or fewer if the sample is very small).',
  ];

  if (input.customInstructions?.trim()) {
    sections.push('', `User Preferences:\n${input.customInstructions.trim()}`);
  }

  sections.push(
    '',
    `Existing User Labels (${userLabels.length}):`,
    userLabels.length > 0 ? userLabels.join(', ') : '(none)',
    '',
    `Existing Filters (${filterDigest.length}):`,
    filterDigest.length > 0 ? JSON.stringify(filterDigest) : '(none)',
    '',
    `Recent Emails to Analyze (${emailDigest.length}):`,
    JSON.stringify(emailDigest)
  );

  return sections.join('\n');
}

export async function generateLabelingRules(
  input: GeminiRuleGenerationInput,
  fetchFn: typeof fetch = (url, init) => globalThis.fetch(url, init)
): Promise<GeminiRuleGenerationOutput> {
  if (!input.apiKey.trim()) {
    throw new Error('Please configure your Gemini API key in Settings first.');
  }
  if (input.emails.length === 0) {
    return {
      summary: 'No emails matched the search scope to analyze.',
      rules: [],
    };
  }

  const model = input.model.trim() || 'gemini-2.5-flash';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(input.apiKey.trim())}`;
  const prompt = buildGeminiPrompt(input);

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        detail = errBody.error.message;
      }
    } catch {
      // Ignore parse errors
    }
    throw new Error(`Gemini API error: ${detail}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed: { summary?: string; rules?: Array<Partial<ProposedLabelRule>> };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned invalid JSON. Try again or switch models.');
  }

  const rules: ProposedLabelRule[] = (parsed.rules ?? [])
    .map((r, idx): ProposedLabelRule => ({
      id: `rule-${Date.now()}-${idx + 1}`,
      title: (r.title || r.actions?.labelName || `Rule ${idx + 1}`).trim(),
      reasoning: (r.reasoning || '').trim(),
      confidence:
        r.confidence === 'high' || r.confidence === 'medium' || r.confidence === 'low'
          ? r.confidence
          : 'medium',
      criteria: {
        from: r.criteria?.from?.trim() || undefined,
        to: r.criteria?.to?.trim() || undefined,
        subject: r.criteria?.subject?.trim() || undefined,
        query: r.criteria?.query?.trim() || undefined,
        negatedQuery: r.criteria?.negatedQuery?.trim() || undefined,
        hasAttachment: Boolean(r.criteria?.hasAttachment),
      },
      actions: {
        labelName: sanitizeLabelName(r.actions?.labelName || ''),
        archive: Boolean(r.actions?.archive),
        markRead: Boolean(r.actions?.markRead),
        star: Boolean(r.actions?.star),
        neverSpam: Boolean(r.actions?.neverSpam),
      },
      matchedSubjects: Array.isArray(r.matchedSubjects)
        ? r.matchedSubjects.filter((s): s is string => typeof s === 'string').slice(0, 4)
        : [],
    }))
    .filter(isValidRule);

  return {
    summary: (parsed.summary || `Generated ${rules.length} labeling rule(s).`).trim(),
    rules,
  };
}
