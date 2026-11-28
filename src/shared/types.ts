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
  reusesExistingLabel?: boolean;
  selected?: boolean;
  applied?: boolean;
  appliedFilterId?: string;
  retroactiveCount?: number;
}

export interface AnalysisResult {
  analyzedCount: number;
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

export type RefactorActionType =
  | 'rename_label'
  | 'merge_labels'
  | 'update_filter'
  | 'delete_filter';

export interface ProposedRefactorAction {
  id: string;
  type: RefactorActionType;
  title: string;
  reasoning: string;
  sourceLabelName?: string;
  targetLabelName?: string;
  filterId?: string;
  newCriteria?: RuleCriteria;
  newActions?: RuleActions;
  selected?: boolean;
  applied?: boolean;
}

export interface RefactorAnalysisResult {
  existingLabelCount: number;
  existingFilterCount: number;
  summary: string;
  actions: ProposedRefactorAction[];
}

export interface ApplyRefactorResult {
  actionId: string;
  detail: string;
}

export interface AuthStatus {
  signedIn: boolean;
  email?: string;
  expiresAt?: number;
  redirectUri: string;
  hasClientId: boolean;
  hasGeminiKey: boolean;
}

export type ExtensionMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: Partial<ExtensionSettings> }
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
      type: 'ANALYZE_REFACTOR';
      customInstructions?: string;
    }
  | {
      type: 'APPLY_REFACTOR_ACTION';
      action: ProposedRefactorAction;
    }
  | {
      type: 'APPLY_REFACTOR_BATCH';
      actions: ProposedRefactorAction[];
    }
  | {
      type: 'APPLY_RULE';
      rule: ProposedLabelRule;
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
