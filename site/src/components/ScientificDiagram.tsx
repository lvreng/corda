import React from 'react';
import type { Lang } from '../data/content';

export type DiagramId =
  | 'yolo-cockpit'
  | 'non-blocking-main'
  | 'task-dag'
  | 'git-worktree'
  | 'predeliver-gate'
  | 'hybrid-memory'
  | 'lossless-lcm'
  | 'hermes-skills'
  | 'dynamic-taxonomy';

interface ScientificDiagramProps {
  id: DiagramId;
  lang: Lang;
  variant?: 'dark' | 'paper';
  compact?: boolean;
  className?: string;
}

const FIG_NUM: Record<DiagramId, string> = {
  'yolo-cockpit': 'FIG. 01',
  'non-blocking-main': 'FIG. 02',
  'task-dag': 'FIG. 03',
  'git-worktree': 'FIG. 04',
  'predeliver-gate': 'FIG. 05',
  'hybrid-memory': 'FIG. 06',
  'lossless-lcm': 'FIG. 07',
  'hermes-skills': 'FIG. 08',
  'dynamic-taxonomy': 'FIG. 09',
};

/**
 * Publication-grade SVG systems architecture figures (Nature / NeurIPS / Distill.pub aesthetic).
 * Razor-sharp vector lines, orthogonal signal routing, mathematical notation, zero garbled raster text,
 * and automatic zh-CN / EN bilingual diagram labels.
 */
