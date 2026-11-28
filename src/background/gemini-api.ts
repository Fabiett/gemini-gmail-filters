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
  const labelIdToName = new Map<string, string>();
  for (const label of input.existingLabels) {
    labelIdToName.set(label.id, label.name);
  }

  const userLabels = input.existingLabels
    .filter((l) => l.type === 'user')
    .map((l) => l.name)
    .sort((a, b) => a.localeCompare(b));

  const userLabelIdSet = new Set(
    input.existingLabels.filter((l) => l.type === 'user').map((l) => l.id)
  );

  const filterDigest = input.existingFilters.map((f) => {
    const addIds = f.action.addLabelIds ?? [];
    const removeIds = f.action.removeLabelIds ?? [];
    const addLabels = addIds
      .filter((id) => id !== 'STARRED')
      .map((id) => labelIdToName.get(id) ?? id);

    return {
      criteria: f.criteria,
      addLabels,
      archive: removeIds.includes('INBOX'),
      markRead: removeIds.includes('UNREAD'),
      star: addIds.includes('STARRED'),
      neverSpam: removeIds.includes('SPAM'),
    };
  });

  const emailDigest = input.emails.map((e) => {
    const currentUserLabels = e.labelIds
      .filter((id) => userLabelIdSet.has(id))
      .map((id) => labelIdToName.get(id) ?? id);

    return {
      from: e.from,
      to: e.to,
      subject: e.subject,
      snippet: e.snippet.slice(0, 160),
      listId: e.listId,
      hasAttachment: e.hasAttachment,
      ...(currentUserLabels.length > 0 ? { currentLabels: currentUserLabels } : {}),
    };
  });

  const sections = [
    'You are an expert Gmail organization assistant.',
    'Analyze the user\'s existing labels, existing filter rules, and recent emails to propose practical, high-precision Gmail filter rules that integrate seamlessly with their current setup.',
    '',
    'Guidelines:',
    '- FIRST study the Existing User Labels, Existing Filter Rules, and any currentLabels already applied to recent emails so you understand the user\'s taxonomy, naming style, language, and hierarchy.',
    '- Strongly prefer reusing an existing user label (exact name) or nesting under an existing parent label (e.g. "ExistingParent/Subcategory") when it fits, rather than creating redundant or conflicting top-level labels.',
    '- NEVER propose a rule that duplicates or overlaps an existing filter rule for the same sender/domain/query.',
    '- Match the naming style and language of the user\'s existing labels when creating any new label.',
    '- Prefer durable, generalizable criteria (domains like "@stripe.com", List-Id via query, or clear sender patterns) rather than overly narrow one-off subjects.',
    '- Only set archive=true for low-urgency automated emails (newsletters, receipts, CI alerts) unless the user\'s existing rules or preferences indicate otherwise.',
    '- Propose between 2 and 8 high-value rules (or fewer if the sample is very small or already well-covered by existing filters).',
  ];

  if (input.customInstructions?.trim()) {
    sections.push('', `User Preferences:\n${input.customInstructions.trim()}`);
  }

  sections.push(
    '',
    `Existing User Labels (${userLabels.length}):`,
    userLabels.length > 0 ? userLabels.join(', ') : '(none)',
    '',
    `Existing Filter Rules (${filterDigest.length}, with resolved label names):`,
    filterDigest.length > 0 ? JSON.stringify(filterDigest) : '(none)',
    '',
    `Recent Emails to Analyze (${emailDigest.length}):`,
    JSON.stringify(emailDigest)
  );

  return sections.join('\n');
}

export interface GeminiRuleRefinementInput {
  apiKey: string;
  model: string;
  currentRules: ProposedLabelRule[];
  refinementPrompt: string;
  existingLabels: GmailLabel[];
  existingFilters: GmailFilter[];
}

