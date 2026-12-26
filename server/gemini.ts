import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';

const defaultAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function getAiClient(): GoogleGenAI {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!key) return defaultAi;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const MODEL_FALLBACK_ORDER = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-helium',
] as const;

type TelemetryModelName = (typeof MODEL_FALLBACK_ORDER)[number];

const MODEL_META: Record<
  TelemetryModelName,
  { roleLabel: string; referenceNote: string }
> = {
  'gemini-4-hydrogen': {
    roleLabel: 'Primary · Balanced Reasoning',
    referenceNote: 'First-choice model for queries, chat & visual audit',
  },
  'gemini-3.5-flash-lite': {
    roleLabel: 'Secondary · High-Throughput Fallback',
    referenceNote: 'Engages automatically if primary hits rate limit',
  },
  'gemini-helium': {
    roleLabel: 'Reserve · Compact Economy Fallback',
    referenceNote: 'Third-tier reserve when primary & secondary cool down',
  },
};

export type ApiTaskName =
  | 'generate_queries'
  | 'chat'
  | 'audit_mission'
  | 'vision_locate'
  | 'verify_api';

export type ApiKeyPresenceState =
  | 'configured'
  | 'placeholder'
  | 'missing'
  | 'suspicious_format';

export type ApiVerificationStatus =
  | 'unverified'
  | 'verified_live'
  | 'missing'
  | 'placeholder'
  | 'invalid_key'
  | 'rate_limited'
  | 'network_error';

export type ModelLastStatus =
  | 'ready'
  | 'ok'
  | 'rate_limited'
  | 'invalid_key'
  | 'unavailable'
  | 'error';

export interface ApiModelTelemetry {
  model: string;
  roleLabel: string;
  referenceNote: string;
  requestsToday: number;
  totalRequests: number;
  successToday: number;
  rateLimitHitsToday: number;
  totalRateLimitHits: number;
  otherErrorsToday: number;
  tokensToday: number;
  lastLatencyMs: number | null;
  lastUsedAt: string | null;
  lastStatus: ModelLastStatus;
  cooldownUntil: number | null;
  lastError: string | null;
}

export interface ApiCallLogEntry {
  id: string;
  timestamp: string;
  task: ApiTaskName;
  model: string;
  latencyMs: number;
  outcome: 'ok' | 'rate_limited' | 'invalid_key' | 'unavailable' | 'error';
  httpStatus: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  detail: string;
}

export interface ApiKeyTelemetrySnapshot {
  keyState: ApiKeyPresenceState;
  maskedKey: string;
  keyLength: number;
  verificationStatus: ApiVerificationStatus;
  verifiedAt: string | null;
  verifiedModel: string | null;
  verifiedLatencyMs: number | null;
  verificationDetail: string;
  spokenSummary: string;
  activeModel: string;
  fallbackOrder: string[];
  ptDateKey: string;
  nextDailyResetIso: string;
  totalRequestsToday: number;
  totalRequestsAllTime: number;
  successToday: number;
  rateLimitHitsToday: number;
  totalRateLimitHitsAllTime: number;
  tokensToday: number;
  lastLatencyMs: number | null;
  lastError: string | null;
  models: ApiModelTelemetry[];
  recentCalls: ApiCallLogEntry[];
}

interface PersistedTelemetryState {
  ptDateKey: string;
  verificationStatus: ApiVerificationStatus;
  verifiedAt: string | null;
  verifiedModel: string | null;
  verifiedLatencyMs: number | null;
  verificationDetail: string;
  spokenSummary: string;
  activeModel: string;
  totalRequestsToday: number;
  totalRequestsAllTime: number;
  successToday: number;
  rateLimitHitsToday: number;
  totalRateLimitHitsAllTime: number;
  tokensToday: number;
  lastLatencyMs: number | null;
  lastError: string | null;
  models: Record<string, ApiModelTelemetry>;
  recentCalls: ApiCallLogEntry[];
}

const TELEMETRY_FILE_PATH = path.resolve(process.cwd(), '.jarvis_api_telemetry.json');
const modelCooldownUntil = new Map<string, number>();

function getPacificDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function getNextPacificMidnightIso(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = Number(parts.find((p) => p.type === 'year')?.value ?? now.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? now.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? now.getUTCDate());

  // Start at 08:00 UTC next day (midnight PST) and adjust by actual PT hour (handles PDT/PST DST cleanly)
  let utcCandidate = Date.UTC(year, month - 1, day + 1, 8, 0, 0, 0);
  const checkHour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour: '2-digit',
      hour12: false,
    }).format(new Date(utcCandidate))
  );
  const normalizedHour = checkHour === 24 ? 0 : checkHour;
  if (normalizedHour !== 0) {
    utcCandidate -= normalizedHour * 3600 * 1000;
  }
  return new Date(utcCandidate).toISOString();
}

export function inspectApiKeyPresence(): {
  keyState: ApiKeyPresenceState;
  maskedKey: string;
  keyLength: number;
  rawKey: string;
} {
  const rawKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!rawKey) {
    return {
      keyState: 'missing',
      maskedKey: 'Not Configured',
      keyLength: 0,
      rawKey: '',
    };
  }

  const looksLikePlaceholder =
    /^(MY_GEMINI_API_KEY|YOUR_API_KEY|YOUR_GEMINI_API_KEY|GEMINI_API_KEY|REPLACE_ME|INSERT_KEY|TEST_KEY|FAKE_KEY|DUMMY)/i.test(
      rawKey
    ) ||
    rawKey.length < 20 ||
    /\s/.test(rawKey);

  if (looksLikePlaceholder) {
    const preview =
      rawKey.length <= 10 ? rawKey : `${rawKey.slice(0, 6)}••••`;
    return {
      keyState: 'placeholder',
      maskedKey: `${preview} (Placeholder)`,
      keyLength: rawKey.length,
      rawKey,
    };
  }

  const validGoogleFormat =
    /^AIza[0-9A-Za-z_-]{30,}$/.test(rawKey) ||
    /^__AI[0-9A-Za-z_-]+__$/.test(rawKey);
  const maskedKey = `${rawKey.slice(0, 4)}••••••••${rawKey.slice(-4)}`;

  return {
    keyState: validGoogleFormat ? 'configured' : 'suspicious_format',
    maskedKey,
    keyLength: rawKey.length,
    rawKey,
  };
}

function createInitialModelTelemetry(model: TelemetryModelName): ApiModelTelemetry {
  return {
    model,
    roleLabel: MODEL_META[model].roleLabel,
    referenceNote: MODEL_META[model].referenceNote,
    requestsToday: 0,
    totalRequests: 0,
    successToday: 0,
    rateLimitHitsToday: 0,
    totalRateLimitHits: 0,
    otherErrorsToday: 0,
    tokensToday: 0,
    lastLatencyMs: null,
    lastUsedAt: null,
    lastStatus: 'ready',
    cooldownUntil: null,
    lastError: null,
  };
}

