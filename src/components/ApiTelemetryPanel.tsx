import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  Zap,
} from 'lucide-react';
import type {
  ApiCallLogEntry,
  ApiKeyTelemetrySnapshot,
  ApiModelTelemetry,
  ApiTaskName,
} from '../types/jarvis.ts';

interface ApiTelemetryPanelProps {
  telemetry: ApiKeyTelemetrySnapshot | null;
  isVerifying: boolean;
  onVerifyApi: () => void;
  onRefreshTelemetry: () => void;
}

const TASK_LABELS: Record<ApiTaskName, string> = {
  verify_api: 'Live Key Check',
  generate_queries: 'Query Planner',
  chat: 'J.A.R.V.I.S. Chat',
  audit_mission: 'AI Audit',
  vision_locate: 'Vision Eyes',
};

function formatCountdown(targetIsoOrMs: string | number | null, nowMs: number): string {
  if (!targetIsoOrMs) return '00:00:00';
  const targetMs =
    typeof targetIsoOrMs === 'number' ? targetIsoOrMs : Date.parse(targetIsoOrMs);
  if (!Number.isFinite(targetMs)) return '00:00:00';
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function getVerdictPresentation(telemetry: ApiKeyTelemetrySnapshot | null) {
  if (!telemetry) {
    return {
      label: 'Checking...',
      accentClass: 'text-slate-300',
      subText: 'Fetching live telemetry from server.',
      icon: Activity,
    };
  }
  switch (telemetry.verificationStatus) {
    case 'verified_live':
      return {
        label: 'Verified Live & Authentic',
        accentClass: 'text-emerald-400',
        subText: telemetry.verificationDetail,
        icon: ShieldCheck,
      };
    case 'invalid_key':
      return {
        label: 'Fake / Rejected Key',
        accentClass: 'text-rose-400',
        subText: telemetry.verificationDetail,
        icon: ShieldAlert,
      };
    case 'placeholder':
      return {
        label: 'Dummy Placeholder Detected',
        accentClass: 'text-amber-300',
        subText: telemetry.verificationDetail,
        icon: AlertTriangle,
      };
    case 'missing':
      return {
        label: 'No API Key Configured',
        accentClass: 'text-amber-300',
        subText: telemetry.verificationDetail,
        icon: KeyRound,
      };
    case 'rate_limited':
      return {
        label: 'Authentic · Rate Limited (429)',
        accentClass: 'text-amber-300',
        subText: telemetry.verificationDetail,
        icon: Clock,
      };
    case 'network_error':
      return {
        label: 'Connection Error',
        accentClass: 'text-rose-300',
        subText: telemetry.verificationDetail,
        icon: AlertTriangle,
      };
    default:
      return {
        label: 'Ready to Verify',
        accentClass: 'text-sky-300',
        subText: telemetry.verificationDetail,
        icon: ShieldCheck,
      };
  }
}

function renderModelState(mod: ApiModelTelemetry, nowMs: number, activeModel: string) {
  const cooldownRemainingMs = mod.cooldownUntil ? Math.max(0, mod.cooldownUntil - nowMs) : 0;
  if (cooldownRemainingMs > 0) {
    return (
      <div className="space-y-1">
        <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-amber-300 tabular-nums">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          <span>Cooldown {formatCountdown(mod.cooldownUntil, nowMs)}</span>
        </span>
        <div className="h-1 w-28 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full w-1/2 bg-amber-400 animate-sweep-x" />
        </div>
      </div>
    );
  }
  if (mod.lastStatus === 'invalid_key') {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-rose-400">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        <span>Key Rejected</span>
      </span>
    );
  }
  if (mod.lastStatus === 'ok' && mod.model === activeModel) {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>Active &amp; Live</span>
      </span>
    );
  }
  if (mod.lastStatus === 'error') {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-rose-300">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>Error</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-sky-300">
      <Zap className="h-3.5 w-3.5 shrink-0" />
      <span>Ready</span>
    </span>
  );
}

function renderCallOutcome(entry: ApiCallLogEntry) {
  switch (entry.outcome) {
    case 'ok':
      return (
        <span className="font-mono text-xs font-medium text-emerald-400 tabular-nums">
          {entry.httpStatus ?? 200} OK
        </span>
      );
    case 'rate_limited':
      return (
        <span className="font-mono text-xs font-medium text-amber-300 tabular-nums">
          {entry.httpStatus ?? 429} LIMIT
        </span>
      );
    case 'invalid_key':
      return (
        <span className="font-mono text-xs font-medium text-rose-400 tabular-nums">
          {entry.httpStatus ?? 403} FAKE/ERR
        </span>
      );
    default:
      return (
        <span className="font-mono text-xs font-medium text-rose-300 tabular-nums">
          {entry.httpStatus ?? 'ERR'}
        </span>
      );
  }
}

