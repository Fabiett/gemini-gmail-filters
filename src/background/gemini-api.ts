import { isValidRule, sanitizeLabelName } from '../shared/rule-utils';
import {
  CoherenceCheckResult,
  EmailSummary,
  FilterSnapshot,
  GmailFilter,
  GmailLabel,
  LabelDescriptionsMap,
  LabelSenderNotesMap,
  ProposedLabelDescription,
  ProposedLabelRule,
  ProposedRefactorAction,
  SenderNote,
  SenderProfile,
} from '../shared/types';
import { buildSenderProfiles } from './sender-profiler';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiRuleGenerationInput {
  apiKey: string;
  model: string;
  emails: EmailSummary[];
  senderProfiles?: SenderProfile[];
  existingLabels: GmailLabel[];
  existingFilters: GmailFilter[];
  existingLabelNotes?: LabelSenderNotesMap;
  existingLabelDescriptions?: LabelDescriptionsMap;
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
              archive: { type: 'BOOLEAN', description: 'Skip the inbox so matching emails go straight to the label. Default to true unless the user explicitly asks to keep them in the inbox.' },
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
          senderNotes: {
            type: 'ARRAY',
            description: 'Concise few-word note (3-8 words) per exact sender explaining why that sender is categorized under this label.',
            items: {
              type: 'OBJECT',
              properties: {
                sender: { type: 'STRING', description: 'Exact sender email address.' },
                note: { type: 'STRING', description: 'Very brief 3-8 word explanation of why this sender belongs in this label.' },
              },
              required: ['sender', 'note'],
            },
          },
        },
        required: ['title', 'reasoning', 'confidence', 'criteria', 'actions', 'matchedSubjects', 'senderNotes'],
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

  const profiles =
    input.senderProfiles && input.senderProfiles.length > 0
      ? input.senderProfiles
      : buildSenderProfiles(input.emails, labelIdToName, userLabelIdSet, 10);

  const labelNotesDigest =
    input.existingLabelNotes && Object.keys(input.existingLabelNotes).length > 0
      ? Object.fromEntries(
          Object.entries(input.existingLabelNotes).map(([label, senders]) => [
            label,
            Object.fromEntries(Object.entries(senders).map(([s, meta]) => [s, meta.note])),
          ])
        )
      : null;

  const sections = [
    'You are an expert Gmail organization assistant.',
    'Analyze the user\'s existing labels, existing filter rules, saved label notes, and sender-profiled emails to propose practical, high-precision Gmail filter rules.',
    '',
    'Guidelines:',
    '- Emails are grouped into Sender Profiles by EXACT sender email address (not domain), with up to 5-10 representative emails per sender and a content coherence rating (high/medium/low).',
    '- FIRST study Existing User Labels, Saved Label Notes, and Existing Filter Rules so you understand the user\'s taxonomy, naming style, language, and hierarchy.',
    '- Strongly prefer reusing an existing user label (exact name) or nesting under an existing parent label when it fits, rather than creating redundant top-level labels.',
    '- NEVER propose a rule that duplicates or overlaps an existing filter rule.',
    '- For senders with HIGH or MEDIUM content coherence, prefer exact sender email matching (`from: "exact@sender.com"` or OR-separated exact senders like `"a@x.com OR b@y.com"`) rather than broad domain wildcards.',
    '- For senders with LOW content coherence (mixed topics from the same address), either add specific `subject` / `query` keywords to isolate one coherent stream, or skip creating a broad sender-only rule.',
    '- ALWAYS set archive=true (Skip Inbox) by default so matching emails go straight to their label, unless the user explicitly asks to keep specific emails in the inbox.',
    '- Do NOT use or rely on Google\'s automatic Gmail categories (never use `category:promotions`, `category:updates`, `category:social`, `category:forums`, or `CATEGORY_*` labels). Organize emails into clear, meaningful user labels based on the actual sender and purpose.',
    '- For EVERY rule, populate `senderNotes` with a concise 3-8 word note per exact sender explaining why that sender belongs in that label.',
    '- Propose between 2 and 8 high-value rules (or fewer if the sample is very small or already well-covered).',
  ];

  if (input.customInstructions?.trim()) {
    sections.push('', `User Preferences:\n${input.customInstructions.trim()}`);
  }

  const labelDescriptionsDigest =
    input.existingLabelDescriptions && Object.keys(input.existingLabelDescriptions).length > 0
      ? Object.fromEntries(
          Object.entries(input.existingLabelDescriptions).map(([label, meta]) => [
            label,
            meta.description,
          ])
        )
      : null;

  sections.push(
    '',
    `Existing User Labels (${userLabels.length}):`,
    userLabels.length > 0 ? userLabels.join(', ') : '(none)',
    '',
    `User Label Descriptions (follow these strictly when categorizing):`,
    labelDescriptionsDigest ? JSON.stringify(labelDescriptionsDigest) : '(none)',
    '',
    `Saved Label Sender Notes:`,
    labelNotesDigest ? JSON.stringify(labelNotesDigest) : '(none)',
    '',
    `Existing Filter Rules (${filterDigest.length}, with resolved label names):`,
    filterDigest.length > 0 ? JSON.stringify(filterDigest) : '(none)',
    '',
    `Sender Profiles (${profiles.length} exact senders, 1-10 emails each):`,
    JSON.stringify(profiles)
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
          archive: r.actions?.archive !== false,
          markRead: Boolean(r.actions?.markRead),
          star: Boolean(r.actions?.star),
          neverSpam: Boolean(r.actions?.neverSpam),
        },
        matchedSubjects: Array.isArray(r.matchedSubjects)
          ? r.matchedSubjects.filter((s): s is string => typeof s === 'string').slice(0, 4)
          : [],
        senderNotes: Array.isArray(r.senderNotes)
          ? r.senderNotes
              .filter(
                (n): n is SenderNote =>
                  Boolean(n && typeof n.sender === 'string' && typeof n.note === 'string')
              )
              .map((n) => ({
                sender: n.sender.trim().toLowerCase(),
                note: n.note.trim().slice(0, 120),
              }))
              .filter((n) => n.sender && n.note)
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

