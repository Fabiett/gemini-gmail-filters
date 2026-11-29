export interface ExtensionSettings {
  geminiApiKey: string;
  geminiModel: string;
  googleClientId: string;
  maxEmailsToAnalyze: number;
  customInstructions: string;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  geminiApiKey: '',
  geminiModel: 'gemini-3.8-flash',
  googleClientId: '',
  maxEmailsToAnalyze: 200,
  customInstructions: '',
};

export interface OAuthTokenData {
  accessToken: string;
  expiresAt: number; // epoch ms
  email?: string;
}

export interface GmailLabel {
  id: string;
  name: string;
  type: 'system' | 'user' | string;
}

export interface GmailFilterCriteria {
  from?: string;
  to?: string;
  subject?: string;
  query?: string;
  negatedQuery?: string;
  hasAttachment?: boolean;
}

export interface GmailFilterAction {
  addLabelIds?: string[];
  removeLabelIds?: string[];
  forward?: string;
}

export interface GmailFilter {
  id: string;
  criteria: GmailFilterCriteria;
  action: GmailFilterAction;
}

export interface EmailSummary {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  listId?: string;
  labelIds: string[];
  hasAttachment: boolean;
}

export interface SenderProfile {
  senderEmail: string;
  displayName: string;
  emailCount: number;
  coherence: 'high' | 'medium' | 'low';
  coherenceScore: number;
  commonTerms: string[];
  hasListId: boolean;
  currentLabels: string[];
  samples: Array<{
    subject: string;
    snippet: string;
    hasAttachment: boolean;
  }>;
}

export interface SenderNote {
  sender: string;
  note: string;
}

export type LabelSenderNotesMap = Record<
  string,
  Record<string, { note: string; updatedAt: number }>
>;

export type LabelDescriptionsMap = Record<
  string,
  { description: string; updatedAt: number }
>;

export interface ProposedLabelDescription {
  labelName: string;
  description: string;
  suggestedNewName?: string;
  renameReason?: string;
  applyRename?: boolean;
  selected?: boolean;
  saved?: boolean;
}

export interface CoherenceCheckResult {
  status: 'coherent' | 'needs_confirmation' | 'incoherent';
  reason: string;
  suggestedDescription?: string;
}

export interface RuleCriteria {
  from?: string;
  to?: string;
  subject?: string;
  query?: string;
  negatedQuery?: string;
  hasAttachment?: boolean;
}

export interface RuleActions {
  labelName: string;
  archive: boolean;
  markRead: boolean;
  star: boolean;
  neverSpam: boolean;
}

export interface ProposedLabelRule {
  id: string;
  title: string;
  reasoning: string;
  confidence: 'high' | 'medium' | 'low';
  criteria: RuleCriteria;
  actions: RuleActions;
  matchedSubjects: string[];
  senderNotes?: SenderNote[];
  reusesExistingLabel?: boolean;
  selected?: boolean;
  applied?: boolean;
  appliedFilterId?: string;
  retroactiveCount?: number;
}

export interface AnalysisResult {
  analyzedCount: number;
  senderCount?: number;
  skippedCount?: number;
  existingLabelCount: number;
  existingFilterCount: number;
  existingLabelNames?: string[];
  rules: ProposedLabelRule[];
  summary: string;
}

export interface ApplyRuleResult {
  ruleId: string;
  labelId: string;
  labelName: string;
  labelCreated: boolean;
  filterId: string;
  retroactiveModifiedCount: number;
}

export interface AuthStatus {
  signedIn: boolean;
  email?: string;
  expiresAt?: number;
  redirectUri: string;
  hasClientId: boolean;
  hasGeminiKey: boolean;
}

export interface InboxAlignmentPreview {
  skipInboxLabels: string[];
  days: number;
  filtersToUpdate: Array<{
    id: string;
    criteriaSummary: string;
    labelNames: string[];
    currentArchive: boolean;
    desiredArchive: boolean;
  }>;
  restoreByLabel: Array<{
    labelName: string;
    count: number;
  }>;
  totalMessagesToRestore: number;
  descriptionsToUpdate: string[];
}

export interface InboxAlignmentResult {
  updatedFiltersCount: number;
  restoredMessagesCount: number;
  updatedDescriptionsCount: number;
  labelDescriptions: LabelDescriptionsMap;
}

export type ExtensionMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: Partial<ExtensionSettings> }
  | { type: 'GET_LABEL_NOTES' }
  | { type: 'SYNC_LABEL_NOTES'; notes: LabelSenderNotesMap }
  | { type: 'GET_USER_LABELS' }
  | { type: 'GET_LABEL_DESCRIPTIONS' }
  | { type: 'SAVE_LABEL_DESCRIPTION'; labelName: string; description: string }
  | {
      type: 'SAVE_LABEL_DESCRIPTIONS_BATCH';
      items: Array<{ labelName: string; description: string }>;
    }
  | { type: 'DELETE_LABEL_DESCRIPTION'; labelName: string }
  | { type: 'GENERATE_LABEL_DESCRIPTION'; labelName: string; userPrompt: string }
  | { type: 'GENERATE_ALL_LABEL_DESCRIPTIONS' }
  | { type: 'CHANGE_LABEL_LOGIC'; userPrompt: string }
  | { type: 'RENAME_GMAIL_LABEL'; oldName: string; newName: string }
  | {
      type: 'CHECK_LABEL_COHERENCE';
      labelName: string;
      operationSummary: string;
    }
  | { type: 'GET_AUTH_STATUS' }
  | { type: 'SIGN_IN' }
  | { type: 'SIGN_OUT' }
  | {
      type: 'ANALYZE_EMAILS';
      options?: {
        query?: string;
        maxEmails?: number;
        customInstructions?: string;
        skipLabeled?: boolean;
      };
    }
  | {
      type: 'REFINE_RULES';
      currentRules: ProposedLabelRule[];
      refinementPrompt: string;
    }
  | {
      type: 'APPLY_RULE';
      rule: ProposedLabelRule;
      applyRetroactively?: boolean;
    }
  | {
      type: 'PREVIEW_INBOX_ALIGNMENT';
      skipInboxLabels: string[];
      days: number;
    }
  | {
      type: 'APPLY_INBOX_ALIGNMENT';
      skipInboxLabels: string[];
      days: number;
    }
  | {
      type: 'ENSURE_UNLABELED_RULE';
      applyRetroactively?: boolean;
    }
  | {
      type: 'APPLY_RULES_BATCH';
      rules: ProposedLabelRule[];
      applyRetroactively?: boolean;
    };

export interface ExtensionResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}