function createFreshTelemetryState(ptDateKey: string): PersistedTelemetryState {
  const models: Record<string, ApiModelTelemetry> = {};
  for (const m of MODEL_FALLBACK_ORDER) {
    models[m] = createInitialModelTelemetry(m);
  }
  return {
    ptDateKey,
    verificationStatus: 'unverified',
    verifiedAt: null,
    verifiedModel: null,
    verifiedLatencyMs: null,
    verificationDetail: 'Run Live API Check to test the configured Gemini key end-to-end.',
    spokenSummary: '',
    activeModel: MODEL_FALLBACK_ORDER[0],
    totalRequestsToday: 0,
    totalRequestsAllTime: 0,
    successToday: 0,
    rateLimitHitsToday: 0,
    totalRateLimitHitsAllTime: 0,
    tokensToday: 0,
    lastLatencyMs: null,
    lastError: null,
    models,
    recentCalls: [],
  };
}

function loadTelemetryState(): PersistedTelemetryState {
  const todayPt = getPacificDateKey();
  try {
    if (fs.existsSync(TELEMETRY_FILE_PATH)) {
      const raw = fs.readFileSync(TELEMETRY_FILE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as PersistedTelemetryState;
      const state: PersistedTelemetryState = {
        ...createFreshTelemetryState(todayPt),
        ...parsed,
      };
      for (const m of MODEL_FALLBACK_ORDER) {
        state.models[m] = {
          ...createInitialModelTelemetry(m),
          ...(parsed.models?.[m] ?? {}),
          roleLabel: MODEL_META[m].roleLabel,
          referenceNote: MODEL_META[m].referenceNote,
        };
        const cd = state.models[m].cooldownUntil;
        if (cd && cd > Date.now()) {
          modelCooldownUntil.set(m, cd);
        }
      }
      if (state.ptDateKey !== todayPt) {
        state.ptDateKey = todayPt;
        state.totalRequestsToday = 0;
        state.successToday = 0;
        state.rateLimitHitsToday = 0;
        state.tokensToday = 0;
        for (const m of MODEL_FALLBACK_ORDER) {
          state.models[m].requestsToday = 0;
          state.models[m].successToday = 0;
          state.models[m].rateLimitHitsToday = 0;
          state.models[m].otherErrorsToday = 0;
          state.models[m].tokensToday = 0;
        }
      }
      return state;
    }
  } catch {
    // ignore corrupted file and reinitialize cleanly
  }
  return createFreshTelemetryState(todayPt);
}

const telemetryState: PersistedTelemetryState = loadTelemetryState();

function ensurePacificDayRollover() {
  const todayPt = getPacificDateKey();
  if (telemetryState.ptDateKey !== todayPt) {
    telemetryState.ptDateKey = todayPt;
    telemetryState.totalRequestsToday = 0;
    telemetryState.successToday = 0;
    telemetryState.rateLimitHitsToday = 0;
    telemetryState.tokensToday = 0;
    for (const m of MODEL_FALLBACK_ORDER) {
      if (telemetryState.models[m]) {
        telemetryState.models[m].requestsToday = 0;
        telemetryState.models[m].successToday = 0;
        telemetryState.models[m].rateLimitHitsToday = 0;
        telemetryState.models[m].otherErrorsToday = 0;
        telemetryState.models[m].tokensToday = 0;
      }
    }
  }
}

function saveTelemetryState() {
  try {
    fs.writeFileSync(
      TELEMETRY_FILE_PATH,
      JSON.stringify(telemetryState, null, 2),
      'utf8'
    );
  } catch {
    // ignore disk write issues in read-only edge cases
  }
}

function extractHttpStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err) {
    const s = (err as { status?: unknown }).status;
    if (typeof s === 'number') return s;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const m = /\b(400|401|403|404|429|500|502|503)\b/.exec(msg);
  return m ? Number(m[1]) : null;
}

function isInvalidKeyError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    status === 401 ||
    /API_KEY_INVALID|API key not valid|invalid api key|API key expired|PERMISSION_DENIED.*key|unregistered callers/i.test(
      msg
    ) ||
    (status === 400 && /key/i.test(msg)) ||
    (status === 403 && /key|credential|permission/i.test(msg))
  );
}

function isRateLimitOrQuotaError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return status === 429 || /\b429\b|RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg);
}

function isModelUnavailableError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return status === 404 || /\b404\b|NOT_FOUND|not found|unsupported model/i.test(msg);
}

function parseCooldownMs(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const hms = /retry in\s*(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i.exec(msg);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const h = Number(hms[1] || 0);
    const m = Number(hms[2] || 0);
    const s = Number(hms[3] || 0);
    const ms = (h * 3600 + m * 60 + s) * 1000;
    if (ms > 0) return Math.min(ms, 24 * 3600 * 1000);
  }
  return 15 * 60 * 1000;
}

function summarizeApiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown API error');
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  return cleaned.length > 220 ? `${cleaned.slice(0, 217)}...` : cleaned;
}

function recordModelTelemetry(params: {
  model: string;
  task: ApiTaskName;
  latencyMs: number;
  outcome: ApiCallLogEntry['outcome'];
  httpStatus: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  cooldownUntil?: number | null;
  detail: string;
}) {
  ensurePacificDayRollover();
  const nowIso = new Date().toISOString();
  const mod =
    telemetryState.models[params.model] ??
    createInitialModelTelemetry(params.model as TelemetryModelName);
  telemetryState.models[params.model] = mod;

  telemetryState.totalRequestsToday += 1;
  telemetryState.totalRequestsAllTime += 1;
  telemetryState.lastLatencyMs = params.latencyMs;

  mod.requestsToday += 1;
  mod.totalRequests += 1;
  mod.lastLatencyMs = params.latencyMs;
  mod.lastUsedAt = nowIso;

  const addedTokens = params.totalTokens ?? 0;
  if (addedTokens > 0) {
    mod.tokensToday += addedTokens;
    telemetryState.tokensToday += addedTokens;
  }

  if (params.outcome === 'ok') {
    telemetryState.successToday += 1;
    telemetryState.activeModel = params.model;
    telemetryState.lastError = null;
    mod.successToday += 1;
    mod.lastStatus = 'ok';
    mod.cooldownUntil = null;
    mod.lastError = null;
  } else if (params.outcome === 'rate_limited') {
    telemetryState.rateLimitHitsToday += 1;
    telemetryState.totalRateLimitHitsAllTime += 1;
    telemetryState.lastError = params.detail;
    mod.rateLimitHitsToday += 1;
    mod.totalRateLimitHits += 1;
    mod.lastStatus = 'rate_limited';
    mod.cooldownUntil = params.cooldownUntil ?? null;
    mod.lastError = params.detail;
  } else if (params.outcome === 'invalid_key') {
    telemetryState.lastError = params.detail;
    mod.otherErrorsToday += 1;
    mod.lastStatus = 'invalid_key';
    mod.lastError = params.detail;
  } else if (params.outcome === 'unavailable') {
    telemetryState.lastError = params.detail;
    mod.otherErrorsToday += 1;
    mod.lastStatus = 'unavailable';
    mod.cooldownUntil = params.cooldownUntil ?? null;
    mod.lastError = params.detail;
  } else {
    telemetryState.lastError = params.detail;
    mod.otherErrorsToday += 1;
    mod.lastStatus = 'error';
    mod.lastError = params.detail;
  }

  const entry: ApiCallLogEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: nowIso,
    task: params.task,
    model: params.model,
    latencyMs: params.latencyMs,
    outcome: params.outcome,
    httpStatus: params.httpStatus,
    inputTokens: params.inputTokens ?? null,
    outputTokens: params.outputTokens ?? null,
    totalTokens: params.totalTokens ?? null,
    detail: params.detail,
  };

  telemetryState.recentCalls = [entry, ...telemetryState.recentCalls].slice(0, 25);
  saveTelemetryState();
}