export interface GeminiRefactorInput {
  apiKey: string;
  model: string;
  existingLabels: GmailLabel[];
  existingFilters: GmailFilter[];
  customInstructions?: string;
}

export interface GeminiRefactorOutput {
  summary: string;
  actions: ProposedRefactorAction[];
}

const REFACTOR_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: {
      type: 'STRING',
      description: 'Concise 1-2 sentence assessment of the user\'s current label & filter setup and how these refactors improve it.',
    },
    actions: {
      type: 'ARRAY',
      description: 'Concrete refactoring actions to clean up, rename, nest, merge labels, or consolidate/improve existing filters.',
      items: {
        type: 'OBJECT',
        properties: {
          type: {
            type: 'STRING',
            enum: ['rename_label', 'merge_labels', 'update_filter', 'delete_filter'],
          },
          title: { type: 'STRING' },
          reasoning: { type: 'STRING' },
          sourceLabelName: {
            type: 'STRING',
            description: 'Exact existing user label name (required for rename_label and merge_labels).',
          },
          targetLabelName: {
            type: 'STRING',
            description: 'New label name or target existing label name (required for rename_label and merge_labels).',
          },
          filterId: {
            type: 'STRING',
            description: 'Exact existing filter id from Existing Filter Rules (required for update_filter and delete_filter).',
          },
          newCriteria: {
            type: 'OBJECT',
            properties: {
              from: { type: 'STRING' },
              to: { type: 'STRING' },
              subject: { type: 'STRING' },
              query: { type: 'STRING' },
              negatedQuery: { type: 'STRING' },
              hasAttachment: { type: 'BOOLEAN' },
            },
          },
          newActions: {
            type: 'OBJECT',
            properties: {
              labelName: { type: 'STRING' },
              archive: { type: 'BOOLEAN' },
              markRead: { type: 'BOOLEAN' },
              star: { type: 'BOOLEAN' },
              neverSpam: { type: 'BOOLEAN' },
            },
          },
        },
        required: ['type', 'title', 'reasoning'],
      },
    },
  },
  required: ['summary', 'actions'],
};

