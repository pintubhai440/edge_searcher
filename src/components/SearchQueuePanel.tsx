import { useState } from 'react';
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { EdgeProfileSlot } from '../types/jarvis.ts';

interface SearchQueuePanelProps {
  profiles: EdgeProfileSlot[];
  topicFocus: string;
  isGenerating: boolean;
  isMissionRunning: boolean;
  onChangeTopicFocus: (topic: string) => void;
  onGenerateQueries: () => void;
  onUpdateProfileQueries: (profileId: number, queries: string[]) => void;
}

const TOPIC_PRESETS = [
  'Mixed Everyday Curiosity',
  'Technology, AI & Gadgets',
  'Cricket, Sports & Fitness',
  'Indian Finance, Tax & Startups',
  'Science, Space & History',
  'Travel, Food & Recipes',
];

export function SearchQueuePanel({
  profiles,
  topicFocus,
  isGenerating,
  isMissionRunning,
  onChangeTopicFocus,
  onGenerateQueries,
  onUpdateProfileQueries,
}: SearchQueuePanelProps) {
  const [selectedProfileId, setSelectedProfileId] = useState<number>(profiles[0]?.id ?? 1);
  const [newQueryText, setNewQueryText] = useState('');

  const activeProfile =
    profiles.find((p) => p.id === selectedProfileId) ?? profiles[0];

  const totalUniqueQueries = new Set(
    profiles.flatMap((p) => p.queries.map((q) => q.trim().toLowerCase())).filter(Boolean)
  ).size;

  const handleAddQuery = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newQueryText.trim();
    if (!cleaned || !activeProfile) return;
    onUpdateProfileQueries(activeProfile.id, [...activeProfile.queries, cleaned]);
    setNewQueryText('');
  };

  const handleRemoveQuery = (index: number) => {
    if (!activeProfile) return;
    const next = activeProfile.queries.filter((_, i) => i !== index);
    onUpdateProfileQueries(activeProfile.id, next);
  };

  return (
    <div className="hud-panel animate-panel-enter relative overflow-hidden rounded-2xl">
      {isGenerating ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-sky-950">
          <div className="h-full w-1/2 bg-sky-400 animate-sweep-x" />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Meaningful Search Queue
          </h2>
          <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
            {totalUniqueQueries} unique human-style searches prepared across {profiles.filter((p) => p.enabled).length} active profile{profiles.filter((p) => p.enabled).length === 1 ? '' : 's'} · Never repeats past queries
          </p>
        </div>

        <button
          type="button"
          onClick={onGenerateQueries}
          disabled={isGenerating || isMissionRunning}
          className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isGenerating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          <span>{isGenerating ? 'Generating Searches...' : 'Generate Meaningful Searches'}</span>
        </button>
      </div>

      <div className="border-b border-slate-800/70 px-6 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-400">Topic focus:</span>
          {TOPIC_PRESETS.map((preset) => {
            const active = topicFocus === preset;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeTopicFocus(preset)}
                className={`whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? 'border border-sky-400/50 bg-sky-500/15 text-sky-200'
                    : 'border border-slate-800 bg-[#060C18]/80 text-slate-300 hover:border-slate-700 hover:bg-slate-800/60'
                }`}
              >
                {preset}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="border-b border-slate-800/70 lg:col-span-4 lg:border-b-0 lg:border-r">
          <div className="divide-y divide-slate-800/60">
            {profiles.map((prof) => {
              const selected = prof.id === activeProfile?.id;
              return (
                <button
                  key={prof.id}
                  type="button"
                  onClick={() => setSelectedProfileId(prof.id)}
                  className={`flex w-full items-center justify-between px-6 py-3.5 text-left transition-colors ${
                    selected
                      ? 'bg-sky-500/12 text-sky-200'
                      : 'text-slate-300 hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {prof.displayName}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-slate-500">
                      {prof.profileDir}
                    </div>
                  </div>
                  <span className="ml-3 shrink-0 font-mono text-xs text-slate-400 tabular-nums">
                    {prof.queries.length}/{prof.targetSearches}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-6 lg:col-span-8">
          {activeProfile ? (
            <>
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-slate-200">
                  {activeProfile.displayName} · Queued Searches
                </h3>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {activeProfile.queries.length} ready
                </span>
              </div>

              <form onSubmit={handleAddQuery} className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={newQueryText}
                  onChange={(e) => setNewQueryText(e.target.value)}
                  disabled={isMissionRunning}
                  placeholder="Add a custom meaningful search query..."
                  className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-[#060C18]/90 px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isMissionRunning || !newQueryText.trim()}
                  className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Query</span>
                </button>
              </form>

              {activeProfile.queries.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center">
                  <p className="text-sm text-slate-400">
                    No queries queued for {activeProfile.displayName} yet.
                  </p>
                  <button
                    type="button"
                    onClick={onGenerateQueries}
                    disabled={isGenerating}
                    className="mt-3 rounded-lg bg-sky-500/15 px-3.5 py-2 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
                  >
                    Generate with J.A.R.V.I.S.
                  </button>
                </div>
              ) : (
                <ul className="mt-4 divide-y divide-slate-800/60 rounded-xl border border-slate-800/80 bg-[#060C18]/85">
                  {activeProfile.queries.map((query, idx) => (
                    <li
                      key={`${activeProfile.id}-${idx}`}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-slate-800/35"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="font-mono text-slate-500 tabular-nums">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="truncate text-slate-200">{query}</span>
                      </div>
                      <button
                        type="button"
                        disabled={isMissionRunning}
                        onClick={() => handleRemoveQuery(idx)}
                        aria-label={`Remove query ${query}`}
                        className="shrink-0 rounded p-1 text-slate-500 transition-colors hover:bg-slate-800 hover:text-rose-400 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
