/**
 * PrismClaw Orchestrator & Letta Sleep-Time Consolidation Daemon.
 *
 * Implements:
 *  - Perpetual Main Thread routing & parallel sub-conversation dispatch (OpenClaw + Context-Folding)
 *  - Direct Sub-Conversation execution with live shared memory recall & automatic fold-back
 *  - Two-pass Lossless Recall tool loop (lcm_grep / lcm_expand -> feed verbatim ground truth back!)
 *  - Continuous + Idle Letta Sleep-Time Compute consolidation (DAG compaction, categorization, MEMORY.md sync)
 */

import crypto from 'node:crypto';
import { createStreamBuffer } from './stream-buffer.mjs';
import { resumeInstruction } from './agy-progress.mjs';
import { agyModelName, agyEffort } from './agy-models.mjs';
import { orderDispatches } from './task-plan.mjs';
import {
  beginAttempt, completedSource, finishAttempt, getRetry, interruptPending, lastTask,
  planTask, recoverAttempts, settlePending,
} from './execution-engine.mjs';
import { getDb, getSettings } from './db.mjs';
import { atomicWrite, broadcastEvent, recordCollabEvent, safeJson } from './events.mjs';
import {
  appendMessage,
  assembleWorkingContext,
  classifyTextCategory,
  compactThreadLeaf,
  condenseThreadDag,
  createSubThread,
  createThreadCheckpoint,
  findCategory,
  findNearDuplicateMemory,
  getThread,
  lcmDescribe,
  lcmExpand,
  lcmGrep,
  listCategories,
  listMessages,
  listThreads,
  readThreadContextSnapshot,
  syncMarkdownMirror,
  updateCoreBlock,
  updateThread,
  upsertCategory,
  upsertMemory,
} from './memory-engine.mjs';
import { getProvidersStatus, invokeProvider } from './providers.mjs';
import { discoverDeliverableMedia, isRawToolEchoText } from './media-utils.mjs';
import { runLifecycleHooks, runPreDeliverGate } from './hooks-engine.mjs';
import {
  createWorktreeCheckpointCommit,
  detectGitRepoRoot,
  ensureWorktreeForThread,
  readBaseCommit,
  verifyWorktree,
  getWorktreeDiff,
} from './worktree-engine.mjs';
import { backfillMemoryVectors } from './vector-engine.mjs';
import { distillRecurringSkills, getSkillDetail, selectSkillsForTurn } from './skills-engine.mjs';
import { estimateTokens, redactSecrets } from './tokenizer.mjs';
import {
  getLatestTraceForThread,
  listRegisteredDeliverables,
  recordTaskTrace,
} from './deliverables-engine.mjs';

const activeRuns = new Map(); // runId -> { runId, threadId, controller, startedAt, provider, model, promptPreview, userMessageId, stage, toolSteps, ... }
const pendingQueues = new Map(); // threadId -> Array<{ queueId, threadId, threadTitle, threadKind, category, userText, promptPreview, queueMode, options, enqueuedAt, resolve, reject }>
let sleepTimer = null;
let sleepRunning = false;
let lastSleepSummary = null;

