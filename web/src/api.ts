import type {
  AppSettings,
  AutomationItem,
  AutomationRunItem,
  BootstrapPayload,
  CategoryItem,
  ComputeHostItem,
  ContextMetrics,
  CoreMemoryBlock,
  DaemonStatusInfo,
  DagOverview,
  DeliverablePayload,
  DiscoverImportsResponse,
  ExtensionsCatalog,
  GitDiffSummary,
  HostTelemetry,
  HostTelemetrySnapshot,
  ImportRunResponse,
  MemoryItem,
  MessageItem,
  NeedsYouInbox,
  ExecutionTask,
  ProvidersStatus,
  PtySessionItem,
  QuotaStatus,
  RemoteAdminStatus,
  RemoteDeviceItem,
  RemotePairingSession,
  RemoteSessionInfo,
  ResolveClarificationInput,
  ReviewAnnotationItem,
  SkillDetail,
  SkillDraftItem,
  SkillsCatalog,
  SkillSummary,
  TailscaleRemoteStatus,
  TaskTraceItem,
  ThreadCheckpointItem,
  ThreadItem,
  VpsTunnelStatus,
  WorktreeCleanupPreview,
} from './types';

import { isNativeMobileApp, resolveApiUrl } from './mobile/nativeRuntime';

const REMOTE_TOKEN_KEY = 'corda-remote-device-token';

export function readCordaToken(): string {
  if (typeof document === 'undefined') return '';
  const meta = document.querySelector('meta[name="corda-token"]');
  return meta?.getAttribute('content') || '';
}

export function isRemoteHtmlMode(): boolean {
  if (typeof document === 'undefined') return false;
  if (isNativeMobileApp()) return true;
  return document.querySelector('meta[name="corda-remote-mode"]')?.getAttribute('content') === '1';
}

