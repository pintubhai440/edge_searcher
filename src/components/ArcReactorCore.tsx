import { CheckCircle2, HelpCircle, Loader2, Mic, Play, Radio, Volume2 } from 'lucide-react';
import type { ReactorState } from '../types/jarvis.ts';

interface ArcReactorCoreProps {
  state: ReactorState;
  isListening?: boolean;
  activeProfileName?: string | null;
  activeQuery?: string | null;
  completedCount: number;
  totalCount: number;
}

const STATE_META: Record<
  ReactorState,
  {
    label: string;
    ringStroke: string;
    secondaryStroke: string;
    coreFill: string;
    textColor: string;
    glowRgba: string;
  }
> = {
  standby: {
    label: 'Standby · Awaiting Command',
    ringStroke: '#38BDF8',
    secondaryStroke: '#0284C7',
    coreFill: '#0EA5E9',
    textColor: 'text-sky-300',
    glowRgba: 'rgba(56, 189, 248, 0.2)',
  },
  thinking: {
    label: 'Reasoning · Synthesizing Response',
    ringStroke: '#60A5FA',
    secondaryStroke: '#2563EB',
    coreFill: '#3B82F6',
    textColor: 'text-blue-300',
    glowRgba: 'rgba(96, 165, 250, 0.28)',
  },
  speaking: {
    label: 'Voice Link Active',
    ringStroke: '#7DD3FC',
    secondaryStroke: '#38BDF8',
    coreFill: '#38BDF8',
    textColor: 'text-sky-200',
    glowRgba: 'rgba(125, 211, 252, 0.34)',
  },
  running: {
    label: 'Executing Edge Profile Sequence',
    ringStroke: '#38BDF8',
    secondaryStroke: '#F59E0B',
    coreFill: '#0284C7',
    textColor: 'text-sky-300',
    glowRgba: 'rgba(56, 189, 248, 0.3)',
  },
  doubt: {
    label: 'Paused · Clarification Needed',
    ringStroke: '#F59E0B',
    secondaryStroke: '#D97706',
    coreFill: '#F59E0B',
    textColor: 'text-amber-300',
    glowRgba: 'rgba(245, 158, 11, 0.26)',
  },
  completed: {
    label: 'All Profiles Completed',
    ringStroke: '#34D399',
    secondaryStroke: '#10B981',
    coreFill: '#10B981',
    textColor: 'text-emerald-300',
    glowRgba: 'rgba(52, 211, 153, 0.25)',
  },
};

const WAVE_BARS = [0.42, 0.68, 1.0, 0.62, 0.92, 0.54, 0.86, 0.98, 0.58, 0.84, 0.48, 0.76, 0.46];

function renderStateIcon(state: ReactorState, isListening?: boolean) {
  if (isListening) return <Mic className="h-4 w-4 text-rose-400" />;
  switch (state) {
    case 'thinking':
      return <Loader2 className="h-4 w-4 animate-spin" />;
    case 'speaking':
      return <Volume2 className="h-4 w-4" />;
    case 'running':
      return <Play className="h-4 w-4" />;
    case 'doubt':
      return <HelpCircle className="h-4 w-4" />;
    case 'completed':
      return <CheckCircle2 className="h-4 w-4" />;
    default:
      return <Radio className="h-4 w-4" />;
  }
}