function makePromptPreview(text, maxLen = 72) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 1)}…` : flat;
}

export function getActiveRunsForThread(threadId) {
  const out = [];
  for (const run of activeRuns.values()) {
    if (run.threadId === threadId) out.push(run);
  }
  return out;
}

export function hasActiveRunsForThread(threadId) {
  for (const run of activeRuns.values()) {
    if (run.threadId === threadId) return true;
  }
  return false;
}

export function threadHasPendingWork(threadId) {
  if (hasActiveRunsForThread(threadId) || pendingQueues.get(threadId)?.length) return true;
  const thread = getThread(threadId);
  return thread?.status === 'queued' && Boolean(thread.handoff_payload?.pending_prompt);
}

export function getActiveRunIds() {
  const seen = new Set();
  for (const run of activeRuns.values()) {
    seen.add(run.threadId);
  }
  return [...seen];
}

export function getActiveRunsSnapshot() {
  const out = [];
  for (const run of activeRuns.values()) {
    out.push({
      run_id: run.runId,
      thread_id: run.threadId,
      thread_title: run.threadTitle || run.threadId,
      thread_kind: run.threadKind || (run.threadId === 'main' ? 'main' : 'sub'),
      category: run.category || 'general',
      provider: run.provider || '',
      model: run.model || '',
      prompt_preview: run.promptPreview || '',
      user_message_id: run.userMessageId || null,
      started_at: run.startedAt,
      stage: run.stage || 'connecting',
      visible_chars: run.visibleChars || 0,
      thinking_chars: run.thinkingChars || 0,
      tool_steps: (run.toolSteps || []).slice(-16),
    });
  }
  return out.sort((a, b) => a.started_at - b.started_at);
}

export function sendStreamSnapshots(res) {
  for (const run of activeRuns.values()) run.stream?.snapshot(res);
}

export function getPendingQueuesSnapshot() {
  const out = [];
  for (const [tid, list] of pendingQueues.entries()) {
    list.forEach((item, idx) => {
      out.push({
        queue_id: item.queueId,
        thread_id: tid,
        thread_title: item.threadTitle || tid,
        thread_kind: item.threadKind || (tid === 'main' ? 'main' : 'sub'),
        category: item.category || 'general',
        prompt_preview: item.promptPreview || '',
        content: item.userText,
        queue_mode: item.queueMode || 'queue',
        enqueued_at: item.enqueuedAt,
        position: idx + 1,
      });
    });
  }
  return out.sort((a, b) => a.enqueued_at - b.enqueued_at);
}

function broadcastQueueUpdate(threadId = null) {
  broadcastEvent('queue_updated', {
    thread_id: threadId,
    pending_queues: getPendingQueuesSnapshot(),
  });
}

function getMainConcurrencyLimit(settings) {
  const orch = settings?.orchestration || {};
  if (orch.nonBlockingMain === false) return 1;
  const raw = Number(orch.maxMainConcurrency || 4);
  return Math.max(1, Math.min(8, Number.isFinite(raw) ? Math.floor(raw) : 4));
}

function drainPendingQueue(threadId) {
  const queue = pendingQueues.get(threadId);
  if (!queue || queue.length === 0) return;

  const settings = getSettings();
  const isMain = threadId === 'main';
  const maxConc = isMain ? getMainConcurrencyLimit(settings) : 1;

  while (queue.length > 0) {
    const activeCount = getActiveRunsForThread(threadId).length;
    const head = queue[0];
    // Explicit sequential follow-up ('queue') waits until thread is fully idle;
    // parallel-overflow items launch as soon as a concurrency slot opens.
    if (isMain && head.queueMode === 'queue') {
      if (activeCount > 0) break;
    } else if (activeCount >= maxConc) {
      break;
    }

    const entries = [head];
    const coalescedResolvers = [{ resolve: head.resolve, reject: head.reject }];
    let mergedUserText = head.userText;
    let mergedOptions = { ...(head.options || {}) };

    // Coalesce multiple consecutive in-flight appended requirements on the same sub-thread into ONE unified pass!
    if (!isMain && mergedOptions.isAppendedRequirement) {
      const extraPrompts = [];
      while (queue[entries.length]?.options?.isAppendedRequirement) {
        const extra = queue[entries.length];
        entries.push(extra);
        extraPrompts.push(extra.userText);
        coalescedResolvers.push({ resolve: extra.resolve, reject: extra.reject });
      }
      if (extraPrompts.length > 0) {
        mergedUserText = [
          mergedUserText,
          ...extraPrompts.map((p, i) => `\n\n【同步合并的第 ${i + 2} 条追加要求】\n${p}`),
        ].join('');
      }
    }

    try {
      const started = submitThreadTurn(threadId, mergedUserText, {
        queuedIds: entries.map(item => item.queueId),
        mergedTasks: entries.slice(1).map(item => item.options.taskId),
        ...mergedOptions,
        queueMode: 'parallel',
        forceParallel: true,
      });
      queue.splice(0, entries.length);
      if (!queue.length) pendingQueues.delete(threadId);
      broadcastQueueUpdate(threadId);
      started.promise.then(
        (res) => coalescedResolvers.forEach((r) => r.resolve(res)),
        (err) => coalescedResolvers.forEach((r) => r.reject(err))
      );
    } catch (err) {
      coalescedResolvers.forEach((r) => r.reject(err));
      console.error('[Corda] 排队指令启动失败，保留待重试', err.message);
      break;
    }
  }
}

export function cancelQueuedItem(queueId) {
  for (const [tid, list] of pendingQueues.entries()) {
    const idx = list.findIndex((x) => x.queueId === queueId);
    if (idx >= 0) {
      atomicWrite(db => {
        db.prepare('DELETE FROM pending_turns WHERE queue_id=?').run(queueId);
        settlePending(list[idx].options.taskId);
      });
      const [removed] = list.splice(idx, 1);
      if (list.length === 0) pendingQueues.delete(tid);
      broadcastQueueUpdate(tid);
      try {
        removed.resolve({ cancelled: true, queue_id: queueId, thread_id: tid });
      } catch {
        // ignore
      }
      return { cancelled: true, queue_id: queueId, thread_id: tid };
    }
  }
  return { cancelled: false, queue_id: queueId };
}

export function promoteQueuedItem(queueId) {
  for (const [tid, list] of pendingQueues.entries()) {
    const idx = list.findIndex((x) => x.queueId === queueId);
    if (idx >= 0) {
      if (tid === 'main') {
        const item = list[idx];
        const started = submitThreadTurn(tid, item.userText, {
          queuedIds: [item.queueId],
          ...item.options,
          queueMode: 'parallel',
          forceParallel: true,
        });
        list.splice(idx, 1);
        if (!list.length) pendingQueues.delete(tid);
        broadcastQueueUpdate(tid);
        started.promise.then(item.resolve, item.reject);
        return {
          promoted: true,
          launched_immediately: true,
          queue_id: queueId,
          thread_id: tid,
          run_id: started.run_id || null,
        };
      }
      // Sub-thread: move to front of serial queue (never violate workspace serialization)
      getDb().prepare(`UPDATE pending_turns SET sort_order =
        (SELECT MIN(sort_order)-1 FROM pending_turns WHERE thread_id=?) WHERE queue_id=?`).run(tid, queueId);
      const [item] = list.splice(idx, 1);
      list.unshift(item);
      broadcastQueueUpdate(tid);
      return {
        promoted: true,
        launched_immediately: false,
        queue_id: queueId,
        thread_id: tid,
        position: 1,
      };
    }
  }
  return { promoted: false, queue_id: queueId };
}

export function stopThreadRun(threadId, { runId = null, clearQueue = false } = {}) {
  let stoppedCount = 0;

  if (runId) {
    const run = activeRuns.get(runId);
    if (run && (!threadId || run.threadId === threadId)) {
      const tid = run.threadId;
      try {
        run.controller.abort();
      } catch {
        // ignore
      }
      finishAttempt(runId, 'cancelled');
      activeRuns.delete(runId);
      stoppedCount++;
      const remaining = getActiveRunsForThread(tid).length;
      if (remaining === 0) {
        updateThread(tid, { status: 'idle' });
      }
      broadcastEvent('stream_end', {
        thread_id: tid,
        run_id: runId,
        aborted: true,
        remaining_runs: remaining,
      });
      setTimeout(() => drainPendingQueue(tid), 25);
      return true;
    }
    return false;
  }

  const runs = getActiveRunsForThread(threadId);
  for (const run of runs) {
    try {
      run.controller.abort();
    } catch {
      // ignore
    }
    finishAttempt(run.runId, 'cancelled');
    activeRuns.delete(run.runId);
    stoppedCount++;
    broadcastEvent('stream_end', {
      thread_id: threadId,
      run_id: run.runId,
      aborted: true,
      remaining_runs: 0,
    });
  }

  if (clearQueue && pendingQueues.has(threadId)) {
    const dropped = pendingQueues.get(threadId) || [];
    atomicWrite(db => {
      db.prepare('DELETE FROM pending_turns WHERE thread_id=?').run(threadId);
      for (const item of dropped) settlePending(item.options.taskId);
    });
    pendingQueues.delete(threadId);
    for (const item of dropped) {
      try {
        item.resolve({ cancelled: true, queue_id: item.queueId, thread_id: threadId });
      } catch {
        // ignore
      }
    }
    broadcastQueueUpdate(threadId);
  }

  if (stoppedCount > 0) {
    updateThread(threadId, { status: 'idle' });
    if (!clearQueue) {
      setTimeout(() => drainPendingQueue(threadId), 25);
    }
    return true;
  }

  // Also recover orphaned DB status ('running' / 'queued') when no live process exists!
  const thread = getThread(threadId);
  if (thread && (thread.status === 'running' || thread.status === 'queued')) {
    atomicWrite(() => {
      settlePending(thread.handoff_payload?.task_id);
      updateThread(threadId, { status: 'idle', ...(thread.handoff_payload?.pending_prompt ? { handoff_payload: {} } : {}) });
    });
    broadcastEvent('stream_end', { thread_id: threadId, aborted: true, recovered: true, remaining_runs: 0 });
    return true;
  }
  return false;
}

/**
 * Recover any threads left stuck in 'running' / 'queued' after a server restart or crash.
 */
export function recoverOrphanedRuns() {
  const db = getDb();
  recoverAttempts(activeRuns);
  const stuck = db
    .prepare(`SELECT id, kind, title, status FROM threads WHERE status IN ('running', 'queued')`)
    .all();
  const recovered = [];
  for (const row of stuck) {
    if (hasActiveRunsForThread(row.id)) continue;
    // A waiting DAG stage has a durable prompt of its own, not an orphaned run.
    if (row.status === 'queued' && getThread(row.id)?.handoff_payload?.pending_prompt) continue;
    updateThread(row.id, { status: 'idle' });
    if (row.status === 'running') {
      appendMessage(row.id, {
        role: 'system',
        content:
          '提示：上一轮执行因 Corda 后端服务重启或进程中断未能返回结果，已自动解除运行锁定。你可以直接重新发送刚才的指令（或在设置中将 Antigravity 权限模式切为「自动模式 (--mode auto)」以便直接编辑项目文件）。',
        meta: { recovered: true },
      });
    }
    recordCollabEvent({
      event_type: 'recovery',
      source_thread_id: row.id,
      target_thread_id: row.id,
      summary: `检测到上次后端重启遗留的未结束状态（${row.status}），已自动恢复「${row.title}」为待命状态`,
      payload: { previous_status: row.status },
    });
    broadcastEvent('stream_end', { thread_id: row.id, recovered: true, remaining_runs: 0 });
    recovered.push(row.id);
  }
  for (const row of db.prepare(`SELECT q.*, t.title, t.kind, t.category FROM pending_turns q
      JOIN threads t ON q.thread_id=t.id ORDER BY q.thread_id, q.sort_order`).all()) {
    const list = pendingQueues.get(row.thread_id) || [];
    if (list.some(item => item.queueId === row.queue_id)) continue;
    list.push({
      queueId: row.queue_id, threadId: row.thread_id, threadTitle: row.title, threadKind: row.kind,
      category: row.category, userText: row.content, promptPreview: makePromptPreview(row.content),
      queueMode: row.queue_mode, options: JSON.parse(row.options_json), enqueuedAt: row.enqueued_at,
      resolve() {}, reject(err) { console.error('[Corda] 恢复的排队指令失败', err.message); },
    });
    pendingQueues.set(row.thread_id, list);
  }
  return recovered;
}

// Do not dispatch work until the daemon has successfully acquired its listener.
export function resumePendingTurns() {
  for (const threadId of [...pendingQueues.keys()]) drainPendingQueue(threadId);
  triggerDependentSubThreads(null);
}

// ============================================================================
// Structured <prism_action> Parser
// ============================================================================

const ACTION_TAG_RE =
  /<prism_action\s+type=["']([a-z0-9_]+)["']\s*>((?:(?!<prism_action\b)[\s\S])*?)<\/prism_action>/gi;
const BRIEF_TAG_RE = /<prism_brief>([\s\S]*?)<\/prism_brief>/i;
const ARTIFACT_TAG_RE = /<prism_artifact(?:\s+([^>]*))?>([\s\S]*?)<\/prism_artifact>/gi;

function parseTagAttrs(raw) {
  const out = {};
  const re = /([a-z0-9_-]+)=["']([^"']*)["']/gi;
  let m;
  while ((m = re.exec(String(raw || '')))) {
    out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

export function extractYoloOutputs(cleanText, { briefMaxChars = 110, userQuery = '' } = {}) {
  let working = String(cleanText || '');
  let brief = '';
  const artifacts = [];

  const briefMatch = working.match(BRIEF_TAG_RE);
  if (briefMatch) {
    brief = briefMatch[1].replace(/\s+/g, ' ').trim();
    working = working.replace(BRIEF_TAG_RE, '').trim();
  }

  working = working
    .replace(ARTIFACT_TAG_RE, (_full, attrStr, body) => {
      const attrs = parseTagAttrs(attrStr);
      const content = String(body || '').trim();
      if (content) {
        artifacts.push({
          title: attrs.title || '主控生成产物',
          kind: attrs.kind || 'report',
          content,
        });
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Extract fenced code blocks into standalone code cards if there are any large ones
  const codeRe = /```([a-z0-9_+-]*)\n([\s\S]*?)```/gi;
  let cm;
  let codeIdx = 0;
  while ((cm = codeRe.exec(working))) {
    const lang = (cm[1] || 'code').trim();
    const codeBody = (cm[2] || '').trim();
    if (codeBody.length >= 28 && codeIdx < 3) {
      codeIdx++;
      artifacts.push({
        title: `代码产物 · ${lang.toUpperCase()}`,
        kind: 'code',
        language: lang,
        content: `\`\`\`${lang}\n${codeBody}\n\`\`\``,
      });
    }
  }

  if (working && (artifacts.length === 0 || working.length > briefMaxChars)) {
    const firstHeading = working
      .match(/^#{1,3}\s+(.+)$/m)?.[1]
      ?.replace(/\*\*([^*]+)\*\*/g, '$1')
      ?.replace(/`([^`]+)`/g, '$1')
      ?.trim();
    artifacts.unshift({
      title: firstHeading || (userQuery ? `结果 · ${userQuery.slice(0, 26)}` : '主控完整输出'),
      kind: 'response',
      content: working,
    });
  }

  if (!brief) {
    const plain = working
      .replace(/```[\s\S]*?```/g, '（含代码块，详见右侧产物卡）')
      .replace(/^#+\s+/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (!plain) {
      brief = '已处理完成，详细内容请见右侧输出栏。';
    } else {
      // Take the first 1-2 crisp sentences within briefMaxChars
      const sentences = plain.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
      let acc = '';
      for (const s of sentences) {
        if (!acc) acc = s;
        else if (acc.length + s.length <= briefMaxChars) acc += s;
        else break;
        if (acc.length >= Math.min(72, briefMaxChars)) break;
      }
      brief = acc.length > briefMaxChars ? `${acc.slice(0, briefMaxChars - 1)}…` : acc;
    }
  }

  return {
    brief,
    fullBody: working || brief,
    artifacts,
  };
}

export function parsePrismActions(rawText) {
  const actions = [];
  if (!rawText) return { cleanText: '', actions };

  const src = String(rawText);
  const cleanText = src
    .replace(ACTION_TAG_RE, (full, type, body, offset) => {
      // Never strip inline backtick-quoted documentation examples like `<prism_action type="...">...</prism_action>`
      const prevChar = offset > 0 ? src[offset - 1] : '';
      const nextChar = src[offset + full.length] || '';
      if (prevChar === '`' && nextChar === '`') {
        return full;
      }

      const trimmed = String(body || '').trim();
      const fenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      let payload = null;
      let parsedOk = false;
      try {
        payload = JSON.parse(trimmed);
        parsedOk = Boolean(payload && typeof payload === 'object');
      } catch {
        try {
          payload = JSON.parse(fenced);
          parsedOk = Boolean(payload && typeof payload === 'object');
        } catch {
          parsedOk = false;
        }
      }

      // Safety belt: if the matched body is NOT a JSON object and looks like prose (>200 chars without leading `{`),
      // DO NOT delete user report prose!
      if (!parsedOk && !fenced.startsWith('{') && trimmed.length > 200) {
        return full;
      }

      actions.push({ type: String(type).toLowerCase(), payload: parsedOk ? payload : { raw: trimmed } });
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, actions };
}

function stripActionTagsForStreaming(text) {
  // Delay ambiguous tag prefixes and unfinished action bodies until the next batch.
  const open = text.lastIndexOf('<');
  if (open >= 0 && text.indexOf('>', open) < 0) {
    const tail = text.slice(open).toLowerCase();
    if (['<prism_', '</prism_'].some(p => p.startsWith(tail) || tail.startsWith(p))) text = text.slice(0, open);
  }
  const start = text.lastIndexOf('<prism_action');
  if (start >= 0 && text[start - 1] !== '`' && start > text.lastIndexOf('</prism_action>')) text = text.slice(0, start);

  // Hide genuine complete or trailing incomplete <prism_action> tags from streaming preview,
  // while NEVER truncating report prose that merely mentions `<prism_action` inside backticks!
  return String(text || '')
    .replace(ACTION_TAG_RE, (full, _type, body, offset, whole) => {
      const prevChar = offset > 0 ? whole[offset - 1] : '';
      const nextChar = whole[offset + full.length] || '';
      if (prevChar === '`' && nextChar === '`') return full;
      const trimmed = String(body || '').trim();
      if (!trimmed.startsWith('{') && !trimmed.startsWith('```') && trimmed.length > 200) return full;
      return '';
    })
    .replace(/<\/?prism_brief>/gi, '')
    .replace(/<prism_artifact[^>]*>/gi, '\n')
    .replace(/<\/prism_artifact>/gi, '')
    .replace(/(?:^|\n)\s*<prism_action\s+type=["'][a-z0-9_]+["']\s*>[\s\S]{0,1600}$/i, '')
    .trimEnd();
}

// ============================================================================
// Perpetual Single-Thread Task Ambiguity & Candidate Disambiguation Engine
// ============================================================================

const CONTINUATION_CUE_RE =
  /(继续|接着|接续|上次|刚才|之前|原先|那个|这个|再优化|改一下|修一下|调一下|接着做|继续推进|沿用|接上|再查一下|回到|恢复|顺着|接着上次|继续之前|continue|resume|follow[\s-]*up|previous|that\s+one|fix\s+(?:it|that)|keep\s+going)/i;
const TASK_ACTION_VERB_RE =
  /(优化|修复|改进|调整|完善|排查|调试|推进|部署|训练|仿真|设计|重构|实现|更新|修改|升级|整理|导出|测试|分析|查看|解决|补齐|继续|接着|fix|optimize|debug|deploy|train|update|improve|refactor)/i;
const EXPLICIT_NEW_TASK_RE =
  /(?:^|[\s，,。])(新建一个|新增一个|重新开一个|另开一个|全新创建|从零开始做一个|start\s+a\s+new|create\s+a\s+new)/i;
const PROSE_CLARIFY_RE =
  /(请问你指的是|请确认|你想继续哪|需要确认一下|哪个任务|哪一个子对话|哪一项|具体指哪|先确认目标|which\s+(?:one|task|thread)|could\s+you\s+clarify|please\s+confirm\s+which)/i;

const GENERIC_FILLER_WORDS = new Set([
  '继续', '接着', '接续', '推进', '一下', '刚才', '上次', '之前', '原先', '那个', '这个',
  '帮我', '请问', '麻烦', '优化', '修改', '调整', '修复', '排查', '处理', '看看', '任务',
  '问题', '项目', '功能', '东西', '内容', '方案', '现在', '目前', '还是', '一下吧', '帮我把',
  '继续做', '接着做', '改一下', '修一下', '调一下', '再看看', '继续推进',
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'please', 'help',
  'continue', 'resume', 'previous', 'task', 'project', 'fix', 'update', 'optimize', 'work',
]);

function extractDisambiguationTerms(text) {
  const raw = String(text || '').trim();
  const strongTerms = new Set();
  const bigrams = new Set();

  // Alphanumeric / technical identifiers
  const enMatches = raw.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{1,28}/g) || [];
  for (const w of enMatches) {
    if (w.length >= 2 && !GENERIC_FILLER_WORDS.has(w) && !/^\d+$/.test(w)) {
      strongTerms.add(w);
    }
  }

  // Strip generic continuation filler words before splitting Chinese domain spans
  let strippedZh = raw;
  for (const filler of [
    '继续推进', '继续优化', '接着上次', '继续之前', '帮我继续', '帮我优化', '帮我修复', '帮我改一下',
    '继续做', '接着做', '改一下', '修一下', '调一下', '查一下', '看一下', '再看看',
    '继续', '接着', '接续', '推进', '上次', '刚才', '之前', '原先', '那个', '这个', '一下',
    '帮我', '请问', '麻烦', '任务', '问题', '项目', '功能', '东西', '内容', '方案',
    '优化', '修改', '调整', '修复', '排查', '处理', '看看', '解决', '完善', '一下吧',
  ]) {
    strippedZh = strippedZh.split(filler).join(' ');
  }

  const zhRuns = strippedZh.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of zhRuns) {
    if (run.length <= 8 && !GENERIC_FILLER_WORDS.has(run)) {
      strongTerms.add(run);
    }
    for (let i = 0; i <= run.length - 2; i++) {
      const bg = run.slice(i, i + 2);
      if (!GENERIC_FILLER_WORDS.has(bg)) bigrams.add(bg);
    }
  }

  return {
    strongTerms: [...strongTerms].slice(0, 14),
    bigrams: [...bigrams].slice(0, 20),
  };
}

export function analyzeMainTaskCandidates(userText, categories = listCategories()) {
  const clean = String(userText || '').trim();
  const allSubs = listThreads({ includeArchived: true }).filter((t) => t.kind === 'sub');
  const catMap = new Map(categories.map((c) => [c.slug, c]));

  if (!clean || allSubs.length < 2) {
    return {
      isAmbiguous: false,
      hasContinuationCue: CONTINUATION_CUE_RE.test(clean),
      explicitThreadId: null,
      topCandidates: [],
      reason: '',
    };
  }

  // If user explicitly mentioned an exact subthread ID, never treat as ambiguous
  const explicitIdMatch = clean.match(/\bsub_[a-f0-9]{6,}\b/i);
  if (explicitIdMatch) {
    return {
      isAmbiguous: false,
      hasContinuationCue: false,
      explicitThreadId: explicitIdMatch[0],
      topCandidates: [],
      reason: '',
    };
  }

  const hasContinuationCue = CONTINUATION_CUE_RE.test(clean);
  const hasTaskActionVerb = TASK_ACTION_VERB_RE.test(clean);
  const explicitNewTask = EXPLICIT_NEW_TASK_RE.test(clean);
  const { strongTerms, bigrams } = extractDisambiguationTerms(clean);

  // Pull cross-message & memory FTS5 signals for sub-threads
  const ftsThreadBonus = new Map();
  const ftsThreadReason = new Map();
  const grepQuery = strongTerms.length > 0 ? strongTerms.join(' ') : clean.slice(0, 80);
  if (grepQuery && (strongTerms.length > 0 || bigrams.length > 0)) {
    try {
      const hits = lcmGrep(grepQuery, { scope: 'all', excludeThreadId: 'main', limit: 14 });
      for (const m of hits.messages || []) {
        if (!m.thread_id || m.thread_id === 'main') continue;
        const cur = ftsThreadBonus.get(m.thread_id) || 0;
        ftsThreadBonus.set(m.thread_id, Math.min(12, cur + 4.5));
        if (!ftsThreadReason.has(m.thread_id)) {
          ftsThreadReason.set(m.thread_id, '原文内容匹配');
        }
      }
      for (const mem of hits.memories || []) {
        if (!mem.source_thread_id || mem.source_thread_id === 'main') continue;
        const cur = ftsThreadBonus.get(mem.source_thread_id) || 0;
        ftsThreadBonus.set(mem.source_thread_id, Math.min(12, cur + 3.5));
        if (!ftsThreadReason.has(mem.source_thread_id)) {
          ftsThreadReason.set(mem.source_thread_id, '共享记忆关联');
        }
      }
    } catch {
      // ignore FTS errors on unusual punctuation
    }
  }

  const nowMs = Date.now();
  const cleanLower = clean.toLowerCase();
  const scored = [];

  for (const t of allSubs) {
    const catObj = catMap.get(t.category);
    const catName = catObj?.name || t.category || 'general';
    const titleLower = String(t.title || '').toLowerCase();
    const catTextLower = `${catName} ${t.category || ''} ${(t.tags || []).join(' ')}`.toLowerCase();
    const bodyLower = `${t.goal || ''} ${t.fold_summary || ''}`.toLowerCase();

    let lexicalScore = 0;
    const matchedReasons = new Set();

    // Check exact title mention — only counts as a unique exact hit if title is specific (>= 8 chars)
    // and not a generic short domain word like "强化学习" or "机械臂设计" shared by sibling threads!
    const containsTitle = titleLower.length >= 4 && cleanLower.includes(titleLower);
    const exactTitleMatch =
      containsTitle &&
      titleLower.length >= 8 &&
      !allSubs.some((other) => other.id !== t.id && String(other.title || '').toLowerCase().includes(titleLower));
    if (exactTitleMatch) {
      lexicalScore += 28;
      matchedReasons.add('唯一标题精确匹配');
    } else if (containsTitle) {
      lexicalScore += 11;
      matchedReasons.add(`标题匹配「${t.title}」`);
    }

    for (const term of strongTerms) {
      const tl = term.toLowerCase();
      if (titleLower.includes(tl)) {
        lexicalScore += 9;
        matchedReasons.add(`标题含「${term}」`);
      } else if (catTextLower.includes(tl)) {
        lexicalScore += 6.5;
        matchedReasons.add(`分类/标签「${catName}」`);
      } else if (bodyLower.includes(tl)) {
        lexicalScore += 3.5;
        matchedReasons.add(`上下文含「${term}」`);
      }
    }

    // Bigram reinforcement (helps compound Chinese phrases like "强化学习舞蹈训练" match "强化学习自定义策略 定制舞蹈")
    let titleBigramHits = 0;
    let catBigramHits = 0;
    for (const bg of bigrams) {
      if (titleLower.includes(bg)) {
        lexicalScore += 3.4;
        titleBigramHits++;
      } else if (catTextLower.includes(bg)) {
        lexicalScore += 2.0;
        catBigramHits++;
      } else if (bodyLower.includes(bg)) {
        lexicalScore += 0.9;
      }
    }
    if (titleBigramHits > 0 && matchedReasons.size === 0) {
      matchedReasons.add(`标题关键词高度相关（${catName}）`);
    } else if (catBigramHits > 0 && matchedReasons.size === 0) {
      matchedReasons.add(`同域语义相似（${catName}）`);
    }

    const ftsBonus = ftsThreadBonus.get(t.id) || 0;
    if (ftsBonus > 0) {
      lexicalScore += ftsBonus;
      matchedReasons.add(ftsThreadReason.get(t.id) || '历史上下文匹配');
    }

    // Recency & active state score (mild tie-breaker, never dominates strong lexical mismatch)
    const lastTs = Date.parse(t.last_activity_at || t.updated_at || t.created_at || '') || 0;
    const ageHours = lastTs ? Math.max(0, (nowMs - lastTs) / 3600000) : 9999;
    let recencyScore = 0;
    if (ageHours <= 24) recencyScore += 2.2;
    else if (ageHours <= 168) recencyScore += 1.1;
    if (t.status === 'running' || t.status === 'review') recencyScore += 2.0;
    if (t.status === 'archived') recencyScore -= 0.8;

    const totalScore = Number((lexicalScore + (lexicalScore > 0 ? recencyScore : 0)).toFixed(2));
    if (lexicalScore > 0) {
      scored.push({
        thread: t,
        categoryName: catName,
        categoryColor: catObj?.color || '#3B82F6',
        score: totalScore,
        lexicalScore: Number(lexicalScore.toFixed(2)),
        exactTitleMatch,
        matchReason: [...matchedReasons].slice(0, 2).join(' · ') || `所属分类：${catName}`,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  let topCandidates = scored.slice(0, 5);

  // If the user gave a purely vague continuation cue ("继续刚才那个任务" / "把上次的问题修一下")
  // with no domain keywords matching specifically, surface the 4 most recently active sub-threads!
  let vagueRecentFallback = false;
  if (hasContinuationCue && !explicitNewTask && topCandidates.length < 2 && strongTerms.length === 0) {
    vagueRecentFallback = true;
    const recentSubs = [...allSubs]
      .sort((a, b) => {
        const ta = Date.parse(a.last_activity_at || a.updated_at || a.created_at || '') || 0;
        const tb = Date.parse(b.last_activity_at || b.updated_at || b.created_at || '') || 0;
        return tb - ta;
      })
      .slice(0, 4);
    topCandidates = recentSubs.map((t, i) => {
      const catObj = catMap.get(t.category);
      const catName = catObj?.name || t.category || 'general';
      return {
        thread: t,
        categoryName: catName,
        categoryColor: catObj?.color || '#3B82F6',
        score: Number((8 - i * 0.6).toFixed(2)),
        lexicalScore: 0,
        exactTitleMatch: false,
        matchReason: `近期活跃子对话（${catName}）`,
      };
    });
  }

  // Decide whether ambiguity confirmation should be triggered
  let isAmbiguous = false;
  let reason = '';
  const top0 = topCandidates[0];
  const top1 = topCandidates[1];

  if (!explicitNewTask && top0 && !top0.exactTitleMatch) {
    // Sibling prefix/family collision (e.g. "机械臂设计" vs "机械臂设计2" vs "机械臂设计2 [Codex原记录]")
    const top0Title = String(top0.thread.title || '').toLowerCase();
    const hasTitleFamilyCollision =
      top1 &&
      top1.lexicalScore >= 6 &&
      topCandidates.slice(1).some((c) => {
        const ct = String(c.thread.title || '').toLowerCase();
        return (
          (top0Title.length >= 3 && ct.includes(top0Title)) ||
          (ct.length >= 3 && top0Title.includes(ct))
        );
      });

    if (vagueRecentFallback && topCandidates.length >= 2) {
      isAmbiguous = true;
      reason = `你的指令未点明具体任务名称，当前存在 ${allSubs.length} 个历史子对话，先确认要接续哪一个目标以避免误判。`;
    } else if (hasTitleFamilyCollision && (hasContinuationCue || hasTaskActionVerb)) {
      isAmbiguous = true;
      const sameFamilyCount = topCandidates.filter((c) => c.lexicalScore >= 6).length;
      reason = `检测到 ${sameFamilyCount} 个同名或高度相近的系列历史子对话，先确认要推进哪一个版本/分支以防误判。`;
    } else if (
      top1 &&
      top0.lexicalScore >= 6 &&
      top1.lexicalScore >= 5 &&
      top0.score < top1.score * 1.95 &&
      (hasContinuationCue || (hasTaskActionVerb && clean.length <= 72))
    ) {
      isAmbiguous = true;
      const sameCatCount = topCandidates.filter((c) => c.lexicalScore >= 5).length;
      reason = `检测到 ${sameCatCount} 个与当前描述高度相似的历史子对话，主动列出候选目标以防误派发。`;
    } else if (
      hasContinuationCue &&
      top1 &&
      top0.lexicalScore >= 3.5 &&
      top1.lexicalScore >= 3.0 &&
      top0.score < top1.score * 2.15
    ) {
      isAmbiguous = true;
      reason = `检测到「继续/接续」类模糊指代，且有多个相近历史子对话匹配，请确认本次目标。`;
    }
  }

  return {
    isAmbiguous,
    hasContinuationCue,
    hasTaskActionVerb,
    explicitNewTask,
    explicitThreadId: null,
    topCandidates,
    reason,
  };
}

function buildFallbackClarification(candidateReport, userText, categories = listCategories()) {
  const clean = String(userText || '').trim();
  const catMap = new Map(categories.map((c) => [c.slug, c]));
  const cands = (candidateReport?.topCandidates || []).slice(0, 4);
  const top0 = cands[0];
  const top1 = cands[1];
  const hasClearLeader = Boolean(top0 && top1 && top0.score >= top1.score * 1.15);

  const options = cands.map((c, idx) => {
    const t = c.thread;
    const catObj = catMap.get(t.category);
    const summarySnippet = (t.fold_summary || t.goal || '').replace(/\s+/g, ' ').trim().slice(0, 92);
    return {
      id: `opt_${idx + 1}`,
      kind: 'continue_subthread',
      label: `继续：${t.title}`,
      description: summarySnippet || `${c.matchReason} · 共 ${t.message_count || 0} 条记录`,
      thread_id: t.id,
      thread_title: t.title,
      thread_status: t.status,
      message_count: t.message_count || 0,
      updated_at: t.last_activity_at || t.updated_at || t.created_at || '',
      category: t.category,
      category_name: catObj?.name || c.categoryName || t.category,
      category_color: catObj?.color || c.categoryColor || '#3B82F6',
      match_reason: c.matchReason,
      recommended: idx === 0 && hasClearLeader,
      followup_prompt: `继续在子对话「${t.title}」中推进用户诉求：${clean}`,
    };
  });

  const primaryCat = cands[0]?.thread?.category || 'general';
  const primaryCatObj = catMap.get(primaryCat);
  options.push({
    id: `opt_${options.length + 1}`,
    kind: 'new_subthread',
    label: '新建独立子对话执行本次任务',
    description: '不沿用旧上下文，另开干净任务分支并自动归类沉淀记忆',
    category: primaryCat,
    category_name: primaryCatObj?.name || '自动分类',
    category_color: primaryCatObj?.color || '#06B6D4',
    recommended: false,
    followup_prompt: `请不要沿用旧子对话，直接新建一个独立子对话来处理：${clean}`,
  });

  options.push({
    id: `opt_${options.length + 1}`,
    kind: 'direct_main',
    label: '仅在主对话直接讨论 / 对比',
    description: '暂不派发子对话，直接在永续主对话中回复或横向对比上述任务',
    recommended: false,
    followup_prompt: `无需派发子对话，请直接在主对话中针对以下问题回复或对比分析：${clean}`,
  });

  return {
    question: '你想继续推进哪一个具体任务目标？',
    reason: candidateReport?.reason || '检测到多个相似历史任务或模糊指代，请先确认准确目标。',
    original_prompt: clean,
    allow_custom: true,
    source: 'guardrail',
    options,
    resolved: null,
  };
}

function normalizeClarificationPayload(raw, userText, categories = listCategories(), candidateReport = null) {
  const clean = String(userText || '').trim();
  const catMap = new Map(categories.map((c) => [c.slug, c]));
  const allSubs = listThreads({ includeArchived: true }).filter((t) => t.kind === 'sub');
  const subById = new Map(allSubs.map((t) => [t.id, t]));
  const rawOptions = Array.isArray(raw?.options) ? raw.options : [];

  const normalized = [];
  const seenThreadIds = new Set();

  for (let i = 0; i < rawOptions.length && normalized.length < 6; i++) {
    const item = rawOptions[i];
    if (!item || typeof item !== 'object') continue;
    let kind = String(item.kind || '').trim().toLowerCase();
    let threadId = String(item.thread_id || item.subthread_id || '').trim();
    let liveThread = threadId ? subById.get(threadId) || getThread(threadId) : null;

    if (!liveThread && kind === 'continue_subthread' && item.label) {
      const lblLower = String(item.label).replace(/^继续[：:\s]*/i, '').trim().toLowerCase();
      liveThread = allSubs.find((t) => t.title.toLowerCase() === lblLower) || null;
      if (liveThread) threadId = liveThread.id;
    }

    if (!kind) {
      kind = liveThread ? 'continue_subthread' : 'direct_main';
    }
    if (!['continue_subthread', 'new_subthread', 'direct_main'].includes(kind)) {
      kind = liveThread ? 'continue_subthread' : 'direct_main';
    }
    if (kind === 'continue_subthread' && !liveThread) {
      kind = 'new_subthread';
      threadId = '';
    }
    if (liveThread) {
      if (seenThreadIds.has(liveThread.id)) continue;
      seenThreadIds.add(liveThread.id);
    }

    const catSlug = liveThread?.category || item.category || '';
    const catObj = catSlug ? catMap.get(catSlug) : null;
    const label =
      String(item.label || '').trim() ||
      (liveThread
        ? `继续：${liveThread.title}`
        : kind === 'new_subthread'
          ? '新建独立子对话执行'
          : '仅在主对话直接回答');

    const fallbackDesc = liveThread
      ? (liveThread.fold_summary || liveThread.goal || `共 ${liveThread.message_count || 0} 条历史记录`).replace(/\s+/g, ' ').slice(0, 96)
      : kind === 'new_subthread'
        ? '另开独立干净上下文并自动分类'
        : '不派发子对话，主控直接回复';

    normalized.push({
      id: String(item.id || `opt_${normalized.length + 1}`),
      kind,
      label,
      description: String(item.description || '').trim() || fallbackDesc,
      thread_id: liveThread?.id || undefined,
      thread_title: liveThread?.title || undefined,
      thread_status: liveThread?.status || undefined,
      message_count: liveThread ? liveThread.message_count || 0 : undefined,
      updated_at: liveThread ? liveThread.last_activity_at || liveThread.updated_at || liveThread.created_at : undefined,
      category: catSlug || undefined,
      category_name: item.category_name || catObj?.name || catSlug || undefined,
      category_color: catObj?.color || undefined,
      match_reason: String(item.match_reason || '').trim() || undefined,
      recommended: Boolean(item.recommended),
      followup_prompt:
        String(item.followup_prompt || item.prompt || '').trim() ||
        (liveThread
          ? `继续在子对话「${liveThread.title}」中推进用户诉求：${clean}`
          : kind === 'new_subthread'
            ? `请新建独立子对话处理：${clean}`
            : `请直接在主对话回复：${clean}`),
    });
  }

  // If LLM returned fewer than 2 valid options, fall back cleanly to our candidate builder
  if (normalized.length < 2) {
    if (candidateReport?.topCandidates?.length >= 1) {
      return buildFallbackClarification(candidateReport, clean, categories);
    }
    return null;
  }

  // Always offer an escape hatch to create a new sub-thread if every option was continue_subthread
  const hasEscape = normalized.some((o) => o.kind === 'new_subthread' || o.kind === 'direct_main');
  if (!hasEscape && normalized.length < 6) {
    normalized.push({
      id: `opt_${normalized.length + 1}`,
      kind: 'new_subthread',
      label: '新建独立子对话执行本次任务',
      description: '不沿用旧上下文，另开干净任务分支并自动归类',
      recommended: false,
      followup_prompt: `请新建独立子对话处理：${clean}`,
    });
  }

  return {
    question: String(raw?.question || '').trim() || '请确认本次要推进的具体任务目标：',
    reason: String(raw?.reason || '').trim() || candidateReport?.reason || '检测到多个相似任务或需要明确方向，确认后立即精准执行。',
    original_prompt: String(raw?.original_prompt || '').trim() || clean,
    allow_custom: raw?.allow_custom !== false,
    source: 'model',
    options: normalized,
    resolved: null,
  };
}

// ============================================================================
// Smart High-Affinity Sub-Thread Reuse & Title Generalization
// ============================================================================

const EXPLICIT_NEW_BRANCH_RE = /(?:新建一个|新开一个|另开一个|不要复用|不要用旧|独立子对话|重新开一个|单独建一个)/i;
const REFINEMENT_ADDENDUM_RE =
  /(?:追加|补充|附上|加上|带上|分开源|分闭源|区分开源|开源和闭源|开闭源|还要|还需|顺便|补齐|完善一下|更新一下|改一下|细化一下|需要分|另外加上|再加|再补|再附)/i;

function isRequirementRefinement(userInput, targetSub, payload = null) {
  if (!targetSub) return false;
  if (payload?.is_addendum === true) return true;
  if (hasActiveRunsForThread(targetSub.id) || (pendingQueues.get(targetSub.id)?.length || 0) > 0) {
    return true;
  }
  const clean = String(userInput || '').trim();
  const isNewCreativeVariant =
    targetSub.category === 'design' &&
    /(?:画一套|绘制|生成一套|做一套|再画|换一个)/i.test(clean) &&
    !/(?:修改|优化|改一下|补充|追加|附上|加上|微调)/i.test(clean);
  if (isNewCreativeVariant) return false;
  return REFINEMENT_ADDENDUM_RE.test(clean);
}

function normalizeTitleCompact(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s·•\-—–_:：,，.。/\\()（）【】[\]「」《》"'`?!！？]+/g, '')
    .trim();
}

function longestCommonSubstring(a, b) {
  if (!a || !b) return '';
  let maxLen = 0;
  let endIdx = 0;
  const dp = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev + 1;
        if (dp[j] > maxLen) {
          maxLen = dp[j];
          endIdx = i;
        }
      } else {
        dp[j] = 0;
      }
      prev = tmp;
    }
  }
  return a.slice(endIdx - maxLen, endIdx);
}

function charBigramDice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const mapA = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    mapA.set(bg, (mapA.get(bg) || 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const cnt = mapA.get(bg) || 0;
    if (cnt > 0) {
      shared++;
      mapA.set(bg, cnt - 1);
    }
  }
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}

function extractRawCommonSuffix(oldTitle, newTitle) {
  const a = String(oldTitle || '').trim();
  const b = String(newTitle || '').trim();
  let i = a.length - 1;
  let j = b.length - 1;
  while (i >= 0 && j >= 0 && a[i] === b[j]) {
    i--;
    j--;
  }
  return a
    .slice(i + 1)
    .replace(/^[\s·•\-—–_:：,，.。/\\()（）【】[\]「」]+/, '')
    .trim();
}

export function findHighlyMatchingReusableSubThread(
  payload,
  cleanInput,
  {
    existingSubs = null,
    usedSubThreadIds = new Set(),
    confirmedDirective = '',
    totalDispatchesInTurn = 1,
  } = {}
) {
  if (confirmedDirective === 'create_new_subthread' || payload?.force_new === true) {
    return null;
  }
  if (EXPLICIT_NEW_BRANCH_RE.test(String(cleanInput || ''))) {
    return null;
  }

  const proposedTitle = String(payload?.title || '').trim();
  const proposedCat = String(payload?.category || '').trim().toLowerCase();
  const normProp = normalizeTitleCompact(proposedTitle);
  if (normProp.length < 4) return null;

  const subs = (existingSubs || listThreads({ includeArchived: false })).filter(
    (t) => t.kind === 'sub' && t.id.startsWith('sub_') && !usedSubThreadIds.has(t.id)
  );
  if (subs.length === 0) return null;

  let best = null;
  for (const sub of subs) {
    const normSub = normalizeTitleCompact(sub.title);
    if (normSub.length < 4) continue;
    const sameCat = Boolean(!proposedCat || proposedCat === 'general' || sub.category === proposedCat);
    const lcs = longestCommonSubstring(normSub, normProp);
    const minLen = Math.min(normSub.length, normProp.length);
    const lcsRatio = minLen > 0 ? lcs.length / minLen : 0;
    const dice = charBigramDice(normSub, normProp);

    const isMultiFanout = totalDispatchesInTurn >= 2;
    const matched = isMultiFanout
      ? sameCat && ((lcs.length >= 8 && lcsRatio >= 0.75) || dice >= 0.76)
      : (sameCat && ((lcs.length >= 6 && lcsRatio >= 0.56) || dice >= 0.55)) ||
        (lcs.length >= 8 && lcsRatio >= 0.74) ||
        dice >= 0.74;

    if (!matched) continue;

    const score = lcsRatio * 0.55 + dice * 0.45 + (sameCat ? 0.08 : 0);
    if (!best || score > best.score) {
      const commonSuffix = extractRawCommonSuffix(sub.title, proposedTitle);
      const generalizedTitle =
        commonSuffix.length >= 6 && commonSuffix !== sub.title && sub.title !== proposedTitle
          ? commonSuffix
          : null;
      best = { thread: sub, score, lcsRatio, dice, generalizedTitle };
    }
  }

  return best;
}

// ============================================================================
// Orchestration Mode & Task-Difficulty Automatic Sub-Agent Model Router
// ============================================================================

const DIFFICULTY_LABELS = {
  simple: '简单',
  medium: '中等',
  complex: '复杂',
};

const COMPLEX_TASK_RE =
  /(架构|系统设计|多文件|重构|深度调研|全景|前沿|综述|算法|求解器|运动学|强化学习|并发|排障|调试|根因|安全审计|协议|编译|优化性能|基准评测|architecture|refactor|debug|kinematics|solver|benchmark|distributed|compiler|security|migration|pipeline|worktree)/i;
const SIMPLE_TASK_RE =
  /(翻译|格式化|润色|重命名|简单查询|状态检查|摘要|列举|清单|写个小脚本|轻量|速查|文案|配色|图标|可视化预览|translate|format|rename|lint|status|quick|snippet|summary|checklist|typo)/i;

export function normalizeDifficulty(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (/(?:^|\b)(simple|easy|low|light|trivial|fast)(?:\b|$)|简单|轻量|简易|速查|基础/.test(s)) return 'simple';
  if (/(?:^|\b)(complex|hard|high|heavy|deep|expert|advanced)(?:\b|$)|复杂|困难|高难|深度|重型|架构/.test(s)) return 'complex';
  if (/(?:^|\b)(medium|normal|standard|balanced|moderate)(?:\b|$)|中等|标准|常规|均衡/.test(s)) return 'medium';
  return null;
}

export function classifyTaskDifficulty({
  explicitDifficulty = '',
  title = '',
  goal = '',
  prompt = '',
  category = '',
  priority = '',
  isolateWorktree = false,
} = {}) {
  const explicit = normalizeDifficulty(explicitDifficulty);
  if (explicit) return { difficulty: explicit, source: 'explicit' };

  const combined = `${title} ${goal} ${prompt}`.trim();
  const prio = String(priority || '').toUpperCase();
  const cat = String(category || '').toLowerCase();

  let score = 0;
  if (isolateWorktree) score += 2;
  if (prio === 'P0') score += 2;
  else if (prio === 'P2') score -= 1;
  if (cat === 'architecture' || cat === 'robotic-arm') score += 1;
  if (COMPLEX_TASK_RE.test(combined)) score += 2;
  if (SIMPLE_TASK_RE.test(combined)) score -= 2;
  if (combined.length >= 260) score += 1;
  else if (combined.length > 0 && combined.length <= 65 && prio !== 'P0') score -= 1;

  if (score >= 2) return { difficulty: 'complex', source: 'heuristic' };
  if (score <= -1) return { difficulty: 'simple', source: 'heuristic' };
  return { difficulty: 'medium', source: 'heuristic' };
}

function pickFromCatalog(models, matchers, fallback) {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  if (list.length === 0) return fallback;
  for (const m of matchers) {
    const hit =
      typeof m === 'string'
        ? list.find((item) => item.toLowerCase() === m.toLowerCase())
        : list.find((item) => m.test(item));
    if (hit) return hit;
  }
  return fallback && list.includes(fallback) ? fallback : list[0];
}

function pickProviderModelForTier(providerObj, tier, preset = 'balanced') {
  if (!providerObj) return null;
  const models = Array.isArray(providerObj.models) ? providerObj.models : [];
  const def = providerObj.default_model || models[0] || '';
  const pid = providerObj.id;

  if (pid === 'antigravity') {
    const table = {
      speed: {
        simple: ['Gemini Carbon (Low)', 'Gemini Hydrogen (Low)', /\(low\)$/i],
        medium: ['Gemini Carbon (Low)', 'Gemini Carbon (Medium)', /\(medium\)$/i],
        complex: ['Gemini Carbon (High)', 'Gemini Neon (Medium)', 'Gemini Neon (High)', /\(high\)$/i],
      },
      quality: {
        simple: ['Gemini Carbon (Medium)', 'Gemini Neon (Low)', /\(medium\)$/i],
        medium: ['Gemini Neon (High)', 'Claude Sonnet 5.5 (High)', 'Gemini Carbon (High)', /\(high\)$/i],
        complex: ['Gemini Neon (XHigh)', 'Claude Opus 5.5 (High)', 'Gemini Hydrogen (XHigh)', /\(xhigh\)$/i, /\(high\)$/i],
      },
      balanced: {
        simple: ['Gemini Carbon (Low)', 'Gemini Hydrogen (Low)', 'Claude Sonnet 5.5 (Low)', /\(low\)$/i],
        medium: ['Gemini Carbon (Medium)', 'Gemini Neon (Medium)', 'Claude Sonnet 5.5 (Medium)', /\(medium\)$/i],
        complex: ['Gemini Neon (High)', 'Claude Opus 5.5 (High)', 'Gemini Neon (XHigh)', 'Gemini Carbon (High)', /\(high\)$/i],
      },
    };
    const bucket = table[preset] || table.balanced;
    return {
      provider: 'antigravity',
      model: pickFromCatalog(models, (bucket[tier] || bucket.medium).map((m) =>
        typeof m === 'string' ? agyModelName(m, models) : m), def),
    };
  }

  if (pid === 'codex') {
    const table = {
      speed: {
        simple: ['gpt-6.2-sol', 'gpt-6.1-terra', /mini|sol|nano|flash|spark/i],
        medium: ['gpt-6.2-sol', 'gpt-6.2-astra', /sol|astra/i],
        complex: ['gpt-6.2-astra', 'gpt-6.3-astra', /astra|pro|o3/i],
      },
      quality: {
        simple: ['gpt-6.2-astra', 'gpt-6.2-sol', /astra|sol/i],
        medium: ['gpt-6.2-astra', 'gpt-6.3-astra', /astra/i],
        complex: ['gpt-6.3-astra', 'gpt-6.2-astra', /6\.3|pro|o3|astra/i],
      },
      balanced: {
        simple: ['gpt-6.2-sol', 'gpt-6.1-terra', /mini|sol|flash|spark/i],
        medium: ['gpt-6.2-astra', 'gpt-6-astra', /6\.2-astra|astra/i],
        complex: ['gpt-6.3-astra', 'gpt-6.2-astra', /6\.3|pro|o3|astra/i],
      },
    };
    const bucket = table[preset] || table.balanced;
    return {
      provider: 'codex',
      model: pickFromCatalog(models, bucket[tier] || bucket.medium, def),
    };
  }

  if (pid === 'claude') {
    const table = {
      speed: {
        simple: ['claude-haiku-4-5', /haiku/i],
        medium: ['claude-haiku-4-5', 'claude-sonnet-4-6', /sonnet/i],
        complex: ['claude-sonnet-4-6', 'claude-opus-4-6', /sonnet|opus/i],
      },
      quality: {
        simple: ['claude-sonnet-4-6', /sonnet/i],
        medium: ['claude-sonnet-4-6', 'claude-opus-4-6', /sonnet|opus/i],
        complex: ['claude-opus-4-6', /opus/i],
      },
      balanced: {
        simple: ['claude-haiku-4-5', /haiku/i],
        medium: ['claude-sonnet-4-6', /sonnet/i],
        complex: ['claude-opus-4-6', /opus/i],
      },
    };
    const bucket = table[preset] || table.balanced;
    return {
      provider: 'claude',
      model: pickFromCatalog(models, bucket[tier] || bucket.medium, def),
    };
  }

  if (pid === 'openai_compat') {
    const table = {
      speed: {
        simple: ['Muse Glimmer 1.5 30B (Low)', /\(low\)$/i],
        medium: ['Muse Glimmer 1.5 30B (Low)', 'Muse Glimmer 1.5 30B (Medium)', /\(medium\)$/i],
        complex: ['Muse Glimmer 1.5 30B (High)', /\(high\)$/i],
      },
      quality: {
        simple: ['Muse Glimmer 1.5 30B (Medium)', /\(medium\)$/i],
        medium: ['Muse Glimmer 1.5 30B (High)', /\(high\)$/i],
        complex: ['Muse Glimmer 1.5 30B (XHigh)', /\(xhigh\)$/i, /\(high\)$/i],
      },
      balanced: {
        simple: ['Muse Glimmer 1.5 30B (Low)', /\(low\)$/i],
        medium: ['Muse Glimmer 1.5 30B (Medium)', /\(medium\)$/i],
        complex: ['Muse Glimmer 1.5 30B (High)', 'Muse Glimmer 1.5 30B (XHigh)', /\(high\)$/i, /\(xhigh\)$/i],
      },
    };
    const bucket = table[preset] || table.balanced;
    return {
      provider: 'openai_compat',
      model: pickFromCatalog(models, bucket[tier] || bucket.medium, def),
    };
  }

  return {
    provider: pid,
    model: def || models[0] || '',
  };
}

export function resolveDifficultyTierMatrix(
  providersStatus,
  settings = getSettings(),
  { preferredProvider = '', preset = '' } = {}
) {
  const effectivePreset = ['balanced', 'speed', 'quality', 'hybrid'].includes(preset)
    ? preset
    : ['balanced', 'speed', 'quality', 'hybrid'].includes(settings?.orchestration?.difficultyPreset)
      ? settings.orchestration.difficultyPreset
      : 'balanced';

  const list = Array.isArray(providersStatus?.providers) ? providersStatus.providers : [];
  const byId = new Map(list.map((p) => [p.id, p]));
  const realAuthed = list.filter((p) => p.id !== 'simulator' && p.authenticated && (p.models || []).length > 0);

  const pickPrimaryPoolProvider = () => {
    if (preferredProvider && preferredProvider !== 'simulator') {
      const pref = byId.get(preferredProvider);
      if (pref && pref.authenticated && (pref.models || []).length > 0) return pref;
    }
    const defSub = byId.get(settings?.providers?.defaultSubProvider || '');
    if (defSub && defSub.id !== 'simulator' && defSub.authenticated && (defSub.models || []).length > 0) return defSub;
    const defMain = byId.get(settings?.providers?.defaultMainProvider || '');
    if (defMain && defMain.id !== 'simulator' && defMain.authenticated && (defMain.models || []).length > 0) return defMain;
    return realAuthed[0] || byId.get('antigravity') || byId.get('simulator') || null;
  };

  const primaryProv = pickPrimaryPoolProvider();
  const agyProv = byId.get('antigravity');
  const codexProv = byId.get('codex');
  const claudeProv = byId.get('claude');

  let simple = null;
  let medium = null;
  let complex = null;

  if (effectivePreset === 'hybrid' && agyProv?.authenticated && codexProv?.authenticated) {
    simple = pickProviderModelForTier(agyProv, 'simple', 'balanced');
    medium = pickProviderModelForTier(codexProv, 'medium', 'balanced');
    complex =
      pickProviderModelForTier(agyProv, 'complex', 'balanced') ||
      pickProviderModelForTier(codexProv, 'complex', 'quality');
  } else if (effectivePreset === 'hybrid' && agyProv?.authenticated && claudeProv?.authenticated) {
    simple = pickProviderModelForTier(agyProv, 'simple', 'balanced');
    medium = pickProviderModelForTier(claudeProv, 'medium', 'balanced');
    complex = pickProviderModelForTier(agyProv, 'complex', 'quality');
  } else {
    const tierPreset = effectivePreset === 'hybrid' ? 'balanced' : effectivePreset;
    simple = pickProviderModelForTier(primaryProv, 'simple', tierPreset);
    medium = pickProviderModelForTier(primaryProv, 'medium', tierPreset);
    complex = pickProviderModelForTier(primaryProv, 'complex', tierPreset);
  }

  const fallbackProvId = primaryProv?.id || settings?.providers?.defaultSubProvider || 'antigravity';
  const fallbackModel = primaryProv?.default_model || settings?.providers?.defaultSubModel || 'Gemini Carbon (Low)';

  const normalizeSlot = (slot, diff) => ({
    difficulty: diff,
    label: DIFFICULTY_LABELS[diff],
    provider: slot?.provider || fallbackProvId,
    model: slot?.model || fallbackModel,
  });

  return {
    preset: effectivePreset,
    simple: normalizeSlot(simple, 'simple'),
    medium: normalizeSlot(medium, 'medium'),
    complex: normalizeSlot(complex, 'complex'),
    authenticatedProviders: realAuthed.map((p) => ({
      id: p.id,
      name: p.name,
      default_model: p.default_model,
      models: (p.models || []).slice(0, p.id === 'antigravity' ? 80 : 12),
    })),
  };
}

function validateProviderModelChoice(providerId, modelName, providersStatus) {
  if (!providerId || !modelName) return null;
  const list = Array.isArray(providersStatus?.providers) ? providersStatus.providers : [];
  const prov = list.find((p) => p.id === providerId);
  if (!prov) return null;
  if (prov.id !== 'simulator' && !prov.authenticated) return null;
  const models = Array.isArray(prov.models) ? prov.models : [];
  if (models.length === 0) return { provider: prov.id, model: modelName };
  if (prov.id === 'antigravity') modelName = agyModelName(modelName, models);
  const exact = models.find((m) => m.toLowerCase() === String(modelName).trim().toLowerCase());
  if (exact) return { provider: prov.id, model: exact };
  return null;
}

export function resolveSubAgentModelRouting({
  payload = {},
  cleanInput = '',
  activeProvider = 'antigravity',
  orchestrationPolicy = null,
  providersStatus = null,
  settings = getSettings(),
} = {}) {
  const orch = orchestrationPolicy || {
    enabled: settings?.orchestration?.enabled !== false,
    subAgentModelMode: settings?.orchestration?.subAgentModelMode === 'fixed' ? 'fixed' : 'auto_difficulty',
    fixedProvider: settings?.orchestration?.subAgentProvider || settings?.providers?.defaultSubProvider || activeProvider,
    fixedModel: settings?.orchestration?.subAgentModel || settings?.providers?.defaultSubModel || '',
    difficultyPreset: settings?.orchestration?.difficultyPreset || 'balanced',
    difficultyMatrix: resolveDifficultyTierMatrix(providersStatus, settings, { preferredProvider: activeProvider }),
  };

  const { difficulty, source: diffSource } = classifyTaskDifficulty({
    explicitDifficulty: payload.difficulty,
    title: payload.title,
    goal: payload.goal,
    prompt: payload.prompt || cleanInput,
    category: payload.category,
    priority: payload.priority,
    isolateWorktree: Boolean(payload.isolate_worktree),
  });

  const matrix =
    orch.difficultyMatrix ||
    resolveDifficultyTierMatrix(providersStatus, settings, {
      preferredProvider: activeProvider,
      preset: orch.difficultyPreset,
    });
  const tierRec = matrix[difficulty] || matrix.medium;

  // Offline Simulator safety: keep execution inside simulator so offline E2E never invokes live CLIs,
  // while still attaching accurate difficulty & routed recommendation metadata!
  if (activeProvider === 'simulator') {
    const fixedProv = orch.fixedProvider || 'simulator';
    const fixedModel = orch.fixedModel || 'prism-sim-orchestrator';
    if (orch.subAgentModelMode === 'fixed') {
      return {
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
        difficulty,
        difficulty_label: DIFFICULTY_LABELS[difficulty],
        routing_mode: 'fixed',
        routing_source: 'user_fixed',
        routing_reason: `固定子代理策略（目标 ${fixedProv} / ${fixedModel}，离线模拟执行）`,
        recommended_provider: fixedProv,
        recommended_model: fixedModel,
      };
    }
    return {
      provider: 'simulator',
      model: 'prism-sim-orchestrator',
      difficulty,
      difficulty_label: DIFFICULTY_LABELS[difficulty],
      routing_mode: 'auto_difficulty',
      routing_source: diffSource === 'explicit' ? 'main_llm_difficulty' : 'heuristic_difficulty',
      routing_reason: `按「${DIFFICULTY_LABELS[difficulty]}」难度自动选型 → ${tierRec.model}`,
      recommended_provider: tierRec.provider,
      recommended_model: tierRec.model,
    };
  }

  // Fixed Sub-Agent Model Mode: strictly honor user's chosen fixed sub-agent provider + model
  if (orch.subAgentModelMode === 'fixed') {
    const chosenProv = orch.fixedProvider || settings?.providers?.defaultSubProvider || activeProvider;
    const provList = Array.isArray(providersStatus?.providers) ? providersStatus.providers : [];
    const provObj = provList.find((p) => p.id === chosenProv);
    const requestedModel =
      orch.fixedModel ||
      (provObj?.id === settings?.providers?.defaultSubProvider ? settings?.providers?.defaultSubModel : '') ||
      provObj?.default_model ||
      settings?.providers?.defaultSubModel ||
      tierRec.model;
    const chosenModel = chosenProv === 'antigravity' ? agyModelName(requestedModel, provObj?.models) : requestedModel;
    return {
      provider: chosenProv,
      model: chosenModel,
      difficulty,
      difficulty_label: DIFFICULTY_LABELS[difficulty],
      routing_mode: 'fixed',
      routing_source: 'user_fixed',
      routing_reason: `固定指定子代理模型（${chosenProv} / ${chosenModel}）`,
      recommended_provider: chosenProv,
      recommended_model: chosenModel,
    };
  }

  // Auto-Difficulty Mode: validate LLM's explicit choice if provided & valid; otherwise route deterministically by difficulty matrix
  if (payload.provider && payload.model && payload.provider !== 'simulator') {
    const validated = validateProviderModelChoice(payload.provider, payload.model, providersStatus);
    if (validated) {
      return {
        provider: validated.provider,
        model: validated.model,
        difficulty,
        difficulty_label: DIFFICULTY_LABELS[difficulty],
        routing_mode: 'auto_difficulty',
        routing_source: 'main_llm',
        routing_reason: `主对话按「${DIFFICULTY_LABELS[difficulty]}」难度自动选派 ${validated.model}`,
        recommended_provider: validated.provider,
        recommended_model: validated.model,
      };
    }
  }

  return {
    provider: tierRec.provider,
    model: tierRec.model,
    difficulty,
    difficulty_label: DIFFICULTY_LABELS[difficulty],
    routing_mode: 'auto_difficulty',
    routing_source: diffSource === 'explicit' ? 'difficulty_matrix' : 'heuristic_matrix',
    routing_reason: `按「${DIFFICULTY_LABELS[difficulty]}」难度自动路由至 ${tierRec.model}`,
    recommended_provider: tierRec.provider,
    recommended_model: tierRec.model,
  };
}

// ============================================================================
// Prompt Construction (Letta Core + Shared Index + LCM DAG + Action Protocol)
// ============================================================================

function buildSystemPrompt(
  ctx,
  categories,
  {
    isMain,
    userText = '',
    extraRecallContext = '',
    skillPack = null,
    yoloMode = false,
    fastRouterMode = false,
    orchestrationPolicy = null,
    recallDepth = 0,
    candidateReport = null,
    clarificationConfirmed = false,
    confirmedDirective = '',
  }
) {
  const injectedMemoryIds = new Set();
  const catMap = new Map(categories.map((c) => [c.slug, c]));
  const catList = categories.map((c) => `${c.slug}(${c.name})`).join(', ');
  const curCatName = catMap.get(ctx.thread.category)?.name || ctx.thread.category;

  const actionGuide = isMain
    ? `你是「Corda（铭弦）永续主控中枢 (Main Orchestrator)」。你可以直接回复轻量问题，也可以在回复末尾附加一个或多个结构化动作标签（系统会自动解析执行并渲染为实时协作卡片）：

0. 动态新建或更新子对话分类（按新项目/垂直领域自动扩展分类，不局限于默认分类！）：
<prism_action type="upsert_category">{"slug":"robotic-arm","name":"机械臂","description":"机械臂本体建模、URDF构建、运动学求解与可视化仿真","color":"#06B6D4","auto_rules":["机械臂","URDF","运动学","逆解","FK","IK","仿真"]}</prism_action>

1. 分发/新建或唤醒已有分类子对话（支持一次并行分发多个，也支持通过 \`task_key\` + \`depends_on\` 声明多阶段依赖接力流水线、\`difficulty\` 标注任务难度以便自动匹配子代理模型，以及 \`isolate_worktree:true\` 开启独立 Git Worktree 隔离修改代码）：
<prism_action type="dispatch_subtask">{"task_key":"可选阶段标识如step1","depends_on":["可选前置task_key或已有sub_xxx"],"pass_deliverable":true,"isolate_worktree":false,"difficulty":"simple|medium|complex","provider":"可选子代理通道id","model":"可选子代理模型名","title":"简明子对话标题","goal":"该子对话的长期目标","category":"robotic-arm","category_name":"机械臂（新建分类时可填）","category_rules":["机械臂","URDF"],"priority":"P0|P1|P2","tags":["标签1","标签2"],"subthread_id":"若路由到已有子对话则填其ID，新建则省略","prompt":"发给该子对话的具体可执行指令"}</prism_action>

2. 重新归类/整理已有子对话（同样支持移动到动态新建的分类）：
<prism_action type="organize_subthread">{"thread_id":"sub_xxx","category":"robotic-arm","category_name":"机械臂","priority":"P1","status":"running|review|done","title":"可选新标题","tags":["新标签"]}</prism_action>

3. 写入或更新分类共享记忆（供所有不同分类的子对话检索复用；domain 建议填所属项目/分类 slug；若修正旧结论请传 supersedes_id）：
<prism_action type="memory_upsert">{"category":"decision|architecture|pitfall|preference|skill|handoff|fact","domain":"所属分类或主题域slug","title":"简明标题","content":"高信息密度内容","tags":["tag"],"supersedes_id":"可选旧记忆ID","pinned":false}</prism_action>

4. 自主更新 Letta Core Memory 核心记忆块（human / workspace_state / routing_policy）：
<prism_action type="core_memory_update">{"block_key":"workspace_state","mode":"replace|append","content":"更新后的精简内容"}</prism_action>

5. Lossless-Claw 无损检索、跨分类子对话上下文访问与本机 Skill 装载：
<prism_action type="lcm_grep">{"query":"关键词","scope":"all|messages|summaries|memories"}</prism_action>
<prism_action type="lcm_expand">{"summary_id":"sum_xxx"}</prism_action>
<prism_action type="read_thread_context">{"thread_id":"sub_xxx","category":"可选：按分类名或slug整组读取","title_query":"可选：按标题关键词匹配","query":"可选关键词过滤","max_messages":8}</prism_action>
<prism_action type="load_skill">{"name":"skill名称"}</prism_action>

6. **单一永续对话防误判主动澄清（存在相似任务或描述不清时必须优先使用！）**：
<prism_action type="clarify_intent">{"question":"你想继续推进哪一个具体目标？","reason":"检测到 2+ 个相似历史子对话，先确认以避免误派发","allow_custom":true,"options":[{"id":"opt_1","kind":"continue_subthread","label":"继续：已有子对话标题","description":"该子对话的关键进展或区分点","thread_id":"sub_xxx","category":"分类slug","recommended":true,"followup_prompt":"继续该子对话的具体可执行指令"},{"id":"opt_2","kind":"new_subthread","label":"新建独立子对话执行本次任务","description":"不沿用旧上下文，另开干净任务分支","followup_prompt":"新建独立子对话处理的指令"},{"id":"opt_3","kind":"direct_main","label":"仅在主对话直接讨论 / 对比","description":"暂不派发子对话，直接回复","followup_prompt":"直接在主对话回复的指令"}]}</prism_action>

当前已有子对话分类：${catList}。
重要规则：
- 面向用户的自然语言回复写在前面，动作标签放在回复最末尾，JSON 必须严格合法（双引号、无尾逗号）。
- **单对话防误判原则（最高优先级）**：因为用户长期在同一个永续主对话下达任务，当用户表述偏模糊（如“继续刚才那个”“优化一下强化学习/部署/机械臂”“把上次的问题修一下”）或下方「候选历史子对话」存在 **2 个及以上高度相似任务** 时，**严禁盲猜或直接 dispatch_subtask！** 请先用 1 句友好提示说明存在相似任务，并附加 \`<prism_action type="clarify_intent">\` 给出 2–5 个精准选项让用户一键点选确认（若用户本轮已明确确认目标或指令指向唯一清晰任务，则直接执行，不要多余追问）。
- **高契合已有子对话优先复用（避免同类子对话膨胀）**：派发前先检查下方「活跃子对话清单」。如果新任务与某个已有子对话属于**高度契合的同源工作流/同类视觉或研发管线**（例如已有「小猫动态表情包绘制与动图生成」，新任务要求「画一套哈士奇动态表情包」），**必须优先填写该已有子对话的 \`subthread_id\` 继续完成**（可一并传更通用的 \`title\` 如 \`"动态表情包绘制与动图生成"\` 泛化升级标题，并在 prompt 中提醒成品存放在独立子目录避免覆盖旧成品），不要每换一个素材就新建重复子对话！仅在全新领域/全新独立模块或用户明确要求新建独立分支时才省略 \`subthread_id\`。
- **动态领域分类优先**：当用户提出新的项目域、硬件/软件系统或复合专题（例如“机械臂开发”→ 先建 \`robotic-arm\` / \`机械臂\` 分类，再并行拆建“URDF 构建”、“运动学求解”、“可视化仿真”等子对话并全部归入 \`robotic-arm\`），必须主动新建或更新专属领域分类，把同域子任务收纳到该分类下，而不是都塞进通用 \`engineering\` 或 \`general\`！
- **严禁调用外部 MCP 记忆工具（\`call_mcp_tool\` / \`project_memory_*\`）**：Corda 内置独立 SQLite 共享记忆引擎；所有共享记忆读写**必须且只能**通过正文末尾的 \`<prism_action type="memory_upsert">\` / \`<prism_action type="lcm_grep">\` 标签完成。非交互模式下外部 MCP 写入会被权限直接拒绝并中断整轮执行，严禁调用！
- 当用户提出复合、多步骤或可并行拆解的任务时，按合理模块数（如 2–4 个）并行分发分类子对话，并在提示中要求各子对话把关键参数/接口沉淀至共享记忆供跨类复用。
- 如果只是简单打招呼、闲聊或单步直答问题，直接回答即可，不要强行创建子对话。
- 本机 Codex 与 Antigravity 的全部 Skills 已由 Corda 原生集成并在下方提供目录索引，需要某项技能的详细步骤时直接调用 <prism_action type="load_skill"> 即可，无需运行 shell 扫描目录。`
    : `你是 Corda 的专属隔离上下文子对话（Sub-Thread）：「${ctx.thread.title}」（ID: ${ctx.thread.id}，所属分类: ${curCatName} / ${ctx.thread.category}）。
目标：${ctx.thread.goal || '完成当前分配的任务并同步结论至共享记忆索引'}。

你可以在回复末尾按需附带以下结构化动作标签（严格合法 JSON）：
1. 写入共享记忆库供主对话及其他不同分类的子对话检索复用（domain 默认建议写当前分类 "${ctx.thread.category}"）：
<prism_action type="memory_upsert">{"category":"decision|architecture|pitfall|preference|skill|handoff|fact","domain":"${ctx.thread.category}","title":"简明标题","content":"高信息密度可复用结论/接口/参数","tags":["${curCatName}","tag"],"supersedes_id":"可选"}</prism_action>

2. 将阶段性成果折叠汇报回永续主对话（Context-Folding，系统也会自动索引到全局共享记忆）：
<prism_action type="fold_to_main">{"summary":"1-3 句高密度结论摘要"}</prism_action>

3. 跨分类共享记忆检索、直接读取其他分类子对话的上下文与成果、原文展开或装载本机 Skill：
<prism_action type="lcm_grep">{"query":"关键词","scope":"all"}</prism_action>
<prism_action type="read_thread_context">{"thread_id":"其他子对话ID","category":"或按分类名/slug整组读取","title_query":"或按标题关键词匹配","query":"可选关键词","max_messages":8}</prism_action>
<prism_action type="lcm_expand">{"summary_id":"sum_xxx"}</prism_action>
<prism_action type="load_skill">{"name":"skill名称"}</prism_action>

跨类协作与最终交付规范（严格遵守）：
- **严禁调用外部 MCP 记忆工具（\`call_mcp_tool\` / \`project_memory_*\`）**：写入或检索共享记忆**必须且只能**在你的最终正文末尾附带上方 \`<prism_action type="memory_upsert">\` / \`<prism_action type="lcm_grep">\` 标签！严禁调用任何 \`call_mcp_tool\`（尤其是 \`project-memory\` / \`project_memory_upsert\`），在非交互 CLI 模式下 MCP 写入会被权限拒绝并直接中断你的整轮报告输出！
- **完整最终交付结构**：本子对话结束时，必须输出一份**完整、结构化、可直接验收的最终产出报告**，严禁只发一句过程进度或工具调用日志就结束！
  - 调研/分析类任务：必须包含完整榜单/核心结论、逐项核心特点、横向对比与清晰选型建议；
  - 图像/动图/表情包/网页/工程生成类任务：本轮成品请存放在独立目录中（勿覆盖旧轮次成品），并在最终回复中**只列出本轮新生成的最终成品文件**（\`.gif\` / \`.png\` / \`.webp\` / \`.svg\` / \`.html\` / \`.mp4\`）的**完整绝对文件路径**，Corda 将自动把它们渲染为可交互可视化画廊并高亮推送到「最终产出」栏目。
- **跨类协作**：即使某个成果属于**其他不同分类**的子对话（例如本对话在 \`${ctx.thread.category}\`，而目标成果在 \`robotic-arm\` 等其他分类），你也可以查看下方「全局共享记忆索引」与「跨分类子对话地图」，并随时调用 \`lcm_grep\` 或 \`read_thread_context\` 直接读取其完整上下文、参数与产出，再基于真实上下文作答！`;

  const orchSections = [];
  if (isMain && orchestrationPolicy) {
    if (orchestrationPolicy.enabled === false) {
      orchSections.push(
        '=== 编排模式：已关闭（单对话直答模式）===',
        '- 用户已在输入框关闭「编排模式」。本轮请**直接在主对话内完整回答或处理用户需求**，严禁主动输出 `<prism_action type="dispatch_subtask">` 派发子对话（除非用户在本轮消息中明确要求新建子对话）。',
        '- 仍可按需执行 `memory_upsert`、`lcm_grep`、`read_thread_context` 等共享记忆读写与检索操作。'
      );
    } else if (orchestrationPolicy.subAgentModelMode === 'fixed') {
      orchSections.push(
        '=== 编排模式：已开启（固定子代理模型模式）===',
        `- 用户已在输入框开启「编排模式」并指定所有派发子代理统一使用 **${orchestrationPolicy.fixedProvider} / ${orchestrationPolicy.fixedModel}**。`,
        '- 请对复杂、多步或可并行拆解的任务照常调用 `dispatch_subtask` 拆分子对话并标注 `difficulty`（`simple` / `medium` / `complex`），系统将自动强制为每个子对话分配用户指定的模型。'
      );
    } else {
      const m = orchestrationPolicy.difficultyMatrix;
      const catalogLines = (m?.authenticatedProviders || [])
        .map((p) => `  - ${p.id} (${p.name}): ${p.models.slice(0, p.id === 'antigravity' ? 80 : 8).join(', ')}`)
        .join('\n');
      orchSections.push(
        '=== 编排模式：已开启（主对话按任务难度自动选择子代理模型）===',
        '- 用户已开启「编排模式 · 按任务难度自动选型」。每次调用 `dispatch_subtask` 时，请务必根据子任务复杂度填写 `difficulty` 字段（`simple` / `medium` / `complex`），并可从下方已认证可用通道中精准填写最优 `provider` 与 `model`（若留空系统将严格按下方难度矩阵自动路由）：',
        `  - \`simple\`（简单：速查、格式化、翻译、轻量脚本、单点整理）→ **${m?.simple?.provider} / ${m?.simple?.model}**`,
        `  - \`medium\`（中等：常规功能实现、结构化调研、UI/文档改造、多步集成）→ **${m?.medium?.provider} / ${m?.medium?.model}**`,
        `  - \`complex\`（复杂：系统架构、跨模块编码、疑难排障、深度前沿综述、算法求解）→ **${m?.complex?.provider} / ${m?.complex?.model}**`,
        ...(catalogLines ? ['当前已认证可用子代理通道与模型清单（仅限选用下列真实可用模型）：\n' + catalogLines] : [])
      );
    }
  }

  const sections = [
    actionGuide,
    ...orchSections,
    ...(isMain && fastRouterMode && orchestrationPolicy?.enabled !== false
      ? [
          '=== 快慢双脑无阻塞调度模式（Fast Main Router · 已开启）===',
          '- 当前主对话以「无阻塞并发快脑中枢」模式运行，用户可能在你处理本条指令的同时继续下发下一条任务。',
          '- 对于代码修改、多文件调研、环境调试、训练/部署或独立多步工程，**不要在主对话中同步长时间执行重型工具链**；请快速判断是否需要 `clarify_intent` 澄清，目标清晰后第一时间通过 `dispatch_subtask` 拆发给对应分类子对话异步执行，主对话本身保持秒级轻量回复。',
          '- 仅对简短问答、状态汇总、记忆查询或轻量推理直接作答。',
        ]
      : []),
    ...(isMain && yoloMode
      ? [
          '=== YOLO 沉浸单窗口主控输出协议（当前已开启 YOLO 模式）===',
          '- 中央主控窗口只展示极简一句状态播报，请把不超过 30 字的极简结论放在最开头的 <prism_brief>...</prism_brief> 标签内：**完成就说某需求已完成，派发就说已安排某任务，遇到问题/无法实现就简单说明原因，严禁带入任何技术细节、参数、命令或清单！**',
          '- 详细方案、完整报告、代码或结构化交付内容请紧跟其后输出，或用 <prism_artifact title="简明产物标题" kind="report|code|plan">...</prism_artifact> 包裹，系统会自动分栏呈现在右侧「最终产出」或「过程产物」卡片中。',
        ]
      : []),
    '=== Letta Core Memory Blocks (Always In Context) ===',
    ctx.coreMemoryText || '(empty)',
    '=== Shared Long-Term Memory Index (Layer 1 · Cross-Category Discoverable) ===',
    ctx.sharedIndexText || '(暂无共享记忆)',
  ];

  if (skillPack && skillPack.totalEnabled > 0) {
    sections.push(
      `=== Local Integrated Skills Index (Codex + Antigravity + Agents · 共 ${skillPack.totalEnabled} 个已启用) ===`,
      skillPack.catalogIndexText
    );
    if (skillPack.activeSkills.length > 0) {
      sections.push(
        '=== Active Mounted / Matched Skills Instructions (SKILL.md) ===',
        skillPack.activeSkills
          .map(
            (s) =>
              `<skill name="${s.name}" sources="${s.sources.join(',')}" reason="${s.reason}" path="${s.path}">\n${s.content}\n</skill>`
          )
          .join('\n\n')
      );
    }
  }

  if (isMain) {
    sections.push(
      '=== Active Categorized Sub-Threads Roster ===',
      ctx.subthreadsRosterText || '(当前暂无活跃子对话)'
    );

    if (clarificationConfirmed) {
      sections.push(
        '=== User Target Confirmation Status ===',
        confirmedDirective === 'create_new_subthread'
          ? '✅ 用户已明确确认：请**新建独立子对话**执行本次任务（不要再调用 clarify_intent，也不要复用旧子对话）。'
          : confirmedDirective === 'answer_directly'
            ? '✅ 用户已明确确认：请**直接在主对话回复/分析**（不要再调用 clarify_intent，也不要派发子对话）。'
            : '✅ 用户已明确确认具体目标，请直接按确认后的指示执行，不要再触发 clarify_intent 追问。'
      );
    } else if (candidateReport && candidateReport.topCandidates.length > 0) {
      const candLines = candidateReport.topCandidates.map((c, idx) => {
        const t = c.thread;
        const snippet = (t.fold_summary || t.goal || '').replace(/\s+/g, ' ').slice(0, 96);
        return `${idx + 1}. [${t.id}] (分类:${c.categoryName}/${t.category} | 状态:${t.status} | 消息:${t.message_count || 0} | 匹配:${c.score} · ${c.matchReason}) ${t.title}${snippet ? ` — ${snippet}` : ''}`;
      });
      sections.push(
        '=== Task Routing Candidates & Ambiguity Signal (永续单对话防误判扫描) ===',
        [
          candidateReport.isAmbiguous
            ? `⚠️ AMBIGUITY_DETECTED: ${candidateReport.reason}\n请不要盲猜或直接 dispatch_subtask，请优先输出 <prism_action type="clarify_intent"> 列出下方匹配候选任务 + 新建/直答选项供用户一键确认！`
            : '以下为与当前描述可能相关的已有子对话（若意图仍有歧义或容易误判，同样可主动输出 clarify_intent 确认）：',
          ...candLines,
        ].join('\n')
      );
    }
  } else {
    // 1. Always inject Cross-Category Sibling Threads Map so ANY sub-thread knows deliverables in other categories!
    const otherSubs = listThreads({ includeArchived: false })
      .filter((t) => t.kind === 'sub' && t.id !== ctx.thread.id)
      .slice(0, 18);
    if (otherSubs.length > 0) {
      sections.push(
        '=== Cross-Category Sibling Threads & Deliverables Map (可用 read_thread_context 跨类深入访问) ===',
        otherSubs
          .map((t) => {
            const cName = catMap.get(t.category)?.name || t.category;
            return `- [${t.id}] (分类:${cName}/${t.category} | ${t.status}) ${t.title}${t.fold_summary ? ` — 成果: ${t.fold_summary.replace(/\s+/g, ' ').slice(0, 110)}` : ''}`;
          })
          .join('\n')
      );
    }

    // 2. Proactive Cross-Category Multi-Source FTS5 Recall using BOTH latest userText AND thread goal!
    const recallQuery = `${userText} ${ctx.thread.title} ${ctx.thread.goal}`.trim();
    const related = lcmGrep(recallQuery, {
      scope: 'all',
      excludeThreadId: ctx.thread.id,
      limit: 6,
    });
    const crossMemLines = related.memories.slice(0, 6).map((m) => {
      injectedMemoryIds.add(m.id);
      const domName = catMap.get(m.domain)?.name || m.domain;
      const srcInfo = m.source_thread_id ? ` | 来源子对话:${m.source_thread_title || m.source_thread_id}(${m.source_thread_id})` : '';
      return `- [${m.id}|${m.category}|域:${domName}(${m.domain})${srcInfo}] ${m.title}: ${m.content.replace(/\s+/g, ' ').slice(0, 260)}`;
    });
    const crossMsgLines = related.messages
      .filter((m) => m.thread_id !== ctx.thread.id && m.role !== 'system')
      .slice(0, 4)
      .map((m) => {
        const cName = catMap.get(m.thread_category)?.name || m.thread_category || 'general';
        return `- [子对话:${m.thread_title || m.thread_id}(${m.thread_id}) | 分类:${cName} | #${m.seq} ${m.role}] ${redactSecrets(m.content).replace(/\s+/g, ' ').slice(0, 260)}`;
      });

    if (crossMemLines.length > 0 || crossMsgLines.length > 0) {
      const blocks = [];
      if (crossMemLines.length > 0) {
        blocks.push('【匹配的跨分类共享记忆】\n' + crossMemLines.join('\n'));
      }
      if (crossMsgLines.length > 0) {
        blocks.push('【匹配的其他子对话上下文片段】\n' + crossMsgLines.join('\n'));
      }
      sections.push(
        '=== Proactive Cross-Category Shared Memories & Sibling Evidence ===',
        blocks.join('\n\n')
      );

      // Record a live cross-category recall telemetry event when hits originate from OTHER categories!
      if (recallDepth === 0) {
        const externalCats = new Set([
          ...related.memories
            .filter((m) => m.domain && m.domain !== ctx.thread.category)
            .map((m) => catMap.get(m.domain)?.name || m.domain),
          ...related.messages
            .filter((m) => m.thread_category && m.thread_category !== ctx.thread.category && m.thread_id !== 'main')
            .map((m) => catMap.get(m.thread_category)?.name || m.thread_category),
        ]);
        if (externalCats.size > 0) {
          recordCollabEvent({
            event_type: 'cross_recall',
            source_thread_id: ctx.thread.id,
            summary: `跨类共享记忆自动命中：「${ctx.thread.title}」自动关联到 [${[...externalCats].slice(0, 3).join('、')}] 的 ${related.memories.length} 条记忆 / ${crossMsgLines.length} 条异类上下文`,
            payload: {
              actor_category: ctx.thread.category,
              matched_categories: [...externalCats],
              memory_hits: related.memories.length,
              message_hits: crossMsgLines.length,
            },
          });
        }
      }
    }
  }

  if (extraRecallContext) {
    sections.push('=== Lossless & Cross-Category Evidence Retrieved Just Now ===', extraRecallContext);
  }
  const required = sections.join('\n\n');
  const budget = Math.floor(Number(ctx.metrics.budgetTokens));
  // Keep room for provider wrappers and tool definitions. Never truncate the current request.
  const available = budget - estimateTokens(required) - estimateTokens(userText) - 1024;
  if (!Number.isFinite(available) || available < 0) {
    throw new Error('当前输入与必要系统指令已超出上下文预算，请缩短输入、减少挂载技能或调整上下文预算。');
  }
  const summaries = [];
  let remaining = available;
  for (const node of [...ctx.frontierSummaries].reverse()) {
    const text = `<lcm_summary id="${node.id}" depth="${node.depth}">\n标题: ${node.title}\n${node.content}\n</lcm_summary>`;
    const cost = estimateTokens(text) + 2;
    if (cost > remaining - Math.min(available / 2, ctx.metrics.tailTokens)) break;
    summaries.unshift(text);
    remaining -= cost;
  }
  if (summaries.length) sections.push('=== LCM Summary DAG (lcm_expand 可还原原文) ===', ...summaries);
  return { systemPrompt: sections.join('\n\n'), memoryIds: [...injectedMemoryIds], historyBudget: remaining };
}

function buildConversationPrompt(ctx, latestUserText, currentId, historyBudget) {
  const historyLines = [];
  const recent = ctx.freshTail.filter(m => m.id !== currentId && m.role !== 'system').slice(-14);
  for (const m of recent.reverse()) {
    const tag =
      m.role === 'user'
        ? 'USER'
        : m.role === 'fold'
          ? `SUBTHREAD_FOLD(${m.meta?.from_thread_title || m.meta?.from_thread_id || 'sub'})`
          : m.role === 'dispatch'
            ? 'DISPATCH_EVENT'
            : 'ASSISTANT';
    const line = `[${tag} #${m.seq}]: ${m.content}`;
    const cost = estimateTokens(line) + 2;
    if (cost > historyBudget) break;
    historyLines.unshift(line);
    historyBudget -= cost;
  }
  return [
    '=== Recent Verbatim Messages (Fresh Tail) ===',
    historyLines.join('\n\n') || '(开始新对话)',
    '',
    '=== Current Input To Respond To ===',
    latestUserText,
  ].join('\n');
}

// ============================================================================
// Execute Turn (Main Concurrent runId + Sub Serial Queue + Fast/Slow Brain)
// ============================================================================

export function submitThreadTurn(
  threadId,
  userText,
  {
    providerOverride = null,
    modelOverride = null,
    effortOverride = null,
    orchestrationEnabledOverride = undefined,
    subAgentModelModeOverride = null,
    subAgentProviderOverride = null,
    subAgentModelOverride = null,
    difficultyPresetOverride = null,
    autoFoldToMain = false,
    dispatchedFromMain = false,
    isAppendedRequirement = false,
    supersedesPriorDeliverable = false,
    skipUserMessageAppend = false,
    recallDepth = 0,
    extraRecallContext = '',
    clarificationConfirmed = false,
    confirmedDirective = '',
    queueMode = 'parallel', // 'parallel' | 'queue'
    forceParallel = false,
    existingRunId = null,
    existingUserMsg = null,
    queuedIds = [],
    mergedTasks = [],
    taskId = null,
    retryOf = null,
    resumeSessionId = null,
    handoffFrom = null,
  } = {}
) {
  const thread = getThread(threadId);
  if (!thread) throw new Error(`Thread not found: ${threadId}`);

  const cleanInput = String(userText || '').trim();
  if (!cleanInput) throw new Error('消息内容不能为空');

  if (thread.worktree_path) {
    verifyWorktree(thread.worktree_path, thread.base_repo_dir, thread.worktree_branch);
    if (thread.working_dir !== thread.worktree_path) throw new Error('执行目录与独立工作树不一致');
  }
  if (!handoffFrom && thread.status === 'queued' && thread.handoff_payload?.pending_prompt) {
    throw new Error('该阶段仍在等待上游任务，请先取消等待或完成上游任务');
  }
  const curSettings = getSettings();
  const isMain = thread.kind === 'main';
  const activeForThread = getActiveRunsForThread(threadId);
  const maxConc = isMain ? getMainConcurrencyLimit(curSettings) : 1;

  // Determine whether to run immediately or enqueue cleanly (never throw blocking error!)
  const shouldQueue =
    !forceParallel &&
    recallDepth === 0 &&
    (isMain
      ? queueMode === 'queue'
        ? activeForThread.length > 0
        : activeForThread.length >= maxConc
      : activeForThread.length > 0);

  const requestedOptions = {
    providerOverride, modelOverride, effortOverride, orchestrationEnabledOverride,
    subAgentModelModeOverride, subAgentProviderOverride, subAgentModelOverride,
    difficultyPresetOverride, autoFoldToMain, dispatchedFromMain, isAppendedRequirement,
    supersedesPriorDeliverable, skipUserMessageAppend, clarificationConfirmed, confirmedDirective,
  };
  if (shouldQueue) {
    const queueId = `q_${crypto.randomBytes(5).toString('hex')}`;
    const list = pendingQueues.get(threadId) || [];
    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });
    const entry = {
      queueId,
      threadId,
      threadTitle: thread.title,
      threadKind: thread.kind,
      category: thread.category || 'general',
      userText: cleanInput,
      promptPreview: makePromptPreview(cleanInput, 72),
      queueMode: isMain ? queueMode : 'queue',
      enqueuedAt: Date.now(),
      options: { ...requestedOptions, taskId },
      resolve: resolveFn,
      reject: rejectFn,
    };
    const planned = atomicWrite(db => {
      const task = taskId ? { id: taskId } : planTask(thread, { title: makePromptPreview(cleanInput) });
      entry.options.taskId = task.id;
      db.prepare(`INSERT INTO pending_turns
        (queue_id, thread_id, content, options_json, queue_mode, enqueued_at, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM pending_turns WHERE thread_id=?))`)
        .run(queueId, threadId, cleanInput, JSON.stringify(entry.options), entry.queueMode, entry.enqueuedAt, threadId);
      return task;
    });
    list.push(entry);
    pendingQueues.set(threadId, list);
    broadcastQueueUpdate(threadId);

    return {
      accepted: true,
      queued: true,
      queue_id: queueId,
      task_id: planned.id,
      position: list.length,
      thread_id: threadId,
      run_id: null,
      user_message: null,
      promise,
    };
  }

  // Optional provider/model override updates thread preference
  const activeProvider = providerOverride || thread.provider || 'antigravity';
  const fastRouterEnabled = Boolean(isMain && curSettings.orchestration?.fastRouterMode !== false);
  const fastRouterModel = String(curSettings.orchestration?.fastRouterModel || '').trim();
  const requestedModel =
    modelOverride ||
    (fastRouterEnabled && fastRouterModel && activeProvider !== 'simulator'
      ? fastRouterModel
      : thread.model || 'Gemini Carbon (Medium)');
  const activeModel = activeProvider === 'antigravity' ? agyModelName(requestedModel) : requestedModel;
  const activeEffort = (activeProvider === 'antigravity' && agyEffort(activeModel)) ||
    effortOverride || (activeProvider === 'codex' && thread.provider !== 'codex' && curSettings.providers.codexReasoningEffort) ||
    thread.effort || 'medium';

  if (providerOverride || modelOverride || effortOverride) {
    updateThread(threadId, {
      provider: activeProvider,
      model: modelOverride ? activeModel : thread.model || activeModel,
      effort: activeEffort,
    });
  }

  const runId = existingRunId || `run_${crypto.randomBytes(6).toString('hex')}`;
  const promptPreview = makePromptPreview(cleanInput, 72);

  // Claim pending work and save the user input in the same transaction. An interrupted
  // run with a committed input is never silently replayed on the next startup.
  const { userMsg, execution } = atomicWrite((db) => {
    if (queuedIds.length) {
      const claim = db.prepare('DELETE FROM pending_turns WHERE queue_id=? AND thread_id=?');
      for (const id of queuedIds) {
        if (claim.run(id, threadId).changes !== 1) throw new Error('排队指令已取消或已被处理');
      }
    }
    const msg = !resumeSessionId && !skipUserMessageAppend && recallDepth === 0
      ? appendMessage(threadId, {
          role: 'user', content: cleanInput,
          meta: { dispatchedFromMain, run_id: runId, ...(queuedIds.length ? { queue_ids: queuedIds } : {}) },
        })
      : existingUserMsg;
    const execution = beginAttempt({
      thread, taskId, attemptId: runId, inputId: msg?.id ?? null, retryOf, continuation: Boolean(existingRunId),
      options: { ...requestedOptions, providerOverride: activeProvider, modelOverride: activeModel, effortOverride: activeEffort },
      provider: activeProvider, model: activeModel, title: makePromptPreview(cleanInput),
    });
    for (const id of mergedTasks) settlePending(id, execution.id);
    // Consume a staged handoff atomically with appending its first user message.
    updateThread(threadId, {
      status: 'running', touchActivity: true,
      ...(handoffFrom ? {
        handoff_payload: {
          ...thread.handoff_payload,
          pending_prompt: '',
          handed_off_at: new Date().toISOString(),
          received_from: handoffFrom,
        },
      } : {}),
    });
    return { userMsg: msg, execution };
  });

  const controller = new AbortController();
  const runMeta = {
    execution,
    resumeSessionId,
    runId,
    threadId,
    controller,
    startedAt: Date.now(),
    threadTitle: thread.title,
    threadKind: thread.kind,
    category: thread.category || 'general',
    provider: activeProvider,
    model: activeModel,
    promptPreview,
    userMessageId: userMsg?.id || null,
    stage: 'connecting',
    visibleChars: 0,
    thinkingChars: 0,
    toolSteps: [],
  };
  activeRuns.set(runId, runMeta);

  broadcastEvent('stream_start', {
    run_id: runId,
    thread_id: threadId,
    thread_title: thread.title,
    thread_kind: thread.kind,
    category: thread.category || 'general',
    provider: activeProvider,
    model: activeModel,
    prompt_preview: promptPreview,
    user_message_id: runMeta.userMessageId,
    started_at: runMeta.startedAt,
    recall_depth: recallDepth,
    active_runs_for_thread: getActiveRunsForThread(threadId).length,
  });

  const promise = executeTurnRun({
    runId,
    runMeta,
    thread,
    threadId,
    cleanInput,
    activeProvider,
    activeModel,
    activeEffort,
    fastRouterEnabled,
    orchestrationEnabledOverride,
    subAgentModelModeOverride,
    subAgentProviderOverride,
    subAgentModelOverride,
    difficultyPresetOverride,
    userMsg,
    autoFoldToMain,
    dispatchedFromMain,
    isAppendedRequirement,
    supersedesPriorDeliverable,
    recallDepth,
    extraRecallContext,
    clarificationConfirmed,
    confirmedDirective,
  });

  return {
    accepted: true,
    queued: false,
    queue_id: null,
    task_id: execution.id, workflow_id: execution.workflow_id,
    position: 0,
    thread_id: threadId,
    run_id: runId,
    user_message: userMsg,
    promise,
  };
}

