/**
 * Corda 2.0 Deterministic Deliverables, Line-Level Review Annotations,
 * Unified "Needs You" Approval Inbox, and Task Execution Trace Engine.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from './db.mjs';
import { lastTask, listExecutions } from './execution-engine.mjs';
import { broadcastEvent, recordCollabEvent } from './events.mjs';
import { validateSafeMediaFile } from './media-utils.mjs';
import { getThread, listCategories, listThreads } from './memory-engine.mjs';
import { listSkillDrafts } from './skills-engine.mjs';
import { getWorktreeDiff } from './worktree-engine.mjs';

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function classifyMediaKind(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === '.gif') return 'gif';
  if (e === '.svg') return 'svg';
  if (['.mp4', '.webm', '.mov'].includes(e)) return 'video';
  if (e === '.html') return 'html';
  if (e === '.pdf') return 'pdf';
  return 'image';
}

// ============================================================================
// 1. Deterministic Final Deliverable Registration (CLI / MCP / API)
// ============================================================================

export function registerDeliverable({
  thread_id = 'main',
  run_id = '',
  tier = 'final',
  kind = 'deliverable',
  title = '',
  summary = '',
  content = '',
  files = [],
  trace = null,
  source = 'cli',
} = {}) {
  const db = getDb();
  const id = makeId('rdeliv');
  const now = new Date().toISOString();
  const thread = getThread(thread_id) || getThread('main');
  const resolvedThreadId = thread?.id || 'main';
  const safeTier = tier === 'process' ? 'process' : 'final';

  const verifiedMedia = [];
  const rejectedFiles = [];
  for (const rawFile of Array.isArray(files) ? files : []) {
    const fp = String(rawFile || '').trim();
    if (!fp) continue;
    const check = validateSafeMediaFile(fp);
    if (check.ok) {
      verifiedMedia.push({
        kind: classifyMediaKind(check.ext),
        title: path.basename(check.realPath),
        path: check.realPath,
        url: `/api/local-media?path=${encodeURIComponent(check.realPath)}`,
        size_bytes: check.size,
        ext: check.ext,
      });
    } else if (fs.existsSync(fp)) {
      // Allow referencing valid non-media text/doc files in summary metadata cleanly
      const st = fs.statSync(fp);
      if (st.isFile()) {
        rejectedFiles.push({ path: fp, reason: check.error || '非媒体文件（已在正文附路径）' });
      }
    } else {
      rejectedFiles.push({ path: fp, reason: '文件不存在' });
    }
  }

  const finalTitle = String(title || thread?.title || '最终产出').trim().slice(0, 140);
  const finalContent =
    String(content || '').trim() ||
    (verifiedMedia.length > 0
      ? `已通过 Corda 自驱 CLI 登记 ${verifiedMedia.length} 项最终可视化产物：\n\n${verifiedMedia.map((m) => `- **${m.title}** (\`${m.path}\`)`).join('\n')}`
      : summary || finalTitle);
  const finalSummary =
    String(summary || '').trim() ||
    `「${finalTitle}」已确定性登记至右侧「最终产出」${verifiedMedia.length > 0 ? `（含 ${verifiedMedia.length} 项可视化产物）` : ''}。`;

  db.prepare(`
    INSERT INTO registered_deliverables (
      id, thread_id, run_id, tier, kind, title, summary, content, files_json, trace_json, source, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    resolvedThreadId,
    String(run_id || ''),
    safeTier,
    String(kind || 'deliverable'),
    finalTitle,
    finalSummary,
    finalContent,
    JSON.stringify(verifiedMedia),
    JSON.stringify(trace || {}),
    String(source || 'cli'),
    now
  );

  const cats = new Map(listCategories().map((c) => [c.slug, c.name]));
  const catSlug = thread?.category || 'general';
  const payload = {
    id,
    tier: safeTier,
    kind: String(kind || 'deliverable'),
    title: finalTitle,
    summary: finalSummary,
    content: finalContent,
    media: verifiedMedia,
    trace: trace || null,
    registered: true,
    source: String(source || 'cli'),
    thread_id: resolvedThreadId,
    thread_title: thread?.title || finalTitle,
    category: catSlug,
    category_name: cats.get(catSlug) || catSlug,
    provider: thread?.provider || 'cli',
    model: thread?.model || '',
    created_at: now,
  };

  recordCollabEvent({
    event_type: 'deliverable_registered',
    source_thread_id: resolvedThreadId,
    target_thread_id: 'main',
    entity_id: id,
    summary: `确定性登记最终产出「${finalTitle}」(${verifiedMedia.length} 项附件)`,
    payload: { deliverable_id: id, media_count: verifiedMedia.length, source },
  });

  broadcastEvent('deliverable_ready', {
    thread_id: resolvedThreadId,
    thread_title: payload.thread_title,
    category: catSlug,
    category_name: payload.category_name,
    provider: payload.provider,
    model: payload.model,
    deliverable: payload,
  });

  return { ok: true, deliverable: payload, rejected_files: rejectedFiles };
}

export function listRegisteredDeliverables({ limit = 20, threadId = null } = {}) {
  const db = getDb();
  const cats = new Map(listCategories().map((c) => [c.slug, c.name]));
  const rows = threadId
    ? db
        .prepare(`SELECT * FROM registered_deliverables WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?`)
        .all(threadId, Math.max(1, Math.min(100, Number(limit) || 20)))
    : db
        .prepare(`SELECT * FROM registered_deliverables ORDER BY created_at DESC LIMIT ?`)
        .all(Math.max(1, Math.min(100, Number(limit) || 20)));

  return rows.map((r) => {
    const t = getThread(r.thread_id);
    const catSlug = t?.category || 'general';
    const trace = safeJsonParse(r.trace_json, null);
    return {
      id: r.id,
      tier: r.tier === 'process' ? 'process' : 'final',
      kind: r.kind || 'deliverable',
      title: r.title,
      summary: r.summary,
      content: r.content,
      media: safeJsonParse(r.files_json, []),
      trace: trace && Object.keys(trace).length > 0 ? trace : null,
      registered: true,
      source: r.source,
      thread_id: r.thread_id,
      thread_title: t?.title || r.title,
      category: catSlug,
      category_name: cats.get(catSlug) || catSlug,
      provider: t?.provider || 'cli',
      model: t?.model || '',
      created_at: r.created_at,
    };
  });
}

// ============================================================================
// 2. Line-Level Review Annotations (Diff & Markdown Report -> Batch Rework)
// ============================================================================

export function listReviewAnnotations({ threadId = null, deliverableId = null, status = 'all' } = {}) {
  const db = getDb();
  const clauses = [];
  const params = [];
  if (threadId) {
    clauses.push('thread_id = ?');
    params.push(threadId);
  }
  if (deliverableId) {
    clauses.push('deliverable_id = ?');
    params.push(deliverableId);
  }
  if (status && status !== 'all') {
    clauses.push('status = ?');
    params.push(status);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM review_annotations ${where} ORDER BY line_number ASC, created_at ASC LIMIT 200`)
    .all(...params);
}

export function createReviewAnnotation({
  thread_id = 'main',
  deliverable_id = '',
  target_type = 'diff',
  file_path = '',
  line_number = 1,
  line_text = '',
  comment = '',
} = {}) {
  const cleanComment = String(comment || '').trim();
  if (!cleanComment) {
    throw new Error('批注内容不能为空');
  }
  const db = getDb();
  const id = makeId('ann');
  const now = new Date().toISOString();
  const safeType = target_type === 'markdown' ? 'markdown' : 'diff';
  const safeLine = Math.max(1, Number(line_number) || 1);
  db.prepare(`
    INSERT INTO review_annotations (
      id, thread_id, deliverable_id, target_type, file_path, line_number, line_text, comment, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
  `).run(
    id,
    String(thread_id || 'main'),
    String(deliverable_id || ''),
    safeType,
    String(file_path || '').slice(0, 300),
    safeLine,
    String(line_text || '').slice(0, 400),
    cleanComment.slice(0, 2000),
    now
  );
  const created = db.prepare(`SELECT * FROM review_annotations WHERE id = ?`).get(id);
  broadcastEvent('annotations_changed', { thread_id: created.thread_id, action: 'created', annotation: created });
  broadcastEvent('needs_you_changed', { reason: 'annotation_created' });
  return created;
}

export function deleteReviewAnnotation(id) {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM review_annotations WHERE id = ?`).get(id);
  if (!existing) return { ok: false, deleted: false };
  db.prepare(`DELETE FROM review_annotations WHERE id = ?`).run(id);
  broadcastEvent('annotations_changed', { thread_id: existing.thread_id, action: 'deleted', id });
  broadcastEvent('needs_you_changed', { reason: 'annotation_deleted' });
  return { ok: true, deleted: true, id };
}

export function buildAnnotationsRevisionPrompt(annotations, extraNote = '') {
  const lines = [
    '【行级审阅批注 · 定向融合返工】',
    '以下是我在审阅上一版最终产出 / 代码 Diff 时逐行标注的修改意见。请逐条精准修正，并在完成后输出完整更新后的唯一最终版本：',
    '',
  ];
  annotations.forEach((a, idx) => {
    const loc =
      a.target_type === 'diff'
        ? `代码 Diff · ${a.file_path || '变更文件'} 第 ${a.line_number} 行`
        : `报告正文 · 第 ${a.line_number} 行`;
    lines.push(`${idx + 1}. **${loc}**`);
    if (a.line_text) {
      lines.push(`   > 原文：\`${String(a.line_text).trim().slice(0, 180)}\``);
    }
    lines.push(`   - 修改意见：${a.comment}`);
  });
  if (extraNote && String(extraNote).trim()) {
    lines.push('', `补充总要求：${String(extraNote).trim()}`);
  }
  return lines.join('\n');
}

export function markAnnotationsSent(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(`UPDATE review_annotations SET status = 'sent', sent_at = ? WHERE id = ?`);
  for (const id of ids) {
    stmt.run(now, id);
  }
  broadcastEvent('needs_you_changed', { reason: 'annotations_dispatched' });
}

// ============================================================================
// 3. Task Execution Trace Telemetry
// ============================================================================

export function recordTaskTrace({
  run_id = '',
  thread_id = 'main',
  provider = '',
  model = '',
  target_host = 'local',
  failover_from = '',
  duration_ms = 0,
  tool_count = 0,
  token_in = 0,
  token_out = 0,
  memory_hits = 0,
  status = 'done',
  error = '',
} = {}) {
  const db = getDb();
  const id = makeId('trace');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO task_traces (
      id, run_id, thread_id, provider, model, target_host, failover_from,
      duration_ms, tool_count, token_in, token_out, memory_hits, status, error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    String(run_id || ''),
    String(thread_id || 'main'),
    String(provider || ''),
    String(model || ''),
    String(target_host || 'local'),
    String(failover_from || ''),
    Math.max(0, Math.round(Number(duration_ms) || 0)),
    Math.max(0, Math.round(Number(tool_count) || 0)),
    Math.max(0, Math.round(Number(token_in) || 0)),
    Math.max(0, Math.round(Number(token_out) || 0)),
    Math.max(0, Math.round(Number(memory_hits) || 0)),
    String(status || 'done'),
    String(error || '').slice(0, 500),
    now
  );
  return db.prepare(`SELECT * FROM task_traces WHERE id = ?`).get(id);
}

export function listTaskTraces({ threadId = null, limit = 40 } = {}) {
  const db = getDb();
  const cap = Math.max(1, Math.min(200, Number(limit) || 40));
  return threadId
    ? db.prepare(`SELECT * FROM task_traces WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?`).all(threadId, cap)
    : db.prepare(`SELECT * FROM task_traces ORDER BY created_at DESC LIMIT ?`).all(cap);
}

export function getLatestTraceForThread(threadId) {
  const db = getDb();
  return db.prepare(`SELECT * FROM task_traces WHERE thread_id = ? ORDER BY created_at DESC LIMIT 1`).get(threadId) || null;
}

// ============================================================================
// 4. Unified "Needs You" Approval & Decision Inbox (Orca-Inspired)
// ============================================================================

export function getNeedsYouInbox({ ptySessions = [] } = {}) {
  const db = getDb();
  const items = [];

  // A. Unresolved clarify_intent cards across threads
  const clarifyRows = db
    .prepare(
      `SELECT m.id, m.thread_id, m.meta_json, m.created_at, t.title AS thread_title
       FROM messages m JOIN threads t ON t.id = m.thread_id
       WHERE m.meta_json LIKE '%"clarification"%'
       ORDER BY m.created_at DESC LIMIT 30`
    )
    .all();
  for (const r of clarifyRows) {
    const meta = safeJsonParse(r.meta_json, {});
    const clar = meta?.clarification;
    if (!clar || clar.resolved) continue;
    items.push({
      id: `clarify:${r.id}`,
      kind: 'clarification',
      priority: 'high',
      title: clar.question || '需要确认任务目标',
      subtitle: `${r.thread_title} · ${Array.isArray(clar.options) ? clar.options.length : 0} 个候选项`,
      thread_id: r.thread_id,
      message_id: r.id,
      payload: clar,
      created_at: r.created_at,
    });
  }

  // B. Interactive PTY sessions waiting for human input/approval
  for (const sess of Array.isArray(ptySessions) ? ptySessions : []) {
    if (sess.status === 'needs_input') {
      items.push({
        id: `pty:${sess.id}`,
        kind: 'pty_input',
        priority: 'high',
        title: `终端等待输入：${sess.title || sess.command || sess.id}`,
        subtitle: sess.last_prompt_line || '交互式 PTY 进程暂停等待确认',
        thread_id: sess.thread_id || 'main',
        pty_id: sess.id,
        created_at: sess.updated_at || sess.created_at,
      });
    }
  }

  // A failed verification can have no media, patch or annotation to put in the inbox.
  const threads = listThreads({ includeArchived: false });
  const attention = listExecutions({ attention: true, limit: 200 });
  const reported = new Set(attention.map(task => task.thread_id));
  for (const task of attention) {
    const label = { review: '待复核', failed: '执行失败', interrupted: '执行中断' }[task.status];
    items.push({
      id: `task:${task.id}`, kind: 'task_review', priority: 'high',
      title: `${label}：${task.title}`, subtitle: task.detail || '请核对已有结果后再决定是否重试',
      thread_id: task.thread_id, task_id: task.id, attempt_id: task.active_attempt_id,
      workflow_id: task.workflow_id, can_retry: task.can_retry, created_at: task.updated_at,
    });
  }
  for (const thread of threads.filter(t => t.status === 'review' && !reported.has(t.id))) {
    const last = lastTask(thread.id);
    if (last?.acknowledged_at && ['review', 'failed', 'interrupted'].includes(last.status)) continue;
    items.push({
      id: `review:${thread.id}`, kind: 'task_review', priority: 'high',
      title: `待复核：${thread.title}`, subtitle: '查看执行记录，核对结果或补充要求',
      thread_id: thread.id, created_at: thread.updated_at,
    });
  }

  // C. Threads with isolated Git Worktrees carrying unmerged changes
  const wtThreads = threads.filter(
    (t) => t.kind === 'sub' && t.worktree_path && !reported.has(t.id) && !['running', 'queued', 'review'].includes(t.status)
  );
  for (const t of wtThreads.slice(0, 12)) {
    const diff = getWorktreeDiff(t.worktree_path, t.base_repo_dir, t.worktree_branch);
    if (diff.is_git && diff.has_changes) {
      items.push({
        id: `worktree:${t.id}`,
        kind: 'worktree_merge',
        priority: 'medium',
        title: `待审阅合并 Worktree：${t.title}`,
        subtitle: `${t.worktree_branch} · ${(diff.changed_files || []).length} 个改动文件 (+${diff.insertions}/-${diff.deletions})`,
        thread_id: t.id,
        branch: t.worktree_branch,
        diff_stats: { files: (diff.changed_files || []).length, insertions: diff.insertions, deletions: diff.deletions },
        created_at: t.updated_at,
      });
    }
  }

  // D. Pending Hermes-style Skill Drafts awaiting approval
  const drafts = listSkillDrafts({ status: 'draft' });
  for (const d of drafts.slice(0, 10)) {
    items.push({
      id: `skill_draft:${d.id}`,
      kind: 'skill_draft',
      priority: 'low',
      title: `待收录新技能草稿：${d.name}`,
      subtitle: d.description || `slug: ${d.slug}`,
      draft_id: d.id,
      slug: d.slug,
      created_at: d.updated_at || d.created_at,
    });
  }

  // E. Open line-level review annotations grouped by thread ready to dispatch
  const openAnns = db
    .prepare(
      `SELECT thread_id, COUNT(*) AS cnt, MAX(created_at) AS latest_at
       FROM review_annotations WHERE status = 'open'
       GROUP BY thread_id`
    )
    .all();
  for (const g of openAnns) {
    const t = getThread(g.thread_id);
    items.push({
      id: `annotations:${g.thread_id}`,
      kind: 'review_annotations',
      priority: 'medium',
      title: `${g.cnt} 条行级批注待打包发回返工`,
      subtitle: t ? `目标对话：${t.title}` : `线程 ${g.thread_id}`,
      thread_id: g.thread_id,
      count: g.cnt,
      created_at: g.latest_at,
    });
  }

  const order = { high: 0, medium: 1, low: 2 };
  items.sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9) || String(b.created_at || '').localeCompare(String(a.created_at || '')));

  return {
    total: items.length,
    high_count: items.filter((i) => i.priority === 'high').length,
    items,
    checked_at: new Date().toISOString(),
  };
}