export function buildRefactorPrompt(
  input: Omit<GeminiRefactorInput, 'apiKey' | 'model'>
): string {
  const labelIdToName = new Map<string, string>();
  for (const l of input.existingLabels) {
    labelIdToName.set(l.id, l.name);
  }

  const userLabels = input.existingLabels
    .filter((l) => l.type === 'user')
    .map((l) => l.name)
    .sort((a, b) => a.localeCompare(b));

  const filterDigest = input.existingFilters.map((f) => {
    const addIds = f.action.addLabelIds ?? [];
    const removeIds = f.action.removeLabelIds ?? [];
    return {
      id: f.id,
      criteria: f.criteria,
      addLabels: addIds.filter((id) => id !== 'STARRED').map((id) => labelIdToName.get(id) ?? id),
      archive: removeIds.includes('INBOX'),
      markRead: removeIds.includes('UNREAD'),
      star: addIds.includes('STARRED'),
      neverSpam: removeIds.includes('SPAM'),
    };
  });

  const sections = [
    'You are an expert Gmail taxonomy and filter architect.',
    'Review the user\'s existing Gmail labels and filter rules and propose clean, practical refactoring actions.',
    '',
    'Supported action types:',
    '- rename_label: Rename or nest an existing label into a cleaner hierarchy (e.g. "Subito" -> "Shopping/Subito"). Provide exact sourceLabelName and targetLabelName.',
    '- merge_labels: Consolidate a redundant/overlapping label into a single target label. Provide exact sourceLabelName and targetLabelName.',
    '- update_filter: Broaden, tighten, or clean up an existing filter\'s criteria/actions. Provide exact filterId, newCriteria, and newActions.',
    '- delete_filter: Remove duplicate or obsolete filters. Provide exact filterId.',
    '',
    'Guidelines:',
    '- Only propose high-value improvements; if the setup is already clean, return fewer actions or an empty list.',
    '- Always use exact existing label names for sourceLabelName and exact filter IDs for filterId.',
    '- Default archive=true (Skip Inbox) on any updated filter so emails go straight to their label unless the user explicitly requests otherwise.',
    '- Do NOT use Google\'s automatic Gmail categories (`category:*` or `CATEGORY_*`). If existing filters rely on Google automatic categories, propose replacing them with clean sender/content-based user labels.',
    '- Keep proposals safe and reversible where possible (prefer rename/merge over deleting useful filters).',
  ];

  if (input.customInstructions?.trim()) {
    sections.push('', `User Refactoring Goals:\n${input.customInstructions.trim()}`);
  }

  sections.push(
    '',
    `Existing User Labels (${userLabels.length}):`,
    userLabels.length > 0 ? userLabels.join(', ') : '(none)',
    '',
    `Existing Filter Rules (${filterDigest.length}):`,
    filterDigest.length > 0 ? JSON.stringify(filterDigest) : '(none)'
  );

  return sections.join('\n');
}