export function retryExecution(taskId, expectedAttemptId, { resume = false } = {}) {
  const { threadId, content, options, inputId, resumeSessionId } = getRetry(taskId, expectedAttemptId, { resume });
  if (threadHasPendingWork(threadId)) throw new Error('该对话仍有进行中的任务');
  return submitThreadTurn(threadId, content, {
    ...options, taskId, retryOf: expectedAttemptId, resumeSessionId,
    existingUserMsg: resumeSessionId ? { id: inputId, role: 'user', content } : null,
  });
}

export async function runThreadTurn(threadId, userText, options = {}) {
  const submitted = submitThreadTurn(threadId, userText, options);
  return await submitted.promise;
}

async function executeTurnRun({
  runId,
  runMeta,
  thread,
  threadId,
  cleanInput,
  activeProvider,
  activeModel,
  activeEffort,
  fastRouterEnabled,
  orchestrationEnabledOverride = undefined,
  subAgentModelModeOverride = null,
  subAgentProviderOverride = null,
  subAgentModelOverride = null,
  difficultyPresetOverride = null,
  userMsg,
  autoFoldToMain,
  dispatchedFromMain,
  isAppendedRequirement = false,
  supersedesPriorDeliverable = false,
  recallDepth,
  extraRecallContext,
  clarificationConfirmed,
  confirmedDirective,
}) {
  const { controller, promptPreview } = runMeta;

  try {
    const ctx = assembleWorkingContext(threadId);
    const categories = listCategories();
    const isMain = thread.kind === 'main';
    const curSettings = getSettings();
    const yoloMode = Boolean(isMain && curSettings.yolo?.enabled);
    const orchSettings = curSettings.orchestration || {};
    const providersStatus = isMain ? await getProvidersStatus().catch(() => null) : null;
    const orchestrationEnabled =
      typeof orchestrationEnabledOverride === 'boolean'
        ? orchestrationEnabledOverride
        : orchSettings.enabled !== false;
    const subAgentModelMode =
      subAgentModelModeOverride === 'fixed' || subAgentModelModeOverride === 'auto_difficulty'
        ? subAgentModelModeOverride
        : orchSettings.subAgentModelMode === 'fixed'
          ? 'fixed'
          : 'auto_difficulty';
    const difficultyPreset =
      ['balanced', 'speed', 'quality', 'hybrid'].includes(difficultyPresetOverride)
        ? difficultyPresetOverride
        : ['balanced', 'speed', 'quality', 'hybrid'].includes(orchSettings.difficultyPreset)
          ? orchSettings.difficultyPreset
          : 'balanced';
    const fixedProvider =
      String(subAgentProviderOverride || orchSettings.subAgentProvider || curSettings.providers?.defaultSubProvider || activeProvider).trim();
    const requestedFixedModel =
      String(subAgentModelOverride || orchSettings.subAgentModel || curSettings.providers?.defaultSubModel || '').trim();
    const fixedModel = fixedProvider === 'antigravity' ? agyModelName(requestedFixedModel) : requestedFixedModel;
    const difficultyMatrix = isMain
      ? resolveDifficultyTierMatrix(providersStatus, curSettings, {
          preferredProvider: activeProvider,
          preset: difficultyPreset,
        })
      : null;
    const orchestrationPolicy = isMain
      ? {
          enabled: orchestrationEnabled,
          subAgentModelMode,
          fixedProvider,
          fixedModel: fixedModel || difficultyMatrix?.medium?.model || '',
          difficultyPreset,
          difficultyMatrix,
        }
      : null;

    const candidateReport =
      isMain && orchestrationEnabled && !clarificationConfirmed
        ? analyzeMainTaskCandidates(cleanInput, categories)
        : null;
    const skillPack = selectSkillsForTurn({ thread: ctx.thread, userText: cleanInput, maxAuto: 2 });
    const { systemPrompt, memoryIds, historyBudget } = buildSystemPrompt(ctx, categories, {
      isMain,
      userText: cleanInput,
      extraRecallContext,
      skillPack,
      yoloMode,
      fastRouterMode: fastRouterEnabled,
      orchestrationPolicy,
      recallDepth,
      candidateReport,
      clarificationConfirmed,
      confirmedDirective,
    });
    const prompt = buildConversationPrompt(ctx, cleanInput, userMsg?.id, historyBudget);

    const stream = runMeta.stream = createStreamBuffer(runMeta, stripActionTagsForStreaming);

    const result = await invokeProvider({
      provider: activeProvider,
      model: activeModel,
      effort: activeEffort,
      // The original AGY session already has the request and tool history.
      prompt: runMeta.resumeSessionId ? resumeInstruction : prompt,
      systemPrompt: runMeta.resumeSessionId ? '' : systemPrompt,
      threadId,
      targetHost: thread.target_host || 'local',
      orchestrationEnabled,
      threadKind: thread.kind,
      threadTitle: thread.title,
      userText: cleanInput,
      cwd: thread.working_dir || process.cwd(),
      externalSessionId: runMeta.resumeSessionId || '',
      signal: controller.signal,
      onDelta: stream.text,
      onThinking: stream.thinking,
      onStatus: (st) => {
        if (st?.stage) runMeta.stage = st.stage;
        broadcastEvent('stream_status', { run_id: runId, thread_id: threadId, status: st });
      },
      onToolStep: (step) => {
        const idx = runMeta.toolSteps.findIndex(
          (s) => s.step_index != null && step.step_index != null && s.step_index === step.step_index && s.name === step.name
        );
        if (idx >= 0) runMeta.toolSteps[idx] = step;
        else runMeta.toolSteps.push(step);
        if (runMeta.toolSteps.length > 24) runMeta.toolSteps = runMeta.toolSteps.slice(-24);
        broadcastEvent('stream_tool', {
          run_id: runId,
          thread_id: threadId,
          thread_title: thread.title,
          provider: activeProvider,
          model: activeModel,
          step,
        });
      },
    }).finally(stream.close);
    if (controller.signal.aborted) throw new Error('生成已被用户中止');

    const { cleanText, actions } = parsePrismActions(result.text || stream.rawText);

    // Handle inner Lossless Recall, Cross-Category Sibling Context Reader & Dynamic Skill Loading tools (up to 2 chained passes!)
    const recallActions = actions.filter(
      (a) =>
        a.type === 'lcm_grep' ||
        a.type === 'lcm_expand' ||
        a.type === 'read_thread_context' ||
        a.type === 'load_skill'
    );
    if (recallActions.length > 0 && recallDepth < 2) {
      const recallChunks = [];
      for (const act of recallActions) {
        if (act.type === 'load_skill' && (act.payload?.name || act.payload?.id)) {
          const detail = getSkillDetail(act.payload.name || act.payload.id);
          if (detail) {
            recordCollabEvent({
              event_type: 'skill_load',
              source_thread_id: threadId,
              summary: `动态装载本机 Skill 规范：${detail.name} (${detail.source_labels.join('/')})`,
              payload: { skill_id: detail.id, name: detail.name },
            });
            const body =
              detail.content.length > 4800
                ? `${detail.content.slice(0, 4800)}\n...(已截断，完整路径：${detail.real_path})`
                : detail.content;
            recallChunks.push(
              `[load_skill name="${detail.name}" sources="${detail.source_labels.join(',')}" path="${detail.real_path}"]\n${body}`
            );
          }
        } else if (act.type === 'lcm_grep' && act.payload?.query) {
          const hits = lcmGrep(act.payload.query, {
            scope: act.payload.scope || 'all',
            category: act.payload.category || null,
            domain: act.payload.domain || null,
            limit: 8,
          });
          recordCollabEvent({
            event_type: 'lcm_grep',
            source_thread_id: threadId,
            summary: `LCM 检索「${act.payload.query}」命中 ${hits.memories.length} 记忆 / ${hits.summaries.length} 摘要 / ${hits.messages.length} 原文`,
            payload: { query: act.payload.query },
          });
          recallChunks.push(
            `[lcm_grep query="${act.payload.query}"]\n` +
              JSON.stringify(
                {
                  memories: hits.memories.slice(0, 6).map((m) => ({
                    id: m.id,
                    category: m.category,
                    domain: m.domain,
                    source_thread_id: m.source_thread_id,
                    source_thread_title: m.source_thread_title || '',
                    source_thread_category: m.source_thread_category || '',
                    title: m.title,
                    content: m.content.slice(0, 320),
                  })),
                  summaries: hits.summaries.slice(0, 4).map((s) => ({
                    id: s.id,
                    thread_id: s.thread_id,
                    thread_title: s.thread_title || '',
                    thread_category: s.thread_category || '',
                    depth: s.depth,
                    title: s.title,
                    content: s.content.slice(0, 280),
                  })),
                  messages: hits.messages.slice(0, 6).map((m) => ({
                    id: m.id,
                    thread_id: m.thread_id,
                    thread_title: m.thread_title || '',
                    thread_category: m.thread_category || '',
                    seq: m.seq,
                    role: m.role,
                    content: m.content.slice(0, 360),
                  })),
                },
                null,
                2
              )
          );
        } else if (act.type === 'read_thread_context' && act.payload) {
          const snap = readThreadContextSnapshot(act.payload, {
            query: act.payload.query || '',
            maxMessages: act.payload.max_messages || 8,
            actorThreadId: threadId,
          });
          if (snap && snap.snapshots.length > 0) {
            const formatted = snap.snapshots
              .map((s) => {
                const memTxt = s.memories
                  .map((m) => `  - [${m.id}|${m.category}] ${m.title}: ${m.content.slice(0, 360)}`)
                  .join('\n');
                const sumTxt = s.summaries
                  .map((sm) => `  - [${sm.id}|L${sm.depth}] ${sm.title}: ${sm.content.slice(0, 260)}`)
                  .join('\n');
                const msgTxt = s.messages
                  .map((m) => `  - [#${m.seq} ${m.role}] ${m.content.slice(0, 620)}`)
                  .join('\n');
                return [
                  `### 跨分类子对话上下文：${s.thread.title} (${s.thread.id}) [分类: ${s.thread.category_name}/${s.thread.category} | 状态: ${s.thread.status}]`,
                  s.thread.goal ? `目标：${s.thread.goal}` : '',
                  s.thread.fold_summary ? `折叠成果摘要：${s.thread.fold_summary}` : '',
                  memTxt ? `关联共享记忆：\n${memTxt}` : '',
                  sumTxt ? `阶段摘要：\n${sumTxt}` : '',
                  msgTxt ? `关键原始对话与产出：\n${msgTxt}` : '',
                ]
                  .filter(Boolean)
                  .join('\n');
              })
              .join('\n\n---\n\n');
            recallChunks.push(`[read_thread_context matched=${snap.snapshots.length}]\n${formatted}`);
          }
        } else if (act.type === 'lcm_expand' && act.payload?.summary_id) {
          const expanded = lcmExpand(act.payload.summary_id, { actorThreadId: threadId, maxMessages: 25 });
          if (expanded) {
            recallChunks.push(
              `[lcm_expand summary_id="${act.payload.summary_id}" restored=${expanded.messages.length} verbatim messages]\n` +
                expanded.messages
                  .map((m) => `[#${m.seq} ${m.role} ${m.created_at}] ${m.content.slice(0, 420)}`)
                  .join('\n')
            );
          }
        }
      }

      if (recallChunks.length > 0) {
        activeRuns.delete(runId);
        return await runThreadTurn(threadId, cleanInput, {
          providerOverride: activeProvider,
          modelOverride: activeModel,
          effortOverride: activeEffort,
          orchestrationEnabledOverride,
          subAgentModelModeOverride,
          subAgentProviderOverride,
          subAgentModelOverride,
          difficultyPresetOverride,
          autoFoldToMain,
          dispatchedFromMain,
          skipUserMessageAppend: true,
          recallDepth: recallDepth + 1,
          extraRecallContext: [extraRecallContext, ...recallChunks].filter(Boolean).join('\n\n'),
          clarificationConfirmed,
          confirmedDirective,
          forceParallel: true,
          existingRunId: runId,
          taskId: runMeta.execution.id,
          existingUserMsg: userMsg,
        });
      }
    }

    // ------------------------------------------------------------------------
    // Perpetual Single-Thread Disambiguation: <prism_action type="clarify_intent">
    // + Deterministic Safety Guardrail against blind ambiguous dispatch!
    // ------------------------------------------------------------------------
    let clarificationObj = null;
    if (isMain && !clarificationConfirmed) {
      const explicitClarifyAct = actions.find((a) => a.type === 'clarify_intent' && a.payload);
      if (explicitClarifyAct) {
        clarificationObj = normalizeClarificationPayload(
          explicitClarifyAct.payload,
          cleanInput,
          categories,
          candidateReport
        );
      } else if (candidateReport?.isAmbiguous) {
        const hasBlindDispatch = actions.some((a) => a.type === 'dispatch_subtask');
        const modelAskedInProse = PROSE_CLARIFY_RE.test(cleanText);
        if (hasBlindDispatch || modelAskedInProse || candidateReport.hasContinuationCue) {
          clarificationObj = buildFallbackClarification(candidateReport, cleanInput, categories);
        }
      }
    }

    // Execute all orchestration, dynamic taxonomy & memory actions!
    // Always run upsert_category actions FIRST so newly created domain categories exist before dispatching sub-threads!
    // If clarification is required this turn — OR if Orchestration Mode is OFF (unless explicitly confirmed new sub) — hold back dispatch_subtask!
    const suppressDispatch =
      Boolean(clarificationObj) ||
      (isMain && !orchestrationEnabled && confirmedDirective !== 'create_new_subthread');
    const effectiveActions = suppressDispatch
      ? actions.filter((a) => a.type !== 'dispatch_subtask' && a.type !== 'clarify_intent')
      : actions.filter((a) => a.type !== 'clarify_intent');
    const orderedActions = orderDispatches([
      ...effectiveActions.filter((a) => a.type === 'upsert_category'),
      ...effectiveActions.filter((a) => a.type !== 'upsert_category'),
    ], getThread);
    const executedActions = [];
    const subTasksToLaunch = [];
    let explicitFoldSummary = '';
    const dispatchedKeyMap = new Map();
    const plannedTasks = new Map();
    const dispatches = isMain ? orderedActions.filter(a => a.type === 'dispatch_subtask') : [];
    const usedSubThreadIds = new Set(dispatches.map(a => a.payload.subthread_id).filter(Boolean));
    const placements = new Map();
    const repoUsers = new Map();
    const baseCommits = new Map();
    const registerRepo = (repo, id) => {
      if (!repo) return;
      if (!repoUsers.has(repo)) repoUsers.set(repo, new Set());
      repoUsers.get(repo).add(id);
    };
    if (dispatches.length) {
      for (const live of activeRuns.values()) {
        if (live.threadKind !== 'sub') continue;
        const t = getThread(live.threadId);
        if (t) registerRepo(detectGitRepoRoot(t.base_repo_dir || t.working_dir), t.id);
      }
    }
    // Resolve the whole batch first. Counting during launch left the first writer on the base checkout.
    for (const action of dispatches) {
      const p = action.payload;
      const explicit = p.subthread_id ? getThread(p.subthread_id) : null;
      const reuse = explicit ? null : findHighlyMatchingReusableSubThread(p, cleanInput, {
        usedSubThreadIds, confirmedDirective, totalDispatchesInTurn: dispatches.length,
      });
      const existing = explicit || reuse?.thread;
      if (existing) usedSubThreadIds.add(existing.id);
      const cwd = existing?.base_repo_dir || existing?.working_dir || p.working_dir || thread.working_dir;
      const repoRoot = detectGitRepoRoot(cwd);
      const category = p.category || existing?.category || classifyTextCategory(p.prompt || p.goal || cleanInput).category;
      const coding = ['engineering', 'coding', 'code', 'development'].includes(category) || !!p.isolate_worktree;
      if (coding) registerRepo(repoRoot, existing?.id || action);
      placements.set(action, { existing, reuse, cwd, repoRoot, coding });
    }
    for (const placement of placements.values()) {
      const root = placement.repoRoot;
      if (!root || !placement.coding || baseCommits.has(root)) continue;
      try { baseCommits.set(root, readBaseCommit(root)); } catch { baseCommits.set(root, null); }
    }

    if (clarificationObj) {
      executedActions.push({
        type: 'clarify_intent',
        question: clarificationObj.question,
        option_count: clarificationObj.options.length,
        source: clarificationObj.source,
      });
    }

    const failedTaskKeys = new Set();
    for (const act of orderedActions) {
      try {
        if (act.type === 'dispatch_subtask' && act.payload.depends_on?.some(k => failedTaskKeys.has(String(k).trim()))) {
          throw new Error('上游任务启动失败，下游已暂停');
        }
        if (act.type === 'upsert_category' && act.payload && (act.payload.slug || act.payload.name)) {
          const p = act.payload;
          const savedCat = upsertCategory({
            slug: p.slug,
            name: p.name,
            color: p.color,
            icon: p.icon || 'folder',
            description: p.description || '',
            auto_rules: Array.isArray(p.auto_rules) ? p.auto_rules : [],
            merge_rules: p.merge_rules !== false,
            actorThreadId: threadId,
          });
          executedActions.push({
            type: 'upsert_category',
            slug: savedCat.slug,
            name: savedCat.name,
            color: savedCat.color,
          });
        } else if (act.type === 'dispatch_subtask' && act.payload && isMain) {
          const p = act.payload;
          const { existing, reuse, cwd, repoRoot, coding } = placements.get(act);
          let targetSub = existing;
          const autoReused = Boolean(reuse);
          const evolvedTitle = reuse?.generalizedTitle;
          if (existing && existing.kind !== 'sub') throw new Error('只能派发到子对话');
          if (existing?.status === 'queued' && existing.handoff_payload?.pending_prompt) {
            throw new Error('该子对话仍在等待前置任务，已保留原交接');
          }
          const isolate = Boolean(p.isolate_worktree || (repoRoot && coding &&
            curSettings.orchestration?.autoWorktreeForParallelCode !== false && repoUsers.get(repoRoot)?.size > 1));
          if (existing && !existing.worktree_path && isolate && threadHasPendingWork(existing.id)) {
            throw new Error('执行中的子对话无法切换工作树，请完成后重试');
          }
          if (existing && p.depends_on?.length && threadHasPendingWork(existing.id)) {
            throw new Error('依赖任务不能覆盖运行中的子对话');
          }

          const routedModel = resolveSubAgentModelRouting({
            payload: p,
            cleanInput,
            activeProvider,
            orchestrationPolicy,
            providersStatus,
            settings: curSettings,
          });

          const isNew = !targetSub;
          if (!targetSub) {
            targetSub = createSubThread({
              title: p.title || cleanInput.slice(0, 48),
              goal: p.goal || p.prompt || cleanInput,
              category: p.category,
              category_name: p.category_name,
              category_description: p.category_description,
              category_color: p.category_color,
              category_rules: p.category_rules,
              category_icon: p.category_icon,
              priority: p.priority,
              tags: p.tags,
              provider: routedModel.provider,
              model: routedModel.model,
              parent_thread_id: threadId,
              working_dir: cwd,
              target_host: p.target_host || 'local',
              status: 'queued',
            });
          } else {
            const nextTitle =
              evolvedTitle ||
              (!autoReused && p.title && p.title.trim() && p.title.trim() !== targetSub.title ? p.title.trim() : undefined);
            targetSub =
              updateThread(targetSub.id, {
                status: 'queued',
                ...(nextTitle ? { title: nextTitle } : {}),
                category: p.category || targetSub.category,
                category_name: p.category_name,
                category_description: p.category_description,
                category_rules: p.category_rules,
                priority: p.priority || targetSub.priority,
                provider: routedModel.provider,
                model: routedModel.model,
                touchActivity: true,
              }) || targetSub;

            if (autoReused) {
              recordCollabEvent({
                event_type: 'reuse_subthread',
                source_thread_id: threadId,
                target_thread_id: targetSub.id,
                summary: `命中高契合已有子对话，已自动复用「${targetSub.title}」(${targetSub.id}) 继续执行（${routedModel.routing_reason}）`,
                payload: {
                  proposed_title: p.title,
                  reused_thread_id: targetSub.id,
                  evolved_title: nextTitle || targetSub.title,
                  difficulty: routedModel.difficulty,
                  routing_mode: routedModel.routing_mode,
                  provider: routedModel.provider,
                  model: routedModel.model,
                },
              });
            }
          }

          recordCollabEvent({
            event_type: 'model_routed',
            source_thread_id: threadId,
            target_thread_id: targetSub.id,
            entity_id: targetSub.id,
            summary: `子代理选型「${targetSub.title}」：${routedModel.routing_reason}`,
            payload: {
              difficulty: routedModel.difficulty,
              difficulty_label: routedModel.difficulty_label,
              routing_mode: routedModel.routing_mode,
              routing_source: routedModel.routing_source,
              provider: routedModel.provider,
              model: routedModel.model,
              recommended_provider: routedModel.recommended_provider,
              recommended_model: routedModel.recommended_model,
            },
          });

          if (p.task_key) {
            dispatchedKeyMap.set(String(p.task_key).trim(), targetSub.id);
          }

          // Resolve Task Dependency DAG (`depends_on`: accepts same-turn `task_key` or existing `sub_*` IDs)
          const rawDeps = Array.isArray(p.depends_on) ? p.depends_on : [];
          const resolvedDepIds = [
            ...new Set(
              rawDeps
                .map((d) => {
                  const key = String(d || '').trim();
                  if (!key) return '';
                  return dispatchedKeyMap.get(key) || (getThread(key) ? key : '');
                })
                .filter((id) => id && id !== targetSub.id)
            ),
          ];
          const dependencies = Object.fromEntries(resolvedDepIds.map(id => [
            id, plannedTasks.get(id)?.id || lastTask(id)?.id || null,
          ]));
          const unmetDepIds = resolvedDepIds.filter(id => dependencies[id]
            ? !completedSource(dependencies[id], id) : getThread(id)?.status !== 'done');

          if (isolate && (!repoRoot || !baseCommits.get(repoRoot) || targetSub.target_host !== 'local')) {
            updateThread(targetSub.id, { status: 'review' });
            throw new Error('无法确认本地 Git 隔离起点或执行主机，已暂停派发');
          }
          if (targetSub.worktree_path) {
            try {
              verifyWorktree(targetSub.worktree_path, targetSub.base_repo_dir, targetSub.worktree_branch);
            } catch (error) {
              updateThread(targetSub.id, { status: 'review' });
              throw error;
            }
          } else if (isolate) {
            const wt = ensureWorktreeForThread(targetSub.id, repoRoot, { baseCommit: baseCommits.get(repoRoot) });
            if (!wt.ok) {
              updateThread(targetSub.id, { status: 'review' });
              throw new Error(wt.error || '无法创建独立工作树，已暂停派发');
            }
            if (wt.ok) {
              targetSub =
                updateThread(targetSub.id, {
                  working_dir: wt.worktree_path,
                  worktree_path: wt.worktree_path,
                  worktree_branch: wt.worktree_branch,
                  base_repo_dir: wt.base_repo_dir,
                }) || targetSub;
              recordCollabEvent({
                event_type: 'worktree_created',
                source_thread_id: threadId,
                target_thread_id: targetSub.id,
                entity_id: targetSub.id,
                summary: `已为并行工程子对话「${targetSub.title}」创建独立 Git Worktree 分支 ${wt.worktree_branch}`,
                payload: { worktree_path: wt.worktree_path, branch: wt.worktree_branch, base_repo_dir: wt.base_repo_dir },
              });
            }
          }

          const isInFlightTarget =
            !isNew &&
            (hasActiveRunsForThread(targetSub.id) || (pendingQueues.get(targetSub.id)?.length || 0) > 0);
          const isAddendum = !isNew && (isInFlightTarget || isRequirementRefinement(cleanInput, targetSub, p));
          const baseSubPrompt = p.prompt || p.goal || cleanInput;
          const subPrompt = isInFlightTarget
            ? `【同任务追加要求 · 融合为唯一最终结果】用户在上一阶段尚未交付前追加了以下补充要求。请直接承接本子对话刚刚完成的检索/草稿成果，补充核验新增维度，并将前后全部内容深度融合为一份完整、统一、可直接验收的唯一最终报告（切勿只输出零散补充片段或让用户自己拼两份报告！）。\n\n${baseSubPrompt}`
            : isAddendum
              ? `【原报告追加要求 · 融合更新唯一最终版】用户对本子对话此前产出的报告追加了新的要求。请将原有完整结论与本次新增要求深度整合，直接输出一份独立、完整、可直接替代旧版的最新最终报告（包含原有核心信息与本次追加维度）。\n\n${baseSubPrompt}`
              : !isNew
                ? `【复用同源工作流子对话·新一轮独立任务】请直接复用本子对话已验证的工具链与经验；若生成新文件，请存放在全新独立输出目录中，勿覆盖或混入此前轮次的旧成品。\n\n${baseSubPrompt}`
                : baseSubPrompt;

          const task = planTask(targetSub, {
            parent: runMeta.execution, dependencies,
            status: unmetDepIds.length ? 'waiting' : 'queued',
          });
          plannedTasks.set(targetSub.id, task);
          if (unmetDepIds.length > 0) {
            // Stage in Task Dependency DAG until all upstream sub-threads finish & hand off!
            targetSub =
              updateThread(targetSub.id, {
                status: 'queued',
                depends_on: resolvedDepIds,
                handoff_payload: {
                  task_id: task.id,
                  dependencies,
                  pending_prompt: subPrompt,
                  pass_deliverable: p.pass_deliverable !== false,
                  dispatched_from_main: true,
                  created_at: new Date().toISOString(),
                },
              }) || targetSub;
            const depTitles = unmetDepIds.map((id) => `「${getThread(id)?.title || id}」`).join('、');
            recordCollabEvent({
              event_type: 'dag_wait',
              source_thread_id: threadId,
              target_thread_id: targetSub.id,
              entity_id: targetSub.id,
              summary: `阶段依赖入队：「${targetSub.title}」等待上游 ${depTitles} 完成后自动接力启动`,
              payload: { depends_on: resolvedDepIds, unmet: unmetDepIds },
            });
          } else {
            if (resolvedDepIds.length || targetSub.depends_on?.length) {
              targetSub = updateThread(targetSub.id, { depends_on: resolvedDepIds,
                handoff_payload: { task_id: task.id, dependencies, handed_off_at: new Date().toISOString() } }) || targetSub;
            }
            if (isInFlightTarget) {
              recordCollabEvent({
                event_type: 'append_requirement',
                source_thread_id: threadId,
                target_thread_id: targetSub.id,
                summary: `已将追加要求并入正在执行的「${targetSub.title}」，完成后将自动融合交付唯一最终结果`,
                payload: { subthread_id: targetSub.id, prompt_preview: makePromptPreview(cleanInput, 80) },
              });
            }
            subTasksToLaunch.push({
              taskId: task.id, subThread: targetSub,
              prompt: p.pass_deliverable === false ? subPrompt : withUpstreamResults(subPrompt, resolvedDepIds, dependencies),
              isAppendedRequirement: isInFlightTarget,
              supersedesPriorDeliverable: isAddendum,
            });
          }

          executedActions.push({
            type: 'dispatch_subtask',
            task_id: task.id, workflow_id: task.workflow_id,
            is_new: isNew,
            reused: !isNew,
            auto_reused: autoReused,
            is_addendum: isAddendum,
            waiting_deps: unmetDepIds.length > 0 ? unmetDepIds : undefined,
            worktree_branch: targetSub.worktree_branch || undefined,
            subthread_id: targetSub.id,
            title: targetSub.title,
            category: targetSub.category,
            priority: targetSub.priority,
            provider: targetSub.provider,
            model: targetSub.model,
            difficulty: routedModel.difficulty,
            difficulty_label: routedModel.difficulty_label,
            routing_mode: routedModel.routing_mode,
            routing_source: routedModel.routing_source,
            routing_reason: routedModel.routing_reason,
            recommended_provider: routedModel.recommended_provider,
            recommended_model: routedModel.recommended_model,
            prompt: subPrompt,
          });
        } else if (act.type === 'organize_subthread' && act.payload?.thread_id) {
          const p = act.payload;
          const updated = updateThread(p.thread_id, {
            category: p.category,
            category_name: p.category_name,
            category_description: p.category_description,
            category_rules: p.category_rules,
            title: p.title,
            priority: p.priority,
            status: p.status,
            tags: p.tags,
          });
          if (updated) {
            executedActions.push({
              type: 'organize_subthread',
              thread_id: updated.id,
              title: updated.title,
              category: updated.category,
              status: updated.status,
            });
          }
        } else if (act.type === 'memory_upsert' && act.payload?.title) {
          const p = act.payload;
          const mem = upsertMemory({
            category: p.category || 'fact',
            domain: p.domain || thread.category || 'general',
            title: p.title,
            content: p.content || p.title,
            tags: p.tags || [],
            supersedes_id: p.supersedes_id || null,
            pinned: Boolean(p.pinned),
            source_thread_id: threadId,
            source_message_ids: userMsg ? [userMsg.id] : [],
            created_by: threadId,
          });
          executedActions.push({
            type: 'memory_upsert',
            memory_id: mem.id,
            category: mem.category,
            title: mem.title,
            supersedes_id: mem.supersedes_id,
          });
        } else if (act.type === 'core_memory_update' && act.payload?.block_key && act.payload?.content) {
          const block = updateCoreBlock(act.payload.block_key, act.payload.content, {
            updatedBy: threadId,
            mode: act.payload.mode || 'replace',
          });
          executedActions.push({
            type: 'core_memory_update',
            block_key: block.block_key,
            label: block.label,
          });
        } else if (act.type === 'fold_to_main' && act.payload?.summary) {
          explicitFoldSummary = String(act.payload.summary).trim();
          executedActions.push({
            type: 'fold_to_main',
            summary: explicitFoldSummary,
          });
        }
      } catch (err) {
        if (act.type === 'dispatch_subtask') {
          for (const key of [act.payload.task_key, act.payload.subthread_id]) {
            if (key) failedTaskKeys.add(String(key).trim());
          }
        }
        executedActions.push({ type: act.type, error: err.message });
      }
    }

    const dispatchFailure = executedActions.find(a => a.type === 'dispatch_subtask' && a.error);
    const rawFinalText = dispatchFailure ? `部分任务未派发：${dispatchFailure.error}` :
      clarificationObj && clarificationObj.source === 'guardrail' && actions.some((a) => a.type === 'dispatch_subtask')
        ? `检测到多个与当前描述相近的历史任务，为避免误判已暂缓自动派发，请先在下方确认具体目标：`
        : cleanText ||
          (clarificationObj
            ? clarificationObj.question
            : executedActions.length > 0
              ? '已完成任务编排与记忆同步。'
              : '模型完成了本次推理但未返回正文（可在上方展开思考过程，或在设置中检查模型通道与权限模式）。');
    const yoloExtracted = extractYoloOutputs(rawFinalText, {
      briefMaxChars: Number(curSettings.yolo?.briefMaxChars || 110),
      userQuery: cleanInput,
    });
    if (clarificationObj) {
      yoloExtracted.brief = clarificationObj.question || '检测到多个相似任务，请先点选确认本次要推进的目标。';
    }
    let finalText = yoloMode
      ? `${yoloExtracted.brief}${yoloExtracted.fullBody && yoloExtracted.fullBody !== yoloExtracted.brief ? `\n\n${yoloExtracted.fullBody}` : ''}`
      : rawFinalText
          .replace(/<\/?prism_brief>/gi, '')
          .replace(/<prism_artifact[^>]*>/gi, '\n')
          .replace(/<\/prism_artifact>/gi, '')
          .trim();

    let discoveredMedia = discoverDeliverableMedia({
      finalTexts: [finalText],
      fallbackTexts: [cleanInput],
      toolSteps: result.toolSteps || [],
      turnStartedAt: runMeta.startedAt,
      turnEndedAt: Date.now(),
      cwd: thread.working_dir || process.cwd(),
    });

    // Built-in Lifecycle Hook: PreDeliver Quality Gate (+ optional 1-pass self-heal for broken CLI outputs)
    let qualityGate = null;
    if (thread.kind === 'sub') {
      qualityGate = await runPreDeliverGate({
        thread,
        userPrompt: cleanInput,
        content: finalText,
        media: discoveredMedia,
        toolSteps: result.toolSteps || [],
        provider: activeProvider,
        enableGate: curSettings.orchestration?.enablePreDeliverGate !== false,
      });
      finalText = qualityGate.repairedContent || finalText;

      if (
        qualityGate.needsSelfHeal &&
        curSettings.orchestration?.preDeliverSelfHeal !== false &&
        result.externalSessionId &&
        activeProvider !== 'simulator' &&
        recallDepth === 0 &&
        !runMeta.controller.signal.aborted
      ) {
        broadcastEvent('stream_status', {
          run_id: runId,
          thread_id: threadId,
          status: { stage: 'PreDeliver 质检未通过，正在自动补齐最终产出…', self_heal: true },
        });
        try {
          const healRes = await invokeProvider({
            provider: activeProvider,
            model: activeModel,
            effort: activeEffort,
            prompt: `【PreDeliver 交付质检自动自愈】${qualityGate.repairReason}\n请严禁调用外部 MCP 工具，直接输出完整、结构化、可直接验收的最终报告正文与全部有效成品路径。`,
            cwd: thread.working_dir || process.cwd(),
            externalSessionId: result.externalSessionId,
            signal: runMeta.controller.signal,
          });
          const healParsed = parsePrismActions(healRes.text || '');
          if (healParsed.cleanText && healParsed.cleanText.length > finalText.length) {
            finalText = healParsed.cleanText;
            discoveredMedia = discoverDeliverableMedia({
              finalTexts: [finalText],
              fallbackTexts: [cleanInput],
              toolSteps: [...(result.toolSteps || []), ...(healRes.toolSteps || [])],
              turnStartedAt: runMeta.startedAt,
              turnEndedAt: Date.now(),
              cwd: thread.working_dir || process.cwd(),
            });
            qualityGate = await runPreDeliverGate({
              thread,
              userPrompt: cleanInput,
              content: finalText,
              media: discoveredMedia,
              toolSteps: result.toolSteps || [],
              provider: activeProvider,
              enableGate: true,
            });
            finalText = qualityGate.repairedContent || finalText;
          }
        } catch {
          // keep original validated output if self-heal fails
        }
      }
    }

    // Report formatting is advisory. Missing mandatory assets or invalid output
    // must not activate dependent work, success memories or final deliverables.
    if (controller.signal.aborted || activeRuns.get(runId) !== runMeta) throw new Error('生成已被用户中止');
    const blockingChecks = qualityGate?.checks.filter(c => !c.ok && c.id !== 'report_structure') || [];
    if (dispatchFailure) blockingChecks.push({ id: 'dispatch', detail: dispatchFailure.error });
    let needsReview = blockingChecks.length > 0;
    const mainIsDispatchOnly = isMain && subTasksToLaunch.length > 0;
    const tieredYoloArtifacts = clarificationObj
      ? []
      : yoloExtracted.artifacts.map((a, idx) => ({
          ...a,
          tier: mainIsDispatchOnly
            ? 'process'
            : a.kind === 'code'
              ? 'process'
              : idx === 0 || a.kind === 'report' || a.kind === 'plan' || a.kind === 'deliverable'
                ? 'final'
                : 'process',
          ...(idx === 0 && !mainIsDispatchOnly && discoveredMedia.length > 0 ? { media: discoveredMedia } : {}),
        }));

    // Optional Git Worktree checkpoint snapshot & live diff summary for isolated coding sub-threads
    let turnGitCommit = '';
    let turnGitDiff = null;
    if (thread.kind === 'sub' && thread.worktree_path) {
      const cpRes = createWorktreeCheckpointCommit(thread.worktree_path, promptPreview || thread.title);
      if (cpRes.ok && cpRes.commit) turnGitCommit = cpRes.commit;
      else {
        needsReview = true;
        blockingChecks.push({ id: 'checkpoint', detail: '工作树检查点未能提交，请核对未保存变更' });
      }
      const diffRes = getWorktreeDiff(thread.worktree_path, thread.base_repo_dir, thread.worktree_branch);
      if (diffRes.is_git && (!diffRes.clean || diffRes.commits_ahead > 0)) {
        turnGitDiff = diffRes;
      }
    }

    // Record Task Execution Trace (Corda 2.0 Observability)
    const runDurationMs = Math.max(1, Date.now() - runMeta.startedAt);
    const actualProvider = result.provider || activeProvider;
    const actualModel = result.model || activeModel;
    const traceRecord = (() => {
      try {
        return recordTaskTrace({
          run_id: runId,
          thread_id: threadId,
          provider: actualProvider,
          model: actualModel,
          target_host: thread.target_host || 'local',
          failover_from: result.failover_from || '',
          duration_ms: runDurationMs,
          tool_count: Array.isArray(result.toolSteps) ? result.toolSteps.length : runMeta.toolSteps.length,
          token_in: Number(result.usage?.input_tokens || 0),
          token_out: Number(result.usage?.output_tokens || 0),
          memory_hits: memoryIds.length,
          status: needsReview ? 'review' : 'done',
        });
      } catch {
        return null;
      }
    })();

    if (result.failover_from) {
      recordCollabEvent({
        event_type: 'provider_failover',
        source_thread_id: threadId,
        entity_id: runId,
        summary: `通道容灾自动切换：${result.failover_from} → ${actualProvider} (${actualModel})`,
        payload: { from: result.failover_from, to: actualProvider, model: actualModel },
      });
    }

    const remainingRuns = getActiveRunsForThread(threadId).length - 1;
    const queuedBehind = thread.kind === 'sub' ? pendingQueues.get(threadId) || [] : [];
    const deferFoldForAppended =
      thread.kind === 'sub' &&
      (autoFoldToMain || explicitFoldSummary) &&
      queuedBehind.some((q) => q.options?.isAppendedRequirement);

    // Update status: Main stays 'running' if sibling concurrent runs are active;
    // Sub stays 'running' when appended requirements are waiting to merge into ONE final deliverable!
    const nextStatus =
      remainingRuns > 0 || deferFoldForAppended
        ? 'running'
        : thread.kind === 'main'
          ? 'idle'
          : needsReview ? 'review' : autoFoldToMain
            ? 'done'
            : 'idle';
    // The result and the attempt that owns it must survive a restart together.
    const assistantMsg = atomicWrite(() => {
      const message = appendMessage(threadId, {
        role: 'assistant',
        content: finalText,
        thinking: result.thinking || stream.reasoning,
        meta: {
          run_id: runId,
          task_id: runMeta.execution.id, workflow_id: runMeta.execution.workflow_id,
          reply_to_message_id: userMsg?.id || undefined,
          prompt_preview: promptPreview || undefined,
          provider: actualProvider,
          model: actualModel,
          failover_from: result.failover_from || undefined,
          target_host: thread.target_host || 'local',
          trace: traceRecord || undefined,
          usage: result.usage || {},
          actions: executedActions,
          tool_steps: result.toolSteps || [],
          media: discoveredMedia.length > 0 ? discoveredMedia : undefined,
          needs_review: needsReview,
          quality_gate: qualityGate
            ? {
                passed: qualityGate.passed,
                score: qualityGate.score,
                checks: qualityGate.checks,
                verified_at: qualityGate.verified_at,
              }
            : undefined,
          git_diff: turnGitDiff || undefined,
          yolo_brief: yoloExtracted.brief,
          yolo_artifacts: tieredYoloArtifacts,
          clarification: clarificationObj || undefined,
          clarification_confirmed: clarificationConfirmed || undefined,
          loaded_skills: skillPack.activeSkills.map((s) => ({
            id: s.id,
            name: s.name,
            reason: s.reason,
            sources: s.sources,
          })),
          recalled_evidence: Boolean(extraRecallContext),
        },
      });

      updateThread(threadId, {
        status: nextStatus,
        ...(explicitFoldSummary && !needsReview && !deferFoldForAppended ? { fold_summary: explicitFoldSummary } : {}),
        touchActivity: true,
      });

      const mergedInto = deferFoldForAppended ? queuedBehind.find(q => q.options?.isAppendedRequirement)?.options.taskId : null;
      if (!finishAttempt(runId, mergedInto ? 'merged' : needsReview ? 'review' : 'done', {
        mergedInto,
        messageId: message.id, provider: actualProvider, model: actualModel,
        detail: blockingChecks.map(c => c.detail || c.label).join('、'),
      })) throw new Error('该执行已结束，忽略迟到的结果');
      return message;
    });
    activeRuns.delete(runId);

    // Record turn-level checkpoint anchor for Fork / Rewind
    try {
      createThreadCheckpoint(threadId, {
        messageId: assistantMsg.id,
        messageSeq: assistantMsg.seq,
        label: promptPreview || `${thread.title} #${assistantMsg.seq}`,
        gitCommit: turnGitCommit,
        meta: { kind: 'turn', run_id: runId },
      });
    } catch {
      // non-fatal
    }

    if (clarificationObj) {
      recordCollabEvent({
        event_type: 'clarification',
        source_thread_id: threadId,
        entity_id: assistantMsg.id,
        summary: `主动触发任务消歧确认（${clarificationObj.options.length} 个选项）：${clarificationObj.reason}`,
        payload: {
          message_id: assistantMsg.id,
          option_count: clarificationObj.options.length,
          source: clarificationObj.source,
        },
      });
      broadcastEvent('clarification_requested', {
        run_id: runId,
        thread_id: threadId,
        message_id: assistantMsg.id,
        clarification: clarificationObj,
      });
    } else if (isMain && tieredYoloArtifacts.length > 0) {
      broadcastEvent('yolo_artifact', {
        run_id: runId,
        thread_id: threadId,
        message_id: assistantMsg.id,
        provider: activeProvider,
        model: activeModel,
        brief: yoloExtracted.brief,
        artifacts: tieredYoloArtifacts,
        media: !mainIsDispatchOnly ? discoveredMedia : [],
        created_at: assistantMsg.created_at,
      });
    }

    if (result.externalSessionId) {
      updateThread(threadId, { external_session_id: result.externalSessionId });
    }

    broadcastEvent('stream_end', {
      run_id: runId,
      thread_id: threadId,
      message_id: assistantMsg.id,
      actions: executedActions,
      remaining_runs: remainingRuns,
      deferred_for_appended: deferFoldForAppended,
    });

    // Drain any pending sequential or overflow queue entries for this thread
    setTimeout(() => drainPendingQueue(threadId), 20);

    // If this was a sub-thread turn with fold requested (or explicit fold_to_main):
    // HOLD BACK premature folding while appended requirements are queued behind it so the user gets ONE unified final result!
    if (deferFoldForAppended) {
      recordCollabEvent({
        event_type: 'append_defer',
        source_thread_id: threadId,
        target_thread_id: 'main',
        summary: `「${thread.title}」初稿已完成，检测到 ${queuedBehind.length} 条追加要求待融合，暂缓交付并继续合并生成唯一最终结果`,
        payload: { queued_count: queuedBehind.length },
      });
    } else if (needsReview && (autoFoldToMain || explicitFoldSummary)) {
      appendMessage('main', {
        role: 'system',
        content: `「${thread.title}」需要复核：${blockingChecks.map(c => c.detail || c.label).join('、')}`,
        meta: { needs_review: true, from_thread_id: threadId, run_id: runId },
      });
    } else if (thread.kind === 'sub' && (autoFoldToMain || explicitFoldSummary)) {
      const foldSummary =
        explicitFoldSummary ||
        (!isRawToolEchoText(finalText)
          ? redactSecrets(finalText).replace(/\s+/g, ' ').slice(0, 320)
          : '');
      const hasExplicitMemory = executedActions.some((a) => a.type === 'memory_upsert' && !a.error);
      foldSubThreadToMain(threadId, foldSummary || null, {
        sourceMessageId: assistantMsg.id,
        skipAutoMemory: hasExplicitMemory,
        fullContent: !isRawToolEchoText(finalText) ? finalText : null,
        media: discoveredMedia,
        supersedesPrior: Boolean(supersedesPriorDeliverable || isAppendedRequirement),
        qualityGate: qualityGate
          ? {
              passed: qualityGate.passed,
              score: qualityGate.score,
              checks: qualityGate.checks,
              verified_at: qualityGate.verified_at,
            }
          : null,
        gitDiff: turnGitDiff,
      });
    }

    // Launch all dispatched sub-conversations asynchronously in parallel (OpenClaw sessions_spawn style)!
    // CRITICAL: If the target sub-thread is ALREADY running, enqueue synchronously via submitThreadTurn so there is
    // zero race window where the in-flight turn could finish and fold prematurely before the addendum enters the queue!
    for (const item of subTasksToLaunch) {
      const launchOpts = {
        taskId: item.taskId,
        autoFoldToMain: true,
        dispatchedFromMain: true,
        isAppendedRequirement: Boolean(item.isAppendedRequirement),
        supersedesPriorDeliverable: Boolean(item.supersedesPriorDeliverable),
      };
      // Register the run or persist the queued request before acknowledging dispatch.
      try {
        const submitted = submitThreadTurn(item.subThread.id, item.prompt, launchOpts);
        submitted.promise.catch(() => {}); // Execution errors are recorded by executeTurnRun.
      } catch (error) {
        interruptPending(item.taskId, error.message);
        updateThread(item.subThread.id, { status: 'review' });
      }
    }

    // Lightweight incremental LCM leaf compaction check after every turn (non-blocking)
    const settings = getSettings();
    if (settings.lcm.autoCompactAfterTurns && remainingRuns === 0) {
      setTimeout(() => {
        compactThreadLeaf(threadId)
          .then((created) => (created.length ? condenseThreadDag(threadId) : null))
          .catch(() => {});
      }, 120);
    }

    return {
      run_id: runId,
      task_id: runMeta.execution.id, workflow_id: runMeta.execution.workflow_id,
      user_message: userMsg,
      assistant_message: assistantMsg,
      needs_review: needsReview,
      actions: executedActions,
      dispatched: subTasksToLaunch.map((s) => s.subThread),
    };
  } catch (err) {
    // An aborted or replaced run must not overwrite the successor's thread status.
    if (controller.signal.aborted || (activeRuns.has(runId) && activeRuns.get(runId) !== runMeta)) throw err;
    const timedOut = err.code === 'AGY_IDLE_TIMEOUT' && activeProvider === 'antigravity';
    if (!finishAttempt(runId, 'failed', {
      detail: err.message, agySession: timedOut ? err.externalSessionId : null,
    })) throw err;
    if (timedOut) {
      try {
        recordTaskTrace({ run_id: runId, thread_id: threadId, provider: activeProvider,
          model: activeModel, target_host: thread.target_host || 'local', status: 'failed',
          duration_ms: Date.now() - runMeta.startedAt, tool_count: err.toolCount || 0, error: err.message });
      } catch { /* A trace failure must not prevent releasing the active run. */ }
    }
    activeRuns.delete(runId);
    const remainingRuns = getActiveRunsForThread(threadId).length;
    if (err?.externalSessionId) {
      updateThread(threadId, { external_session_id: err.externalSessionId });
    }
    if (remainingRuns === 0) {
      updateThread(threadId, { status: thread.kind === 'main' ? 'idle' : 'review' });
    }
    // Surface real provider/permission errors directly into the conversation timeline instead of vanishing silently
    if (!/已被用户中止/.test(String(err?.message || ''))) {
      const cleanErrMsg = String(err?.message || '未知错误').replace(/\[object Object\]/g, '结构化步骤异常');
      appendMessage(threadId, {
        role: 'system',
        content: `执行提示（${activeProvider} / ${activeModel}）：${cleanErrMsg}`,
        meta: { error: true, run_id: runId, provider: activeProvider, model: activeModel },
      });
      // If a dispatched sub-thread failed, report ultra-concisely back to perpetual `main` (zero verbose stack/details)
      if (thread.kind === 'sub' && (autoFoldToMain || dispatchedFromMain)) {
        const rawErr = cleanErrMsg;
        const shortCause = /mcp|project_memory/i.test(rawErr)
          ? '外部 MCP 权限受限，已中止'
          : /权限|sandbox|permission|denied/i.test(rawErr)
            ? '权限受限，无法执行工具'
            : /超时|timeout|无任何输出/i.test(rawErr)
              ? '响应超时已自动中止'
              : /网络|network|fetch|connect|ECONN/i.test(rawErr)
                ? '网络连接异常'
                : /未找到|not found|未登录/i.test(rawErr)
                  ? 'CLI 未就绪或未登录'
                  : rawErr.replace(/^Antigravity\s*步骤执行异常[：:]\s*/i, '').replace(/\s+/g, ' ').slice(0, 26) || '执行遇到异常';
        const errBrief = `「${thread.title}」遇到问题：${shortCause}。`;
        appendMessage('main', {
          role: 'fold',
          content: errBrief,
          meta: {
            error: true,
            from_thread_id: thread.id,
            from_thread_title: thread.title,
            from_category: thread.category,
            from_provider: activeProvider,
            from_model: activeModel,
            yolo_brief: errBrief,
            is_completion_report: true,
          },
        });
      }
    }
    broadcastEvent('stream_error', {
      run_id: runId,
      thread_id: threadId,
      error: err.message,
      remaining_runs: remainingRuns,
    });
    setTimeout(() => drainPendingQueue(threadId), 20);
    throw err;
  }
}