export function ArcReactorCore({
  state,
  isListening = false,
  activeProfileName,
  activeQuery,
  completedCount,
  totalCount,
}: ArcReactorCoreProps) {
  const meta = STATE_META[state];
  const outerAnim =
    state === 'running' || state === 'thinking' || state === 'speaking'
      ? 'reactor-cw-fast'
      : 'reactor-cw';
  const waveActive = state === 'speaking' || state === 'thinking' || isListening;

  const progressRatio = totalCount > 0 ? Math.min(1, completedCount / totalCount) : 0;
  const progressRadius = 132;
  const progressCircumference = 2 * Math.PI * progressRadius;
  const progressDashOffset = progressCircumference * (1 - progressRatio);

  const labelText =
    state === 'completed'
      ? `All ${totalCount} Profile${totalCount === 1 ? '' : 's'} Completed`
      : meta.label;

  return (
    <div className="hud-panel relative overflow-hidden rounded-2xl px-6 py-7">
      {/* Subtle radial core illumination */}
      <div
        className="pointer-events-none absolute left-1/2 top-36 h-60 w-60 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl transition-colors duration-500"
        style={{ backgroundColor: meta.glowRgba }}
      />

      <div className="relative mx-auto flex h-64 w-64 items-center justify-center">
        <svg viewBox="0 0 280 280" className="h-full w-full" aria-hidden="true">
          <defs>
            <radialGradient id="jarvis-core-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={meta.coreFill} stopOpacity="0.45" />
              <stop offset="60%" stopColor={meta.coreFill} stopOpacity="0.1" />
              <stop offset="100%" stopColor={meta.coreFill} stopOpacity="0" />
            </radialGradient>
            <radialGradient id="jarvis-core-gem" cx="40%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#E0F2FE" stopOpacity="0.95" />
              <stop offset="45%" stopColor={meta.ringStroke} stopOpacity="0.95" />
              <stop offset="100%" stopColor={meta.secondaryStroke} stopOpacity="0.9" />
            </radialGradient>
          </defs>

          {/* Soft volumetric halo inside SVG */}
          <circle cx="140" cy="140" r="108" fill="url(#jarvis-core-halo)" />

          {/* Outer orbital calibration track + live completion arc */}
          <circle
            cx="140"
            cy="140"
            r={progressRadius}
            fill="none"
            stroke="#1E293B"
            strokeOpacity="0.7"
            strokeWidth="2"
          />
          {progressRatio > 0 ? (
            <circle
              cx="140"
              cy="140"
              r={progressRadius}
              fill="none"
              stroke={state === 'completed' ? '#34D399' : meta.ringStroke}
              strokeOpacity="0.9"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={progressCircumference}
              strokeDashoffset={progressDashOffset}
              transform="rotate(-90 140 140)"
              style={{ transition: 'stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)' }}
            />
          ) : null}

          <circle
            cx="140"
            cy="140"
            r="123"
            fill="none"
            stroke={meta.ringStroke}
            strokeOpacity="0.22"
            strokeWidth="1.25"
            strokeDasharray="2 7"
            className="origin-center reactor-ccw-slow"
          />

          {/* Primary segmented kinetic arc */}
          <circle
            cx="140"
            cy="140"
            r="111"
            fill="none"
            stroke={meta.ringStroke}
            strokeOpacity="0.56"
            strokeWidth="4.5"
            strokeDasharray="24 12 8 12"
            strokeLinecap="round"
            className={`origin-center ${outerAnim}`}
          />

          {/* Secondary counter-rotating Stark gold/sky ring */}
          <circle
            cx="140"
            cy="140"
            r="95"
            fill="none"
            stroke={meta.secondaryStroke}
            strokeOpacity="0.65"
            strokeWidth="2.25"
            strokeDasharray="34 16 10 16"
            className="origin-center reactor-ccw"
          />

          {/* Precision inner housing */}
          <circle
            cx="140"
            cy="140"
            r="74"
            fill="#050A14"
            stroke="#334155"
            strokeOpacity="0.8"
            strokeWidth="1.5"
          />

          {/* 36 radial collimator ticks */}
          {Array.from({ length: 36 }).map((_, i) => {
            const angle = (i * 10 * Math.PI) / 180;
            const isMajor = i % 3 === 0;
            const r1 = isMajor ? 77 : 80.5;
            const r2 = isMajor ? 88.5 : 85;
            const x1 = 140 + Math.cos(angle) * r1;
            const y1 = 140 + Math.sin(angle) * r1;
            const x2 = 140 + Math.cos(angle) * r2;
            const y2 = 140 + Math.sin(angle) * r2;
            return (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isMajor ? meta.ringStroke : '#475569'}
                strokeOpacity={isMajor ? 0.85 : 0.45}
                strokeWidth={isMajor ? 1.85 : 1}
                strokeLinecap="round"
              />
            );
          })}

          {/* Inner rotating geometric prism & core chamber */}
          <g className="origin-center reactor-cw">
            <polygon
              points="140,86 186,166 94,166"
              fill="none"
              stroke={meta.ringStroke}
              strokeOpacity="0.48"
              strokeWidth="1.4"
            />
          </g>

          <circle
            cx="140"
            cy="140"
            r="48"
            fill={meta.coreFill}
            fillOpacity="0.14"
            stroke={meta.ringStroke}
            strokeWidth="1.8"
            className="origin-center reactor-breathe"
          />

          <circle
            cx="140"
            cy="140"
            r="27"
            fill="#071122"
            stroke={meta.ringStroke}
            strokeOpacity="0.88"
            strokeWidth="1.5"
          />

          <circle
            cx="140"
            cy="140"
            r="13"
            fill="url(#jarvis-core-gem)"
            className="origin-center reactor-breathe"
          />
        </svg>
      </div>

      {/* Live Acoustic Spectrum Equalizer */}
      <div
        className="mt-2 flex h-7 items-center justify-center gap-1.5"
        aria-hidden="true"
      >
        {WAVE_BARS.map((heightRatio, idx) => (
          <span
            key={idx}
            className={`w-1 rounded-full transition-all duration-300 ${
              waveActive ? 'animate-wave-bar' : 'opacity-35'
            }`}
            style={{
              height: `${Math.round(heightRatio * 22)}px`,
              backgroundColor: isListening ? '#FB7185' : meta.ringStroke,
              animationDelay: `${idx * 60}ms`,
              transform: waveActive ? undefined : 'scaleY(0.3)',
            }}
          />
        ))}
      </div>

      {/* Accessible Core Readout */}
      <div className="mt-3 flex flex-col items-center text-center">
        <div
          className={`flex items-center gap-2 text-sm font-medium ${
            isListening ? 'text-rose-300' : meta.textColor
          }`}
        >
          {renderStateIcon(state, isListening)}
          <span>{isListening ? 'Listening to Your Voice...' : labelText}</span>
        </div>

        <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
          <span className="font-mono tabular-nums text-slate-300">
            {completedCount}/{totalCount} profiles done
          </span>
          {activeProfileName ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-sky-200">{activeProfileName}</span>
            </>
          ) : null}
        </div>

        {activeQuery ? (
          <p className="mt-1.5 max-w-xs truncate text-xs text-slate-300">
            Searching: “{activeQuery}”
          </p>
        ) : (
          <p className="mt-1.5 text-xs text-slate-400">
            Speak or type below to command your {totalCount} Edge profile{totalCount === 1 ? '' : 's'}.
          </p>
        )}
      </div>
    </div>
  );
}
