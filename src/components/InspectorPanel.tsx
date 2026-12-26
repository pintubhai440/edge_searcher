import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { ApiTelemetryPanel } from './ApiTelemetryPanel.tsx';
import type {
  ApiKeyTelemetrySnapshot,
  AuditFinding,
  BridgeStatus,
  EdgeProfileSlot,
  MissionAuditReport,
} from '../types/jarvis.ts';

export interface LiveEyeResult {
  profileName: string;
  pageUrl: string;
  capturedAt: string;
  dataUrl: string;
  pageType: string;
  availablePoints: number | null;
  searchMeter: string;
  blockerReason: string;
  summary: string;
}

interface InspectorPanelProps {
  profiles: EdgeProfileSlot[];
  bridge: BridgeStatus;
  report: MissionAuditReport | null;
  isAuditing: boolean;
  isCapturingEye: boolean;
  liveEyeResult: LiveEyeResult | null;
  apiTelemetry: ApiKeyTelemetrySnapshot | null;
  isVerifyingApi: boolean;
  appliedFixes: Record<string, boolean>;
  applyingFix: AuditFinding['fixAction'] | 'all' | null;
  onRunAudit: () => void;
  onCaptureLiveEye: () => void;
  onApplyFix: (action: AuditFinding['fixAction']) => void;
  onApplyAllFixes: () => void;
  onVerifyApi: () => void;
  onRefreshTelemetry: () => void;
}

const FIX_LABELS: Record<AuditFinding['fixAction'], string> = {
  none: '',
  sync_profiles: 'Sync Laptop Profiles',
  refresh_queries: 'Generate Fresh Queries',
  fix_pacing: 'Apply Safe Pacing (6–11s)',
  enable_rewards: 'Enable Rewards Check',
  open_setup: 'Open Agent Setup',
};