/**
 * One-click Task Disambiguation Resolution:
 * Locks the selected option on the clarification message in SQLite, broadcasts real-time sync,
 * and immediately executes the exact confirmed target with zero guesswork.
 */
export async function resolveClarification(
  threadId,
  {
    messageId,
    optionId = '',
    kind = '',
    threadIdTarget = '',
    label = '',
    followupPrompt = '',
    customText = '',
    providerOverride = null,
    modelOverride = null,
    effortOverride = null,
    sync = false,
  } = {}
) {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, thread_id, meta_json FROM messages WHERE id = ? AND thread_id = ?`)
    .get(messageId, threadId);
  if (!row) throw new Error(`Clarification message not found: ${messageId}`);

  let meta = {};
  try {
    meta = JSON.parse(row.meta_json || '{}');
  } catch {
    meta = {};
  }
  const clar = meta.clarification;
  if (!clar) throw new Error('该消息不包含待确认的任务消歧选项');
  if (clar.resolved) {
    return { already_resolved: true, message_id: messageId, clarification: clar };
  }

  const matchedOpt =
    (Array.isArray(clar.options) ? clar.options.find((o) => o.id === optionId) : null) || null;
  const resolvedKind = customText && !matchedOpt ? 'custom' : kind || matchedOpt?.kind || 'direct_main';
  const resolvedTargetId = threadIdTarget || matchedOpt?.thread_id || '';
  const resolvedLabel =
    label ||
    matchedOpt?.label ||
    (customText ? `自定义说明：${customText.slice(0, 48)}` : '已确认执行');
  const trimmedCustom = String(customText || '').trim();
  const originalPrompt = String(clar.original_prompt || '').trim();

  const resolvedRecord = {
    option_id: matchedOpt?.id || optionId || 'custom',
    kind: resolvedKind,
    label: resolvedLabel,
    thread_id: resolvedTargetId || undefined,
    custom_text: trimmedCustom || undefined,
    resolved_at: new Date().toISOString(),
  };

  clar.resolved = resolvedRecord;
  meta.clarification = clar;
  db.prepare(`UPDATE messages SET meta_json = ? WHERE id = ?`).run(JSON.stringify(meta), messageId);

  broadcastEvent('clarification_resolved', {
    thread_id: threadId,
    message_id: messageId,
    clarification: clar,
  });

  recordCollabEvent({
    event_type: 'clarification_resolved',
    source_thread_id: threadId,
    target_thread_id: resolvedTargetId || null,
    entity_id: messageId,
    summary: `已确认任务目标：${resolvedLabel}${trimmedCustom ? `（补充：${trimmedCustom.slice(0, 60)}）` : ''}`,
    payload: resolvedRecord,
  });

  // Case 1: User confirmed continuing an exact existing sub-thread -> dispatch straight into it!
  if (resolvedKind === 'continue_subthread' && resolvedTargetId) {
    const targetSub = getThread(resolvedTargetId);
    if (!targetSub) throw new Error(`目标子对话不存在：${resolvedTargetId}`);

    const isInFlightConfirm =
      hasActiveRunsForThread(targetSub.id) || (pendingQueues.get(targetSub.id)?.length || 0) > 0;
    const isAddendumConfirm =
      isInFlightConfirm || isRequirementRefinement(`${originalPrompt} ${trimmedCustom}`, targetSub, null);
    const rawConfirmPrompt = [
      followupPrompt || matchedOpt?.followup_prompt || originalPrompt,
      trimmedCustom ? `\n\n【用户补充精确要求】：${trimmedCustom}` : '',
    ]
      .filter(Boolean)
      .join('');
    const subPrompt = isInFlightConfirm
      ? `【同任务追加要求 · 融合为唯一最终结果】用户在上一阶段尚未交付前追加了以下补充要求。请直接承接本子对话刚刚完成的检索/草稿成果，补充核验新增维度，并将前后全部内容深度融合为一份完整、统一、可直接验收的唯一最终报告。\n\n${rawConfirmPrompt}`
      : isAddendumConfirm
        ? `【原报告追加要求 · 融合更新唯一最终版】用户对本子对话此前产出的报告追加了新的要求。请将原有完整结论与本次新增要求深度整合，直接输出一份独立、完整、可直接替代旧版的最新最终报告。\n\n${rawConfirmPrompt}`
        : rawConfirmPrompt;

    appendMessage(threadId, {
      role: 'user',
      content: `✓ 确认目标：${resolvedLabel}${trimmedCustom ? `\n补充说明：${trimmedCustom}` : ''}`,
      meta: { clarification_confirmed: true, resolved_option_id: resolvedRecord.option_id },
    });

    const dispatchAct = {
      type: 'dispatch_subtask',
      is_new: false,
      subthread_id: targetSub.id,
      title: targetSub.title,
      category: targetSub.category,
      priority: targetSub.priority,
      provider: providerOverride || targetSub.provider,
      model: modelOverride || targetSub.model,
      prompt: subPrompt,
    };

    const briefLine = `已锁定目标，正在子对话「${targetSub.title}」中继续推进。`;
    appendMessage(threadId, {
      role: 'assistant',
      content: `${briefLine}\n\n本次已直接接续子对话 **「${targetSub.title}」**（分类：\`${targetSub.category}\`）执行，完成后会自动将结论折叠汇报回主对话并更新共享记忆。`,
      thinking: '',
      meta: {
        provider: 'orchestrator',
        model: 'clarify-router',
        actions: [dispatchAct],
        yolo_brief: briefLine,
        yolo_artifacts: [],
        clarification_confirmed: true,
      },
    });

    updateThread(targetSub.id, { status: 'queued', touchActivity: true });

    const confirmRunOpts = {
      providerOverride,
      modelOverride,
      effortOverride,
      autoFoldToMain: true,
      dispatchedFromMain: true,
      isAppendedRequirement: isInFlightConfirm,
      supersedesPriorDeliverable: isAddendumConfirm,
    };

    if (sync) {
      const subResult = await runThreadTurn(targetSub.id, subPrompt, confirmRunOpts);
      return {
        resolved: true,
        mode: 'continue_subthread',
        target_thread_id: targetSub.id,
        clarification: clar,
        sub_result: subResult,
      };
    }

    const submitted = submitThreadTurn(targetSub.id, subPrompt, confirmRunOpts);
    submitted.promise.catch(err => console.error('[Corda] 子任务执行失败', err.message));

    return {
      accepted: true,
      resolved: true,
      mode: 'continue_subthread',
      target_thread_id: targetSub.id,
      clarification: clar,
    };
  }

  // Case 2: Create a brand-new sub-thread, answer directly in main, or custom clarified instruction
  const directive =
    resolvedKind === 'new_subthread'
      ? 'create_new_subthread'
      : resolvedKind === 'direct_main'
        ? 'answer_directly'
        : 'custom_confirmed';

  const confirmedPrompt =
    resolvedKind === 'custom'
      ? `【已澄清具体目标】原诉求：「${originalPrompt}」\n精确目标与要求：${trimmedCustom || resolvedLabel}`
      : [
          `【已确认目标：${resolvedLabel}】`,
          followupPrompt || matchedOpt?.followup_prompt || originalPrompt,
          trimmedCustom ? `补充说明：${trimmedCustom}` : '',
        ]
          .filter(Boolean)
          .join('\n');

  if (sync) {
    const mainResult = await runThreadTurn(threadId, confirmedPrompt, {
      providerOverride,
      modelOverride,
      effortOverride,
      clarificationConfirmed: true,
      confirmedDirective: directive,
    });
    return {
      resolved: true,
      mode: resolvedKind,
      clarification: clar,
      main_result: mainResult,
    };
  }

  runThreadTurn(threadId, confirmedPrompt, {
    providerOverride,
    modelOverride,
    effortOverride,
    clarificationConfirmed: true,
    confirmedDirective: directive,
  }).catch((err) => {
    console.error(`[Corda] Confirmed main turn error:`, err.message);
  });

  return {
    accepted: true,
    resolved: true,
    mode: resolvedKind,
    clarification: clar,
  };
}

