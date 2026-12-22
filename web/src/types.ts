export interface CategoryItem {
  slug: string;
  name: string;
  color: string;
  icon: string;
  description: string;
  auto_rules: string[];
  sort_order: number;
}

export interface MemoryCategoryMeta {
  key: string;
  label: string;
  color: string;
}

export interface ThreadItem {
  id: string;
  kind: 'main' | 'sub';
  parent_thread_id: string | null;
  title: string;
  goal: string;
  category: string;
  status: 'idle' | 'queued' | 'running' | 'waiting_user' | 'review' | 'done' | 'archived';
  priority: 'P0' | 'P1' | 'P2';
  tags: string[];
  provider: string;
  model: string;
  effort: string;
  enabled_skills?: string[];
  external_session_id: string;
  fold_summary: string;
  working_dir: string;
  target_host?: string;
  account_slot?: string;
  depends_on?: string[];
  handoff_payload?: {
    pending_prompt?: string;
    pass_deliverable?: boolean;
    handed_off_at?: string;
    received_from?: string[];
  } | null;
  worktree_path?: string;
  worktree_branch?: string;
  base_repo_dir?: string;
  forked_from_thread_id?: string | null;
  forked_from_message_id?: string | null;
  pinned: boolean;
  unread_count: number;
  token_in: number;
  token_out: number;
  token_saved: number;
  message_count: number;
  summary_count: number;
  memory_count: number;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
}

export interface MessageAction {
  type: string;
  is_new?: boolean;
  subthread_id?: string;
  thread_id?: string;
  title?: string;
  slug?: string;
  name?: string;
  color?: string;
  category?: string;
  priority?: string;
  provider?: string;
  model?: string;
  difficulty?: 'simple' | 'medium' | 'complex';
  difficulty_label?: string;
  routing_mode?: 'auto_difficulty' | 'fixed';
  routing_source?: string;
  routing_reason?: string;
  recommended_provider?: string;
  recommended_model?: string;
  prompt?: string;
  memory_id?: string;
  supersedes_id?: string | null;
  block_key?: string;
  label?: string;
  summary?: string;
  status?: string;
  error?: string;
}

export interface ClarificationOption {
  id: string;
  kind: 'continue_subthread' | 'new_subthread' | 'direct_main' | 'custom';
  label: string;
  description?: string;
  thread_id?: string;
  thread_title?: string;
  thread_status?: string;
  message_count?: number;
  updated_at?: string;
  category?: string;
  category_name?: string;
  category_color?: string;
  match_reason?: string;
  recommended?: boolean;
  followup_prompt?: string;
}

export interface ClarificationResolved {
  option_id: string;
  kind: string;
  label: string;
  thread_id?: string;
  custom_text?: string;
  resolved_at: string;
}

export interface ClarificationPayload {
  question: string;
  reason?: string;
  original_prompt?: string;
  allow_custom?: boolean;
  source?: 'model' | 'guardrail';
  options: ClarificationOption[];
  resolved?: ClarificationResolved | null;
}

export interface ResolveClarificationInput {
  message_id: string;
  option_id?: string;
  kind?: string;
  thread_id?: string;
  label?: string;
  followup_prompt?: string;
  custom_text?: string;
  provider?: string;
  model?: string;
}

