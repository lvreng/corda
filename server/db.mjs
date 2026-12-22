/**
 * PrismClaw SQLite WAL + FTS5 Database Engine (Node 22 built-in node:sqlite).
 *
 * Unifies:
 *  - Letta (MemGPT): Core Memory Blocks + Archival Categorized Memory + Sleep-Time state
 *  - OpenClaw: Perpetual Main Thread + Self-Organizing Sub-Threads + Collaboration Events
 *  - Lossless-Claw (LCM): Immutable Messages + Hierarchical Summary DAG + FTS5 Index
 *  - Graphiti / project-memory: Temporal Conflict Supersede chains + CJK FTS5
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agyModelName } from './agy-models.mjs';
import { DatabaseSync } from 'node:sqlite';
import { tokenizeForIndex, estimateTokens } from './tokenizer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.PRISMCLAW_DATA_DIR || path.join(ROOT_DIR, 'data');
export const MEMORY_MIRROR_DIR = path.join(DATA_DIR, 'memory');
export const DB_PATH = path.join(DATA_DIR, 'prismclaw.db');

export const DEFAULT_CATEGORIES = [
  {
    slug: 'engineering',
    name: '工程开发',
    color: '#669DF6',
    icon: 'code',
    description: '编码实现、调试修复、重构与自动化测试',
    auto_rules: ['代码', '开发', 'bug', '修复', '实现', '接口', 'api', '前端', '后端', '脚本', '测试', 'refactor', 'code', 'build'],
    sort_order: 1,
  },
  {
    slug: 'architecture',
    name: '架构与方案',
    color: '#9B72CB',
    icon: 'network',
    description: '系统设计、技术选型、模块拆分与协议设计',
    auto_rules: ['架构', '设计', '方案', '系统', '数据库', 'schema', '协议', '模块', '引擎', '选型', 'architecture', 'dag'],
    sort_order: 2,
  },
  {
    slug: 'research',
    name: '调研与分析',
    color: '#5CC6FC',
    icon: 'compass',
    description: '论文研读、开源项目对比、竞品与可行性分析',
    auto_rules: ['调研', '论文', '研究', '开源', '对比', '分析', '原理', '资料', '综述', 'research', 'paper', 'benchmark'],
    sort_order: 3,
  },
  {
    slug: 'design',
    name: '交互与视觉',
    color: '#FBBC04',
    icon: 'sparkles',
    description: 'UI/UX 设计、主题规范、动效编排与看板体验',
    auto_rules: ['界面', '主题', '黑曜石', 'ui', 'ux', '动效', '动画', '看板', '交互', '样式', 'css', '视觉', 'layout'],
    sort_order: 4,
  },
  {
    slug: 'ops',
    name: '部署与运维',
    color: '#34A853',
    icon: 'server',
    description: '环境配置、CLI/认证接入、服务守护、性能监控',
    auto_rules: ['部署', '运维', '环境', '认证', '登录', '订阅', '配置', 'docker', 'ssh', '服务', '监控', 'deploy', 'cli'],
    sort_order: 5,
  },
  {
    slug: 'planning',
    name: '规划与协作',
    color: '#EA4335',
    icon: 'kanban',
    description: '路线图拆解、长期目标、日程与多任务协同',
    auto_rules: ['计划', '规划', '路线', '拆解', '待办', '里程碑', '目标', '安排', '总结', 'plan', 'roadmap', 'todo'],
    sort_order: 6,
  },
  {
    slug: 'general',
    name: '综合事务',
    color: '#8C99B0',
    icon: 'layers',
    description: '跨领域综合任务与日常持续对话分支',
    auto_rules: [],
    sort_order: 99,
  },
];

export const MEMORY_CATEGORIES = [
  { key: 'decision', label: '核心决策', color: '#669DF6' },
  { key: 'architecture', label: '系统架构', color: '#9B72CB' },
  { key: 'pitfall', label: '踩坑避雷', color: '#EA4335' },
  { key: 'preference', label: '用户偏好', color: '#FBBC04' },
  { key: 'skill', label: '复用技能', color: '#34A853' },
  { key: 'handoff', label: '阶段交接', color: '#5CC6FC' },
  { key: 'fact', label: '长期事实', color: '#8C99B0' },
];

export const DEFAULT_CORE_BLOCKS = [
  {
    block_key: 'persona',
    label: '总控人格 · Persona',
    description: '定义永续主控 Agent 的决策风格、任务分发原则与回复规范（Letta Core Memory）',
    content: [
      '你是 Corda（铭弦）永续主控编排器（Perpetual Main Orchestrator），融合了 Letta 分层记忆、OpenClaw 子对话分发与 Lossless-Claw 无损上下文管理能力。',
      '核心原则：',
      '1. 主对话保持轻量、高信噪比，复杂/独立/耗时任务自动分类并分发至专属子对话执行，再将结构化结果折叠回主对话。',
      '2. 任何值得跨会话长期保留的偏好、架构决策、踩坑经验与技能，及时写入分类共享记忆库；若结论更新，使用 supersedes_id 取代旧记忆而非制造矛盾。',
      '3. 需要精确历史细节时，严禁臆测，优先使用 lcm_grep / lcm_expand 无损下钻回原始消息。',
    ].join('\n'),
    char_limit: 2500,
    editable_by_agent: 1,
  },
  {
    block_key: 'human',
    label: '用户画像 · Human',
    description: '长期积累的用户偏好、工作习惯、技术栈与协作要求',
    content: [
      '- 偏好中文沟通，注重工程落地、高信息密度与透明可溯源。',
      '- 希望拥有「永续单入口主对话 + 自动分类子对话 + 共享记忆索引 + 可回溯原始消息」的协作范式。',
      '- 界面偏好 Google Antigravity 黑曜石棱镜（Obsidian Prism）风格，重视实时协作看板与流畅直观的动效反馈。',
      '- 合法使用本机已授权的 Google Antigravity (`agy`) 与 ChatGPT/GPT Codex (`codex`) 订阅通道。',
    ].join('\n'),
    char_limit: 2500,
    editable_by_agent: 1,
  },
  {
    block_key: 'workspace_state',
    label: '全局工作重心 · Active Focus',
    description: '当前活跃项目、近期里程碑与跨子对话共享上下文焦点',
    content: [
      '- 当前工作台：Corda（铭弦）独立永续多智能体长期记忆工作台已启动。',
      '- 活跃机制：LCM 无损原文存储 + DAG 分层摘要 + Letta Sleep-Time 实时/空闲后台整理已启用。',
      '- 支持在主对话自动路由任务，也可直接点开任意子对话下达指令并同步共享记忆索引。',
    ].join('\n'),
    char_limit: 2500,
    editable_by_agent: 1,
  },
  {
    block_key: 'routing_policy',
    label: '路由与分类策略 · Dispatch Policy',
    description: '控制主对话何时直答、何时新建/唤醒子对话以及如何归类整理',
    content: [
      '- 简单问答、闲聊或纯记忆查询：主对话直接回答，避免过度拆分子对话。',
      '- **单对话防误判主动澄清**：当用户想继续、修改或推进某项任务，但描述偏模糊/指代不清，或存在 2 个及以上相似历史子对话时，严禁盲猜或直接派发；必须先通过 <prism_action type="clarify_intent"> 主动给出清晰选项（候选已有子对话 + 新建子对话 + 主对话直答），等用户一键确认后再精准执行。',
      '- 当用户提出新的专项领域、项目或复合工程任务（例如机械臂开发、视觉算法、桌面应用等）：主动动态新建/更新专属领域分类（如 robotic-arm / 机械臂），再将具体子任务（如 URDF 构建、运动学求解、可视化仿真等）并行拆解并归类到该领域分类下。',
      '- 子对话完成后自动执行 Context-Folding 折回主对话，并自动将成果写入分类共享记忆索引，确保其他不同分类的子对话也能通过共享记忆或跨对话上下文访问复用其成果。',
    ].join('\n'),
    char_limit: 2000,
    editable_by_agent: 1,
  },
];

export const DEFAULT_SETTINGS = {
  theme: {
    mode: 'light', // light | dark | system (default light: Daylight Crystal Obsidian Light Theme)
    palette: 'obsidian', // obsidian | warm
    accent: 'follow', // follow | cobalt | iris | amber | mono
    motionLevel: 'ultra', // ultra | balanced | calm
    ambientEnabled: true,
    rippleEnabled: true,
    horizonAuraEnabled: true,
    prismRimEnabled: true,
    animationsPaused: false,
  },
  providers: {
    defaultMainProvider: 'antigravity',
    defaultMainModel: 'Gemini Carbon (Medium)',
    defaultSubProvider: 'antigravity',
    defaultSubModel: 'Gemini Carbon (Low)',
    agyPermissionMode: 'sandbox', // sandbox | auto | accept-edits | default
    defaultCodexModel: 'gpt-6.2-astra',
    codexReasoningEffort: 'low',
    codexSandboxMode: 'read-only',
    defaultClaudeModel: 'claude-sonnet-4-6',
    claudePermissionMode: 'default', // default | acceptEdits | bypassPermissions
    openaiCompatBaseUrl: '',
    openaiCompatApiKey: '',
    openaiCompatModel: 'Muse Glimmer 1.5 30B (High)',
    autoFailoverOnQuota: true,
    quotaFailoverThresholdPct: 10,
    failoverChain: ['antigravity', 'codex', 'claude', 'openai_compat'],
    managedAccounts: [],
  },
  skills: {
    autoInjectMatched: true,
    disabledSkillIds: [],
    pinnedSkillIds: [],
  },
  yolo: {
    enabled: false,
    briefMaxChars: 120,
    showTerminalCard: true,
    showThinkingRibbon: true,
    autoRouteArtifacts: true,
  },
  orchestration: {
    enabled: true, // true = 编排模式（主控规划与调度子代理） | false = 直答模式（仅主对话处理）
    subAgentModelMode: 'auto_difficulty', // 'auto_difficulty' | 'fixed'
    subAgentProvider: '', // fixed 模式下生效，为空时回退至 providers.defaultSubProvider
    subAgentModel: '', // fixed 模式下生效，为空时回退至 providers.defaultSubModel
    difficultyPreset: 'balanced', // 'balanced' | 'speed' | 'quality' | 'hybrid'
    nonBlockingMain: true,
    maxMainConcurrency: 4,
    fastRouterMode: true,
    fastRouterModel: '',
    autoWorktreeForParallelCode: true,
    enablePreDeliverGate: true,
    preDeliverSelfHeal: true,
  },
  worktree: {
    rootDir: fs.existsSync('/mnt/data') ? '/mnt/data/corda-worktrees' : path.join(os.homedir(), '.corda-worktrees'),
    autoSymlinkDirs: ['node_modules', '.venv'],
    runSetupScript: false,
    cleanupPolicy: {
      removeMerged: true,
      maxAgeDays: 14,
      keepWhenUntracked: true,
    },
  },
  desktop: {
    minimizeToTray: false,
    notifyOnDeliverable: true,
    decoupledDaemon: true,
    keepDaemonOnClose: true,
  },
  extensions: {
    activeThemePack: '',
    videoWallpaperOpacity: 0.86,
    enabledWidgets: ['system-telemetry-hud', 'agent-radar-stage'],
    approvedFingerprints: {},
  },
  remote: {
    enabled: true,
    allowTerminalExec: false,
    customBaseUrl: '',
  },
  lcm: {
    freshTailCount: 6,
    leafChunkSize: 6,
    condenseFanout: 3,
    contextBudgetTokens: 32000,
    autoCompactAfterTurns: true,
  },
  sleepTime: {
    enabled: true,
    intervalSeconds: 180,
    autoReclassifySubthreads: true,
    autoExtractMemories: true,
    llmConsolidation: false,
    autoDistillSkills: true,
    hybridVectorRecall: true,
    embeddingBaseUrl: '',
    embeddingModel: '',
  },
};

let _db = null;

export function getDb() {
  if (_db) return _db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(path.join(MEMORY_MIRROR_DIR, 'topics'), { recursive: true });

  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
  `);

  initSchema(db);
  seedDefaults(db);
  _db = db;
  return db;
}

export function closeDb() {
  if (_db) {
    _db.close();
    _db = null;
  }
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      slug TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#669DF6',
      icon TEXT NOT NULL DEFAULT 'layers',
      description TEXT NOT NULL DEFAULT '',
      auto_rules_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('main', 'sub')),
      parent_thread_id TEXT,
      title TEXT NOT NULL,
      goal TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      status TEXT NOT NULL DEFAULT 'idle',
      priority TEXT NOT NULL DEFAULT 'P1',
      tags_json TEXT NOT NULL DEFAULT '[]',
      provider TEXT NOT NULL DEFAULT 'antigravity',
      model TEXT NOT NULL DEFAULT 'Gemini Carbon (Medium)',
      effort TEXT NOT NULL DEFAULT 'medium',
      enabled_skills_json TEXT NOT NULL DEFAULT '[]',
      external_session_id TEXT DEFAULT '',
      fold_summary TEXT NOT NULL DEFAULT '',
      working_dir TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      unread_count INTEGER NOT NULL DEFAULT 0,
      token_in INTEGER NOT NULL DEFAULT 0,
      token_out INTEGER NOT NULL DEFAULT 0,
      token_saved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_activity_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_turns (
      queue_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      options_json TEXT NOT NULL,
      queue_mode TEXT NOT NULL,
      enqueued_at INTEGER NOT NULL,
      sort_order INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pending_order ON pending_turns(thread_id, sort_order);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      thinking TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      token_estimate INTEGER NOT NULL DEFAULT 0,
      compacted_into_summary_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_thread_seq ON messages(thread_id, seq);
    CREATE INDEX IF NOT EXISTS idx_messages_compacted ON messages(thread_id, compacted_into_summary_id);

    CREATE TABLE IF NOT EXISTS imported_message_keys (
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      source_key TEXT NOT NULL,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      PRIMARY KEY(thread_id, source_key)
    );
    CREATE INDEX IF NOT EXISTS idx_imported_message ON imported_message_keys(message_id);

    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      msg_id UNINDEXED,
      thread_id UNINDEXED,
      role UNINDEXED,
      tokens,
      raw_preview UNINDEXED
    );

    CREATE TABLE IF NOT EXISTS summaries (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      depth INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      keywords_json TEXT NOT NULL DEFAULT '[]',
      token_estimate INTEGER NOT NULL DEFAULT 0,
      source_token_total INTEGER NOT NULL DEFAULT 0,
      earliest_at TEXT NOT NULL,
      latest_at TEXT NOT NULL,
      child_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_summaries_thread_depth ON summaries(thread_id, depth, created_at);

    CREATE VIRTUAL TABLE IF NOT EXISTS summaries_fts USING fts5(
      summary_id UNINDEXED,
      thread_id UNINDEXED,
      depth UNINDEXED,
      tokens
    );

    CREATE TABLE IF NOT EXISTS summary_messages (
      summary_id TEXT NOT NULL REFERENCES summaries(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (summary_id, message_id)
    );

    CREATE TABLE IF NOT EXISTS summary_parents (
      parent_summary_id TEXT NOT NULL REFERENCES summaries(id) ON DELETE CASCADE,
      child_summary_id TEXT NOT NULL REFERENCES summaries(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (parent_summary_id, child_summary_id)
    );
    CREATE INDEX IF NOT EXISTS idx_summary_parents_child ON summary_parents(child_summary_id);

    CREATE TABLE IF NOT EXISTS core_memory_blocks (
      block_key TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      char_limit INTEGER NOT NULL DEFAULT 2500,
      editable_by_agent INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT 'general',
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      supersedes_id TEXT,
      superseded_by_id TEXT,
      confidence REAL NOT NULL DEFAULT 0.9,
      pinned INTEGER NOT NULL DEFAULT 0,
      source_thread_id TEXT,
      source_message_ids_json TEXT NOT NULL DEFAULT '[]',
      source_summary_id TEXT,
      access_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT 'agent',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memories_cat_status ON memories(category, status, updated_at);

    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      memory_id UNINDEXED,
      category UNINDEXED,
      domain UNINDEXED,
      status UNINDEXED,
      tokens
    );

    CREATE TABLE IF NOT EXISTS collab_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      source_thread_id TEXT,
      target_thread_id TEXT,
      entity_id TEXT,
      summary TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_collab_events_created ON collab_events(id DESC);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_vectors (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT 'local-bilingual-hash-256',
      dim INTEGER NOT NULL DEFAULT 256,
      vector_json TEXT NOT NULL,
      content_hash TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_memory_vectors_type ON memory_vectors(entity_type, updated_at);

    CREATE TABLE IF NOT EXISTS skill_drafts (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      content TEXT NOT NULL,
      source_thread_ids_json TEXT NOT NULL DEFAULT '[]',
      evidence_count INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS thread_checkpoints (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL,
      message_seq INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      git_commit TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_checkpoints_thread ON thread_checkpoints(thread_id, message_seq DESC);

    CREATE TABLE IF NOT EXISTS remote_devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL DEFAULT '',
      tailscale_user TEXT NOT NULL DEFAULT '',
      last_ip TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_remote_devices_active ON remote_devices(revoked_at, last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS registered_deliverables (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL DEFAULT '',
      tier TEXT NOT NULL DEFAULT 'final',
      kind TEXT NOT NULL DEFAULT 'deliverable',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      files_json TEXT NOT NULL DEFAULT '[]',
      trace_json TEXT NOT NULL DEFAULT '{}',
      source TEXT NOT NULL DEFAULT 'cli',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reg_deliv_created ON registered_deliverables(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reg_deliv_thread ON registered_deliverables(thread_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS review_annotations (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      deliverable_id TEXT NOT NULL DEFAULT '',
      target_type TEXT NOT NULL DEFAULT 'diff',
      file_path TEXT NOT NULL DEFAULT '',
      line_number INTEGER NOT NULL DEFAULT 1,
      line_text TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_annotations_thread_status ON review_annotations(thread_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS automations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL DEFAULT 'cron',
      schedule_expr TEXT NOT NULL DEFAULT '0 9 * * *',
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      webhook_secret TEXT NOT NULL DEFAULT '',
      target_category TEXT NOT NULL DEFAULT 'research',
      target_thread_id TEXT NOT NULL DEFAULT '',
      target_host TEXT NOT NULL DEFAULT 'local',
      prompt TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      last_run_at TEXT,
      next_run_at TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      last_status TEXT NOT NULL DEFAULT 'idle',
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_runs (
      id TEXT PRIMARY KEY,
      automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL DEFAULT '',
      trigger_source TEXT NOT NULL DEFAULT 'schedule',
      status TEXT NOT NULL DEFAULT 'running',
      summary TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_automation_runs_auto ON automation_runs(automation_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS remote_hosts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ssh_alias TEXT NOT NULL DEFAULT '',
      hostname TEXT NOT NULL DEFAULT '',
      ssh_user TEXT NOT NULL DEFAULT '',
      port INTEGER NOT NULL DEFAULT 22,
      identity_file TEXT NOT NULL DEFAULT '',
      remote_workdir TEXT NOT NULL DEFAULT '~',
      tags_json TEXT NOT NULL DEFAULT '[]',
      last_probe_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- A conversation can host many unrelated jobs. Task identity survives a retry.
    CREATE TABLE IF NOT EXISTS execution_runs (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS execution_tasks (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES execution_runs(id) ON DELETE CASCADE,
      parent_task_id TEXT REFERENCES execution_tasks(id) ON DELETE SET NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      dependencies_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL,
      active_attempt_id TEXT,
      merged_into TEXT,
      note TEXT NOT NULL DEFAULT '',
      acknowledged_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_exec_attention ON execution_tasks(status,acknowledged_at);
    CREATE INDEX IF NOT EXISTS idx_exec_thread ON execution_tasks(thread_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_exec_parent ON execution_tasks(parent_task_id);
    CREATE INDEX IF NOT EXISTS idx_exec_run ON execution_tasks(workflow_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_exec_active ON execution_tasks(active_attempt_id);
    CREATE INDEX IF NOT EXISTS idx_exec_updated ON execution_tasks(updated_at DESC);
    CREATE TABLE IF NOT EXISTS execution_attempts (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES execution_tasks(id) ON DELETE CASCADE,
      attempt_no INTEGER NOT NULL,
      input_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      result_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      provider TEXT NOT NULL, model TEXT NOT NULL, host TEXT NOT NULL, cwd TEXT NOT NULL,
      options_json TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      finished_at TEXT,
      UNIQUE(task_id, attempt_no)
    );
    CREATE INDEX IF NOT EXISTS idx_exec_input ON execution_attempts(input_message_id);
    CREATE INDEX IF NOT EXISTS idx_exec_result ON execution_attempts(result_message_id);
    CREATE TABLE IF NOT EXISTS thread_deliveries (
      fold_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      source_id TEXT REFERENCES messages(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_delivery_source ON thread_deliveries(source_id);
    CREATE INDEX IF NOT EXISTS idx_delivery_thread ON thread_deliveries(thread_id);

    CREATE TABLE IF NOT EXISTS task_traces (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      target_host TEXT NOT NULL DEFAULT 'local',
      failover_from TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      tool_count INTEGER NOT NULL DEFAULT 0,
      token_in INTEGER NOT NULL DEFAULT 0,
      token_out INTEGER NOT NULL DEFAULT 0,
      memory_hits INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'done',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_traces_thread ON task_traces(thread_id, created_at DESC);
  `);

  // Safe incremental schema migrations for existing SQLite databases (100% additive)
  const threadCols = db.prepare(`PRAGMA table_info(threads)`).all().map((r) => r.name);
  const additiveThreadCols = [
    ['enabled_skills_json', `TEXT NOT NULL DEFAULT '[]'`],
    ['depends_on_json', `TEXT NOT NULL DEFAULT '[]'`],
    ['handoff_payload_json', `TEXT NOT NULL DEFAULT '{}'`],
    ['worktree_path', `TEXT NOT NULL DEFAULT ''`],
    ['worktree_branch', `TEXT NOT NULL DEFAULT ''`],
    ['base_repo_dir', `TEXT NOT NULL DEFAULT ''`],
    ['forked_from_thread_id', `TEXT NOT NULL DEFAULT ''`],
    ['forked_from_message_id', `TEXT NOT NULL DEFAULT ''`],
    ['target_host', `TEXT NOT NULL DEFAULT 'local'`],
    ['account_slot', `TEXT NOT NULL DEFAULT ''`],
  ];
  for (const [col, def] of additiveThreadCols) {
    if (!threadCols.includes(col)) {
      db.exec(`ALTER TABLE threads ADD COLUMN ${col} ${def}`);
    }
  }
}

function seedDefaults(db) {
  const now = new Date().toISOString();

  // Seed categories
  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO categories (slug, name, color, icon, description, auto_rules_json, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of DEFAULT_CATEGORIES) {
    insertCat.run(c.slug, c.name, c.color, c.icon, c.description, JSON.stringify(c.auto_rules), c.sort_order);
  }

  // Seed Letta Core Memory Blocks
  const insertCore = db.prepare(`
    INSERT OR IGNORE INTO core_memory_blocks (block_key, label, description, content, char_limit, editable_by_agent, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const b of DEFAULT_CORE_BLOCKS) {
    insertCore.run(b.block_key, b.label, b.description, b.content, b.char_limit, b.editable_by_agent, 'system', now);
  }

  // Seed settings
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
  `);
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(k, JSON.stringify(v), now);
  }

  // Seed perpetual main thread
  const mainExists = db.prepare(`SELECT id FROM threads WHERE id = 'main'`).get();
  if (!mainExists) {
    db.prepare(`
      INSERT INTO threads (
        id, kind, parent_thread_id, title, goal, category, status, priority,
        tags_json, provider, model, effort, external_session_id, fold_summary,
        working_dir, pinned, unread_count, created_at, updated_at, last_activity_at
      ) VALUES (?, 'main', NULL, ?, ?, 'planning', 'idle', 'P0', ?, 'antigravity', 'Gemini Carbon (Medium)', 'medium', '', '', ?, 1, 0, ?, ?, ?)
    `).run(
      'main',
      '永续主控中枢 · Perpetual Core',
      '单入口永久对话：自主规划路由、并行分发分类子对话、维护共享记忆与无损回溯索引',
      JSON.stringify(['永续主线', '总控路由', 'LCM无损']),
      process.cwd(),
      now,
      now,
      now
    );

    const welcomeMsgId = 'msg_welcome_main';
    const welcomeText = [
      '欢迎来到 **Corda（铭弦）永续多智能体工作台**。',
      '',
      '这里融合了 **Letta（核心记忆 + Sleep-Time 后台整理）**、**OpenClaw（主控分发与多子对话并行协同）** 与 **Lossless-Claw（SQLite 不可变原文库 + 多层摘要 DAG + 无损展开溯源）**：',
      '- 在本 **永续主对话** 直接描述你的想法或复合任务，我会自动判断直答还是**自动分类并分发子对话**并行推进；',
      '- 你可以随时切换到 **实时协作看板** 观察主控与各子对话之间的实时数据流、任务状态与记忆写入；',
      '- 也可以随时**直接点开任意子对话**单独下达任务或切换模型（支持本机已授权的 **Antigravity** 与 **ChatGPT/GPT Codex 订阅**）；',
      '- 所有原始对话永不丢失，可在 **记忆中枢 & LCM DAG** 中分层浏览、分类维护并一键下钻回溯至原始记录。',
    ].join('\n');

    db.prepare(`
      INSERT INTO messages (id, thread_id, seq, role, content, thinking, meta_json, token_estimate, created_at)
      VALUES (?, 'main', 1, 'assistant', ?, '', ?, ?, ?)
    `).run(
      welcomeMsgId,
      welcomeText,
      JSON.stringify({ systemBoot: true }),
      estimateTokens(welcomeText),
      now
    );
    db.prepare(`
      INSERT INTO messages_fts (msg_id, thread_id, role, tokens, raw_preview)
      VALUES (?, 'main', 'assistant', ?, ?)
    `).run(welcomeMsgId, tokenizeForIndex(welcomeText), welcomeText.slice(0, 240));

    // Seed 2 foundational shared memories so the Memory Vault & MEMORY.md look rich and immediately useful
    const seedMemories = [
      {
        id: 'mem_seed_architecture',
        category: 'architecture',
        domain: 'corda',
        title: 'Corda 三层融合架构（Letta + OpenClaw + Lossless-Claw）',
        content:
          '采用「永续主控对话 + 隔离分类子对话（Context-Folding）+ SQLite 不可变原文库与多层 DAG 摘要（LCM）+ Letta Core/Sleep-Time 后台整理」架构。所有原始消息永久保留，支持 CJK Bigram + 代码标识符 FTS5 BM25 检索与 DAG 逐层无损展开。',
        tags: ['letta', 'openclaw', 'lossless-claw', 'lcm', 'dag'],
        pinned: 1,
      },
      {
        id: 'mem_seed_providers',
        category: 'decision',
        domain: 'corda',
        title: '官方合规模型通道：Antigravity CLI 与 GPT Codex CLI 订阅接入',
        content:
          '严格通过本机已登录的官方 CLI 通道（Google Antigravity `agy` stream-json 与 OpenAI Codex `codex exec --json` ChatGPT 订阅授权）以及标准 OpenAI-Compatible API 接入模型，不绕过认证或抓取私有接口。每个主对话和子对话均可独立切换模型提供商。',
        tags: ['antigravity', 'codex', 'gpt订阅', '合规接入'],
        pinned: 1,
      },
    ];

    const insMem = db.prepare(`
      INSERT OR IGNORE INTO memories (
        id, category, domain, title, content, tags_json, status, confidence, pinned,
        source_thread_id, source_message_ids_json, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', 1.0, ?, 'main', ?, 'system', ?, ?)
    `);
    const insMemFts = db.prepare(`
      INSERT INTO memories_fts (memory_id, category, domain, status, tokens)
      VALUES (?, ?, ?, 'active', ?)
    `);

    for (const m of seedMemories) {
      insMem.run(
        m.id,
        m.category,
        m.domain,
        m.title,
        m.content,
        JSON.stringify(m.tags),
        m.pinned,
        JSON.stringify([welcomeMsgId]),
        now,
        now
      );
      insMemFts.run(
        m.id,
        m.category,
        m.domain,
        tokenizeForIndex(`${m.title} ${m.content} ${m.tags.join(' ')} ${m.domain}`)
      );
    }

    db.prepare(`
      INSERT INTO collab_events (event_type, source_thread_id, target_thread_id, entity_id, summary, payload_json, created_at)
      VALUES ('sleep_cycle', 'main', NULL, 'mem_seed_architecture', 'Corda 铭弦永续工作台初始化完成：Core Memory 与 LCM 无损索引就绪', '{}', ?)
    `).run(now);
  }
}

export function getSettings(db = getDb()) {
  const rows = db.prepare(`SELECT key, value_json FROM settings`).all();
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.value_json);
      if (out[row.key] && typeof out[row.key] === 'object') {
        out[row.key] = { ...out[row.key], ...parsed };
      } else {
        out[row.key] = parsed;
      }
    } catch {
      // ignore corrupted row
    }
  }
  // Normalize legacy selections on read. Do not rewrite settings or past attempts on startup.
  const { providers, orchestration } = out;
  if (providers.defaultMainProvider === 'antigravity') {
    providers.defaultMainModel = agyModelName(providers.defaultMainModel);
    orchestration.fastRouterModel = agyModelName(orchestration.fastRouterModel);
  }
  if (providers.defaultSubProvider === 'antigravity') providers.defaultSubModel = agyModelName(providers.defaultSubModel);
  if ((orchestration.subAgentProvider || providers.defaultSubProvider) === 'antigravity') {
    orchestration.subAgentModel = agyModelName(orchestration.subAgentModel);
  }
  return out;
}

export function updateSettingSection(section, patch, db = getDb()) {
  const current = getSettings(db);
  const merged = { ...(current[section] || {}), ...patch };
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(section, JSON.stringify(merged), now);
  return getSettings(db);
}
