import { RuntimeLike, sendExtensionMessage, sendLongExtensionMessage } from '../shared/messaging';
import { buildGmailSearchQuery, exportRulesToGmailXml } from '../shared/rule-utils';
import {
  AnalysisResult,
  ApplyRefactorResult,
  ApplyRuleResult,
  AuthStatus,
  CoherenceCheckResult,
  DEFAULT_SETTINGS,
  ExtensionSettings,
  GmailLabel,
  LabelDescriptionsMap,
  LabelSenderNotesMap,
  ProposedLabelDescription,
  ProposedLabelRule,
  ProposedRefactorAction,
  RefactorAnalysisResult,
} from '../shared/types';
import { PANEL_STYLES } from './styles';
import { detectGmailTheme, GmailTheme } from './theme';

const PAGE_LABEL_DESCRIPTIONS_KEY = 'ggf_gmail_label_descriptions_v1';

type ActiveView = 'analyze' | 'refactor' | 'labels' | 'settings';

export interface PanelOptions {
  runtime?: RuntimeLike;
  onPreviewSearch?: (query: string) => void;
  doc?: Document;
}

function createSvgIcon(pathD: string, size = 18, viewBox = '0 0 24 24'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathD);
  svg.appendChild(path);
  return svg;
}

function createSparkleLogo(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ggf-logo');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute(
    'd',
    'M12 2C13.2 7.4 16.6 10.8 22 12C16.6 13.2 13.2 16.6 12 22C10.8 16.6 7.4 13.2 2 12C7.4 10.8 10.8 7.4 12 2Z'
  );
  path.setAttribute('fill', 'var(--ggf-primary)');
  svg.appendChild(path);
  return svg;
}

export class GmailFilterPanel {
  private readonly doc: Document;
  private readonly runtime?: RuntimeLike;
  private readonly onPreviewSearch: (query: string) => void;
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private root: HTMLDivElement;

  private isOpen = false;
  private activeView: ActiveView = 'analyze';
  private theme: GmailTheme = 'light';
  private settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
  private authStatus: AuthStatus = {
    signedIn: false,
    redirectUri: '',
    hasClientId: false,
    hasGeminiKey: false,
  };

  private searchScope = 'in:inbox';
  private skipLabeled = true;
  private refinementPrompt = '';
  private refactorInstructions = '';
  private refactorRefinementPrompt = '';
  private showControlsExpanded = false;
  private showRefactorControlsExpanded = false;
  private applyRetroactively = true;
  private loading = false;
  private refining = false;
  private loadingMessage = '';
  private applyingRuleId: string | null = null;
  private applyingRefactorId: string | null = null;
  private errorBanner: string | null = null;
  private successBanner: string | null = null;
  private analysis: AnalysisResult | null = null;
  private refactorAnalysis: RefactorAnalysisResult | null = null;
  private labelNotes: LabelSenderNotesMap = {};
  private labelDescriptions: LabelDescriptionsMap = {};
  private userLabels: GmailLabel[] = [];
  private descLabelName = '';
  private descUserPrompt = '';
  private descDraft = '';
  private proposedDescriptions: ProposedLabelDescription[] = [];
  private generatingDesc = false;
  private coherenceReviews = new Map<
    string,
    {
      labelName: string;
      result: CoherenceCheckResult;
      updateDescription: boolean;
      showRedirect: boolean;
      redirectPrompt: string;
    }
  >();

  constructor(options: PanelOptions = {}) {
    this.doc = options.doc ?? document;
    this.runtime = options.runtime;
    this.onPreviewSearch =
      options.onPreviewSearch ??
      ((query: string) => {
        if (this.doc.defaultView) {
          this.doc.defaultView.location.hash = `#search/${encodeURIComponent(query)}`;
        }
      });

    this.host = this.doc.createElement('div');
    this.host.id = 'ggf-panel-host';
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const style = this.doc.createElement('style');
    style.textContent = PANEL_STYLES;
    this.shadow.appendChild(style);

    this.root = this.doc.createElement('div');
    this.root.className = 'ggf-root ggf-hidden';
    this.root.setAttribute('role', 'complementary');
    this.root.setAttribute('aria-label', 'Gemini Label Rules');
    this.shadow.appendChild(this.root);

    this.doc.body.appendChild(this.host);
    this.syncTheme();
    this.render();
  }

  public getShadowRoot(): ShadowRoot {
    return this.shadow;
  }

  public syncTheme(): void {
    this.theme = detectGmailTheme(this.doc);
    this.root.setAttribute('data-theme', this.theme);
  }

  public async open(): Promise<void> {
    this.isOpen = true;
    this.syncTheme();
    this.root.classList.remove('ggf-hidden');
    await this.refreshState();
  }

  public close(): void {
    this.isOpen = false;
    this.root.classList.add('ggf-hidden');
  }

  public async toggle(): Promise<void> {
    if (this.isOpen) {
      this.close();
    } else {
      await this.open();
    }
  }

  public destroy(): void {
    this.host.remove();
  }

  private async callBg<T>(msg: Parameters<typeof sendExtensionMessage>[0]): Promise<T> {
    return sendExtensionMessage<T>(msg, this.runtime);
  }