export function getApiTelemetrySnapshot(): ApiKeyTelemetrySnapshot {
  ensurePacificDayRollover();
  const keyInfo = inspectApiKeyPresence();
  const now = Date.now();

  let effectiveVerificationStatus = telemetryState.verificationStatus;
  let effectiveVerificationDetail = telemetryState.verificationDetail;

  if (keyInfo.keyState === 'missing') {
    effectiveVerificationStatus = 'missing';
    effectiveVerificationDetail =
      'GEMINI_API_KEY is missing in your local .env or Secrets configuration.';
  } else if (keyInfo.keyState === 'placeholder') {
    effectiveVerificationStatus = 'placeholder';
    effectiveVerificationDetail =
      'Configured GEMINI_API_KEY is a placeholder value, not a live Google AI key.';
  }

  const models: ApiModelTelemetry[] = MODEL_FALLBACK_ORDER.map((m) => {
    const base = telemetryState.models[m] ?? createInitialModelTelemetry(m);
    const liveCd = modelCooldownUntil.get(m) ?? base.cooldownUntil;
    const activeCd = liveCd && liveCd > now ? liveCd : null;
    if (!activeCd && base.cooldownUntil && base.cooldownUntil <= now) {
      modelCooldownUntil.delete(m);
    }
    return {
      ...base,
      cooldownUntil: activeCd,
      lastStatus:
        activeCd && base.lastStatus === 'rate_limited'
          ? 'rate_limited'
          : !activeCd && base.lastStatus === 'rate_limited'
            ? 'ready'
            : base.lastStatus,
    };
  });

  return {
    keyState: keyInfo.keyState,
    maskedKey: keyInfo.maskedKey,
    keyLength: keyInfo.keyLength,
    verificationStatus: effectiveVerificationStatus,
    verifiedAt: telemetryState.verifiedAt,
    verifiedModel: telemetryState.verifiedModel,
    verifiedLatencyMs: telemetryState.verifiedLatencyMs,
    verificationDetail: effectiveVerificationDetail,
    spokenSummary: telemetryState.spokenSummary,
    activeModel: telemetryState.activeModel,
    fallbackOrder: [...MODEL_FALLBACK_ORDER],
    ptDateKey: telemetryState.ptDateKey,
    nextDailyResetIso: getNextPacificMidnightIso(),
    totalRequestsToday: telemetryState.totalRequestsToday,
    totalRequestsAllTime: telemetryState.totalRequestsAllTime,
    successToday: telemetryState.successToday,
    rateLimitHitsToday: telemetryState.rateLimitHitsToday,
    totalRateLimitHitsAllTime: telemetryState.totalRateLimitHitsAllTime,
    tokensToday: telemetryState.tokensToday,
    lastLatencyMs: telemetryState.lastLatencyMs,
    lastError: telemetryState.lastError,
    models,
    recentCalls: telemetryState.recentCalls,
  };
}

type ModelInteractionParams = Extract<
  Parameters<typeof defaultAi.interactions.create>[0],
  { model: string }
>;

type InteractionBaseParams = Omit<ModelInteractionParams, 'model' | 'stream'> & {
  stream?: false;
};