export interface MessageItem {
  id: string;
  thread_id: string;
  seq: number;
  role: 'user' | 'assistant' | 'system' | 'tool' | 'fold' | 'dispatch';
  content: string;
  thinking: string;
  meta: {
    run_id?: string;
    reply_to_message_id?: string;
    prompt_preview?: string;
    provider?: string;
    model?: string;
    usage?: Record<string, number>;
    actions?: MessageAction[];
    tool_steps?: Array<{
      step_index?: number;
      name: string;
      state: string;
      error?: string;
      output_preview?: string;
    }>;
    loaded_skills?: Array<{
      id: string;
      name: string;
      reason: string;
      sources: string[];
    }>;
    yolo_brief?: string;
    is_completion_report?: boolean;
    media?: DeliverableMediaItem[];
    deliverable?: DeliverablePayload;
    quality_gate?: QualityGateReport;
    git_diff?: GitDiffSummary;
    yolo_artifacts?: Array<{
      tier?: 'final' | 'process';
      title: string;
      kind: string;
      language?: string;
      content: string;
      media?: DeliverableMediaItem[];
    }>;
    clarification?: ClarificationPayload;
    clarification_confirmed?: boolean;
    from_thread_id?: string;
    from_thread_title?: string;
    from_category?: string;
    from_category_name?: string;
    from_provider?: string;
    from_model?: string;
    recalled_evidence?: boolean;
    error?: boolean;
    systemBoot?: boolean;
    dispatchedFromMain?: boolean;
  };
  token_estimate: number;
  compacted_into_summary_id: string | null;
  created_at: string;
}

export interface CoreMemoryBlock {
  block_key: string;
  label: string;
  description: string;
  content: string;
  char_limit: number;
  editable_by_agent: boolean;
  updated_by: string;
  updated_at: string;
  token_estimate: number;
}

