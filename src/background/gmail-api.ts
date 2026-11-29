import { buildGmailSearchQuery, sanitizeLabelName, toGmailFilterCriteria } from '../shared/rule-utils';
import {
  ApplyRefactorResult,
  ApplyRuleResult,
  EmailSummary,
  GmailFilter,
  GmailFilterAction,
  GmailLabel,
  ProposedLabelRule,
  ProposedRefactorAction,
} from '../shared/types';
import { extractSenderEmail } from './sender-profiler';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

const GOOGLE_AUTO_CATEGORY_LABELS = [
  'CATEGORY_PROMOTIONS',
  'CATEGORY_SOCIAL',
  'CATEGORY_UPDATES',
  'CATEGORY_FORUMS',
];

export class GmailAuthError extends Error {
  constructor(message = 'Gmail session expired. Please sign in again.') {
    super(message);
    this.name = 'GmailAuthError';
  }
}

interface RawGmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  payload?: {
    headers?: Array<{ name: string; value: string }>;
    parts?: Array<{ filename?: string; parts?: Array<{ filename?: string }> }>;
  };
}

export class GmailApiClient {
  constructor(
    private readonly accessToken: string,
    private readonly fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init)
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const doFetch = this.fetchFn;
    const maxRetries = 5;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const res = await doFetch(`${GMAIL_API_BASE}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
          ...(init.headers ?? {}),
        },
      });

      if (res.status === 401) {
        throw new GmailAuthError();
      }

      if (res.status === 429 || res.status === 403) {
        let detail = `${res.status} ${res.statusText}`;
        let isRateLimit = res.status === 429;
        try {
          const body = (await res.json()) as {
            error?: { message?: string; errors?: Array<{ reason?: string }> };
          };
          if (body?.error?.message) {
            detail = body.error.message;
          }
          const reason = body?.error?.errors?.[0]?.reason ?? '';
          if (
            /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/i.test(reason) ||
            /quota exceeded|rate limit/i.test(detail)
          ) {
            isRateLimit = true;
          }
        } catch {
          // Ignore JSON parse error
        }

        if (isRateLimit && attempt < maxRetries) {
          const retryAfterSec = Number(res.headers.get('Retry-After') || '0');
          const delayMs =
            Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.min(retryAfterSec * 1000, 30_000)
              : Math.min(1200 * Math.pow(2, attempt), 20_000);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        throw new Error(`Gmail API error: ${detail}`);
      }

      if (!res.ok) {
        let detail = `${res.status} ${res.statusText}`;
        try {
          const body = (await res.json()) as { error?: { message?: string } };
          if (body?.error?.message) {
            detail = body.error.message;
          }
        } catch {
          // Ignore JSON parse error
        }
        throw new Error(`Gmail API error: ${detail}`);
      }

      if (res.status === 204) {
        return undefined as T;
      }
      return (await res.json()) as T;
    }

    throw new Error('Gmail API error: Rate limit retry budget exhausted.');
  }

  async getProfile(): Promise<{ emailAddress: string }> {
    return this.request<{ emailAddress: string }>('/profile');
  }

  async listLabels(): Promise<GmailLabel[]> {
    const res = await this.request<{ labels?: GmailLabel[] } | undefined>('/labels');
    return res?.labels ?? [];
  }

  async createLabel(name: string): Promise<GmailLabel> {
    const cleanName = sanitizeLabelName(name);
    return this.request<GmailLabel>('/labels', {
      method: 'POST',
      body: JSON.stringify({
        name: cleanName,
        labelListVisibility: 'labelShow',
        messageListVisibility: 'show',
      }),
    });
  }

  async renameLabel(labelId: string, newName: string): Promise<GmailLabel> {
    const cleanName = sanitizeLabelName(newName);
    return this.request<GmailLabel>(`/labels/${encodeURIComponent(labelId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: cleanName }),
    });
  }

  async deleteLabel(labelId: string): Promise<void> {
    await this.request<void>(`/labels/${encodeURIComponent(labelId)}`, {
      method: 'DELETE',
    });
  }

  async deleteFilter(filterId: string): Promise<void> {
    await this.request<void>(`/settings/filters/${encodeURIComponent(filterId)}`, {
      method: 'DELETE',
    });
  }

  async ensureLabel(
    name: string,
    existingLabels?: GmailLabel[]
  ): Promise<{ label: GmailLabel; created: boolean }> {
    const cleanName = sanitizeLabelName(name);
    const labels = existingLabels ?? (await this.listLabels());
    const match = labels.find((l) => l.name.toLowerCase() === cleanName.toLowerCase());
    if (match) {
      return { label: match, created: false };
    }
    const created = await this.createLabel(cleanName);
    return { label: created, created: true };
  }

  async listFilters(): Promise<GmailFilter[]> {
    const res = await this.request<{ filter?: GmailFilter[] } | undefined>('/settings/filters');
    return res?.filter ?? [];
  }

  async listRecentMessages(
    maxResults: number,
    query?: string,
    onProgress?: (fetched: number, total: number) => void
  ): Promise<EmailSummary[]> {
    const targetCount = Math.max(1, Math.min(500, Math.round(maxResults)));
    const ids: string[] = [];
    let pageToken: string | undefined;

    while (ids.length < targetCount) {
      const remaining = targetCount - ids.length;
      const params = new URLSearchParams({
        maxResults: String(Math.min(500, remaining)),
      });
      if (query?.trim()) {
        params.set('q', query.trim());
      }
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const listRes = await this.request<
        { messages?: Array<{ id: string; threadId: string }>; nextPageToken?: string } | undefined
      >(`/messages?${params.toString()}`);

      const pageIds = (listRes?.messages ?? []).map((m) => m.id);
      if (pageIds.length === 0) break;
      ids.push(...pageIds);
      pageToken = listRes?.nextPageToken;
      if (!pageToken) break;
    }

    const cappedIds = ids.slice(0, targetCount);
    if (cappedIds.length === 0) return [];
    onProgress?.(0, cappedIds.length);

    const results: EmailSummary[] = [];
    const batchSize = 20;
    for (let i = 0; i < cappedIds.length; i += batchSize) {
      const batch = cappedIds.slice(i, i + batchSize);
      const fetched = await Promise.all(
        batch.map((id) =>
          this.request<RawGmailMessage>(
            `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=List-Id`
          )
        )
      );
      for (const raw of fetched) {
        results.push(parseMessageMetadata(raw));
      }
      onProgress?.(results.length, cappedIds.length);
      if (i + batchSize < cappedIds.length) {
        await new Promise((r) => setTimeout(r, 120));
      }
    }

    return results;
  }

  /**
   * Sender-profiled mail gathering:
   * 1. Scans messages in scope up to `maxEmails` kept emails, capping each exact
   *    sender address at `maxPerSender` (default 10) — skipping extra emails from
   *    saturated senders and moving on to the next message.
   * 2. Backfills every discovered sender with fewer than `minPerSender` (default 5)
   *    emails by querying `from:<exactSender>` so Gemini can evaluate content
   *    coherence per sender (if fewer than 5 exist, keeps what's available).
   */
  async collectSenderProfiledEmails(options: {
    maxEmails: number;
    query?: string;
    skipUserLabelIds?: Set<string>;
    minPerSender?: number;
    maxPerSender?: number;
    onProgress?: (text: string) => void;
  }): Promise<{
    emails: EmailSummary[];
    senderCount: number;
    skippedCount: number;
  }> {
    const targetCount = Math.max(1, Math.min(500, Math.round(options.maxEmails)));
    const minPerSender = Math.max(1, options.minPerSender ?? 5);
    const maxPerSender = Math.max(minPerSender, options.maxPerSender ?? 10);
    const maxScannedCap = Math.min(2000, targetCount * 4);

    const bySender = new Map<string, EmailSummary[]>();
    const seenIds = new Set<string>();
    let keptCount = 0;
    let skippedCount = 0;
    let scannedCount = 0;
    let pageToken: string | undefined;

    // Phase 1: Scan scope with max 10 emails per exact sender
    while (keptCount < targetCount && scannedCount < maxScannedCap) {
      const pageSize = Math.min(100, maxScannedCap - scannedCount);
      const params = new URLSearchParams({ maxResults: String(pageSize) });
      if (options.query?.trim()) {
        params.set('q', options.query.trim());
      }
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const listRes = await this.request<
        { messages?: Array<{ id: string; threadId: string }>; nextPageToken?: string } | undefined
      >(`/messages?${params.toString()}`);

      const pageIds = (listRes?.messages ?? []).map((m) => m.id).filter((id) => !seenIds.has(id));
      if (pageIds.length === 0) break;

      const batchSize = 10;
      for (let i = 0; i < pageIds.length && keptCount < targetCount; i += batchSize) {
        const batch = pageIds.slice(i, i + batchSize);
        const fetched = await Promise.all(
          batch.map((id) =>
            this.request<RawGmailMessage>(
              `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=List-Id`
            )
          )
        );

        for (const raw of fetched) {
          seenIds.add(raw.id);
          scannedCount++;
          const summary = parseMessageMetadata(raw);

          if (
            options.skipUserLabelIds &&
            summary.labelIds.some((id) => options.skipUserLabelIds!.has(id))
          ) {
            skippedCount++;
            continue;
          }

          const sender = extractSenderEmail(summary.from);
          const bucket = bySender.get(sender) ?? [];
          if (bucket.length >= maxPerSender) {
            skippedCount++;
            continue;
          }

          bucket.push(summary);
          bySender.set(sender, bucket);
          keptCount++;
          if (keptCount >= targetCount) break;
        }

        options.onProgress?.(
          `Scanning ${keptCount}/${targetCount} (${bySender.size} senders)...`
        );

        if (i + batchSize < pageIds.length && keptCount < targetCount) {
          await new Promise((r) => setTimeout(r, 260));
        }
      }

      pageToken = listRes?.nextPageToken;
      if (!pageToken) break;
    }

    // Phase 2: Ensure discovered senders have at least `minPerSender` (5) emails if available
    // Prioritize multi-email senders first and pace requests to stay within Gmail's per-minute quota
    const sendersToBackfill = Array.from(bySender.entries())
      .filter(([, list]) => list.length < minPerSender)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 60)
      .map(([sender]) => sender);

    const senderBatchSize = 2;
    let profiled = 0;
    for (let i = 0; i < sendersToBackfill.length; i += senderBatchSize) {
      const batchSenders = sendersToBackfill.slice(i, i + senderBatchSize);
      await Promise.all(
        batchSenders.map(async (sender) => {
          const bucket = bySender.get(sender)!;
          const existingIds = new Set(bucket.map((e) => e.id));
          const needed = minPerSender - bucket.length;
          if (needed <= 0) return;

          const params = new URLSearchParams({
            maxResults: String(minPerSender + 2),
            q: `from:${sender}`,
          });
          const listRes = await this.request<
            { messages?: Array<{ id: string }> } | undefined
          >(`/messages?${params.toString()}`);

          const extraIds = (listRes?.messages ?? [])
            .map((m) => m.id)
            .filter((id) => !existingIds.has(id))
            .slice(0, needed);

          if (extraIds.length === 0) return;

          const extraRaw = await Promise.all(
            extraIds.map((id) =>
              this.request<RawGmailMessage>(
                `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=List-Id`
              )
            )
          );
          for (const raw of extraRaw) {
            if (bucket.length < maxPerSender) {
              bucket.push(parseMessageMetadata(raw));
            }
          }
        })
      );

      profiled += batchSenders.length;
      options.onProgress?.(`Profiling ${profiled}/${sendersToBackfill.length} senders...`);
      if (i + senderBatchSize < sendersToBackfill.length) {
        await new Promise((r) => setTimeout(r, 380));
      }
    }

    const allEmails: EmailSummary[] = [];
    for (const bucket of bySender.values()) {
      allEmails.push(...bucket);
    }

    return {
      emails: allEmails,
      senderCount: bySender.size,
      skippedCount,
    };
  }

  async createFilter(rule: ProposedLabelRule, labelId: string): Promise<GmailFilter> {
    const criteria = toGmailFilterCriteria(rule.criteria);
    const action = buildFilterAction(rule, labelId);

    return this.request<GmailFilter>('/settings/filters', {
      method: 'POST',
      body: JSON.stringify({ criteria, action }),
    });
  }

  async applyRuleRetroactively(
    rule: ProposedLabelRule,
    labelId: string,
    maxMessages: number = 100
  ): Promise<number> {
    const query = buildGmailSearchQuery(rule.criteria);
    if (!query) return 0;

    const params = new URLSearchParams({
      maxResults: String(maxMessages),
      q: query,
    });
    const listRes = await this.request<{ messages?: Array<{ id: string }> } | undefined>(
      `/messages?${params.toString()}`
    );
    const ids = (listRes?.messages ?? []).map((m) => m.id);
    if (ids.length === 0) return 0;

    const action = buildFilterAction(rule, labelId);
    const removeLabelIds = Array.from(
      new Set([...(action.removeLabelIds ?? []), ...GOOGLE_AUTO_CATEGORY_LABELS])
    );
    await this.request<void>('/messages/batchModify', {
      method: 'POST',
      body: JSON.stringify({
        ids,
        addLabelIds: action.addLabelIds ?? [],
        removeLabelIds,
      }),
    });

    return ids.length;
  }

  async applyRule(
    rule: ProposedLabelRule,
    options: { applyRetroactively?: boolean; existingLabels?: GmailLabel[] } = {}
  ): Promise<ApplyRuleResult> {
    const { label, created } = await this.ensureLabel(rule.actions.labelName, options.existingLabels);
    const filter = await this.createFilter(rule, label.id);

    let retroactiveModifiedCount = 0;
    if (options.applyRetroactively) {
      retroactiveModifiedCount = await this.applyRuleRetroactively(rule, label.id);
    }

    return {
      ruleId: rule.id,
      labelId: label.id,
      labelName: label.name,
      labelCreated: created,
      filterId: filter.id,
      retroactiveModifiedCount,
    };
  }

  async applyRefactorAction(
    action: ProposedRefactorAction,
    existingLabels?: GmailLabel[],
    existingFilters?: GmailFilter[]
  ): Promise<ApplyRefactorResult> {
    const labels = existingLabels ?? (await this.listLabels());

    switch (action.type) {
      case 'rename_label': {
        if (!action.sourceLabelName || !action.targetLabelName) {
          throw new Error('Rename action requires source and target label names.');
        }
        const src = labels.find(
          (l) => l.type === 'user' && l.name.toLowerCase() === action.sourceLabelName!.toLowerCase()
        );
        if (!src) {
          throw new Error(`Label "${action.sourceLabelName}" was not found.`);
        }
        const renamed = await this.renameLabel(src.id, action.targetLabelName);
        src.name = renamed.name;
        return {
          actionId: action.id,
          detail: `Renamed "${action.sourceLabelName}" → "${renamed.name}"`,
        };
      }

      case 'merge_labels': {
        if (!action.sourceLabelName || !action.targetLabelName) {
          throw new Error('Merge action requires source and target label names.');
        }
        const src = labels.find(
          (l) => l.type === 'user' && l.name.toLowerCase() === action.sourceLabelName!.toLowerCase()
        );
        if (!src) {
          throw new Error(`Source label "${action.sourceLabelName}" was not found.`);
        }
        const { label: target, created } = await this.ensureLabel(action.targetLabelName, labels);
        if (created) labels.push(target);
        if (src.id === target.id) {
          return { actionId: action.id, detail: `Label "${target.name}" is already unified.` };
        }

        // Move messages from source label to target label (in pages of up to 500)
        let movedCount = 0;
        let pageToken: string | undefined;
        do {
          const params = new URLSearchParams({
            maxResults: '500',
            labelIds: src.id,
          });
          if (pageToken) params.set('pageToken', pageToken);
          const listRes = await this.request<
            { messages?: Array<{ id: string }>; nextPageToken?: string } | undefined
          >(`/messages?${params.toString()}`);
          const ids = (listRes?.messages ?? []).map((m) => m.id);
          if (ids.length > 0) {
            await this.request<void>('/messages/batchModify', {
              method: 'POST',
              body: JSON.stringify({
                ids,
                addLabelIds: [target.id],
                removeLabelIds: [src.id],
              }),
            });
            movedCount += ids.length;
          }
          pageToken = listRes?.nextPageToken;
        } while (pageToken);

        // Migrate any existing filters pointing to src.id -> target.id
        const filters = existingFilters ?? (await this.listFilters());
        let migratedFilters = 0;
        for (const f of filters) {
          const addIds = f.action.addLabelIds ?? [];
          if (addIds.includes(src.id)) {
            const newAddIds = Array.from(
              new Set(addIds.map((id) => (id === src.id ? target.id : id)))
            );
            await this.request<GmailFilter>('/settings/filters', {
              method: 'POST',
              body: JSON.stringify({
                criteria: f.criteria,
                action: { ...f.action, addLabelIds: newAddIds },
              }),
            });
            await this.deleteFilter(f.id);
            migratedFilters++;
          }
        }

        await this.deleteLabel(src.id);
        return {
          actionId: action.id,
          detail: `Merged "${action.sourceLabelName}" → "${target.name}" (${movedCount} email(s), ${migratedFilters} filter(s))`,
        };
      }

      case 'delete_filter': {
        if (!action.filterId) {
          throw new Error('Delete filter action requires a filterId.');
        }
        await this.deleteFilter(action.filterId);
        return {
          actionId: action.id,
          detail: `Deleted filter ${action.filterId}`,
        };
      }

      case 'update_filter': {
        if (!action.filterId || !action.newCriteria || !action.newActions?.labelName) {
          throw new Error('Update filter action requires filterId, criteria, and actions.');
        }
        const { label, created } = await this.ensureLabel(action.newActions.labelName, labels);
        if (created) labels.push(label);
        const pseudoRule: ProposedLabelRule = {
          id: action.id,
          title: action.title,
          reasoning: action.reasoning,
          confidence: 'high',
          criteria: action.newCriteria,
          actions: action.newActions,
          matchedSubjects: [],
        };
        await this.createFilter(pseudoRule, label.id);
        await this.deleteFilter(action.filterId);
        return {
          actionId: action.id,
          detail: `Updated filter for "${label.name}"`,
        };
      }

      default:
        throw new Error(`Unsupported refactor action type: ${String(action.type)}`);
    }
  }
}

