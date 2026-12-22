import type { DiagramId } from '../components/ScientificDiagram';

export type Lang = 'zh' | 'en';

export interface BentoFeatureItem {
  id: DiagramId;
  figLabel: string;
  tag: { zh: string; en: string };
  badge: { zh: string; en: string };
  title: { zh: string; en: string };
  subtitle: { zh: string; en: string };
  description: { zh: string; en: string };
  accent: string;
  metrics: Array<{ label: { zh: string; en: string }; value: { zh: string; en: string } }>;
  highlights: { zh: string[]; en: string[] };
  codeRef: string;
}

export interface MissionStage {
  id: string;
  phase: 'main' | 'sub' | 'memory' | 'gate';
  startMin: number;
  durationMin: number;
  title: { zh: string; en: string };
  actor: { zh: string; en: string };
  actionTag: string;
  summary: { zh: string; en: string };
  deliverableNote: { zh: string; en: string };
  diagramId: DiagramId;
}

export interface MissionRun {
  id: string;
  tabLabel: { zh: string; en: string };
  domainTag: { zh: string; en: string };
  totalMinutes: number;
  baselineMinutes: number;
  parallelFactor: string;
  tokensSavedPct: number;
  qualityScore: number;
  headline: { zh: string; en: string };
  subline: { zh: string; en: string };
  stages: MissionStage[];
}

export interface RuntimeChannel {
  id: 'agy' | 'codex' | 'compat';
  title: { zh: string; en: string };
  subtitle: { zh: string; en: string };
  badge: { zh: string; en: string };
  modelsCount: string;
  latencyMs: number;
  budgetMs: number;
  quotaNote: { zh: string; en: string };
  accent: string;
  routeNote: { zh: string; en: string };
  memFillPct: number;
  memLabel: string;
  memTotal: { zh: string; en: string };
}

export interface ArchTreemapModule {
  id: string;
  name: { zh: string; en: string };
  pillar: 'memory' | 'orchestration' | 'isolation' | 'skills' | 'ui' | 'security';
  weight: number;
  stat: { zh: string; en: string };
  summary: { zh: string; en: string };
  artwork?: string;
  diagramId?: DiagramId;
}