function buildFilterSnapshotMap(
  existingFilters: GmailFilter[],
  existingLabels: GmailLabel[]
): Map<string, FilterSnapshot> {
  const labelIdToName = new Map<string, string>();
  for (const l of existingLabels) {
    labelIdToName.set(l.id, l.name);
  }
  const map = new Map<string, FilterSnapshot>();
  for (const f of existingFilters) {
    const addIds = f.action.addLabelIds ?? [];
    const removeIds = f.action.removeLabelIds ?? [];
    map.set(f.id, {
      criteria: {
        from: f.criteria.from,
        to: f.criteria.to,
        subject: f.criteria.subject,
        query: f.criteria.query,
        negatedQuery: f.criteria.negatedQuery,
        hasAttachment: f.criteria.hasAttachment,
      },
      labelNames: addIds
        .filter((id) => id !== 'STARRED')
        .map((id) => labelIdToName.get(id) ?? id),
      archive: removeIds.includes('INBOX'),
      markRead: removeIds.includes('UNREAD'),
      star: addIds.includes('STARRED'),
      neverSpam: removeIds.includes('SPAM'),
    });
  }
  return map;
}

function normalizeRefactorActions(
  rawActions: Array<Partial<ProposedRefactorAction>> | undefined,
  existingFilters: GmailFilter[],
  existingLabels: GmailLabel[]
): ProposedRefactorAction[] {
  const filterMap = buildFilterSnapshotMap(existingFilters, existingLabels);
  return (rawActions ?? [])
    .map((a, idx): ProposedRefactorAction => {
      const filterId = a.filterId?.trim() || undefined;
      return {
        id: `refactor-${Date.now()}-${idx + 1}`,
        type:
          a.type === 'rename_label' ||
          a.type === 'merge_labels' ||
          a.type === 'update_filter' ||
          a.type === 'delete_filter'
            ? a.type
            : 'rename_label',
        title: (a.title || `Refactor ${idx + 1}`).trim(),
        reasoning: (a.reasoning || '').trim(),
        sourceLabelName: a.sourceLabelName ? sanitizeLabelName(a.sourceLabelName) : undefined,
        targetLabelName: a.targetLabelName ? sanitizeLabelName(a.targetLabelName) : undefined,
        filterId,
        currentFilter: filterId ? filterMap.get(filterId) : undefined,
        newCriteria: a.newCriteria
          ? {
              from: a.newCriteria.from?.trim() || undefined,
              to: a.newCriteria.to?.trim() || undefined,
              subject: a.newCriteria.subject?.trim() || undefined,
              query: a.newCriteria.query?.trim() || undefined,
              negatedQuery: a.newCriteria.negatedQuery?.trim() || undefined,
              hasAttachment: Boolean(a.newCriteria.hasAttachment),
            }
          : undefined,
        newActions: a.newActions?.labelName
          ? {
              labelName: sanitizeLabelName(a.newActions.labelName),
              archive: a.newActions.archive !== false,
              markRead: Boolean(a.newActions.markRead),
              star: Boolean(a.newActions.star),
              neverSpam: Boolean(a.newActions.neverSpam),
            }
          : undefined,
        selected: true,
      };
    })
    .filter((a) => {
      if (a.type === 'rename_label' || a.type === 'merge_labels') {
        return Boolean(a.sourceLabelName && a.targetLabelName);
      }
      if (a.type === 'delete_filter') return Boolean(a.filterId);
      if (a.type === 'update_filter') {
        return Boolean(a.filterId && a.newCriteria && a.newActions?.labelName);
      }
      return false;
    });
}

export async function generateRefactorSuggestions(
  input: GeminiRefactorInput,
  fetchFn: typeof fetch = (url, init) => globalThis.fetch(url, init)
): Promise<GeminiRefactorOutput> {
  if (!input.apiKey.trim()) {
    throw new Error('Please configure your Gemini API key in Settings first.');
  }

  const userLabels = input.existingLabels.filter((l) => l.type === 'user');
  if (userLabels.length === 0 && input.existingFilters.length === 0) {
    return {
      summary: 'You do not have any custom labels or filters to refactor yet.',
      actions: [],
    };
  }

  const model = input.model.trim() || 'gemini-3.8-flash';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(input.apiKey.trim())}`;
  const prompt = buildRefactorPrompt(input);

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: REFACTOR_RESPONSE_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // Ignore parse errors
    }
    throw new Error(`Gemini API error: ${detail}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed: { summary?: string; actions?: Array<Partial<ProposedRefactorAction>> };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned invalid JSON for refactor suggestions.');
  }

  const actions = normalizeRefactorActions(
    parsed.actions,
    input.existingFilters,
    input.existingLabels
  );

  return {
    summary: (parsed.summary || `Suggested ${actions.length} refactor action(s).`).trim(),
    actions,
  };
}

