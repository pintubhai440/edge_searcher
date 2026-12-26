import { useState } from 'react';
import { HelpCircle, Send } from 'lucide-react';
import type { DoubtPrompt } from '../types/jarvis.ts';

interface DoubtPromptCardProps {
  doubt: DoubtPrompt;
  onResolve: (action: DoubtPrompt['options'][number]['action'], customAnswer?: string) => void;
}

export function DoubtPromptCard({ doubt, onResolve }: DoubtPromptCardProps) {
  const [customInput, setCustomInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customInput.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (lower.includes('skip') || lower.includes('chhod')) {
      onResolve('skip_profile', trimmed);
    } else if (lower.includes('abort') || lower.includes('stop') || lower.includes('band')) {
      onResolve('abort', trimmed);
    } else if (lower.includes('close')) {
      onResolve('close_edge_and_continue', trimmed);
    } else {
      onResolve('continue', trimmed);
    }
    setCustomInput('');
  };

  return (
    <div className="animate-panel-enter relative overflow-hidden rounded-2xl border border-amber-400/50 bg-amber-950/30 p-5 backdrop-blur-md">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-amber-950/80">
        <div className="h-full w-1/3 bg-amber-400 animate-sweep-x" />
      </div>

      <div className="flex items-start gap-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-500/15">
          <HelpCircle className="h-5 w-5 text-amber-300" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300">
            <span className="font-semibold">J.A.R.V.I.S. Clarification Required</span>
            <span aria-hidden="true">·</span>
            <span>Profile: {doubt.profileName}</span>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-100">{doubt.question}</p>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {doubt.options.map((opt) => {
              const isAbort = opt.action === 'abort';
              return (
                <button
                  key={opt.action}
                  type="button"
                  onClick={() => onResolve(opt.action)}
                  className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-xs font-semibold transition-all duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                    isAbort
                      ? 'border border-rose-500/40 bg-rose-950/50 text-rose-200 hover:bg-rose-900/60'
                      : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
            <input
              type="text"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="Or type your answer (e.g. 'continue', 'skip profile', 'band karo')..."
              className="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-[#060C18]/90 px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Reply</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
