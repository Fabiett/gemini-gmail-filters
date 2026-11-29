import {
  DEFAULT_SETTINGS,
  ExtensionSettings,
  LabelDescriptionsMap,
  LabelSenderNotesMap,
  OAuthTokenData,
  SenderNote,
} from './types';

const SETTINGS_KEY = 'ggf_settings';
const TOKEN_KEY = 'ggf_oauth_token';
const LABEL_NOTES_KEY = 'ggf_label_notes';
const LABEL_DESCRIPTIONS_KEY = 'ggf_label_descriptions';

export interface StorageLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

function getBrowserStorage(): StorageLike {
  const g = globalThis as unknown as {
    browser?: { storage?: { local?: StorageLike } };
    chrome?: { storage?: { local?: StorageLike } };
  };
  const storage = g.browser?.storage?.local ?? g.chrome?.storage?.local;
  if (!storage) {
    throw new Error('Extension storage API is unavailable');
  }
  return storage;
}

export async function loadSettings(storage: StorageLike = getBrowserStorage()): Promise<ExtensionSettings> {
  const result = await storage.get(SETTINGS_KEY);
  const raw = (result[SETTINGS_KEY] ?? {}) as Partial<ExtensionSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    maxEmailsToAnalyze: clampMaxEmails(raw.maxEmailsToAnalyze ?? DEFAULT_SETTINGS.maxEmailsToAnalyze),
  };
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
  storage: StorageLike = getBrowserStorage()
): Promise<ExtensionSettings> {
  const current = await loadSettings(storage);
  const merged: ExtensionSettings = {
    ...current,
    ...partial,
    geminiApiKey: (partial.geminiApiKey ?? current.geminiApiKey).trim(),
    geminiModel: (partial.geminiModel ?? current.geminiModel).trim() || DEFAULT_SETTINGS.geminiModel,
    googleClientId: (partial.googleClientId ?? current.googleClientId).trim(),
    customInstructions: (partial.customInstructions ?? current.customInstructions).trim(),
    maxEmailsToAnalyze: clampMaxEmails(partial.maxEmailsToAnalyze ?? current.maxEmailsToAnalyze),
  };
  await storage.set({ [SETTINGS_KEY]: merged });
  return merged;
}

export async function loadOAuthToken(storage: StorageLike = getBrowserStorage()): Promise<OAuthTokenData | null> {
  const result = await storage.get(TOKEN_KEY);
  const token = result[TOKEN_KEY] as OAuthTokenData | undefined;
  if (!token || !token.accessToken || !token.expiresAt) {
    return null;
  }
  return token;
}

export async function saveOAuthToken(
  token: OAuthTokenData,
  storage: StorageLike = getBrowserStorage()
): Promise<void> {
  await storage.set({ [TOKEN_KEY]: token });
}

export async function clearOAuthToken(storage: StorageLike = getBrowserStorage()): Promise<void> {
  await storage.remove(TOKEN_KEY);
}

export async function loadLabelNotes(
  storage: StorageLike = getBrowserStorage()
): Promise<LabelSenderNotesMap> {
  const result = await storage.get(LABEL_NOTES_KEY);
  const raw = result[LABEL_NOTES_KEY] as LabelSenderNotesMap | undefined;
  return raw && typeof raw === 'object' ? raw : {};
}

export async function saveLabelSenderNotes(
  labelName: string,
  notes: SenderNote[],
  storage: StorageLike = getBrowserStorage()
): Promise<LabelSenderNotesMap> {
  const cleanLabel = labelName.trim();
  if (!cleanLabel || notes.length === 0) {
    return loadLabelNotes(storage);
  }
  const existing = await loadLabelNotes(storage);
  const labelBucket = { ...(existing[cleanLabel] ?? {}) };
  const now = Date.now();
  for (const item of notes) {
    const sender = item.sender.trim().toLowerCase();
    const note = item.note.trim().slice(0, 120);
    if (sender && note) {
      labelBucket[sender] = { note, updatedAt: now };
    }
  }
  const updated: LabelSenderNotesMap = {
    ...existing,
    [cleanLabel]: labelBucket,
  };
  await storage.set({ [LABEL_NOTES_KEY]: updated });
  return updated;
}