export const BENTO_FEATURES: BentoFeatureItem[] = [
  {
    id: 'yolo-cockpit',
    figLabel: 'FIG. 01',
    tag: { zh: '双区控制面', en: 'CONTROL PLANE' },
    badge: { zh: '终产/过程分流', en: 'Tier Split' },
    title: { zh: 'YOLO 单窗口主控与最终产出分流舱', en: 'YOLO Single-Window Cockpit & Tiered Output Rail' },
    subtitle: {
      zh: '主控保持 1–2 句极简播报，完整报告、图表与终端流经分流总线自动归入右侧舱',
      en: 'Concise 1–2 sentence main briefs while full reports, artifacts, and shell streams route to a tiered rail',
    },
    description: {
      zh: '通过控制面与输出面分离架构，永续主控窗口摆脱冗长历史滚动干扰，以双环配额与极简状态回执承载全局态势；右侧产出舱按 tier ∈ {final, process} 严格分流「最终产出结果」（附质检分数与 Diff 审阅）与「过程产物」（派发回执与命令行实时流）。',
      en: 'Separates the command plane from rich deliverables. The main thread stays O(1) concise with live quota telemetry while the right rail strictly splits Tier-1 Final Deliverables (with verification badges & diffs) from Tier-2 process logs and shell output.',
    },
    accent: '#2558b8',
    metrics: [
      { label: { zh: '主控回复密度', en: 'Main Brief' }, value: { zh: '1–2 句', en: '1–2 lines' } },
      { label: { zh: '配额观测', en: 'Quota Telemetry' }, value: { zh: '5h + 7d 双环', en: '5h + 7d Rings' } },
      { label: { zh: '媒体溯源', en: 'Provenance' }, value: { zh: '轮次隔离校验', en: 'Turn-Scoped' } },
    ],
    highlights: {
      zh: [
        '主控文本保持极简状态播报，不泄漏冗长中间工具日志',
        '右侧「最终产出」与「过程产物」彻底分离，支持全屏阅读检阅',
        '内置运行时终端卡片，受会话级 X-Corda-Token 防护',
      ],
      en: [
        'Main orchestrator stays concise without leaking verbose intermediate logs',
        'Strict Final Deliverable vs Process Artifact separation with fullscreen reader',
        'Integrated Runtime Terminal guarded by per-session X-Corda-Token',
      ],
    },
    codeRef: 'web/src/components/YoloCoreStage.tsx · YoloOutputRail.tsx',
  },
  {
    id: 'non-blocking-main',
    figLabel: 'FIG. 02',
    tag: { zh: '并发调度', en: 'CONCURRENCY' },
    badge: { zh: '方案 D', en: 'M:N Main Pool' },
    title: { zh: '无阻塞永续主控 · 多路并行与独立中止', en: 'Non-Blocking Main · Parallel Pool & Per-Run Abort' },
    subtitle: {
      zh: '主控调配期间输入框永不锁死，独立 runId 并发推进，单子对话自动串行互斥',
      en: 'Composer never locks during dispatch; isolated runId slots run in parallel with per-subthread mutex',
    },
    description: {
      zh: '主控层采用 M:N 并发模型，为每路指令分配独立 runId 与 AbortController（默认 4 路并发，可扩展至 8 路），超额指令进入可置顶/取消的 FIFO 队列；在途追加需求自动触发延迟合并交付，单子对话则保持 1:1 串行互斥以防止文件写入竞态。',
      en: 'Runs concurrent main-thread turns under independent runIds and AbortControllers (4 default, up to 8) with overflow queuing and coalesced in-flight addenda, while serializing writes per sub-thread to guarantee workspace safety.',
    },
    accent: '#d98218',
    metrics: [
      { label: { zh: '主控并发池', en: 'Main Slots' }, value: { zh: '2–8 路', en: '2–8 Lanes' } },
      { label: { zh: '在途追加策略', en: 'In-Flight Append' }, value: { zh: '合并单一交付', en: 'Coalesced 1×' } },
      { label: { zh: '子对话互斥', en: 'Sub Mutex' }, value: { zh: '1:1 串行保护', en: '1:1 Serial' } },
    ],
    highlights: {
      zh: [
        '每路流式推演独立可控，单独中止任一路任务不影响其余并发',
        '任务执行中追加新要求自动暂缓半成品折叠，合并输出 1 份完整成品',
        '高契合度同类工作流自动复用已有子对话，减少重复上下文开销',
      ],
      en: [
        'Isolated per-runId abort cancels one lane without disturbing concurrent siblings',
        'Deferred coalesced delivery merges in-flight addenda into one complete report',
        'Workflow-affinity routing reuses matching sub-threads cleanly',
      ],
    },
    codeRef: 'server/orchestrator.mjs · submitThreadTurn()',
  },
  {
    id: 'task-dag',
    figLabel: 'FIG. 03',
    tag: { zh: '拓扑编排', en: 'TASK DAG' },
    badge: { zh: '自动接力', en: 'Auto Handoff' },
    title: { zh: '任务阶段依赖 DAG 与多上游汇聚唤醒', en: 'Stage-Dependency Task DAG & Fan-In Handoff' },
    subtitle: {
      zh: '通过 task_key 与 depends_on 声明有向无环图，上游全部完工后自动注入成果唤醒下游',
      en: 'Declare topological task graphs via depends_on; downstream auto-wakes once every upstream finishes',
    },
    description: {
      zh: '支持将复杂工程拆解为多阶段依赖图（DAG）。下游任务在所有前置节点状态达到 done 前保持挂起；当最后一个上游节点完成折叠时，编排器在毫秒内汇总所有上游正文摘要与成品路径写入 handoff_payload 并自动拉起下游。',
      en: 'Model multi-stage workflows as explicit directed acyclic graphs. Downstream threads remain queued until ∀ u ∈ depends_on(v) complete, then automatically wake with structured upstream deliverables injected into context.',
    },
    accent: '#6549b8',
    metrics: [
      { label: { zh: '图结构', en: 'Topology' }, value: { zh: '多上游 Fan-In', en: 'Multi Fan-In' } },
      { label: { zh: '唤醒延迟', en: 'Wake Delay' }, value: { zh: '< 50 ms', en: '< 50 ms' } },
      { label: { zh: '交接持久化', en: 'Auditability' }, value: { zh: 'SQLite 快照', en: 'SQLite Log' } },
    ],
    highlights: {
      zh: [
        '支持多上游汇聚栅栏（Join Barrier），确保依赖数据完整再执行下游',
        '交接载荷落盘持久化，中断恢复后仍保留完整上下游溯源关系',
        '协作看板与子对话头部实时标注等待中与已接力状态',
      ],
      en: [
        'Join-barrier semantics guarantee every upstream artifact arrives before wake-up',
        'Persisted handoff payloads preserve full lineage across restarts',
        'Live waiting and handoff badges surfaced across CollabBoard & ChatStage',
      ],
    },
    codeRef: 'server/orchestrator.mjs · triggerDependentSubThreads()',
  },
  {
    id: 'git-worktree',
    figLabel: 'FIG. 04',
    tag: { zh: '分支沙箱', en: 'GIT WORKTREE' },
    badge: { zh: '零冲突隔离', en: 'Safe Merge' },
    title: { zh: 'Git Worktree 并行代码沙箱与安全合并', en: 'Git Worktree Isolation, Diff Audit & Safe Merge' },
    subtitle: {
      zh: '并行代码子代理自动在独立分支树改码，每轮打检查点，红绿 Diff 审阅后安全合入',
      en: 'Parallel coding threads edit isolated corda/* worktrees with turn checkpoints and dirty-tree guards',
    },
    description: {
      zh: '通过无 Shell 拼接的 execFileSync("git", ...) 为每个并行代码子对话建立独立 .corda-worktrees/<id> 目录与 corda/<id> 分支。每轮自动生成检查点提交；合入前检测主仓库洁净度，冲突自动执行 merge --abort 保证主干零损。',
      en: 'Creates isolated .corda-worktrees/<id> branches via shell-free git execution with per-turn checkpoint commits. Built-in red/green unified diff inspection pairs with dirty-host refusal and automatic conflict rollback.',
    },
    accent: '#1a7f72',
    metrics: [
      { label: { zh: '隔离机制', en: 'Isolation' }, value: { zh: 'corda/* 独立树', en: 'corda/* Tree' } },
      { label: { zh: '合并保护', en: 'Safety' }, value: { zh: '脏树拒合 / 回滚', en: 'Dirty Guard' } },
      { label: { zh: '命令执行', en: 'Execution' }, value: { zh: '零 Shell 注入', en: 'Shell-Free' } },
    ],
    highlights: {
      zh: [
        '自动写入 .git/info/exclude，不污染仓库跟踪状态与 .gitignore',
        '支持随时从任意消息节点 Fork 分叉探索，或无损 Rewind 回溯时间线',
        '右侧产出舱内嵌 Unified Diff 视图，一键审阅、合并或丢弃实验分支',
      ],
      en: [
        'Registers worktree directory in .git/info/exclude so host git status stays clean',
        'Combines seamlessly with turn-level Fork branching and lossless Checkpoint Rewind',
        'Inline color-coded Unified Diff viewer with one-click merge or discard',
      ],
    },
    codeRef: 'server/worktree-engine.mjs',
  },
  {
    id: 'predeliver-gate',
    figLabel: 'FIG. 05',
    tag: { zh: '确定性门禁', en: 'VERIFICATION' },
    badge: { zh: '1 轮自愈', en: 'Self-Heal Gate' },
    title: { zh: 'PreDeliver 交付质检门禁与受控自愈闭环', en: 'PreDeliver Verification Gate & Bounded Self-Heal' },
    subtitle: {
      zh: '交付前自动核验正文有效性、代码块闭合、媒体落盘与报告结构，异常最多自愈 1 轮',
      en: 'Deterministic pre-delivery pipeline checks structure, balanced code fences, and disk media',
    },
    description: {
      zh: '构建确定性静态门禁管线：拦截空输出与原始工具回显，自动补全截断的代码围栏与协议残片，校验生成文件物理存在性与非零字节，并支持通过 hooks.json 注册自定义断言规则；严重异常时触发最多 1 轮定向自愈修复，防止死循环。',
      en: 'Every deliverable passes a deterministic verification pipeline before reaching the UI — repairing unbalanced Markdown fences, verifying generated artifacts on disk, evaluating optional declarative hooks.json rules, and executing at most one bounded repair pass on failure.',
    },
    accent: '#c43b52',
    metrics: [
      { label: { zh: '内置校验', en: 'Checkpoints' }, value: { zh: '6 维门禁', en: '6 Checks' } },
      { label: { zh: '自愈上界', en: 'Retry Bound' }, value: { zh: '≤ 1 轮定向修复', en: '≤ 1 Repair' } },
      { label: { zh: '扩展协议', en: 'Extensibility' }, value: { zh: 'hooks.json', en: 'hooks.json' } },
    ],
    highlights: {
      zh: [
        '确定性自动修复未闭合 Markdown 代码围栏与残留标签片段',
        '对每份产出附件执行物理磁盘可读性与非零大小校验',
        '交付卡片实时展示质检评分徽章及逐项悬停审计明细',
      ],
      en: [
        'Deterministically repairs unclosed code fences and dangling protocol fragments',
        'Verifies physical readability and non-zero size for referenced output files',
        'Displays live verification scorecards with per-check hover inspection',
      ],
    },
    codeRef: 'server/hooks-engine.mjs · runPreDeliverGate()',
  },
  {
    id: 'hybrid-memory',
    figLabel: 'FIG. 06',
    tag: { zh: '混合召回', en: 'HYBRID RRF' },
    badge: { zh: '256d 向量 + FTS5', en: 'Vector + BM25' },
    title: { zh: 'Letta 分层记忆与双语混合 RRF 检索架构', en: 'Letta Core Blocks & Bilingual Hybrid RRF Recall' },
    subtitle: {
      zh: '256 维概念向量与 SQLite CJK FTS5 倒数排名融合，实现跨同义词毫秒级召回',
      en: 'Fuses 256-dim bilingual concept vectors with SQLite CJK FTS5 BM25 via Reciprocal Rank Fusion',
    },
    description: {
      zh: '结合常驻 Core Memory 与可检索共享记忆库，每条知识双写词法索引（CJK Bigram FTS5）与语义向量（零依赖 256 维向量器，可选对接 Ollama/OpenAI Embedding），通过 RRF 融合排序召回——例如检索「连接池耗尽」可直接命中「数据库连接上限与指数退避策略」。',
      en: 'Pairs always-present Core Memory blocks with dual-indexed Shared Memory (CJK Bigram FTS5 + 256-dim concept vectors or optional Ollama/OpenAI embeddings). RRF ranking bridges synonym gaps in milliseconds while tracking supersede lineage.',
    },
    accent: '#c97a10',
    metrics: [
      { label: { zh: '本地语义向量', en: 'Vector Dim' }, value: { zh: '256-dim 零依赖', en: '256d Zero-Dep' } },
      { label: { zh: '检索响应', en: 'Recall Latency' }, value: { zh: '< 12 ms', en: '< 12 ms' } },
      { label: { zh: '冲突演进', en: 'Lineage' }, value: { zh: '自动 Supersede', en: 'Auto Supersede' } },
    ],
    highlights: {
      zh: [
        '任意领域的子对话可按需跨分类检索并复用既有架构决策与结论',
        '更新决策自动标记旧条目为 superseded，避免前后记忆自相矛盾',
        '落盘前自动脱敏 API Key 与令牌，并同步输出可读 Markdown 镜像',
      ],
      en: [
        'Cross-category recall lets any sub-thread reuse verified sibling conclusions',
        'Supersede lineage marks outdated decisions cleanly instead of conflicting',
        'Built-in secret redaction scrubs credentials prior to SQLite and Markdown mirror writes',
      ],
    },
    codeRef: 'server/vector-engine.mjs · server/memory-engine.mjs',
  },
  {
    id: 'lossless-lcm',
    figLabel: 'FIG. 07',
    tag: { zh: '无损金字塔', en: 'LOSSLESS DAG' },
    badge: { zh: 'SQLite WAL', en: 'Immutable Store' },
    title: { zh: 'Lossless-Claw 不可变存储与多层摘要金字塔', en: 'Lossless-Claw Immutable WAL & Hierarchical DAG' },
    subtitle: {
      zh: '原始消息 100% 不可变留存，工作窗仅装前沿摘要 + 尾部原文，随时逐字无损展开',
      en: 'Immutable SQLite WAL history folded into Depth 0→N DAG nodes with verbatim lcm_expand()',
    },
    description: {
      zh: '面对万轮级长程永续对话，Corda 从不截断丢弃历史：所有原始记录不可变写入 SQLite WAL，随着轮次推进自动归纳为 Depth 0 → Depth 1 → Depth k 摘要金字塔；模型随时可通过 lcm_expand(summary_id) 回溯逐字原始证据。',
      en: 'Instead of silently dropping old context, Corda stores every turn immutably in SQLite WAL and progressively condenses older spans into a Depth 0→k summary DAG — keeping working tokens bounded while permitting exact verbatim expansion anytime.',
    },
    accent: '#3d5fa8',
    metrics: [
      { label: { zh: '原文留存率', en: 'Verbatim Store' }, value: { zh: '100% 不可变', en: '100% Immutable' } },
      { label: { zh: '金字塔深度', en: 'DAG Depth' }, value: { zh: 'Depth 0 → 4', en: 'Depth 0 → 4' } },
      { label: { zh: '后台整理', en: 'Sleep-Time' }, value: { zh: '空闲自动折叠', en: 'Idle Compaction' } },
    ],
    highlights: {
      zh: [
        '流体上下文瓶实时量化 Core、共享索引、DAG 与 Fresh Tail 的 Token 构成',
        'Sleep-Time 守护进程在空闲时执行语义摘要、自动重分类与记忆去重',
        '支持在任意历史回合执行无损 Rewind，被撤回尾段归档至快照表',
      ],
      en: [
        'Fluid context vial quantifies Core, Index, DAG, and Fresh Tail budgets in real time',
        'Sleep-Time background compute condenses, reclassifies, and deduplicates while idle',
        'Lossless Rewind archives trimmed turns into checkpoints rather than deleting them',
      ],
    },
    codeRef: 'server/memory-engine.mjs · compactThreadLeaf()',
  },
  {
    id: 'hermes-skills',
    figLabel: 'FIG. 08',
    tag: { zh: '技能演进', en: 'SKILL EVOLUTION' },
    badge: { zh: '审阅转正闭环', en: 'Draft → Promote' },
    title: { zh: '渐进式技能中枢与 Hermes 经验自动蒸馏', en: 'Progressive Skills Hub & Hermes Self-Distillation' },
    subtitle: {
      zh: '统一融合标准 SKILL.md 技能目录，并从高质量执行轨迹自动提炼可审阅技能草稿',
      en: 'Unifies standard SKILL.md catalogs and distills verified runs into reviewable workflow drafts',
    },
    description: {
      zh: '采用 Layer 1 轻量索引 + Layer 2 按需全文披露机制装载标准技能规范，显著节约上下文；同时基于高分完成子对话的工具链与避坑记录自动蒸馏待审 SKILL.md 草稿，经人工在线编辑确认后再一键转正热加载。',
      en: 'Loads skills via progressive disclosure (lightweight L1 index + on-demand L2 specs) to preserve token budget, while distilling proven multi-step trajectories into editable SKILL.md drafts awaiting explicit human approval before activation.',
    },
    accent: '#5f9e3a',
    metrics: [
      { label: { zh: '披露机制', en: 'Disclosure' }, value: { zh: 'L1 索引 + L2 按需', en: 'L1 + L2 Lazy' } },
      { label: { zh: '合规护栏', en: 'Approval Gate' }, value: { zh: '草稿审阅转正', en: 'Human Review' } },
      { label: { zh: '多源兼容', en: 'Compatibility' }, value: { zh: '标准 SKILL.md', en: 'SKILL.md Spec' } },
    ],
    highlights: {
      zh: [
        '支持对话级挂载、全局置顶常驻与关键词触发自动披露',
        '所有自演进技能严格先入草稿待审区，绝不静默改写本地目录',
        '右侧成品卡片支持一键触发经验蒸馏，形成越用越强的正反馈',
      ],
      en: [
        'Supports per-thread mounting, global pinning, and automatic trigger matching',
        'Zero silent host mutations — every distilled skill passes human review first',
        'One-click workflow distillation directly from any completed deliverable card',
      ],
    },
    codeRef: 'server/skills-engine.mjs · SkillsStudio.tsx',
  },
  {
    id: 'dynamic-taxonomy',
    figLabel: 'FIG. 09',
    tag: { zh: '路由与消歧', en: 'SMART ROUTING' },
    badge: { zh: '防误派护栏', en: 'Clarify Guard' },
    title: { zh: '动态领域分类生长与单对话意图消歧', en: 'Dynamic Domain Taxonomy & Intent Disambiguation' },
    subtitle: {
      zh: '识别全新任务域自动派生分类节点与路由规则，指令存在歧义时主动弹出确认卡片',
      en: 'Spawns new domain categories automatically and asks concise disambiguation cards on ambiguous follow-ups',
    },
    description: {
      zh: '在永续单对话入口下，路由器依据语义亲和度做三路分流：高契合度工作流自动续接，面对全新垂直课题自动通过 upsert_category 创建专属分类与归类规则，而面对「继续优化刚才那个方案」等模糊指代时，主动呈现候选子对话确认卡杜绝误派。',
      en: 'Evaluates incoming turns along three paths: high-affinity workflow reuse, automatic creation of bespoke domain categories for novel fields, and interactive multiple-choice disambiguation whenever a follow-up could match multiple sibling threads.',
    },
    accent: '#c45136',
    metrics: [
      { label: { zh: '分类树', en: 'Taxonomy' }, value: { zh: '动态自适应生长', en: 'Auto-Growing' } },
      { label: { zh: '消歧机制', en: 'Guardrail' }, value: { zh: '候选 + 新建 + 直答', en: '3-Way Clarify' } },
      { label: { zh: '本地安全', en: 'Hardening' }, value: { zh: 'CSRF + CSP 沙箱', en: 'CSRF + CSP' } },
    ],
    highlights: {
      zh: [
        '动态新建分类立即写入自动规则，后续同类子对话自动归位',
        '消歧卡片附带历史匹配依据、补充输入框与防重复提交幂等锁',
        '配合 Electron 系统托盘常驻、桌面原生通知与局部错误边界',
      ],
      en: [
        'Newly spawned domain categories immediately join automatic routing rules',
        'Clarification cards show match evidence, optional custom addenda, and idempotent locking',
        'Backed by Electron tray daemon, OS notifications, and isolated React ErrorBoundaries',
      ],
    },
    codeRef: 'server/orchestrator.mjs · ClarificationCard.tsx',
  },
];