export function getRemoteDeviceToken(): string {
  try {
    return localStorage.getItem(REMOTE_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setRemoteDeviceToken(token: string): void {
  try {
    localStorage.setItem(REMOTE_TOKEN_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearRemoteDeviceToken(): void {
  try {
    localStorage.removeItem(REMOTE_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export interface ApiError extends Error {
  status?: number;
  code?: string;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const localToken = readCordaToken();
  const remoteToken = getRemoteDeviceToken();
  const native = isNativeMobileApp();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(localToken ? { 'X-Corda-Token': localToken } : {}),
    ...(remoteToken ? { Authorization: `Bearer ${remoteToken}` } : {}),
    ...(native ? { 'X-Corda-Client': 'android-native' } : {}),
    ...((init?.headers as Record<string, string>) || {}),
  };
  const targetUrl = resolveApiUrl(path);
  const res = await fetch(targetUrl, {
    ...(native ? {} : { credentials: 'same-origin' as RequestCredentials }),
    ...init,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`) as ApiError;
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data as T;
}

export const api = {
  bootstrap: () => req<BootstrapPayload>('/api/bootstrap'),
  listThreads: (includeArchived = true) =>
    req<{ threads: ThreadItem[] }>(includeArchived ? '/api/threads?includeArchived=1' : '/api/threads?includeArchived=0'),
  refreshProviders: () => req<ProvidersStatus>('/api/providers?refresh=1'),
  updateSettings: (patch: Omit<Partial<AppSettings>, 'providers'> & { providers?: Partial<AppSettings['providers']> }) =>
    req<AppSettings>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),

  listMessages: (threadId: string, opts?: { limit?: number; beforeSeq?: number | null }) => {
    const params = new URLSearchParams();
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.beforeSeq != null) params.set('beforeSeq', String(opts.beforeSeq));
    const qs = params.toString();
    return req<{ messages: MessageItem[]; context: ContextMetrics | null }>(
      `/api/threads/${encodeURIComponent(threadId)}/messages${qs ? `?${qs}` : ''}`
    );
  },
  sendMessage: (
    threadId: string,
    payload: {
      content: string;
      provider?: string;
      model?: string;
      effort?: string;
      orchestration_enabled?: boolean;
      sub_model_mode?: 'auto_difficulty' | 'fixed';
      sub_provider?: string;
      sub_model?: string;
      difficulty_preset?: 'balanced' | 'speed' | 'quality' | 'hybrid';
      auto_fold?: boolean;
      queue_mode?: 'parallel' | 'queue';
    }
  ) =>
    req<{
      accepted: boolean;
      thread_id: string;
      run_id?: string | null;
      queued?: boolean;
      queue_id?: string | null;
      position?: number;
    }>(`/api/threads/${encodeURIComponent(threadId)}/send`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  stopThread: (threadId: string, opts?: { run_id?: string; clear_queue?: boolean }) =>
    req<{ stopped: boolean }>(`/api/threads/${encodeURIComponent(threadId)}/stop`, {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    }),
  cancelQueueItem: (queueId: string) =>
    req<{ cancelled: boolean; queue_id: string; thread_id?: string }>(`/api/queue/${encodeURIComponent(queueId)}`, {
      method: 'DELETE',
    }),
  promoteQueueItem: (queueId: string) =>
    req<{ promoted: boolean; launched_immediately?: boolean; queue_id: string; run_id?: string | null }>(
      `/api/queue/${encodeURIComponent(queueId)}/promote`,
      { method: 'POST' }
    ),
  resolveClarification: (threadId: string, payload: ResolveClarificationInput) =>
    req<{
      accepted?: boolean;
      resolved?: boolean;
      already_resolved?: boolean;
      mode?: string;
      target_thread_id?: string;
      clarification?: unknown;
    }>(`/api/threads/${encodeURIComponent(threadId)}/clarify-resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createSubThread: (payload: {
    title: string;
    goal?: string;
    category?: string;
    priority?: string;
    provider?: string;
    model?: string;
    target_host?: string;
    tags?: string[];
    initial_prompt?: string;
    auto_fold?: boolean;
  }) => req<{ thread: ThreadItem }>('/api/threads', { method: 'POST', body: JSON.stringify(payload) }),
  updateThread: (threadId: string, patch: Partial<ThreadItem>) =>
    req<{ thread: ThreadItem }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteThread: (threadId: string) =>
    req<{ ok: boolean }>(`/api/threads/${encodeURIComponent(threadId)}`, { method: 'DELETE' }),
  foldThread: (threadId: string, summary?: string) =>
    req<{ fold_message: MessageItem; summary: string }>(`/api/threads/${encodeURIComponent(threadId)}/fold`, {
      method: 'POST',
      body: JSON.stringify({ summary }),
    }),
  compactThread: (threadId: string, force = true) =>
    req<{ leaves: unknown[]; condensed: unknown[]; dag: DagOverview }>(
      `/api/threads/${encodeURIComponent(threadId)}/compact`,
      { method: 'POST', body: JSON.stringify({ force }) }
    ),

  updateCoreBlock: (blockKey: string, payload: { content: string; label?: string; description?: string }) =>
    req<{ block: CoreMemoryBlock }>(`/api/core-memory/${encodeURIComponent(blockKey)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listMemories: (opts?: { category?: string; domain?: string; status?: string; q?: string; limit?: number }) => {
    const p = new URLSearchParams();
    if (opts?.category) p.set('category', opts.category);
    if (opts?.domain) p.set('domain', opts.domain);
    if (opts?.status) p.set('status', opts.status);
    if (opts?.q) p.set('q', opts.q);
    if (opts?.limit) p.set('limit', String(opts.limit));
    const qs = p.toString();
    return req<{ memories: MemoryItem[] }>(`/api/memories${qs ? `?${qs}` : ''}`);
  },
  createMemory: (payload: {
    category: string;
    domain?: string;
    title: string;
    content: string;
    tags?: string[];
    supersedes_id?: string | null;
    pinned?: boolean;
    source_thread_id?: string;
  }) => req<{ memory: MemoryItem }>('/api/memories', { method: 'POST', body: JSON.stringify(payload) }),
  updateMemory: (id: string, patch: Partial<MemoryItem>) =>
    req<{ memory: MemoryItem }>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  togglePinMemory: (id: string) =>
    req<{ memory: MemoryItem }>(`/api/memories/${encodeURIComponent(id)}/pin`, { method: 'POST' }),
  archiveMemory: (id: string) =>
    req<{ memory: MemoryItem }>(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getMemoryMarkdown: () => req<{ markdown: string }>('/api/memory-markdown'),

  getDag: (threadId?: string | null) =>
    req<DagOverview>(threadId ? `/api/lcm/dag?threadId=${encodeURIComponent(threadId)}` : '/api/lcm/dag'),
  lcmGrep: (q: string, scope = 'all', threadId?: string) => {
    const params = new URLSearchParams({ q, scope });
    if (threadId) params.set('threadId', threadId);
    return req<{
      query: string;
      memories: MemoryItem[];
      summaries: Array<Record<string, unknown>>;
      messages: Array<MessageItem & { thread_title?: string; thread_category?: string }>;
    }>(`/api/lcm/grep?${params.toString()}`);
  },
  lcmExpand: (summaryId: string) =>
    req<{
      summary: Record<string, unknown>;
      traversed_summaries: Array<Record<string, unknown>>;
      messages: MessageItem[];
    }>(`/api/lcm/expand/${encodeURIComponent(summaryId)}`),

  createCategory: (payload: Partial<CategoryItem>) =>
    req<{ category: CategoryItem }>('/api/categories', { method: 'POST', body: JSON.stringify(payload) }),

  triggerSleepCycle: (force = false) =>
    req<Record<string, unknown>>('/api/sleep-cycle', { method: 'POST', body: JSON.stringify({ force }) }),

  listSkills: (refresh = false) => req<SkillsCatalog>(refresh ? '/api/skills?refresh=1' : '/api/skills'),
  refreshSkills: () => req<SkillsCatalog>('/api/skills/refresh', { method: 'POST' }),
  getSkill: (id: string) => req<{ skill: SkillDetail }>(`/api/skills/${encodeURIComponent(id)}`),
  updateSkill: (id: string, patch: { enabled?: boolean; pinned?: boolean }) =>
    req<{ skill: SkillSummary }>(`/api/skills/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getQuota: (refresh = false) => req<QuotaStatus>(refresh ? '/api/quota?refresh=1' : '/api/quota'),
  execTerminal: (command: string, cwd?: string) =>
    req<{
      command: string;
      cwd: string;
      exit_code: number;
      timed_out: boolean;
      stdout: string;
      stderr: string;
      duration_ms: number;
      ts: string;
    }>('/api/terminal/exec', { method: 'POST', body: JSON.stringify({ command, cwd }) }),

  // P1-B: Git Worktree isolation, Diff, Merge/Discard & Thread Fork / Lossless Rewind
  getThreadDiff: (threadId: string) =>
    req<{ diff: GitDiffSummary; thread: ThreadItem }>(`/api/threads/${encodeURIComponent(threadId)}/diff`),
  enableWorktree: (threadId: string) =>
    req<{ ok: boolean; thread?: ThreadItem; worktree_path?: string; branch?: string; reason?: string }>(
      `/api/threads/${encodeURIComponent(threadId)}/worktree/enable`,
      { method: 'POST' }
    ),
  mergeWorktree: (threadId: string, cleanupAfterMerge = true) =>
    req<{ ok: boolean; merged?: boolean; commit?: string; reason?: string; conflicts?: string[]; warning?: string; cleanup?: { removed_worktree: boolean } }>(
      `/api/threads/${encodeURIComponent(threadId)}/worktree/merge`,
      { method: 'POST', body: JSON.stringify({ cleanup_after_merge: cleanupAfterMerge }) }
    ),
  discardWorktree: (threadId: string) =>
    req<{ ok: boolean; reason?: string }>(
      `/api/threads/${encodeURIComponent(threadId)}/worktree/discard`,
      { method: 'POST' }
    ),
  listCheckpoints: (threadId: string) =>
    req<{ checkpoints: ThreadCheckpointItem[] }>(`/api/threads/${encodeURIComponent(threadId)}/checkpoints`),
  forkThread: (threadId: string, payload?: { up_to_message_id?: string | null; title?: string }) =>
    req<{ thread: ThreadItem; copied_messages: number }>(
      `/api/threads/${encodeURIComponent(threadId)}/fork`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),
  rewindThread: (threadId: string, upToMessageId: string) =>
    req<{ ok: boolean; removed_count: number; checkpoint_id?: string; messages: MessageItem[]; thread: ThreadItem }>(
      `/api/threads/${encodeURIComponent(threadId)}/rewind`,
      { method: 'POST', body: JSON.stringify({ up_to_message_id: upToMessageId }) }
    ),

  // P1-C: Hermes-style Self-Evolving Skill Drafts
  listSkillDrafts: (status?: string) =>
    req<{ drafts: SkillDraftItem[] }>(status ? `/api/skills/drafts?status=${encodeURIComponent(status)}` : '/api/skills/drafts'),
  distillSkill: (threadId?: string) =>
    req<{ draft?: SkillDraftItem | null; drafts?: SkillDraftItem[]; reason?: string }>(
      '/api/skills/distill',
      { method: 'POST', body: JSON.stringify(threadId ? { thread_id: threadId } : {}) }
    ),
  approveSkillDraft: (draftId: string, overrides?: { name?: string; slug?: string; content?: string }) =>
    req<{ ok: boolean; draft: SkillDraftItem; path: string; catalog?: SkillsCatalog }>(
      `/api/skills/drafts/${encodeURIComponent(draftId)}/approve`,
      { method: 'POST', body: JSON.stringify(overrides || {}) }
    ),
  deleteSkillDraft: (draftId: string) =>
    req<{ ok: boolean }>(`/api/skills/drafts/${encodeURIComponent(draftId)}`, { method: 'DELETE' }),

  // Deliverables & Zero-Trust Mobile Remote Access
  listDeliverables: (limit = 24) =>
    req<{ deliverables: DeliverablePayload[] }>(`/api/deliverables?limit=${encodeURIComponent(String(limit))}`),
  getRemoteSession: () => req<RemoteSessionInfo>('/api/remote/session'),
  pairRemoteDevice: (payload: { code: string; device_name?: string }) =>
    req<{ ok: boolean; token: string; device: RemoteDeviceItem; host_name: string }>('/api/remote/pair', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logoutRemoteDevice: () => req<{ ok: boolean }>('/api/remote/logout', { method: 'POST' }),
  getRemoteStatus: () => req<RemoteAdminStatus>('/api/remote/status'),
  createRemotePairingCode: (baseUrl?: string) =>
    req<{ pairing: RemotePairingSession; tailscale: TailscaleRemoteStatus; vps?: VpsTunnelStatus }>('/api/remote/pairing-code', {
      method: 'POST',
      body: JSON.stringify(baseUrl ? { base_url: baseUrl } : {}),
    }),
  revokeRemoteDevice: (deviceId: string) =>
    req<{ ok: boolean; revoked: boolean }>(`/api/remote/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    }),
  revokeAllRemoteDevices: () =>
    req<{ ok: boolean; revoked_count: number }>('/api/remote/devices/revoke-all', { method: 'POST' }),
  enableTailscaleServe: () =>
    req<{ ok: boolean; needs_operator?: boolean; operator_cmd?: string; status: TailscaleRemoteStatus; message?: string; error?: string }>(
      '/api/remote/tailscale/enable',
      { method: 'POST', body: JSON.stringify({ mode: 'serve' }) }
    ),
  enableTailscaleFunnel: () =>
    req<{ ok: boolean; needs_operator?: boolean; operator_cmd?: string; status: TailscaleRemoteStatus; message?: string; error?: string }>(
      '/api/remote/tailscale/funnel',
      { method: 'POST' }
    ),
  disableTailscaleServe: () =>
    req<{ ok: boolean; needs_operator?: boolean; operator_cmd?: string; status: TailscaleRemoteStatus; message?: string; error?: string }>(
      '/api/remote/tailscale/disable',
      { method: 'POST' }
    ),
  enableVpsTunnel: () =>
    req<{ ok: boolean; status: VpsTunnelStatus; message?: string; error?: string }>(
      '/api/remote/vps/enable',
      { method: 'POST' }
    ),
  disableVpsTunnel: () =>
    req<{ ok: boolean; status: VpsTunnelStatus; message?: string; error?: string }>(
      '/api/remote/vps/disable',
      { method: 'POST' }
    ),

  // ============================================================================
  // Corda 2.0 APIs
  // ============================================================================
  getDaemonStatus: () => req<DaemonStatusInfo>('/api/daemon/status'),
  shutdownDaemon: () => req<{ ok: boolean; shutting_down: boolean }>('/api/daemon/shutdown', { method: 'POST' }),
  registerDeliverable: (payload: {
    thread_id?: string;
    title: string;
    summary?: string;
    content?: string;
    files?: string[];
    tier?: 'final' | 'process';
  }) =>
    req<{ ok: boolean; deliverable: DeliverablePayload; rejected_files: Array<{ path: string; reason: string }> }>(
      '/api/deliverables/register',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  previewWorktreeCleanup: () => req<WorktreeCleanupPreview>('/api/worktrees/cleanup/preview'),
  runWorktreeCleanup: (payload?: {
    dry_run?: boolean;
    remove_merged?: boolean;
    max_age_days?: number;
    keep_when_untracked?: boolean;
  }) =>
    req<{ dry_run: boolean; removed_count?: number; kept_count?: number; failed_count?: number } & Partial<WorktreeCleanupPreview>>(
      '/api/worktrees/cleanup/run',
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),

  // Line-Level Review Annotations
  listAnnotations: (opts?: { threadId?: string; deliverableId?: string; status?: string }) => {
    const p = new URLSearchParams();
    if (opts?.threadId) p.set('threadId', opts.threadId);
    if (opts?.deliverableId) p.set('deliverableId', opts.deliverableId);
    if (opts?.status) p.set('status', opts.status);
    const qs = p.toString();
    return req<{ annotations: ReviewAnnotationItem[] }>(`/api/annotations${qs ? `?${qs}` : ''}`);
  },
  createAnnotation: (payload: {
    thread_id: string;
    deliverable_id?: string;
    target_type: 'diff' | 'markdown';
    file_path?: string;
    line_number: number;
    line_text?: string;
    comment: string;
  }) => req<{ annotation: ReviewAnnotationItem }>('/api/annotations', { method: 'POST', body: JSON.stringify(payload) }),
  deleteAnnotation: (id: string) =>
    req<{ ok: boolean; deleted: boolean }>(`/api/annotations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  dispatchAnnotations: (payload: { thread_id: string; deliverable_id?: string; extra_note?: string }) =>
    req<{ ok: boolean; accepted?: boolean; dispatched_count: number; thread_id: string; run_id?: string | null }>(
      '/api/annotations/dispatch',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  // Unified "Needs You" Inbox
  getNeedsYou: () => req<NeedsYouInbox>('/api/needs-you'),
  listExecutions: (workflowId?: string) =>
    req<{ tasks: ExecutionTask[] }>(workflowId
      ? `/api/executions?workflowId=${encodeURIComponent(workflowId)}&limit=200` : '/api/executions'),
  executionAction: (id: string, attempt: string, action: 'retry' | 'resume' | 'acknowledge') =>
    req<{ ok?: boolean; accepted?: boolean; run_id?: string }>(
      `/api/executions/${encodeURIComponent(id)}/${action}`,
      { method: 'POST', body: JSON.stringify({ attempt_id: attempt }) }
    ),

  // Scheduled Automations
  listAutomations: () =>
    req<{ automations: AutomationItem[]; recent_runs: AutomationRunItem[] }>('/api/automations'),
  createAutomation: (payload: {
    name: string;
    description?: string;
    trigger_type?: 'cron' | 'interval' | 'webhook';
    schedule_expr?: string;
    interval_minutes?: number;
    target_category?: string;
    target_thread_id?: string;
    target_host?: string;
    prompt: string;
    provider?: string;
    model?: string;
    enabled?: boolean;
  }) => req<{ automation: AutomationItem }>('/api/automations', { method: 'POST', body: JSON.stringify(payload) }),
  updateAutomation: (id: string, patch: Partial<AutomationItem>) =>
    req<{ automation: AutomationItem }>(`/api/automations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteAutomation: (id: string) =>
    req<{ ok: boolean; deleted: boolean }>(`/api/automations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  triggerAutomation: (id: string, extraPrompt = '') =>
    req<{ ok: boolean; accepted?: boolean; run_id?: string; thread_id?: string }>(
      `/api/automations/${encodeURIComponent(id)}/trigger`,
      { method: 'POST', body: JSON.stringify({ trigger: 'manual', extra_prompt: extraPrompt }) }
    ),

  // Reattachable Interactive PTY Sessions
  listPtySessions: (threadId?: string) =>
    req<{ sessions: PtySessionItem[] }>(
      threadId ? `/api/pty/sessions?threadId=${encodeURIComponent(threadId)}` : '/api/pty/sessions'
    ),
  createPtySession: (payload?: {
    thread_id?: string;
    title?: string;
    command?: string;
    cwd?: string;
    cols?: number;
    rows?: number;
  }) => req<{ session: PtySessionItem }>('/api/pty/sessions', { method: 'POST', body: JSON.stringify(payload || {}) }),
  getPtySession: (id: string) => req<{ session: PtySessionItem }>(`/api/pty/sessions/${encodeURIComponent(id)}`),
  writePtyInput: (id: string, data: string, expectedPromptAt?: string) =>
    req<{ ok: boolean; error?: string }>(`/api/pty/sessions/${encodeURIComponent(id)}/input`, {
      method: 'POST',
      body: JSON.stringify({ data, expected_prompt_at: expectedPromptAt }),
    }),
  resizePtySession: (id: string, cols: number, rows: number) =>
    req<{ ok: boolean }>(`/api/pty/sessions/${encodeURIComponent(id)}/resize`, {
      method: 'POST',
      body: JSON.stringify({ cols, rows }),
    }),
  closePtySession: (id: string) =>
    req<{ ok: boolean; closed: boolean }>(`/api/pty/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // SSH Compute Hosts
  listHosts: () => req<{ hosts: ComputeHostItem[] }>('/api/hosts'),
  upsertHost: (payload: {
    id?: string;
    name: string;
    ssh_alias?: string;
    hostname?: string;
    ssh_user?: string;
    port?: number;
    identity_file?: string;
    remote_workdir?: string;
    tags?: string[];
  }) => req<{ host: ComputeHostItem }>('/api/hosts', { method: 'POST', body: JSON.stringify(payload) }),
  deleteHost: (id: string) =>
    req<{ ok: boolean; deleted?: boolean }>(`/api/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  probeHost: (id: string) =>
    req<{ ok: boolean; id?: string; telemetry?: HostTelemetry; error?: string }>(
      `/api/hosts/${encodeURIComponent(id)}/probe`,
      { method: 'POST' }
    ),
  execOnHost: (id: string, command: string, cwd?: string) =>
    req<{ ok: boolean; exit_code?: number; stdout?: string; stderr?: string; duration_ms?: number; error?: string }>(
      `/api/hosts/${encodeURIComponent(id)}/exec`,
      { method: 'POST', body: JSON.stringify({ command, cwd }) }
    ),

  // Task Traces & 3-Tier Extensions & Host Telemetry
  listTraces: (threadId?: string, limit = 40) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (threadId) p.set('threadId', threadId);
    return req<{ traces: TaskTraceItem[] }>(`/api/traces?${p.toString()}`);
  },
  listExtensions: () => req<ExtensionsCatalog>('/api/extensions'),
  toggleExtension: (id: string, payload?: { enabled?: boolean; active?: boolean; approve_fingerprint?: string }) =>
    req<{ ok: boolean; catalog?: ExtensionsCatalog; code?: string; fingerprint?: string; error?: string }>(
      `/api/extensions/${encodeURIComponent(id)}/toggle`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),
  getHostTelemetry: () => req<HostTelemetrySnapshot>('/api/telemetry/host'),

  // Universal External Agent Conversations Importer
  discoverExternalImports: (opts?: { source?: string; q?: string; limit?: number }) => {
    const p = new URLSearchParams();
    if (opts?.source) p.set('source', opts.source);
    if (opts?.q) p.set('q', opts.q);
    if (opts?.limit) p.set('limit', String(opts.limit));
    const qs = p.toString();
    return req<DiscoverImportsResponse>(`/api/imports/discover${qs ? `?${qs}` : ''}`);
  },
  importExternalConversations: (payload: {
    items: Array<{ source: string; external_id: string; file_path?: string }>;
    category?: string;
    extract_memory?: boolean;
  }) =>
    req<ImportRunResponse>('/api/imports/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importConversationFile: (payload: {
    filename: string;
    content: string;
    title?: string;
    category?: string;
    extract_memory?: boolean;
  }) =>
    req<ImportRunResponse>('/api/imports/file', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncAntigravityFull: () =>
    req<{ ok: boolean; manifest?: Record<string, unknown> | null; stdout_tail?: string; error?: string }>(
      '/api/imports/antigravity/sync',
      { method: 'POST' }
    ),
};