export async function mergeLabelNotes(
  incoming: LabelSenderNotesMap,
  storage: StorageLike = getBrowserStorage()
): Promise<LabelSenderNotesMap> {
  const existing = await loadLabelNotes(storage);
  const merged: LabelSenderNotesMap = {};

  for (const [label, senders] of Object.entries(existing)) {
    merged[label] = { ...senders };
  }

  for (const [rawLabel, senders] of Object.entries(incoming)) {
    const label = rawLabel.trim();
    if (!label || !senders || typeof senders !== 'object') continue;
    if (!merged[label]) merged[label] = {};
    for (const [rawSender, meta] of Object.entries(senders)) {
      const sender = rawSender.trim().toLowerCase();
      const note = meta?.note?.trim().slice(0, 120);
      if (!sender || !note) continue;
      const prev = merged[label][sender];
      const ts = Number.isFinite(meta.updatedAt) ? meta.updatedAt : Date.now();
      if (!prev || ts > (prev.updatedAt ?? 0)) {
        merged[label][sender] = { note, updatedAt: ts };
      }
    }
  }

  await storage.set({ [LABEL_NOTES_KEY]: merged });
  return merged;
}

export async function renameLabelNotesKey(
  oldName: string,
  newName: string,
  storage: StorageLike = getBrowserStorage()
): Promise<LabelSenderNotesMap> {
  const existing = await loadLabelNotes(storage);
  if (!existing[oldName]) {
    return existing;
  }
  const updated: LabelSenderNotesMap = { ...existing };
  updated[newName] = { ...(updated[newName] ?? {}), ...updated[oldName] };
  delete updated[oldName];
  await storage.set({ [LABEL_NOTES_KEY]: updated });
  return updated;
}

export async function loadLabelDescriptions(
  storage: StorageLike = getBrowserStorage()
): Promise<LabelDescriptionsMap> {
  const result = await storage.get(LABEL_DESCRIPTIONS_KEY);
  const raw = result[LABEL_DESCRIPTIONS_KEY] as LabelDescriptionsMap | undefined;
  return raw && typeof raw === 'object' ? raw : {};
}

export async function saveLabelDescription(
  labelName: string,
  description: string,
  storage: StorageLike = getBrowserStorage()
): Promise<LabelDescriptionsMap> {
  const cleanLabel = labelName.trim();
  const cleanDesc = description.trim();
  if (!cleanLabel || !cleanDesc) {
    return loadLabelDescriptions(storage);
  }
  const existing = await loadLabelDescriptions(storage);
  const updated: LabelDescriptionsMap = {
    ...existing,
    [cleanLabel]: { description: cleanDesc, updatedAt: Date.now() },
  };
  await storage.set({ [LABEL_DESCRIPTIONS_KEY]: updated });
  return updated;
}

export async function saveLabelDescriptionsBatch(
  items: Array<{ labelName: string; description: string }>,
  storage: StorageLike = getBrowserStorage()
): Promise<LabelDescriptionsMap> {
  const existing = await loadLabelDescriptions(storage);
  const updated: LabelDescriptionsMap = { ...existing };
  const now = Date.now();
  for (const item of items) {
    const cleanLabel = item.labelName.trim();
    const cleanDesc = item.description.trim();
    if (cleanLabel && cleanDesc) {
      updated[cleanLabel] = { description: cleanDesc, updatedAt: now };
    }
  }
  await storage.set({ [LABEL_DESCRIPTIONS_KEY]: updated });
  return updated;
}

export async function deleteLabelDescription(
  labelName: string,
  storage: StorageLike = getBrowserStorage()
): Promise<LabelDescriptionsMap> {
  const existing = await loadLabelDescriptions(storage);
  const updated: LabelDescriptionsMap = { ...existing };
  delete updated[labelName];
  await storage.set({ [LABEL_DESCRIPTIONS_KEY]: updated });
  return updated;
}

function clampMaxEmails(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.maxEmailsToAnalyze;
  return Math.max(5, Math.min(500, Math.round(n)));
}