export const MISSION_RUNS: MissionRun[] = [
  {
    id: 'distributed-service',
    tabLabel: { zh: '示例一 · 微服务全栈架构', en: 'Demo 1 · Full-Stack Service' },
    domainTag: { zh: '动态分类 · 跨类共享记忆', en: 'Dynamic Taxonomy · Cross-Recall' },
    totalMinutes: 14,
    baselineMinutes: 45,
    parallelFactor: '3.2×',
    tokensSavedPct: 68,
    qualityScore: 100,
    headline: { zh: '示例：14 分钟完成多模块微服务并行设计与联调', en: 'Example: 14 min parallel full-stack service architecture' },
    subline: {
      zh: '主控自动新建「分布式后端」分类，3 路子对话并行产出并被前端子对话跨类检索复用',
      en: 'Auto-created "Distributed Backend" category; 3 parallel outputs cross-recalled by an unrelated UI thread',
    },
    stages: [
      {
        id: 'svc-1',
        phase: 'main',
        startMin: 0,
        durationMin: 1,
        title: { zh: '识别新领域并并行派发 3 路子对话', en: 'Spawn domain category & fan out 3 sub-threads' },
        actor: { zh: '永续主控 · 路由引擎', en: 'Perpetual Main Router' },
        actionTag: 'upsert_category + dispatch ×3',
        summary: {
          zh: '示例任务触发自动新建「分布式后端」分类及路由关键词，同时并行拉起 OpenAPI 契约、存储层 Schema 与鉴权中间件三路子对话。',
          en: 'Spawns a new backend category with auto-rules and simultaneously fans out OpenAPI spec, database schema, and auth middleware sub-threads.',
        },
        deliverableNote: { zh: '主控仅回 1 句回执，输入框保持无阻塞', en: '1-line main ack; composer stays unblocked' },
        diagramId: 'dynamic-taxonomy',
      },
      {
        id: 'svc-2',
        phase: 'sub',
        startMin: 1,
        durationMin: 4,
        title: { zh: 'OpenAPI 3.1 接口契约与错误码定义', en: 'OpenAPI 3.1 contract & error code taxonomy' },
        actor: { zh: '子对话 #1 · 接口设计', en: 'Sub-Thread #1 · API Spec' },
        actionTag: 'dispatch_subtask + memory_upsert',
        summary: {
          zh: '完成全部 REST/SSE 契约与幂等键规范，并将核心端点与错误码字典写入共享记忆索引。',
          en: 'Defined REST/SSE endpoints and idempotency schemas, indexing canonical API contracts into Shared Memory.',
        },
        deliverableNote: { zh: '写入 1 条架构记忆并自动建立 256d 向量', en: '1 architecture memory indexed with 256d vector' },
        diagramId: 'non-blocking-main',
      },
      {
        id: 'svc-3',
        phase: 'sub',
        startMin: 5,
        durationMin: 4,
        title: { zh: '存储层索引建模与迁移脚本编写', en: 'Storage indexing & migration scripts' },
        actor: { zh: '子对话 #2 · 数据工程', en: 'Sub-Thread #2 · Storage' },
        actionTag: 'worktree + unit_tests',
        summary: {
          zh: '在独立分支完成 WAL 表结构、联合索引与基准压测，验证高并发读写下 p99 延迟低于阈值。',
          en: 'Implemented indexed schema and WAL migrations in an isolated worktree, verifying p99 latency under load.',
        },
        deliverableNote: { zh: 'PreDeliver 交付质检 100% 通过', en: 'PreDeliver Quality Gate 100%' },
        diagramId: 'git-worktree',
      },
      {
        id: 'svc-4',
        phase: 'memory',
        startMin: 9,
        durationMin: 3,
        title: { zh: '前端子对话跨分类无损召回后端契约', en: 'UI sub-thread cross-recalls backend API spec' },
        actor: { zh: '子对话 #3 · 前端交互域', en: 'Sub-Thread #3 · Frontend' },
        actionTag: 'lcm_grep + read_thread_context',
        summary: {
          zh: '不同分类下的前端子对话直接检索共享记忆与兄弟上下文快照，零人工复制即生成强类型 TypeScript SDK。',
          en: 'Frontend thread retrieves backend shared memory and sibling snapshots across categories to generate a typed SDK with zero copy-paste.',
        },
        deliverableNote: { zh: '跨分类共享记忆协同验证通过', en: 'Cross-category memory recall verified' },
        diagramId: 'hybrid-memory',
      },
      {
        id: 'svc-5',
        phase: 'gate',
        startMin: 12,
        durationMin: 2,
        title: { zh: '追问意图消歧确认 + 完整方案交付', en: 'Intent disambiguation + unified delivery' },
        actor: { zh: '消歧护栏 + 最终产出舱', en: 'Clarify Guard + Output Rail' },
        actionTag: 'clarify_intent → fold',
        summary: {
          zh: '面对模糊追问「继续优化刚才那个模块」，主控弹出候选确认卡，点选精确目标续接完成后以结构化报告送达右侧舱。',
          en: 'Ambiguous follow-up surfaces an interactive candidate card; one click resumes the exact target and delivers the unified report.',
        },
        deliverableNote: { zh: '主控极简播报 + 桌面系统通知送达', en: 'Concise main brief + native OS notification' },
        diagramId: 'yolo-cockpit',
      },
    ],
  },
  {
    id: 'worktree-refactor',
    tabLabel: { zh: '示例二 · 代码库隔离重构', en: 'Demo 2 · Worktree Refactor' },
    domainTag: { zh: 'Worktree · DAG · Hermes', en: 'Worktree · DAG · Hermes' },
    totalMinutes: 11,
    baselineMinutes: 36,
    parallelFactor: '3.3×',
    tokensSavedPct: 71,
    qualityScore: 100,
    headline: { zh: '示例：零冲突分支重构 + 自动接力回归与技能蒸馏', en: 'Example: Zero-conflict worktree refactor & skill distillation' },
    subline: {
      zh: '上游在隔离分支重构异步调度器，下游通过 DAG 依赖自动接力验收并蒸馏标准 SKILL.md 草稿',
      en: 'Upstream refactors an async scheduler in isolation; downstream auto-wakes via DAG to verify and distill a skill',
    },
    stages: [
      {
        id: 'ref-1',
        phase: 'main',
        startMin: 0,
        durationMin: 1,
        title: { zh: '声明两阶段任务依赖 DAG 图', en: 'Stage 2-tier Task Dependency DAG' },
        actor: { zh: '永续主控', en: 'Perpetual Main' },
        actionTag: 'task_key + depends_on',
        summary: {
          zh: '主控将「核心调度重构」设为上游节点，「全量基准压测」声明 depends_on 等待上游完工后自动接力。',
          en: 'Schedules core refactor as upstream and queues full regression benchmarking with depends_on.',
        },
        deliverableNote: { zh: '协作看板实时显示「⏳ 等待上游」状态', en: 'CollabBoard shows "Waiting Upstream"' },
        diagramId: 'task-dag',
      },
      {
        id: 'ref-2',
        phase: 'sub',
        startMin: 1,
        durationMin: 4,
        title: { zh: '自动建独立 Git Worktree 沙箱并打检查点', en: 'Auto-create Git Worktree & checkpoint commits' },
        actor: { zh: '上游子对话 · corda/sub_a', en: 'Upstream · corda/sub_a' },
        actionTag: 'ensureWorktreeForThread',
        summary: {
          zh: '在独立工作树实现限流器与连接池异步改造，每轮自动打检查点提交，主仓库工作区全程保持零改动。',
          en: 'Implements rate-limiter and async pool upgrades inside an isolated worktree while keeping host repo untouched.',
        },
        deliverableNote: { zh: '支持随时无损 Rewind 或 Fork 分支对比', en: 'Ready for lossless Rewind or Fork comparison' },
        diagramId: 'git-worktree',
      },
      {
        id: 'ref-3',
        phase: 'memory',
        startMin: 5,
        durationMin: 3,
        title: { zh: '上游完工瞬间自动注入 Diff 并唤醒下游', en: 'Auto-handoff wakes downstream verification' },
        actor: { zh: 'DAG 接力引擎', en: 'DAG Handoff Engine' },
        actionTag: 'triggerDependentSubThreads',
        summary: {
          zh: '上游完成折叠后立即透传改动摘要与测试命令至下游，下游自动执行全量回归与边界压力验证。',
          en: 'Upstream fold automatically injects change summary and test targets into downstream to complete full regression.',
        },
        deliverableNote: { zh: '端到端零人工复制上下文', en: 'Zero manual handoff required' },
        diagramId: 'task-dag',
      },
      {
        id: 'ref-4',
        phase: 'gate',
        startMin: 8,
        durationMin: 3,
        title: { zh: '内联 Diff 安全合并 + 蒸馏可复用 SKILL.md', en: 'Inline Diff safe merge + SKILL.md distill' },
        actor: { zh: '右侧产出舱 + 技能中枢', en: 'Output Rail + Skills Studio' },
        actionTag: 'worktree/merge + skills/distill',
        summary: {
          zh: '审阅红绿 Unified Diff 后一键安全合入主干（含脏树保护），并将此次规范化重构流程蒸馏为待审技能草稿。',
          en: 'Reviews color-coded unified diff, merges safely with dirty-tree checks, and distills the workflow into a reviewable SKILL.md draft.',
        },
        deliverableNote: { zh: '质检 100% · 技能草稿待人工审批生效', en: '100% gate · skill draft ready for review' },
        diagramId: 'hermes-skills',
      },
    ],
  },
  {
    id: 'literature-survey',
    tabLabel: { zh: '示例三 · 文献综述在途追加', en: 'Demo 3 · Literature Survey' },
    domainTag: { zh: '延迟合并交付 · 质检门禁', en: 'Coalesced Delivery · Quality Gate' },
    totalMinutes: 9,
    baselineMinutes: 28,
    parallelFactor: '3.1×',
    tokensSavedPct: 65,
    qualityScore: 100,
    headline: { zh: '示例：检索途中追加维度，自动合成为 1 份完整综述', en: 'Example: Mid-flight addenda coalesced into 1 unified survey' },
    subline: {
      zh: '系统综述执行期间追加「补充复现成本与开源协议对比」，自动暂缓初稿折叠并合并交付单一报告',
      en: 'Appending license & compute benchmarks mid-run defers Turn 1 fold and emits one cohesive paper review',
    },
    stages: [
      {
        id: 'lit-1',
        phase: 'main',
        startMin: 0,
        durationMin: 1,
        title: { zh: '主控秒级派发多源文献检索子对话', en: 'Main dispatches grounded literature survey' },
        actor: { zh: '永续主控', en: 'Perpetual Main' },
        actionTag: 'dispatch_subtask (research)',
        summary: {
          zh: '示例调研子对话按时间线整理多篇代表性论文的架构演进、评测基准与工程瓶颈，要求所有引用可溯源。',
          en: 'Dispatches grounded survey covering methodology evolution, standardized benchmarks, and engineering bottlenecks.',
        },
        deliverableNote: { zh: '独立上下文隔离，不污染永续主线', en: 'Isolated context keeps main thread lean' },
        diagramId: 'non-blocking-main',
      },
      {
        id: 'lit-2',
        phase: 'sub',
        startMin: 1,
        durationMin: 4,
        title: { zh: '运行中无缝追加「协议与算力对比」新要求', en: 'User appends license & compute comparison mid-run' },
        actor: { zh: '无阻塞主控 + 延迟队列', en: 'Non-Blocking Main + Queue' },
        actionTag: 'isAppendedRequirement=true',
        summary: {
          zh: '用户在主控追加新要求，系统识别同任务在途，自动延迟首轮折叠并在队列中合并为统一精炼轮次，杜绝拆成两份碎报告。',
          en: 'Detects active target thread, defers Turn 1 delivery, and coalesces appended criteria into a single refinement pass.',
        },
        deliverableNote: { zh: '保证最终只呈现 1 份完整终稿', en: 'Guarantees 1 unified final deliverable' },
        diagramId: 'yolo-cockpit',
      },
      {
        id: 'lit-3',
        phase: 'gate',
        startMin: 5,
        durationMin: 4,
        title: { zh: 'PreDeliver 结构完整性门禁 + 向量记忆沉淀', en: 'PreDeliver structural gate + vector indexing' },
        actor: { zh: '质检门禁 + 记忆引擎', en: 'Quality Gate + Memory' },
        actionTag: 'runPreDeliverGate + vector_index',
        summary: {
          zh: '核验 Markdown 对比总表、章节层级与代码围栏完整闭合后交付，核心结论同步写入混合记忆库供后续任务引用。',
          en: 'Verifies table structure and balanced Markdown fences before delivery, indexing key findings into Hybrid Memory.',
        },
        deliverableNote: { zh: '支持跨同义词检索核心结论', en: 'Synonym-aware vector recall ready' },
        diagramId: 'predeliver-gate',
      },
    ],
  },
  {
    id: 'visual-report',
    tabLabel: { zh: '示例四 · 沙箱可视化交付', en: 'Demo 4 · Sandboxed Visuals' },
    domainTag: { zh: '轮次溯源 · CSP 沙箱预览', en: 'Turn Provenance · CSP Sandbox' },
    totalMinutes: 8,
    baselineMinutes: 23,
    parallelFactor: '2.9×',
    tokensSavedPct: 62,
    qualityScore: 100,
    headline: { zh: '示例：严格轮次文件溯源 + 沙箱交互图表安全预览', en: 'Example: Strict turn file provenance & CSP-sandboxed charts' },
    subline: {
      zh: '自动排除只读参考文件污染，仅收录本轮新生成的图表资产并在隔离 CSP 沙箱中安全渲染',
      en: 'Blocks read-only reference files while serving newly generated interactive charts under strict CSP sandbox',
    },
    stages: [
      {
        id: 'vis-1',
        phase: 'main',
        startMin: 0,
        durationMin: 1,
        title: { zh: '高契合度可视化流水线自动复用', en: 'High-affinity visualization pipeline reuse' },
        actor: { zh: '智能路由引擎', en: 'Affinity Router' },
        actionTag: 'findHighlyMatchingReusableSubThread',
        summary: {
          zh: '示例任务触发工作流匹配，直接复用既有图表样式规范与导出脚本约定，同时保持新数据集输出目录严格独立。',
          en: 'Reuses established visualization conventions while enforcing strict output directory isolation for new data.',
        },
        deliverableNote: { zh: '不同主题自动新建干净子对话', en: 'Unrelated topics spawn fresh threads' },
        diagramId: 'dynamic-taxonomy',
      },
      {
        id: 'vis-2',
        phase: 'sub',
        startMin: 1,
        durationMin: 5,
        title: { zh: '生成多维实验图表 + 严密轮次资产溯源', en: 'Render charts + strict turn media provenance' },
        actor: { zh: '可视化子对话 · media-utils', en: 'Visual Thread · media-utils' },
        actionTag: 'discoverDeliverableMedia',
        summary: {
          zh: '溯源引擎忽略 read_file 触及的历史模板目录，仅采集本轮写入工具创建且位于当前时间窗内的新图表与 HTML 报告。',
          en: 'Excludes read-only template paths and captures exclusively newly written SVG/PNG/HTML outputs within the turn window.',
        },
        deliverableNote: { zh: '0 份历史旧文件误混入', en: 'Zero legacy file contamination' },
        diagramId: 'predeliver-gate',
      },
      {
        id: 'vis-3',
        phase: 'gate',
        startMin: 6,
        durationMin: 2,
        title: { zh: 'CSP 沙箱安全预览 + 主控 1 句完结播报', en: 'CSP sandbox preview + 1-line main brief' },
        actor: { zh: '沙箱网关 + 产出舱', en: 'Sandbox Gateway + Rail' },
        actionTag: 'CSP sandbox + local-media-dir',
        summary: {
          zh: '通过 sandbox CSP 与动态 <base> 网关安全加载交互报告与相对路径静态资源，同时彻底禁止沙箱页面访问本地 API。',
          en: 'Serves interactive HTML reports and relative assets safely under opaque sandbox CSP with connect-src none.',
        },
        deliverableNote: { zh: '安全边界与完整交互体验兼得', en: 'Strict isolation with full interactivity' },
        diagramId: 'yolo-cockpit',
      },
    ],
  },
];