async function createInteractionWithFallback(
  params: InteractionBaseParams,
  task: ApiTaskName
) {
  const keyInfo = inspectApiKeyPresence();
  if (keyInfo.keyState === 'missing') {
    throw new Error('GEMINI_API_KEY is not configured in .env or Settings > Secrets.');
  }
  if (keyInfo.keyState === 'placeholder') {
    throw new Error(
      'GEMINI_API_KEY is still a placeholder string. Replace it with a real Gemini API key.'
    );
  }

  const client = getAiClient();
  const now = Date.now();
  const readyModels = MODEL_FALLBACK_ORDER.filter(
    (m) => (modelCooldownUntil.get(m) ?? 0) <= now
  );
  const candidates =
    readyModels.length > 0
      ? readyModels
      : [...MODEL_FALLBACK_ORDER].sort(
          (a, b) => (modelCooldownUntil.get(a) ?? 0) - (modelCooldownUntil.get(b) ?? 0)
        );

  let lastError: unknown = null;
  for (const model of candidates) {
    const startMs = Date.now();
    try {
      const interaction = await client.interactions.create({
        ...params,
        model,
        stream: false,
      });
      const latencyMs = Math.max(1, Date.now() - startMs);
      modelCooldownUntil.delete(model);

      const usage = (
        interaction as {
          usage?: {
            total_input_tokens?: number;
            total_output_tokens?: number;
            total_tokens?: number;
          };
        }
      ).usage;

      const inputTokens =
        typeof usage?.total_input_tokens === 'number' ? usage.total_input_tokens : null;
      const outputTokens =
        typeof usage?.total_output_tokens === 'number' ? usage.total_output_tokens : null;
      const totalTokens =
        typeof usage?.total_tokens === 'number'
          ? usage.total_tokens
          : inputTokens !== null || outputTokens !== null
            ? (inputTokens ?? 0) + (outputTokens ?? 0)
            : null;

      recordModelTelemetry({
        model,
        task,
        latencyMs,
        outcome: 'ok',
        httpStatus: 200,
        inputTokens,
        outputTokens,
        totalTokens,
        cooldownUntil: null,
        detail: `${model} responded cleanly in ${latencyMs}ms`,
      });

      if (
        telemetryState.verificationStatus !== 'verified_live' &&
        task !== 'verify_api'
      ) {
        telemetryState.verificationStatus = 'verified_live';
        telemetryState.verifiedAt = new Date().toISOString();
        telemetryState.verifiedModel = model;
        telemetryState.verifiedLatencyMs = latencyMs;
        telemetryState.verificationDetail = `Live response verified on ${model}.`;
        saveTelemetryState();
      }

      return { interaction, model, latencyMs };
    } catch (err) {
      lastError = err;
      const latencyMs = Math.max(1, Date.now() - startMs);
      const httpStatus = extractHttpStatus(err);
      const summary = summarizeApiError(err);

      if (isInvalidKeyError(err)) {
        recordModelTelemetry({
          model,
          task,
          latencyMs,
          outcome: 'invalid_key',
          httpStatus: httpStatus ?? 400,
          detail: summary,
        });
        telemetryState.verificationStatus = 'invalid_key';
        telemetryState.verifiedAt = new Date().toISOString();
        telemetryState.verifiedModel = model;
        telemetryState.verifiedLatencyMs = latencyMs;
        telemetryState.verificationDetail = `Google rejected the API key (${summary}).`;
        saveTelemetryState();
        throw err;
      }

      if (isRateLimitOrQuotaError(err)) {
        const until = Date.now() + parseCooldownMs(err);
        modelCooldownUntil.set(model, until);
        recordModelTelemetry({
          model,
          task,
          latencyMs,
          outcome: 'rate_limited',
          httpStatus: httpStatus ?? 429,
          cooldownUntil: until,
          detail: summary,
        });
        continue;
      }

      if (isModelUnavailableError(err)) {
        const until = Date.now() + 30 * 60 * 1000;
        modelCooldownUntil.set(model, until);
        recordModelTelemetry({
          model,
          task,
          latencyMs,
          outcome: 'unavailable',
          httpStatus: httpStatus ?? 404,
          cooldownUntil: until,
          detail: summary,
        });
        continue;
      }

      recordModelTelemetry({
        model,
        task,
        latencyMs,
        outcome: 'error',
        httpStatus,
        detail: summary,
      });
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(
        'All Gemini models are currently rate-limited. Please wait a moment or check quota.'
      );
}

function formatDurationHuman(ms: number, hindi: boolean): string {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hindi) {
    if (hrs > 0) return `${hrs} घंटे ${mins} मिनट`;
    if (mins > 0) return `${mins} मिनट ${secs} सेकंड`;
    return `${secs} सेकंड`;
  }
  if (hrs > 0) return `${hrs} hours ${mins} minutes`;
  if (mins > 0) return `${mins} minutes ${secs} seconds`;
  return `${secs} seconds`;
}

export async function verifyGeminiApiKeyLive(
  voiceLanguage: 'hi-IN' | 'en-GB' | 'en-IN' = 'hi-IN'
): Promise<{
  ok: boolean;
  telemetry: ApiKeyTelemetrySnapshot;
  spokenSummary: string;
}> {
  const keyInfo = inspectApiKeyPresence();
  const isHindi = voiceLanguage === 'hi-IN';
  const nowIso = new Date().toISOString();

  if (keyInfo.keyState === 'missing') {
    const spoken = isHindi
      ? 'सर, अभी कोई Gemini API key सेट नहीं मिली। इसलिए AI सर्च और विज़न चेक के बजाय लोकल बैकअप इस्तेमाल हो रहा है।'
      : 'Sir, no Gemini API key is currently configured, so J.A.R.V.I.S. cannot run live AI features until a valid key is set.';
    telemetryState.verificationStatus = 'missing';
    telemetryState.verifiedAt = nowIso;
    telemetryState.verifiedModel = null;
    telemetryState.verifiedLatencyMs = null;
    telemetryState.verificationDetail = 'GEMINI_API_KEY is missing from environment.';
    telemetryState.spokenSummary = spoken;
    saveTelemetryState();
    return { ok: false, telemetry: getApiTelemetrySnapshot(), spokenSummary: spoken };
  }

  if (keyInfo.keyState === 'placeholder') {
    const spoken = isHindi
      ? 'सर, आपकी .env फाइल में असली Gemini API key की जगह डमी प्लेसहोल्डर लिखा हुआ है। कृपया असली AI Studio की लगाएँ।'
      : 'Sir, your configured Gemini API key is a placeholder string, not a real Google AI Studio key.';
    telemetryState.verificationStatus = 'placeholder';
    telemetryState.verifiedAt = nowIso;
    telemetryState.verifiedModel = null;
    telemetryState.verifiedLatencyMs = null;
    telemetryState.verificationDetail =
      'Placeholder detected (MY_GEMINI_API_KEY / sample text). Not a genuine key.';
    telemetryState.spokenSummary = spoken;
    saveTelemetryState();
    return { ok: false, telemetry: getApiTelemetrySnapshot(), spokenSummary: spoken };
  }

  try {
    const { model, latencyMs } = await createInteractionWithFallback(
      {
        input: 'Health check ping. Reply with OK.',
        store: false,
        generation_config: {
          thinking_level: 'low',
          max_output_tokens: 16,
        },
      },
      'verify_api'
    );

    const snap = getApiTelemetrySnapshot();
    const latencyHumanHi =
      latencyMs >= 1000 ? `${(latencyMs / 1000).toFixed(1)} सेकंड` : `${latencyMs} मिलीसेकंड`;
    const latencyHumanEn =
      latencyMs >= 1000 ? `${(latencyMs / 1000).toFixed(1)} seconds` : `${latencyMs} milliseconds`;
    const spoken = isHindi
      ? `सर, आपकी Gemini API key बिल्कुल असली है और लाइव काम कर रही है। ${model} ने ${latencyHumanHi} में जवाब दिया। आज कुल ${snap.totalRequestsToday} रिक्वेस्ट चली हैं और रेट लिमिट ${snap.rateLimitHitsToday} बार हिट हुई है।`
      : `Sir, your Gemini API key is genuine and verified live on ${model} in ${latencyHumanEn}. Today has recorded ${snap.totalRequestsToday} requests and ${snap.rateLimitHitsToday} rate-limit hits.`;

    telemetryState.verificationStatus = 'verified_live';
    telemetryState.verifiedAt = new Date().toISOString();
    telemetryState.verifiedModel = model;
    telemetryState.verifiedLatencyMs = latencyMs;
    telemetryState.verificationDetail = `Live key authenticated on ${model} (${latencyMs}ms round-trip).`;
    telemetryState.spokenSummary = spoken;
    saveTelemetryState();

    return { ok: true, telemetry: getApiTelemetrySnapshot(), spokenSummary: spoken };
  } catch (err) {
    const snap = getApiTelemetrySnapshot();
    if (isInvalidKeyError(err)) {
      const spoken = isHindi
        ? 'सर, सावधान! यह API key नकली, गलत या एक्सपायर हो चुकी है। Google सर्वर ने इसे रिजेक्ट कर दिया है।'
        : 'Warning, Sir. Google rejected this Gemini API key as invalid, fake, or revoked.';
      telemetryState.verificationStatus = 'invalid_key';
      telemetryState.verifiedAt = new Date().toISOString();
      telemetryState.spokenSummary = spoken;
      saveTelemetryState();
      return { ok: false, telemetry: getApiTelemetrySnapshot(), spokenSummary: spoken };
    }

    if (isRateLimitOrQuotaError(err)) {
      const earliestResetMs = Math.min(
        ...snap.models
          .map((m) => (m.cooldownUntil ? m.cooldownUntil - Date.now() : Infinity))
          .filter((v) => v > 0)
      );
      const waitText = Number.isFinite(earliestResetMs)
        ? formatDurationHuman(earliestResetMs, isHindi)
        : formatDurationHuman(
            Math.max(1000, Date.parse(snap.nextDailyResetIso) - Date.now()),
            isHindi
          );

      const spoken = isHindi
        ? `सर, आपकी API key असली है, लेकिन अभी सभी मॉडल्स का फ्री कोटा या रेट लिमिट खत्म हो गया है। आज रेट लिमिट ${snap.rateLimitHitsToday} बार हिट हुई है, और अगला कूलडाउन लगभग ${waitText} में खुलेगा।`
        : `Sir, your Gemini API key is genuine, but all models are currently rate-limited after ${snap.rateLimitHitsToday} hits today. Next cooldown recovery is in about ${waitText}.`;
      telemetryState.verificationStatus = 'rate_limited';
      telemetryState.verifiedAt = new Date().toISOString();
      telemetryState.verificationDetail = `Key authenticated, but models hit 429 quota/rate limit. Next cooldown opens in ~${waitText}.`;
      telemetryState.spokenSummary = spoken;
      saveTelemetryState();
      return { ok: false, telemetry: getApiTelemetrySnapshot(), spokenSummary: spoken };
    }

    const msg = summarizeApiError(err);
    const spoken = isHindi
      ? `सर, API की जांच करते समय नेटवर्क या सर्वर त्रुटि आई: ${msg}`
      : `Sir, API verification encountered a network or server error: ${msg}`;
    telemetryState.verificationStatus = 'network_error';
    telemetryState.verifiedAt = new Date().toISOString();
    telemetryState.verificationDetail = msg;
    telemetryState.spokenSummary = spoken;
    saveTelemetryState();
    return { ok: false, telemetry: getApiTelemetrySnapshot(), spokenSummary: spoken };
  }
}

export interface ProfileQueryRequest {
  profiles: Array<{ id: number; displayName: string; targetSearches: number }>;
  topicFocus: string;
  excludeQueries?: string[];
}

export interface GeneratedProfileQueries {
  profileId: number;
  queries: string[];
}

export async function generateMeaningfulQueries(
  req: ProfileQueryRequest
): Promise<GeneratedProfileQueries[]> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const excluded = Array.from(
    new Set(
      (req.excludeQueries ?? [])
        .map((q) => q.trim())
        .filter(Boolean)
    )
  ).slice(-200);

  const profileSummary = req.profiles
    .map(
      (p) =>
        `Profile ID ${p.id} ("${p.displayName}"): needs ${Math.max(1, Math.min(30, p.targetSearches))} unique meaningful searches`
    )
    .join('\n');

  const excludeBlock =
    excluded.length > 0
      ? `\nDO NOT repeat, reuse, or closely paraphrase ANY of these previously searched queries:\n${excluded
          .slice(-120)
          .map((q) => `- ${q}`)
          .join('\n')}`
      : '';

  const prompt = `Generate completely fresh, natural, human-like Bing web search queries for each of the profiles listed below.
Topic focus preference: ${req.topicFocus || 'Mixed everyday curiosity (technology, India & world news, cricket/sports, healthy cooking recipes, personal finance, science, coding, travel)'}.
Random variation seed: ${Date.now()}-${Math.floor(Math.random() * 100000)}

Strict rules:
1. Every single query across ALL profiles must be 100% unique (no duplicates, no slight word swaps, no repeating topics across profiles).
2. Every query must read like a real person typing a genuine question or research search (3 to 8 words long). NEVER output single letters, gibberish, or repetitive patterns.
3. Mix categories naturally: practical how-to questions, tech comparisons, current science/space facts, recipes, sports schedules, career/learning, history, and travel ideas.
4. Keep every query safe, clean, and realistic for everyday search.${excludeBlock}

Profiles:
${profileSummary}`;

  const { interaction } = await createInteractionWithFallback(
    {
      input: prompt,
      system_instruction:
        'You are J.A.R.V.I.S., an intelligent AI planner that crafts fresh, never-repeated, human-like research queries so every session looks completely original and organic.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            assignments: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  profileId: { type: 'integer' },
                  queries: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
                required: ['profileId', 'queries'],
              },
            },
          },
          required: ['assignments'],
        },
      },
    },
    'generate_queries'
  );

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error('Gemini returned an empty response while generating search queries.');
  }

  const parsed = JSON.parse(raw) as { assignments: GeneratedProfileQueries[] };
  const seen = new Set(excluded.map((q) => q.toLowerCase()));

  return (parsed.assignments ?? []).map((item) => {
    const cleanQueries: string[] = [];
    for (const q of item.queries ?? []) {
      const trimmed = q.trim();
      const key = trimmed.toLowerCase();
      if (trimmed.length >= 4 && !seen.has(key)) {
        seen.add(key);
        cleanQueries.push(trimmed);
      }
    }
    return {
      profileId: item.profileId,
      queries: cleanQueries,
    };
  });
}