export async function refineRefactorSuggestions(
  input: {
    apiKey: string;
    model: string;
    currentActions: ProposedRefactorAction[];
    refinementPrompt: string;
    existingLabels: GmailLabel[];
    existingFilters: GmailFilter[];
  },
  fetchFn: typeof fetch = (url, init) => globalThis.fetch(url, init)
): Promise<GeminiRefactorOutput> {
  if (!input.apiKey.trim()) {
    throw new Error('Please configure your Gemini API key in Settings first.');
  }
  if (!input.refinementPrompt.trim()) {
    throw new Error('Please enter instructions for how you want to modify the refactor proposals.');
  }

  const basePrompt = buildRefactorPrompt({
    existingLabels: input.existingLabels,
    existingFilters: input.existingFilters,
  });

  const prompt = [
    basePrompt,
    '',
    `Current Proposed Refactors (${input.currentActions.length}):`,
    JSON.stringify(
      input.currentActions.map((a) => ({
        type: a.type,
        title: a.title,
        reasoning: a.reasoning,
        sourceLabelName: a.sourceLabelName,
        targetLabelName: a.targetLabelName,
        filterId: a.filterId,
        newCriteria: a.newCriteria,
        newActions: a.newActions,
      }))
    ),
    '',
    `User Refinement Request:\n${input.refinementPrompt.trim()}`,
    '',
    'Update, rename, add, or remove proposals to match the User Refinement Request and return the complete updated list.',
  ].join('\n');

  const model = input.model.trim() || 'gemini-3.8-flash';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(input.apiKey.trim())}`;

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: REFACTOR_RESPONSE_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // Ignore parse errors
    }
    throw new Error(`Gemini API error: ${detail}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed: { summary?: string; actions?: Array<Partial<ProposedRefactorAction>> };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned invalid JSON for refined refactor suggestions.');
  }

  const actions = normalizeRefactorActions(
    parsed.actions,
    input.existingFilters,
    input.existingLabels
  );

  return {
    summary: (parsed.summary || `Updated ${actions.length} refactor proposal(s).`).trim(),
    actions,
  };
}

export interface GeminiLabelDescriptionInput {
  apiKey: string;
  model: string;
  labelName: string;
  userPrompt: string;
  existingLabels: GmailLabel[];
  existingFilters: GmailFilter[];
  existingLabelDescriptions?: LabelDescriptionsMap;
}

const LABEL_DESCRIPTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    description: {
      type: 'STRING',
      description:
        'A clear, actionable 2-3 sentence specification of what emails belong in this Gmail label, what should be excluded, and the default handling (e.g. skip inbox, mark read, star).',
    },
  },
  required: ['description'],
};