  private readPageLabelDescriptions(): LabelDescriptionsMap {
    try {
      const storage = this.doc.defaultView?.localStorage;
      if (!storage) return {};
      const raw = storage.getItem(PAGE_LABEL_DESCRIPTIONS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as LabelDescriptionsMap;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writePageLabelDescriptions(map: LabelDescriptionsMap): void {
    try {
      const storage = this.doc.defaultView?.localStorage;
      if (!storage) return;
      storage.setItem(PAGE_LABEL_DESCRIPTIONS_KEY, JSON.stringify(map));
    } catch {
      // Ignore quota / security errors
    }
  }

  public async refreshState(): Promise<void> {
    try {
      const [settings, auth] = await Promise.all([
        this.callBg<ExtensionSettings>({ type: 'GET_SETTINGS' }),
        this.callBg<AuthStatus>({ type: 'GET_AUTH_STATUS' }),
      ]);
      this.settings = settings;
      this.authStatus = auth;
      try {
        const [notes, extDescriptions] = await Promise.all([
          this.callBg<LabelSenderNotesMap>({ type: 'GET_LABEL_NOTES' }),
          this.callBg<LabelDescriptionsMap>({ type: 'GET_LABEL_DESCRIPTIONS' }),
        ]);
        if (notes && typeof notes === 'object') {
          this.labelNotes = notes;
        }
        const pageDescriptions = this.readPageLabelDescriptions();
        const merged: LabelDescriptionsMap = {
          ...(extDescriptions && typeof extDescriptions === 'object' ? extDescriptions : {}),
        };
        const toSyncToExt: Array<{ labelName: string; description: string }> = [];
        for (const [label, meta] of Object.entries(pageDescriptions)) {
          if (!meta?.description) continue;
          const existing = merged[label];
          if (!existing || (meta.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
            merged[label] = meta;
            toSyncToExt.push({ labelName: label, description: meta.description });
          }
        }
        this.labelDescriptions = merged;
        this.writePageLabelDescriptions(merged);
        if (toSyncToExt.length > 0) {
          await this.callBg<LabelDescriptionsMap>({
            type: 'SAVE_LABEL_DESCRIPTIONS_BATCH',
            items: toSyncToExt,
          }).catch(() => {});
        }
      } catch {
        // Non-fatal in minimal test mocks
      }
      if (auth.signedIn) {
        try {
          const labels = await this.callBg<GmailLabel[]>({ type: 'GET_USER_LABELS' });
          if (Array.isArray(labels)) {
            this.userLabels = labels;
          }
        } catch {
          // Non-fatal
        }
      }
      if (!auth.hasClientId || !auth.hasGeminiKey) {
        this.activeView = 'settings';
      }
      this.errorBanner = null;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  private async handleSignIn(): Promise<void> {
    this.loading = true;
    this.loadingMessage = 'Signing in to Google...';
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      this.authStatus = await this.callBg<AuthStatus>({ type: 'SIGN_IN' });
      this.successBanner = `Connected as ${this.authStatus.email || 'Gmail account'}.`;
      if (this.authStatus.hasGeminiKey) {
        this.activeView = 'analyze';
      }
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleSignOut(): Promise<void> {
    this.errorBanner = null;
    this.successBanner = null;
    try {
      this.authStatus = await this.callBg<AuthStatus>({ type: 'SIGN_OUT' });
      this.successBanner = 'Disconnected Gmail account.';
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  private async handleAnalyze(): Promise<void> {
    this.loading = true;
    this.loadingMessage = 'Reading emails & asking Gemini...';
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      this.analysis = await sendLongExtensionMessage<AnalysisResult>(
        {
          type: 'ANALYZE_EMAILS',
          options: {
            query: this.searchScope,
            maxEmails: this.settings.maxEmailsToAnalyze,
            customInstructions: this.settings.customInstructions,
            skipLabeled: this.skipLabeled,
          },
        },
        {
          runtime: this.runtime,
          onProgress: (text) => {
            this.loadingMessage = text;
            const lbl = this.shadow.querySelector<HTMLElement>(
              '[data-testid="analyze-btn"] .ggf-btn-label'
            );
            if (lbl) lbl.textContent = text;
          },
        }
      );
      for (const r of this.analysis.rules) {
        r.selected = true;
      }
      this.showControlsExpanded = false;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleRefineRules(): Promise<void> {
    if (!this.analysis) return;
    const prompt = this.refinementPrompt.trim();
    if (!prompt) return;

    const appliedRules = this.analysis.rules.filter((r) => r.applied);
    const editableRules = this.analysis.rules.filter((r) => !r.applied);
    if (editableRules.length === 0) return;

    this.refining = true;
    this.loadingMessage = 'Refining proposed rules with Gemini...';
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      const refined = await sendLongExtensionMessage<{
        summary: string;
        rules: ProposedLabelRule[];
        existingLabelNames?: string[];
        existingLabelCount?: number;
        existingFilterCount?: number;
      }>(
        {
          type: 'REFINE_RULES',
          currentRules: editableRules,
          refinementPrompt: prompt,
        },
        { runtime: this.runtime }
      );

      for (const r of refined.rules) {
        r.selected = true;
      }

      this.analysis = {
        ...this.analysis,
        summary: refined.summary,
        rules: [...appliedRules, ...refined.rules],
        existingLabelNames: refined.existingLabelNames ?? this.analysis.existingLabelNames,
        existingLabelCount: refined.existingLabelCount ?? this.analysis.existingLabelCount,
        existingFilterCount: refined.existingFilterCount ?? this.analysis.existingFilterCount,
      };
      this.refinementPrompt = '';
      this.successBanner = `Updated proposals (${refined.rules.length} rule(s)).`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.refining = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private hasSavedDescription(labelName: string): boolean {
    const target = labelName.trim().toLowerCase();
    if (!target) return false;
    return Object.keys(this.labelDescriptions).some((k) => k.trim().toLowerCase() === target);
  }

  private async handleApplyRule(
    rule: ProposedLabelRule,
    skipCoherenceCheck = false
  ): Promise<void> {
    this.applyingRuleId = rule.id;
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      if (!skipCoherenceCheck && this.hasSavedDescription(rule.actions.labelName)) {
        const check = await this.callBg<CoherenceCheckResult>({
          type: 'CHECK_LABEL_COHERENCE',
          labelName: rule.actions.labelName,
          operationSummary: `New filter "${rule.title}": criteria=${JSON.stringify(rule.criteria)}, label="${rule.actions.labelName}", archive=${rule.actions.archive}, reasoning="${rule.reasoning}"`,
        });
        if (check.status !== 'coherent') {
          this.coherenceReviews.set(rule.id, {
            labelName: rule.actions.labelName,
            result: check,
            updateDescription: check.status === 'needs_confirmation' && Boolean(check.suggestedDescription),
            showRedirect: check.status === 'incoherent',
            redirectPrompt: '',
          });
          return;
        }
      }

      const pendingReview = this.coherenceReviews.get(rule.id);
      if (
        pendingReview?.updateDescription &&
        pendingReview.result.suggestedDescription
      ) {
        this.labelDescriptions = await this.callBg<LabelDescriptionsMap>({
          type: 'SAVE_LABEL_DESCRIPTION',
          labelName: pendingReview.labelName,
          description: pendingReview.result.suggestedDescription,
        });
        this.writePageLabelDescriptions(this.labelDescriptions);
      }
      this.coherenceReviews.delete(rule.id);

      const result = await this.callBg<ApplyRuleResult>({
        type: 'APPLY_RULE',
        rule,
        applyRetroactively: this.applyRetroactively,
      });
      rule.applied = true;
      rule.appliedFilterId = result.filterId;
      rule.retroactiveCount = result.retroactiveModifiedCount;
      const retroMsg =
        result.retroactiveModifiedCount > 0
          ? ` and labeled ${result.retroactiveModifiedCount} existing email(s)`
          : '';
      this.successBanner = `Created filter for "${result.labelName}"${retroMsg}.`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.applyingRuleId = null;
      this.render();
    }
  }

  private async handleApplySelected(): Promise<void> {
    if (!this.analysis) return;
    const pendingSelected = this.analysis.rules.filter(
      (r) => !r.applied && r.selected !== false
    );
    if (pendingSelected.length === 0) return;

    this.loading = true;
    this.loadingMessage = `Applying ${pendingSelected.length} selected rule(s) to Gmail...`;
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      const results = await sendLongExtensionMessage<ApplyRuleResult[]>(
        {
          type: 'APPLY_RULES_BATCH',
          rules: pendingSelected,
          applyRetroactively: this.applyRetroactively,
        },
        { runtime: this.runtime }
      );
      for (const res of results) {
        const match = this.analysis.rules.find((r) => r.id === res.ruleId);
        if (match) {
          match.applied = true;
          match.appliedFilterId = res.filterId;
          match.retroactiveCount = res.retroactiveModifiedCount;
        }
      }
      this.successBanner = `Applied ${results.length} Gmail filter rule(s).`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleAnalyzeRefactor(): Promise<void> {
    this.loading = true;
    this.loadingMessage = 'Reviewing existing labels & filters...';
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      this.refactorAnalysis = await sendLongExtensionMessage<RefactorAnalysisResult>(
        {
          type: 'ANALYZE_REFACTOR',
          customInstructions: this.refactorInstructions,
        },
        {
          runtime: this.runtime,
          onProgress: (text) => {
            this.loadingMessage = text;
            const lbl = this.shadow.querySelector<HTMLElement>(
              '[data-testid="refactor-analyze-btn"] .ggf-btn-label'
            );
            if (lbl) lbl.textContent = text;
          },
        }
      );
      for (const a of this.refactorAnalysis.actions) {
        a.selected = true;
      }
      this.showRefactorControlsExpanded = false;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleRefineRefactor(): Promise<void> {
    if (!this.refactorAnalysis) return;
    const prompt = this.refactorRefinementPrompt.trim();
    if (!prompt) return;

    const appliedActions = this.refactorAnalysis.actions.filter((a) => a.applied);
    const editableActions = this.refactorAnalysis.actions.filter((a) => !a.applied);
    if (editableActions.length === 0) return;

    this.refining = true;
    this.loadingMessage = 'Refining refactor proposals...';
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      const refined = await sendLongExtensionMessage<RefactorAnalysisResult>(
        {
          type: 'REFINE_REFACTOR',
          currentActions: editableActions,
          refinementPrompt: prompt,
        },
        { runtime: this.runtime }
      );
      for (const a of refined.actions) {
        a.selected = true;
      }
      this.refactorAnalysis = {
        ...refined,
        actions: [...appliedActions, ...refined.actions],
      };
      this.refactorRefinementPrompt = '';
      this.successBanner = `Updated refactor proposals (${refined.actions.length}).`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.refining = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleApplyRefactorAction(
    action: ProposedRefactorAction,
    skipCoherenceCheck = false
  ): Promise<void> {
    this.applyingRefactorId = action.id;
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      const targetLabel = action.targetLabelName || action.newActions?.labelName || '';
      if (!skipCoherenceCheck && targetLabel && this.hasSavedDescription(targetLabel)) {
        const check = await this.callBg<CoherenceCheckResult>({
          type: 'CHECK_LABEL_COHERENCE',
          labelName: targetLabel,
          operationSummary: `Refactor (${action.type}) "${action.title}": source=${action.sourceLabelName || 'n/a'}, target=${targetLabel}, criteria=${JSON.stringify(action.newCriteria || {})}, reasoning="${action.reasoning}"`,
        });
        if (check.status !== 'coherent') {
          this.coherenceReviews.set(action.id, {
            labelName: targetLabel,
            result: check,
            updateDescription: check.status === 'needs_confirmation' && Boolean(check.suggestedDescription),
            showRedirect: check.status === 'incoherent',
            redirectPrompt: '',
          });
          return;
        }
      }

      const pendingReview = this.coherenceReviews.get(action.id);
      if (
        pendingReview?.updateDescription &&
        pendingReview.result.suggestedDescription
      ) {
        this.labelDescriptions = await this.callBg<LabelDescriptionsMap>({
          type: 'SAVE_LABEL_DESCRIPTION',
          labelName: pendingReview.labelName,
          description: pendingReview.result.suggestedDescription,
        });
        this.writePageLabelDescriptions(this.labelDescriptions);
      }
      this.coherenceReviews.delete(action.id);

      const result = await sendLongExtensionMessage<ApplyRefactorResult>(
        { type: 'APPLY_REFACTOR_ACTION', action },
        { runtime: this.runtime }
      );
      action.applied = true;
      this.successBanner = result.detail;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.applyingRefactorId = null;
      this.render();
    }
  }

  private async handleApplySelectedRefactors(): Promise<void> {
    if (!this.refactorAnalysis) return;
    const pendingSelected = this.refactorAnalysis.actions.filter(
      (a) => !a.applied && a.selected !== false
    );
    if (pendingSelected.length === 0) return;

    this.loading = true;
    this.loadingMessage = `Applying ${pendingSelected.length} refactor action(s)...`;
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      const results = await sendLongExtensionMessage<ApplyRefactorResult[]>(
        { type: 'APPLY_REFACTOR_BATCH', actions: pendingSelected },
        { runtime: this.runtime }
      );
      for (const res of results) {
        const match = this.refactorAnalysis.actions.find((a) => a.id === res.actionId);
        if (match) match.applied = true;
      }
      this.successBanner = `Applied ${results.length} refactor action(s).`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleGenerateLabelDescription(): Promise<void> {
    const labelName = this.descLabelName.trim();
    const userPrompt = this.descUserPrompt.trim();
    if (!labelName || !userPrompt) return;

    this.generatingDesc = true;
    this.loadingMessage = `Describing "${labelName}"...`;
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      const res = await sendLongExtensionMessage<{ labelName: string; description: string }>(
        {
          type: 'GENERATE_LABEL_DESCRIPTION',
          labelName,
          userPrompt,
        },
        { runtime: this.runtime }
      );
      this.descLabelName = res.labelName;
      this.descDraft = res.description;
      this.successBanner = `Generated description for "${res.labelName}". Review and click Save.`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.generatingDesc = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleSaveLabelDescription(): Promise<void> {
    const labelName = this.descLabelName.trim();
    const description = this.descDraft.trim();
    if (!labelName || !description) return;

    this.errorBanner = null;
    this.successBanner = null;
    try {
      this.labelDescriptions = await this.callBg<LabelDescriptionsMap>({
        type: 'SAVE_LABEL_DESCRIPTION',
        labelName,
        description,
      });
      this.writePageLabelDescriptions(this.labelDescriptions);
      this.descDraft = '';
      this.descUserPrompt = '';
      this.successBanner = `Saved description for "${labelName}" (backed up to Gmail localStorage).`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  private async handleGenerateAllLabelDescriptions(): Promise<void> {
    this.generatingDesc = true;
    this.loadingMessage = 'Describing all labels & exceptions...';
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      const proposals = await sendLongExtensionMessage<ProposedLabelDescription[]>(
        { type: 'GENERATE_ALL_LABEL_DESCRIPTIONS' },
        {
          runtime: this.runtime,
          onProgress: (text) => {
            this.loadingMessage = text;
            const lbl = this.shadow.querySelector<HTMLElement>(
              '[data-testid="generate-all-desc-btn"] .ggf-btn-label'
            );
            if (lbl) lbl.textContent = text;
          },
        }
      );
      this.proposedDescriptions = proposals.map((p) => ({
        ...p,
        selected: true,
        saved: false,
      }));
      this.successBanner =
        proposals.length > 0
          ? `Proposed descriptions for ${proposals.length} label(s). Review and save.`
          : 'No user labels found to describe yet.';
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.generatingDesc = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleSaveProposedDescription(item: ProposedLabelDescription): Promise<void> {
    this.errorBanner = null;
    this.successBanner = null;
    try {
      this.labelDescriptions = await this.callBg<LabelDescriptionsMap>({
        type: 'SAVE_LABEL_DESCRIPTION',
        labelName: item.labelName,
        description: item.description,
      });
      this.writePageLabelDescriptions(this.labelDescriptions);
      item.saved = true;
      this.successBanner = `Saved description for "${item.labelName}".`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  private async handleSaveSelectedDescriptions(): Promise<void> {
    const pending = this.proposedDescriptions.filter((p) => !p.saved && p.selected !== false);
    if (pending.length === 0) return;

    this.generatingDesc = true;
    this.loadingMessage = `Saving ${pending.length} descriptions...`;
    this.errorBanner = null;
    this.successBanner = null;
    this.render();

    try {
      this.labelDescriptions = await this.callBg<LabelDescriptionsMap>({
        type: 'SAVE_LABEL_DESCRIPTIONS_BATCH',
        items: pending.map((p) => ({ labelName: p.labelName, description: p.description })),
      });
      this.writePageLabelDescriptions(this.labelDescriptions);
      for (const p of pending) p.saved = true;
      this.successBanner = `Saved ${pending.length} label description(s) to Gmail localStorage.`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.generatingDesc = false;
      this.loadingMessage = '';
      this.render();
    }
  }

  private async handleDeleteLabelDescription(labelName: string): Promise<void> {
    this.errorBanner = null;
    this.successBanner = null;
    try {
      this.labelDescriptions = await this.callBg<LabelDescriptionsMap>({
        type: 'DELETE_LABEL_DESCRIPTION',
        labelName,
      });
      this.writePageLabelDescriptions(this.labelDescriptions);
      this.successBanner = `Removed description for "${labelName}".`;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  private handleExportXml(): void {
    if (!this.analysis || this.analysis.rules.length === 0) return;
    const xml = exportRulesToGmailXml(this.analysis.rules);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = this.doc.createElement('a');
    a.href = url;
    a.download = 'mailFilters.xml';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private render(resetScroll = false): void {
    const prevScrollTop = resetScroll
      ? 0
      : (this.root.querySelector<HTMLElement>('.ggf-body')?.scrollTop ?? 0);

    this.root.textContent = '';
    this.root.appendChild(this.renderHeader());

    if (this.authStatus.signedIn && this.activeView !== 'settings') {
      this.root.appendChild(this.renderTabs());
    }

    if (this.errorBanner || this.successBanner) {
      const toastWrap = this.doc.createElement('div');
      toastWrap.className = 'ggf-toast-wrap';

      if (this.errorBanner) {
        const b = this.doc.createElement('div');
        b.className = 'ggf-banner ggf-banner-error';
        b.setAttribute('role', 'alert');
        const span = this.doc.createElement('span');
        span.textContent = this.errorBanner;
        const close = this.doc.createElement('button');
        close.type = 'button';
        close.className = 'ggf-toast-close';
        close.setAttribute('aria-label', 'Dismiss error');
        close.textContent = '×';
        close.addEventListener('click', () => {
          this.errorBanner = null;
          this.render();
        });
        b.append(span, close);
        toastWrap.appendChild(b);
      }

      if (this.successBanner) {
        const b = this.doc.createElement('div');
        b.className = 'ggf-banner ggf-banner-success';
        b.setAttribute('role', 'status');
        const span = this.doc.createElement('span');
        span.textContent = this.successBanner;
        const close = this.doc.createElement('button');
        close.type = 'button';
        close.className = 'ggf-toast-close';
        close.setAttribute('aria-label', 'Dismiss notification');
        close.textContent = '×';
        close.addEventListener('click', () => {
          this.successBanner = null;
          this.render();
        });
        b.append(span, close);
        toastWrap.appendChild(b);
      }

      this.root.appendChild(toastWrap);
    }

    const body = this.doc.createElement('div');
    body.className = 'ggf-body';

    if (this.activeView === 'settings') {
      body.appendChild(this.renderSettingsView());
    } else if (this.activeView === 'refactor') {
      body.appendChild(this.renderRefactorView());
    } else if (this.activeView === 'labels') {
      body.appendChild(this.renderLabelGuideView());
    } else {
      body.appendChild(this.renderAnalyzeView());
    }

    this.root.appendChild(body);

    if (this.activeView === 'analyze' && this.analysis && this.analysis.rules.length > 0) {
      this.root.appendChild(this.renderFooter());
    } else if (
      this.activeView === 'refactor' &&
      this.refactorAnalysis &&
      this.refactorAnalysis.actions.length > 0
    ) {
      this.root.appendChild(this.renderRefactorFooter());
    } else if (this.activeView === 'labels' && this.proposedDescriptions.length > 0) {
      this.root.appendChild(this.renderLabelGuideFooter());
    }

    if (prevScrollTop > 0) {
      body.scrollTop = prevScrollTop;
    }
  }

  private renderHeader(): HTMLElement {
    const header = this.doc.createElement('div');
    header.className = 'ggf-header';

    const left = this.doc.createElement('div');
    left.className = 'ggf-header-left';
    left.appendChild(createSparkleLogo());

    const titleGroup = this.doc.createElement('div');
    titleGroup.className = 'ggf-title-group';
    const title = this.doc.createElement('h2');
    title.className = 'ggf-title';
    title.textContent = this.activeView === 'settings' ? 'Filter Settings' : 'Gemini Label Rules';
    const subtitle = this.doc.createElement('span');
    subtitle.className = 'ggf-subtitle';
    subtitle.textContent = this.authStatus.signedIn
      ? this.authStatus.email || 'Gmail connected'
      : 'Gmail API not connected';
    titleGroup.append(title, subtitle);
    left.appendChild(titleGroup);

    const actions = this.doc.createElement('div');
    actions.className = 'ggf-header-actions';

    const settingsBtn = this.doc.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'ggf-icon-btn';
    settingsBtn.title = 'Settings';
    settingsBtn.setAttribute('aria-label', 'Settings');
    settingsBtn.setAttribute('aria-pressed', String(this.activeView === 'settings'));
    settingsBtn.appendChild(
      createSvgIcon(
        'M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.48.48 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.74 8.87a.48.48 0 0 0 .12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.26.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z'
      )
    );
    settingsBtn.addEventListener('click', () => {
      this.activeView = this.activeView === 'settings' ? 'analyze' : 'settings';
      this.errorBanner = null;
      this.successBanner = null;
      this.render();
    });

    const closeBtn = this.doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ggf-icon-btn';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close panel');
    closeBtn.appendChild(
      createSvgIcon(
        'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z'
      )
    );
    closeBtn.addEventListener('click', () => this.close());

    actions.append(settingsBtn, closeBtn);
    header.append(left, actions);

    if (
      this.loading ||
      this.refining ||
      this.generatingDesc ||
      this.applyingRuleId ||
      this.applyingRefactorId
    ) {
      const track = this.doc.createElement('div');
      track.className = 'ggf-progress-track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', 'Loading');
      const bar = this.doc.createElement('div');
      bar.className = 'ggf-progress-bar';
      track.appendChild(bar);
      header.appendChild(track);
    }

    return header;
  }

  private renderTabs(): HTMLElement {
    const tabs = this.doc.createElement('div');
    tabs.className = 'ggf-tabs';
    tabs.setAttribute('role', 'tablist');

    const makeTab = (id: 'analyze' | 'refactor' | 'labels', label: string) => {
      const btn = this.doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ggf-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(this.activeView === id));
      btn.dataset.testid = `tab-${id}`;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        if (this.activeView !== id) {
          this.activeView = id;
          this.errorBanner = null;
          this.successBanner = null;
          this.render(true);
        }
      });
      return btn;
    };

    tabs.append(
      makeTab('analyze', 'New Rules'),
      makeTab('refactor', 'Refactor'),
      makeTab('labels', 'Label Guide')
    );
    return tabs;
  }

  private renderAnalyzeView(): HTMLElement {
    const frag = this.doc.createElement('div');
    frag.style.display = 'flex';
    frag.style.flexDirection = 'column';
    frag.style.gap = '12px';

    if (!this.authStatus.signedIn) {
      const setupCard = this.doc.createElement('div');
      setupCard.className = 'ggf-card';

      const msg = this.doc.createElement('p');
      msg.className = 'ggf-reasoning';
      msg.textContent = this.authStatus.hasClientId
        ? 'Connect your Gmail account with OAuth2 so Gemini can inspect your recent emails, existing labels, and create filters directly.'
        : 'Add your Google OAuth Client ID and Gemini API key in Settings to get started.';

      const btnRow = this.doc.createElement('div');
      btnRow.className = 'ggf-row';

      if (this.authStatus.hasClientId) {
        const signInBtn = this.doc.createElement('button');
        signInBtn.type = 'button';
        signInBtn.className = 'ggf-btn ggf-btn-primary';
        signInBtn.disabled = this.loading;
        signInBtn.textContent = this.loading ? 'Connecting...' : 'Connect Gmail';
        signInBtn.addEventListener('click', () => void this.handleSignIn());
        btnRow.appendChild(signInBtn);
      }

      const openSettingsBtn = this.doc.createElement('button');
      openSettingsBtn.type = 'button';
      openSettingsBtn.className = 'ggf-btn ggf-btn-outlined';
      openSettingsBtn.textContent = 'Open Settings';
      openSettingsBtn.addEventListener('click', () => {
        this.activeView = 'settings';
        this.render();
      });
      btnRow.appendChild(openSettingsBtn);

      setupCard.append(msg, btnRow);
      frag.appendChild(setupCard);
      return frag;
    }

    // Controls card (compact single-row bar once rules are loaded, expandable on click)
    const hasResults = Boolean(this.analysis && this.analysis.rules.length > 0 && !this.loading);
    if (hasResults && !this.showControlsExpanded) {
      const compactBar = this.doc.createElement('div');
      compactBar.className = 'ggf-card';
      compactBar.style.padding = '8px 12px';

      const topRow = this.doc.createElement('div');
      topRow.className = 'ggf-row-between';

      const scopeInfo = this.doc.createElement('span');
      scopeInfo.className = 'ggf-help-text';
      const unlabeledTag = this.skipLabeled ? ' · unlabeled' : '';
      scopeInfo.textContent = `${this.searchScope || 'all mail'}${unlabeledTag} · ${this.settings.maxEmailsToAnalyze} emails`;

      const rightBtns = this.doc.createElement('div');
      rightBtns.className = 'ggf-row';

      const toggleControlsBtn = this.doc.createElement('button');
      toggleControlsBtn.type = 'button';
      toggleControlsBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
      toggleControlsBtn.textContent = 'Scope';
      toggleControlsBtn.addEventListener('click', () => {
        this.showControlsExpanded = true;
        this.render();
      });

      const reanalyzeBtn = this.doc.createElement('button');
      reanalyzeBtn.type = 'button';
      reanalyzeBtn.className = 'ggf-btn ggf-btn-outlined ggf-btn-sm';
      reanalyzeBtn.dataset.testid = 'analyze-btn';
      reanalyzeBtn.disabled = this.loading || this.refining;
      reanalyzeBtn.textContent = 'Re-analyze';
      reanalyzeBtn.addEventListener('click', () => void this.handleAnalyze());

      rightBtns.append(toggleControlsBtn, reanalyzeBtn);
      topRow.append(scopeInfo, rightBtns);
      compactBar.appendChild(topRow);
      frag.appendChild(compactBar);
    } else {
      const controls = this.doc.createElement('div');
      controls.className = 'ggf-card';

      const scopeField = this.doc.createElement('div');
      scopeField.className = 'ggf-field';
      const scopeLabel = this.doc.createElement('label');
      scopeLabel.textContent = 'Email scope (Gmail search query)';
      scopeLabel.setAttribute('for', 'ggf-scope-input');
      const scopeInput = this.doc.createElement('input');
      scopeInput.id = 'ggf-scope-input';
      scopeInput.type = 'text';
      scopeInput.className = 'ggf-input';
      scopeInput.value = this.searchScope;
      scopeInput.placeholder = 'e.g. in:inbox newer_than:30d';
      scopeInput.addEventListener('input', () => {
        this.searchScope = scopeInput.value;
      });
      scopeField.append(scopeLabel, scopeInput);

      const instrField = this.doc.createElement('div');
      instrField.className = 'ggf-field';
      const instrLabel = this.doc.createElement('label');
      instrLabel.textContent = 'Organization instructions (optional)';
      instrLabel.setAttribute('for', 'ggf-instr-input');
      const instrInput = this.doc.createElement('textarea');
      instrInput.id = 'ggf-instr-input';
      instrInput.className = 'ggf-textarea';
      instrInput.value = this.settings.customInstructions;
      instrInput.placeholder = 'e.g. Group invoices under Finance/Receipts and archive newsletters';
      instrInput.addEventListener('input', () => {
        this.settings.customInstructions = instrInput.value;
      });
      instrField.append(instrLabel, instrInput);

      const skipLabeledLabel = this.doc.createElement('label');
      skipLabeledLabel.className = 'ggf-checkbox-label';
      const skipLabeledCheck = this.doc.createElement('input');
      skipLabeledCheck.type = 'checkbox';
      skipLabeledCheck.checked = this.skipLabeled;
      skipLabeledCheck.dataset.testid = 'skip-labeled-check';
      skipLabeledCheck.addEventListener('change', () => {
        this.skipLabeled = skipLabeledCheck.checked;
      });
      const skipLabeledSpan = this.doc.createElement('span');
      skipLabeledSpan.textContent = 'Skip already labeled emails (has:nouserlabels)';
      skipLabeledLabel.append(skipLabeledCheck, skipLabeledSpan);

      const retroLabel = this.doc.createElement('label');
      retroLabel.className = 'ggf-checkbox-label';
      const retroCheck = this.doc.createElement('input');
      retroCheck.type = 'checkbox';
      retroCheck.checked = this.applyRetroactively;
      retroCheck.addEventListener('change', () => {
        this.applyRetroactively = retroCheck.checked;
      });
      const retroSpan = this.doc.createElement('span');
      retroSpan.textContent = 'Also apply rules to existing matching emails';
      retroLabel.append(retroCheck, retroSpan);

      const actionRow = this.doc.createElement('div');
      actionRow.className = 'ggf-row-between';

      const analyzeBtn = this.doc.createElement('button');
      analyzeBtn.type = 'button';
      analyzeBtn.className = 'ggf-btn ggf-btn-primary';
      analyzeBtn.style.flex = '1';
      analyzeBtn.dataset.testid = 'analyze-btn';
      analyzeBtn.disabled = this.loading || this.refining;
      if (this.loading) {
        const sparkle = createSparkleLogo();
        sparkle.setAttribute('class', 'ggf-sparkle-loading');
        const path = sparkle.querySelector('path');
        if (path) path.setAttribute('fill', 'currentColor');
        const lbl = this.doc.createElement('span');
        lbl.className = 'ggf-btn-label';
        lbl.textContent = this.loadingMessage || 'Analyzing...';
        analyzeBtn.append(sparkle, lbl);
      } else {
        analyzeBtn.textContent = `Analyze up to ${this.settings.maxEmailsToAnalyze} ${this.skipLabeled ? 'unlabeled ' : ''}emails`;
      }
      analyzeBtn.addEventListener('click', () => void this.handleAnalyze());
      actionRow.appendChild(analyzeBtn);

      if (hasResults) {
        const collapseBtn = this.doc.createElement('button');
        collapseBtn.type = 'button';
        collapseBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
        collapseBtn.textContent = 'Hide';
        collapseBtn.addEventListener('click', () => {
          this.showControlsExpanded = false;
          this.render();
        });
        actionRow.appendChild(collapseBtn);
      }

      controls.append(scopeField, instrField, skipLabeledLabel, retroLabel, actionRow);
      frag.appendChild(controls);
    }

    if (this.loading && !this.analysis) {
      for (let i = 0; i < 3; i++) {
        const sk = this.doc.createElement('div');
        sk.className = 'ggf-skeleton-card';
        const l1 = this.doc.createElement('div');
        l1.className = 'ggf-skeleton-line ggf-sk-title';
        const l2 = this.doc.createElement('div');
        l2.className = 'ggf-skeleton-line ggf-sk-med';
        const l3 = this.doc.createElement('div');
        l3.className = 'ggf-skeleton-line ggf-sk-short';
        sk.append(l1, l2, l3);
        frag.appendChild(sk);
      }
    }

    if (this.analysis) {
      const summaryBanner = this.doc.createElement('div');
      summaryBanner.className = 'ggf-banner ggf-banner-info';
      const senderPart =
        typeof this.analysis.senderCount === 'number'
          ? ` across ${this.analysis.senderCount} senders`
          : '';
      const skippedPart =
        this.analysis.skippedCount && this.analysis.skippedCount > 0
          ? `, ${this.analysis.skippedCount} skipped`
          : '';
      summaryBanner.textContent = `${this.analysis.summary} (Analyzed ${this.analysis.analyzedCount} emails${senderPart}${skippedPart}; ${this.analysis.existingLabelCount} labels, ${this.analysis.existingFilterCount} filters)`;
      frag.appendChild(summaryBanner);

      if (this.analysis.rules.length === 0) {
        const empty = this.doc.createElement('p');
        empty.className = 'ggf-help-text';
        empty.textContent = 'No new rules were suggested for this scope.';
        frag.appendChild(empty);
      } else {
        const unapplied = this.analysis.rules.filter((r) => !r.applied);
        if (unapplied.length > 0) {
          // Refine proposals prompt card
          const refineCard = this.doc.createElement('div');
          refineCard.className = 'ggf-refine-card';
          const refineLabel = this.doc.createElement('label');
          refineLabel.className = 'ggf-section-label';
          refineLabel.textContent = 'Refine proposals with Gemini';
          refineLabel.setAttribute('for', 'ggf-refine-input');

          const refineInput = this.doc.createElement('textarea');
          refineInput.id = 'ggf-refine-input';
          refineInput.className = 'ggf-textarea';
          refineInput.dataset.testid = 'refine-input';
          refineInput.value = this.refinementPrompt;
          refineInput.disabled = this.refining || this.loading;
          refineInput.placeholder =
            'e.g. "Don\'t archive Finance/Banking, move Subito under Shopping/Subito, remove LinkedIn"';
          refineInput.addEventListener('input', () => {
            this.refinementPrompt = refineInput.value;
            const btn = this.shadow.querySelector<HTMLButtonElement>('[data-testid="refine-btn"]');
            if (btn) btn.disabled = this.refining || this.loading || !this.refinementPrompt.trim();
          });

          const refineRow = this.doc.createElement('div');
          refineRow.className = 'ggf-refine-row';
          const refineBtn = this.doc.createElement('button');
          refineBtn.type = 'button';
          refineBtn.className = 'ggf-btn ggf-btn-tonal ggf-btn-sm';
          refineBtn.dataset.testid = 'refine-btn';
          refineBtn.disabled = this.refining || this.loading || !this.refinementPrompt.trim();
          if (this.refining) {
            const sparkle = createSparkleLogo();
            sparkle.setAttribute('class', 'ggf-sparkle-loading');
            const path = sparkle.querySelector('path');
            if (path) path.setAttribute('fill', 'currentColor');
            refineBtn.append(sparkle, this.doc.createTextNode('Refining...'));
          } else {
            refineBtn.textContent = 'Refine Rules';
          }
          refineBtn.addEventListener('click', () => void this.handleRefineRules());
          refineRow.appendChild(refineBtn);

          refineCard.append(refineLabel, refineInput, refineRow);
          frag.appendChild(refineCard);

          // Selection bar
          const selectedCount = unapplied.filter((r) => r.selected !== false).length;
          const selBar = this.doc.createElement('div');
          selBar.className = 'ggf-selection-bar';
          const selCountSpan = this.doc.createElement('span');
          selCountSpan.dataset.testid = 'selection-count';
          selCountSpan.textContent = `${selectedCount} of ${unapplied.length} selected`;

          const selActions = this.doc.createElement('div');
          selActions.className = 'ggf-selection-actions';
          const selAllBtn = this.doc.createElement('button');
          selAllBtn.type = 'button';
          selAllBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
          selAllBtn.textContent = 'Select all';
          selAllBtn.addEventListener('click', () => {
            for (const r of unapplied) r.selected = true;
            this.render();
          });
          const selNoneBtn = this.doc.createElement('button');
          selNoneBtn.type = 'button';
          selNoneBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
          selNoneBtn.textContent = 'None';
          selNoneBtn.addEventListener('click', () => {
            for (const r of unapplied) r.selected = false;
            this.render();
          });
          selActions.append(selAllBtn, selNoneBtn);
          selBar.append(selCountSpan, selActions);
          frag.appendChild(selBar);
        }

        for (const rule of this.analysis.rules) {
          frag.appendChild(this.renderRuleCard(rule));
        }
      }
    }

    return frag;
  }

  private renderRuleCard(rule: ProposedLabelRule): HTMLElement {
    const isSelected = rule.selected !== false;
    const card = this.doc.createElement('div');
    const stateClass = rule.applied
      ? ' ggf-rule-applied'
      : isSelected
        ? ' ggf-rule-selected'
        : ' ggf-rule-unselected';
    card.className = `ggf-rule-card${stateClass}`;
    card.dataset.testid = `rule-card-${rule.id}`;

    const header = this.doc.createElement('div');
    header.className = 'ggf-rule-header';

    const titleWrap = this.doc.createElement('div');
    titleWrap.className = 'ggf-rule-title-wrap';
    if (!rule.applied) {
      const selectCb = this.doc.createElement('input');
      selectCb.type = 'checkbox';
      selectCb.className = 'ggf-rule-check';
      selectCb.checked = isSelected;
      selectCb.disabled = this.loading || this.refining;
      selectCb.dataset.testid = `select-rule-${rule.id}`;
      selectCb.setAttribute('aria-label', `Select rule ${rule.title}`);
      selectCb.addEventListener('change', () => {
        rule.selected = selectCb.checked;
        this.render();
      });
      titleWrap.appendChild(selectCb);
    }

    const title = this.doc.createElement('h3');
    title.className = 'ggf-rule-title';
    title.textContent = rule.title;
    titleWrap.appendChild(title);

    const badge = this.doc.createElement('span');
    badge.className = `ggf-badge ggf-badge-${rule.confidence}`;
    badge.textContent = rule.applied ? 'Applied' : `${rule.confidence} match`;
    header.append(titleWrap, badge);

    const reasoning = this.doc.createElement('p');
    reasoning.className = 'ggf-reasoning';
    reasoning.textContent = rule.reasoning;

    // Criteria chips
    const chips = this.doc.createElement('div');
    chips.className = 'ggf-chips';
    const addChip = (prefix: string, value?: string) => {
      if (!value) return;
      const chip = this.doc.createElement('span');
      chip.className = 'ggf-chip';
      chip.textContent = `${prefix}:${value}`;
      chips.appendChild(chip);
    };
    addChip('from', rule.criteria.from);
    addChip('to', rule.criteria.to);
    addChip('subject', rule.criteria.subject);
    if (rule.criteria.query) {
      const chip = this.doc.createElement('span');
      chip.className = 'ggf-chip';
      chip.textContent = rule.criteria.query;
      chips.appendChild(chip);
    }
    if (rule.criteria.hasAttachment) {
      const chip = this.doc.createElement('span');
      chip.className = 'ggf-chip';
      chip.textContent = 'has:attachment';
      chips.appendChild(chip);
    }

    // Editable label name with Existing/New badge
    const labelRow = this.doc.createElement('div');
    labelRow.className = 'ggf-label-input-row';
    const labelCaption = this.doc.createElement('span');
    labelCaption.className = 'ggf-help-text';
    labelCaption.textContent = 'Label:';
    const labelInput = this.doc.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'ggf-input';
    labelInput.value = rule.actions.labelName;
    labelInput.disabled = Boolean(rule.applied);
    labelInput.setAttribute('aria-label', `Label name for ${rule.title}`);

    const existingSet = new Set(
      (this.analysis?.existingLabelNames ?? []).map((n) => n.trim().toLowerCase())
    );
    const labelStatusBadge = this.doc.createElement('span');
    const updateLabelBadge = (val: string) => {
      const isExisting =
        existingSet.size > 0
          ? existingSet.has(val.trim().toLowerCase())
          : Boolean(rule.reusesExistingLabel);
      labelStatusBadge.className = isExisting
        ? 'ggf-badge ggf-badge-high'
        : 'ggf-badge ggf-badge-medium';
      labelStatusBadge.textContent = isExisting ? 'Existing' : 'New';
    };
    updateLabelBadge(rule.actions.labelName);

    labelInput.addEventListener('input', () => {
      rule.actions.labelName = labelInput.value;
      updateLabelBadge(labelInput.value);
    });
    labelRow.append(labelCaption, labelInput, labelStatusBadge);

    // Action toggles
    const toggles = this.doc.createElement('div');
    toggles.className = 'ggf-toggles';
    const addToggle = (text: string, key: 'archive' | 'markRead' | 'star' | 'neverSpam') => {
      const lbl = this.doc.createElement('label');
      lbl.className = 'ggf-checkbox-label';
      const cb = this.doc.createElement('input');
      cb.type = 'checkbox';
      cb.checked = rule.actions[key];
      cb.disabled = Boolean(rule.applied);
      cb.addEventListener('change', () => {
        rule.actions[key] = cb.checked;
      });
      lbl.append(cb, this.doc.createTextNode(text));
      toggles.appendChild(lbl);
    };
    addToggle('Skip Inbox', 'archive');
    addToggle('Mark read', 'markRead');
    addToggle('Star', 'star');
    addToggle('Never spam', 'neverSpam');

    card.append(header, reasoning, chips, labelRow, toggles);

    if (rule.senderNotes && rule.senderNotes.length > 0) {
      const notesList = this.doc.createElement('ul');
      notesList.className = 'ggf-subjects';
      for (const sn of rule.senderNotes.slice(0, 4)) {
        const li = this.doc.createElement('li');
        li.textContent = `${sn.sender} — ${sn.note}`;
        notesList.appendChild(li);
      }
      card.appendChild(notesList);
    }

    if (rule.matchedSubjects.length > 0) {
      const ul = this.doc.createElement('ul');
      ul.className = 'ggf-subjects';
      for (const subj of rule.matchedSubjects) {
        const li = this.doc.createElement('li');
        li.textContent = subj;
        ul.appendChild(li);
      }
      card.appendChild(ul);
    }

    const actions = this.doc.createElement('div');
    actions.className = 'ggf-rule-actions';

    const previewBtn = this.doc.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
    previewBtn.textContent = 'Preview in Gmail';
    previewBtn.addEventListener('click', () => {
      const q = buildGmailSearchQuery(rule.criteria);
      if (q) this.onPreviewSearch(q);
    });

    const applyBtn = this.doc.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = rule.applied ? 'ggf-btn ggf-btn-outlined ggf-btn-sm' : 'ggf-btn ggf-btn-tonal ggf-btn-sm';
    applyBtn.dataset.testid = `apply-rule-${rule.id}`;
    applyBtn.disabled = Boolean(rule.applied) || this.applyingRuleId === rule.id || this.loading;
    if (rule.applied) {
      applyBtn.textContent = 'Filter Created';
    } else if (this.applyingRuleId === rule.id) {
      applyBtn.textContent = 'Applying...';
    } else {
      applyBtn.textContent = 'Create Filter';
    }
    applyBtn.addEventListener('click', () => void this.handleApplyRule(rule));

    const coherenceBox = this.renderCoherenceReviewBox(
      rule.id,
      () => void this.handleApplyRule(rule, true),
      (redirectText) => {
        this.coherenceReviews.delete(rule.id);
        this.refinementPrompt = `Regarding "${rule.title}" (currently targeting "${rule.actions.labelName}"): ${redirectText}`;
        void this.handleRefineRules();
      }
    );
    if (coherenceBox) {
      card.appendChild(coherenceBox);
    }

    actions.append(previewBtn, applyBtn);
    card.appendChild(actions);
    return card;
  }

  private renderCoherenceReviewBox(
    itemId: string,
    onConfirm: () => void,
    onRedirect: (prompt: string) => void
  ): HTMLElement | null {
    const review = this.coherenceReviews.get(itemId);
    if (!review) return null;

    const isConflict = review.result.status === 'incoherent';
    const box = this.doc.createElement('div');
    box.className = `ggf-coherence-box${isConflict ? ' ggf-coherence-conflict' : ''}`;

    const title = this.doc.createElement('strong');
    title.textContent = isConflict
      ? `Conflicts with "${review.labelName}" description`
      : `Confirm coherence with "${review.labelName}"`;

    const reason = this.doc.createElement('div');
    reason.textContent = review.result.reason;
    box.append(title, reason);

    if (review.result.suggestedDescription && !isConflict) {
      const updLabel = this.doc.createElement('label');
      updLabel.className = 'ggf-checkbox-label';
      updLabel.style.color = 'inherit';
      const cb = this.doc.createElement('input');
      cb.type = 'checkbox';
      cb.checked = review.updateDescription;
      cb.addEventListener('change', () => {
        review.updateDescription = cb.checked;
      });
      updLabel.append(cb, this.doc.createTextNode('Update label description to include this'));
      const preview = this.doc.createElement('div');
      preview.className = 'ggf-mono-box';
      preview.textContent = review.result.suggestedDescription;
      box.append(updLabel, preview);
    }

    if (review.showRedirect) {
      const redInput = this.doc.createElement('textarea');
      redInput.className = 'ggf-textarea';
      redInput.placeholder = 'Tell Gemini how to sort this instead (e.g. "Move to a new label X")';
      redInput.value = review.redirectPrompt;
      redInput.addEventListener('input', () => {
        review.redirectPrompt = redInput.value;
      });

      const redActions = this.doc.createElement('div');
      redActions.className = 'ggf-coherence-actions';
      const cancelBtn = this.doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ggf-btn ggf-btn-outlined ggf-btn-sm';
      cancelBtn.textContent = 'Dismiss';
      cancelBtn.addEventListener('click', () => {
        this.coherenceReviews.delete(itemId);
        this.render();
      });

      const sendRedirectBtn = this.doc.createElement('button');
      sendRedirectBtn.type = 'button';
      sendRedirectBtn.className = 'ggf-btn ggf-btn-primary ggf-btn-sm';
      sendRedirectBtn.textContent = 'Redirect Gemini';
      sendRedirectBtn.addEventListener('click', () => {
        const text = review.redirectPrompt.trim();
        if (text) onRedirect(text);
      });

      redActions.append(cancelBtn, sendRedirectBtn);
      box.append(redInput, redActions);
    } else {
      const btns = this.doc.createElement('div');
      btns.className = 'ggf-coherence-actions';

      const rejectBtn = this.doc.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'ggf-btn ggf-btn-outlined ggf-btn-sm';
      rejectBtn.textContent = 'Reject & Redirect AI';
      rejectBtn.addEventListener('click', () => {
        review.showRedirect = true;
        this.render();
      });

      const confirmBtn = this.doc.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'ggf-btn ggf-btn-primary ggf-btn-sm';
      confirmBtn.textContent = 'Confirm & Apply';
      confirmBtn.addEventListener('click', () => onConfirm());

      btns.append(rejectBtn, confirmBtn);
      box.appendChild(btns);
    }

    return box;
  }

  private renderRefactorView(): HTMLElement {
    const frag = this.doc.createElement('div');
    frag.style.display = 'flex';
    frag.style.flexDirection = 'column';
    frag.style.gap = '12px';

    const hasProposals = Boolean(
      this.refactorAnalysis && this.refactorAnalysis.actions.length > 0 && !this.loading
    );

    if (hasProposals && !this.showRefactorControlsExpanded) {
      const compactBar = this.doc.createElement('div');
      compactBar.className = 'ggf-card';
      compactBar.style.padding = '8px 12px';

      const topRow = this.doc.createElement('div');
      topRow.className = 'ggf-row-between';

      const info = this.doc.createElement('span');
      info.className = 'ggf-help-text';
      info.textContent = `${this.refactorAnalysis!.existingLabelCount} labels · ${this.refactorAnalysis!.existingFilterCount} filters`;

      const rightBtns = this.doc.createElement('div');
      rightBtns.className = 'ggf-row';

      const goalsBtn = this.doc.createElement('button');
      goalsBtn.type = 'button';
      goalsBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
      goalsBtn.textContent = 'Goals';
      goalsBtn.addEventListener('click', () => {
        this.showRefactorControlsExpanded = true;
        this.render();
      });

      const rereviewBtn = this.doc.createElement('button');
      rereviewBtn.type = 'button';
      rereviewBtn.className = 'ggf-btn ggf-btn-outlined ggf-btn-sm';
      rereviewBtn.dataset.testid = 'refactor-analyze-btn';
      rereviewBtn.disabled = this.loading || this.refining;
      rereviewBtn.textContent = 'Re-review';
      rereviewBtn.addEventListener('click', () => void this.handleAnalyzeRefactor());

      rightBtns.append(goalsBtn, rereviewBtn);
      topRow.append(info, rightBtns);
      compactBar.appendChild(topRow);
      frag.appendChild(compactBar);
    } else {
      const card = this.doc.createElement('div');
      card.className = 'ggf-card';

      const desc = this.doc.createElement('p');
      desc.className = 'ggf-reasoning';
      desc.textContent =
        'Review your existing Gmail labels and filters to get proposed renames, nested hierarchies, label merges, or filter cleanups. Nothing changes until you accept a proposal.';

      const instrField = this.doc.createElement('div');
      instrField.className = 'ggf-field';
      const instrLabel = this.doc.createElement('label');
      instrLabel.textContent = 'Refactoring goals (optional)';
      instrLabel.setAttribute('for', 'ggf-refactor-input');
      const instrInput = this.doc.createElement('textarea');
      instrInput.id = 'ggf-refactor-input';
      instrInput.className = 'ggf-textarea';
      instrInput.value = this.refactorInstructions;
      instrInput.placeholder =
        'e.g. "Nest Orders and Subito under Shopping/, merge duplicate promo filters"';
      instrInput.addEventListener('input', () => {
        this.refactorInstructions = instrInput.value;
      });
      instrField.append(instrLabel, instrInput);

      const actionRow = this.doc.createElement('div');
      actionRow.className = 'ggf-row-between';

      const analyzeBtn = this.doc.createElement('button');
      analyzeBtn.type = 'button';
      analyzeBtn.className = 'ggf-btn ggf-btn-primary';
      analyzeBtn.style.flex = '1';
      analyzeBtn.dataset.testid = 'refactor-analyze-btn';
      analyzeBtn.disabled = this.loading || this.refining;
      if (this.loading) {
        const sparkle = createSparkleLogo();
        sparkle.setAttribute('class', 'ggf-sparkle-loading');
        const path = sparkle.querySelector('path');
        if (path) path.setAttribute('fill', 'currentColor');
        const lbl = this.doc.createElement('span');
        lbl.className = 'ggf-btn-label';
        lbl.textContent = this.loadingMessage || 'Reviewing...';
        analyzeBtn.append(sparkle, lbl);
      } else {
        analyzeBtn.textContent = 'Propose Label Refactors';
      }
      analyzeBtn.addEventListener('click', () => void this.handleAnalyzeRefactor());
      actionRow.appendChild(analyzeBtn);

      if (hasProposals) {
        const hideBtn = this.doc.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
        hideBtn.textContent = 'Hide';
        hideBtn.addEventListener('click', () => {
          this.showRefactorControlsExpanded = false;
          this.render();
        });
        actionRow.appendChild(hideBtn);
      }

      card.append(desc, instrField, actionRow);
      frag.appendChild(card);
    }

    const savedLabels = Object.entries(this.labelNotes).filter(
      ([, senders]) => Object.keys(senders).length > 0
    );
    if (savedLabels.length > 0) {
      const details = this.doc.createElement('details');
      details.className = 'ggf-details';
      const summary = this.doc.createElement('summary');
      summary.textContent = `Saved Sender Notes (${savedLabels.length} labels)`;
      details.appendChild(summary);

      for (const [labelName, senders] of savedLabels) {
        const labelHeading = this.doc.createElement('div');
        labelHeading.style.fontWeight = '500';
        labelHeading.style.fontSize = '12px';
        labelHeading.style.marginTop = '6px';
        labelHeading.textContent = labelName;
        const ul = this.doc.createElement('ul');
        ul.className = 'ggf-subjects';
        for (const [sender, meta] of Object.entries(senders)) {
          const li = this.doc.createElement('li');
          li.textContent = `${sender} — ${meta.note}`;
          ul.appendChild(li);
        }
        details.append(labelHeading, ul);
      }
      frag.appendChild(details);
    }

    if (this.loading && !this.refactorAnalysis) {
      for (let i = 0; i < 3; i++) {
        const sk = this.doc.createElement('div');
        sk.className = 'ggf-skeleton-card';
        const l1 = this.doc.createElement('div');
        l1.className = 'ggf-skeleton-line ggf-sk-title';
        const l2 = this.doc.createElement('div');
        l2.className = 'ggf-skeleton-line ggf-sk-med';
        const l3 = this.doc.createElement('div');
        l3.className = 'ggf-skeleton-line ggf-sk-short';
        sk.append(l1, l2, l3);
        frag.appendChild(sk);
      }
    }

    if (this.refactorAnalysis) {
      const summary = this.doc.createElement('div');
      summary.className = 'ggf-banner ggf-banner-info';
      summary.textContent = `${this.refactorAnalysis.summary} (${this.refactorAnalysis.existingLabelCount} labels, ${this.refactorAnalysis.existingFilterCount} filters)`;
      frag.appendChild(summary);

      if (this.refactorAnalysis.actions.length === 0) {
        const empty = this.doc.createElement('p');
        empty.className = 'ggf-help-text';
        empty.textContent = 'Your current labels and filters already look clean — no refactors proposed.';
        frag.appendChild(empty);
      } else {
        const unapplied = this.refactorAnalysis.actions.filter((a) => !a.applied);
        if (unapplied.length > 0) {
          // Refine refactor proposals card (matches New Rules workflow)
          const refineCard = this.doc.createElement('div');
          refineCard.className = 'ggf-refine-card';
          const refineLabel = this.doc.createElement('label');
          refineLabel.className = 'ggf-section-label';
          refineLabel.textContent = 'Refine refactor proposals with Gemini';
          refineLabel.setAttribute('for', 'ggf-refactor-refine-input');

          const refineInput = this.doc.createElement('textarea');
          refineInput.id = 'ggf-refactor-refine-input';
          refineInput.className = 'ggf-textarea';
          refineInput.value = this.refactorRefinementPrompt;
          refineInput.disabled = this.refining || this.loading;
          refineInput.placeholder =
            'e.g. "Keep Finance separate, rename Orders to Shopping/Orders instead"';
          refineInput.addEventListener('input', () => {
            this.refactorRefinementPrompt = refineInput.value;
            const btn = this.shadow.querySelector<HTMLButtonElement>('[data-testid="refactor-refine-btn"]');
            if (btn) btn.disabled = this.refining || this.loading || !this.refactorRefinementPrompt.trim();
          });

          const refineRow = this.doc.createElement('div');
          refineRow.className = 'ggf-refine-row';
          const refineBtn = this.doc.createElement('button');
          refineBtn.type = 'button';
          refineBtn.className = 'ggf-btn ggf-btn-tonal ggf-btn-sm';
          refineBtn.dataset.testid = 'refactor-refine-btn';
          refineBtn.disabled = this.refining || this.loading || !this.refactorRefinementPrompt.trim();
          if (this.refining) {
            const sparkle = createSparkleLogo();
            sparkle.setAttribute('class', 'ggf-sparkle-loading');
            const path = sparkle.querySelector('path');
            if (path) path.setAttribute('fill', 'currentColor');
            const lbl = this.doc.createElement('span');
            lbl.className = 'ggf-btn-label';
            lbl.textContent = 'Refining...';
            refineBtn.append(sparkle, lbl);
          } else {
            refineBtn.textContent = 'Refine Proposals';
          }
          refineBtn.addEventListener('click', () => void this.handleRefineRefactor());
          refineRow.appendChild(refineBtn);

          refineCard.append(refineLabel, refineInput, refineRow);
          frag.appendChild(refineCard);

          const selectedCount = unapplied.filter((a) => a.selected !== false).length;
          const selBar = this.doc.createElement('div');
          selBar.className = 'ggf-selection-bar';
          const countSpan = this.doc.createElement('span');
          countSpan.textContent = `${selectedCount} of ${unapplied.length} selected`;

          const selActions = this.doc.createElement('div');
          selActions.className = 'ggf-selection-actions';
          const allBtn = this.doc.createElement('button');
          allBtn.type = 'button';
          allBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
          allBtn.textContent = 'Select all';
          allBtn.addEventListener('click', () => {
            for (const a of unapplied) a.selected = true;
            this.render();
          });
          const noneBtn = this.doc.createElement('button');
          noneBtn.type = 'button';
          noneBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
          noneBtn.textContent = 'None';
          noneBtn.addEventListener('click', () => {
            for (const a of unapplied) a.selected = false;
            this.render();
          });
          selActions.append(allBtn, noneBtn);
          selBar.append(countSpan, selActions);
          frag.appendChild(selBar);
        }

        for (const action of this.refactorAnalysis.actions) {
          frag.appendChild(this.renderRefactorCard(action));
        }
      }
    }

    return frag;
  }

  private renderRefactorCard(action: ProposedRefactorAction): HTMLElement {
    const isSelected = action.selected !== false;
    const card = this.doc.createElement('div');
    const stateClass = action.applied
      ? ' ggf-rule-applied'
      : isSelected
        ? ' ggf-rule-selected'
        : ' ggf-rule-unselected';
    card.className = `ggf-rule-card${stateClass}`;

    const header = this.doc.createElement('div');
    header.className = 'ggf-rule-header';

    const titleWrap = this.doc.createElement('div');
    titleWrap.className = 'ggf-rule-title-wrap';
    if (!action.applied) {
      const cb = this.doc.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'ggf-rule-check';
      cb.checked = isSelected;
      cb.disabled = this.loading || this.refining;
      cb.addEventListener('change', () => {
        action.selected = cb.checked;
        this.render();
      });
      titleWrap.appendChild(cb);
    }

    const title = this.doc.createElement('h3');
    title.className = 'ggf-rule-title';
    title.textContent = action.title;
    titleWrap.appendChild(title);

    const typeLabels: Record<ProposedRefactorAction['type'], string> = {
      rename_label: 'Rename',
      merge_labels: 'Merge',
      update_filter: 'Update Filter',
      delete_filter: 'Delete Filter',
    };
    const badge = this.doc.createElement('span');
    badge.className = action.applied
      ? 'ggf-badge ggf-badge-high'
      : action.type === 'delete_filter'
        ? 'ggf-badge ggf-badge-low'
        : 'ggf-badge ggf-badge-medium';
    badge.textContent = action.applied ? 'Accepted' : typeLabels[action.type];
    header.append(titleWrap, badge);

    const diffBox = this.renderRefactorDiff(action);
    const reasoning = this.doc.createElement('p');
    reasoning.className = 'ggf-reasoning';
    reasoning.textContent = action.reasoning;

    card.append(header, diffBox, reasoning);

    // Editable target label for rename/merge proposals (mirrors New Rules inline editing)
    if (
      (action.type === 'rename_label' || action.type === 'merge_labels') &&
      action.targetLabelName !== undefined
    ) {
      const targetRow = this.doc.createElement('div');
      targetRow.className = 'ggf-label-input-row';
      const cap = this.doc.createElement('span');
      cap.className = 'ggf-help-text';
      cap.textContent = 'Target:';
      const input = this.doc.createElement('input');
      input.type = 'text';
      input.className = 'ggf-input';
      input.value = action.targetLabelName;
      input.disabled = Boolean(action.applied);
      input.addEventListener('input', () => {
        action.targetLabelName = input.value;
      });
      targetRow.append(cap, input);
      card.appendChild(targetRow);
    }

    const actionsRow = this.doc.createElement('div');
    actionsRow.className = 'ggf-rule-actions';

    const previewQuery = action.sourceLabelName
      ? `label:"${action.sourceLabelName}"`
      : action.currentFilter
        ? buildGmailSearchQuery(action.currentFilter.criteria)
        : action.newCriteria
          ? buildGmailSearchQuery(action.newCriteria)
          : '';

    if (previewQuery) {
      const previewBtn = this.doc.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
      previewBtn.textContent = 'Preview in Gmail';
      previewBtn.addEventListener('click', () => {
        this.onPreviewSearch(previewQuery);
      });
      actionsRow.appendChild(previewBtn);
    } else {
      actionsRow.appendChild(this.doc.createElement('span'));
    }

    const applyBtn = this.doc.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = action.applied
      ? 'ggf-btn ggf-btn-outlined ggf-btn-sm'
      : 'ggf-btn ggf-btn-tonal ggf-btn-sm';
    applyBtn.disabled =
      Boolean(action.applied) || this.applyingRefactorId === action.id || this.loading || this.refining;
    applyBtn.textContent = action.applied
      ? 'Accepted'
      : this.applyingRefactorId === action.id
        ? 'Applying...'
        : 'Accept Proposal';
    applyBtn.addEventListener('click', () => void this.handleApplyRefactorAction(action));
    actionsRow.appendChild(applyBtn);

    const refactorCoherenceBox = this.renderCoherenceReviewBox(
      action.id,
      () => void this.handleApplyRefactorAction(action, true),
      (redirectText) => {
        this.coherenceReviews.delete(action.id);
        this.refactorRefinementPrompt = `Regarding "${action.title}": ${redirectText}`;
        void this.handleRefineRefactor();
      }
    );
    if (refactorCoherenceBox) {
      card.appendChild(refactorCoherenceBox);
    }

    card.appendChild(actionsRow);
    return card;
  }

  private renderRefactorDiff(action: ProposedRefactorAction): HTMLElement {
    const box = this.doc.createElement('div');
    box.className = 'ggf-diff-box';

    const renderFilterRow = (
      kind: 'before' | 'after',
      tagText: string,
      criteria: ProposedRefactorAction['newCriteria'],
      labels: string[],
      flags: { archive: boolean; markRead: boolean; star: boolean; neverSpam: boolean }
    ) => {
      const row = this.doc.createElement('div');
      row.className = `ggf-diff-row ggf-diff-${kind}`;

      const tag = this.doc.createElement('span');
      tag.className = 'ggf-diff-tag';
      tag.textContent = tagText;
      row.appendChild(tag);

      const chips = this.doc.createElement('div');
      chips.className = 'ggf-chips';
      const addChip = (text: string) => {
        const chip = this.doc.createElement('span');
        chip.className = 'ggf-chip';
        chip.textContent = text;
        chips.appendChild(chip);
      };
      if (criteria?.from) addChip(`from:${criteria.from}`);
      if (criteria?.to) addChip(`to:${criteria.to}`);
      if (criteria?.subject) addChip(`subject:${criteria.subject}`);
      if (criteria?.query) addChip(criteria.query);
      if (criteria?.negatedQuery) addChip(`-(${criteria.negatedQuery})`);
      if (criteria?.hasAttachment) addChip('has:attachment');
      if (chips.childElementCount > 0) {
        row.appendChild(chips);
      }

      const meta = this.doc.createElement('div');
      meta.className = 'ggf-diff-meta';
      const parts: string[] = [];
      if (labels.length > 0) parts.push(`Label: ${labels.join(', ')}`);
      if (flags.archive) parts.push('Skip Inbox');
      if (flags.markRead) parts.push('Mark read');
      if (flags.star) parts.push('Star');
      if (flags.neverSpam) parts.push('Never spam');
      meta.textContent = parts.length > 0 ? parts.join(' · ') : 'No label actions';
      row.appendChild(meta);

      return row;
    };

    if (action.type === 'rename_label' || action.type === 'merge_labels') {
      const before = this.doc.createElement('div');
      before.className = 'ggf-diff-row ggf-diff-before';
      const bTag = this.doc.createElement('span');
      bTag.className = 'ggf-diff-tag';
      bTag.textContent = action.type === 'merge_labels' ? 'Merge from' : 'Current label';
      const bVal = this.doc.createElement('span');
      bVal.className = 'ggf-chip';
      bVal.textContent = action.sourceLabelName || '(unknown)';
      before.append(bTag, bVal);

      const arrow = this.doc.createElement('div');
      arrow.className = 'ggf-diff-arrow';
      arrow.textContent = '↓';

      const after = this.doc.createElement('div');
      after.className = 'ggf-diff-row ggf-diff-after';
      const aTag = this.doc.createElement('span');
      aTag.className = 'ggf-diff-tag';
      aTag.textContent = action.type === 'merge_labels' ? 'Into target label' : 'New label';
      const aVal = this.doc.createElement('span');
      aVal.className = 'ggf-chip';
      aVal.textContent = action.targetLabelName || '(unknown)';
      after.append(aTag, aVal);

      box.append(before, arrow, after);
      return box;
    }

    if (action.type === 'update_filter') {
      if (action.currentFilter) {
        box.appendChild(
          renderFilterRow(
            'before',
            'Current filter',
            action.currentFilter.criteria,
            action.currentFilter.labelNames,
            action.currentFilter
          )
        );
      } else if (action.filterId) {
        const before = this.doc.createElement('div');
        before.className = 'ggf-diff-row ggf-diff-before';
        const tag = this.doc.createElement('span');
        tag.className = 'ggf-diff-tag';
        tag.textContent = 'Current filter';
        const idChip = this.doc.createElement('span');
        idChip.className = 'ggf-chip';
        idChip.textContent = action.filterId;
        before.append(tag, idChip);
        box.appendChild(before);
      }

      const arrow = this.doc.createElement('div');
      arrow.className = 'ggf-diff-arrow';
      arrow.textContent = '↓';
      box.appendChild(arrow);

      if (action.newActions) {
        box.appendChild(
          renderFilterRow(
            'after',
            'Updated filter',
            action.newCriteria,
            action.newActions.labelName ? [action.newActions.labelName] : [],
            action.newActions
          )
        );
      }
      return box;
    }

    // delete_filter
    if (action.currentFilter) {
      box.appendChild(
        renderFilterRow(
          'before',
          'Filter to remove',
          action.currentFilter.criteria,
          action.currentFilter.labelNames,
          action.currentFilter
        )
      );
    } else if (action.filterId) {
      const before = this.doc.createElement('div');
      before.className = 'ggf-diff-row ggf-diff-before';
      const tag = this.doc.createElement('span');
      tag.className = 'ggf-diff-tag';
      tag.textContent = 'Filter to remove';
      const idChip = this.doc.createElement('span');
      idChip.className = 'ggf-chip';
      idChip.textContent = action.filterId;
      before.append(tag, idChip);
      box.appendChild(before);
    }

    return box;
  }

  private renderRefactorFooter(): HTMLElement {
    const footer = this.doc.createElement('div');
    footer.className = 'ggf-footer';

    const pendingCount = this.refactorAnalysis?.actions.filter((a) => !a.applied).length ?? 0;
    const selectedCount =
      this.refactorAnalysis?.actions.filter((a) => !a.applied && a.selected !== false).length ?? 0;

    const info = this.doc.createElement('span');
    info.className = 'ggf-help-text';
    info.textContent = `${pendingCount} proposed`;

    const applyBtn = this.doc.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'ggf-btn ggf-btn-primary ggf-btn-sm';
    applyBtn.disabled = selectedCount === 0 || this.loading || this.refining;
    applyBtn.textContent =
      pendingCount === 0
        ? 'All Accepted'
        : selectedCount === 0
          ? 'Select Proposals'
          : `Accept Selected (${selectedCount})`;
    applyBtn.addEventListener('click', () => void this.handleApplySelectedRefactors());

    footer.append(info, applyBtn);
    return footer;
  }

  private renderLabelGuideView(): HTMLElement {
    const frag = this.doc.createElement('div');
    frag.style.display = 'flex';
    frag.style.flexDirection = 'column';
    frag.style.gap = '12px';

    // Auto-describe ALL existing labels & cross-label exceptions
    const autoCard = this.doc.createElement('div');
    autoCard.className = 'ggf-card';

    const autoDesc = this.doc.createElement('p');
    autoDesc.className = 'ggf-reasoning';
    autoDesc.textContent =
      'Let Gemini review all your existing labels & filters and propose a purpose + explicit cross-label exceptions for every label.';

    const autoBtn = this.doc.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'ggf-btn ggf-btn-primary';
    autoBtn.dataset.testid = 'generate-all-desc-btn';
    autoBtn.disabled = this.generatingDesc || this.loading;
    if (this.generatingDesc) {
      const sparkle = createSparkleLogo();
      sparkle.setAttribute('class', 'ggf-sparkle-loading');
      const path = sparkle.querySelector('path');
      if (path) path.setAttribute('fill', 'currentColor');
      const lbl = this.doc.createElement('span');
      lbl.className = 'ggf-btn-label';
      lbl.textContent = this.loadingMessage || 'Describing all labels...';
      autoBtn.append(sparkle, lbl);
    } else {
      autoBtn.textContent = `Auto-Describe All Labels (${this.userLabels.length || 'Gmail'})`;
    }
    autoBtn.addEventListener('click', () => void this.handleGenerateAllLabelDescriptions());

    autoCard.append(autoDesc, autoBtn);
    frag.appendChild(autoCard);

    // Proposed batch label descriptions (selectable, inline-editable before saving)
    if (this.proposedDescriptions.length > 0) {
      const unapplied = this.proposedDescriptions.filter((p) => !p.saved);
      if (unapplied.length > 0) {
        const selectedCount = unapplied.filter((p) => p.selected !== false).length;
        const selBar = this.doc.createElement('div');
        selBar.className = 'ggf-selection-bar';
        const countSpan = this.doc.createElement('span');
        countSpan.textContent = `${selectedCount} of ${unapplied.length} selected`;

        const selActions = this.doc.createElement('div');
        selActions.className = 'ggf-selection-actions';
        const allBtn = this.doc.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
        allBtn.textContent = 'Select all';
        allBtn.addEventListener('click', () => {
          for (const p of unapplied) p.selected = true;
          this.render();
        });
        const noneBtn = this.doc.createElement('button');
        noneBtn.type = 'button';
        noneBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
        noneBtn.textContent = 'None';
        noneBtn.addEventListener('click', () => {
          for (const p of unapplied) p.selected = false;
          this.render();
        });
        selActions.append(allBtn, noneBtn);
        selBar.append(countSpan, selActions);
        frag.appendChild(selBar);
      }

      for (const item of this.proposedDescriptions) {
        const isSelected = item.selected !== false;
        const pCard = this.doc.createElement('div');
        const stateClass = item.saved
          ? ' ggf-rule-applied'
          : isSelected
            ? ' ggf-rule-selected'
            : ' ggf-rule-unselected';
        pCard.className = `ggf-rule-card${stateClass}`;

        const head = this.doc.createElement('div');
        head.className = 'ggf-rule-header';
        const titleWrap = this.doc.createElement('div');
        titleWrap.className = 'ggf-rule-title-wrap';
        if (!item.saved) {
          const cb = this.doc.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'ggf-rule-check';
          cb.checked = isSelected;
          cb.disabled = this.generatingDesc;
          cb.addEventListener('change', () => {
            item.selected = cb.checked;
            this.render();
          });
          titleWrap.appendChild(cb);
        }
        const title = this.doc.createElement('h3');
        title.className = 'ggf-rule-title';
        title.textContent = item.labelName;
        titleWrap.appendChild(title);

        const badge = this.doc.createElement('span');
        badge.className = item.saved ? 'ggf-badge ggf-badge-high' : 'ggf-badge ggf-badge-medium';
        badge.textContent = item.saved ? 'Saved' : 'Proposed';
        head.append(titleWrap, badge);

        const area = this.doc.createElement('textarea');
        area.className = 'ggf-textarea';
        area.style.minHeight = '76px';
        area.value = item.description;
        area.disabled = Boolean(item.saved);
        area.addEventListener('input', () => {
          item.description = area.value;
        });

        const actionsRow = this.doc.createElement('div');
        actionsRow.className = 'ggf-rule-actions';
        const previewBtn = this.doc.createElement('button');
        previewBtn.type = 'button';
        previewBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
        previewBtn.textContent = 'Preview in Gmail';
        previewBtn.addEventListener('click', () => {
          this.onPreviewSearch(`label:"${item.labelName}"`);
        });

        const saveOneBtn = this.doc.createElement('button');
        saveOneBtn.type = 'button';
        saveOneBtn.className = item.saved
          ? 'ggf-btn ggf-btn-outlined ggf-btn-sm'
          : 'ggf-btn ggf-btn-tonal ggf-btn-sm';
        saveOneBtn.disabled = Boolean(item.saved) || this.generatingDesc;
        saveOneBtn.textContent = item.saved ? 'Saved' : 'Accept & Save';
        saveOneBtn.addEventListener('click', () => void this.handleSaveProposedDescription(item));

        actionsRow.append(previewBtn, saveOneBtn);
        pCard.append(head, area, actionsRow);
        frag.appendChild(pCard);
      }
    }

    // Custom single-label prompt card (collapsed into <details> when batch proposals are visible)
    const customContainer =
      this.proposedDescriptions.length > 0
        ? (() => {
            const d = this.doc.createElement('details');
            d.className = 'ggf-details';
            const s = this.doc.createElement('summary');
            s.textContent = 'Generate description for a specific label';
            d.appendChild(s);
            return d;
          })()
        : (() => {
            const c = this.doc.createElement('div');
            c.className = 'ggf-card';
            return c;
          })();

    const card = this.doc.createElement('div');
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.gap = '10px';

    const desc = this.doc.createElement('p');
    desc.className = 'ggf-reasoning';
    desc.textContent =
      'Or describe a single label in your own words and let Gemini turn it into a clear rule specification:';

    // Existing label picker (if labels loaded)
    if (this.userLabels.length > 0) {
      const pickField = this.doc.createElement('div');
      pickField.className = 'ggf-field';
      const pickLabel = this.doc.createElement('label');
      pickLabel.textContent = 'Pick an existing label (or type a new one below)';
      pickLabel.setAttribute('for', 'ggf-desc-label-select');
      const select = this.doc.createElement('select');
      select.id = 'ggf-desc-label-select';
      select.className = 'ggf-select';

      const blankOpt = this.doc.createElement('option');
      blankOpt.value = '';
      blankOpt.textContent = '-- Custom / select label --';
      select.appendChild(blankOpt);

      for (const l of this.userLabels) {
        const opt = this.doc.createElement('option');
        opt.value = l.name;
        opt.textContent = l.name;
        opt.selected = l.name === this.descLabelName;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        if (select.value) {
          this.descLabelName = select.value;
          const existing = this.labelDescriptions[select.value];
          if (existing && !this.descDraft) {
            this.descDraft = existing.description;
          }
          this.render();
        }
      });
      pickField.append(pickLabel, select);
      card.appendChild(pickField);
    }

    const nameField = this.doc.createElement('div');
    nameField.className = 'ggf-field';
    const nameLabel = this.doc.createElement('label');
    nameLabel.textContent = 'Label name';
    nameLabel.setAttribute('for', 'ggf-desc-label-input');
    const nameInput = this.doc.createElement('input');
    nameInput.id = 'ggf-desc-label-input';
    nameInput.type = 'text';
    nameInput.className = 'ggf-input';
    nameInput.dataset.testid = 'desc-label-input';
    nameInput.value = this.descLabelName;
    nameInput.placeholder = 'e.g. Finance/Banking or University';
    nameInput.addEventListener('input', () => {
      this.descLabelName = nameInput.value;
      const btn = this.shadow.querySelector<HTMLButtonElement>('[data-testid="generate-desc-btn"]');
      if (btn) {
        btn.disabled =
          this.generatingDesc || !this.descLabelName.trim() || !this.descUserPrompt.trim();
      }
    });
    nameField.append(nameLabel, nameInput);

    const promptField = this.doc.createElement('div');
    promptField.className = 'ggf-field';
    const promptLabel = this.doc.createElement('label');
    promptLabel.textContent = 'What should this label do?';
    promptLabel.setAttribute('for', 'ggf-desc-prompt-input');
    const promptInput = this.doc.createElement('textarea');
    promptInput.id = 'ggf-desc-prompt-input';
    promptInput.className = 'ggf-textarea';
    promptInput.dataset.testid = 'desc-prompt-input';
    promptInput.value = this.descUserPrompt;
    promptInput.disabled = this.generatingDesc;
    promptInput.placeholder =
      'e.g. "Collect bank transfers, card alerts, and receipts; skip inbox and never mark as spam"';
    promptInput.addEventListener('input', () => {
      this.descUserPrompt = promptInput.value;
      const btn = this.shadow.querySelector<HTMLButtonElement>('[data-testid="generate-desc-btn"]');
      if (btn) {
        btn.disabled =
          this.generatingDesc || !this.descLabelName.trim() || !this.descUserPrompt.trim();
      }
    });
    promptField.append(promptLabel, promptInput);

    const genBtn = this.doc.createElement('button');
    genBtn.type = 'button';
    genBtn.className = 'ggf-btn ggf-btn-primary';
    genBtn.dataset.testid = 'generate-desc-btn';
    genBtn.disabled =
      this.generatingDesc || !this.descLabelName.trim() || !this.descUserPrompt.trim();
    if (this.generatingDesc) {
      const sparkle = createSparkleLogo();
      sparkle.setAttribute('class', 'ggf-sparkle-loading');
      const path = sparkle.querySelector('path');
      if (path) path.setAttribute('fill', 'currentColor');
      const lbl = this.doc.createElement('span');
      lbl.className = 'ggf-btn-label';
      lbl.textContent = this.loadingMessage || 'Generating...';
      genBtn.append(sparkle, lbl);
    } else {
      genBtn.textContent = 'Generate Description with Gemini';
    }
    genBtn.addEventListener('click', () => void this.handleGenerateLabelDescription());

    card.append(desc, nameField, promptField, genBtn);
    customContainer.appendChild(card);
    frag.appendChild(customContainer);

    // Proposed / Draft description card (proposal-first: review/edit before saving)
    if (this.descDraft) {
      const draftCard = this.doc.createElement('div');
      draftCard.className = 'ggf-rule-card ggf-rule-selected';

      const dHead = this.doc.createElement('div');
      dHead.className = 'ggf-rule-header';
      const dTitle = this.doc.createElement('h3');
      dTitle.className = 'ggf-rule-title';
      dTitle.textContent = `Proposed description for "${this.descLabelName || 'Label'}"`;
      const dBadge = this.doc.createElement('span');
      dBadge.className = 'ggf-badge ggf-badge-medium';
      dBadge.textContent = 'Draft';
      dHead.append(dTitle, dBadge);

      const draftArea = this.doc.createElement('textarea');
      draftArea.className = 'ggf-textarea';
      draftArea.dataset.testid = 'desc-draft-input';
      draftArea.style.minHeight = '80px';
      draftArea.value = this.descDraft;
      draftArea.addEventListener('input', () => {
        this.descDraft = draftArea.value;
      });

      const dActions = this.doc.createElement('div');
      dActions.className = 'ggf-rule-actions';
      const discardBtn = this.doc.createElement('button');
      discardBtn.type = 'button';
      discardBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
      discardBtn.textContent = 'Discard';
      discardBtn.addEventListener('click', () => {
        this.descDraft = '';
        this.render();
      });

      const saveBtn = this.doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ggf-btn ggf-btn-primary ggf-btn-sm';
      saveBtn.dataset.testid = 'save-desc-btn';
      saveBtn.textContent = 'Save Description';
      saveBtn.addEventListener('click', () => void this.handleSaveLabelDescription());

      dActions.append(discardBtn, saveBtn);
      draftCard.append(dHead, draftArea, dActions);
      frag.appendChild(draftCard);
    }

    // Saved label descriptions list
    const savedEntries = Object.entries(this.labelDescriptions).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    if (savedEntries.length > 0) {
      const heading = this.doc.createElement('p');
      heading.className = 'ggf-section-label';
      heading.textContent = `Saved Label Descriptions (${savedEntries.length})`;
      frag.appendChild(heading);

      for (const [labelName, meta] of savedEntries) {
        const item = this.doc.createElement('div');
        item.className = 'ggf-rule-card';

        const h = this.doc.createElement('div');
        h.className = 'ggf-rule-header';
        const title = this.doc.createElement('h3');
        title.className = 'ggf-rule-title';
        title.textContent = labelName;
        const badge = this.doc.createElement('span');
        badge.className = 'ggf-badge ggf-badge-high';
        badge.textContent = 'Saved';
        h.append(title, badge);

        const bodyText = this.doc.createElement('p');
        bodyText.className = 'ggf-reasoning';
        bodyText.textContent = meta.description;

        const row = this.doc.createElement('div');
        row.className = 'ggf-rule-actions';
        const editBtn = this.doc.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', () => {
          this.descLabelName = labelName;
          this.descDraft = meta.description;
          this.render(true);
        });

        const delBtn = this.doc.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ggf-btn ggf-btn-text ggf-btn-sm';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => void this.handleDeleteLabelDescription(labelName));

        row.append(editBtn, delBtn);
        item.append(h, bodyText, row);
        frag.appendChild(item);
      }
    }

    return frag;
  }

  private renderLabelGuideFooter(): HTMLElement {
    const footer = this.doc.createElement('div');
    footer.className = 'ggf-footer';

    const pendingCount = this.proposedDescriptions.filter((p) => !p.saved).length;
    const selectedCount = this.proposedDescriptions.filter(
      (p) => !p.saved && p.selected !== false
    ).length;

    const clearBtn = this.doc.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ggf-btn ggf-btn-outlined ggf-btn-sm';
    clearBtn.textContent = 'Clear Drafts';
    clearBtn.addEventListener('click', () => {
      this.proposedDescriptions = [];
      this.render();
    });

    const saveSelectedBtn = this.doc.createElement('button');
    saveSelectedBtn.type = 'button';
    saveSelectedBtn.className = 'ggf-btn ggf-btn-primary ggf-btn-sm';
    saveSelectedBtn.disabled = selectedCount === 0 || this.generatingDesc;
    saveSelectedBtn.textContent =
      pendingCount === 0
        ? 'All Saved'
        : selectedCount === 0
          ? 'Select Descriptions'
          : `Save Selected (${selectedCount})`;
    saveSelectedBtn.addEventListener('click', () => void this.handleSaveSelectedDescriptions());

    footer.append(clearBtn, saveSelectedBtn);
    return footer;
  }

  private renderFooter(): HTMLElement {
    const footer = this.doc.createElement('div');
    footer.className = 'ggf-footer';

    const exportBtn = this.doc.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'ggf-btn ggf-btn-outlined ggf-btn-sm';
    exportBtn.textContent = 'Export XML';
    exportBtn.addEventListener('click', () => this.handleExportXml());

    const pendingCount = this.analysis?.rules.filter((r) => !r.applied).length ?? 0;
    const selectedCount =
      this.analysis?.rules.filter((r) => !r.applied && r.selected !== false).length ?? 0;
    const applySelectedBtn = this.doc.createElement('button');
    applySelectedBtn.type = 'button';
    applySelectedBtn.className = 'ggf-btn ggf-btn-primary ggf-btn-sm';
    applySelectedBtn.dataset.testid = 'apply-all-btn';
    applySelectedBtn.disabled = selectedCount === 0 || this.loading || this.refining;
    if (pendingCount === 0) {
      applySelectedBtn.textContent = 'All Applied';
    } else if (selectedCount === 0) {
      applySelectedBtn.textContent = 'Select Rules to Apply';
    } else {
      applySelectedBtn.textContent = `Apply Selected (${selectedCount})`;
    }
    applySelectedBtn.addEventListener('click', () => void this.handleApplySelected());

    footer.append(exportBtn, applySelectedBtn);
    return footer;
  }

  private renderSettingsView(): HTMLElement {
    const container = this.doc.createElement('div');
    container.style.display = 'flex';
    container.style.flexDirection = 'column';
    container.style.gap = '12px';

    // Gemini Card
    const geminiCard = this.doc.createElement('div');
    geminiCard.className = 'ggf-card';
    const gHeading = this.doc.createElement('p');
    gHeading.className = 'ggf-section-label';
    gHeading.textContent = 'Gemini API';

    const keyField = this.doc.createElement('div');
    keyField.className = 'ggf-field';
    const keyLabel = this.doc.createElement('label');
    keyLabel.textContent = 'Gemini API Key';
    keyLabel.setAttribute('for', 'ggf-gemini-key');
    const keyInput = this.doc.createElement('input');
    keyInput.id = 'ggf-gemini-key';
    keyInput.type = 'password';
    keyInput.className = 'ggf-input';
    keyInput.value = this.settings.geminiApiKey;
    keyInput.placeholder = 'AIza...';
    keyField.append(keyLabel, keyInput);

    const modelField = this.doc.createElement('div');
    modelField.className = 'ggf-field';
    const modelLabel = this.doc.createElement('label');
    modelLabel.textContent = 'Model';
    modelLabel.setAttribute('for', 'ggf-gemini-model');
    const modelSelect = this.doc.createElement('select');
    modelSelect.id = 'ggf-gemini-model';
    modelSelect.className = 'ggf-select';
    for (const m of ['gemini-3.8-flash', 'gemini-3.8-pro', 'gemini-2.5-flash', 'gemini-2.5-pro']) {
      const opt = this.doc.createElement('option');
      opt.value = m;
      opt.textContent = m;
      opt.selected = this.settings.geminiModel === m;
      modelSelect.appendChild(opt);
    }
    modelField.append(modelLabel, modelSelect);

    const maxField = this.doc.createElement('div');
    maxField.className = 'ggf-field';
    const maxLabel = this.doc.createElement('label');
    maxLabel.textContent = 'Max emails per analysis (5–500)';
    maxLabel.setAttribute('for', 'ggf-max-emails');
    const maxInput = this.doc.createElement('input');
    maxInput.id = 'ggf-max-emails';
    maxInput.type = 'number';
    maxInput.min = '5';
    maxInput.max = '500';
    maxInput.className = 'ggf-input';
    maxInput.value = String(this.settings.maxEmailsToAnalyze);
    maxField.append(maxLabel, maxInput);

    geminiCard.append(gHeading, keyField, modelField, maxField);

    // Gmail OAuth Card
    const oauthCard = this.doc.createElement('div');
    oauthCard.className = 'ggf-card';
    const oHeading = this.doc.createElement('p');
    oHeading.className = 'ggf-section-label';
    oHeading.textContent = 'Gmail API OAuth2';

    const clientField = this.doc.createElement('div');
    clientField.className = 'ggf-field';
    const clientLabel = this.doc.createElement('label');
    clientLabel.textContent = 'Google OAuth Client ID (Web Application)';
    clientLabel.setAttribute('for', 'ggf-client-id');
    const clientInput = this.doc.createElement('input');
    clientInput.id = 'ggf-client-id';
    clientInput.type = 'text';
    clientInput.className = 'ggf-input';
    clientInput.value = this.settings.googleClientId;
    clientInput.placeholder = '1234567890-abc.apps.googleusercontent.com';
    clientField.append(clientLabel, clientInput);

    const redirectField = this.doc.createElement('div');
    redirectField.className = 'ggf-field';
    const redirectLabel = this.doc.createElement('label');
    redirectLabel.textContent = 'Authorized Redirect URI (copy into Google Cloud Console)';
    const redirectBox = this.doc.createElement('div');
    redirectBox.className = 'ggf-mono-box';
    redirectBox.textContent = this.authStatus.redirectUri || 'Available when loaded in Firefox';
    redirectField.append(redirectLabel, redirectBox);

    const authBtnRow = this.doc.createElement('div');
    authBtnRow.className = 'ggf-row-between';

    const saveBtn = this.doc.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ggf-btn ggf-btn-primary';
    saveBtn.dataset.testid = 'save-settings-btn';
    saveBtn.textContent = 'Save Settings';
    saveBtn.addEventListener('click', async () => {
      try {
        this.settings = await this.callBg<ExtensionSettings>({
          type: 'SAVE_SETTINGS',
          settings: {
            geminiApiKey: keyInput.value,
            geminiModel: modelSelect.value,
            googleClientId: clientInput.value,
            maxEmailsToAnalyze: Number(maxInput.value) || 200,
          },
        });
        this.authStatus = await this.callBg<AuthStatus>({ type: 'GET_AUTH_STATUS' });
        this.successBanner = 'Settings saved.';
        this.errorBanner = null;
      } catch (err) {
        this.errorBanner = err instanceof Error ? err.message : String(err);
      }
      this.render();
    });

    const authToggleBtn = this.doc.createElement('button');
    authToggleBtn.type = 'button';
    authToggleBtn.className = 'ggf-btn ggf-btn-outlined';
    authToggleBtn.textContent = this.authStatus.signedIn ? 'Disconnect Gmail' : 'Connect Gmail';
    authToggleBtn.addEventListener('click', () => {
      if (this.authStatus.signedIn) {
        void this.handleSignOut();
      } else {
        void this.handleSignIn();
      }
    });

    authBtnRow.append(saveBtn, authToggleBtn);
    oauthCard.append(oHeading, clientField, redirectField, authBtnRow);

    container.append(geminiCard, oauthCard);
    return container;
  }
}