export interface JarvisChatRequest {
  message: string;
  history: Array<{ sender: 'jarvis' | 'user' | 'system'; text: string }>;
  context: {
    bridgeConnected: boolean;
    missionState: string;
    activeDoubt: string | null;
    profilesSummary: string;
    voiceLanguage: 'hi-IN' | 'en-GB' | 'en-IN';
  };
}

export interface JarvisChatResponse {
  reply: string;
  spokenReply: string;
  intent:
    | 'none'
    | 'generate_queries'
    | 'start_mission'
    | 'pause_mission'
    | 'resume_mission'
    | 'resolve_continue'
    | 'resolve_skip'
    | 'abort_mission'
    | 'verify_api';
}

export async function chatWithJarvis(req: JarvisChatRequest): Promise<JarvisChatResponse> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const recentHistory = req.history
    .slice(-8)
    .map((m) => `${m.sender.toUpperCase()}: ${m.text}`)
    .join('\n');

  const languageStyle =
    req.context.voiceLanguage === 'hi-IN'
      ? 'Important dual-language rule: "reply" (the written text shown on screen) MUST be in clear, concise, Iron Man J.A.R.V.I.S. English (addressing the user as "Sir"). Meanwhile, "spokenReply" (used only for Text-to-Speech voice output) MUST be in natural, respectful Hindi (Devanagari script, e.g., "जी सर, सभी चुने हुए प्रोफ़ाइल पर काम शुरू कर रहा हूँ।").'
      : req.context.voiceLanguage === 'en-IN'
        ? 'Respond in crisp, respectful Iron Man J.A.R.V.I.S. style mixed with natural Hinglish where helpful (addressing the user as "Sir").'
        : 'Respond in refined, intelligent British Iron Man J.A.R.V.I.S. style (concise, calm, witty, addressing the user as "Sir").';

  const prompt = `Current system context:
- Local Windows Edge Bridge Connected: ${req.context.bridgeConnected ? 'YES' : 'NO (User needs to run start_jarvis.bat on their Windows laptop for live Edge automation)'}
- Mission State: ${req.context.missionState}
- Active Doubt Waiting on User: ${req.context.activeDoubt || 'None'}
- Profiles Summary: ${req.context.profilesSummary}

Recent conversation:
${recentHistory}

User says: "${req.message}"

Decide the user's intent if they are issuing a command:
- "verify_api" if they ask to check/verify Gemini API key authenticity, quota, rate limit, or API status
- "generate_queries" if they ask to create/refresh/plan meaningful searches
- "start_mission" if they tell Jarvis to begin/start/run the configured profiles
- "pause_mission" if they say pause/stop temporarily/wait
- "resume_mission" if they say resume/continue
- "resolve_continue" if there is an active doubt and they say yes/continue/done/fixed
- "resolve_skip" if there is an active doubt and they say skip this profile/next
- "abort_mission" if they say cancel/abort/stop mission completely
- "none" for normal conversation, setup help, or questions.

Return JSON with:
- reply: clear written response shown on screen (1 to 3 concise sentences, English when voiceLanguage is hi-IN)
- spokenReply: natural sentence spoken aloud via Text-to-Speech (Hindi Devanagari when voiceLanguage is hi-IN, no markdown/bullets)
- intent: one of the exact enum strings above.`;

  const { interaction } = await createInteractionWithFallback(
    {
      input: prompt,
      system_instruction: `${languageStyle} Keep answers practical and truthful: never claim you controlled Edge on the user's laptop unless Local Windows Edge Bridge Connected is YES.`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            spokenReply: { type: 'string' },
            intent: {
              type: 'string',
              enum: [
                'none',
                'generate_queries',
                'start_mission',
                'pause_mission',
                'resume_mission',
                'resolve_continue',
                'resolve_skip',
                'abort_mission',
                'verify_api',
              ],
            },
          },
          required: ['reply', 'spokenReply', 'intent'],
        },
      },
    },
    'chat'
  );

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error('Gemini returned an empty response.');
  }
  return JSON.parse(raw) as JarvisChatResponse;
}