export interface MemoryItem {
  id: string;
  category: string;
  domain: string;
  title: string;
  content: string;
  tags: string[];
  status: 'active' | 'superseded' | 'archived';
  supersedes_id: string | null;
  superseded_by_id: string | null;
  confidence: number;
  pinned: boolean;
  source_thread_id: string | null;
  source_message_ids: string[];
  source_summary_id: string | null;
  access_count: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SummaryNode {
  id: string;
  thread_id: string;
  depth: number;
  title: string;
  content: string;
  category: string;
  keywords: string[];
  token_estimate: number;
  source_token_total: number;
  compression_pct: number;
  earliest_at: string;
  latest_at: string;
  child_count: number;
  created_at: string;
}

export interface DagEdge {
  parent_summary_id: string;
  child_summary_id: string;
  ordinal: number;
}

export interface DagOverview {
  summaries: SummaryNode[];
  edges: DagEdge[];
  stats: {
    total_messages: number;
    total_raw_tokens: number;
    compacted_messages: number;
    summary_nodes: number;
    max_depth: number;
  };
}

export interface ContextMetrics {
  budgetTokens: number;
  activeTokens: number;
  fillRatio: number;
  coreTokens: number;
  sharedIndexTokens: number;
  rosterTokens: number;
  dagTokens: number;
  tailTokens: number;
  rawHistoryTokens: number;
  rawMessageCount: number;
  frontierSummaryCount: number;
  savedTokens: number;
  compressionPct: number;
}

export interface CollabEvent {
  id: number;
  event_type: string;
  source_thread_id: string | null;
  target_thread_id: string | null;
  entity_id: string | null;
  summary: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  channel: string;
  installed: boolean;
  authenticated: boolean;
  binary: string | null;
  version: string | null;
  status_text: string;
  login_command: string | null;
  catalog_source?: 'cli' | 'cache' | 'builtin';
  catalog_updated_at?: string | null;
  models: string[];
  default_model: string;
}

export interface ProvidersStatus {
  checked_at: string;
  providers: ProviderInfo[];
}

export interface AppSettings {
  theme: {
    mode: 'light' | 'dark' | 'system';
    palette: 'obsidian' | 'warm';
    accent: 'follow' | 'cobalt' | 'iris' | 'amber' | 'mono';
    motionLevel: 'ultra' | 'standard' | 'subtle' | 'off' | 'balanced' | 'calm';
    perfMode?: 'balanced' | 'performance';
    ambientEnabled: boolean;
    rippleEnabled: boolean;
    horizonAuraEnabled: boolean;
    prismRimEnabled: boolean;
    smoothCaretEnabled?: boolean;
    animationsPaused: boolean;
  };
  providers: {
    defaultMainProvider: string;
    defaultMainModel: string;
    defaultSubProvider: string;
    defaultSubModel: string;
    agyPermissionMode?: 'sandbox' | 'auto' | 'accept-edits' | 'default';
    defaultCodexModel: string;
    codexReasoningEffort: string;
    codexSandboxMode: string;
    defaultClaudeModel?: string;
    claudePermissionMode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan';
    autoFailoverOnQuota?: boolean;
    quotaFailoverThresholdPct?: number;
    failoverChain?: string[];
    openaiCompatBaseUrl: string;
    openaiCompatApiKey?: string;
    openaiCompatKeyConfigured?: boolean;
    openaiCompatModel: string;
  };
  worktree?: {
    rootDir?: string;
    autoSymlinkDirs?: string[];
    runSetupScript?: boolean;
    cleanupPolicy?: {
      removeMerged?: boolean;
      maxAgeDays?: number;
      keepWhenUntracked?: boolean;
    };
  };
  extensions?: {
    activeThemePack?: string;
    videoWallpaperOpacity?: number;
    enabledWidgets?: string[];
    approvedFingerprints?: Record<string, string>;
  };
  skills?: {
    autoInjectMatched: boolean;
    disabledSkillIds: string[];
    pinnedSkillIds: string[];
  };
  yolo?: {
    enabled: boolean;
    briefMaxChars?: number;
    showTerminalCard?: boolean;
    showThinkingRibbon?: boolean;
    autoRouteArtifacts?: boolean;
  };
  orchestration?: {
    enabled?: boolean;
    subAgentModelMode?: 'auto_difficulty' | 'fixed';
    subAgentProvider?: string;
    subAgentModel?: string;
    difficultyPreset?: 'balanced' | 'speed' | 'quality' | 'hybrid';
    nonBlockingMain?: boolean;
    maxMainConcurrency?: number;
    fastRouterMode?: boolean;
    fastRouterModel?: string;
    autoWorktreeForParallelCode?: boolean;
    enablePreDeliverGate?: boolean;
    preDeliverSelfHeal?: boolean;
  };
  desktop?: {
    minimizeToTray?: boolean;
    notifyOnDeliverable?: boolean;
    decoupledDaemon?: boolean;
    keepDaemonOnClose?: boolean;
  };
  remote?: {
    enabled: boolean;
    allowTerminalExec?: boolean;
    customBaseUrl?: string;
  };
  lcm: {
    freshTailCount: number;
    leafChunkSize: number;
    condenseFanout: number;
    contextBudgetTokens: number;
    autoCompactAfterTurns: boolean;
  };
  sleepTime: {
    enabled: boolean;
    intervalSeconds: number;
    autoReclassifySubthreads: boolean;
    autoExtractMemories: boolean;
    llmConsolidation?: boolean;
    autoDistillSkills?: boolean;
    hybridVectorRecall?: boolean;
    embeddingBaseUrl?: string;
    embeddingModel?: string;
  };
}

export interface SkillRootInfo {
  id: string;
  label: string;
  short_label: string;
  color: string;
  dir: string;
  exists: boolean;
  count: number;
}

export interface SkillSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  path: string;
  real_path: string;
  dir: string;
  sources: string[];
  source_labels: string[];
  paths: string[];
  plugin_name: string | null;
  companions: string[];
  char_count: number;
  updated_at: string;
  enabled: boolean;
  pinned: boolean;
}

export interface SkillDetail extends SkillSummary {
  content: string;
  files: string[];
}

export interface SkillsCatalog {
  scanned_at: string;
  roots: SkillRootInfo[];
  total: number;
  enabled_count: number;
  pinned_count: number;
  auto_inject_matched: boolean;
  skills: SkillSummary[];
}

export interface ActiveRunDetail {
  run_id: string;
  thread_id: string;
  thread_title: string;
  thread_kind: 'main' | 'sub';
  category: string;
  provider: string;
  model: string;
  prompt_preview?: string;
  user_message_id?: string | null;
  started_at: number;
  stage: string;
  visible_chars: number;
  thinking_chars: number;
  tool_steps: Array<{
    step_index?: number;
    provider?: string;
    name: string;
    is_subagent?: boolean;
    subagent_role?: string;
    subagent_type?: string;
    command?: string;
    state?: string;
    output_preview?: string;
    error?: string;
    duration_seconds?: number;
    ts?: string;
  }>;
}

