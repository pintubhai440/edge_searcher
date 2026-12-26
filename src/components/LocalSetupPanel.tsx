import { useEffect, useState } from 'react';
import { Check, Copy, Download, Link2, RefreshCw, Terminal } from 'lucide-react';
import type { BridgeStatus, MissionSettings } from '../types/jarvis.ts';

interface LocalSetupPanelProps {
  bridge: BridgeStatus;
  settings: MissionSettings;
  onUpdateSettings: (patch: Partial<MissionSettings>) => void;
  onProbeBridge: () => void;
  onDownloadZip: () => void;
}

export function LocalSetupPanel({
  bridge,
  settings,
  onUpdateSettings,
  onProbeBridge,
  onDownloadZip,
}: LocalSetupPanelProps) {
  const [sourcePreview, setSourcePreview] = useState<{
    pythonScript: string;
    startBat: string;
  } | null>(null);
  const [activeFile, setActiveFile] = useState<'python' | 'bat'>('python');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/agent/preview')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) {
          setSourcePreview({
            pythonScript: data.pythonScript,
            startBat: data.startBat,
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const codeToShow =
    activeFile === 'python'
      ? sourcePreview?.pythonScript ?? 'Loading script...'
      : sourcePreview?.startBat ?? 'Loading batch launcher...';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeToShow);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  return (
    <div className="animate-panel-enter space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="hud-panel relative overflow-hidden rounded-2xl p-6 lg:col-span-7">
          {bridge.checking ? (
            <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-sky-950">
              <div className="h-full w-1/2 bg-sky-400 animate-sweep-x" />
            </div>
          ) : null}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Windows Laptop Edge Bridge Setup
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                Run the local J.A.R.V.I.S. worker on your Windows laptop so it can switch directly between your real Microsoft Edge profiles, run non-repeating Bing searches, and pause for your answers.
              </p>
            </div>
            <button
              type="button"
              onClick={onDownloadZip}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Windows Agent (.zip)</span>
            </button>
          </div>

          <ol className="mt-5 space-y-3 text-sm text-slate-300">
            <li className="flex items-start gap-3">
              <span className="mt-0.5 font-mono text-xs font-semibold text-sky-400">01.</span>
              <span>
                Extract <span className="font-mono text-xs text-slate-200">jarvis-windows-edge-agent.zip</span> to a folder on your Windows laptop.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="mt-0.5 font-mono text-xs font-semibold text-sky-400">02.</span>
              <span>
                Double-click <span className="font-mono text-xs text-slate-200">start_jarvis.bat</span> (requires Python 3.10+ installed on Windows). It installs lightweight Windows automation &amp; speech helpers automatically and discovers all your Edge profiles.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="mt-0.5 font-mono text-xs font-semibold text-sky-400">03.</span>
              <span>
                Click <span className="font-medium text-slate-100">Connect Bridge</span> below to link this J.A.R.V.I.S. HUD to <span className="font-mono text-xs text-slate-200">http://127.0.0.1:8765</span>.
              </span>
            </li>
          </ol>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/80 pt-4">
            <div className="flex items-center gap-2 text-xs">
              <Link2 className={`h-4 w-4 ${bridge.connected ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className={bridge.connected ? 'font-medium text-emerald-300' : 'text-slate-400'}>
                {bridge.connected
                  ? `Connected to Laptop Bridge (${bridge.discoveredProfiles.length} Edge profiles detected)`
                  : 'Laptop Bridge Disconnected (Local script not detected on 127.0.0.1:8765)'}
              </span>
            </div>

            <button
              type="button"
              onClick={onProbeBridge}
              disabled={bridge.checking}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${bridge.checking ? 'animate-spin' : ''}`} />
              <span>{bridge.checking ? 'Checking...' : 'Connect Bridge'}</span>
            </button>
          </div>
        </div>

        <div className="hud-panel rounded-2xl p-6 lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-100">
            Behavior &amp; Rewards-Safe Pacing
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Uses 6–11s irregular human timing so every search clears Bing Rewards&apos; 5s cooldown without wasting time opening random websites.
          </p>

          <div className="mt-5 space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-slate-400">Min delay (sec)</span>
                <input
                  type="number"
                  min={4}
                  max={20}
                  value={settings.minDelaySec}
                  onChange={(e) =>
                    onUpdateSettings({ minDelaySec: Math.max(4, Number(e.target.value) || 6) })
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-800 bg-[#060C18]/90 px-3 py-2 font-mono text-slate-100 tabular-nums focus:border-sky-400 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Max delay (sec)</span>
                <input
                  type="number"
                  min={5}
                  max={45}
                  value={settings.maxDelaySec}
                  onChange={(e) =>
                    onUpdateSettings({ maxDelaySec: Math.max(settings.minDelaySec + 1, Number(e.target.value) || 11) })
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-800 bg-[#060C18]/90 px-3 py-2 font-mono text-slate-100 tabular-nums focus:border-sky-400 focus:outline-none"
                />
              </label>
            </div>

            <label className="flex items-center justify-between gap-3 py-1">
              <span className="text-slate-300">Verify Rewards coins &amp; search meter per profile</span>
              <input
                type="checkbox"
                checked={settings.checkRewardsDashboard}
                onChange={(e) => onUpdateSettings({ checkRewardsDashboard: e.target.checked })}
                className="h-4 w-4 accent-sky-400"
              />
            </label>

            <label className="flex items-center justify-between gap-3 py-1">
              <span className="text-slate-300">Claim pending points button if visible</span>
              <input
                type="checkbox"
                checked={settings.autoClaimPoints}
                onChange={(e) => onUpdateSettings({ autoClaimPoints: e.target.checked })}
                className="h-4 w-4 accent-sky-400"
              />
            </label>

            <label className="flex items-center justify-between gap-3 py-1">
              <span className="text-slate-300">Open external search links occasionally (slower)</span>
              <input
                type="checkbox"
                checked={settings.clickFirstResult}
                onChange={(e) => onUpdateSettings({ clickFirstResult: e.target.checked })}
                className="h-4 w-4 accent-sky-400"
              />
            </label>

            <div className="flex items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
              <span className="text-slate-300">J.A.R.V.I.S. Language</span>
              <div className="flex gap-1 rounded-lg border border-slate-800 bg-[#060C18] p-1">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ voiceLanguage: 'hi-IN' })}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    settings.voiceLanguage === 'hi-IN'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Hindi Voice
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ voiceLanguage: 'en-IN' })}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    settings.voiceLanguage === 'en-IN'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Hinglish
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ voiceLanguage: 'en-GB' })}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    settings.voiceLanguage === 'en-GB'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  English
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
              <div>
                <div className="text-slate-300">Voice Speaker (Single Active)</div>
                <div className="text-[11px] text-slate-500">
                  Prevents Terminal and HUD from speaking together
                </div>
              </div>
              <div className="flex gap-1 rounded-lg border border-slate-800 bg-[#060C18] p-1">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ voiceSource: 'hud' })}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    settings.voiceSource === 'hud'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Web HUD
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ voiceSource: 'terminal' })}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    settings.voiceSource === 'terminal'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Terminal
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="hud-panel overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 px-6 py-3.5">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
            <Terminal className="h-4 w-4 text-sky-400" />
            <span>Inspect Local Agent Source Code</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex gap-1 rounded-lg border border-slate-800 bg-[#060C18] p-1">
              <button
                type="button"
                onClick={() => setActiveFile('python')}
                className={`rounded-md px-3 py-1 font-mono text-xs transition-colors ${
                  activeFile === 'python'
                    ? 'bg-slate-800 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                jarvis_edge_agent.py
              </button>
              <button
                type="button"
                onClick={() => setActiveFile('bat')}
                className={`rounded-md px-3 py-1 font-mono text-xs transition-colors ${
                  activeFile === 'bat'
                    ? 'bg-slate-800 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                start_jarvis.bat
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <pre className="max-h-80 overflow-auto bg-[#050A14]/70 p-5 font-mono text-xs leading-relaxed text-slate-300">
          <code>{codeToShow}</code>
        </pre>
      </div>

      {bridge.logs && bridge.logs.length > 0 ? (
        <div className="hud-panel overflow-hidden rounded-2xl">
          <div className="border-b border-slate-800/80 px-6 py-3.5">
            <h3 className="text-sm font-medium text-slate-200">
              Live Windows Agent Activity Log
            </h3>
          </div>
          <div className="max-h-56 overflow-y-auto bg-[#050A14]/70 px-6 py-4 font-mono text-xs leading-relaxed text-slate-300 space-y-1">
            {bridge.logs.slice(-20).map((entry, idx) => (
              <div key={`${entry.time}-${idx}`} className="truncate">
                <span className="text-slate-500">
                  [{new Date(entry.time).toLocaleTimeString([], { hour12: false })}]
                </span>{' '}
                <span>{entry.text}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