export const ScientificDiagram: React.FC<ScientificDiagramProps> = ({
  id,
  lang,
  variant = 'dark',
  compact = false,
  className = '',
}) => {
  const isPaper = variant === 'paper';
  const bg = isPaper ? '#f8fafc' : '#0b101b';
  const grid = isPaper ? 'rgba(21,34,56,0.065)' : 'rgba(130,164,226,0.08)';
  const nodeBg = isPaper ? '#ffffff' : '#121a2b';
  const nodeBgSoft = isPaper ? '#f1f5f9' : '#0f1625';
  const stroke = isPaper ? '#94a3b8' : '#334669';
  const strokeStrong = isPaper ? '#334155' : '#647ca8';
  const ink = isPaper ? '#0f172a' : '#eaf0fb';
  const muted = isPaper ? '#475569' : '#8ea2c5';
  const cobalt = isPaper ? '#2558b8' : '#5b95ff';
  const amber = isPaper ? '#c97a10' : '#f0a63a';
  const teal = isPaper ? '#1a7f72' : '#34c3a9';
  const rose = isPaper ? '#c43b52' : '#ff6680';
  const violet = isPaper ? '#6549b8' : '#a288ff';

  const zh = lang === 'zh';
  const reactId = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const uid = `${id}-${variant}-${reactId}`;

  return (
    <svg
      viewBox="0 0 640 380"
      className={`sci-diagram ${isPaper ? 'is-paper' : 'is-dark'} ${compact ? 'is-compact' : ''} ${className}`.trim()}
      role="img"
      aria-label={`${FIG_NUM[id]} ${id}`}
    >
      <defs>
        <pattern id={`grid-${uid}`} width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke={grid} strokeWidth="0.9" />
        </pattern>
        <marker id={`arr-c-${uid}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={cobalt} />
        </marker>
        <marker id={`arr-a-${uid}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={amber} />
        </marker>
        <marker id={`arr-t-${uid}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={teal} />
        </marker>
        <marker id={`arr-r-${uid}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={rose} />
        </marker>
        <marker id={`arr-s-${uid}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={strokeStrong} />
        </marker>
      </defs>

      {/* Precision Paper / Obsidian Blueprint Grid */}
      <rect x="0" y="0" width="640" height="380" fill={bg} />
      <rect x="0" y="0" width="640" height="380" fill={`url(#grid-${uid})`} />

      {/* Subtle Academic Border Hairline & Corner Tick Marks */}
      <rect x="14" y="14" width="612" height="352" rx="10" fill="none" stroke={stroke} strokeOpacity="0.35" strokeWidth="1" />
      {!compact && (
        <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fontSize="10" fill={muted}>
          <text x="26" y="34" fontWeight="700" fill={amber}>{FIG_NUM[id]}</text>
          <text x="80" y="34" opacity="0.82">CORDA 2.0 · SYSTEM ARCHITECTURE SCHEMATIC</text>
          <text x="614" y="34" textAnchor="end" opacity="0.65">SCALE 1:1</text>
        </g>
      )}

      {/* =================================================================
          FIG. 01 — Dual-Zone Output Isolation & Single-Window Control Bus
         ================================================================= */}
      {id === 'yolo-cockpit' && (
        <g>
          {/* Left: Perpetual Main Controller */}
          <rect x="38" y="84" width="176" height="196" rx="10" fill={nodeBg} stroke={cobalt} strokeWidth="1.5" />
          <text x="52" y="108" fontSize="11" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">CONTROL PLANE</text>
          <text x="52" y="128" fontSize="13.5" fontWeight="700" fill={ink}>{zh ? '永续主控中枢' : 'Perpetual Main'}</text>
          <rect x="52" y="142" width="148" height="44" rx="6" fill={nodeBgSoft} stroke={stroke} strokeWidth="1" />
          <text x="62" y="160" fontSize="11" fontWeight="600" fill={ink}>{zh ? '极简播报通道' : 'Concise Brief'}</text>
          <text x="62" y="176" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">len(brief) ≤ 60 chars</text>

          <rect x="52" y="198" width="148" height="68" rx="6" fill={nodeBgSoft} stroke={stroke} strokeWidth="1" />
          <text x="62" y="216" fontSize="11" fontWeight="600" fill={ink}>{zh ? '遥测与双环配额' : 'Quota & Telemetry'}</text>
          <circle cx="80" cy="242" r="14" fill="none" stroke={stroke} strokeWidth="2.5" />
          <circle cx="80" cy="242" r="14" fill="none" stroke={cobalt} strokeWidth="2.5" strokeDasharray="68 20" />
          <circle cx="80" cy="242" r="9" fill="none" stroke={amber} strokeWidth="2" strokeDasharray="44 14" />
          <text x="104" y="238" fontSize="10" fill={ink} fontFamily="ui-monospace, monospace">5h: 92%</text>
          <text x="104" y="253" fontSize="10" fill={amber} fontFamily="ui-monospace, monospace">7d: 78%</text>

          {/* Center: Routing & Artifact Classifier */}
          <rect x="262" y="138" width="112" height="88" rx="8" fill={nodeBg} stroke={amber} strokeWidth="1.5" />
          <text x="318" y="162" textAnchor="middle" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">ROUTER</text>
          <text x="318" y="182" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '分层产物分流' : 'Tier Splitter'}</text>
          <text x="318" y="200" textAnchor="middle" fontSize="8.4" fill={muted} fontFamily="ui-monospace, monospace">tier ∈ &#123;final, proc&#125;</text>
          <text x="318" y="215" textAnchor="middle" fontSize="9.5" fill={teal}>{zh ? '轮次溯源过滤' : 'Turn Provenance'}</text>

          {/* Arrows Main -> Splitter */}
          <path d="M 214 182 L 260 182" fill="none" stroke={cobalt} strokeWidth="1.6" markerEnd={`url(#arr-c-${uid})`} />

          {/* Right Top: Final Deliverables Rail */}
          <rect x="424" y="68" width="178" height="104" rx="10" fill={nodeBg} stroke={teal} strokeWidth="1.6" />
          <text x="438" y="90" fontSize="10.5" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">TIER-1 · FINAL OUTPUT</text>
          <text x="438" y="110" fontSize="13" fontWeight="700" fill={ink}>{zh ? '最终产出结果舱' : 'Final Deliverables'}</text>
          <text x="438" y="130" fontSize="10.5" fill={muted}>{zh ? '· 结构化完整报告 / 表格' : '· Structured Markdown Reports'}</text>
          <text x="438" y="146" fontSize="10.5" fill={muted}>{zh ? '· 沙箱 HTML / 动图 / Diff' : '· Sandboxed HTML / Media / Diff'}</text>
          <text x="438" y="162" fontSize="10" fill={teal} fontFamily="ui-monospace, monospace">✓ PreDeliver Gate Verified</text>

          {/* Right Bottom: Process Artifacts & Runtime Shell */}
          <rect x="424" y="196" width="178" height="106" rx="10" fill={nodeBg} stroke={strokeStrong} strokeWidth="1.3" strokeDasharray="4 3" />
          <text x="438" y="218" fontSize="10.5" fontWeight="700" fill={muted} fontFamily="ui-monospace, monospace">TIER-2 · PROCESS LOGS</text>
          <text x="438" y="238" fontSize="13" fontWeight="700" fill={ink}>{zh ? '过程产物与终端' : 'Process & Shell'}</text>
          <text x="438" y="258" fontSize="10.5" fill={muted}>{zh ? '· 任务派发回执 / 记忆入库' : '· Dispatch & Memory Receipts'}</text>
          <text x="438" y="274" fontSize="10.5" fill={muted}>{zh ? '· CLI 工具实时标准输出流' : '· Live CLI Tool Stdout Stream'}</text>
          <text x="438" y="290" fontSize="10" fill={amber} fontFamily="ui-monospace, monospace">$ X-Corda-Token Guarded</text>

          {/* Orthogonal Branches Splitter -> Right Panels */}
          <path d="M 374 164 L 398 164 L 398 118 L 422 118" fill="none" stroke={teal} strokeWidth="1.6" markerEnd={`url(#arr-t-${uid})`} />
          <path d="M 374 200 L 398 200 L 398 248 L 422 248" fill="none" stroke={strokeStrong} strokeWidth="1.4" strokeDasharray="4 3" markerEnd={`url(#arr-s-${uid})`} />

          {/* Bottom invariant note */}
          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '不变式：主对话零长文堆叠 · 过程日志与终产结果严格隔离' : 'Invariant: Main stays O(1) concise · Final outputs strictly isolated from process noise'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 02 — Scheme D Non-Blocking Concurrency & Queue Scheduler
         ================================================================= */}
      {id === 'non-blocking-main' && (
        <g>
          {/* Left: Non-Blocking Input */}
          <rect x="34" y="132" width="122" height="96" rx="8" fill={nodeBg} stroke={cobalt} strokeWidth="1.5" />
          <text x="95" y="156" textAnchor="middle" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">USER STREAM</text>
          <text x="95" y="177" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '永不锁死输入' : 'Non-Blocking'}</text>
          <text x="95" y="196" textAnchor="middle" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">q₁, q₂, q₃, ...</text>
          <text x="95" y="214" textAnchor="middle" fontSize="9.8" fill={teal}>Async 202 ACK</text>

          {/* Center Top: Parallel Main Slots (2..8) */}
          <rect x="200" y="64" width="234" height="148" rx="10" fill={nodeBgSoft} stroke={cobalt} strokeWidth="1.3" strokeDasharray="5 3" />
          <text x="214" y="84" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">
            {zh ? '主控并发池 (MAX CONCURRENCY K = 4..8)' : 'MAIN CONCURRENCY POOL (K = 4..8)'}
          </text>

          {[
            { y: 96, idTxt: 'run_01', lbl: zh ? '流式推理 + 独立 Abort' : 'Stream + AbortCtrl', c: cobalt },
            { y: 132, idTxt: 'run_02', lbl: zh ? '并发派发子任务' : 'Parallel Dispatch', c: amber },
            { y: 168, idTxt: 'run_03', lbl: zh ? '瞬时检索 / 消歧' : 'Instant Recall', c: teal },
          ].map((slot) => (
            <g key={slot.idTxt}>
              <rect x="214" y={slot.y} width="206" height="28" rx="6" fill={nodeBg} stroke={slot.c} strokeWidth="1.2" />
              <text x="224" y={slot.y + 18} fontSize="10.2" fontWeight="700" fill={slot.c} fontFamily="ui-monospace, monospace">{slot.idTxt}</text>
              <text x="278" y={slot.y + 18} fontSize="11" fill={ink}>{slot.lbl}</text>
              <circle cx="406" cy={slot.y + 14} r="4.5" fill={rose} opacity="0.85" />
            </g>
          ))}

          {/* Center Bottom: Overflow FIFO Queue */}
          <rect x="200" y="232" width="234" height="72" rx="10" fill={nodeBg} stroke={amber} strokeWidth="1.3" />
          <text x="214" y="252" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">OVERFLOW & APPEND QUEUE</text>
          <text x="214" y="272" fontSize="11.5" fontWeight="600" fill={ink}>{zh ? '超额排队 / 运行中追加延迟合并' : 'Overflow FIFO & Deferred Coalesce'}</text>
          <text x="214" y="290" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">promote() · cancel() · 1 unified fold</text>

          {/* Right: Per-Sub-Thread Serial Mutex */}
          <rect x="478" y="96" width="128" height="172" rx="10" fill={nodeBg} stroke={teal} strokeWidth="1.5" />
          <text x="542" y="120" textAnchor="middle" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">WORKSPACE SAFE</text>
          <text x="542" y="140" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '子对话串行锁' : 'Sub-Thread Lock'}</text>
          <rect x="492" y="156" width="100" height="32" rx="6" fill={nodeBgSoft} stroke={stroke} />
          <text x="542" y="176" textAnchor="middle" fontSize="10.2" fill={ink} fontFamily="ui-monospace, monospace">Sub A: t₁ → t₂</text>
          <rect x="492" y="198" width="100" height="32" rx="6" fill={nodeBgSoft} stroke={stroke} />
          <text x="542" y="218" textAnchor="middle" fontSize="10.2" fill={ink} fontFamily="ui-monospace, monospace">Sub B: t₁ → t₂</text>
          <text x="542" y="252" textAnchor="middle" fontSize="9.8" fill={muted}>{zh ? '零文件写入竞态' : 'Zero write races'}</text>

          {/* Signal lines */}
          <path d="M 156 164 L 178 164 L 178 136 L 198 136" fill="none" stroke={cobalt} strokeWidth="1.6" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 156 196 L 178 196 L 178 268 L 198 268" fill="none" stroke={amber} strokeWidth="1.4" strokeDasharray="4 3" markerEnd={`url(#arr-a-${uid})`} />
          <path d="M 434 146 L 476 146" fill="none" stroke={teal} strokeWidth="1.6" markerEnd={`url(#arr-t-${uid})`} />
          <path d="M 434 268 L 456 268 L 456 214 L 476 214" fill="none" stroke={amber} strokeWidth="1.4" markerEnd={`url(#arr-a-${uid})`} />

          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '调度模型：主控多路并行 (M:N) + 单子对话严格串行互斥 (1:1)' : 'Concurrency Model: Multi-Lane Main (M:N) + Per-SubThread Serial Mutex (1:1)'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 03 — Topological Stage Dependency DAG & Auto-Handoff
         ================================================================= */}
      {id === 'task-dag' && (
        <g>
          {/* Stage 0: Planner */}
          <rect x="34" y="142" width="114" height="78" rx="8" fill={nodeBg} stroke={cobalt} strokeWidth="1.5" />
          <text x="91" y="164" textAnchor="middle" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">STAGE 0</text>
          <text x="91" y="185" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '主控 DAG 编排' : 'DAG Planner'}</text>
          <text x="91" y="204" textAnchor="middle" fontSize="9.8" fill={muted} fontFamily="ui-monospace, monospace">task_key + deps</text>

          {/* Stage 1: Parallel Upstream Nodes */}
          <rect x="196" y="76" width="136" height="74" rx="8" fill={nodeBg} stroke={teal} strokeWidth="1.5" />
          <text x="210" y="97" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">T₁ · DONE ✓</text>
          <text x="210" y="117" fontSize="12" fontWeight="700" fill={ink}>{zh ? '上游：契约设计' : 'Upstream: Spec'}</text>
          <text x="210" y="135" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">artifact_1 + summary</text>

          <rect x="196" y="212" width="136" height="74" rx="8" fill={nodeBg} stroke={teal} strokeWidth="1.5" />
          <text x="210" y="233" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">T₂ · DONE ✓</text>
          <text x="210" y="253" fontSize="12" fontWeight="700" fill={ink}>{zh ? '上游：模块实现' : 'Upstream: Build'}</text>
          <text x="210" y="271" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">artifact_2 + diff</text>

          {/* Barrier Join Gate */}
          <polygon points="394,148 430,181 394,214 358,181" fill={nodeBg} stroke={amber} strokeWidth="1.7" />
          <text x="394" y="178" textAnchor="middle" fontSize="9.5" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">JOIN</text>
          <text x="394" y="192" textAnchor="middle" fontSize="9.5" fontWeight="700" fill={ink} fontFamily="ui-monospace, monospace">∀ done</text>

          {/* Stage 2: Downstream Auto-Woken Node */}
          <rect x="466" y="126" width="140" height="110" rx="10" fill={nodeBg} stroke={violet} strokeWidth="1.6" />
          <text x="480" y="148" fontSize="10" fontWeight="700" fill={violet} fontFamily="ui-monospace, monospace">T₃ · AUTO-WAKE</text>
          <text x="480" y="168" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '下游：集成验证' : 'Downstream: Verify'}</text>
          <text x="480" y="187" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">depends_on:[T₁,T₂]</text>
          <rect x="480" y="198" width="112" height="24" rx="5" fill={nodeBgSoft} stroke={amber} strokeWidth="1" />
          <text x="536" y="214" textAnchor="middle" fontSize="9.8" fontWeight="600" fill={amber}>handoff_payload</text>

          {/* Orthogonal Connectors */}
          <path d="M 148 168 L 172 168 L 172 113 L 194 113" fill="none" stroke={cobalt} strokeWidth="1.5" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 148 194 L 172 194 L 172 249 L 194 249" fill="none" stroke={cobalt} strokeWidth="1.5" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 332 113 L 394 113 L 394 146" fill="none" stroke={teal} strokeWidth="1.6" markerEnd={`url(#arr-t-${uid})`} />
          <path d="M 332 249 L 394 249 L 394 216" fill="none" stroke={teal} strokeWidth="1.6" markerEnd={`url(#arr-t-${uid})`} />
          <path d="M 430 181 L 464 181" fill="none" stroke={amber} strokeWidth="1.8" markerEnd={`url(#arr-a-${uid})`} />

          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '唤醒条件：wake(v) ⇔ ∀ u ∈ depends_on(v), status(u) = done' : 'Wake Condition: wake(v) ⇔ ∀ u ∈ depends_on(v), status(u) = done'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 04 — Parallel Git Worktree Branch Isolation & Safe Merge
         ================================================================= */}
      {id === 'git-worktree' && (
        <g>
          {/* Base Main Trunk */}
          <line x1="60" y1="184" x2="584" y2="184" stroke={strokeStrong} strokeWidth="2.4" />
          <circle cx="84" cy="184" r="7" fill={nodeBg} stroke={cobalt} strokeWidth="2.2" />
          <text x="84" y="210" textAnchor="middle" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">HEAD (main)</text>

          {/* Upper Isolated Worktree Branch A */}
          <path d="M 91 180 C 132 180, 140 98, 186 98 L 418 98 C 454 98, 466 178, 496 182" fill="none" stroke={teal} strokeWidth="2" />
          <rect x="190" y="68" width="224" height="58" rx="8" fill={nodeBg} stroke={teal} strokeWidth="1.4" />
          <text x="204" y="88" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">.corda-worktrees/sub_a</text>
          <text x="204" y="106" fontSize="11.5" fontWeight="600" fill={ink}>{zh ? '隔离分支 corda/sub_a' : 'Branch corda/sub_a'}</text>
          <text x="356" y="106" fontSize="10.5" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">+42</text>
          <text x="386" y="106" fontSize="10.5" fontWeight="700" fill={rose} fontFamily="ui-monospace, monospace">-9</text>
          {/* Checkpoint pins */}
          <circle cx="242" cy="98" r="4.5" fill={amber} />
          <circle cx="314" cy="98" r="4.5" fill={amber} />

          {/* Lower Isolated Worktree Branch B */}
          <path d="M 91 188 C 132 188, 140 270, 186 270 L 418 270" fill="none" stroke={violet} strokeWidth="1.8" strokeDasharray="5 3" />
          <rect x="190" y="242" width="224" height="56" rx="8" fill={nodeBg} stroke={violet} strokeWidth="1.3" />
          <text x="204" y="262" fontSize="10" fontWeight="700" fill={violet} fontFamily="ui-monospace, monospace">.corda-worktrees/sub_b</text>
          <text x="204" y="280" fontSize="11.5" fontWeight="600" fill={ink}>{zh ? '并行实验分支 (可丢弃)' : 'Parallel Branch (Discardable)'}</text>
          <circle cx="268" cy="270" r="4.5" fill={amber} />

          {/* Merge Safety Guard Box */}
          <rect x="466" y="138" width="138" height="92" rx="9" fill={nodeBg} stroke={amber} strokeWidth="1.6" />
          <text x="535" y="159" textAnchor="middle" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">SAFE MERGE GATE</text>
          <text x="535" y="179" textAnchor="middle" fontSize="11.5" fontWeight="700" fill={ink}>{zh ? '脏树校验 + 审阅' : 'Dirty-Tree Guard'}</text>
          <text x="535" y="198" textAnchor="middle" fontSize="9.8" fill={teal} fontFamily="ui-monospace, monospace">clean → merge --no-ff</text>
          <text x="535" y="214" textAnchor="middle" fontSize="9.8" fill={rose} fontFamily="ui-monospace, monospace">conflict → --abort</text>

          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '安全保障：execFileSync("git", args) 零 Shell 注入 · 主仓库脏改动拒绝覆盖' : 'Safety: execFileSync("git", args) zero-shell-injection · refuses dirty host merge'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 05 — PreDeliver Verification Pipeline & 1-Pass Self-Heal
         ================================================================= */}
      {id === 'predeliver-gate' && (
        <g>
          {/* Input Candidate */}
          <rect x="34" y="138" width="110" height="76" rx="8" fill={nodeBg} stroke={cobalt} strokeWidth="1.5" />
          <text x="89" y="162" textAnchor="middle" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">CANDIDATE</text>
          <text x="89" y="182" textAnchor="middle" fontSize="12" fontWeight="700" fill={ink}>{zh ? '子对话草稿' : 'Draft Reply'}</text>
          <text x="89" y="199" textAnchor="middle" fontSize="9.8" fill={muted}>text + media[]</text>

          {/* 4-Stage Deterministic Verifier Pipeline */}
          <rect x="184" y="72" width="234" height="208" rx="10" fill={nodeBgSoft} stroke={amber} strokeWidth="1.5" />
          <text x="198" y="94" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">PREDELIVER GATE CHECKS</text>

          {[
            { y: 108, k: 'C1', t: zh ? '正文有效性 & 零工具回显' : 'Non-Empty & Anti-Tool-Echo', c: teal },
            { y: 146, k: 'C2', t: zh ? '代码块围栏自动闭合修复' : 'Auto-Close Unbalanced Fences', c: cobalt },
            { y: 184, k: 'C3', t: zh ? '媒体文件路径存在与非空校验' : 'Physical Media File Verification', c: amber },
            { y: 222, k: 'C4', t: zh ? '报告结构 & hooks.json 自定义' : 'Report Structure & Custom Hooks', c: violet },
          ].map((chk) => (
            <g key={chk.k}>
              <rect x="198" y={chk.y} width="206" height="30" rx="6" fill={nodeBg} stroke={stroke} />
              <text x="208" y={chk.y + 19} fontSize="10" fontWeight="700" fill={chk.c} fontFamily="ui-monospace, monospace">{chk.k}</text>
              <text x="234" y={chk.y + 19} fontSize="11" fill={ink}>{chk.t}</text>
            </g>
          ))}

          {/* Pass -> Output Rail */}
          <rect x="466" y="88" width="138" height="72" rx="9" fill={nodeBg} stroke={teal} strokeWidth="1.6" />
          <text x="535" y="110" textAnchor="middle" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">SCORE = 100% ✓</text>
          <text x="535" y="130" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '放行至最终产出' : 'Deliver to Rail'}</text>
          <text x="535" y="147" textAnchor="middle" fontSize="9.8" fill={muted}>quality_gate badge</text>

          {/* Fail -> 1-Pass Self-Heal Feedback Loop */}
          <rect x="466" y="198" width="138" height="72" rx="9" fill={nodeBg} stroke={rose} strokeWidth="1.5" />
          <text x="535" y="220" textAnchor="middle" fontSize="10" fontWeight="700" fill={rose} fontFamily="ui-monospace, monospace">FAIL (1-PASS MAX)</text>
          <text x="535" y="240" textAnchor="middle" fontSize="12" fontWeight="700" fill={ink}>{zh ? '定向自愈修复' : 'Targeted Self-Heal'}</text>
          <text x="535" y="257" textAnchor="middle" fontSize="9.8" fill={muted}>repairReason → retry</text>

          {/* Arrows */}
          <path d="M 144 176 L 182 176" fill="none" stroke={cobalt} strokeWidth="1.6" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 418 124 L 464 124" fill="none" stroke={teal} strokeWidth="1.6" markerEnd={`url(#arr-t-${uid})`} />
          <path d="M 418 234 L 464 234" fill="none" stroke={rose} strokeWidth="1.5" markerEnd={`url(#arr-r-${uid})`} />
          <path d="M 535 270 L 535 308 L 89 308 L 89 216" fill="none" stroke={rose} strokeWidth="1.3" strokeDasharray="4 3" markerEnd={`url(#arr-r-${uid})`} />

          <text x="320" y="346" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '门禁闭环：确定性静态自修 + 严重缺陷最多 1 轮受控自愈（防死循环）' : 'Gate Guarantee: Deterministic auto-repair + bounded 1-pass self-heal'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 06 — Hybrid Bilingual Vector + FTS5 BM25 RRF Architecture
         ================================================================= */}
      {id === 'hybrid-memory' && (
        <g>
          {/* Query Input */}
          <rect x="34" y="138" width="114" height="78" rx="8" fill={nodeBg} stroke={cobalt} strokeWidth="1.5" />
          <text x="91" y="160" textAnchor="middle" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">QUERY q</text>
          <text x="91" y="181" textAnchor="middle" fontSize="12" fontWeight="700" fill={ink}>{zh ? '「连接池耗尽」' : '"pool exhaustion"'}</text>
          <text x="91" y="200" textAnchor="middle" fontSize="9.8" fill={muted}>{zh ? '跨同义词检索' : 'Cross-synonym'}</text>

          {/* Branch 1: Lexical FTS5 */}
          <rect x="192" y="74" width="160" height="78" rx="8" fill={nodeBg} stroke={cobalt} strokeWidth="1.4" />
          <text x="206" y="95" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">CHANNEL A · LEXICAL</text>
          <text x="206" y="115" fontSize="12" fontWeight="700" fill={ink}>SQLite FTS5 BM25</text>
          <text x="206" y="134" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">CJK Bigram + En Stem</text>

          {/* Branch 2: Semantic Vector */}
          <rect x="192" y="198" width="160" height="82" rx="8" fill={nodeBg} stroke={amber} strokeWidth="1.5" />
          <text x="206" y="219" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">CHANNEL B · SEMANTIC</text>
          <text x="206" y="239" fontSize="12" fontWeight="700" fill={ink}>{zh ? '256d 双语概念向量' : '256d Concept Vector'}</text>
          <text x="206" y="257" fontSize="10" fill={muted} fontFamily="ui-monospace, monospace">cos(q, d) + Ollama opt.</text>
          <text x="206" y="271" fontSize="9.5" fill={amber}>Zero-overlap recall</text>

          {/* RRF Fusion Node */}
          <rect x="396" y="120" width="210" height="120" rx="10" fill={nodeBg} stroke={teal} strokeWidth="1.6" />
          <text x="410" y="143" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">RRF FUSION + LINEAGE</text>
          <text x="410" y="166" fontSize="12.5" fontWeight="700" fill={ink} fontFamily="ui-monospace, monospace">score = Σ 1/(k + rᵢ) + β·pin</text>
          <rect x="410" y="178" width="182" height="48" rx="6" fill={nodeBgSoft} stroke={stroke} />
          <text x="420" y="196" fontSize="10.5" fontWeight="600" fill={teal}>{zh ? '命中：数据库连接上限与退避策略' : 'Hit: DB Conn Cap & Backoff Policy'}</text>
          <text x="420" y="214" fontSize="9.8" fill={muted} fontFamily="ui-monospace, monospace">active → supersedes old_v1</text>

          {/* Arrows */}
          <path d="M 148 164 L 170 164 L 170 113 L 190 113" fill="none" stroke={cobalt} strokeWidth="1.5" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 148 190 L 170 190 L 170 239 L 190 239" fill="none" stroke={amber} strokeWidth="1.5" markerEnd={`url(#arr-a-${uid})`} />
          <path d="M 352 113 L 374 113 L 374 162 L 394 162" fill="none" stroke={cobalt} strokeWidth="1.5" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 352 239 L 374 239 L 374 198 L 394 198" fill="none" stroke={amber} strokeWidth="1.5" markerEnd={`url(#arr-a-${uid})`} />

          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '混合检索延迟 < 12 ms · 同步导出人类可读 MEMORY.md 镜像并自动脱敏密钥' : 'Hybrid Recall < 12 ms · Mirrors human-readable MEMORY.md with secret redaction'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 07 — Lossless-Claw Immutable Store & Hierarchical DAG Pyramid
         ================================================================= */}
      {id === 'lossless-lcm' && (
        <g>
          {/* Tier 2 Apex (Depth 2) */}
          <rect x="218" y="64" width="204" height="44" rx="8" fill={nodeBg} stroke={amber} strokeWidth="1.7" />
          <text x="320" y="83" textAnchor="middle" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">DEPTH 2 · CONDENSED ROOT</text>
          <text x="320" y="100" textAnchor="middle" fontSize="11.5" fontWeight="600" fill={ink}>{zh ? '高层摘要节点 (S₂ · ~180 tok)' : 'Condensed Node (S₂ · ~180 tok)'}</text>

          {/* Tier 1 Mid (Depth 0/1) */}
          {[
            { x: 96, t: 'S₁,a (Leaf)' },
            { x: 256, t: 'S₁,b (Leaf)' },
            { x: 416, t: 'S₁,c (Leaf)' },
          ].map((n) => (
            <g key={n.t}>
              <rect x={n.x} y="148" width="128" height="46" rx="8" fill={nodeBg} stroke={cobalt} strokeWidth="1.4" />
              <text x={n.x + 64} y="168" textAnchor="middle" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">DEPTH 0–1</text>
              <text x={n.x + 64} y="185" textAnchor="middle" fontSize="11" fontWeight="600" fill={ink}>{n.t}</text>
              <path d={`M ${n.x + 64} 148 L 320 110`} fill="none" stroke={amber} strokeWidth="1.3" markerEnd={`url(#arr-a-${uid})`} />
            </g>
          ))}

          {/* Tier 0 Base: Immutable Raw Message WAL */}
          <rect x="48" y="238" width="544" height="66" rx="10" fill={nodeBgSoft} stroke={teal} strokeWidth="1.5" />
          <text x="64" y="259" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">IMMUTABLE SQLITE WAL · RAW MESSAGES (100% PRESERVED)</text>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <g key={i}>
              <rect x={64 + i * 64} y="270" width="56" height="22" rx="4" fill={nodeBg} stroke={i >= 6 ? cobalt : stroke} />
              <text x={92 + i * 64} y="285" textAnchor="middle" fontSize="9.8" fontFamily="ui-monospace, monospace" fill={i >= 6 ? cobalt : muted}>
                {i >= 6 ? `tail_${i - 5}` : `m_${i + 1}`}
              </text>
            </g>
          ))}

          {/* Leaf Connectors */}
          <path d="M 160 238 L 160 196" fill="none" stroke={cobalt} strokeWidth="1.3" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 320 238 L 320 196" fill="none" stroke={cobalt} strokeWidth="1.3" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 480 238 L 480 196" fill="none" stroke={cobalt} strokeWidth="1.3" markerEnd={`url(#arr-c-${uid})`} />

          {/* Right Dashed Verbatim Expand Arc */}
          <path d="M 424 86 L 576 86 L 576 234" fill="none" stroke={teal} strokeWidth="1.4" strokeDasharray="4 3" markerEnd={`url(#arr-t-${uid})`} />
          <text x="566" y="138" textAnchor="end" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">lcm_expand()</text>
          <text x="566" y="153" textAnchor="end" fontSize="9.8" fill={muted}>{zh ? '逐字无损还原' : 'Verbatim Restore'}</text>

          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '工作窗仅加载前沿摘要 + Fresh Tail · 任意历史原文永不丢失' : 'Active Window = Frontier DAG + Fresh Tail · Raw History Never Destroyed'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 08 — Progressive-Disclosure Skills & Hermes Self-Distillation
         ================================================================= */}
      {id === 'hermes-skills' && (
        <g>
          {/* Left: Completed Sub-Thread */}
          <rect x="34" y="102" width="136" height="148" rx="9" fill={nodeBg} stroke={cobalt} strokeWidth="1.5" />
          <text x="48" y="124" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">EVIDENCE SOURCE</text>
          <text x="48" y="144" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '高分完成子对话' : 'Verified Run'}</text>
          <text x="48" y="168" fontSize="10.2" fill={muted}>{zh ? '· 工具执行轨迹' : '· Tool Chain Trace'}</text>
          <text x="48" y="186" fontSize="10.2" fill={muted}>{zh ? '· 避坑与记忆条目' : '· Extracted Pitfalls'}</text>
          <text x="48" y="204" fontSize="10.2" fill={muted}>{zh ? '· 验收标准清单' : '· Gate Checklists'}</text>
          <text x="48" y="232" fontSize="10" fill={teal} fontFamily="ui-monospace, monospace">distillSkill()</text>

          {/* Center: Draft Review Sandbox */}
          <rect x="218" y="92" width="174" height="168" rx="10" fill={nodeBg} stroke={amber} strokeWidth="1.6" />
          <text x="232" y="114" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">HUMAN-IN-THE-LOOP</text>
          <text x="232" y="135" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '待审 SKILL.md 草稿' : 'Draft SKILL.md'}</text>
          <rect x="232" y="148" width="146" height="62" rx="6" fill={nodeBgSoft} stroke={stroke} />
          <text x="242" y="166" fontSize="9.8" fill={amber} fontFamily="ui-monospace, monospace">--- name: workflow</text>
          <text x="242" y="182" fontSize="9.8" fill={ink} fontFamily="ui-monospace, monospace">1. Init & Verify</text>
          <text x="242" y="198" fontSize="9.8" fill={muted} fontFamily="ui-monospace, monospace">2. Guardrails...</text>
          <text x="232" y="230" fontSize="10" fontWeight="600" fill={teal}>{zh ? '人工在线编辑 & 审批转正' : 'Edit & Explicit Approval'}</text>
          <text x="232" y="246" fontSize="9.5" fill={muted}>{zh ? '零静默篡改本机目录' : 'Zero silent host mutation'}</text>

          {/* Right: Progressive-Disclosure Skill Catalog */}
          <rect x="442" y="92" width="164" height="168" rx="10" fill={nodeBg} stroke={teal} strokeWidth="1.5" />
          <text x="456" y="114" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">LIVE CATALOG</text>
          <text x="456" y="135" fontSize="12.5" fontWeight="700" fill={ink}>{zh ? '渐进式技能注入' : 'Progressive Mount'}</text>
          <rect x="456" y="150" width="136" height="40" rx="6" fill={nodeBgSoft} stroke={stroke} />
          <text x="466" y="167" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">Layer 1 · Index</text>
          <text x="466" y="182" fontSize="9.8" fill={muted}>{zh ? '轻量元数据常驻目录' : 'Compact catalog index'}</text>
          <rect x="456" y="200" width="136" height="42" rx="6" fill={nodeBgSoft} stroke={teal} />
          <text x="466" y="217" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">Layer 2 · On-Demand</text>
          <text x="466" y="233" fontSize="9.8" fill={muted}>{zh ? '命中/挂载时加载全文' : 'Full SKILL.md on trigger'}</text>

          {/* Arrows */}
          <path d="M 170 176 L 216 176" fill="none" stroke={cobalt} strokeWidth="1.6" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 392 176 L 440 176" fill="none" stroke={amber} strokeWidth="1.7" markerEnd={`url(#arr-a-${uid})`} />

          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '自演进闭环：成功轨迹 → 草稿审阅 → 热加载入库 → 渐进披露复用' : 'Evolution Loop: Verified Trace → Reviewable Draft → Hot-Reload Catalog'}
          </text>
        </g>
      )}

      {/* =================================================================
          FIG. 09 — Dynamic Taxonomy & Intent Disambiguation Decision Tree
         ================================================================= */}
      {id === 'dynamic-taxonomy' && (
        <g>
          {/* Input Prompt */}
          <rect x="34" y="140" width="116" height="76" rx="8" fill={nodeBg} stroke={cobalt} strokeWidth="1.5" />
          <text x="92" y="162" textAnchor="middle" fontSize="10" fontWeight="700" fill={cobalt} fontFamily="ui-monospace, monospace">INTENT x</text>
          <text x="92" y="183" textAnchor="middle" fontSize="12" fontWeight="700" fill={ink}>{zh ? '新指令 / 追问' : 'Incoming Turn'}</text>
          <text x="92" y="201" textAnchor="middle" fontSize="9.8" fill={muted} fontFamily="ui-monospace, monospace">sim(x, Tᵢ)</text>

          {/* Decision Diamond */}
          <polygon points="240,136 296,178 240,220 184,178" fill={nodeBg} stroke={amber} strokeWidth="1.6" />
          <text x="240" y="174" textAnchor="middle" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">AFFINITY</text>
          <text x="240" y="190" textAnchor="middle" fontSize="10.2" fontWeight="700" fill={ink}>{zh ? '置信判定' : 'Router'}</text>

          {/* Branch A: High Affinity Reuse */}
          <rect x="366" y="64" width="236" height="62" rx="8" fill={nodeBg} stroke={teal} strokeWidth="1.5" />
          <text x="380" y="85" fontSize="10" fontWeight="700" fill={teal} fontFamily="ui-monospace, monospace">HIGH MATCH · s ≥ τ_high</text>
          <text x="380" y="104" fontSize="12" fontWeight="700" fill={ink}>{zh ? '精准复用同工作流子对话' : 'Reuse Matching Sub-Thread'}</text>
          <text x="380" y="119" fontSize="9.8" fill={muted}>{zh ? '避免重复碎片，延续沉淀上下文' : 'Prevents sidebar fragmentation'}</text>

          {/* Branch B: Ambiguous -> Disambiguation Card */}
          <rect x="366" y="146" width="236" height="66" rx="8" fill={nodeBg} stroke={amber} strokeWidth="1.6" />
          <text x="380" y="167" fontSize="10" fontWeight="700" fill={amber} fontFamily="ui-monospace, monospace">AMBIGUOUS · MULTIPLE CANDIDATES</text>
          <text x="380" y="186" fontSize="12" fontWeight="700" fill={ink}>{zh ? '主动弹出交互澄清卡片' : 'Interactive Clarify Card'}</text>
          <text x="380" y="202" fontSize="9.8" fill={muted}>{zh ? '列出候选子对话 / 新建 / 直答，防误派' : 'Pick target / New thread / Direct reply'}</text>

          {/* Branch C: Novel Domain -> Auto Spawn Category */}
          <rect x="366" y="232" width="236" height="64" rx="8" fill={nodeBg} stroke={violet} strokeWidth="1.5" />
          <text x="380" y="253" fontSize="10" fontWeight="700" fill={violet} fontFamily="ui-monospace, monospace">NOVEL DOMAIN · s &lt; τ_low</text>
          <text x="380" y="272" fontSize="12" fontWeight="700" fill={ink}>{zh ? '动态生长新分类 + 并行拆解' : 'Spawn Domain Category & Fan-Out'}</text>
          <text x="380" y="287" fontSize="9.8" fill={muted}>upsert_category() + auto_rules[]</text>

          {/* Arrows */}
          <path d="M 150 178 L 182 178" fill="none" stroke={cobalt} strokeWidth="1.6" markerEnd={`url(#arr-c-${uid})`} />
          <path d="M 240 136 L 240 95 L 364 95" fill="none" stroke={teal} strokeWidth="1.5" markerEnd={`url(#arr-t-${uid})`} />
          <path d="M 296 178 L 364 178" fill="none" stroke={amber} strokeWidth="1.6" markerEnd={`url(#arr-a-${uid})`} />
          <path d="M 240 220 L 240 264 L 364 264" fill="none" stroke={violet} strokeWidth="1.5" markerEnd={`url(#arr-s-${uid})`} />

          <text x="320" y="344" textAnchor="middle" fontSize="10.5" fill={muted} fontFamily="ui-monospace, monospace">
            {zh ? '路由精度护栏：单永续对话下的零盲派消歧与领域分类自适应生长' : 'Routing Guardrail: Zero blind dispatch & self-organizing domain taxonomy'}
          </text>
        </g>
      )}
    </svg>
  );
};