export interface QueuedTurnItem {
  queue_id: string;
  thread_id: string;
  thread_title: string;
  thread_kind: 'main' | 'sub';
  category: string;
  prompt_preview: string;
  content: string;
  queue_mode: 'parallel' | 'queue';
  enqueued_at: number;
  position: number;
}

export interface BootstrapPayload {
  version?: string;
  threads: ThreadItem[];
  categories: CategoryItem[];
  memory_categories: MemoryCategoryMeta[];
  core_blocks: CoreMemoryBlock[];
  memories: MemoryItem[];
  dag: DagOverview;
  events: CollabEvent[];
  settings: AppSettings;
  providers: ProvidersStatus;
  skills_catalog?: SkillsCatalog;
  skill_drafts?: SkillDraftItem[];
  active_runs: string[];
  active_run_details?: ActiveRunDetail[];
  pending_queues?: QueuedTurnItem[];
  deliverables?: DeliverablePayload[];
  needs_you?: NeedsYouInbox;
  automations?: AutomationItem[];
  hosts?: ComputeHostItem[];
  extensions?: ExtensionsCatalog;
  pty_sessions?: PtySessionItem[];
  daemon?: DaemonStatusInfo;
  sleep_time: {
    running: boolean;
    last: Record<string, unknown> | null;
  };
  main_context_metrics: ContextMetrics | null;
}

export interface QuotaItem {
  group: string;
  window: string;
  remaining_pct: number | null;
  remaining_text: string;
  reset_at: string | null;
}

export interface QuotaWindowSlot {
  pct: number;
  text: string;
  reset_at: string | null;
}

export interface QuotaChannelSummary {
  id: string;
  provider: 'antigravity' | 'codex' | string;
  label: string;
  short_label: string;
  sublabel: string;
  five_hour: QuotaWindowSlot | null;
  weekly: QuotaWindowSlot | null;
}

export interface QuotaStatus {
  checked_at: string;
  agy_quotas: QuotaItem[];
  agy_error: string | null;
  codex_quotas?: QuotaItem[];
  codex_plan?: string | null;
  codex_error?: string | null;
  channels?: QuotaChannelSummary[];
  local_stats?: {
    total_messages: number;
    total_tokens_est: number;
    total_summaries: number;
    active_memories: number;
    sub_threads: number;
  };
}

export interface DeliverableMediaItem {
  kind: 'gif' | 'image' | 'svg' | 'video' | 'html' | 'pdf';
  title: string;
  path: string;
  url: string;
  size_bytes?: number;
  ext?: string;
}

export interface QualityGateCheck {
  id: string;
  label: string;
  passed: boolean;
  severity: 'error' | 'warn' | 'info';
  detail?: string;
  repaired?: boolean;
}

export interface QualityGateReport {
  passed: boolean;
  score: number;
  needsSelfHeal?: boolean;
  repairReason?: string;
  checks: QualityGateCheck[];
  verified_at: string;
}

export interface GitDiffFile {
  path: string;
  insertions: number;
  deletions: number;
}

export interface GitDiffSummary {
  has_changes: boolean;
  branch?: string;
  worktree_path?: string;
  base_repo_dir?: string;
  changed_files?: GitDiffFile[];
  total_insertions?: number;
  total_deletions?: number;
  diff_excerpt?: string;
  stat_text?: string;
}

export interface SkillDraftItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  content: string;
  source_thread_ids: string[];
  status: 'draft' | 'approved' | 'rejected';
  created_at: string;
  updated_at: string;
}

export interface ThreadCheckpointItem {
  id: string;
  thread_id: string;
  message_id: string | null;
  seq: number;
  label: string;
  git_commit?: string;
  worktree_path?: string;
  snapshot?: Record<string, unknown>;
  created_at: string;
}