export function ApiTelemetryPanel({
  telemetry,
  isVerifying,
  onVerifyApi,
  onRefreshTelemetry,
}: ApiTelemetryPanelProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [showLogs, setShowLogs] = useState(true);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const verdict = getVerdictPresentation(telemetry);
  const VerdictIcon = verdict.icon;

  const activeCooldownCount =
    telemetry?.models.filter((m) => m.cooldownUntil && m.cooldownUntil > nowMs).length ?? 0;

  const nextCooldownTargetMs = telemetry
    ? Math.min(
        ...telemetry.models
          .map((m) => (m.cooldownUntil && m.cooldownUntil > nowMs ? m.cooldownUntil : Infinity))
      )
    : Infinity;

  const successRatePct =
    telemetry && telemetry.totalRequestsToday > 0
      ? Math.round((telemetry.successToday / telemetry.totalRequestsToday) * 100)
      : null;

  return (
    <section className="hud-panel animate-panel-enter relative overflow-hidden rounded-2xl">
      {/* Live scanning progress sweep along top edge */}
      {isVerifying ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-sky-950">
          <div className="h-full w-1/2 bg-sky-400 animate-sweep-x" />
        </div>
      ) : null}

      {/* Header Band */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/80 px-6 py-5">
        <div className="flex items-start gap-3.5">
          <div className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-[#060C18]">
            {isVerifying ? (
              <span className="absolute inset-0 rounded-xl border border-sky-400/60 animate-radar-ping" />
            ) : null}
            <VerdictIcon className={`h-4.5 w-4.5 ${verdict.accentClass}`} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-100">
                Gemini API Key Authenticity &amp; Real-Time Quota Console
              </h2>
              <span className={`font-mono text-xs font-medium ${verdict.accentClass}`}>
                {isVerifying ? 'Probing Google API...' : verdict.label}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              {verdict.subText}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onRefreshTelemetry}
            disabled={isVerifying}
            className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#060C18]/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800 active:scale-[0.98] disabled:opacity-45"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={onVerifyApi}
            disabled={isVerifying}
            className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98] disabled:opacity-50"
          >
            <Volume2 className={`h-3.5 w-3.5 ${isVerifying ? 'animate-pulse' : ''}`} />
            <span>{isVerifying ? 'Testing Key Live...' : 'Verify Live API & Speak'}</span>
          </button>
        </div>
      </div>

      {/* 4-Column Telemetry Metrics Band (Hairline Divided, Zero Nested Cards) */}
      <div className="grid grid-cols-1 divide-y divide-slate-800/75 border-b border-slate-800/80 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <div className="px-6 py-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Server Key Fingerprint
          </div>
          <div className="mt-1.5 font-mono text-sm font-semibold text-slate-100 tabular-nums">
            {telemetry?.maskedKey ?? 'Checking...'}
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
            {telemetry?.verifiedAt
              ? `Verified ${formatShortTime(telemetry.verifiedAt)}${telemetry.verifiedLatencyMs ? ` · ${telemetry.verifiedLatencyMs}ms` : ''}`
              : 'Not live-tested yet'}
          </div>
        </div>

        <div className="px-6 py-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Requests Today ({telemetry?.ptDateKey ?? 'PT'})
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-100 tabular-nums">
            {telemetry?.totalRequestsToday ?? 0}
            <span className="ml-2 text-xs font-normal text-emerald-400">
              {telemetry?.successToday ?? 0} ok
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
            Lifetime: {telemetry?.totalRequestsAllTime ?? 0}
            {successRatePct !== null ? ` · ${successRatePct}% pass` : ''}
          </div>
        </div>

        <div className="px-6 py-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            429 Rate-Limit Hits
          </div>
          <div
            className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
              (telemetry?.rateLimitHitsToday ?? 0) > 0 ? 'text-amber-300' : 'text-emerald-400'
            }`}
          >
            {telemetry?.rateLimitHitsToday ?? 0}
            <span className="ml-2 text-xs font-normal text-slate-400">
              today ({telemetry?.totalRateLimitHitsAllTime ?? 0} total)
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
            Tokens today: {(telemetry?.tokensToday ?? 0).toLocaleString()}
          </div>
        </div>

        <div className="px-6 py-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Daily Reset (Midnight PT)
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-sky-300 tabular-nums">
            {formatCountdown(telemetry?.nextDailyResetIso ?? null, nowMs)}
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
            {activeCooldownCount > 0 && Number.isFinite(nextCooldownTargetMs)
              ? `${activeCooldownCount} model cooling · opens in ${formatCountdown(nextCooldownTargetMs, nowMs)}`
              : telemetry?.lastLatencyMs
                ? `Last response: ${telemetry.lastLatencyMs}ms`
                : 'All fallback tiers unlocked'}
          </div>
        </div>
      </div>

      {/* Spoken AI Summary Line when verified */}
      {telemetry?.spokenSummary ? (
        <div className="flex items-start gap-3 border-b border-slate-800/80 bg-[#060C18]/55 px-6 py-3 text-xs text-slate-200">
          <Volume2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="leading-relaxed">{telemetry.spokenSummary}</span>
        </div>
      ) : null}

      {/* Per-Model Fallback Matrix */}
      <div className="border-b border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-3 text-xs">
          <span className="font-semibold text-slate-200">
            Live Model Fallback Chain &amp; Cooldown Timers
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            Auto-rotates on 429 limit · Free tier daily cap resets at 00:00 Pacific Time
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-y border-slate-800/70 bg-[#060C18]/50 text-[11px] font-medium text-slate-400">
                <th className="px-6 py-2.5">Model &amp; Role</th>
                <th className="px-4 py-2.5">Live State</th>
                <th className="px-4 py-2.5 text-right">Requests (Today / Total)</th>
                <th className="px-4 py-2.5 text-right">429 Hits</th>
                <th className="px-4 py-2.5 text-right">Tokens</th>
                <th className="px-4 py-2.5 text-right">Latency</th>
                <th className="px-6 py-2.5 text-right">Last Used</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {(telemetry?.models ?? []).map((mod) => (
                <tr key={mod.model} className="transition-colors hover:bg-sky-500/[0.035]">
                  <td className="px-6 py-3">
                    <div className="font-mono text-xs font-semibold text-slate-100">
                      {mod.model}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{mod.roleLabel}</div>
                    {mod.lastError ? (
                      <div className="mt-0.5 max-w-sm truncate font-mono text-[10px] text-amber-300/90">
                        {mod.lastError}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {renderModelState(mod, nowMs, telemetry?.activeModel ?? '')}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-200">
                    {mod.requestsToday} / {mod.totalRequests}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-mono tabular-nums ${
                      mod.rateLimitHitsToday > 0 ? 'text-amber-300 font-semibold' : 'text-slate-400'
                    }`}
                  >
                    {mod.rateLimitHitsToday} ({mod.totalRateLimitHits})
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                    {mod.tokensToday > 0 ? mod.tokensToday.toLocaleString() : '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                    {mod.lastLatencyMs !== null ? `${mod.lastLatencyMs}ms` : '—'}
                  </td>
                  <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-400">
                    {formatShortTime(mod.lastUsedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Real-Time API Request Log */}
      <div>
        <div className="flex items-center justify-between px-6 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Activity className="h-3.5 w-3.5 text-sky-400" />
            <span>
              Real-Time API Call Feed ({telemetry?.recentCalls.length ?? 0} recent calls)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            {showLogs ? 'Hide Feed' : 'Show Feed'}
          </button>
        </div>

        {showLogs ? (
          telemetry && telemetry.recentCalls.length > 0 ? (
            <div className="max-h-56 overflow-y-auto border-t border-slate-800/70">
              <table className="w-full border-collapse text-left text-xs">
                <tbody className="divide-y divide-slate-800/50">
                  {telemetry.recentCalls.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-800/30">
                      <td className="whitespace-nowrap px-6 py-2 font-mono text-[11px] text-slate-500 tabular-nums">
                        {formatShortTime(entry.timestamp)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-200">
                        {TASK_LABELS[entry.task] ?? entry.task}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-sky-300">
                        {entry.model}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {renderCallOutcome(entry)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                        {entry.latencyMs}ms
                      </td>
                      <td className="max-w-xs truncate px-6 py-2 text-[11px] text-slate-400">
                        {entry.detail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="border-t border-slate-800/70 px-6 py-4 text-xs text-slate-400">
              No live Gemini API calls recorded yet in this log. Click <span className="font-medium text-slate-200">Verify Live API &amp; Speak</span> to test your API key right now.
            </div>
          )
        ) : null}
      </div>
    </section>
  );
}