function buildCleanFoldBrief(subTitle, rawSummary, media = []) {
  const plain = redactSecrets(String(rawSummary || '')).replace(/\s+/g, ' ').trim();
  const title = String(subTitle || '子任务').trim();

  // If the sub-thread explicitly reported inability / blocker / failure, summarize cleanly without details
  if (/(?:无法实现|无法完成|暂无法|权限受限|执行失败|失败原因|受限无法|blocked|cannot complete)/i.test(plain) && plain.length < 480) {
    const reasonMatch = plain.match(/(?:无法实现|无法完成|暂无法|权限受限|执行失败|受限)[^。！？.\n]{0,24}/);
    const shortReason = reasonMatch ? reasonMatch[0].trim() : '遇到阻碍暂时无法完成';
    return `「${title}」遇到问题：${shortReason}。`;
  }

  const gifCount = (media || []).filter((m) => m.kind === 'gif').length;
  const visualCount = (media || []).filter((m) => ['gif', 'image', 'svg', 'video'].includes(m.kind)).length;

  if (gifCount > 0) {
    return `「${title}」已完成，${gifCount} 款动图与预览已送达右侧「最终产出」。`;
  }
  if (visualCount > 0) {
    return `「${title}」已完成，${visualCount} 项可视化结果已送达右侧「最终产出」。`;
  }
  return `「${title}」已完成，完整报告已送达右侧「最终产出」。`;
}