export interface AuditMissionRequest {
  bridgeConnected: boolean;
  missionState: string;
  voiceLanguage: 'hi-IN' | 'en-GB' | 'en-IN';
  profiles: Array<{
    id: number;
    displayName: string;
    profileDir: string;
    emailHint: string;
    enabled: boolean;
    status: string;
    completedSearches: number;
    targetSearches: number;
    searchBoxCount?: number;
    urlFallbackCount?: number;
    aiModeCount?: number;
    claimedPoints?: number;
    coinsBefore?: number | null;
    coinsAfter?: number | null;
    searchMeter?: string;
    coinsVerified?: boolean | null;
    lastNote?: string;
  }>;
  auditEvents: Array<{
    time: string;
    profileId?: number;
    profileName?: string;
    type: string;
    detail: string;
    url?: string;
  }>;
  logs: Array<{ time: string; text: string }>;
  evidenceFrames?: Array<{
    profileId: number;
    profileName: string;
    label: string;
    capturedAt?: string;
    pageUrl?: string;
    dataUrl: string;
  }>;
  settings: {
    minDelaySec: number;
    maxDelaySec: number;
    checkRewardsDashboard: boolean;
    autoClaimPoints: boolean;
    clickFirstResult: boolean;
    voiceSource: 'hud' | 'terminal';
  };
}

export interface AuditMissionResponse {
  overallStatus: 'verified_clean' | 'needs_attention' | 'mistakes_found';
  headline: string;
  spokenSummary: string;
  profileVerdicts: Array<{
    profileId: number;
    profileName: string;
    completionText: string;
    verifiedOk: boolean;
    issueSummary: string;
  }>;
  findings: Array<{
    severity: 'critical' | 'warning' | 'good';
    title: string;
    mistake: string;
    howToFix: string;
    fixAction:
      | 'none'
      | 'sync_profiles'
      | 'refresh_queries'
      | 'fix_pacing'
      | 'enable_rewards'
      | 'open_setup';
  }>;
}

