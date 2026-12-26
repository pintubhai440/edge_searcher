import { AlertTriangle, CheckCircle2, HelpCircle, MinusCircle, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { BridgeStatus, EdgeProfileSlot, ProfileStatus } from '../types/jarvis.ts';

interface ProfileMatrixProps {
  profiles: EdgeProfileSlot[];
  discoveredProfiles: BridgeStatus['discoveredProfiles'];
  bridgeConnected: boolean;
  isMissionRunning: boolean;
  onUpdateProfile: (id: number, patch: Partial<EdgeProfileSlot>) => void;
  onAddProfile: () => void;
  onRemoveProfile: (id: number) => void;
  onSyncFromLaptop: () => void;
}

function StatusLabel({ status }: { status: ProfileStatus }) {
  switch (status) {
    case 'running':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300">
          <Play className="h-3.5 w-3.5" />
          Running
        </span>
      );
    case 'waiting_doubt':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
          <HelpCircle className="h-3.5 w-3.5" />
          Waiting Answer
        </span>
      );
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Completed
        </span>
      );
    case 'skipped':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
          <MinusCircle className="h-3.5 w-3.5" />
          Skipped
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400">
          <AlertTriangle className="h-3.5 w-3.5" />
          Attention
        </span>
      );
    default:
      return <span className="text-xs text-slate-400">Ready</span>;
  }
}

export function ProfileMatrix({
  profiles,
  discoveredProfiles,
  bridgeConnected,
  isMissionRunning,
  onUpdateProfile,
  onAddProfile,
  onRemoveProfile,
  onSyncFromLaptop,
}: ProfileMatrixProps) {
  const handleSelectDiscovered = (slotId: number, selectedDir: string) => {
    const match = discoveredProfiles.find((d) => d.profileDir === selectedDir);
    if (!match) return;
    onUpdateProfile(slotId, {
      profileDir: match.profileDir,
      displayName: match.displayName,
      emailHint: match.emailHint,
      enabled: true,
    });
  };

  const activeCount = profiles.filter((p) => p.enabled).length;

  return (
    <div className="hud-panel animate-panel-enter overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Edge Profile Slots ({activeCount} active / {profiles.length} total)
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {discoveredProfiles.length > 0
              ? `${discoveredProfiles.length} Edge profiles detected on your laptop · Add, remove, or toggle however many you want.`
              : 'Add, remove, or toggle as many Microsoft Edge profile slots as you want.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddProfile}
            disabled={isMissionRunning || profiles.length >= 20}
            className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg bg-sky-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Profile Slot</span>
          </button>

          <button
            type="button"
            onClick={onSyncFromLaptop}
            disabled={!bridgeConnected || isMissionRunning}
            className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg border border-slate-700/80 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition-all hover:bg-slate-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Sync Laptop IDs</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-800/70 text-xs font-medium text-slate-400">
              <th className="px-6 py-3">Slot</th>
              <th className="px-4 py-3">Switch Laptop Edge ID</th>
              <th className="px-4 py-3">Display Name</th>
              <th className="px-4 py-3">Edge Folder</th>
              <th className="px-4 py-3 text-right">Searches</th>
              <th className="px-4 py-3">State</th>
              <th className="px-6 py-3 text-right">Active</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {profiles.map((prof) => {
              const progressText = `${prof.completedSearches}/${prof.targetSearches}`;
              const hasDiscoveredMatch = discoveredProfiles.some(
                (d) => d.profileDir === prof.profileDir
              );
              return (
                <tr
                  key={prof.id}
                  className="transition-colors hover:bg-sky-500/[0.04]"
                >
                  <td className="px-6 py-3.5 font-mono text-xs text-slate-400 tabular-nums">
                    {String(prof.id).padStart(2, '0')}
                  </td>
                  <td className="px-4 py-2.5">
                    {discoveredProfiles.length > 0 ? (
                      <select
                        value={hasDiscoveredMatch ? prof.profileDir : ''}
                        disabled={isMissionRunning}
                        onChange={(e) => handleSelectDiscovered(prof.id, e.target.value)}
                        aria-label={`Select Edge profile for slot ${prof.id}`}
                        className="w-48 rounded-lg border border-slate-800 bg-[#060C18]/90 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-400 focus:outline-none disabled:opacity-60"
                      >
                        <option value="" disabled>
                          Choose Edge ID...
                        </option>
                        {discoveredProfiles.map((d) => (
                          <option key={d.profileDir} value={d.profileDir}>
                            {d.displayName} ({d.profileDir}){d.emailHint ? ` · ${d.emailHint}` : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-xs text-slate-500">
                        Connect bridge to pick
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="text"
                      value={prof.displayName}
                      disabled={isMissionRunning}
                      onChange={(e) =>
                        onUpdateProfile(prof.id, { displayName: e.target.value })
                      }
                      aria-label={`Profile ${prof.id} display name`}
                      className="w-36 rounded-lg border border-transparent bg-transparent px-2.5 py-1 text-sm font-medium text-slate-100 transition-colors hover:border-slate-700 focus:border-sky-400 focus:bg-[#060C18] focus:outline-none disabled:opacity-60"
                    />
                    {prof.emailHint ? (
                      <div className="px-2.5 text-[11px] text-slate-500 truncate max-w-[160px]">
                        {prof.emailHint}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="text"
                      value={prof.profileDir}
                      disabled={isMissionRunning}
                      onChange={(e) =>
                        onUpdateProfile(prof.id, { profileDir: e.target.value })
                      }
                      aria-label={`Profile ${prof.id} Edge directory`}
                      className="w-28 rounded-lg border border-slate-800 bg-[#060C18]/90 px-2.5 py-1 font-mono text-xs text-slate-300 transition-colors focus:border-sky-400 focus:outline-none disabled:opacity-60"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-400 tabular-nums">
                        {progressText}
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={prof.targetSearches}
                        disabled={isMissionRunning}
                        onChange={(e) =>
                          onUpdateProfile(prof.id, {
                            targetSearches: Math.max(
                              1,
                              Math.min(30, Number(e.target.value) || 1)
                            ),
                          })
                        }
                        aria-label={`Profile ${prof.id} search count`}
                        className="w-14 rounded-lg border border-slate-800 bg-[#060C18]/90 px-2 py-1 text-right font-mono text-xs text-slate-200 tabular-nums focus:border-sky-400 focus:outline-none disabled:opacity-60"
                      />
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <StatusLabel status={prof.status} />
                  </td>
                  <td className="px-6 py-3 text-right">
                    <div className="inline-flex items-center gap-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={prof.enabled}
                        disabled={isMissionRunning}
                        onClick={() =>
                          onUpdateProfile(prof.id, { enabled: !prof.enabled })
                        }
                        className={`inline-flex h-6 w-11 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-45 ${
                          prof.enabled
                            ? 'border-sky-400/50 bg-sky-500/30 justify-end'
                            : 'border-slate-700 bg-slate-800 justify-start'
                        } p-0.5`}
                      >
                        <span
                          className={`h-4 w-4 rounded-full transition-transform ${
                            prof.enabled ? 'bg-sky-400' : 'bg-slate-400'
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        disabled={isMissionRunning || profiles.length <= 1}
                        onClick={() => onRemoveProfile(prof.id)}
                        aria-label={`Remove slot ${prof.id}`}
                        className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-800 hover:text-rose-400 disabled:opacity-30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