export async function generateLabelDescription(
  input: GeminiLabelDescriptionInput,
  fetchFn: typeof fetch = (url, init) => globalThis.fetch(url, init)
): Promise<{ labelName: string; description: string }> {
  if (!input.apiKey.trim()) {
    throw new Error('Please configure your Gemini API key in Settings first.');
  }
  const cleanLabel = sanitizeLabelName(input.labelName);
  if (!cleanLabel) {
    throw new Error('Please choose or enter a label name first.');
  }
  if (!input.userPrompt.trim()) {
    throw new Error('Please enter a prompt describing what this label should do.');
  }

  const labelIdToName = new Map<string, string>();
  for (const l of input.existingLabels) {
    labelIdToName.set(l.id, l.name);
  }
  const userLabels = input.existingLabels
    .filter((l) => l.type === 'user')
    .map((l) => l.name)
    .sort((a, b) => a.localeCompare(b));

  const relatedFilters = input.existingFilters
    .filter((f) =>
      (f.action.addLabelIds ?? []).some(
        (id) => (labelIdToName.get(id) ?? '').toLowerCase() === cleanLabel.toLowerCase()
      )
    )
    .map((f) => ({ criteria: f.criteria, action: f.action }));

  const otherDescriptions = input.existingLabelDescriptions
    ? Object.fromEntries(
        Object.entries(input.existingLabelDescriptions).map(([k, v]) => [k, v.description])
      )
    : {};

  const prompt = [
    'You are an expert Gmail organization assistant.',
    `Write a clear, concise, actionable description (2-3 sentences) defining what the Gmail label "${cleanLabel}" should do based on the user's request.`,
    '',
    'Guidelines:',
    '- Specify clearly what kinds of emails/senders belong in this label, any important exclusions to avoid overlap with sibling labels, and default handling (e.g., Skip Inbox / Mark read / Star).',
    '- Write in the same language as the user prompt.',
    '- Keep it crisp and directly usable as a rule specification for future automated email categorization.',
    '',
    `Target Label: ${cleanLabel}`,
    `User Prompt: ${input.userPrompt.trim()}`,
    `Existing User Labels (${userLabels.length}): ${userLabels.length > 0 ? userLabels.join(', ') : '(none)'}`,
    `Existing Filters for "${cleanLabel}": ${relatedFilters.length > 0 ? JSON.stringify(relatedFilters) : '(none)'}`,
    `Other Saved Label Descriptions: ${Object.keys(otherDescriptions).length > 0 ? JSON.stringify(otherDescriptions) : '(none)'}`,
  ].join('\n');

  const model = input.model.trim() || 'gemini-3.8-flash';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(input.apiKey.trim())}`;

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: LABEL_DESCRIPTION_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // Ignore
    }
    throw new Error(`Gemini API error: ${detail}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned an empty description.');
  }

  let parsed: { description?: string };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned invalid JSON for label description.');
  }

  const description = (parsed.description || '').trim();
  if (!description) {
    throw new Error('Gemini returned an empty description.');
  }

  return { labelName: cleanLabel, description };
}

const ALL_LABEL_DESCRIPTIONS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    descriptions: {
      type: 'ARRAY',
      description: 'One concise, boundary-aware description per existing Gmail user label.',
      items: {
        type: 'OBJECT',
        properties: {
          labelName: { type: 'STRING', description: 'Exact existing user label name.' },
          description: {
            type: 'STRING',
            description:
              '2-3 sentences explaining what emails belong in this label, default handling (e.g. Skip Inbox), and explicit exceptions for overlapping sibling labels (e.g. "Excludes TLDR tech newsletters, which are handled by Newsletters/TLDR").',
          },
        },
        required: ['labelName', 'description'],
      },
    },
  },
  required: ['descriptions'],
};