export interface DeliverablePayload {
  id: string;
  tier?: 'final' | 'process';
  kind?: string;
  title: string;
  summary?: string;
  content: string;
  media?: DeliverableMediaItem[];
  quality_gate?: QualityGateReport | null;
  git_diff?: GitDiffSummary | null;
  trace?: TaskTraceItem | null;
  registered?: boolean;
  source?: string;
  supersedes_thread_deliverable?: boolean;
  thread_id?: string;
  thread_title?: string;
  category?: string;
  category_name?: string;
  provider?: string;
  model?: string;
  created_at: string;
}

export interface YoloArtifactCard {
  id: string;
  tier: 'final' | 'process';
  kind: 'deliverable' | 'response' | 'code' | 'report' | 'plan' | 'fold' | 'memory' | 'dispatch';
  title: string;
  summary?: string;
  content: string;
  language?: string;
  provider?: string;
  model?: string;
  threadId?: string;
  threadTitle?: string;
  category?: string;
  categoryName?: string;
  media?: DeliverableMediaItem[];
  qualityGate?: QualityGateReport | null;
  gitDiff?: GitDiffSummary | null;
  trace?: TaskTraceItem | null;
  registered?: boolean;
  createdAt: string;
  isNew?: boolean;
}

export interface RuntimeToolLogEntry {
  id: string;
  threadId: string;
  threadTitle: string;
  provider: string;
  model: string;
  name: string;
  isSubagent?: boolean;
  subagentRole?: string;
  subagentType?: string;
  command: string;
  state: string;
  outputPreview: string;
  error: string;
  durationSec?: number;
  ts: string;
}

export interface StreamOverlayState {
  runId: string;
  threadId: string;
  visibleText: string;
  thinkingText: string;
  promptPreview?: string;
  provider?: string;
  model?: string;
  stage?: string;
  startedAt?: number;
}

export interface RemoteDeviceItem {
  id: string;
  name: string;
  user_agent?: string;
  token_prefix: string;
  tailscale_user: string;
  last_ip?: string;
  created_at?: string;
  last_seen_at: string;
}

export interface RemotePairingSession {
  code: string;
  created_at: string;
  expires_at: string;
  remaining_seconds: number;
  base_url: string;
  mobile_url: string;
  pair_url: string;
}

export interface TailscaleRemoteStatus {
  installed: boolean;
  running: boolean;
  host_name: string;
  dns_name: string;
  tailscale_ips: string[];
  tailscale_ipv4?: string;
  https_capable: boolean;
  funnel_capable?: boolean;
  serve_active: boolean;
  funnel_active?: boolean;
  access_mode?: 'funnel' | 'serve' | 'off';
  serve_url: string;
  https_url?: string;
  fallback_http_url: string;
  recommended_base_url: string;
  peers_count: number;
  operator_cmd: string;
  manual_serve_cmd: string;
  manual_funnel_cmd?: string;
  status_text: string;
}

export interface VpsTunnelStatus {
  configured: boolean;
  active: boolean;
  service_state: string;
  domain: string;
  url: string;
  vps_host: string;
  remote_port: number;
  service_name: string;
  status_text: string;
}

export interface RemoteSessionInfo {
  is_remote: boolean;
  authenticated: boolean;
  remote_enabled: boolean;
  allow_terminal: boolean;
  host_name: string;
  device: RemoteDeviceItem | null;
}

export interface AndroidApkInfo {
  available: boolean;
  filename: string;
  size_bytes: number;
  updated_at: string;
  download_path: string;
}

export interface RemoteAdminStatus {
  remote: {
    enabled: boolean;
    allowTerminalExec?: boolean;
    customBaseUrl?: string;
  };
  tailscale: TailscaleRemoteStatus;
  vps?: VpsTunnelStatus;
  apk?: AndroidApkInfo;
  preferred_base_url?: string;
  devices: RemoteDeviceItem[];
  active_pairing: RemotePairingSession | null;
  port: number;
}

// ============================================================================
// Corda 2.0 Types (Daemon, Worktree Cleanup, Review Annotations, Design Picker,
// Needs-You Inbox, Automations, PTY Host, SSH Compute Hosts, Traces & Extensions)
// ============================================================================