export const RUNTIME_CHANNELS: RuntimeChannel[] = [
  {
    id: 'agy',
    title: { zh: 'Google Antigravity 官方 CLI (agy)', en: 'Google Antigravity Official CLI (agy)' },
    subtitle: { zh: '合规直连官方登录态 · 多系列模型 · 联网与子代理全链路', en: 'Official authenticated CLI · Multi-model catalog · Full web & subagent toolchain' },
    badge: { zh: '订阅直连', en: 'Subscription' },
    modelsCount: 'Multi-Tier',
    latencyMs: 128,
    budgetMs: 250,
    quotaNote: { zh: '5h + 7d 双环额度实时观测', en: 'Live 5h + 7d dual-ring quota' },
    accent: '#2558b8',
    routeNote: {
      zh: '经由官方 `agy -p --output-format stream-json` 合规运行，零凭证抓取；自动解析工具步骤、子代理态势与双窗口配额，适合深度调研与复杂工程。',
      en: 'Invokes official `agy -p --output-format stream-json` with zero credential scraping, live tool telemetry, and dual quota gauges.',
    },
    memFillPct: 36,
    memLabel: 'Context 18.4K / 128K',
    memTotal: { zh: '86% 预算余量', en: '86% Headroom' },
  },
  {
    id: 'codex',
    title: { zh: 'OpenAI Codex 官方 CLI (codex)', en: 'OpenAI Codex Official CLI (codex)' },
    subtitle: { zh: '官方 ChatGPT 订阅直连 · 强代码沙箱与工程执行', en: 'Official ChatGPT login · Sandboxed code execution & engineering' },
    badge: { zh: 'GPT 订阅', en: 'ChatGPT Plan' },
    modelsCount: 'Code-Ready',
    latencyMs: 112,
    budgetMs: 250,
    quotaNote: { zh: 'app-server JSON-RPC 实时限额', en: 'Live app-server rateLimits RPC' },
    accent: '#1a7f72',
    routeNote: {
      zh: '经由官方 `codex exec --json` 与 `app-server` 读取实时限额，搭配 Corda Git Worktree 隔离沙箱成为并行重度代码改造主力。',
      en: 'Pairs official `codex exec --json` and `app-server` rate limits with Corda Git Worktree isolation for parallel engineering.',
    },
    memFillPct: 30,
    memLabel: 'Context 14.8K / 128K',
    memTotal: { zh: '88% 预算余量', en: '88% Headroom' },
  },
  {
    id: 'compat',
    title: { zh: '标准 OpenAI 兼容 API / 本地 Ollama', en: 'OpenAI-Compatible API / Local Ollama' },
    subtitle: { zh: '直调纯模型 HTTP 流 · 零双层嵌套开销 · 极速路由与摘要', en: 'Direct pure-model HTTP streaming · Zero nested-agent overhead · Fast routing' },
    badge: { zh: '纯 API 直连', en: 'Direct API' },
    modelsCount: 'Any Model',
    latencyMs: 64,
    budgetMs: 250,
    quotaNote: { zh: '本地或云端模型弹性接入', en: 'Elastic local or cloud scaling' },
    accent: '#c97a10',
    routeNote: {
      zh: '直连标准 `/v1/chat/completions` 接口，彻底消除嵌套 CLI 启动延迟与提示词摩擦，适合主控快脑路由与 Sleep-Time 后台语义整理。',
      en: 'Calls standard `/v1/chat/completions` directly — eliminating nested startup latency for fast routing, embeddings, and Sleep-Time consolidation.',
    },
    memFillPct: 22,
    memLabel: 'Fast-Brain 9.2K',
    memTotal: { zh: '64ms 示例首字', en: '64ms TTFT Demo' },
  },
];