export async function generateAllLabelDescriptions(
  input: {
    apiKey: string;
    model: string;
    existingLabels: GmailLabel[];
    existingFilters: GmailFilter[];
    existingLabelNotes?: LabelSenderNotesMap;
    existingLabelDescriptions?: LabelDescriptionsMap;
  },
  fetchFn: typeof fetch = (url, init) => globalThis.fetch(url, init)
): Promise<ProposedLabelDescription[]> {
  if (!input.apiKey.trim()) {
    throw new Error('Please configure your Gemini API key in Settings first.');
  }

  const userLabels = input.existingLabels
    .filter((l) => l.type === 'user')
    .map((l) => l.name)
    .sort((a, b) => a.localeCompare(b));

  if (userLabels.length === 0) {
    return [];
  }

  const labelIdToName = new Map<string, string>();
  for (const l of input.existingLabels) {
    labelIdToName.set(l.id, l.name);
  }

  const filterDigest = input.existingFilters.map((f) => {
    const addIds = f.action.addLabelIds ?? [];
    const removeIds = f.action.removeLabelIds ?? [];
    return {
      criteria: f.criteria,
      addLabels: addIds.filter((id) => id !== 'STARRED').map((id) => labelIdToName.get(id) ?? id),
      archive: removeIds.includes('INBOX'),
      markRead: removeIds.includes('UNREAD'),
      star: addIds.includes('STARRED'),
      neverSpam: removeIds.includes('SPAM'),
    };
  });

  const notesDigest =
    input.existingLabelNotes && Object.keys(input.existingLabelNotes).length > 0
      ? Object.fromEntries(
          Object.entries(input.existingLabelNotes).map(([lbl, senders]) => [
            lbl,
            Object.fromEntries(Object.entries(senders).map(([s, m]) => [s, m.note])),
          ])
        )
      : null;

  const existingDescDigest =
    input.existingLabelDescriptions && Object.keys(input.existingLabelDescriptions).length > 0
      ? Object.fromEntries(
          Object.entries(input.existingLabelDescriptions).map(([lbl, m]) => [lbl, m.description])
        )
      : null;

  const prompt = [
    'You are an expert Gmail taxonomy architect.',
    'Generate a clear, concise description (2-3 sentences) for EVERY existing user label listed below.',
    '',
    'Requirements for EVERY label description:',
    '1. Clearly state what kinds of emails and senders belong in this label and the expected handling (e.g. Skip Inbox by default).',
    '2. EXPLICITLY state exceptions and boundaries against overlapping sibling labels (for example: if both "Dev" and "Newsletters/TLDR" exist, state in "Dev" that tech newsletters like TLDR do NOT go in "Dev" because they are already handled by "Newsletters/TLDR"; if "Finance/PayPal" and "Finance/Banking" exist, clarify their exact boundary).',
    '3. Cover EVERY label in Existing User Labels using its exact label name.',
    '4. Respect any existing saved descriptions or sender notes while sharpening boundary exceptions.',
    '',
    `Existing User Labels (${userLabels.length}):`,
    userLabels.join(', '),
    '',
    `Existing Filter Rules (${filterDigest.length}):`,
    filterDigest.length > 0 ? JSON.stringify(filterDigest) : '(none)',
    '',
    `Saved Sender Notes:`,
    notesDigest ? JSON.stringify(notesDigest) : '(none)',
    '',
    `Previously Saved Descriptions:`,
    existingDescDigest ? JSON.stringify(existingDescDigest) : '(none)',
  ].join('\n');

  const model = input.model.trim() || 'gemini-3.8-flash';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(input.apiKey.trim())}`;

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: ALL_LABEL_DESCRIPTIONS_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // Ignore
    }
    throw new Error(`Gemini API error: ${detail}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed: { descriptions?: Array<{ labelName?: string; description?: string }> };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned invalid JSON for label descriptions.');
  }

  return (parsed.descriptions ?? [])
    .map((item): ProposedLabelDescription => ({
      labelName: sanitizeLabelName(item.labelName || ''),
      description: (item.description || '').trim(),
      selected: true,
      saved: false,
    }))
    .filter((item) => Boolean(item.labelName && item.description));
}

const COHERENCE_CHECK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    status: {
      type: 'STRING',
      enum: ['coherent', 'needs_confirmation', 'incoherent'],
      description:
        'coherent = 100% matches label description & exceptions (leave description untouched); needs_confirmation = plausible fit but stretches description/edge case; incoherent = violates description or explicit exception.',
    },
    reason: {
      type: 'STRING',
      description: 'Concise 1-2 sentence explanation of why the operation is coherent, borderline, or conflicting.',
    },
    suggestedDescription: {
      type: 'STRING',
      description:
        'Only for needs_confirmation: a proposed updated 2-3 sentence label description that cleanly accommodates this operation.',
    },
  },
  required: ['status', 'reason'],
};