export interface DaemonStatusInfo {
  ok?: boolean;
  version?: string;
  pid: number;
  standalone: boolean;
  host?: string;
  port?: number;
  started_at: string;
  uptime_sec: number;
  rss_mb: number;
  active_runs?: number;
  pty_sessions?: number;
}

export interface ReviewAnnotationItem {
  id: string;
  thread_id: string;
  deliverable_id: string;
  target_type: 'diff' | 'markdown';
  file_path: string;
  line_number: number;
  line_text: string;
  comment: string;
  status: 'open' | 'sent' | 'resolved';
  created_at: string;
  sent_at?: string | null;
}

export interface DesignPickPayload {
  selector: string;
  tagName: string;
  id: string;
  className: string;
  textPreview: string;
  outerHtml: string;
  rect: { x: number; y: number; width: number; height: number };
  styles: Record<string, string>;
}

export interface NeedsYouItem {
  id: string;
  task_id?: string;
  workflow_id?: string;
  attempt_id?: string;
  can_retry?: boolean;
  kind: 'task_review' | 'clarification' | 'pty_input' | 'worktree_merge' | 'skill_draft' | 'review_annotations';
  priority: 'high' | 'medium' | 'low';
  title: string;
  subtitle: string;
  thread_id?: string;
  message_id?: string;
  pty_id?: string;
  draft_id?: string;
  slug?: string;
  branch?: string;
  count?: number;
  diff_stats?: { files: number; insertions: number; deletions: number };
  payload?: ClarificationPayload;
  created_at: string;
}

export interface ExecutionAttempt {
  id: string;
  attempt_no: number;
  status: string;
  detail: string;
  provider: string;
  model: string;
  host: string;
  started_at: string;
  finished_at: string | null;
  result_message_id: string | null;
}

export interface ExecutionTask {
  id: string;
  workflow_id: string;
  thread_id: string;
  parent_task_id: string | null;
  title: string;
  thread_title: string;
  status: string;
  active_attempt_id: string | null;
  note?: string;
  acknowledged_at: string | null;
  can_retry: boolean;
  can_resume?: boolean;
  created_at: string;
  updated_at: string;
  dependencies: Record<string, string | null>;
  attempts: ExecutionAttempt[];
}

export interface NeedsYouInbox {
  total: number;
  high_count: number;
  items: NeedsYouItem[];
  checked_at: string;
}

export interface AutomationItem {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger_type: 'cron' | 'interval' | 'webhook';
  schedule_expr: string;
  interval_minutes: number;
  webhook_secret: string;
  target_category: string;
  target_thread_id: string;
  target_host: string;
  prompt: string;
  provider: string;
  model: string;
  last_run_at: string | null;
  next_run_at: string | null;
  run_count: number;
  last_status: string;
  last_error: string;
  created_at: string;
  updated_at: string;
}

export interface AutomationRunItem {
  id: string;
  automation_id: string;
  thread_id: string;
  trigger_source: string;
  status: string;
  summary: string;
  error: string;
  started_at: string;
  finished_at: string | null;
}

export interface PtySessionItem {
  id: string;
  thread_id: string;
  title: string;
  command: string;
  cwd: string;
  cols: number;
  rows: number;
  status: 'running' | 'needs_input' | 'idle' | 'exited';
  exit_code: number | null;
  pid: number | null;
  last_prompt_line: string;
  created_at: string;
  updated_at: string;
  scrollback_bytes: number;
  scrollback?: string;
  tail?: string;
}

export interface HostGpuInfo {
  name: string;
  util_pct: number;
  mem_used_mb: number;
  mem_total_mb: number;
  temp_c: number;
}

export interface HostTelemetry {
  id: string;
  reachable: boolean;
  hostname: string;
  platform: string;
  cpu_cores?: number;
  load_1m?: number;
  load_5m?: number;
  mem_used_mb?: number;
  mem_total_mb?: number;
  mem_pct?: number;
  disk?: { total_gb: number; used_gb: number; avail_gb: number; used_pct: number } | null;
  gpus?: HostGpuInfo[];
  clis?: string[];
  daemon_rss_mb?: number;
  daemon_uptime_sec?: number;
  error?: string;
  checked_at: string;
}

