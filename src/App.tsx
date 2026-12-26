import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  HelpCircle,
  KeyRound,
  Link2,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ArcReactorCore } from './components/ArcReactorCore.tsx';
import { DoubtPromptCard } from './components/DoubtPromptCard.tsx';
import { InspectorPanel, type LiveEyeResult } from './components/InspectorPanel.tsx';
import { LocalSetupPanel } from './components/LocalSetupPanel.tsx';
import { ProfileMatrix } from './components/ProfileMatrix.tsx';
import { ProfileSequenceRail } from './components/ProfileSequenceRail.tsx';
import { SearchQueuePanel } from './components/SearchQueuePanel.tsx';
import type {
  ApiKeyTelemetrySnapshot,
  AuditFinding,
  BridgeStatus,
  DoubtPrompt,
  EdgeProfileSlot,
  EvidenceFrame,
  JarvisMessage,
  MissionAuditReport,
  MissionSettings,
  ReactorState,
} from './types/jarvis.ts';
import {
  createSpeechRecognizer,
  speakJarvis,
  stopJarvisSpeech,
  type SpeechRecognitionLike,
} from './utils/speech.ts';

const BRIDGE_URL = 'http://127.0.0.1:8765';
const STORAGE_PROFILES_KEY = 'jarvis_edge_profiles_v1';
const STORAGE_SETTINGS_KEY = 'jarvis_edge_settings_v4';
const STORAGE_HISTORY_KEY = 'jarvis_search_history_v1';

const DEFAULT_QUERIES_POOL: string[][] = [
  [
    'best mechanical keyboard under 3000 in India',
    'how solar net metering works for homes',
    'top ISRO upcoming space missions 2026',
    'healthy high protein vegetarian breakfast ideas',
    'how to optimize Windows 11 startup speed',
    'difference between SSD NVMe and SATA speed',
    'cricket world test championship schedule',
    'beginner guide to mutual fund SIP investing',
    'best budget noise cancelling headphones review',
    'how electric vehicle regenerative braking works',
  ],
  [
    'python playwright browser automation tutorial',
    'best hill stations to visit in winter India',
    'how Wi-Fi 7 improves home router latency',
    'homemade masala chai spice ratio recipe',
    'explain quantum computing in simple words',
    'top open source code editors for developers',
    'how lithium iron phosphate batteries work',
    'smart home energy saving tips for summer',
    'difference between OLED and mini LED displays',
    'daily stretching routine for desk workers',
  ],
  [
    'best compact mirrorless camera for travel',
    'how UPI international payments work abroad',
    'classic paneer tikka marinade recipe at home',
    'latest AI coding tools for productivity',
    'why airplane cabins maintain lower pressure',
    'best ergonomic office chair posture guide',
    'how desalination plants turn seawater fresh',
    'top sci-fi books worth reading this year',
    'beginner strength training plan without gym',
    'how GPS satellites calculate exact location',
  ],
  [
    'best laptop cooling pad vs stand comparison',
    'how hydroponic indoor herb gardens work',
    'crispy dosa batter fermentation temperature tips',
    'how fiber optic internet transmits data',
    'top documentaries on ocean exploration',
    'benefits of morning sunlight for sleep cycle',
    'difference between HTTP2 and HTTP3 protocol',
    'best budget dashcam features for Indian roads',
    'how wind turbines generate electricity offshore',
    'effective Pomodoro study timer method',
  ],
  [
    'how noise cancellation microphones filter voice',
    'best budget tablet for reading PDFs',
    'authentic Hyderabadi vegetable biryani spices',
    'how lithium battery recycling plants operate',
    'top chess opening principles for beginners',
    'how automated weather stations forecast rain',
    'best ways to clean mechanical keyboard switches',
    'how magnetic levitation trains reduce friction',
    'beginner guide to Docker containers explained',
    'healthy evening snacks with roasted makhana',
  ],
  [
    'how adaptive refresh rate saves phone battery',
    'best budget air purifier HEPA filter guide',
    'quick south indian filter coffee brewing steps',
    'how submarine undersea internet cables work',
    'top free courses for learning TypeScript',
    'how thermal cameras detect heat loss',
    'best productivity keyboard shortcuts for Windows',
    'how geothermal power plants produce clean energy',
    'easy 15 minute paneer stir fry recipe',
    'how dark mode affects OLED power draw',
  ],
];

const INITIAL_PROFILES: EdgeProfileSlot[] = Array.from({ length: 6 }, (_, i) => ({
  id: i + 1,
  profileDir: i === 0 ? 'Default' : `Profile ${i}`,
  displayName: `Profile ${i + 1}`,
  emailHint: '',
  enabled: true,
  targetSearches: 10,
  completedSearches: 0,
  claimedPoints: 0,
  status: 'idle',
  queries: DEFAULT_QUERIES_POOL[i],
}));

const INITIAL_SETTINGS: MissionSettings = {
  minDelaySec: 6,
  maxDelaySec: 11,
  checkRewardsDashboard: true,
  autoClaimPoints: true,
  clickFirstResult: false,
  voiceLanguage: 'hi-IN',
  voiceEnabled: true,
  voiceSource: 'hud',
  topicFocus: 'Mixed Everyday Curiosity',
};

type ActiveTab = 'command' | 'profiles' | 'queue' | 'inspector' | 'setup';

function loadSavedProfiles(): EdgeProfileSlot[] {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
    if (!raw) return INITIAL_PROFILES;
    const parsed = JSON.parse(raw) as EdgeProfileSlot[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((p) => ({
        ...p,
        status: 'idle',
        completedSearches: 0,
      }));
    }
  } catch {
    // ignore storage errors
  }
  return INITIAL_PROFILES;
}

function loadSavedHistory(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed.slice(-400) : [];
  } catch {
    return [];
  }
}

function loadSavedSettings(): MissionSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return INITIAL_SETTINGS;
    return { ...INITIAL_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return INITIAL_SETTINGS;
  }
}