export async function checkOperationCoherence(
  input: {
    apiKey: string;
    model: string;
    labelName: string;
    operationSummary: string;
    existingLabelDescriptions: LabelDescriptionsMap;
    existingLabelNotes?: LabelSenderNotesMap;
  },
  fetchFn: typeof fetch = (url, init) => globalThis.fetch(url, init)
): Promise<CoherenceCheckResult> {
  const cleanLabel = sanitizeLabelName(input.labelName);
  const matchingEntry = Object.entries(input.existingLabelDescriptions).find(
    ([name]) => name.toLowerCase() === cleanLabel.toLowerCase()
  );

  if (!matchingEntry) {
    return {
      status: 'coherent',
      reason: 'No saved description exists for this label yet.',
    };
  }

  if (!input.apiKey.trim()) {
    return {
      status: 'coherent',
      reason: 'Skipped coherence check (no Gemini API key).',
    };
  }

  const [exactLabelName, labelMeta] = matchingEntry;
  const senderNotes = input.existingLabelNotes?.[exactLabelName]
    ? Object.fromEntries(
        Object.entries(input.existingLabelNotes[exactLabelName]).map(([s, m]) => [s, m.note])
      )
    : null;
  const otherDescriptions = Object.fromEntries(
    Object.entries(input.existingLabelDescriptions)
      .filter(([name]) => name !== exactLabelName)
      .map(([name, m]) => [name, m.description])
  );

  const prompt = [
    'You are a strict Gmail label taxonomy guardian.',
    `Check whether the proposed operation for label "${exactLabelName}" is coherent with the label's saved description, exceptions, and existing sender notes.`,
    '',
    'Decision rules:',
    '- Return status="coherent" if the operation fits 100% cleanly within the saved description and violates zero exceptions (the description should remain untouched).',
    '- Return status="needs_confirmation" if the operation is NOT 100% covered by the description, or stretches its scope, yet could reasonably make sense. Provide a concise `reason` AND a `suggestedDescription` that updates the label description if the user confirms.',
    '- Return status="incoherent" if the operation clearly contradicts the label description or violates an explicit exception (e.g. placing a sender that belongs in a sibling label). Provide a concise `reason` citing the conflict.',
    '',
    `Target Label: ${exactLabelName}`,
    `Saved Label Description: ${labelMeta.description}`,
    `Saved Sender Notes for "${exactLabelName}": ${senderNotes ? JSON.stringify(senderNotes) : '(none)'}`,
    `Other Label Descriptions: ${Object.keys(otherDescriptions).length > 0 ? JSON.stringify(otherDescriptions) : '(none)'}`,
    '',
    `Proposed Operation:\n${input.operationSummary}`,
  ].join('\n');

  const model = input.model.trim() || 'gemini-3.8-flash';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(input.apiKey.trim())}`;

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: COHERENCE_CHECK_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    // Non-blocking fallback if API transiently fails
    return {
      status: 'coherent',
      reason: 'Could not verify coherence right now.',
    };
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    return { status: 'coherent', reason: 'Empty coherence check response.' };
  }

  try {
    const parsed = JSON.parse(rawText) as Partial<CoherenceCheckResult>;
    const status =
      parsed.status === 'coherent' ||
      parsed.status === 'needs_confirmation' ||
      parsed.status === 'incoherent'
        ? parsed.status
        : 'coherent';
    return {
      status,
      reason: (parsed.reason || '').trim() || 'Coherence check completed.',
      suggestedDescription: parsed.suggestedDescription?.trim() || undefined,
    };
  } catch {
    return { status: 'coherent', reason: 'Invalid coherence check JSON.' };
  }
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