export function buildFilterAction(rule: ProposedLabelRule, labelId: string): GmailFilterAction {
  const addLabelIds: string[] = [labelId];
  const removeLabelIds: string[] = [];

  if (rule.actions.star) {
    addLabelIds.push('STARRED');
  }
  if (rule.actions.archive) {
    removeLabelIds.push('INBOX');
  }
  if (rule.actions.markRead) {
    removeLabelIds.push('UNREAD');
  }
  if (rule.actions.neverSpam) {
    removeLabelIds.push('SPAM');
  }

  const action: GmailFilterAction = { addLabelIds };
  if (removeLabelIds.length > 0) {
    action.removeLabelIds = removeLabelIds;
  }
  return action;
}

export function parseMessageMetadata(raw: RawGmailMessage): EmailSummary {
  const headers = raw.payload?.headers ?? [];
  const getHeader = (name: string): string =>
    headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

  const hasAttachment = Boolean(
    raw.payload?.parts?.some(
      (p) => Boolean(p.filename) || p.parts?.some((nested) => Boolean(nested.filename))
    )
  );

  return {
    id: raw.id,
    threadId: raw.threadId,
    from: getHeader('From'),
    to: getHeader('To'),
    subject: getHeader('Subject') || '(no subject)',
    date: getHeader('Date'),
    snippet: raw.snippet ?? '',
    listId: getHeader('List-Id') || undefined,
    labelIds: raw.labelIds ?? [],
    hasAttachment,
  };
}