function pickBestSubThreadDeliverable(subThreadId, sub, { explicitContent = '', sourceMessageId = null } = {}) {
  const db = getDb();
  // A short correction supersedes a long draft. Never select by message length.
  const bestAssist = sourceMessageId
    ? db.prepare("SELECT * FROM messages WHERE thread_id=? AND id=? AND role='assistant'").get(subThreadId, sourceMessageId)
    : db.prepare("SELECT * FROM messages WHERE thread_id=? AND role='assistant' ORDER BY seq DESC LIMIT 1").get(subThreadId);
  if (sourceMessageId && !bestAssist) throw new Error('指定的交付消息已撤回或不属于当前子对话');
  const meta = safeJson(bestAssist?.meta_json, {});
  if (meta.needs_review || isRawToolEchoText(bestAssist?.content || '')) {
    if (sourceMessageId) throw new Error('所选消息尚未通过交付检查');
    if (bestAssist) return { messageId: null, fullContent: '', media: [] };
  }
  const fold = db.prepare(`SELECT m.meta_json FROM thread_deliveries d JOIN messages m ON m.id=d.fold_id
      WHERE d.thread_id=? AND d.source_id IS ? ORDER BY m.seq DESC LIMIT 1`).get(subThreadId, bestAssist?.id ?? null);
  const snapshot = fold && safeJson(fold.meta_json, {}).deliverable;
  if (!explicitContent && snapshot) {
    return { messageId: bestAssist?.id ?? null, fullContent: snapshot.content, media: snapshot.media || [],
      createdAt: snapshot.created_at, snapshot };
  }
  const pairedUser = bestAssist && db.prepare(
    "SELECT * FROM messages WHERE thread_id=? AND role='user' AND seq<? ORDER BY seq DESC LIMIT 1"
  ).get(subThreadId, bestAssist.seq);

  const bestToolSteps = Array.isArray(meta.tool_steps) ? meta.tool_steps : [];

  const primaryTexts = [];
  if (explicitContent && !isRawToolEchoText(explicitContent)) primaryTexts.push(explicitContent);
  else if (bestAssist?.content) primaryTexts.push(bestAssist.content);

  const fallbackTexts = [
    sub?.fold_summary || '',
    pairedUser?.content || '',
    !bestAssist ? sub?.goal || '' : '',
  ].filter(Boolean);

  const media = discoverDeliverableMedia({
    finalTexts: primaryTexts,
    fallbackTexts,
    toolSteps: bestToolSteps,
    turnStartedAt: pairedUser?.created_at || null,
    turnEndedAt: bestAssist?.created_at || null,
    cwd: sub?.working_dir || process.cwd(),
  });

  return {
    messageId: bestAssist?.id || null,
    fullContent: bestAssist?.content || sub?.fold_summary || '',
    createdAt: bestAssist?.created_at || sub?.updated_at || new Date().toISOString(),
    media,
  };
}