export async function auditMissionWithJarvis(
  req: AuditMissionRequest
): Promise<AuditMissionResponse> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const enabledProfiles = req.profiles.filter((p) => p.enabled);
  const profileLines = enabledProfiles
    .map(
      (p) =>
        `- ID ${p.id} "${p.displayName}" (${p.profileDir}${p.emailHint ? `, ${p.emailHint}` : ''}): status=${p.status}, completed=${p.completedSearches}/${p.targetSearches}, webpageSearchBox=${p.searchBoxCount ?? 0}, urlBarFallback=${p.urlFallbackCount ?? 0}, aiModeHits=${p.aiModeCount ?? 0}, coinsBefore=${p.coinsBefore ?? 'unknown'}, coinsAfter=${p.coinsAfter ?? 'unknown'}, searchMeter=${p.searchMeter || 'unknown'}, coinsVerified=${p.coinsVerified ?? 'unknown'}, claimedPoints=${p.claimedPoints ?? 0}${p.lastNote ? `, note="${p.lastNote}"` : ''}`
    )
    .join('\n');

  const eventLines =
    req.auditEvents.length > 0
      ? req.auditEvents
          .slice(-50)
          .map(
            (e) =>
              `[${e.time}] (${e.profileName || 'System'}) ${e.type}: ${e.detail}${e.url ? ` [${e.url}]` : ''}`
          )
          .join('\n')
      : 'No granular audit events recorded yet.';

  const logLines =
    req.logs.length > 0
      ? req.logs
          .slice(-30)
          .map((l) => `[${l.time}] ${l.text}`)
          .join('\n')
      : 'No execution logs yet.';

  const voiceRule =
    req.voiceLanguage === 'hi-IN'
      ? 'spokenSummary MUST be natural, clear Hindi (Devanagari script) addressing the user as "सर", clearly stating whether all IDs actually earned their Rewards coins & completed searches, exact mistakes found, and exact fixes.'
      : req.voiceLanguage === 'en-IN'
        ? 'spokenSummary should be clear, helpful Hinglish addressing "Sir".'
        : 'spokenSummary should be crisp British J.A.R.V.I.S. English addressing "Sir".';

  const frames = (req.evidenceFrames ?? []).slice(-6);
  const frameDescriptions =
    frames.length > 0
      ? `\nAttached Live Edge Screenshots (${frames.length}):\n${frames
          .map(
            (f, idx) =>
              `- Image #${idx + 1}: Profile ID ${f.profileId} ("${f.profileName}") · ${f.label}${f.pageUrl ? ` · URL: ${f.pageUrl}` : ''}`
          )
          .join('\n')}\nINSPECT EVERY ATTACHED IMAGE WITH YOUR EYES: verify if classic Bing search results (not AI Mode/Copilot) loaded, read any visible Microsoft Rewards coin badge or "Search with Bing X/30" meter or "Sign in"/error/popup shown on screen, and cite what you visibly see in each profile's verdict and findings.`
      : '';

  const prompt = `You are J.A.R.V.I.S. QA & Diagnostics Inspector WITH VISION EYES.
Inspect this Windows Edge Bing search automation run, verify BOTH whether every enabled Edge ID completed its searches AND whether Microsoft Rewards coins / "Search with Bing X/30" meter actually credited properly, diagnose any user configuration mistakes or automation misses, and give exact actionable fixes.

System state:
- Bridge Connected: ${req.bridgeConnected ? 'YES' : 'NO'}
- Mission State: ${req.missionState}
- Settings: minDelay=${req.settings.minDelaySec}s, maxDelay=${req.settings.maxDelaySec}s, checkRewardsDashboard=${req.settings.checkRewardsDashboard}, autoClaimPoints=${req.settings.autoClaimPoints}, clickFirstResult=${req.settings.clickFirstResult}, voiceSource=${req.settings.voiceSource}

Enabled Profiles (${enabledProfiles.length}):
${profileLines || 'None enabled'}

Telemetry Events:
${eventLines}

Recent Logs:
${logLines}
${frameDescriptions}

Checks to evaluate thoroughly:
1. Visual Screen & Coin Verification per ID: Look at both the telemetry AND any attached screenshot for each profile. Did Rewards points or "Search with Bing X/30" reach full target? If visual screenshot shows 9/30 or sign-in prompt or AI Mode or popup blocking search, flag verifiedOk=false and explain exactly what is visible on screen and WHY.
2. Search Method Check: Did urlFallbackCount > 0 or aiModeHits > 0 occur? Explain exact cause & fix.
3. Pacing & Waste Check: Is minDelaySec < 5 (which Microsoft Rewards silently ignores and causes missing coins like 9/30)? Is clickFirstResult=true causing slow website opening?
4. Provide actionable fixAction enums when applicable:
   - "open_setup" if bridge is offline or agent needs updating
   - "sync_profiles" if profileDirs look default/unmapped while bridge is online
   - "refresh_queries" if queries need refreshing
   - "fix_pacing" if minDelaySec < 5 or delays are too fast for Rewards cooldown
   - "enable_rewards" if Rewards check is disabled (required to verify coins before switching IDs)
   - "none" otherwise.

Keep all written text fields (headline, profileVerdicts, findings.title/mistake/howToFix) in clear concise English. ${voiceRule}`;

  const multimodalInput: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mime_type: 'image/png' | 'image/jpeg' }
  > = [{ type: 'text', text: prompt }];

  for (const frame of frames) {
    const match = /^data:(image\/(?:png|jpeg));base64,(.+)$/i.exec(frame.dataUrl || '');
    if (match && match[2]) {
      const mimeType = match[1].toLowerCase() === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      multimodalInput.push({
        type: 'image',
        data: match[2],
        mime_type: mimeType,
      });
    }
  }

  const { interaction } = await createInteractionWithFallback(
    {
      input: multimodalInput.length > 1 ? multimodalInput : prompt,
      system_instruction:
        'You are an expert browser-automation QA engineer and visual screen inspector. Read numbers, Rewards meters, popups, AI Mode banners, and search boxes accurately from the attached Edge screenshots.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            overallStatus: {
              type: 'string',
              enum: ['verified_clean', 'needs_attention', 'mistakes_found'],
            },
            headline: { type: 'string' },
            spokenSummary: { type: 'string' },
            profileVerdicts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  profileId: { type: 'integer' },
                  profileName: { type: 'string' },
                  completionText: { type: 'string' },
                  verifiedOk: { type: 'boolean' },
                  issueSummary: { type: 'string' },
                },
                required: [
                  'profileId',
                  'profileName',
                  'completionText',
                  'verifiedOk',
                  'issueSummary',
                ],
              },
            },
            findings: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  severity: { type: 'string', enum: ['critical', 'warning', 'good'] },
                  title: { type: 'string' },
                  mistake: { type: 'string' },
                  howToFix: { type: 'string' },
                  fixAction: {
                    type: 'string',
                    enum: [
                      'none',
                      'sync_profiles',
                      'refresh_queries',
                      'fix_pacing',
                      'enable_rewards',
                      'open_setup',
                    ],
                  },
                },
                required: ['severity', 'title', 'mistake', 'howToFix', 'fixAction'],
              },
            },
          },
          required: [
            'overallStatus',
            'headline',
            'spokenSummary',
            'profileVerdicts',
            'findings',
          ],
        },
      },
    },
    'audit_mission'
  );

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error('Gemini returned an empty audit report.');
  }
  return JSON.parse(raw) as AuditMissionResponse;
}

export interface VisionLocateRequest {
  imageBase64: string;
  mimeType?: 'image/png' | 'image/jpeg';
  goal:
    | 'find_search_box'
    | 'read_rewards'
    | 'inspect_live'
    | 'find_rewards_badge'
    | 'claim_rewards'
    | 'find_keep_earning';
}

export interface VisionLocateResponse {
  pageType:
    | 'bing_home'
    | 'bing_serp'
    | 'ai_mode'
    | 'rewards_page'
    | 'signin'
    | 'captcha'
    | 'other';
  searchBoxVisible: boolean;
  searchBoxXNorm: number;
  searchBoxYNorm: number;
  rewardBadgeVisible: boolean;
  rewardBadgeXNorm: number;
  rewardBadgeYNorm: number;
  claimActionVisible: boolean;
  claimActionXNorm: number;
  claimActionYNorm: number;
  readyToClaimPoints: number | null;
  keepEarningVisible: boolean;
  keepEarningXNorm: number;
  keepEarningYNorm: number;
  keepEarningTitle: string;
  keepEarningMeter: string;
  showMoreVisible: boolean;
  showMoreXNorm: number;
  showMoreYNorm: number;
  drawerClaimVisible: boolean;
  drawerClaimXNorm: number;
  drawerClaimYNorm: number;
  availablePoints: number | null;
  searchMeter: string;
  blockerReason: string;
  summary: string;
}