export const ARCH_PILLARS: Record<
  ArchTreemapModule['pillar'],
  { label: { zh: string; en: string }; color: string }
> = {
  memory: { label: { zh: 'Letta + LCM 混合记忆', en: 'Letta + LCM Hybrid Memory' }, color: '#c97a10' },
  orchestration: { label: { zh: '无阻塞并行与 DAG 编排', en: 'Non-Blocking & DAG Orchestration' }, color: '#2558b8' },
  isolation: { label: { zh: 'Git Worktree 与分叉回溯', en: 'Git Worktree & Fork/Rewind' }, color: '#1a7f72' },
  skills: { label: { zh: '渐进技能库与 Hermes 蒸馏', en: 'Progressive Skills & Hermes Distill' }, color: '#4d8b31' },
  ui: { label: { zh: 'Obsidian Prism 光学交互', en: 'Obsidian Prism Optical UI' }, color: '#6549b8' },
  security: { label: { zh: 'P0 安全护栏与桌面常驻', en: 'P0 Security & Desktop Tray' }, color: '#c43b52' },
};

export const ARCH_MODULES: ArchTreemapModule[] = [
  {
    id: 'mod-lcm',
    name: { zh: 'Lossless-Claw 不可变存储与金字塔 DAG', en: 'Lossless-Claw Immutable DAG' },
    pillar: 'memory',
    weight: 22,
    stat: { zh: 'Depth 0→4 · 100% 原始留存', en: 'Depth 0→4 · 100% Verbatim' },
    summary: {
      zh: 'SQLite WAL 不可变存储 + 多层级摘要金字塔 + lcm_grep / lcm_expand 毫秒级逐字回溯。',
      en: 'Immutable SQLite WAL store + multi-tier summary pyramid + millisecond verbatim lcm_expand.',
    },
    artwork: './art/card-memory.jpg',
    diagramId: 'lossless-lcm',
  },
  {
    id: 'mod-vector',
    name: { zh: 'Letta Core + 双语语义向量召回', en: 'Letta Core & 256d Vector RRF' },
    pillar: 'memory',
    weight: 16,
    stat: { zh: '256-dim 双语向量 + CJK FTS5', en: '256d Bilingual Vec + FTS5' },
    summary: {
      zh: '核心记忆块常驻 + 分类共享记忆双索引 RRF 融合排序 + 语义重复自动 supersede + Markdown 镜像。',
      en: 'Always-on Core blocks + RRF fusion of 256d bilingual concept vectors & FTS5 + semantic deduplication.',
    },
    artwork: './art/card-scientific.jpg',
    diagramId: 'hybrid-memory',
  },
  {
    id: 'mod-orch',
    name: { zh: '方案 D 无阻塞并发主控与快慢双脑', en: 'Scheme D Non-Blocking Orchestrator' },
    pillar: 'orchestration',
    weight: 21,
    stat: { zh: '2–8 路主控并发 · 单路 Abort', en: '2–8 Main Lanes · Per-Run Abort' },
    summary: {
      zh: '独立 runId 并发上下文 + 排队/置顶/移除控制 + 运行中追加延迟合并为 1 份完整交付。',
      en: 'Independent runId streams + queue promotion + deferred coalesced delivery for in-flight addenda.',
    },
    artwork: './art/card-dag.jpg',
    diagramId: 'non-blocking-main',
  },
  {
    id: 'mod-dag',
    name: { zh: '任务阶段依赖 DAG 与 PreDeliver 质检', en: 'Task DAG Handoff & PreDeliver Gate' },
    pillar: 'orchestration',
    weight: 14,
    stat: { zh: '自动接力唤醒 · 1 轮自愈', en: 'Auto Fan-In Wake · 1× Self-Heal' },
    summary: {
      zh: '上游完成自动注入成果并唤醒下游 + 6 维交付质检门禁（防空答/断围栏/丢媒体）与自动自愈。',
      en: 'Automatic upstream deliverable injection + 6-point PreDeliver verification & 1-pass self-heal.',
    },
    artwork: './art/card-dag.jpg',
    diagramId: 'task-dag',
  },
  {
    id: 'mod-worktree',
    name: { zh: 'Git Worktree 并行沙箱与安全合并', en: 'Git Worktree Sandbox & Diff Merge' },
    pillar: 'isolation',
    weight: 16,
    stat: { zh: 'corda/* 隔离树 · 零壳注入', en: 'corda/* Trees · Shell-Free' },
    summary: {
      zh: '并行代码子对话自动分支隔离 + 红绿 Unified Diff 审阅 + 脏树保护拒合与冲突自动回滚。',
      en: 'Automatic corda/* branch isolation + color-coded unified diff review + dirty-host merge protection.',
    },
    artwork: './art/card-worktree.jpg',
    diagramId: 'git-worktree',
  },
  {
    id: 'mod-fork',
    name: { zh: '回合级检查点 · Fork 分叉与无损 Rewind', en: 'Turn Checkpoints · Fork & Lossless Rewind' },
    pillar: 'isolation',
    weight: 10,
    stat: { zh: 'thread_checkpoints 无损归档', en: 'Lossless Turn Checkpoints' },
    summary: {
      zh: '任意消息一键克隆分支独立探索，或无损回溯时间线并将被撤回尾段自动归档至快照表。',
      en: 'Clone any turn into an exploratory branch or rewind cleanly with archived tail snapshots.',
    },
    artwork: './art/card-worktree.jpg',
  },
  {
    id: 'mod-skills',
    name: { zh: '渐进式技能融合与 Hermes 自演进蒸馏', en: 'Progressive Skills & Hermes Distillation' },
    pillar: 'skills',
    weight: 15,
    stat: { zh: 'L1/L2 披露 · Draft → Promote', en: 'L1/L2 Lazy · Draft → Promote' },
    summary: {
      zh: '渐进式按需挂载标准 SKILL.md，并从高质量子对话自动蒸馏待审草稿，审批后热加载生效。',
      en: 'Progressive-disclosure mounting of standard SKILL.md catalogs plus reviewable workflow distillation.',
    },
    artwork: './art/card-memory.jpg',
    diagramId: 'hermes-skills',
  },
  {
    id: 'mod-yolo',
    name: { zh: 'Obsidian Prism 光学动效与 YOLO 驾驶舱', en: 'Obsidian Prism Motion & YOLO Cockpit' },
    pillar: 'ui',
    weight: 16,
    stat: { zh: '4 套深浅主题 · 合成层物理动效', en: '4 Themes · Optical Motion' },
    summary: {
      zh: '晶曜浅色/暖雪花石/曜黑深色/暖炭黑四主题 + 流体上下文瓶 + 棱镜追光卡与最终产出舱。',
      en: '4 porcelain/obsidian themes + shallow-water context vial + prism rim tracking & tiered output rail.',
    },
    artwork: './art/card-cockpit.jpg',
    diagramId: 'yolo-cockpit',
  },
  {
    id: 'mod-sec',
    name: { zh: 'CSRF Token 防线 · HTML 沙箱与托盘常驻', en: 'CSRF Token · HTML Sandbox & Tray Daemon' },
    pillar: 'security',
    weight: 12,
    stat: { zh: '17/17 E2E · 局部错误边界', en: '17/17 E2E · Error Boundaries' },
    summary: {
      zh: '会话级 X-Corda-Token 防跨站终端执行 + CSP sandbox 预览网关 + Electron 托盘常驻与原生通知。',
      en: 'Per-session X-Corda-Token CSRF guard + CSP sandbox HTML gateway + Electron tray & native notifications.',
    },
    artwork: './art/card-cockpit.jpg',
    diagramId: 'predeliver-gate',
  },
];
