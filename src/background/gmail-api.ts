import { buildGmailSearchQuery, sanitizeLabelName, toGmailFilterCriteria } from '../shared/rule-utils';
import {
  ApplyRuleResult,
  EmailSummary,
  GmailFilter,
  GmailFilterAction,
  GmailLabel,
  ProposedLabelRule,
} from '../shared/types';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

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
    await this.request<void>('/messages/batchModify', {
      method: 'POST',
      body: JSON.stringify({
        ids,
        addLabelIds: action.addLabelIds ?? [],
        removeLabelIds: action.removeLabelIds ?? [],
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