export async function visionInspectEdgeFrame(
  req: VisionLocateRequest
): Promise<VisionLocateResponse> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const cleanBase64 = req.imageBase64.replace(/^data:image\/[a-z]+;base64,/i, '').trim();
  if (!cleanBase64) {
    throw new Error('Screenshot image data is empty.');
  }

  const prompt = `Look carefully at this Microsoft Edge browser screenshot (normalized coordinate grid: X from 0=left to 1000=right, Y from 0=top to 1000=bottom).
Task goal: "${req.goal}"

Identify accurately:
1. pageType:
   - "bing_serp": classic Bing search results page (www.bing.com/search?q=...)
   - "bing_home": Bing main homepage
   - "ai_mode": Bing AI Mode / Copilot Search chat view
   - "rewards_page": Microsoft Rewards dashboard / pointsbreakdown / Microsoft Rewards right-side flyout panel
   - "signin": Microsoft Sign-In / password / verification prompt
   - "captcha": Human verification / captcha challenge
   - "other": anything else
2. searchBoxVisible + searchBoxXNorm + searchBoxYNorm:
   - Locate the center-left text typing area of the classic Bing WEBPAGE search box (#sb_form_q).
   - STRICTLY IGNORE Edge's top browser Address Bar (with the lock icon / URL), and STRICTLY IGNORE "AI Mode" or "Ask Copilot" buttons/inputs.
   - Return integer coordinates 0..1000 relative to the full screenshot (set 0,0 and searchBoxVisible=false if no classic Bing search input exists).
3. rewardBadgeVisible + rewardBadgeXNorm + rewardBadgeYNorm:
   - Locate the Microsoft Rewards points badge in the top-right Bing header (e.g. a number like "15171" with a blue/teal medal icon just left of the hamburger menu / profile icon).
   - Return integer coordinates 0..1000 if visible, else 0,0 and false.
4. readyToClaimPoints + claimActionVisible + claimActionXNorm + claimActionYNorm:
   - On rewards.bing.com/dashboard, inspect the "Ready to claim" card: read the integer shown (e.g. 3, 15, or 0) into readyToClaimPoints.
   - If the right-side "Claim points" drawer is open and you see the large pill button labeled "Claim points" (bright white button in Dark Mode or dark button in Light Mode, positioned directly below "3 Pending" / "Pending" — DO NOT click the top drawer heading text "Claim points" above "Pending"), set claimActionVisible=true and return the exact center of that "Claim points" button!
   - Otherwise, if "Ready to claim" > 0 and you see the "Claim >" link/button inside the "Ready to claim" card (DO NOT click "Redeem >"), set claimActionVisible=true and return the exact center of "Claim >".
   - If Ready to claim is 0 or no claim button exists, set claimActionVisible=false and 0,0.
5. keepEarningVisible + keepEarningXNorm + keepEarningYNorm + keepEarningTitle + keepEarningMeter + showMoreVisible + showMoreXNorm + showMoreYNorm:
   - Inside the open Bing Microsoft Rewards right-side flyout drawer ("Keep earning" section), read "Keep earning X/Y" (e.g. "15/50" or "25/50") into keepEarningMeter (or "" if not visible).
   - Look for clickable quick flashcard tasks with a grey/purple "+5", "+10", "+15", or "+30" badge that are NOT green checkmark "Completed" (e.g. "Take today's news quiz", "Quote of the day", "Do you know the answer?", daily trivia/poll, or "Mid-week puzzle").
   - STRICTLY SKIP & NEVER PICK: "Make the new year yours" / "Create a custom 2027 wallpaper", "New Wallpaper Every Day", "Discord Nitro", "Turn referrals into rewards", "Your EPL", "Refer and Earn", "Membership benefits", "Order history", "FAQ", and already green "✓ Completed" cards.
   - Return the center coordinates (0..1000) of the best pending flashcard and its short title, or keepEarningVisible=false if none remain in view.
   - Also check if a "Show more v" pill button is visible under Keep earning: if yes, return showMoreVisible=true and its exact center coordinates (else false, 0, 0).
6. drawerClaimVisible + drawerClaimXNorm + drawerClaimYNorm:
   - Inside the top of the Bing Microsoft Rewards right-side flyout drawer, if you see "X unclaimed points" with an active "Claim" button (next to "Redeem", NOT greyed out), return drawerClaimVisible=true and the exact center of that "Claim" button.
7. availablePoints: integer if Microsoft Rewards points balance is visible in header or panel (e.g. 9463 or 5920), else null.
8. searchMeter: exact X/Y string if "Search with Bing" or "PC search" progress meter is visible (e.g. "9/30" or "30/30"), else "".
9. blockerReason: short note if a login, cookie banner, popup, AI Mode trap, or error is blocking automation, else "".
10. summary: 1 crisp sentence summarizing what you visually observe on screen.`;

  const { interaction } = await createInteractionWithFallback(
    {
      input: [
        { type: 'text', text: prompt },
        {
          type: 'image',
          data: cleanBase64,
          mime_type: req.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
        },
      ],
      system_instruction:
        'You are J.A.R.V.I.S. computer-vision eyes for Windows Edge automation. Be pixel-accurate when locating the Bing webpage search input, top-right Rewards coin badge, Ready-to-Claim / Claim points buttons, Keep earning uncompleted flashcards ("+5"/"10" non-promo cards), Show more button, flyout Claim buttons, and reading "Search with Bing X/Y" and "Keep earning X/Y" meters.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            pageType: {
              type: 'string',
              enum: [
                'bing_home',
                'bing_serp',
                'ai_mode',
                'rewards_page',
                'signin',
                'captcha',
                'other',
              ],
            },
            searchBoxVisible: { type: 'boolean' },
            searchBoxXNorm: { type: 'integer' },
            searchBoxYNorm: { type: 'integer' },
            rewardBadgeVisible: { type: 'boolean' },
            rewardBadgeXNorm: { type: 'integer' },
            rewardBadgeYNorm: { type: 'integer' },
            claimActionVisible: { type: 'boolean' },
            claimActionXNorm: { type: 'integer' },
            claimActionYNorm: { type: 'integer' },
            readyToClaimPoints: { type: ['integer', 'null'] },
            keepEarningVisible: { type: 'boolean' },
            keepEarningXNorm: { type: 'integer' },
            keepEarningYNorm: { type: 'integer' },
            keepEarningTitle: { type: 'string' },
            keepEarningMeter: { type: 'string' },
            showMoreVisible: { type: 'boolean' },
            showMoreXNorm: { type: 'integer' },
            showMoreYNorm: { type: 'integer' },
            drawerClaimVisible: { type: 'boolean' },
            drawerClaimXNorm: { type: 'integer' },
            drawerClaimYNorm: { type: 'integer' },
            availablePoints: { type: ['integer', 'null'] },
            searchMeter: { type: 'string' },
            blockerReason: { type: 'string' },
            summary: { type: 'string' },
          },
          required: [
            'pageType',
            'searchBoxVisible',
            'searchBoxXNorm',
            'searchBoxYNorm',
            'rewardBadgeVisible',
            'rewardBadgeXNorm',
            'rewardBadgeYNorm',
            'claimActionVisible',
            'claimActionXNorm',
            'claimActionYNorm',
            'readyToClaimPoints',
            'keepEarningVisible',
            'keepEarningXNorm',
            'keepEarningYNorm',
            'keepEarningTitle',
            'keepEarningMeter',
            'showMoreVisible',
            'showMoreXNorm',
            'showMoreYNorm',
            'drawerClaimVisible',
            'drawerClaimXNorm',
            'drawerClaimYNorm',
            'availablePoints',
            'searchMeter',
            'blockerReason',
            'summary',
          ],
        },
      },
    },
    'vision_locate'
  );

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error('Gemini vision returned an empty response.');
  }
  return JSON.parse(raw) as VisionLocateResponse;
}