export function buildRefinementPrompt(
  input: Omit<GeminiRuleRefinementInput, 'apiKey' | 'model'>
): string {
  const labelIdToName = new Map<string, string>();
  for (const label of input.existingLabels) {
    labelIdToName.set(label.id, label.name);
  }

  const userLabels = input.existingLabels
    .filter((l) => l.type === 'user')
    .map((l) => l.name)
    .sort((a, b) => a.localeCompare(b));

  const filterDigest = input.existingFilters.map((f) => {
    const addIds = f.action.addLabelIds ?? [];
    const removeIds = f.action.removeLabelIds ?? [];
    return {
      criteria: f.criteria,
      addLabels: addIds
        .filter((id) => id !== 'STARRED')
        .map((id) => labelIdToName.get(id) ?? id),
      archive: removeIds.includes('INBOX'),
      markRead: removeIds.includes('UNREAD'),
      star: addIds.includes('STARRED'),
      neverSpam: removeIds.includes('SPAM'),
    };
  });

  const editableRules = input.currentRules.map((r) => ({
    title: r.title,
    reasoning: r.reasoning,
    confidence: r.confidence,
    criteria: r.criteria,
    actions: r.actions,
    matchedSubjects: r.matchedSubjects,
  }));

  return [
    'You are an expert Gmail organization assistant.',
    'The user reviewed your previously proposed Gmail labeling rules and wants to refine them.',
    '',
    'Instructions:',
    '- Apply the user\'s refinement request faithfully: modify criteria, rename/nest labels, toggle archive/markRead/star/neverSpam, merge, split, add, or remove rules as requested.',
    '- Keep rules that the user did not ask to change intact.',
    '- Continue respecting Existing User Labels and Existing Filter Rules (reuse existing labels when appropriate and do not duplicate existing filters).',
    '- Return the complete updated list of proposed rules.',
    '',
    `User Refinement Request:\n${input.refinementPrompt.trim()}`,
    '',
    `Current Proposed Rules (${editableRules.length}):`,
    JSON.stringify(editableRules),
    '',
    `Existing User Labels (${userLabels.length}):`,
    userLabels.length > 0 ? userLabels.join(', ') : '(none)',
    '',
    `Existing Filter Rules (${filterDigest.length}):`,
    filterDigest.length > 0 ? JSON.stringify(filterDigest) : '(none)',
  ].join('\n');
}

async function callGeminiForRules(
  params: {
    apiKey: string;
    model: string;
    prompt: string;
    existingLabels: GmailLabel[];
  },
  fetchFn: typeof fetch
): Promise<GeminiRuleGenerationOutput> {
  const model = params.model.trim() || 'gemini-3.8-flash';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(params.apiKey.trim())}`;

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: params.prompt }] }],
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

  const existingLabelNameSet = new Set(
    params.existingLabels
      .filter((l) => l.type === 'user')
      .map((l) => sanitizeLabelName(l.name).toLowerCase())
  );

  const rules: ProposedLabelRule[] = (parsed.rules ?? [])
    .map((r, idx): ProposedLabelRule => {
      const labelName = sanitizeLabelName(r.actions?.labelName || '');
      return {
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
          labelName,
          archive: Boolean(r.actions?.archive),
          markRead: Boolean(r.actions?.markRead),
          star: Boolean(r.actions?.star),
          neverSpam: Boolean(r.actions?.neverSpam),
        },
        matchedSubjects: Array.isArray(r.matchedSubjects)
          ? r.matchedSubjects.filter((s): s is string => typeof s === 'string').slice(0, 4)
          : [],
        reusesExistingLabel: existingLabelNameSet.has(labelName.toLowerCase()),
        selected: true,
      };
    })
    .filter(isValidRule);

  return {
    summary: (parsed.summary || `Generated ${rules.length} labeling rule(s).`).trim(),
    rules,
  };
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

  return callGeminiForRules(
    {
      apiKey: input.apiKey,
      model: input.model,
      prompt: buildGeminiPrompt(input),
      existingLabels: input.existingLabels,
    },
    fetchFn
  );
}

export async function refineLabelingRules(
  input: GeminiRuleRefinementInput,
  fetchFn: typeof fetch = (url, init) => globalThis.fetch(url, init)
): Promise<GeminiRuleGenerationOutput> {
  if (!input.apiKey.trim()) {
    throw new Error('Please configure your Gemini API key in Settings first.');
  }
  if (!input.refinementPrompt.trim()) {
    throw new Error('Please enter instructions for how you want to modify the proposed rules.');
  }

  return callGeminiForRules(
    {
      apiKey: input.apiKey,
      model: input.model,
      prompt: buildRefinementPrompt(input),
      existingLabels: input.existingLabels,
    },
    fetchFn
  );
}