export function InspectorPanel({
  profiles,
  bridge,
  report,
  isAuditing,
  isCapturingEye,
  liveEyeResult,
  apiTelemetry,
  isVerifyingApi,
  appliedFixes,
  applyingFix,
  onRunAudit,
  onCaptureLiveEye,
  onApplyFix,
  onApplyAllFixes,
  onVerifyApi,
  onRefreshTelemetry,
}: InspectorPanelProps) {
  const enabledProfiles = profiles.filter((p) => p.enabled);
  const evidenceFrames = bridge.evidenceFrames ?? [];

  const pendingAutoFixCount = report
    ? new Set(
        report.findings
          .filter((f) => f.fixAction !== 'none' && f.fixAction !== 'open_setup' && !appliedFixes[f.fixAction])
          .map((f) => f.fixAction)
      ).size
    : 0;

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Live Gemini API Authenticity & Real-Time Quota Monitor */}
      <ApiTelemetryPanel
        telemetry={apiTelemetry}
        isVerifying={isVerifyingApi}
        onVerifyApi={onVerifyApi}
        onRefreshTelemetry={onRefreshTelemetry}
      />

      {/* Vision Inspector & Diagnostics Control Surface */}
      <section className="hud-panel animate-stagger-1 overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/80 px-6 py-5">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">
                J.A.R.V.I.S. Vision Inspector &amp; Diagnostics
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Looks directly at live Edge screenshots with Gemini Vision Eyes, verifies Rewards points &amp; Search meter per ID, catches AI Mode or URL misses, and applies automatic fixes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onCaptureLiveEye}
              disabled={!bridge.connected || isCapturingEye}
              title={
                bridge.connected
                  ? 'Snap the open Edge window on Windows and analyze it visually'
                  : 'Connect your Windows Bridge first to snap live Edge'
              }
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 transition-all hover:bg-sky-500/25 active:scale-[0.98] disabled:opacity-45"
            >
              <Eye className={`h-3.5 w-3.5 ${isCapturingEye ? 'animate-pulse' : ''}`} />
              <span>{isCapturingEye ? 'Reading Screen...' : 'Live Eye Check'}</span>
            </button>

            <button
              type="button"
              onClick={onRunAudit}
              disabled={isAuditing}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isAuditing ? 'animate-spin' : ''}`} />
              <span>{isAuditing ? 'Inspecting...' : 'Run AI Inspection'}</span>
            </button>
          </div>
        </div>

        {report ? (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 text-xs ${
              report.overallStatus === 'verified_clean'
                ? 'bg-emerald-950/25 text-emerald-200'
                : report.overallStatus === 'needs_attention'
                  ? 'bg-amber-950/25 text-amber-100'
                  : 'bg-rose-950/25 text-rose-100'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {report.overallStatus === 'verified_clean' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              )}
              <span className="font-medium">{report.headline}</span>
            </div>
            <span className="font-mono text-[11px] opacity-75 tabular-nums">
              Checked {report.generatedAt}
            </span>
          </div>
        ) : (
          <div className="bg-[#060C18]/45 px-6 py-3.5 text-xs text-slate-400">
            Click <span className="font-medium text-slate-200">Live Eye Check</span> to read the active Edge window right now, or <span className="font-medium text-slate-200">Run AI Inspection</span> to audit every profile and its captured proof screenshots.
          </div>
        )}
      </section>

      {/* Live AI Check-In & Verification Feed */}
      {(bridge.aiCheckIn || (bridge.aiCheckInHistory && bridge.aiCheckInHistory.length > 0)) ? (
        <section className="hud-panel animate-stagger-2 overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-6 py-4">
            <div className="flex items-center gap-2.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  bridge.aiCheckIn?.status === 'confirmed'
                    ? 'bg-emerald-400'
                    : bridge.aiCheckIn?.status === 'healing'
                      ? 'bg-amber-400 animate-pulse'
                      : bridge.aiCheckIn?.status === 'verifying'
                        ? 'bg-sky-400 animate-pulse'
                        : 'bg-slate-500'
                }`}
              />
              <h3 className="text-sm font-semibold text-slate-100">
                Live AI Check-In &amp; Verification Stream
              </h3>
            </div>
            {bridge.aiCheckIn ? (
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {bridge.aiCheckIn.verifier} · {bridge.aiCheckIn.confidence}% confidence · {bridge.aiCheckIn.updatedAt}
              </span>
            ) : null}
          </div>

          {bridge.aiCheckIn ? (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800/70 px-6 py-3.5">
                <div className="text-sm font-medium text-slate-100">
                  {bridge.aiCheckIn.profileName || 'Active Edge Profile'} —{' '}
                  <span className="text-sky-300">{bridge.aiCheckIn.lastInsight}</span>
                </div>
                <span className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                  {bridge.aiCheckIn.stage.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="grid grid-cols-2 divide-y divide-slate-800/70 border-b border-slate-800/75 sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
                <div className="px-6 py-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Live Coins</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-sky-300 tabular-nums">
                    {bridge.aiCheckIn.coins !== null && bridge.aiCheckIn.coins !== undefined
                      ? `${bridge.aiCheckIn.coins.toLocaleString()} pts`
                      : '—'}
                  </div>
                </div>
                <div className="px-6 py-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Search Meter</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                    {bridge.aiCheckIn.searchProgress || '—'}
                  </div>
                </div>
                <div className="px-6 py-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Keep Earning</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-amber-300 tabular-nums">
                    {bridge.aiCheckIn.keepEarningProgress || '—'}
                  </div>
                </div>
                <div className="px-6 py-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Active Flashcard</div>
                  <div className="mt-0.5 truncate text-xs font-semibold text-slate-200">
                    {bridge.aiCheckIn.activeCard || 'None active'}
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {bridge.aiCheckInHistory && bridge.aiCheckInHistory.length > 0 ? (
            <div className="px-6 py-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Recent Check-In Events
              </div>
              <div className="max-h-44 divide-y divide-slate-800/50 overflow-y-auto text-xs">
                {[...bridge.aiCheckInHistory].reverse().map((ev, i) => (
                  <div
                    key={`${ev.time}-${ev.stage}-${i}`}
                    className="flex items-start justify-between gap-3 py-2"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                          ev.status === 'confirmed'
                            ? 'bg-emerald-400'
                            : ev.status === 'healing'
                              ? 'bg-amber-400'
                              : 'bg-sky-400'
                        }`}
                      />
                      <div className="min-w-0">
                        <span className="font-medium text-slate-200">{ev.profileName}</span>
                        <span className="text-slate-500"> · {ev.stage.replace(/_/g, ' ')} · </span>
                        <span className="text-slate-300">{ev.insight}</span>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500 tabular-nums">
                      {ev.time} · {ev.confidence}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Live Edge Eye Snapshot Card */}
      {liveEyeResult ? (
        <section className="hud-panel overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-6 py-4">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Live Edge Eye Reading — {liveEyeResult.profileName}
              </h3>
            </div>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {liveEyeResult.pageType} · {liveEyeResult.capturedAt}
            </span>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-800/75 md:grid-cols-12 md:divide-y-0 md:divide-x">
            <div className="bg-[#050A14] p-4 md:col-span-5">
              <img
                src={liveEyeResult.dataUrl}
                alt={`Live Edge capture for ${liveEyeResult.profileName}`}
                className="h-auto w-full rounded-lg border border-slate-800/70 object-contain"
              />
            </div>
            <div className="flex flex-col justify-between gap-4 p-6 text-xs md:col-span-7">
              <div className="space-y-4">
                <p className="text-sm font-medium leading-relaxed text-slate-100">
                  {liveEyeResult.summary}
                </p>
                <div className="grid grid-cols-2 divide-x divide-slate-800/75 border-y border-slate-800/75 py-3">
                  <div className="pr-4">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Visible Coins
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-sky-300 tabular-nums">
                      {liveEyeResult.availablePoints !== null
                        ? `${liveEyeResult.availablePoints.toLocaleString()} pts`
                        : 'Not shown on screen'}
                    </div>
                  </div>
                  <div className="pl-4">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Search Meter
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                      {liveEyeResult.searchMeter || 'Not shown on screen'}
                    </div>
                  </div>
                </div>
                {liveEyeResult.blockerReason ? (
                  <div className="text-xs font-medium text-amber-200">
                    Blocker seen: {liveEyeResult.blockerReason}
                  </div>
                ) : null}
              </div>
              {liveEyeResult.pageUrl ? (
                <div className="truncate font-mono text-[11px] text-slate-500">
                  URL: {liveEyeResult.pageUrl}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {/* Captured Profile Proof Screenshots */}
      {evidenceFrames.length > 0 ? (
        <section className="hud-panel overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between border-b border-slate-800/80 px-6 py-4">
            <div className="flex items-center gap-2">
              <Camera className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Inspector Eyes — Captured Profile Proof ({evidenceFrames.length})
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">
              Automatically analyzed during AI Inspection
            </span>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-800/75 sm:grid-cols-2 sm:divide-x lg:grid-cols-3">
            {evidenceFrames.map((frame) => (
              <div
                key={`${frame.profileId}-${frame.capturedAt}`}
                className="p-4"
              >
                <div className="aspect-video w-full overflow-hidden rounded-lg border border-slate-800/70 bg-slate-950">
                  <img
                    src={frame.dataUrl}
                    alt={`${frame.profileName} — ${frame.label}`}
                    className="h-full w-full object-cover object-top"
                  />
                </div>
                <div className="pt-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-slate-100">
                      {frame.profileName}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-sky-400 tabular-nums">
                      ID {frame.profileId}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-300">
                    {frame.label}
                  </div>
                  {frame.pageUrl ? (
                    <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
                      {frame.pageUrl}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Live Per-ID Completion & Search Box Integrity Table */}
      <section className="hud-panel animate-stagger-2 overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-100">
            Per-ID Search Verification ({enabledProfiles.length} Active IDs)
          </h3>
          <span className="font-mono text-[11px] text-slate-400">
            Bridge: {bridge.connected ? 'LIVE' : 'OFFLINE'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800/70 text-slate-400">
                <th className="px-6 py-3">Edge ID</th>
                <th className="px-4 py-3 text-right">Completed</th>
                <th className="px-4 py-3 text-right">Search Box</th>
                <th className="px-4 py-3 text-right">Coins &amp; Meter</th>
                <th className="px-4 py-3 text-right">URL / AI Miss</th>
                <th className="px-6 py-3">Inspector Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {enabledProfiles.map((prof) => {
                const verdict = report?.profileVerdicts.find(
                  (v) => v.profileId === prof.id
                );
                const fullDone =
                  prof.status === 'completed' &&
                  prof.completedSearches >= prof.targetSearches;
                const cleanMethod =
                  (prof.urlFallbackCount ?? 0) === 0 && (prof.aiModeCount ?? 0) === 0;
                const coinsOk = prof.coinsVerified !== false;
                const ok = verdict ? verdict.verifiedOk : fullDone && cleanMethod && coinsOk;

                const coinDeltaText =
                  prof.coinsBefore !== null &&
                  prof.coinsBefore !== undefined &&
                  prof.coinsAfter !== null &&
                  prof.coinsAfter !== undefined
                    ? `${prof.coinsBefore} → ${prof.coinsAfter}`
                    : prof.coinsAfter !== null && prof.coinsAfter !== undefined
                      ? `${prof.coinsAfter} pts`
                      : null;
                const missCount = (prof.urlFallbackCount ?? 0) + (prof.aiModeCount ?? 0);

                return (
                  <tr key={prof.id} className="transition-colors hover:bg-sky-500/[0.04]">
                    <td className="px-6 py-3">
                      <div className="font-medium text-slate-100">{prof.displayName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {prof.profileDir}
                        {prof.emailHint ? ` · ${prof.emailHint}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-200">
                      {verdict?.completionText ?? `${prof.completedSearches}/${prof.targetSearches}`}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-300">
                      {prof.searchBoxCount ?? 0}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <div
                        className={
                          prof.coinsVerified === true
                            ? 'text-emerald-300'
                            : prof.coinsVerified === false
                              ? 'text-amber-300'
                              : 'text-slate-300'
                        }
                      >
                        {prof.searchMeter || '—'}
                      </div>
                      {coinDeltaText ? (
                        <div className="text-[10px] text-slate-400">{coinDeltaText}</div>
                      ) : null}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums ${
                        missCount > 0 ? 'text-amber-300' : 'text-slate-400'
                      }`}
                    >
                      {missCount}
                    </td>
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-2">
                        {ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        )}
                        <span className="text-slate-300">
                          {verdict?.issueSummary ??
                            prof.lastNote ??
                            (prof.status === 'idle'
                              ? 'Not started yet'
                              : `Status: ${prof.status}`)}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Mistakes Found & Automatic 1-Click Fixes */}
      {report && report.findings.length > 0 ? (
        <section className="hud-panel animate-stagger-3 overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-6 py-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Diagnostics &amp; Exact Auto-Fixes ({report.findings.length})
              </h3>
            </div>

            {pendingAutoFixCount > 1 ? (
              <button
                type="button"
                onClick={onApplyAllFixes}
                disabled={applyingFix !== null}
                className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-all hover:bg-emerald-300 active:scale-[0.98] disabled:opacity-50"
              >
                <Wrench className={`h-3.5 w-3.5 ${applyingFix === 'all' ? 'animate-spin' : ''}`} />
                <span>
                  {applyingFix === 'all'
                    ? 'Applying Fixes...'
                    : `Apply All ${pendingAutoFixCount} Fixes Automatically`}
                </span>
              </button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-800/75 md:grid-cols-2 md:divide-x">
            {report.findings.map((item, idx) => {
              const fixLabel = FIX_LABELS[item.fixAction];
              const isApplied = Boolean(appliedFixes[item.fixAction]);
              const isCurrentlyApplying =
                applyingFix === item.fixAction || applyingFix === 'all';

              return (
                <div key={`${item.title}-${idx}`} className="flex flex-col justify-between p-6">
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-semibold text-slate-100">
                        {item.title}
                      </span>
                      <span
                        className={`font-mono text-[10px] font-semibold uppercase tracking-wider ${
                          item.severity === 'critical'
                            ? 'text-rose-400'
                            : item.severity === 'warning'
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {item.severity}
                      </span>
                    </div>

                    <p className="mt-2.5 text-xs leading-relaxed text-slate-300">
                      <span className="font-semibold text-slate-200">What happened: </span>
                      {item.mistake}
                    </p>

                    <p className="mt-2 text-xs leading-relaxed text-sky-200/90">
                      <span className="font-semibold text-sky-300">How to fix: </span>
                      {item.howToFix}
                    </p>
                  </div>

                  {fixLabel ? (
                    <div className="mt-4 pt-1">
                      <button
                        type="button"
                        onClick={() => onApplyFix(item.fixAction)}
                        disabled={isCurrentlyApplying || isApplied}
                        className={`inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                          isApplied
                            ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-300'
                            : 'border-sky-400/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 active:scale-[0.98]'
                        } disabled:opacity-80`}
                      >
                        {isApplied ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Applied Automatically</span>
                          </>
                        ) : (
                          <>
                            <Wrench className={`h-3.5 w-3.5 ${isCurrentlyApplying ? 'animate-spin' : ''}`} />
                            <span>{isCurrentlyApplying ? 'Applying...' : fixLabel}</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