/**
 * Context-Folding: Fold a sub-conversation's crisp brief + FULL final deliverable (report + visual media)
 * back into the Perpetual Main Thread and right-side Final Deliverables deck.
 */
export function foldSubThreadToMain(
  subThreadId,
  customSummary = null,
  {
    sourceMessageId = null,
    skipAutoMemory = false,
    fullContent = null,
    media = null,
    supersedesPrior = false,
    qualityGate = null,
    gitDiff = null,
  } = {}
) {
  const sub = getThread(subThreadId);
  if (!sub || sub.kind !== 'sub') throw new Error('Sub-thread not found');
  if (sub.status === 'review' && !sourceMessageId) throw new Error('请先核对该任务的交付结果');
  const catObj = findCategory(sub.category);
  const catName = catObj?.name || sub.category;

  const picked = pickBestSubThreadDeliverable(subThreadId, sub, {
    sourceMessageId,
    explicitContent: fullContent && !isRawToolEchoText(fullContent) ? fullContent : '',
  });
  if (!picked.messageId && !fullContent && !customSummary && sub.message_count) {
    throw new Error('当前没有可交付的有效消息');
  }
  const authoritativeContent =
    (fullContent && !isRawToolEchoText(fullContent) ? fullContent : '') ||
    picked.fullContent ||
    sub.fold_summary ||
    `子对话「${sub.title}」已完成阶段推进。`;

  const resolvedMedia = Array.isArray(media) && media.length > 0 ? media : picked.media;

  let summary = customSummary && !isRawToolEchoText(customSummary) ? customSummary : '';
  if (!summary) {
    summary = redactSecrets(authoritativeContent).replace(/\s+/g, ' ').slice(0, 320);
  }
  if (!summary) {
    summary = `子对话「${sub.title}」已完成阶段推进。`;
  }

  const mediaTag =
    resolvedMedia.length > 0
      ? `（附 ${resolvedMedia.filter((m) => m.kind === 'gif').length || resolvedMedia.length} 项可视化产物）`
      : '';
  const yoloBrief = buildCleanFoldBrief(sub.title, authoritativeContent || summary, resolvedMedia);

  const resolvedGitDiff =
    gitDiff ||
    (sub.worktree_path
      ? (() => {
          const d = getWorktreeDiff(sub.worktree_path, sub.base_repo_dir, sub.worktree_branch);
          return d.is_git && (!d.clean || d.commits_ahead > 0) ? d : null;
        })()
      : null);

  const deliverable = {
    id: `deliv:${sub.id}:${sourceMessageId || picked.messageId || Date.now()}`,
    tier: 'final',
    kind: 'deliverable',
    title: sub.title,
    summary: yoloBrief,
    content: authoritativeContent,
    media: resolvedMedia,
    quality_gate: qualityGate || undefined,
    git_diff: resolvedGitDiff || undefined,
    supersedes_thread_deliverable: Boolean(supersedesPrior),
    thread_id: sub.id,
    thread_title: sub.title,
    category: sub.category,
    category_name: catName,
    provider: sub.provider,
    model: sub.model,
    created_at: new Date().toISOString(),
  };

  updateThread(subThreadId, {
    fold_summary: summary,
    status: sub.status === 'running' || sub.status === 'queued' ? 'done' : sub.status,
    touchActivity: true,
  });

  const foldMsg = atomicWrite(db => {
    const msg = appendMessage('main', {
      role: 'fold',
      content: summary,
      meta: {
        from_thread_id: sub.id,
        from_thread_title: sub.title,
        from_category: sub.category,
        from_category_name: catName,
        from_provider: sub.provider,
        from_model: sub.model,
        source_message_id: sourceMessageId || picked.messageId,
        yolo_brief: yoloBrief,
        is_completion_report: true,
        deliverable,
      },
    });
    db.prepare('INSERT INTO thread_deliveries (fold_id,thread_id,source_id) VALUES (?,?,?)')
      .run(msg.id, sub.id, picked.messageId);
    return msg;
  });

  broadcastEvent('deliverable_ready', {
    thread_id: 'main',
    message_id: foldMsg.id,
    deliverable,
  });

  // Auto-index folded deliverable into Shared Memory Vault so OTHER categories can discover & inspect this thread!
  if (!skipAutoMemory && summary.trim().length > 10) {
    upsertMemory({
      category: 'handoff',
      domain: sub.category || 'general',
      title: `${sub.title} · 成果摘要`,
      content: `所属分类：${catName} (${sub.category})\n来源子对话：${sub.id}\n目标：${sub.goal || sub.title}\n阶段成果：${summary}`,
      tags: [...new Set([catName, sub.category, ...(sub.tags || [])].filter(Boolean))].slice(0, 8),
      source_thread_id: sub.id,
      source_message_ids: sourceMessageId ? [sourceMessageId] : [],
      created_by: sub.id,
    });
  }

  recordCollabEvent({
    event_type: 'fold',
    source_thread_id: sub.id,
    target_thread_id: 'main',
    entity_id: foldMsg.id,
    summary: `最终产出交付：[${catName}]「${sub.title}」→ 永续主控${mediaTag}`,
    payload: {
      subthread_id: sub.id,
      category: sub.category,
      category_name: catName,
      summary: summary.slice(0, 140),
      media_count: resolvedMedia.length,
    },
  });

  syncMarkdownMirror();

  // Task Dependency DAG Handoff: wake up any queued downstream sub-threads whose upstream deps are now ALL done!
  const awakened = triggerDependentSubThreads(subThreadId);

  return { fold_message: foldMsg, summary, deliverable, awakened_dependents: awakened };
}

