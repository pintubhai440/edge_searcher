export type ProfileStatus =
  | 'idle'
  | 'running'
  | 'waiting_doubt'
  | 'completed'
  | 'skipped'
  | 'error';

export interface EdgeProfileSlot {
  id: number;
  profileDir: string;
  displayName: string;
  emailHint: string;
  enabled: boolean;
  targetSearches: number;
  completedSearches: number;
  claimedPoints: number;
  status: ProfileStatus;
  queries: string[];
  searchBoxCount?: number;
  urlFallbackCount?: number;
  aiModeCount?: number;
  coinsBefore?: number | null;
  coinsAfter?: number | null;
  searchMeter?: string;
  coinsVerified?: boolean | null;
  lastNote?: string;
}

export type ReactorState =
  | 'standby'
  | 'thinking'
  | 'speaking'
  | 'running'
  | 'doubt'
  | 'completed';

export interface DoubtPrompt {
  id: string;
  profileId: number;
  profileName: string;
  question: string;
  spokenQuestion?: string;
  reason: 'edge_locked' | 'login_required' | 'captcha' | 'unexpected_page' | 'user_confirmation' | 'slow_internet';
  options: Array<{
    action: 'continue' | 'close_edge_and_continue' | 'skip_profile' | 'retry' | 'abort';
    label: string;
  }>;
  createdAt: string;
}

export interface JarvisMessage {
  id: string;
  sender: 'jarvis' | 'user' | 'system';
  text: string;
  timestamp: string;
  kind?: 'info' | 'doubt' | 'success' | 'warning';
}

export interface MissionSettings {
  minDelaySec: number;
  maxDelaySec: number;
  checkRewardsDashboard: boolean;
  autoClaimPoints: boolean;
  clickFirstResult: boolean;
  voiceLanguage: 'hi-IN' | 'en-GB' | 'en-IN';
  voiceEnabled: boolean;
  voiceSource: 'hud' | 'terminal';
  topicFocus: string;
}

export interface AuditEvent {
  time: string;
  profileId?: number;
  profileName?: string;
  type: string;
  detail: string;
  url?: string;
}

export interface AuditFinding {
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
}

export interface ProfileAuditVerdict {
  profileId: number;
  profileName: string;
  completionText: string;
  verifiedOk: boolean;
  issueSummary: string;
}

export interface MissionAuditReport {
  generatedAt: string;
  overallStatus: 'verified_clean' | 'needs_attention' | 'mistakes_found';
  headline: string;
  spokenSummary: string;
  profileVerdicts: ProfileAuditVerdict[];
  findings: AuditFinding[];
}

export interface EvidenceFrame {
  profileId: number;
  profileName: string;
  label: string;
  capturedAt: string;
  pageUrl?: string;
  dataUrl: string;
}

export interface SavedCheckpointSummary {
  hasResumable: boolean;
  totalCompletedSearches: number;
  totalTargetSearches: number;
  nextProfileName: string;
  nextSearchIndex: number;
  updatedAt: string;
}

export interface PendingVisionRequest {
  id: string;
  imageBase64: string;
  mimeType: 'image/png' | 'image/jpeg';
  goal:
    | 'find_search_box'
    | 'read_rewards'
    | 'inspect_live'
    | 'find_rewards_badge'
    | 'claim_rewards'
    | 'find_keep_earning';
}

export interface LiveAiCheckIn {
  stage: string;
  status: 'verifying' | 'confirmed' | 'healing' | 'idle';
  profileName: string;
  coins: number | null;
  searchProgress: string;
  keepEarningProgress: string;
  activeCard: string;
  verifier: string;
  confidence: number;
  lastInsight: string;
  updatedAt: string;
}

export interface LiveAiCheckInEvent {
  time: string;
  stage: string;
  status: 'verifying' | 'confirmed' | 'healing' | 'idle';
  profileName: string;
  insight: string;
  confidence: number;
}

export interface BridgeStatus {
  connected: boolean;
  checking: boolean;
  agentRunning: boolean;
  missionState: 'idle' | 'running' | 'paused_user' | 'paused_doubt' | 'completed' | 'aborted';
  activeProfileIndex: number | null;
  activeQuery: string | null;
  doubt: DoubtPrompt | null;
  pendingVisionRequest?: PendingVisionRequest | null;
  aiCheckIn?: LiveAiCheckIn | null;
  aiCheckInHistory?: LiveAiCheckInEvent[];
  discoveredProfiles: Array<{
    profileDir: string;
    displayName: string;
    emailHint: string;
  }>;
  savedCheckpoint?: SavedCheckpointSummary | null;
  evidenceFrames?: EvidenceFrame[];
  auditEvents?: AuditEvent[];
  logs?: Array<{
    time: string;
    text: string;
  }>;
  lastHeartbeat: string | null;
  error: string | null;
}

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
