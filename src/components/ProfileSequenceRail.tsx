import { CheckCircle2, HelpCircle, MinusCircle, Play } from 'lucide-react';
import type { EdgeProfileSlot } from '../types/jarvis.ts';

interface ProfileSequenceRailProps {
  profiles: EdgeProfileSlot[];
  activeProfileIndex: number | null;
  onSelectProfileTab: () => void;
}

export function ProfileSequenceRail({
  profiles,
  activeProfileIndex,
  onSelectProfileTab,
}: ProfileSequenceRailProps) {
  const enabledCount = profiles.filter((p) => p.enabled).length;
  const gridColsClass =
    profiles.length <= 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : profiles.length <= 4
        ? 'grid-cols-2 lg:grid-cols-4'
        : profiles.length <= 6
          ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
          : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5';

  return (
    <div className="hud-panel rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between gap-4 px-1">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
          <span>
            {enabledCount} Active Profile{enabledCount === 1 ? '' : 's'} ({profiles.length} Slots)
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-slate-400">Click any slot to customize count or IDs</span>
        </div>
        <button
          type="button"
          onClick={onSelectProfileTab}
          className="text-xs font-medium text-sky-400 transition-colors hover:text-sky-300"
        >
          Manage Slots
        </button>
      </div>

      <div className={`grid gap-2.5 ${gridColsClass}`}>
        {profiles.map((prof, idx) => {
          const isActive = activeProfileIndex === idx || prof.status === 'running';
          const isDone = prof.status === 'completed';
          const isDoubt = prof.status === 'waiting_doubt';
          const isSkipped = !prof.enabled || prof.status === 'skipped';
          const ratio =
            prof.targetSearches > 0
              ? Math.min(1, prof.completedSearches / prof.targetSearches)
              : 0;

          return (
            <button
              key={prof.id}
              type="button"
              onClick={onSelectProfileTab}
              className={`group relative overflow-hidden rounded-xl border p-3 text-left transition-all duration-200 ${
                isActive
                  ? 'border-sky-400/60 bg-sky-500/12 shadow-[0_0_24px_-12px_rgba(56,189,248,0.65)]'
                  : isDoubt
                    ? 'border-amber-400/60 bg-amber-500/12'
                    : isDone
                      ? 'border-emerald-500/40 bg-emerald-500/8'
                      : 'border-slate-800/80 bg-[#070D19]/80 hover:border-slate-700 hover:bg-slate-800/40'
              } ${isSkipped ? 'opacity-55' : ''}`}
            >
              {isActive ? (
                <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-sky-950">
                  <div className="h-full w-1/2 bg-sky-400 animate-sweep-x" />
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {String(prof.id).padStart(2, '0')}
                </span>
                {isDone ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : isDoubt ? (
                  <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
                ) : isActive ? (
                  <Play className="h-3.5 w-3.5 text-sky-400" />
                ) : isSkipped ? (
                  <MinusCircle className="h-3.5 w-3.5 text-slate-500" />
                ) : null}
              </div>

              <div className="mt-1.5 truncate text-xs font-semibold text-slate-100">
                {prof.displayName}
              </div>

              <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-400">
                <span className="truncate font-mono">{prof.profileDir}</span>
                <span className="ml-1 shrink-0 font-mono tabular-nums text-slate-300">
                  {prof.completedSearches}/{prof.targetSearches}
                  {prof.searchMeter ? ` · ${prof.searchMeter}` : ''}
                </span>
              </div>

              <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-slate-800/90">
                <div
                  className={`h-full w-full origin-left transition-transform duration-300 ${
                    isDone
                      ? 'bg-emerald-400'
                      : isDoubt
                        ? 'bg-amber-400'
                        : 'bg-sky-400'
                  }`}
                  style={{ transform: `scaleX(${isDone ? 1 : ratio})` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