async function safeReadJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`Empty response (HTTP ${res.status}).`);
  }
  if (trimmed.startsWith('<')) {
    throw new Error('Server session returned HTML instead of JSON. Refresh this Chrome tab and try again.');
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`Invalid JSON response (HTTP ${res.status}).`);
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('command');
  const [profiles, setProfiles] = useState<EdgeProfileSlot[]>(loadSavedProfiles);
  const [searchHistory, setSearchHistory] = useState<string[]>(loadSavedHistory);
  const [settings, setSettings] = useState<MissionSettings>(loadSavedSettings);
  const [messages, setMessages] = useState<JarvisMessage[]>([
    {
      id: 'welcome-1',
      sender: 'jarvis',
      text: 'At your service, Sir. J.A.R.V.I.S. Edge Command is ready. Pick however many Edge profiles you want, generate fresh non-repeating searches, or link your Windows laptop bridge to begin.',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      kind: 'info',
    },
  ]);

  const [commandInput, setCommandInput] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isGeneratingQueries, setIsGeneratingQueries] = useState(false);
  const [localDoubt, setLocalDoubt] = useState<DoubtPrompt | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [auditReport, setAuditReport] = useState<MissionAuditReport | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);
  const [isCapturingEye, setIsCapturingEye] = useState(false);
  const [liveEyeResult, setLiveEyeResult] = useState<LiveEyeResult | null>(null);
  const [apiTelemetry, setApiTelemetry] = useState<ApiKeyTelemetrySnapshot | null>(null);
  const [isVerifyingApi, setIsVerifyingApi] = useState(false);
  const [appliedFixes, setAppliedFixes] = useState<Record<string, boolean>>({});
  const [applyingFix, setApplyingFix] = useState<AuditFinding['fixAction'] | 'all' | null>(null);

  const [bridge, setBridge] = useState<BridgeStatus>({
    connected: false,
    checking: false,
    agentRunning: false,
    missionState: 'idle',
    activeProfileIndex: null,
    activeQuery: null,
    doubt: null,
    aiCheckIn: null,
    aiCheckInHistory: [],
    discoveredProfiles: [],
    savedCheckpoint: null,
    auditEvents: [],
    evidenceFrames: [],
    logs: [],
    lastHeartbeat: null,
    error: null,
  });

  const recognizerRef = useRef<SpeechRecognitionLike | null>(null);
  const lastSpokenDoubtIdRef = useRef<string | null>(null);
  const lastCompletedAnnouncedRef = useRef<boolean>(false);
  const resolvingDoubtRef = useRef<boolean>(false);
  const startingMissionRef = useRef<boolean>(false);
  const handledVisionRequestIdRef = useRef<string | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const profilesRef = useRef<EdgeProfileSlot[]>(profiles);
  const bridgeRef = useRef<BridgeStatus>(bridge);
  const settingsRef = useRef<MissionSettings>(settings);

  profilesRef.current = profiles;
  bridgeRef.current = bridge;
  settingsRef.current = settings;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profiles));
    } catch {
      // ignore quota error
    }
  }, [profiles]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore quota error
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(searchHistory.slice(-400)));
    } catch {
      // ignore quota error
    }
  }, [searchHistory]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const appendMessage = useCallback(
    (sender: JarvisMessage['sender'], text: string, kind: JarvisMessage['kind'] = 'info') => {
      setMessages((prev) => [
        ...prev.slice(-29),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          sender,
          text,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          kind,
        },
      ]);
    },
    []
  );

  const speak = useCallback(
    (text: string) => {
      if (!settings.voiceEnabled) return;
      // Single-speaker discipline: when Terminal speaker is chosen & bridge is live, HUD stays quiet
      if (bridge.connected && settings.voiceSource === 'terminal') {
        return;
      }
      speakJarvis(text, {
        enabled: settings.voiceEnabled,
        lang: settings.voiceLanguage,
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
      });
    },
    [settings.voiceEnabled, settings.voiceLanguage, settings.voiceSource, bridge.connected]
  );

  // Sync single-speaker preference to local Python bridge whenever settings or connection change
  useEffect(() => {
    if (!bridge.connected) return;
    if (settings.voiceSource === 'terminal') {
      stopJarvisSpeech();
    }
    fetch(`${BRIDGE_URL}/settings/voice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        voiceEnabled: settings.voiceEnabled,
        voiceLanguage: settings.voiceLanguage,
        voiceSource: settings.voiceSource,
      }),
    }).catch(() => {});
  }, [bridge.connected, settings.voiceEnabled, settings.voiceLanguage, settings.voiceSource]);

  const refreshApiTelemetry = useCallback(async () => {
    try {
      const res = await fetch('/api/jarvis/api-telemetry', { credentials: 'include' });
      if (!res.ok) return;
      const data = await safeReadJson<{ telemetry?: ApiKeyTelemetrySnapshot }>(res);
      if (data.telemetry) {
        setApiTelemetry(data.telemetry);
      }
    } catch {
      // ignore transient poll failures
    }
  }, []);

  useEffect(() => {
    void refreshApiTelemetry();
  }, [refreshApiTelemetry]);

  useEffect(() => {
    if (activeTab !== 'inspector' && activeTab !== 'command') return;
    const interval = setInterval(() => {
      void refreshApiTelemetry();
    }, 6000);
    return () => clearInterval(interval);
  }, [activeTab, refreshApiTelemetry]);

  const handleVerifyApi = useCallback(
    async (focusInspector = false) => {
      if (isVerifyingApi) return;
      setIsVerifyingApi(true);
      setErrorBanner(null);
      try {
        const res = await fetch('/api/jarvis/verify-api', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voiceLanguage: settingsRef.current.voiceLanguage }),
        });
        const data = await safeReadJson<{
          ok?: boolean;
          error?: string;
          spokenSummary?: string;
          telemetry?: ApiKeyTelemetrySnapshot;
        }>(res);
        if (data.telemetry) {
          setApiTelemetry(data.telemetry);
        }
        if (!res.ok && data.error) {
          throw new Error(data.error);
        }
        const summary =
          data.spokenSummary ||
          data.telemetry?.verificationDetail ||
          'API check completed.';
        appendMessage(
          'jarvis',
          `[API Telemetry] ${data.telemetry?.verificationDetail || summary}`,
          data.ok ? 'success' : 'warning'
        );
        if (settingsRef.current.voiceEnabled) {
          speakJarvis(summary, {
            enabled: settingsRef.current.voiceEnabled,
            lang: settingsRef.current.voiceLanguage,
            onStart: () => setIsSpeaking(true),
            onEnd: () => setIsSpeaking(false),
          });
        }
        if (focusInspector) {
          setActiveTab('inspector');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to verify Gemini API key.';
        setErrorBanner(msg);
      } finally {
        setIsVerifyingApi(false);
      }
    },
    [appendMessage, isVerifyingApi]
  );

  const runMissionAudit = useCallback(
    async (
      autoTriggered = false,
        snapshotOverrides?: {
          profiles?: EdgeProfileSlot[];
          bridgeConnected?: boolean;
          missionState?: BridgeStatus['missionState'];
          auditEvents?: BridgeStatus['auditEvents'];
          evidenceFrames?: EvidenceFrame[];
          logs?: BridgeStatus['logs'];
        }
      ) => {
        setIsAuditing(true);
        try {
          const curSettings = settingsRef.current;
          const curBridge = bridgeRef.current;
          const curProfiles = snapshotOverrides?.profiles ?? profilesRef.current;

          const res = await fetch('/api/jarvis/audit-mission', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              bridgeConnected: snapshotOverrides?.bridgeConnected ?? curBridge.connected,
              missionState: snapshotOverrides?.missionState ?? curBridge.missionState,
              voiceLanguage: curSettings.voiceLanguage,
              profiles: curProfiles,
              auditEvents: snapshotOverrides?.auditEvents ?? curBridge.auditEvents ?? [],
              evidenceFrames: snapshotOverrides?.evidenceFrames ?? curBridge.evidenceFrames ?? [],
              logs: snapshotOverrides?.logs ?? curBridge.logs ?? [],
              settings: {
                minDelaySec: curSettings.minDelaySec,
                maxDelaySec: curSettings.maxDelaySec,
                checkRewardsDashboard: curSettings.checkRewardsDashboard,
                autoClaimPoints: curSettings.autoClaimPoints,
                clickFirstResult: curSettings.clickFirstResult,
                voiceSource: curSettings.voiceSource,
              },
            }),
          });
        const data = await safeReadJson<{
          error?: string;
          overallStatus: MissionAuditReport['overallStatus'];
          headline: string;
          spokenSummary: string;
          profileVerdicts?: MissionAuditReport['profileVerdicts'];
          findings?: MissionAuditReport['findings'];
        }>(res);
        if (!res.ok) throw new Error(data.error || 'AI inspection failed.');

        const nextReport: MissionAuditReport = {
          generatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          overallStatus: data.overallStatus,
          headline: data.headline,
          spokenSummary: data.spokenSummary,
          profileVerdicts: Array.isArray(data.profileVerdicts) ? data.profileVerdicts : [],
          findings: Array.isArray(data.findings) ? data.findings : [],
        };
        setAuditReport(nextReport);
        setAppliedFixes({});
        void refreshApiTelemetry();

        const kind = nextReport.overallStatus === 'verified_clean' ? 'success' : 'warning';
        appendMessage(
          'jarvis',
          `[Inspector] ${nextReport.headline}`,
          kind
        );

        // Speak audit verdict via HUD when HUD owns voice (or if auto-triggered on completion)
        if (
          curSettings.voiceEnabled &&
          (!(snapshotOverrides?.bridgeConnected ?? curBridge.connected) ||
            curSettings.voiceSource === 'hud')
        ) {
          speakJarvis(nextReport.spokenSummary || nextReport.headline, {
            enabled: curSettings.voiceEnabled,
            lang: curSettings.voiceLanguage,
            onStart: () => setIsSpeaking(true),
            onEnd: () => setIsSpeaking(false),
          });
        }
        if (!autoTriggered) {
          setActiveTab('inspector');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to run AI mission inspection.';
        setErrorBanner(msg);
        void refreshApiTelemetry();
      } finally {
        setIsAuditing(false);
      }
    },
    [appendMessage, refreshApiTelemetry]
  );

  const probeBridge = useCallback(async (silent = false) => {
    if (!silent) {
      setBridge((prev) => ({ ...prev, checking: true, error: null }));
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${BRIDGE_URL}/status`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await safeReadJson<BridgeStatus & { profiles?: Array<Partial<EdgeProfileSlot> & { id: number }> }>(res);

      setBridge({
        connected: true,
        checking: false,
        agentRunning: Boolean(data.agentRunning),
        missionState: data.missionState ?? 'idle',
        activeProfileIndex: data.activeProfileIndex ?? null,
        activeQuery: data.activeQuery ?? null,
        doubt: data.doubt ?? null,
        pendingVisionRequest: data.pendingVisionRequest ?? null,
        aiCheckIn: data.aiCheckIn ?? null,
        aiCheckInHistory: Array.isArray(data.aiCheckInHistory) ? data.aiCheckInHistory : [],
        discoveredProfiles: Array.isArray(data.discoveredProfiles) ? data.discoveredProfiles : [],
        savedCheckpoint: data.savedCheckpoint ?? null,
        auditEvents: Array.isArray(data.auditEvents) ? data.auditEvents : [],
        evidenceFrames: Array.isArray(data.evidenceFrames) ? data.evidenceFrames : [],
        logs: Array.isArray(data.logs) ? data.logs : [],
        lastHeartbeat: new Date().toLocaleTimeString(),
        error: null,
      });

      if (
        data.pendingVisionRequest &&
        data.pendingVisionRequest.id &&
        handledVisionRequestIdRef.current !== data.pendingVisionRequest.id
      ) {
        const vReq = data.pendingVisionRequest;
        handledVisionRequestIdRef.current = vReq.id;
        void (async () => {
          const visCtrl = new AbortController();
          const visTimer = setTimeout(() => visCtrl.abort(), 9500);
          try {
            const visRes = await fetch('/api/jarvis/vision-locate', {
              method: 'POST',
              credentials: 'include',
              signal: visCtrl.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                imageBase64: vReq.imageBase64,
                mimeType: vReq.mimeType || 'image/png',
                goal: vReq.goal,
              }),
            });
            clearTimeout(visTimer);
            const visJson = await safeReadJson<{ error?: string }>(visRes);
            await fetch(`${BRIDGE_URL}/vision/result`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(
                visRes.ok
                  ? { id: vReq.id, ok: true, result: visJson }
                  : { id: vReq.id, ok: false, error: visJson.error || `HTTP ${visRes.status}` }
              ),
            });
          } catch (visErr) {
            clearTimeout(visTimer);
            await fetch(`${BRIDGE_URL}/vision/result`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: vReq.id,
                ok: false,
                error: visErr instanceof Error ? visErr.message : 'Vision relay failed',
              }),
            }).catch(() => {});
          }
        })();
      }

      let mergedProfiles = profilesRef.current;
      if (Array.isArray(data.profiles) && data.profiles.length > 0) {
        mergedProfiles = profilesRef.current.map((slot) => {
          const live = data.profiles?.find((lp: { id: number }) => lp.id === slot.id);
          if (!live) return slot;
          return {
            ...slot,
            completedSearches: live.completedSearches ?? slot.completedSearches,
            claimedPoints: live.claimedPoints ?? slot.claimedPoints,
            searchBoxCount: live.searchBoxCount ?? slot.searchBoxCount,
            urlFallbackCount: live.urlFallbackCount ?? slot.urlFallbackCount,
            aiModeCount: live.aiModeCount ?? slot.aiModeCount,
            coinsBefore: live.coinsBefore !== undefined ? live.coinsBefore : slot.coinsBefore,
            coinsAfter: live.coinsAfter !== undefined ? live.coinsAfter : slot.coinsAfter,
            searchMeter: live.searchMeter !== undefined ? live.searchMeter : slot.searchMeter,
            coinsVerified: live.coinsVerified !== undefined ? live.coinsVerified : slot.coinsVerified,
            lastNote: live.lastNote ?? slot.lastNote,
            status: live.status ?? slot.status,
          };
        });
        setProfiles(mergedProfiles);
      }

      if (data.doubt && data.doubt.id !== lastSpokenDoubtIdRef.current) {
        lastSpokenDoubtIdRef.current = data.doubt.id;
        appendMessage('jarvis', data.doubt.question, 'doubt');
        speak(data.doubt.spokenQuestion || data.doubt.question);
      }

      if (data.missionState === 'completed' && !lastCompletedAnnouncedRef.current) {
        lastCompletedAnnouncedRef.current = true;
        const doneCount = Array.isArray(data.profiles)
          ? data.profiles.filter((p: { status?: string }) => p.status === 'completed').length
          : mergedProfiles.filter((p) => p.enabled).length;
        const screenText = `All ${doneCount} profile${doneCount === 1 ? '' : 's'} completed, Sir. Running AI Inspector verification...`;
        appendMessage('jarvis', screenText, 'success');
        void runMissionAudit(true, {
          profiles: mergedProfiles,
          bridgeConnected: true,
          missionState: 'completed',
          auditEvents: Array.isArray(data.auditEvents) ? data.auditEvents : [],
          evidenceFrames: Array.isArray(data.evidenceFrames) ? data.evidenceFrames : [],
          logs: Array.isArray(data.logs) ? data.logs : [],
        });
      } else if (data.missionState !== 'completed') {
        lastCompletedAnnouncedRef.current = false;
      }

      return true;
    } catch {
      if (!silent) {
        try {
          const ensureRes = await fetch('/api/local-agent/ensure', { method: 'POST' });
          if (ensureRes.ok) {
            const ensureData = await safeReadJson<{
              isWindowsHost?: boolean;
              started?: boolean;
              alreadyRunning?: boolean;
            }>(ensureRes);
            if (ensureData.isWindowsHost && (ensureData.started || ensureData.alreadyRunning)) {
              await new Promise((r) => setTimeout(r, 1300));
              return await probeBridge(true);
            }
          }
        } catch {
          // ignore
        }
      }
      setBridge((prev) => ({
        ...prev,
        connected: false,
        checking: false,
        agentRunning: false,
        pendingVisionRequest: null,
        aiCheckIn: null,
      }));
      return false;
    }
  }, [appendMessage, runMissionAudit, speak]);

  useEffect(() => {
    probeBridge(true);
  }, [probeBridge]);

  useEffect(() => {
    const delayMs = bridge.connected
      ? bridge.missionState === 'running' || bridge.pendingVisionRequest
        ? 750
        : 2200
      : 9000;
    const interval = setInterval(() => {
      probeBridge(true);
    }, delayMs);
    return () => clearInterval(interval);
  }, [bridge.connected, bridge.missionState, bridge.pendingVisionRequest, probeBridge]);

  const handleDownloadZip = () => {
    window.location.href = '/api/agent/download-zip';
    const screenText = 'Downloading the Windows Edge Agent package now, Sir. Extract it and run start_jarvis.bat.';
    const spokenText =
      settings.voiceLanguage === 'hi-IN'
        ? 'सर, विंडोज़ एजेंट ज़िप डाउनलोड हो रहा है। इसे एक्सट्रैक्ट करके स्टार्ट जार्विस डॉट बैट चलाएँ।'
        : screenText;
    appendMessage('jarvis', screenText, 'info');
    speak(spokenText);
  };

  const handleSyncFromLaptop = () => {
    if (!bridge.connected || bridge.discoveredProfiles.length === 0) {
      setErrorBanner('No Edge profiles discovered yet. Start start_jarvis.bat on your laptop and connect bridge.');
      return;
    }
    const discovered = bridge.discoveredProfiles;
    setProfiles((prev) =>
      discovered.map((found, index) => {
        const existing = prev[index];
        return {
          id: existing?.id ?? index + 1,
          profileDir: found.profileDir,
          displayName: found.displayName,
          emailHint: found.emailHint,
          enabled: existing ? existing.enabled : true,
          targetSearches: existing?.targetSearches ?? 10,
          completedSearches: 0,
          claimedPoints: 0,
          status: 'idle',
          queries:
            existing?.queries && existing.queries.length > 0
              ? existing.queries
              : DEFAULT_QUERIES_POOL[index % DEFAULT_QUERIES_POOL.length],
        };
      })
    );
    const screenText = `Synced ${discovered.length} Microsoft Edge profile${discovered.length === 1 ? '' : 's'} from your laptop, Sir. Toggle or remove any you don't want to run.`;
    const spokenText =
      settings.voiceLanguage === 'hi-IN'
        ? `सर, आपके लैपटॉप से ${discovered.length} Microsoft Edge प्रोफ़ाइल सिंक हो गए हैं।`
        : screenText;
    appendMessage('jarvis', screenText, 'success');
    speak(spokenText);
  };

  const handleAddProfile = () => {
    setProfiles((prev) => {
      if (prev.length >= 20) return prev;
      const nextId = prev.reduce((max, p) => Math.max(max, p.id), 0) + 1;
      const usedDirs = new Set(prev.map((p) => p.profileDir));
      const nextDiscovered = bridge.discoveredProfiles.find((d) => !usedDirs.has(d.profileDir));
      return [
        ...prev,
        {
          id: nextId,
          profileDir: nextDiscovered?.profileDir ?? `Profile ${nextId}`,
          displayName: nextDiscovered?.displayName ?? `Profile ${nextId}`,
          emailHint: nextDiscovered?.emailHint ?? '',
          enabled: true,
          targetSearches: 10,
          completedSearches: 0,
          claimedPoints: 0,
          status: 'idle',
          queries: DEFAULT_QUERIES_POOL[(prev.length) % DEFAULT_QUERIES_POOL.length],
        },
      ];
    });
  };

  const handleRemoveProfile = (id: number) => {
    setProfiles((prev) => (prev.length <= 1 ? prev : prev.filter((p) => p.id !== id)));
  };

  const generateFreshQueries = async (
    targetProfiles: EdgeProfileSlot[],
    announce = true
  ): Promise<EdgeProfileSlot[]> => {
    setErrorBanner(null);
    setIsGeneratingQueries(true);
    try {
      const res = await fetch('/api/jarvis/generate-queries', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profiles: targetProfiles.map((p) => ({
            id: p.id,
            displayName: p.displayName,
            targetSearches: p.targetSearches,
          })),
          topicFocus: settings.topicFocus,
          excludeQueries: searchHistory,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        assignments?: Array<{ profileId: number; queries: string[] }>;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed to generate searches');

      const assignments: Array<{ profileId: number; queries: string[] }> = data.assignments ?? [];
      const updated = targetProfiles.map((slot) => {
        const match = assignments.find((a) => a.profileId === slot.id);
        return match && Array.isArray(match.queries) && match.queries.length > 0
          ? { ...slot, queries: match.queries }
          : slot;
      });
      setProfiles(updated);

      if (announce) {
        const activeCount = updated.filter((p) => p.enabled).length;
        const screenText = `Fresh, never-repeated search queues prepared for ${activeCount} active profile${activeCount === 1 ? '' : 's'}, Sir.`;
        const spokenText =
          settings.voiceLanguage === 'hi-IN'
            ? `सर, सभी ${activeCount} प्रोफ़ाइल के लिए नए और अलग सर्च तैयार हो गए हैं।`
            : screenText;
        appendMessage('jarvis', screenText, 'success');
        speak(spokenText);
      }
      return updated;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate queries.';
      setErrorBanner(msg);
      appendMessage('system', msg, 'warning');
      return targetProfiles;
    } finally {
      setIsGeneratingQueries(false);
      void refreshApiTelemetry();
    }
  };

  const handleGenerateQueries = async () => {
    await generateFreshQueries(profiles, true);
  };

  const handleStartMission = async (resumeFromCheckpoint = false) => {
    if (startingMissionRef.current) return;
    startingMissionRef.current = true;
    setErrorBanner(null);

    try {
      const enabledProfiles = profiles.filter((p) => p.enabled);
      if (enabledProfiles.length === 0) {
        setErrorBanner('Enable at least one profile slot before starting.');
        return;
      }

      if (!bridge.connected) {
        const screenText =
          'Sir, your Windows laptop bridge is not connected yet. Download the local agent package in Local Setup and launch start_jarvis.bat first.';
        const spokenText =
          settings.voiceLanguage === 'hi-IN'
            ? 'सर, आपका विंडोज़ लैपटॉप ब्रिज अभी कनेक्ट नहीं है। पहले लोकल सेटअप से एजेंट ज़िप डाउनलोड करके स्टार्ट जार्विस चलाएँ।'
            : screenText;
        appendMessage('jarvis', screenText, 'doubt');
        speak(spokenText);
        setActiveTab('setup');
        return;
      }

      // Automatically refresh queries before starting if any queued queries were already used in an earlier run
      let missionProfiles = profiles;
      if (!resumeFromCheckpoint) {
        const usedSet = new Set(searchHistory.map((q) => q.trim().toLowerCase()));
        const hasRepeats = enabledProfiles.some((p) =>
          p.queries.slice(0, p.targetSearches).some((q) => usedSet.has(q.trim().toLowerCase()))
        );
        if (hasRepeats) {
          appendMessage('jarvis', 'Preparing brand-new search queries so nothing repeats from previous runs, Sir.', 'info');
          missionProfiles = await generateFreshQueries(profiles, false);
        }
      }

      const plannedQueries = missionProfiles
        .filter((p) => p.enabled)
        .flatMap((p) => p.queries.slice(0, p.targetSearches))
        .map((q) => q.trim())
        .filter(Boolean);
      if (plannedQueries.length > 0) {
        setSearchHistory((prev) => Array.from(new Set([...prev, ...plannedQueries])).slice(-400));
      }

      const enabledCount = missionProfiles.filter((p) => p.enabled).length;

      lastCompletedAnnouncedRef.current = false;
      const res = await fetch(`${BRIDGE_URL}/mission/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profiles: missionProfiles,
          settings: { ...settings, serverUrl: window.location.origin },
          resumeFromCheckpoint,
        }),
      });
      const data = await safeReadJson<{ ok?: boolean; message?: string }>(res);
      if (res.status === 409) {
        await probeBridge(true);
        return;
      }
      if (!res.ok) throw new Error(data.message || 'Could not start mission');
      const screenText = resumeFromCheckpoint
        ? `Resuming saved mission progress cleanly from where it stopped, Sir.`
        : `Mission initiated across ${enabledCount} Edge profile${enabledCount === 1 ? '' : 's'}, Sir. Already completed IDs will be auto-skipped cleanly.`;
      const spokenText =
        settings.voiceLanguage === 'hi-IN'
          ? resumeFromCheckpoint
            ? 'सर, जहाँ काम रुका था वहीं से मिशन फिर से शुरू कर रहा हूँ।'
            : `सर, ${enabledCount} एज प्रोफ़ाइल पर काम शुरू हो गया है। जो प्रोफ़ाइल पहले से पूरा होगा उसे स्किप करके आगे बढ़ूँगा।`
          : screenText;
      appendMessage('jarvis', screenText, 'info');
      speak(spokenText);
      await probeBridge(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach local bridge.';
      setErrorBanner(msg);
    } finally {
      startingMissionRef.current = false;
    }
  };

  const handlePauseMission = async () => {
    if (!bridge.connected) return;
    try {
      const res = await fetch(`${BRIDGE_URL}/mission/pause`, { method: 'POST' });
      if (res.ok) {
        setBridge((prev) => ({ ...prev, missionState: 'paused_user' }));
        const msg = 'Mission paused cleanly right here, Sir. Click Resume anytime to continue from this exact step.';
        appendMessage('jarvis', msg, 'info');
        speak(
          settings.voiceLanguage === 'hi-IN'
            ? 'सर, मिशन यहीं रोक दिया है। जब चाहें Resume दबाकर यहीं से चलाएं।'
            : msg
        );
      }
    } catch {
      setErrorBanner('Failed to pause mission on local bridge.');
    }
  };

  const handleResumeMission = async () => {
    if (!bridge.connected) return;
    try {
      const res = await fetch(`${BRIDGE_URL}/mission/resume`, { method: 'POST' });
      if (res.ok) {
        setBridge((prev) => ({ ...prev, missionState: 'running' }));
        const msg = 'Resuming mission from exact paused step, Sir.';
        appendMessage('jarvis', msg, 'success');
        speak(
          settings.voiceLanguage === 'hi-IN'
            ? 'जी सर, जहाँ रोका था वहीं से फिर शुरू कर रहा हूँ।'
            : msg
        );
      }
    } catch {
      setErrorBanner('Failed to resume mission on local bridge.');
    }
  };

  const handleAbortMission = async () => {
    stopJarvisSpeech();
    setLocalDoubt(null);
    setBridge((prev) => ({
      ...prev,
      missionState: 'aborted',
      doubt: null,
      activeProfileIndex: null,
      activeQuery: null,
    }));
    if (bridge.connected) {
      try {
        await fetch(`${BRIDGE_URL}/mission/abort`, { method: 'POST' });
      } catch {
        // ignore
      }
    }
    const screenText = 'Mission stopped & progress saved, Sir. You can resume from here anytime.';
    const spokenText =
      settings.voiceLanguage === 'hi-IN'
        ? 'जी सर, मिशन रोक दिया गया है और प्रोग्रेस सेव है।'
        : screenText;
    appendMessage('jarvis', screenText, 'warning');
    speak(spokenText);
    await probeBridge(true);
  };

  const activeDoubt = bridge.doubt ?? localDoubt;

  const handleResolveDoubt = async (
    action: DoubtPrompt['options'][number]['action'],
    customAnswer?: string
  ) => {
    if (customAnswer) {
      appendMessage('user', customAnswer);
    }

    if (bridge.doubt) {
      if (resolvingDoubtRef.current) return;
      resolvingDoubtRef.current = true;
      setBridge((prev) => ({
        ...prev,
        doubt: null,
        missionState: action === 'abort' ? 'aborted' : 'running',
      }));
      try {
        await fetch(`${BRIDGE_URL}/doubt/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        const screenText =
          action === 'skip_profile'
            ? 'Understood, Sir. Skipping to the next profile.'
            : action === 'abort'
              ? 'Aborting mission now, Sir.'
              : action === 'retry'
                ? 'Reloading the Edge page and rechecking your internet connection, Sir.'
                : 'Very well, Sir. Resuming Edge operations.';
        const spokenText =
          settings.voiceLanguage === 'hi-IN'
            ? action === 'skip_profile'
              ? 'समझ गया सर, अगले प्रोफ़ाइल पर जा रहा हूँ।'
              : action === 'abort'
                ? 'ठीक है सर, मिशन अभी बंद कर रहा हूँ।'
                : action === 'retry'
                  ? 'जी सर, पेज फिर से लोड करके इंटरनेट चेक कर रहा हूँ।'
                  : 'जी सर, काम फिर से शुरू कर रहा हूँ।'
            : screenText;
        appendMessage('jarvis', screenText, 'info');
        speak(spokenText);
        await probeBridge(true);
      } catch {
        setErrorBanner('Failed to send decision to local laptop bridge.');
      } finally {
        resolvingDoubtRef.current = false;
      }
    } else if (localDoubt) {
      setLocalDoubt(null);
      const count = profiles.filter((p) => p.enabled).length;
      const screenText =
        action === 'skip_profile'
          ? 'Profile skipped, Sir. Moving ahead cleanly.'
          : action === 'abort'
            ? 'Practice check cancelled, Sir.'
            : `Thank you, Sir. Continuing task — all ${count} active profile${count === 1 ? '' : 's'} ready.`;
      const spokenText =
        settings.voiceLanguage === 'hi-IN'
          ? action === 'skip_profile'
            ? 'प्रोफ़ाइल छोड़ दिया है सर, आगे बढ़ रहे हैं।'
            : action === 'abort'
              ? 'जांच रद्द कर दी गई है सर।'
              : `धन्यवाद सर, सभी ${count} प्रोफ़ाइल पर काम जारी है।`
          : screenText;
      appendMessage('jarvis', screenText, 'success');
      speak(spokenText);
    }
  };

  const handleApplyAuditFix = async (action: AuditFinding['fixAction'], fromBatch = false) => {
    if (action === 'none') return;
    if (!fromBatch) setApplyingFix(action);
    try {
      switch (action) {
        case 'sync_profiles':
          handleSyncFromLaptop();
          setAppliedFixes((prev) => ({ ...prev, [action]: true }));
          break;
        case 'refresh_queries':
          await handleGenerateQueries();
          setAppliedFixes((prev) => ({ ...prev, [action]: true }));
          break;
        case 'fix_pacing':
          setSettings((prev) => ({
            ...prev,
            minDelaySec: 6,
            maxDelaySec: 11,
            clickFirstResult: false,
          }));
          appendMessage(
            'jarvis',
            'Adjusted pacing to 6–11s Rewards-safe delay and turned off slow website hopping, Sir.',
            'success'
          );
          if (!fromBatch) {
            speak(
              settingsRef.current.voiceLanguage === 'hi-IN'
                ? 'सर, मैंने सर्च की रफ़्तार 6 से 11 सेकंड के सुरक्षित स्तर पर सेट कर दी है।'
                : 'Adjusted pacing to 6 to 11 seconds Rewards-safe timing, Sir.'
            );
          }
          setAppliedFixes((prev) => ({ ...prev, [action]: true }));
          break;
        case 'enable_rewards':
          setSettings((prev) => ({
            ...prev,
            checkRewardsDashboard: true,
            autoClaimPoints: true,
          }));
          appendMessage('jarvis', 'Enabled Rewards dashboard & point check per profile, Sir.', 'success');
          if (!fromBatch) {
            speak(
              settingsRef.current.voiceLanguage === 'hi-IN'
                ? 'सर, रिवॉर्ड्स पॉइंट जांच और क्लेम विकल्प चालू कर दिए गए हैं।'
                : 'Enabled Microsoft Rewards verification and claim checks, Sir.'
            );
          }
          setAppliedFixes((prev) => ({ ...prev, [action]: true }));
          break;
        case 'open_setup':
          setActiveTab('setup');
          setAppliedFixes((prev) => ({ ...prev, [action]: true }));
          break;
        default:
          break;
      }
    } finally {
      if (!fromBatch) setApplyingFix(null);
    }
  };

  const handleApplyAllFixes = async () => {
    if (!auditReport) return;
    const actions = Array.from(
      new Set(
        auditReport.findings
          .map((f) => f.fixAction)
          .filter((a) => a !== 'none' && a !== 'open_setup' && !appliedFixes[a])
      )
    );
    if (actions.length === 0) return;
    setApplyingFix('all');
    try {
      for (const action of actions) {
        await handleApplyAuditFix(action, true);
      }
      const msg =
        settingsRef.current.voiceLanguage === 'hi-IN'
          ? `सर, सभी ${actions.length} सुधार अपने-आप लागू कर दिए गए हैं।`
          : `All ${actions.length} recommended fixes have been applied automatically, Sir.`;
      appendMessage('jarvis', msg, 'success');
      speak(msg);
    } finally {
      setApplyingFix(null);
    }
  };

  const handleCaptureLiveEye = async () => {
    if (!bridge.connected || isCapturingEye) return;
    setErrorBanner(null);
    setIsCapturingEye(true);
    try {
      const capRes = await fetch(`${BRIDGE_URL}/inspector/capture`);
      const capData = await safeReadJson<{
        ok?: boolean;
        error?: string;
        dataUrl?: string;
        profileName?: string;
        pageUrl?: string;
      }>(capRes);
      if (!capRes.ok || !capData.ok || !capData.dataUrl) {
        throw new Error(capData.error || 'Could not capture an open Microsoft Edge window.');
      }
      const b64Match = /^data:image\/(?:png|jpeg);base64,(.+)$/i.exec(capData.dataUrl);
      if (!b64Match || !b64Match[1]) {
        throw new Error('Captured screenshot was empty.');
      }

      const visRes = await fetch('/api/jarvis/vision-locate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: b64Match[1],
          mimeType: 'image/png',
          goal: 'inspect_live',
        }),
      });
      const visData = await safeReadJson<{
        error?: string;
        pageType?: LiveEyeResult['pageType'];
        availablePoints?: number | null;
        searchMeter?: string;
        blockerReason?: string;
        summary?: string;
      }>(visRes);
      if (!visRes.ok) {
        throw new Error(visData.error || 'Vision inspection failed.');
      }

      const nextResult: LiveEyeResult = {
        profileName: capData.profileName || 'Active Edge Window',
        pageUrl: capData.pageUrl || '',
        capturedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        dataUrl: capData.dataUrl,
        pageType: visData.pageType || 'other',
        availablePoints: typeof visData.availablePoints === 'number' ? visData.availablePoints : null,
        searchMeter: visData.searchMeter || '',
        blockerReason: visData.blockerReason || '',
        summary: visData.summary || 'Edge window analyzed.',
      };
      setLiveEyeResult(nextResult);
      setActiveTab('inspector');
      appendMessage('jarvis', `[Inspector Eyes] ${nextResult.summary}`, 'info');

      if (settings.voiceLanguage === 'hi-IN') {
        const meterPart = nextResult.searchMeter ? ` Search meter ${nextResult.searchMeter} दिख रहा है।` : '';
        const ptsPart =
          nextResult.availablePoints !== null ? ` कॉइन ${nextResult.availablePoints} हैं।` : '';
        const blockerPart = nextResult.blockerReason ? ` समस्या: ${nextResult.blockerReason}` : '';
        speak(`सर, मैंने अभी Edge स्क्रीन देख ली है।${ptsPart}${meterPart}${blockerPart}`);
      } else {
        speak(nextResult.summary);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to capture live Edge screen.';
      setErrorBanner(msg);
    } finally {
      setIsCapturingEye(false);
      void refreshApiTelemetry();
    }
  };

  const handleTestDoubtFlow = () => {
    const profileLabel = profiles[2]?.displayName ?? 'Profile 3';
    const screenQuestion = `Sir, profile ${profileLabel} appears to need sign-in verification. Should I wait for you to sign in, or skip to Profile 4?`;
    const spokenQuestion =
      settings.voiceLanguage === 'hi-IN'
        ? `सर, प्रोफ़ाइल ${profileLabel} पर साइन-इन वेरिफिकेशन माँगा गया है। क्या मैं आपके लॉगिन करने तक इंतज़ार करूँ, या प्रोफ़ाइल 4 पर आगे बढ़ूँ?`
        : screenQuestion;
    const sampleDoubt: DoubtPrompt = {
      id: `demo-${Date.now()}`,
      profileId: 3,
      profileName: profileLabel,
      reason: 'login_required',
      question: screenQuestion,
      spokenQuestion,
      options: [
        { action: 'continue', label: 'I Signed In, Continue' },
        { action: 'skip_profile', label: 'Skip to Next Profile' },
        { action: 'abort', label: 'Cancel' },
      ],
      createdAt: new Date().toISOString(),
    };
    setLocalDoubt(sampleDoubt);
    appendMessage('jarvis', screenQuestion, 'doubt');
    speak(spokenQuestion);
  };

  const sendCommand = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isThinking) return;

    setCommandInput('');
    setErrorBanner(null);
    appendMessage('user', trimmed);
    setIsThinking(true);

    try {
      const profilesSummary = profiles
        .map(
          (p) =>
            `${p.id}:${p.displayName}(${p.profileDir}, ${p.enabled ? 'on' : 'off'}, ${p.completedSearches}/${p.targetSearches})`
        )
        .join(', ');

      const res = await fetch('/api/jarvis/chat', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: messages.slice(-8).map((m) => ({ sender: m.sender, text: m.text })),
          context: {
            bridgeConnected: bridge.connected,
            missionState: bridge.missionState,
            activeDoubt: activeDoubt?.question ?? null,
            profilesSummary,
            voiceLanguage: settings.voiceLanguage,
          },
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        reply: string;
        spokenReply?: string;
        intent?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Jarvis failed to respond.');

      appendMessage('jarvis', data.reply, 'info');
      speak(data.spokenReply || data.reply);

      switch (data.intent) {
        case 'verify_api':
          await handleVerifyApi(false);
          break;
        case 'generate_queries':
          await handleGenerateQueries();
          break;
        case 'start_mission':
          await handleStartMission();
          break;
        case 'pause_mission':
          await handlePauseMission();
          break;
        case 'resume_mission':
          await handleResumeMission();
          break;
        case 'abort_mission':
          await handleAbortMission();
          break;
        case 'resolve_continue':
          if (activeDoubt) await handleResolveDoubt('continue');
          break;
        case 'resolve_skip':
          if (activeDoubt) await handleResolveDoubt('skip_profile');
          break;
        default:
          break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process command.';
      setErrorBanner(msg);
      appendMessage('system', msg, 'warning');
    } finally {
      setIsThinking(false);
      void refreshApiTelemetry();
    }
  };

  const toggleVoiceMic = () => {
    if (isListening) {
      recognizerRef.current?.stop();
      setIsListening(false);
      return;
    }

    const recognizer = createSpeechRecognizer(settings.voiceLanguage);
    if (!recognizer) {
      setErrorBanner('Voice microphone input is best supported in Chrome or Edge.');
      return;
    }

    recognizerRef.current = recognizer;
    recognizer.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        sendCommand(transcript);
      }
    };
    recognizer.onerror = () => {
      setIsListening(false);
    };
    recognizer.onend = () => {
      setIsListening(false);
    };

    try {
      recognizer.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
    }
  };

  const isMissionRunning =
    bridge.missionState === 'running' ||
    bridge.missionState === 'paused_user' ||
    bridge.missionState === 'paused_doubt';
  const isMissionPaused = bridge.missionState === 'paused_user';
  const hasSavedCheckpoint = Boolean(
    bridge.connected && !isMissionRunning && bridge.savedCheckpoint?.hasResumable
  );

  const completedCount = useMemo(
    () => profiles.filter((p) => p.status === 'completed').length,
    [profiles]
  );
  const enabledCount = useMemo(
    () => profiles.filter((p) => p.enabled).length,
    [profiles]
  );
  const totalQueuedSearches = useMemo(
    () =>
      new Set(
        profiles
          .filter((p) => p.enabled)
          .flatMap((p) => p.queries.map((q) => q.trim().toLowerCase()))
          .filter(Boolean)
      ).size,
    [profiles]
  );
  const totalDoneSearches = useMemo(
    () =>
      profiles.filter((p) => p.enabled).reduce((acc, p) => acc + p.completedSearches, 0),
    [profiles]
  );
  const totalTargetSearches = useMemo(
    () =>
      profiles.filter((p) => p.enabled).reduce((acc, p) => acc + p.targetSearches, 0),
    [profiles]
  );

  const reactorState: ReactorState = useMemo(() => {
    if (activeDoubt || isMissionPaused) return 'doubt';
    if (isThinking) return 'thinking';
    if (isSpeaking) return 'speaking';
    if (bridge.missionState === 'running') return 'running';
    if (bridge.missionState === 'completed') return 'completed';
    return 'standby';
  }, [activeDoubt, isMissionPaused, isThinking, isSpeaking, bridge.missionState]);

  const activeProfileName =
    bridge.activeProfileIndex !== null
      ? profiles[bridge.activeProfileIndex]?.displayName ?? null
      : null;

  return (
    <div className="hud-canvas-bg min-h-screen text-slate-100">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#050A14]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <button
            type="button"
            onClick={() => setActiveTab('command')}
            className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 transition-colors hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            J.A.R.V.I.S.
          </button>

          <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
            {(
              [
                { id: 'command', label: 'Command' },
                { id: 'profiles', label: 'Profiles' },
                { id: 'queue', label: 'Search Queue' },
                { id: 'inspector', label: 'AI Inspector' },
                { id: 'setup', label: 'Local Setup' },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-all duration-150 ${
                    active
                      ? 'border-sky-400 text-sky-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            {isMissionRunning ? (
              isMissionPaused ? (
                <button
                  type="button"
                  onClick={handleResumeMission}
                  className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-emerald-300 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Resume</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePauseMission}
                  className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-200 transition-all hover:bg-amber-500/30 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                >
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause</span>
                </button>
              )
            ) : bridge.connected ? (
              hasSavedCheckpoint ? (
                <button
                  type="button"
                  onClick={() => handleStartMission(true)}
                  className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-emerald-300 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>
                    Resume ({bridge.savedCheckpoint?.totalCompletedSearches}/
                    {bridge.savedCheckpoint?.totalTargetSearches})
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleStartMission(false)}
                  className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{`Start ${enabledCount} Profile${enabledCount === 1 ? '' : 's'}`}</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={handleDownloadZip}
                className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Agent</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-7">
        {/* Clean Executive Hero Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/75 pb-5">
          <div>
            <h1 className="text-balance font-display text-2xl sm:text-[26px] font-semibold tracking-tight text-slate-100">
              Edge Multi-Profile Voice Assistant
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              {bridge.connected
                ? `Laptop Bridge Connected · ${bridge.discoveredProfiles.length || enabledCount} profiles ready`
                : 'Laptop Bridge Offline · Run start_jarvis.bat on Windows for live Edge control'}
              <span aria-hidden="true"> · </span>
              <span className="tabular-nums">{enabledCount}/{profiles.length} profiles active</span>
              {apiTelemetry ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span
                    className={`font-mono tabular-nums ${
                      apiTelemetry.verificationStatus === 'verified_live'
                        ? 'text-emerald-400'
                        : apiTelemetry.verificationStatus === 'invalid_key'
                          ? 'text-rose-400'
                          : apiTelemetry.verificationStatus === 'placeholder' ||
                              apiTelemetry.verificationStatus === 'missing' ||
                              apiTelemetry.verificationStatus === 'rate_limited'
                            ? 'text-amber-300'
                            : 'text-sky-300'
                    }`}
                  >
                    API:{' '}
                    {apiTelemetry.verificationStatus === 'verified_live'
                      ? 'Live & Genuine'
                      : apiTelemetry.verificationStatus === 'invalid_key'
                        ? 'Rejected / Invalid'
                        : apiTelemetry.verificationStatus === 'placeholder'
                          ? 'Placeholder'
                          : apiTelemetry.verificationStatus === 'missing'
                            ? 'Not Configured'
                            : apiTelemetry.verificationStatus === 'rate_limited'
                              ? 'Rate Limited'
                              : 'Unchecked'}{' '}
                    ({apiTelemetry.totalRequestsToday} req · {apiTelemetry.rateLimitHitsToday} 429)
                  </span>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                setSettings((prev) => {
                  const next = !prev.voiceEnabled;
                  if (!next) stopJarvisSpeech();
                  return { ...prev, voiceEnabled: next };
                })
              }
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1324]/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800"
            >
              {settings.voiceEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-sky-400" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-slate-500" />
              )}
              <span>{settings.voiceEnabled ? 'Voice On' : 'Voice Muted'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSettings((prev) => ({
                  ...prev,
                  voiceSource: prev.voiceSource === 'hud' ? 'terminal' : 'hud',
                }))
              }
              title="Only one speaker stays active so Terminal and Web HUD never talk together"
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1324]/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800"
            >
              <span>Speaker: {settings.voiceSource === 'hud' ? 'HUD' : 'Terminal'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleVerifyApi(true)}
              disabled={isVerifyingApi}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1324]/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800 disabled:opacity-50"
            >
              <KeyRound
                className={`h-3.5 w-3.5 ${
                  isVerifyingApi
                    ? 'animate-pulse text-sky-400'
                    : apiTelemetry?.verificationStatus === 'verified_live'
                      ? 'text-emerald-400'
                      : apiTelemetry?.verificationStatus === 'invalid_key'
                        ? 'text-rose-400'
                        : apiTelemetry?.verificationStatus === 'placeholder' ||
                            apiTelemetry?.verificationStatus === 'missing'
                          ? 'text-amber-400'
                          : 'text-sky-400'
                }`}
              />
              <span>{isVerifyingApi ? 'Checking API...' : 'Verify API Key'}</span>
            </button>

            <button
              type="button"
              onClick={() => runMissionAudit(false)}
              disabled={isAuditing}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1324]/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800 disabled:opacity-50"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isAuditing ? 'Inspecting...' : 'AI Audit'}</span>
            </button>

            <button
              type="button"
              onClick={handleTestDoubtFlow}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1324]/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800"
            >
              <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
              <span>Test Doubt Prompt</span>
            </button>

            <button
              type="button"
              onClick={() => probeBridge(false)}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1324]/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800"
            >
              <Link2
                className={`h-3.5 w-3.5 ${
                  bridge.connected ? 'text-emerald-400' : 'text-slate-400'
                }`}
              />
              <span>{bridge.connected ? 'Bridge Linked' : 'Connect Bridge'}</span>
            </button>
          </div>
        </div>

        {errorBanner ? (
          <div className="animate-panel-enter flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/35 px-4 py-3 text-xs text-rose-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="shrink-0 text-rose-300 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {activeDoubt ? (
          <DoubtPromptCard doubt={activeDoubt} onResolve={handleResolveDoubt} />
        ) : null}

        {activeTab === 'command' && (
          <div className="animate-panel-enter space-y-6">
            <ProfileSequenceRail
              profiles={profiles}
              activeProfileIndex={bridge.activeProfileIndex}
              onSelectProfileTab={() => setActiveTab('profiles')}
            />

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
              {/* Left: Kinetic Arc Reactor + Primary Triggers */}
              <div className="flex flex-col gap-5 lg:col-span-5">
                <ArcReactorCore
                  state={reactorState}
                  isListening={isListening}
                  activeProfileName={activeProfileName}
                  activeQuery={bridge.activeQuery}
                  completedCount={completedCount}
                  totalCount={enabledCount}
                />

                <div className="hud-panel relative overflow-hidden rounded-2xl p-5">
                  {isMissionRunning ? (
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-sky-950">
                      <div className="h-full w-1/2 bg-sky-400 animate-sweep-x" />
                    </div>
                  ) : null}
                  <h2 className="text-sm font-semibold text-slate-100">
                    Mission Controls
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Launch sequential searches or refresh Gemini query queues.
                  </p>
                  <div className="mt-3.5 grid grid-cols-2 gap-3">
                    {isMissionRunning ? (
                      <>
                        {isMissionPaused ? (
                          <button
                            type="button"
                            onClick={handleResumeMission}
                            className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-400 px-3.5 py-2.5 text-xs font-semibold text-slate-950 transition-all hover:bg-emerald-300 active:scale-[0.98]"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>Resume Here</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handlePauseMission}
                            className="inline-flex items-center justify-center gap-2 rounded-lg border border-amber-400/50 bg-amber-500/20 px-3.5 py-2.5 text-xs font-semibold text-amber-200 transition-all hover:bg-amber-500/30 active:scale-[0.98]"
                          >
                            <Pause className="h-3.5 w-3.5" />
                            <span>Pause</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleAbortMission}
                          className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-500 px-3.5 py-2.5 text-xs font-semibold text-white transition-all hover:bg-rose-400 active:scale-[0.98]"
                        >
                          <Square className="h-3.5 w-3.5" />
                          <span>Stop &amp; Save</span>
                        </button>
                      </>
                    ) : (
                      <>
                        {hasSavedCheckpoint ? (
                          <button
                            type="button"
                            onClick={() => handleStartMission(true)}
                            className="col-span-2 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-400 px-3.5 py-2.5 text-xs font-semibold text-slate-950 transition-all hover:bg-emerald-300 active:scale-[0.98]"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>
                              Resume Saved ({bridge.savedCheckpoint?.nextProfileName} · Search #
                              {bridge.savedCheckpoint?.nextSearchIndex})
                            </span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => handleStartMission(false)}
                          className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-400 px-3.5 py-2.5 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98]"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>
                            {hasSavedCheckpoint
                              ? 'Start Fresh'
                              : `Run ${enabledCount} Profile${enabledCount === 1 ? '' : 's'}`}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={handleGenerateQueries}
                          disabled={isGeneratingQueries || isMissionRunning}
                          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition-all hover:bg-slate-700 active:scale-[0.98] disabled:opacity-45"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isGeneratingQueries ? 'animate-spin' : ''}`}
                          />
                          <span>
                            {isGeneratingQueries ? 'Planning...' : 'New Searches'}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {bridge.aiCheckIn ? (
                  <div className="hud-panel rounded-2xl border border-sky-500/30 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            bridge.aiCheckIn.status === 'confirmed'
                              ? 'bg-emerald-400'
                              : bridge.aiCheckIn.status === 'healing'
                                ? 'bg-amber-400 animate-pulse'
                                : bridge.aiCheckIn.status === 'verifying'
                                  ? 'bg-sky-400 animate-pulse'
                                  : 'bg-slate-500'
                          }`}
                        />
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                          Live AI Check-In
                        </h3>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-slate-400">
                        {bridge.aiCheckIn.confidence}% · {bridge.aiCheckIn.verifier}
                      </span>
                    </div>

                    <div className="mt-2.5 flex items-baseline justify-between gap-2">
                      <div className="text-sm font-medium text-slate-100 truncate">
                        {bridge.aiCheckIn.profileName || activeProfileName || 'Active Profile'}
                      </div>
                      <div className="font-mono text-[11px] text-sky-400 shrink-0">
                        {bridge.aiCheckIn.stage.replace(/_/g, ' ')}
                      </div>
                    </div>

                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                      {bridge.aiCheckIn.lastInsight}
                    </p>

                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-800/80 pt-2.5 text-[11px]">
                      <div>
                        <div className="text-slate-500">Coins</div>
                        <div className="font-mono font-semibold text-sky-300 tabular-nums">
                          {bridge.aiCheckIn.coins !== null && bridge.aiCheckIn.coins !== undefined
                            ? bridge.aiCheckIn.coins.toLocaleString()
                            : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Search</div>
                        <div className="font-mono font-semibold text-emerald-300 tabular-nums">
                          {bridge.aiCheckIn.searchProgress || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Keep Earning</div>
                        <div className="font-mono font-semibold text-amber-300 tabular-nums">
                          {bridge.aiCheckIn.keepEarningProgress || '—'}
                        </div>
                      </div>
                    </div>

                    {bridge.aiCheckIn.activeCard ? (
                      <div className="mt-2 truncate text-[11px] text-slate-400">
                        Card: <span className="text-slate-200">{bridge.aiCheckIn.activeCard}</span>
                      </div>
                    ) : null}

                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-mono">{bridge.aiCheckIn.updatedAt}</span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('inspector')}
                        className="font-medium text-sky-400 hover:text-sky-300"
                      >
                        Check-In Timeline →
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Right: J.A.R.V.I.S. Interactive Voice & Dialogue Console */}
              <div className="hud-panel relative flex flex-col overflow-hidden rounded-2xl lg:col-span-7">
                {(isThinking || isGeneratingQueries) ? (
                  <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-sky-950">
                    <div className="h-full w-1/2 bg-sky-400 animate-sweep-x" />
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      J.A.R.V.I.S. Voice &amp; Command Link
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Speak or type in English or Hinglish to control profiles or answer doubts.
                    </p>
                  </div>
                  <div className="flex gap-1 rounded-lg border border-slate-800 bg-[#060C18] p-1">
                    {(['hi-IN', 'en-IN', 'en-GB'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setSettings((prev) => ({ ...prev, voiceLanguage: lang }))}
                        className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          settings.voiceLanguage === lang
                            ? 'bg-sky-400 text-slate-950'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {lang === 'hi-IN' ? 'Hindi Voice' : lang === 'en-IN' ? 'Hinglish' : 'EN'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 max-h-[370px]">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`animate-message-enter flex flex-col ${
                        msg.sender === 'user' ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                          msg.sender === 'user'
                            ? 'border border-sky-400/35 bg-sky-500/18 text-sky-50'
                            : msg.kind === 'doubt'
                              ? 'border border-amber-400/40 bg-amber-950/35 text-amber-100'
                              : msg.kind === 'warning'
                                ? 'border border-rose-500/40 bg-rose-950/35 text-rose-100'
                                : 'border border-slate-800/90 bg-[#060C18]/90 text-slate-200'
                        }`}
                      >
                        {msg.text}
                      </div>
                      <span className="mt-1 px-1 font-mono text-[11px] text-slate-500 tabular-nums">
                        {msg.sender === 'user'
                          ? 'You'
                          : msg.sender === 'jarvis'
                            ? 'J.A.R.V.I.S.'
                            : 'System'}{' '}
                        · {msg.timestamp}
                      </span>
                    </div>
                  ))}
                  {isThinking ? (
                    <div className="animate-message-enter flex items-start">
                      <div className="inline-flex items-center gap-2 rounded-2xl border border-sky-500/30 bg-[#060C18]/90 px-4 py-2.5 text-xs text-sky-300">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Synthesizing J.A.R.V.I.S. response...</span>
                      </div>
                    </div>
                  ) : null}
                  <div ref={chatBottomRef} />
                </div>

                {/* Quick command triggers */}
                <div className="flex flex-wrap gap-2 border-t border-slate-800/60 px-5 pt-3">
                  {[
                    `Generate fresh searches for ${enabledCount} profiles`,
                    `Start ${enabledCount} profiles`,
                    'Check if my Gemini API key is real and show quota',
                  ].map((quickPrompt) => (
                    <button
                      key={quickPrompt}
                      type="button"
                      onClick={() => sendCommand(quickPrompt)}
                      disabled={isThinking}
                      className="rounded-lg border border-slate-800 bg-[#060C18]/80 px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-sky-500/40 hover:text-sky-200 disabled:opacity-45"
                    >
                      {quickPrompt}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendCommand(commandInput);
                  }}
                  className="flex items-center gap-2.5 p-4"
                >
                  <button
                    type="button"
                    onClick={toggleVoiceMic}
                    aria-label={isListening ? 'Stop voice input' : 'Speak to Jarvis'}
                    className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-all ${
                      isListening
                        ? 'border-rose-500 bg-rose-500/20 text-rose-300'
                        : 'border-slate-700 bg-slate-800/90 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {isListening ? (
                      <span className="pointer-events-none absolute inset-0 rounded-lg border border-rose-400/70 animate-radar-ping" />
                    ) : null}
                    {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </button>

                  <input
                    type="text"
                    value={commandInput}
                    onChange={(e) => setCommandInput(e.target.value)}
                    placeholder="Ask J.A.R.V.I.S. or give a command..."
                    className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-[#060C18]/90 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                  />

                  <button
                    type="submit"
                    disabled={!commandInput.trim() || isThinking}
                    className="inline-flex h-10 whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-4 text-xs font-semibold text-slate-950 transition-all hover:bg-sky-300 active:scale-[0.98] disabled:opacity-45"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Send</span>
                  </button>
                </form>
              </div>
            </div>

            {/* Full-Width Interactive 4-Column Readiness & Quota Summary Strip */}
            <div className="hud-panel animate-stagger-1 grid grid-cols-1 divide-y divide-slate-800/75 overflow-hidden rounded-2xl sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
              <button
                type="button"
                onClick={() => setActiveTab('profiles')}
                className="px-5 py-4 text-left transition-colors hover:bg-sky-500/[0.04]"
              >
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Active Edge Profiles
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                  {enabledCount} / {profiles.length}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                  {totalDoneSearches}/{totalTargetSearches} session searches
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('queue')}
                className="px-5 py-4 text-left transition-colors hover:bg-sky-500/[0.04]"
              >
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Unique Search Queue
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-sky-300 tabular-nums">
                  {totalQueuedSearches} queries
                </div>
                <div className="mt-0.5 truncate text-[11px] text-slate-400">
                  Focus: {settings.topicFocus}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('inspector')}
                className="px-5 py-4 text-left transition-colors hover:bg-sky-500/[0.04]"
              >
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Gemini API Telemetry
                </div>
                <div
                  className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                    apiTelemetry?.verificationStatus === 'verified_live'
                      ? 'text-emerald-400'
                      : apiTelemetry?.verificationStatus === 'invalid_key'
                        ? 'text-rose-400'
                        : apiTelemetry?.verificationStatus === 'rate_limited' ||
                            apiTelemetry?.verificationStatus === 'placeholder' ||
                            apiTelemetry?.verificationStatus === 'missing'
                          ? 'text-amber-300'
                          : 'text-slate-200'
                  }`}
                >
                  {apiTelemetry?.verificationStatus === 'verified_live'
                    ? 'Verified Live'
                    : apiTelemetry?.verificationStatus === 'invalid_key'
                      ? 'Key Rejected'
                      : apiTelemetry?.verificationStatus === 'rate_limited'
                        ? 'Rate Limited'
                        : apiTelemetry?.verificationStatus === 'placeholder'
                          ? 'Placeholder'
                          : apiTelemetry?.verificationStatus === 'missing'
                            ? 'Not Configured'
                            : 'Ready to Verify'}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                  {apiTelemetry
                    ? `${apiTelemetry.totalRequestsToday} req · ${apiTelemetry.rateLimitHitsToday} 429 · ${apiTelemetry.maskedKey}`
                    : 'Inspect key & live quota'}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('setup')}
                className="px-5 py-4 text-left transition-colors hover:bg-sky-500/[0.04]"
              >
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Bridge &amp; Pacing
                </div>
                <div
                  className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                    bridge.connected ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {bridge.connected ? 'Bridge Live' : 'Offline'}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                  {settings.minDelaySec}–{settings.maxDelaySec}s delay · Speaker:{' '}
                  {settings.voiceSource === 'hud' ? 'HUD' : 'Terminal'}
                </div>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'profiles' && (
          <ProfileMatrix
            profiles={profiles}
            discoveredProfiles={bridge.discoveredProfiles}
            bridgeConnected={bridge.connected}
            isMissionRunning={isMissionRunning}
            onUpdateProfile={(id, patch) =>
              setProfiles((prev) =>
                prev.map((slot) => (slot.id === id ? { ...slot, ...patch } : slot))
              )
            }
            onAddProfile={handleAddProfile}
            onRemoveProfile={handleRemoveProfile}
            onSyncFromLaptop={handleSyncFromLaptop}
          />
        )}

        {activeTab === 'queue' && (
          <SearchQueuePanel
            profiles={profiles}
            topicFocus={settings.topicFocus}
            isGenerating={isGeneratingQueries}
            isMissionRunning={isMissionRunning}
            onChangeTopicFocus={(topicFocus) =>
              setSettings((prev) => ({ ...prev, topicFocus }))
            }
            onGenerateQueries={handleGenerateQueries}
            onUpdateProfileQueries={(profileId, queries) =>
              setProfiles((prev) =>
                prev.map((slot) =>
                  slot.id === profileId ? { ...slot, queries } : slot
                )
              )
            }
          />
        )}

        {activeTab === 'inspector' && (
          <InspectorPanel
            profiles={profiles}
            bridge={bridge}
            report={auditReport}
            isAuditing={isAuditing}
            isCapturingEye={isCapturingEye}
            liveEyeResult={liveEyeResult}
            apiTelemetry={apiTelemetry}
            isVerifyingApi={isVerifyingApi}
            appliedFixes={appliedFixes}
            applyingFix={applyingFix}
            onRunAudit={() => runMissionAudit(false)}
            onCaptureLiveEye={handleCaptureLiveEye}
            onApplyFix={(action) => handleApplyAuditFix(action, false)}
            onApplyAllFixes={handleApplyAllFixes}
            onVerifyApi={() => handleVerifyApi(false)}
            onRefreshTelemetry={refreshApiTelemetry}
          />
        )}

        {activeTab === 'setup' && (
          <LocalSetupPanel
            bridge={bridge}
            settings={settings}
            onUpdateSettings={(patch) =>
              setSettings((prev) => ({ ...prev, ...patch }))
            }
            onProbeBridge={() => probeBridge(false)}
            onDownloadZip={handleDownloadZip}
          />
        )}
      </main>
    </div>
  );
}