export interface ComputeHostItem {
  id: string;
  name: string;
  ssh_alias: string;
  hostname: string;
  ssh_user: string;
  port: number;
  identity_file?: string;
  remote_workdir: string;
  tags: string[];
  source: 'local' | 'registered' | 'ssh_config';
  last_probe: HostTelemetry | null;
}

export interface TaskTraceItem {
  id: string;
  run_id: string;
  thread_id: string;
  provider: string;
  model: string;
  target_host: string;
  failover_from: string;
  duration_ms: number;
  tool_count: number;
  token_in: number;
  token_out: number;
  memory_hits: number;
  status: string;
  error: string;
  created_at: string;
}

export interface ThemePackItem {
  id: string;
  name: string;
  tier: 'data' | 'sandboxed-ui' | 'trusted-worker';
  kind: 'theme-pack';
  builtin: boolean;
  description: string;
  mode_hint: 'dark' | 'light';
  preview_gradient: string;
  css_tokens: Record<string, string>;
  video_url: string;
  active: boolean;
  approved: boolean;
  fingerprint?: string;
}

export interface SandboxWidgetItem {
  id: string;
  name: string;
  tier: 'data' | 'sandboxed-ui' | 'trusted-worker';
  kind: 'widget';
  builtin: boolean;
  description: string;
  enabled: boolean;
  approved: boolean;
  needs_approval: boolean;
  fingerprint?: string;
}

export interface ExtensionsCatalog {
  extensions_dir: string;
  active_theme_pack: string;
  video_wallpaper_opacity: number;
  theme_packs: ThemePackItem[];
  widgets: SandboxWidgetItem[];
}

export interface WorktreeCleanupCandidate {
  thread_id: string;
  title: string;
  worktree_path: string;
  branch: string;
  base_repo_dir?: string;
  reason: string;
  reason_label: string;
  age_days?: number;
}

export interface WorktreeCleanupPreview {
  policy: { removeMerged: boolean; maxAgeDays: number; keepWhenUntracked: boolean };
  root_dir: string;
  total: number;
  removable_count: number;
  kept_count: number;
  candidates: WorktreeCleanupCandidate[];
  kept: WorktreeCleanupCandidate[];
}

export interface HostTelemetrySnapshot {
  host: HostTelemetry;
  active_runs: number;
  sub_threads: number;
  needs_you: number;
  nodes: Array<{ id: string; title: string; running: boolean; status: string }>;
}

export type ExternalAgentSourceId = 'antigravity' | 'codex' | 'claude' | 'cursor' | 'file';

export interface ExternalAgentSourceMeta {
  id: ExternalAgentSourceId;
  label: string;
  badge: string;
  color: string;
  defaultProvider: string;
  description: string;
  count: number;
}

export interface ExternalConversationPreview {
  source: Exclude<ExternalAgentSourceId, 'file'>;
  source_label: string;
  source_badge: string;
  source_color: string;
  external_id: string;
  file_path?: string;
  title: string;
  preview: string;
  cwd: string;
  model: string;
  message_count: number;
  created_at: string;
  updated_at: string;
  suggested_category: string;
  already_imported: boolean;
  corda_thread_id: string;
  imported_message_count: number;
}

export interface DiscoverImportsResponse {
  sources: ExternalAgentSourceMeta[];
  counts: Record<string, number>;
  total: number;
  items: ExternalConversationPreview[];
}

export interface ImportRunResultItem {
  ok: boolean;
  source: string;
  external_id: string;
  is_new?: boolean;
  thread?: ThreadItem;
  inserted_messages?: number;
  total_messages?: number;
  memory_id?: string | null;
  error?: string;
}

export interface ImportRunResponse {
  ok: boolean;
  imported_count: number;
  failed_count: number;
  total_inserted_messages: number;
  results: ImportRunResultItem[];
  error?: string;
}