function withUpstreamResults(prompt, deps, dependencies) {
  if (!deps.length) return prompt;
  const blocks = deps.map(id => {
    const thread = getThread(id);
    const sourceMessageId = dependencies[id] ? completedSource(dependencies[id], id) : null;
    if (!thread || (dependencies[id] && !sourceMessageId)) throw new Error('上游交付版本不可用，已停止交接');
    const picked = pickBestSubThreadDeliverable(id, thread, { sourceMessageId });
    const media = (picked.media || []).slice(0, 8).map(m => '  - [' + m.kind + '] ' + m.path);
    return [
      `### 上游已完成任务：「${thread.title}」(${id})`,
      String(picked.fullContent || '(无正文摘要)').slice(0, 2600),
      ...(media.length ? ['产出文件：\n' + media.join('\n')] : []),
    ].join('\n');
  });
  return `=== 上游阶段自动交接成果 (Task DAG Handoff) ===\n${blocks.join('\n\n')}\n\n=== 本阶段执行指令 ===\n${prompt}`;
}

/**
 * Automatic Task Dependency DAG Handoff (LangGraph / CrewAI Flow style):
 * Checks all queued downstream sub-threads waiting on `completedThreadId`.
 * Once every upstream ID in `depends_on` is `'done'`, injects all upstream deliverables
 * into the downstream prompt and launches it automatically!
 */
export function triggerDependentSubThreads(completedThreadId) {
  const allSubs = listThreads({ includeArchived: false }).filter((t) => t.kind === 'sub');
  const byId = new Map(allSubs.map((t) => [t.id, t]));
  const awakened = [];

  for (const cand of allSubs) {
    const deps = Array.isArray(cand.depends_on) ? cand.depends_on : [];
    if (cand.status !== 'queued' || !deps.length) continue;
    if (completedThreadId ? !deps.includes(completedThreadId) : !cand.handoff_payload?.pending_prompt) continue;
    if (cand.handoff_payload?.handed_off_at) continue;
    if (hasActiveRunsForThread(cand.id)) continue;

    let pendingPrompt = String(cand.handoff_payload?.pending_prompt || '').trim();
    if (!pendingPrompt && cand.status === 'queued') {
      const existingMsgs = listMessages(cand.id, { limit: 8 });
      const lastUser = [...existingMsgs].reverse().find((m) => m.role === 'user');
      pendingPrompt = String(lastUser?.content || cand.goal || cand.title || '').trim();
    }
    if (!pendingPrompt) continue;

    const dependencies = cand.handoff_payload?.dependencies || {};
    // Verify EVERY upstream dependency is now completed
    const allDepsDone = deps.every((depId) => {
      if (dependencies[depId]) return Boolean(completedSource(dependencies[depId], depId));
      const up = byId.get(depId) || getThread(depId);
      return up && up.status === 'done';
    });
    if (!allDepsDone) continue;

    const finalPrompt = cand.handoff_payload?.pass_deliverable === false
      ? pendingPrompt : withUpstreamResults(pendingPrompt, deps, dependencies);
    try {
      const submitted = submitThreadTurn(cand.id, finalPrompt, {
        autoFoldToMain: true,
        dispatchedFromMain: true,
        handoffFrom: deps,
        taskId: cand.handoff_payload?.task_id || null,
      });
      submitted.promise.catch(() => {}); // Execution errors are recorded by executeTurnRun.
    } catch (error) {
      interruptPending(cand.handoff_payload?.task_id, error.message);
      updateThread(cand.id, { status: 'review' });
      continue;
    }

    const upNames = deps.map((id) => `「${byId.get(id)?.title || id}」`).join('、');
    recordCollabEvent({
      event_type: 'dag_handoff',
      source_thread_id: completedThreadId ?? deps[0],
      target_thread_id: cand.id,
      entity_id: cand.id,
      summary: `阶段接力唤醒：上游 ${upNames} 已完成 → 自动注入成果并启动下游「${cand.title}」`,
      payload: { upstream_ids: deps, downstream_id: cand.id },
    });

    awakened.push(cand.id);
  }

  return awakened;
}

/**
 * List structured Final Deliverables (full reports + visual media galleries) from recent
 * Corda-native completed sub-threads so even previously completed runs hydrate cleanly.
 */
export function listRecentDeliverables({ limit = 16 } = {}) {
  const categories = listCategories();
  const catMap = new Map(categories.map((c) => [c.slug, c]));
  const threads = listThreads({ includeArchived: false });
  const out = [];

  // 1. Deterministic CLI / MCP / API registered deliverables take top priority!
  try {
    const registered = listRegisteredDeliverables({ limit });
    for (const item of registered) {
      if (item.tier === 'final') {
        out.push(item);
      }
    }
  } catch {
    // non-fatal
  }

  // 2. Native Corda sub-threads (sub_*) that have completed, folded, or produced substantive outputs/media
  const nativeSubs = threads
    .filter(
      (t) =>
        t.kind === 'sub' &&
        t.id.startsWith('sub_') && t.status !== 'review' &&
        (t.status === 'done' || Boolean(t.fold_summary) || t.message_count >= 2)
    )
    .slice(0, limit);

  for (const sub of nativeSubs) {
    const picked = pickBestSubThreadDeliverable(sub.id, sub);
    if (!picked.fullContent && picked.media.length === 0) continue;
    const catName = catMap.get(sub.category)?.name || sub.category;
    const brief = buildCleanFoldBrief(sub.title, picked.fullContent || sub.fold_summary || '', picked.media);
    let storedGate = undefined;
    let storedTrace = undefined;
    if (picked.messageId) {
      try {
        const row = getDb().prepare(`SELECT meta_json FROM messages WHERE id = ?`).get(picked.messageId);
        const m = JSON.parse(row?.meta_json || '{}');
        if (m.needs_review) continue;
        if (m.quality_gate) storedGate = m.quality_gate;
        if (m.trace) storedTrace = m.trace;
      } catch {
        // ignore
      }
    }
    if (!storedTrace) {
      try {
        storedTrace = getLatestTraceForThread(sub.id) || undefined;
      } catch {
        // ignore
      }
    }
    let liveGitDiff = undefined;
    if (sub.worktree_path) {
      const d = getWorktreeDiff(sub.worktree_path, sub.base_repo_dir, sub.worktree_branch);
      if (d.is_git && (!d.clean || d.commits_ahead > 0)) liveGitDiff = d;
    }
    out.push({
      id: picked.snapshot?.id || `deliv:${sub.id}:${picked.messageId || 'legacy'}`,
      tier: 'final',
      kind: 'deliverable',
      title: sub.title,
      summary: brief,
      content: picked.fullContent,
      media: picked.media,
      quality_gate: picked.snapshot?.quality_gate || storedGate,
      git_diff: liveGitDiff,
      trace: storedTrace,
      thread_id: sub.id,
      thread_title: sub.title,
      category: sub.category,
      category_name: catName,
      provider: sub.provider,
      model: sub.model,
      created_at: picked.createdAt || sub.updated_at,
    });
  }

  return out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))).slice(0, limit);
}

// ============================================================================
// Letta Sleep-Time Compute Background Consolidation Daemon
// ============================================================================

export async function runSleepTimeCycle({ forceCompact = false, trigger = 'manual' } = {}) {
  if (sleepRunning) {
    return { skipped: true, reason: 'already_running', last: lastSleepSummary };
  }
  sleepRunning = true;
  const startedAt = Date.now();
  broadcastEvent('sleep_cycle_start', { trigger, started_at: new Date().toISOString() });

  try {
    const settings = getSettings();
    const threads = listThreads({ includeArchived: false });
    let leafCreated = 0;
    let condensedCreated = 0;
    let reclassified = 0;
    let memoriesExtracted = 0;
    let memoriesSuperseded = 0;
    let skillsDistilled = 0;

    // 0. Backfill local semantic vectors so hybrid BM25 + vector recall stays 100% up-to-date
    const vecStats = settings.sleepTime?.hybridVectorRecall !== false ? backfillMemoryVectors(200) : { indexed: 0 };

    // Optional semantic summarizer hook (structured high-signal extractor preserving paths, benchmarks & pitfalls)
    const semanticSummarizerFn = ({ kind, depth, thread: tObj, messages: chunkMsgs, children }) => {
      const rawPool =
        kind === 'leaf'
          ? (chunkMsgs || []).map((m) => `[${m.role}] ${String(m.content || '')}`).join('\n')
          : (children || []).map((c) => `${c.title}\n${c.content}`).join('\n');
      const keyLines = rawPool
        .split('\n')
        .map((l) => l.trim())
        .filter(
          (l) =>
            l.length >= 10 &&
            /(?:决定|结论|架构|选型|根因|修复|路径|\/home\/|\/mnt\/|pitfall|bug|协议|开源|闭源|核心|建议|验收|pass|fail)/i.test(l)
        )
        .slice(0, 8);
      if (keyLines.length < 2) return null; // fall back to deterministic summarizer cleanly
      return {
        title:
          kind === 'leaf'
            ? `${tObj?.title || '对话'} · 语义蒸馏要点`
            : `${tObj?.title || '对话'} · D${depth} 语义聚合`,
        content: keyLines.map((l) => `- ${redactSecrets(l).slice(0, 220)}`).join('\n'),
      };
    };

    const db = getDb();
    for (const t of threads) {
      if (hasActiveRunsForThread(t.id)) continue;

      // 1. LCM Leaf Compaction & DAG Condensation (with semantic summarizer hook!)
      const leaves = await compactThreadLeaf(t.id, { force: forceCompact, summarizerFn: semanticSummarizerFn });
      leafCreated += leaves.length;
      const parents = await condenseThreadDag(t.id, { summarizerFn: semanticSummarizerFn });
      condensedCreated += parents.length;

      // 2. Auto-classify any sub-thread sitting in 'general' or missing tags
      if (t.kind === 'sub' && settings.sleepTime.autoReclassifySubthreads) {
        const auto = classifyTextCategory(`${t.title} ${t.goal} ${t.fold_summary}`);
        const needCat = t.category === 'general' && auto.category !== 'general';
        const needTags = (!t.tags || t.tags.length === 0) && auto.tags.length > 0;
        if (needCat || needTags) {
          updateThread(t.id, {
            ...(needCat ? { category: auto.category } : {}),
            ...(needTags ? { tags: auto.tags } : {}),
          });
          reclassified++;
        }
      }

      // 3. True Sleep-Time Auto Memory Extraction & Semantic Deduplication (consumes autoExtractMemories!)
      if (
        t.kind === 'sub' &&
        t.id.startsWith('sub_') &&
        t.status === 'done' &&
        settings.sleepTime.autoExtractMemories !== false &&
        memoriesExtracted < 4
      ) {
        const existingMemCount = db
          .prepare(`SELECT COUNT(*) AS c FROM memories WHERE source_thread_id = ? AND status = 'active'`)
          .get(t.id)?.c;
        if (!existingMemCount) {
          const picked = pickBestSubThreadDeliverable(t.id, t);
          const sourceText = String(picked.fullContent || t.fold_summary || '').trim();
          if (sourceText.length >= 120) {
            const memTitle = `${t.title} · 后台蒸馏结论`;
            const memBody = redactSecrets(sourceText).slice(0, 1200);
            const dup = findNearDuplicateMemory(memTitle, memBody, { domain: t.category, minSimilarity: 0.88 });
            upsertMemory({
              category: /错误|排坑|修复|bug|失败/i.test(sourceText) ? 'pitfall' : 'fact',
              domain: t.category || 'general',
              title: memTitle,
              content: memBody,
              tags: [...new Set([t.category, ...(t.tags || []), 'sleep-distill'].filter(Boolean))].slice(0, 8),
              supersedes_id: dup?.memory?.id || null,
              source_thread_id: t.id,
              source_message_ids: picked.messageId ? [picked.messageId] : [],
              created_by: 'sleep-time',
            });
            memoriesExtracted++;
            if (dup?.memory?.id) memoriesSuperseded++;
          }
        }
      }
    }

    // 4. Hermes-Style Self-Evolving Skill Distillation (drafts await explicit user approval!)
    if (settings.sleepTime?.autoDistillSkills !== false) {
      const distilled = distillRecurringSkills({ limit: 2 });
      skillsDistilled = distilled.length;
    }

    // 5. Refresh human-readable MEMORY.md & topics/*.md mirror
    syncMarkdownMirror();

    const durationMs = Date.now() - startedAt;
    lastSleepSummary = {
      trigger,
      completed_at: new Date().toISOString(),
      duration_ms: durationMs,
      threads_scanned: threads.length,
      leaf_summaries_created: leafCreated,
      condensed_nodes_created: condensedCreated,
      subthreads_reclassified: reclassified,
      vectors_indexed: vecStats.indexed || 0,
      memories_extracted: memoriesExtracted,
      memories_superseded: memoriesSuperseded,
      skills_distilled: skillsDistilled,
    };

    recordCollabEvent({
      event_type: 'sleep_cycle',
      source_thread_id: 'main',
      summary: `Sleep-Time 语义整理完成：扫描 ${threads.length} 对话，新增 ${leafCreated} 摘要 / 向量 ${vecStats.indexed || 0} / 提炼记忆 ${memoriesExtracted} / 技能草稿 ${skillsDistilled} (${durationMs}ms)`,
      payload: lastSleepSummary,
    });
    broadcastEvent('sleep_cycle_done', lastSleepSummary);
    return lastSleepSummary;
  } finally {
    sleepRunning = false;
  }
}

export function startSleepTimeDaemon() {
  if (sleepTimer) clearInterval(sleepTimer);
  const tick = async () => {
    const settings = getSettings();
    if (!settings.sleepTime.enabled) return;
    if (activeRuns.size > 0) return; // True sleep-time compute: only runs when idle!
    await runSleepTimeCycle({ forceCompact: false, trigger: 'daemon' });
  };
  const settings = getSettings();
  const ms = Math.max(30, Number(settings.sleepTime.intervalSeconds || 180)) * 1000;
  sleepTimer = setInterval(() => {
    tick().catch(() => {});
  }, ms);
  sleepTimer.unref?.();
}

export function getSleepTimeStatus() {
  return {
    running: sleepRunning,
    last: lastSleepSummary,
  };
}
