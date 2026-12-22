/**
 * PrismClaw Unified Memory & Lossless-Claw (LCM) DAG Engine.
 *
 * Combines:
 *  - Letta (MemGPT): Always-in-context Core Memory Blocks + self-editing + Archival recall
 *  - Lossless-Claw (Martian-Engineering/lossless-claw): Immutable SQLite message store +
 *    Hierarchical Summary DAG (depth 0 leaf -> depth 1+ condensed) + lcm_grep / lcm_describe / lcm_expand
 *  - Graphiti & project-memory: Temporal conflict superseding (supersedes_id),
 *    CJK Bigram + Code Identifier FTS5 BM25 search, and atomic MEMORY.md + topics/*.md mirrors.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agyModelName, agyEffort } from './agy-models.mjs';
import { withdrawExecutions } from './execution-engine.mjs';
import { getDb, getSettings, MEMORY_MIRROR_DIR, MEMORY_CATEGORIES } from './db.mjs';
import {
  buildFtsQuery,
  estimateTokens,
  extractKeywords,
  redactSecrets,
  tokenizeForIndex,
} from './tokenizer.mjs';
import { atomicWrite, broadcastEvent, recordCollabEvent, safeJson } from './events.mjs';
import {
  backfillMemoryVectors,
  deleteEntityVector,
  fuseHybridMemoryResults,
  upsertEntityVectorSync,
  vectorSearchMemories,
} from './vector-engine.mjs';

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

// ============================================================================
// Categories & Dynamic Self-Evolving Classification
// ============================================================================

const DYNAMIC_CATEGORY_COLORS = [
  '#06B6D4', // Cyan
  '#F97316', // Orange
  '#EC4899', // Magenta
  '#10B981', // Emerald
  '#8B5CF6', // Violet
  '#EAB308', // Gold
  '#14B8A6', // Teal
  '#6366F1', // Indigo
];

function normalizeCategorySlug(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s/\\]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || makeId('cat');
}

function pickCategoryColor(existingCategories = []) {
  const used = new Set(existingCategories.map((c) => String(c.color || '').toUpperCase()));
  for (const hex of DYNAMIC_CATEGORY_COLORS) {
    if (!used.has(hex.toUpperCase())) return hex;
  }
  return DYNAMIC_CATEGORY_COLORS[existingCategories.length % DYNAMIC_CATEGORY_COLORS.length];
}

export function listCategories() {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM categories ORDER BY sort_order ASC, name ASC`)
    .all()
    .map((c) => ({
      ...c,
      auto_rules: safeJson(c.auto_rules_json, []),
    }));
}

export function findCategory(slugOrName) {
  const raw = String(slugOrName || '').trim();
  if (!raw) return null;
  const cats = listCategories();
  const low = raw.toLowerCase();
  const norm = normalizeCategorySlug(raw);
  return (
    cats.find((c) => c.slug.toLowerCase() === low || c.slug.toLowerCase() === norm) ||
    cats.find((c) => c.name.trim().toLowerCase() === low) ||
    null
  );
}

export function upsertCategory({
  slug,
  name,
  color,
  icon = 'layers',
  description = '',
  auto_rules = [],
  merge_rules = true,
  sort_order = null,
  actorThreadId = 'main',
  silent = false,
}) {
  const db = getDb();
  const existingCats = listCategories();
  const existing = findCategory(slug) || findCategory(name);
  const cleanSlug = existing ? existing.slug : normalizeCategorySlug(slug || name || 'custom');
  const displayName = String(name || existing?.name || slug || cleanSlug).trim().slice(0, 48);
  const finalColor = color || existing?.color || pickCategoryColor(existingCats);
  const finalIcon = icon || existing?.icon || 'layers';
  const finalDesc = description !== undefined && description !== ''
    ? String(description).trim().slice(0, 200)
    : existing?.description || `${displayName}领域相关子对话与成果`;
  const incomingRules = (Array.isArray(auto_rules) ? auto_rules : [])
    .map((r) => String(r || '').trim())
    .filter(Boolean);
  const baseRules = merge_rules && existing ? existing.auto_rules || [] : [];
  const mergedRules = [...new Set([...baseRules, ...incomingRules, displayName])].filter(Boolean).slice(0, 24);
  const finalSort =
    typeof sort_order === 'number'
      ? sort_order
      : existing
        ? existing.sort_order
        : 12;

  db.prepare(`
    INSERT INTO categories (slug, name, color, icon, description, auto_rules_json, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      name = excluded.name,
      color = excluded.color,
      icon = excluded.icon,
      description = excluded.description,
      auto_rules_json = excluded.auto_rules_json,
      sort_order = excluded.sort_order
  `).run(cleanSlug, displayName, finalColor, finalIcon, finalDesc, JSON.stringify(mergedRules), finalSort);

  const nextList = listCategories();
  const saved = nextList.find((c) => c.slug === cleanSlug);
  broadcastEvent('categories_updated', { categories: nextList, changed: saved, is_new: !existing });

  if (!silent) {
    recordCollabEvent({
      event_type: 'category_upsert',
      source_thread_id: actorThreadId || 'main',
      entity_id: cleanSlug,
      summary: existing
        ? `动态更新子对话分类 [${displayName}]（规则 ${mergedRules.length} 条）`
        : `动态新建子对话分类 [${displayName}]（${cleanSlug}）`,
      payload: {
        slug: cleanSlug,
        name: displayName,
        color: finalColor,
        is_new: !existing,
        auto_rules: mergedRules,
      },
    });
  }
  syncMarkdownMirror();
  return saved;
}

export function resolveOrCreateCategory({
  category,
  category_name,
  category_description,
  category_color,
  category_rules,
  category_icon,
  fallbackText = '',
  actorThreadId = 'main',
} = {}) {
  const rawCat = String(category || '').trim();
  const rawName = String(category_name || '').trim();
  if (!rawCat && !rawName) {
    return classifyTextCategory(fallbackText).category;
  }

  const existing = findCategory(rawCat) || findCategory(rawName);
  if (existing) {
    const hasEnrichment =
      Boolean(category_description) ||
      (Array.isArray(category_rules) && category_rules.length > 0) ||
      (rawName && existing.name === existing.slug && rawName !== existing.name);
    if (hasEnrichment) {
      upsertCategory({
        slug: existing.slug,
        name: rawName || existing.name,
        color: category_color || existing.color,
        icon: category_icon || existing.icon,
        description: category_description || existing.description,
        auto_rules: Array.isArray(category_rules) ? category_rules : [],
        merge_rules: true,
        actorThreadId,
      });
    }
    return existing.slug;
  }

  const created = upsertCategory({
    slug: rawCat || rawName,
    name: rawName || rawCat,
    color: category_color || undefined,
    icon: category_icon || 'folder',
    description: category_description || '',
    auto_rules: [
      ...(Array.isArray(category_rules) ? category_rules : []),
      ...(rawName ? [rawName] : []),
      ...(rawCat && rawCat !== rawName ? [rawCat] : []),
    ],
    merge_rules: true,
    actorThreadId,
  });
  return created.slug;
}

export function classifyTextCategory(text) {
  const cats = listCategories();
  const hay = String(text || '').toLowerCase();
  let best = { slug: 'general', score: 0 };
  for (const c of cats) {
    if (c.slug === 'general') continue;
    let score = 0;
    if (c.name && hay.includes(String(c.name).toLowerCase())) {
      score += 4;
    }
    if (c.slug && c.slug.length >= 2 && hay.includes(String(c.slug).toLowerCase())) {
      score += 3;
    }
    for (const kw of c.auto_rules) {
      if (kw && hay.includes(String(kw).toLowerCase())) {
        score += kw.length >= 3 ? 2 : 1;
      }
    }
    if (score > best.score) {
      best = { slug: c.slug, score };
    }
  }
  let priority = 'P1';
  if (/紧急|阻塞|崩溃|严重|p0|urgent|critical|blocker|立刻|马上/i.test(hay)) {
    priority = 'P0';
  } else if (/调研|探索|参考|有空|p2|idea|optional|灵感/i.test(hay)) {
    priority = 'P2';
  }
  const tags = extractKeywords(text, 4);
  return { category: best.slug, priority, tags };
}

// ============================================================================
// Threads (Main Perpetual Thread + Categorized Sub-Threads)
// ============================================================================

function threadSelection(row) {
  if (row.provider !== 'antigravity') return row;
  const model = agyModelName(row.model);
  return { ...row, model, effort: agyEffort(model) || row.effort };
}

function hydrateThread(row) {
  if (!row) return null;
  const db = getDb();
  const msgCount = db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE thread_id = ?`).get(row.id)?.c || 0;
  const summaryCount = db.prepare(`SELECT COUNT(*) AS c FROM summaries WHERE thread_id = ?`).get(row.id)?.c || 0;
  const memCount = db
    .prepare(`SELECT COUNT(*) AS c FROM memories WHERE source_thread_id = ? AND status = 'active'`)
    .get(row.id)?.c || 0;
  return {
    ...threadSelection(row),
    tags: safeJson(row.tags_json, []),
    enabled_skills: safeJson(row.enabled_skills_json, []),
    depends_on: safeJson(row.depends_on_json, []),
    handoff_payload: safeJson(row.handoff_payload_json, {}),
    worktree_path: row.worktree_path || '',
    worktree_branch: row.worktree_branch || '',
    base_repo_dir: row.base_repo_dir || '',
    forked_from_thread_id: row.forked_from_thread_id || '',
    forked_from_message_id: row.forked_from_message_id || '',
    target_host: row.target_host || 'local',
    account_slot: row.account_slot || '',
    pinned: Boolean(row.pinned),
    message_count: msgCount,
    summary_count: summaryCount,
    memory_count: memCount,
  };
}

export function listThreads({ includeArchived = false } = {}) {
  const db = getDb();
  const sql = includeArchived
    ? `SELECT * FROM threads ORDER BY CASE WHEN kind='main' THEN 0 ELSE 1 END, pinned DESC, last_activity_at DESC`
    : `SELECT * FROM threads WHERE status != 'archived' ORDER BY CASE WHEN kind='main' THEN 0 ELSE 1 END, pinned DESC, last_activity_at DESC`;
  const rows = db.prepare(sql).all();
  const msgMap = new Map(
    db.prepare(`SELECT thread_id, COUNT(*) AS c FROM messages GROUP BY thread_id`).all().map((r) => [r.thread_id, Number(r.c || 0)])
  );
  const sumMap = new Map(
    db.prepare(`SELECT thread_id, COUNT(*) AS c FROM summaries GROUP BY thread_id`).all().map((r) => [r.thread_id, Number(r.c || 0)])
  );
  const memMap = new Map(
    db
      .prepare(`SELECT source_thread_id, COUNT(*) AS c FROM memories WHERE status = 'active' GROUP BY source_thread_id`)
      .all()
      .map((r) => [r.source_thread_id, Number(r.c || 0)])
  );
  return rows.map((row) => ({
    ...threadSelection(row),
    tags: safeJson(row.tags_json, []),
    enabled_skills: safeJson(row.enabled_skills_json, []),
    depends_on: safeJson(row.depends_on_json, []),
    handoff_payload: safeJson(row.handoff_payload_json, {}),
    worktree_path: row.worktree_path || '',
    worktree_branch: row.worktree_branch || '',
    base_repo_dir: row.base_repo_dir || '',
    forked_from_thread_id: row.forked_from_thread_id || '',
    forked_from_message_id: row.forked_from_message_id || '',
    target_host: row.target_host || 'local',
    account_slot: row.account_slot || '',
    pinned: Boolean(row.pinned),
    message_count: msgMap.get(row.id) || 0,
    summary_count: sumMap.get(row.id) || 0,
    memory_count: memMap.get(row.id) || 0,
  }));
}

export function getThread(threadId) {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM threads WHERE id = ?`).get(threadId);
  return hydrateThread(row);
}

export function createSubThread({
  title,
  goal = '',
  category,
  category_name,
  category_description,
  category_color,
  category_rules,
  category_icon,
  priority,
  tags,
  provider,
  model,
  effort,
  parent_thread_id = 'main',
  working_dir = '',
  status = 'queued',
  depends_on = [],
  handoff_payload = {},
  worktree_path = '',
  worktree_branch = '',
  base_repo_dir = '',
  forked_from_thread_id = '',
  forked_from_message_id = '',
  target_host = 'local',
  account_slot = '',
}) {
  const db = getDb();
  const settings = getSettings(db);
  const now = new Date().toISOString();
  const id = makeId('sub');
  const auto = classifyTextCategory(`${title || ''} ${goal || ''}`);
  const finalCategory = resolveOrCreateCategory({
    category,
    category_name,
    category_description,
    category_color,
    category_rules,
    category_icon,
    fallbackText: `${title || ''} ${goal || ''}`,
    actorThreadId: parent_thread_id || 'main',
  });
  const finalPriority = priority || auto.priority;
  const finalTags = Array.isArray(tags) && tags.length > 0 ? tags : auto.tags;
  const finalProvider = provider || settings.providers.defaultSubProvider || 'antigravity';
  const requestedModel =
    model ||
    (finalProvider === 'codex'
      ? settings.providers.defaultCodexModel
      : finalProvider === 'claude'
        ? settings.providers.defaultClaudeModel || 'claude-sonnet-4-6'
        : finalProvider === 'openai_compat'
          ? settings.providers.openaiCompatModel
          : settings.providers.defaultSubModel);
  const finalModel = finalProvider === 'antigravity' ? agyModelName(requestedModel) : requestedModel;

  const catObj = findCategory(finalCategory);

  db.prepare(`
    INSERT INTO threads (
      id, kind, parent_thread_id, title, goal, category, status, priority,
      tags_json, provider, model, effort, external_session_id, fold_summary,
      working_dir, depends_on_json, handoff_payload_json, worktree_path, worktree_branch,
      base_repo_dir, forked_from_thread_id, forked_from_message_id, target_host, account_slot,
      pinned, unread_count, created_at, updated_at, last_activity_at
    ) VALUES (?, 'sub', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
  `).run(
    id,
    parent_thread_id,
    String(title || '未命名子任务').slice(0, 140),
    String(goal || '').slice(0, 2000),
    finalCategory,
    status,
    finalPriority,
    JSON.stringify(finalTags.slice(0, 8)),
    finalProvider,
    finalModel,
    (finalProvider === 'antigravity' && agyEffort(finalModel)) || effort || 'medium',
    working_dir || process.cwd(),
    JSON.stringify(Array.isArray(depends_on) ? [...new Set(depends_on.map(String).filter(Boolean))] : []),
    JSON.stringify(handoff_payload && typeof handoff_payload === 'object' ? handoff_payload : {}),
    String(worktree_path || ''),
    String(worktree_branch || ''),
    String(base_repo_dir || ''),
    String(forked_from_thread_id || ''),
    String(forked_from_message_id || ''),
    String(target_host || 'local'),
    String(account_slot || ''),
    now,
    now,
    now
  );

  const thread = getThread(id);
  broadcastEvent('thread_created', { thread });
  recordCollabEvent({
    event_type: 'dispatch',
    source_thread_id: parent_thread_id,
    target_thread_id: id,
    entity_id: id,
    summary: `创建分类子对话 [${catObj?.name || finalCategory}]：${thread.title}`,
    payload: { category: finalCategory, category_name: catObj?.name || finalCategory, priority: finalPriority, provider: finalProvider, model: finalModel },
  });
  syncMarkdownMirror();
  return thread;
}

export function updateThread(threadId, patch = {}) {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM threads WHERE id = ?`).get(threadId);
  if (!existing) return null;

  const resolvedCategory =
    patch.category !== undefined || patch.category_name !== undefined
      ? resolveOrCreateCategory({
          category: patch.category,
          category_name: patch.category_name,
          category_description: patch.category_description,
          category_color: patch.category_color,
          category_rules: patch.category_rules,
          fallbackText: `${patch.title || existing.title} ${patch.goal || existing.goal}`,
          actorThreadId: threadId,
        })
      : existing.category;

  const now = new Date().toISOString();
  const next = {
    title: patch.title !== undefined ? String(patch.title).slice(0, 140) : existing.title,
    goal: patch.goal !== undefined ? String(patch.goal).slice(0, 2000) : existing.goal,
    category: resolvedCategory,
    status: patch.status !== undefined ? String(patch.status) : existing.status,
    priority: patch.priority !== undefined ? String(patch.priority) : existing.priority,
    tags_json:
      patch.tags !== undefined
        ? JSON.stringify(Array.isArray(patch.tags) ? patch.tags.slice(0, 8) : [])
        : existing.tags_json,
    provider: patch.provider !== undefined ? String(patch.provider) : existing.provider,
    model: patch.model !== undefined ? String(patch.model) : existing.model,
    effort: patch.effort !== undefined ? String(patch.effort) : existing.effort,
    enabled_skills_json:
      patch.enabled_skills !== undefined
        ? JSON.stringify(Array.isArray(patch.enabled_skills) ? [...new Set(patch.enabled_skills.map(String))].slice(0, 12) : [])
        : existing.enabled_skills_json || '[]',
    external_session_id:
      patch.external_session_id !== undefined ? String(patch.external_session_id) : existing.external_session_id,
    fold_summary: patch.fold_summary !== undefined ? String(patch.fold_summary) : existing.fold_summary,
    working_dir: patch.working_dir !== undefined ? String(patch.working_dir) : existing.working_dir,
    depends_on_json:
      patch.depends_on !== undefined
        ? JSON.stringify(Array.isArray(patch.depends_on) ? [...new Set(patch.depends_on.map(String).filter(Boolean))] : [])
        : existing.depends_on_json || '[]',
    handoff_payload_json:
      patch.handoff_payload !== undefined
        ? JSON.stringify(patch.handoff_payload && typeof patch.handoff_payload === 'object' ? patch.handoff_payload : {})
        : existing.handoff_payload_json || '{}',
    worktree_path: patch.worktree_path !== undefined ? String(patch.worktree_path) : existing.worktree_path || '',
    worktree_branch: patch.worktree_branch !== undefined ? String(patch.worktree_branch) : existing.worktree_branch || '',
    base_repo_dir: patch.base_repo_dir !== undefined ? String(patch.base_repo_dir) : existing.base_repo_dir || '',
    target_host: patch.target_host !== undefined ? String(patch.target_host || 'local') : existing.target_host || 'local',
    account_slot: patch.account_slot !== undefined ? String(patch.account_slot) : existing.account_slot || '',
    pinned: patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned,
    unread_count: patch.unread_count !== undefined ? Number(patch.unread_count) : existing.unread_count,
    token_in: patch.token_in !== undefined ? Number(patch.token_in) : existing.token_in,
    token_out: patch.token_out !== undefined ? Number(patch.token_out) : existing.token_out,
    token_saved: patch.token_saved !== undefined ? Number(patch.token_saved) : existing.token_saved,
    last_activity_at: patch.touchActivity ? now : existing.last_activity_at,
  };
  if (next.provider === 'antigravity' && (patch.model !== undefined || patch.provider !== undefined)) {
    next.model = agyModelName(next.model);
    next.effort = agyEffort(next.model) || next.effort;
  } else if (next.provider !== existing.provider && patch.effort === undefined) {
    next.effort = next.provider === 'codex' ? getSettings().providers.codexReasoningEffort : 'medium';
  }

  db.prepare(`
    UPDATE threads SET
      title = ?, goal = ?, category = ?, status = ?, priority = ?, tags_json = ?,
      provider = ?, model = ?, effort = ?, enabled_skills_json = ?, external_session_id = ?, fold_summary = ?,
      working_dir = ?, depends_on_json = ?, handoff_payload_json = ?, worktree_path = ?, worktree_branch = ?,
      base_repo_dir = ?, target_host = ?, account_slot = ?, pinned = ?, unread_count = ?, token_in = ?, token_out = ?,
      token_saved = ?, updated_at = ?, last_activity_at = ?
    WHERE id = ?
  `).run(
    next.title,
    next.goal,
    next.category,
    next.status,
    next.priority,
    next.tags_json,
    next.provider,
    next.model,
    next.effort,
    next.enabled_skills_json,
    next.external_session_id,
    next.fold_summary,
    next.working_dir,
    next.depends_on_json,
    next.handoff_payload_json,
    next.worktree_path,
    next.worktree_branch,
    next.base_repo_dir,
    next.target_host,
    next.account_slot,
    next.pinned,
    next.unread_count,
    next.token_in,
    next.token_out,
    next.token_saved,
    now,
    next.last_activity_at,
    threadId
  );

  const updated = getThread(threadId);
  broadcastEvent('thread_updated', { thread: updated });

  if (patch.category && patch.category !== existing.category) {
    recordCollabEvent({
      event_type: 'reclassify',
      source_thread_id: threadId,
      target_thread_id: threadId,
      entity_id: threadId,
      summary: `子对话归类更新：「${updated.title}」 ${existing.category} → ${updated.category}`,
      payload: { from: existing.category, to: updated.category },
    });
  } else if (patch.status && patch.status !== existing.status) {
    recordCollabEvent({
      event_type: 'thread_status',
      source_thread_id: threadId,
      target_thread_id: threadId,
      entity_id: threadId,
      summary: `对话状态变更：「${updated.title}」 → ${updated.status}`,
      payload: { from: existing.status, to: updated.status },
    });
  }
  return updated;
}

export function deleteSubThread(threadId) {
  if (threadId === 'main') {
    throw new Error('Cannot delete the perpetual main thread');
  }
  const db = getDb();
  db.prepare(`DELETE FROM messages_fts WHERE thread_id = ?`).run(threadId);
  db.prepare(`DELETE FROM summaries_fts WHERE thread_id = ?`).run(threadId);
  db.prepare(`DELETE FROM threads WHERE id = ?`).run(threadId);
  broadcastEvent('thread_deleted', { thread_id: threadId });
  syncMarkdownMirror();
  return true;
}

// ============================================================================
// Lossless-Claw Immutable Messages
// ============================================================================

export function appendMessage(threadId, { role, content, thinking = '', meta = {} }) {
  const db = getDb();
  const now = new Date().toISOString();
  const id = makeId('msg');
  const nextSeq =
    (db.prepare(`SELECT COALESCE(MAX(seq), 0) AS m FROM messages WHERE thread_id = ?`).get(threadId)?.m || 0) + 1;
  const safeContent = String(content || '');
  const safeThinking = String(thinking || '');
  const tokens = estimateTokens(safeContent);

  db.prepare(`
    INSERT INTO messages (id, thread_id, seq, role, content, thinking, meta_json, token_estimate, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, threadId, nextSeq, role, safeContent, safeThinking, JSON.stringify(meta), tokens, now);

  // Redact secrets only in FTS search index preview, raw message remains intact for user
  const indexText = redactSecrets(`${safeContent}\n${meta.title || ''}\n${(meta.tags || []).join(' ')}`);
  db.prepare(`
    INSERT INTO messages_fts (msg_id, thread_id, role, tokens, raw_preview)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, threadId, role, tokenizeForIndex(indexText), redactSecrets(safeContent).slice(0, 260));

  const usage = meta.usage || {};
  db.prepare(`
    UPDATE threads SET
      token_in = token_in + ?,
      token_out = token_out + ?,
      updated_at = ?,
      last_activity_at = ?
    WHERE id = ?
  `).run(Number(usage.input_tokens || 0), Number(usage.output_tokens || 0), now, now, threadId);

  const msg = {
    id,
    thread_id: threadId,
    seq: nextSeq,
    role,
    content: safeContent,
    thinking: safeThinking,
    meta,
    token_estimate: tokens,
    compacted_into_summary_id: null,
    created_at: now,
  };
  broadcastEvent('message_created', { thread_id: threadId, message: msg });
  return msg;
}

export function listMessages(threadId, { limit = 150, beforeSeq = null } = {}) {
  const db = getDb();
  const lim = Math.max(1, Math.min(1000, Number(limit) || 150));
  const rows =
    beforeSeq !== null
      ? db
          .prepare(`SELECT * FROM messages WHERE thread_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`)
          .all(threadId, Number(beforeSeq), lim)
      : db.prepare(`SELECT * FROM messages WHERE thread_id = ? ORDER BY seq DESC LIMIT ?`).all(threadId, lim);

  return rows.reverse().map((r) => ({
    ...r,
    meta: safeJson(r.meta_json, {}),
  }));
}

// ============================================================================
// Lossless-Claw Hierarchical DAG Compaction & Expansion
// ============================================================================

function deterministicSummarizeMessages(messages, threadTitle) {
  const userMsgs = messages.filter((m) => m.role === 'user');
  const assistantMsgs = messages.filter((m) => m.role === 'assistant' || m.role === 'fold');
  const allText = messages.map((m) => m.content).join('\n');
  const kws = extractKeywords(allText, 7);
  const firstUser = userMsgs[0]?.content?.replace(/\s+/g, ' ').slice(0, 72) || threadTitle;
  const title = `阶段摘要 #${messages[0]?.seq ?? 0}-${messages[messages.length - 1]?.seq ?? 0}：${firstUser}`;

  const bullets = [];
  for (const m of messages) {
    const clean = redactSecrets(m.content).replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const prefix =
      m.role === 'user'
        ? '用户需求'
        : m.role === 'fold'
          ? '子对话折叠回报'
          : m.role === 'dispatch'
            ? '任务分发'
            : '执行结论';
    bullets.push(`- [${prefix} · #${m.seq}] ${clean.slice(0, 150)}${clean.length > 150 ? '…' : ''}`);
  }
  const summaryContent = [
    `覆盖 ${messages.length} 条原始不可变消息（seq #${messages[0]?.seq}..#${messages[messages.length - 1]?.seq}），关键词：${kws.join('、') || '综合'}。`,
    ...bullets.slice(0, 8),
  ].join('\n');
  return { title: title.slice(0, 120), content: summaryContent, keywords: kws };
}

function deterministicCondenseSummaries(children, nextDepth) {
  const allText = children.map((c) => `${c.title}\n${c.content}`).join('\n');
  const kws = extractKeywords(allText, 8);
  const title = `L${nextDepth} 聚合摘要（${children.length} 个子块 · ${kws.slice(0, 3).join(' / ') || '阶段整合'}）`;
  const bullets = children.map((c) => {
    const firstLine = c.content.split('\n')[0] || '';
    return `- [${c.id}] ${c.title} — ${firstLine.slice(0, 120)}`;
  });
  const content = [
    `层级 Depth ${nextDepth} 汇总节点，覆盖 ${children.length} 个下层摘要（关键词：${kws.join('、') || '综合'}），支持通过 lcm_expand 逐层无损下钻至全部原始消息。`,
    ...bullets,
  ].join('\n');
  return { title: title.slice(0, 120), content, keywords: kws };
}

export async function compactThreadLeaf(
  threadId,
  { summarizerFn = null, force = false, chunkSize = null, freshTailCount = null } = {}
) {
  const db = getDb();
  const settings = getSettings(db);
  const tailKeep = freshTailCount ?? settings.lcm.freshTailCount ?? 6;
  const chunk = chunkSize ?? settings.lcm.leafChunkSize ?? 6;
  const thread = getThread(threadId);
  if (!thread) return [];

  const uncompacted = db
    .prepare(
      `SELECT * FROM messages
       WHERE thread_id = ? AND compacted_into_summary_id IS NULL
       ORDER BY seq ASC`
    )
    .all(threadId);

  const eligibleCount = force ? Math.max(0, uncompacted.length - Math.min(2, tailKeep)) : uncompacted.length - tailKeep;
  if (eligibleCount < (force ? 2 : chunk)) {
    return [];
  }

  const created = [];
  let cursor = 0;
  while (cursor + (force ? 2 : chunk) <= eligibleCount) {
    const slice = uncompacted.slice(cursor, Math.min(cursor + chunk, eligibleCount));
    if (slice.length < 2) break;
    cursor += slice.length;

    let draft = null;
    if (typeof summarizerFn === 'function') {
      try {
        draft = await summarizerFn({ kind: 'leaf', thread, messages: slice });
      } catch {
        draft = null;
      }
    }
    if (!draft || !draft.content) {
      draft = deterministicSummarizeMessages(slice, thread.title);
    }

    const sumId = makeId('sum');
    const now = new Date().toISOString();
    const safeTitle = redactSecrets(draft.title || `Leaf #${slice[0].seq}-${slice[slice.length - 1].seq}`).slice(0, 140);
    const safeContent = redactSecrets(draft.content);
    const sourceTokens = slice.reduce((acc, m) => acc + (m.token_estimate || estimateTokens(m.content)), 0);
    const sumTokens = estimateTokens(`${safeTitle}\n${safeContent}`);
    const saved = Math.max(0, sourceTokens - sumTokens);
    const kws = Array.isArray(draft.keywords) && draft.keywords.length ? draft.keywords : extractKeywords(safeContent, 7);

    db.prepare(`
      INSERT INTO summaries (
        id, thread_id, depth, title, content, category, keywords_json,
        token_estimate, source_token_total, earliest_at, latest_at, child_count, created_at
      ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sumId,
      threadId,
      safeTitle,
      safeContent,
      thread.category || 'general',
      JSON.stringify(kws),
      sumTokens,
      sourceTokens,
      slice[0].created_at,
      slice[slice.length - 1].created_at,
      slice.length,
      now
    );

    const insLink = db.prepare(`INSERT OR IGNORE INTO summary_messages (summary_id, message_id, ordinal) VALUES (?, ?, ?)`);
    const updMsg = db.prepare(`UPDATE messages SET compacted_into_summary_id = ? WHERE id = ?`);
    slice.forEach((m, idx) => {
      insLink.run(sumId, m.id, idx);
      updMsg.run(sumId, m.id);
    });

    db.prepare(`INSERT INTO summaries_fts (summary_id, thread_id, depth, tokens) VALUES (?, ?, 0, ?)`).run(
      sumId,
      threadId,
      tokenizeForIndex(`${safeTitle} ${safeContent} ${kws.join(' ')}`)
    );

    db.prepare(`UPDATE threads SET token_saved = token_saved + ?, updated_at = ? WHERE id = ?`).run(saved, now, threadId);

    const node = {
      id: sumId,
      thread_id: threadId,
      depth: 0,
      title: safeTitle,
      content: safeContent,
      category: thread.category,
      keywords: kws,
      token_estimate: sumTokens,
      source_token_total: sourceTokens,
      child_count: slice.length,
      earliest_at: slice[0].created_at,
      latest_at: slice[slice.length - 1].created_at,
      created_at: now,
    };
    created.push(node);

    recordCollabEvent({
      event_type: 'lcm_compact',
      source_thread_id: threadId,
      target_thread_id: threadId,
      entity_id: sumId,
      summary: `LCM 无损折叠 Depth 0：${slice.length} 条原始消息 → ${sumId}（节省 ${saved} tokens，原文永久保留）`,
      payload: { depth: 0, message_count: slice.length, saved_tokens: saved, source_tokens: sourceTokens },
    });
  }

  if (created.length > 0) {
    broadcastEvent('dag_updated', { thread_id: threadId, created });
  }
  return created;
}

export async function condenseThreadDag(threadId, { summarizerFn = null, fanout = null } = {}) {
  const db = getDb();
  const settings = getSettings(db);
  const k = fanout ?? settings.lcm.condenseFanout ?? 3;
  const thread = getThread(threadId);
  if (!thread) return [];

  const created = [];
  for (let depth = 0; depth < 4; depth++) {
    const orphans = db
      .prepare(
        `SELECT s.* FROM summaries s
         WHERE s.thread_id = ? AND s.depth = ?
           AND NOT EXISTS (SELECT 1 FROM summary_parents p WHERE p.child_summary_id = s.id)
         ORDER BY s.earliest_at ASC`
      )
      .all(threadId, depth);

    if (orphans.length < k) break;

    let cursor = 0;
    while (cursor + k <= orphans.length) {
      const batch = orphans.slice(cursor, cursor + k);
      cursor += k;
      const nextDepth = depth + 1;

      let draft = null;
      if (typeof summarizerFn === 'function') {
        try {
          draft = await summarizerFn({ kind: 'condense', depth: nextDepth, thread, children: batch });
        } catch {
          draft = null;
        }
      }
      if (!draft || !draft.content) {
        draft = deterministicCondenseSummaries(batch, nextDepth);
      }

      const sumId = makeId('sum');
      const now = new Date().toISOString();
      const safeTitle = redactSecrets(draft.title).slice(0, 140);
      const safeContent = redactSecrets(draft.content);
      const sumTokens = estimateTokens(`${safeTitle}\n${safeContent}`);
      const sourceTokens = batch.reduce((acc, s) => acc + (s.source_token_total || s.token_estimate || 0), 0);
      const kws = Array.isArray(draft.keywords) && draft.keywords.length ? draft.keywords : extractKeywords(safeContent, 8);

      db.prepare(`
        INSERT INTO summaries (
          id, thread_id, depth, title, content, category, keywords_json,
          token_estimate, source_token_total, earliest_at, latest_at, child_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sumId,
        threadId,
        nextDepth,
        safeTitle,
        safeContent,
        thread.category || 'general',
        JSON.stringify(kws),
        sumTokens,
        sourceTokens,
        batch[0].earliest_at,
        batch[batch.length - 1].latest_at,
        batch.length,
        now
      );

      const insEdge = db.prepare(
        `INSERT OR IGNORE INTO summary_parents (parent_summary_id, child_summary_id, ordinal) VALUES (?, ?, ?)`
      );
      batch.forEach((c, idx) => insEdge.run(sumId, c.id, idx));

      db.prepare(`INSERT INTO summaries_fts (summary_id, thread_id, depth, tokens) VALUES (?, ?, ?, ?)`).run(
        sumId,
        threadId,
        nextDepth,
        tokenizeForIndex(`${safeTitle} ${safeContent} ${kws.join(' ')}`)
      );

      const node = {
        id: sumId,
        thread_id: threadId,
        depth: nextDepth,
        title: safeTitle,
        content: safeContent,
        keywords: kws,
        token_estimate: sumTokens,
        source_token_total: sourceTokens,
        child_count: batch.length,
        created_at: now,
      };
      created.push(node);

      recordCollabEvent({
        event_type: 'lcm_compact',
        source_thread_id: threadId,
        target_thread_id: threadId,
        entity_id: sumId,
        summary: `LCM DAG 升层聚合 Depth ${nextDepth}：${batch.length} 个 L${depth} 摘要 → ${sumId}`,
        payload: { depth: nextDepth, child_ids: batch.map((b) => b.id) },
      });
    }
  }

  if (created.length > 0) {
    broadcastEvent('dag_updated', { thread_id: threadId, created });
  }
  return created;
}

/**
 * Tier 1 Lossless Recall: lcm_grep (CJK Bigram + Code Identifier FTS5 BM25)
 * Supports cross-category / cross-thread search with sibling metadata enrichment.
 */
export function lcmGrep(
  query,
  { scope = 'all', threadId = null, excludeThreadId = null, category = null, domain = null, limit = 12 } = {}
) {
  const db = getDb();
  const q = String(query || '').trim();
  if (!q) return { query: q, memories: [], summaries: [], messages: [] };
  const fts = buildFtsQuery(q);
  const lim = Math.max(1, Math.min(50, Number(limit) || 12));
  const result = { query: q, memories: [], summaries: [], messages: [] };

  if (scope === 'all' || scope === 'memories') {
    let rows = [];
    const memFilters = [];
    const memParams = [];
    if (category) {
      memFilters.push('AND m.category = ?');
      memParams.push(category);
    }
    if (domain) {
      memFilters.push('AND m.domain = ?');
      memParams.push(domain);
    }
    const filterSql = memFilters.join(' ');

    if (fts) {
      try {
        rows = db
          .prepare(
            `SELECT m.*, t.title AS source_thread_title, t.category AS source_thread_category, bm25(memories_fts) AS rank_score
             FROM memories_fts f
             JOIN memories m ON m.id = f.memory_id
             LEFT JOIN threads t ON t.id = m.source_thread_id
             WHERE memories_fts MATCH ?
               AND m.status != 'archived'
               ${filterSql}
             ORDER BY rank_score ASC
             LIMIT ?`
          )
          .all(fts, ...memParams, lim);
      } catch {
        rows = [];
      }
    }
    if (rows.length === 0) {
      const like = `%${q}%`;
      rows = db
        .prepare(
          `SELECT m.*, t.title AS source_thread_title, t.category AS source_thread_category, 0 AS rank_score
           FROM memories m
           LEFT JOIN threads t ON t.id = m.source_thread_id
           WHERE m.status != 'archived' AND (m.title LIKE ? OR m.content LIKE ? OR m.tags_json LIKE ? OR m.domain LIKE ?)
           ${filterSql}
           ORDER BY m.updated_at DESC LIMIT ?`
        )
        .all(like, like, like, like, ...memParams, lim);
    }

    // Hybrid Semantic + Lexical RRF Fusion (BM25 + Bilingual Local Concept Vector + Recency/Access/Pin)
    const settings = getSettings(db);
    if (settings.sleepTime?.hybridVectorRecall !== false) {
      backfillMemoryVectors(60);
      const vecHits = vectorSearchMemories(q, { limit: lim * 2, minScore: 0.22, dbOverride: db, category, domain });
      if (vecHits.length) rows = fuseHybridMemoryResults(rows, vecHits, { limit: lim });
    }

    result.memories = rows.map(hydrateMemory);
  }

  if (scope === 'all' || scope === 'summaries') {
    let rows = [];
    const sumFilters = [];
    const sumParams = [];
    if (threadId) {
      sumFilters.push('AND s.thread_id = ?');
      sumParams.push(threadId);
    }
    if (excludeThreadId) {
      sumFilters.push('AND s.thread_id != ?');
      sumParams.push(excludeThreadId);
    }
    const sumFilterSql = sumFilters.join(' ');

    if (fts) {
      try {
        rows = db
          .prepare(
            `SELECT s.*, t.title AS thread_title, t.category AS thread_category, bm25(summaries_fts) AS rank_score
             FROM summaries_fts f
             JOIN summaries s ON s.id = f.summary_id
             LEFT JOIN threads t ON t.id = s.thread_id
             WHERE summaries_fts MATCH ?
               ${sumFilterSql}
             ORDER BY rank_score ASC
             LIMIT ?`
          )
          .all(fts, ...sumParams, lim);
      } catch {
        rows = [];
      }
    }
    if (rows.length === 0) {
      const like = `%${q}%`;
      rows = db
        .prepare(
          `SELECT s.*, t.title AS thread_title, t.category AS thread_category, 0 AS rank_score
           FROM summaries s
           LEFT JOIN threads t ON t.id = s.thread_id
           WHERE (s.title LIKE ? OR s.content LIKE ?)
           ${sumFilterSql}
           ORDER BY s.created_at DESC LIMIT ?`
        )
        .all(like, like, ...sumParams, lim);
    }
    result.summaries = rows.map((s) => ({
      ...s,
      keywords: safeJson(s.keywords_json, []),
    }));
  }

  if (scope === 'all' || scope === 'messages') {
    let rows = [];
    const msgFilters = [];
    const msgParams = [];
    if (threadId) {
      msgFilters.push('AND m.thread_id = ?');
      msgParams.push(threadId);
    }
    if (excludeThreadId) {
      msgFilters.push('AND m.thread_id != ?');
      msgParams.push(excludeThreadId);
    }
    const msgFilterSql = msgFilters.join(' ');

    if (fts) {
      try {
        rows = db
          .prepare(
            `SELECT m.*, t.title AS thread_title, t.category AS thread_category, bm25(messages_fts) AS rank_score
             FROM messages_fts f
             JOIN messages m ON m.id = f.msg_id
             JOIN threads t ON t.id = m.thread_id
             WHERE messages_fts MATCH ?
               ${msgFilterSql}
             ORDER BY rank_score ASC
             LIMIT ?`
          )
          .all(fts, ...msgParams, lim);
      } catch {
        rows = [];
      }
    }
    if (rows.length === 0) {
      const like = `%${q}%`;
      rows = db
        .prepare(
          `SELECT m.*, t.title AS thread_title, t.category AS thread_category, 0 AS rank_score
           FROM messages m
           JOIN threads t ON t.id = m.thread_id
           WHERE m.content LIKE ?
           ${msgFilterSql}
           ORDER BY m.created_at DESC LIMIT ?`
        )
        .all(like, ...msgParams, lim);
    }
    result.messages = rows.map((m) => ({
      ...m,
      meta: safeJson(m.meta_json, {}),
    }));
  }

  return result;
}

/**
 * Cross-Category Sibling Context & Deliverables Reader (`read_thread_context`).
 * Allows ANY thread (even in a completely different category) to inspect another thread
 * or an entire domain category's shared memories, LCM summaries, fold outcomes, and verbatim messages.
 */
export function readThreadContextSnapshot(
  selector,
  { query = '', maxMessages = 6, actorThreadId = 'main' } = {}
) {
  const db = getDb();
  const sel = typeof selector === 'string' ? { thread_id: selector } : selector || {};
  const cats = listCategories();
  const catMap = new Map(cats.map((c) => [c.slug, c]));

  let targetThreads = [];
  if (sel.thread_id) {
    const t = getThread(sel.thread_id);
    if (t) targetThreads = [t];
  } else if (sel.category) {
    const matchedCat = findCategory(sel.category);
    const slug = matchedCat ? matchedCat.slug : normalizeCategorySlug(sel.category);
    targetThreads = listThreads({ includeArchived: true })
      .filter((t) => t.kind === 'sub' && t.category === slug)
      .slice(0, 6);
  } else if (sel.title_query) {
    const qLow = String(sel.title_query).trim().toLowerCase();
    targetThreads = listThreads({ includeArchived: true })
      .filter(
        (t) =>
          t.kind === 'sub' &&
          (t.title.toLowerCase().includes(qLow) ||
            t.goal.toLowerCase().includes(qLow) ||
            t.category.toLowerCase().includes(qLow))
      )
      .slice(0, 4);
  }

  if (targetThreads.length === 0) return null;

  const limMsgs = Math.max(2, Math.min(16, Number(maxMessages) || 6));
  const actorThread = actorThreadId ? getThread(actorThreadId) : null;

  const snapshots = targetThreads.map((t) => {
    const catName = catMap.get(t.category)?.name || t.category;
    const memories = db
      .prepare(
        `SELECT * FROM memories
         WHERE status = 'active' AND (source_thread_id = ? OR domain = ?)
         ORDER BY pinned DESC, updated_at DESC LIMIT 8`
      )
      .all(t.id, t.category)
      .map(hydrateMemory);

    const summaries = db
      .prepare(
        `SELECT * FROM summaries WHERE thread_id = ? ORDER BY depth DESC, latest_at DESC LIMIT 4`
      )
      .all(t.id)
      .map((s) => ({ ...s, keywords: safeJson(s.keywords_json, []) }));

    let messages = [];
    if (query && String(query).trim()) {
      const hit = lcmGrep(query, { scope: 'messages', threadId: t.id, limit: limMsgs });
      messages = hit.messages;
    }
    if (messages.length === 0) {
      messages = db
        .prepare(
          `SELECT * FROM messages
           WHERE thread_id = ? AND role IN ('user', 'assistant', 'fold')
           ORDER BY seq DESC LIMIT ?`
        )
        .all(t.id, limMsgs)
        .reverse()
        .map((m) => ({ ...m, meta: safeJson(m.meta_json, {}) }));
    }

    return {
      thread: {
        id: t.id,
        title: t.title,
        category: t.category,
        category_name: catName,
        status: t.status,
        priority: t.priority,
        goal: t.goal,
        tags: t.tags,
        fold_summary: t.fold_summary,
      },
      memories,
      summaries,
      messages: messages.map((m) => ({
        id: m.id,
        seq: m.seq,
        role: m.role,
        content: redactSecrets(m.content).slice(0, 1400),
        created_at: m.created_at,
      })),
    };
  });

  const targetSummary = snapshots
    .map((s) => `[${s.thread.category_name}] ${s.thread.title}`)
    .join('、')
    .slice(0, 120);

  recordCollabEvent({
    event_type: 'cross_recall',
    source_thread_id: actorThreadId || 'main',
    target_thread_id: snapshots[0]?.thread.id || null,
    entity_id: sel.category || snapshots[0]?.thread.id || null,
    summary: `跨类别共享上下文访问：「${actorThread?.title || actorThreadId}」读取了 ${targetSummary} 的上下文与成果`,
    payload: {
      actor_thread_id: actorThreadId,
      actor_category: actorThread?.category || 'main',
      target_threads: snapshots.map((s) => ({
        id: s.thread.id,
        title: s.thread.title,
        category: s.thread.category,
        category_name: s.thread.category_name,
      })),
      query: query || '',
    },
  });

  return {
    snapshots,
    queried_at: new Date().toISOString(),
  };
}

/**
 * Tier 2 Lossless Recall: lcm_describe(summaryId)
 */
export function lcmDescribe(summaryId) {
  const db = getDb();
  const s = db.prepare(`SELECT * FROM summaries WHERE id = ?`).get(summaryId);
  if (!s) return null;

  const parents = db
    .prepare(
      `SELECT p.parent_summary_id AS id, ps.title, ps.depth
       FROM summary_parents p JOIN summaries ps ON ps.id = p.parent_summary_id
       WHERE p.child_summary_id = ?`
    )
    .all(summaryId);

  const children = db
    .prepare(
      `SELECT p.child_summary_id AS id, cs.title, cs.depth, cs.token_estimate, cs.source_token_total, cs.child_count
       FROM summary_parents p JOIN summaries cs ON cs.id = p.child_summary_id
       WHERE p.parent_summary_id = ? ORDER BY p.ordinal ASC`
    )
    .all(summaryId);

  const directMessages = db
    .prepare(
      `SELECT m.id, m.seq, m.role, m.token_estimate, m.created_at, substr(m.content, 1, 200) AS preview
       FROM summary_messages sm JOIN messages m ON m.id = sm.message_id
       WHERE sm.summary_id = ? ORDER BY sm.ordinal ASC`
    )
    .all(summaryId);

  const compressionPct =
    s.source_token_total > 0
      ? Math.max(0, Math.round((1 - s.token_estimate / s.source_token_total) * 100))
      : 0;

  return {
    ...s,
    keywords: safeJson(s.keywords_json, []),
    compression_pct: compressionPct,
    parents,
    children,
    direct_messages: directMessages,
  };
}

/**
 * Tier 3 Lossless Recall: lcm_expand(summaryId) — traverses DAG down to verbatim ground-truth messages
 */
export function lcmExpand(summaryId, { maxDepth = 6, maxMessages = 60, actorThreadId = null } = {}) {
  const db = getDb();
  const root = db.prepare(`SELECT * FROM summaries WHERE id = ?`).get(summaryId);
  if (!root) return null;

  const visited = new Set();
  const traversedSummaries = [];
  const rawMessageMap = new Map();

  function walk(id, level) {
    if (visited.has(id) || level > maxDepth) return;
    visited.add(id);
    const node = db.prepare(`SELECT * FROM summaries WHERE id = ?`).get(id);
    if (!node) return;
    traversedSummaries.push({
      id: node.id,
      depth: node.depth,
      title: node.title,
      content: node.content,
      token_estimate: node.token_estimate,
      source_token_total: node.source_token_total,
    });

    const childLinks = db
      .prepare(`SELECT child_summary_id FROM summary_parents WHERE parent_summary_id = ? ORDER BY ordinal ASC`)
      .all(id);
    for (const c of childLinks) {
      walk(c.child_summary_id, level + 1);
    }

    const msgRows = db
      .prepare(
        `SELECT m.* FROM summary_messages sm
         JOIN messages m ON m.id = sm.message_id
         WHERE sm.summary_id = ? ORDER BY sm.ordinal ASC`
      )
      .all(id);
    for (const m of msgRows) {
      if (!rawMessageMap.has(m.id)) {
        rawMessageMap.set(m.id, { ...m, meta: safeJson(m.meta_json, {}) });
      }
    }
  }

  walk(summaryId, 0);

  const messages = [...rawMessageMap.values()]
    .sort((a, b) => a.seq - b.seq)
    .slice(0, maxMessages);

  recordCollabEvent({
    event_type: 'lcm_expand',
    source_thread_id: actorThreadId || root.thread_id,
    target_thread_id: root.thread_id,
    entity_id: summaryId,
    summary: `LCM 无损回溯展开 ${summaryId} → 还原 ${messages.length} 条原始消息`,
    payload: { summary_id: summaryId, depth: root.depth, message_count: messages.length },
  });

  return {
    summary: lcmDescribe(summaryId),
    traversed_summaries: traversedSummaries,
    messages,
  };
}

export function getDagOverview(threadId = null, { limit = 160 } = {}) {
  const db = getDb();
  const summaryStats = (
    threadId
      ? db.prepare(`SELECT COUNT(*) AS c, COALESCE(MAX(depth), 0) AS md FROM summaries WHERE thread_id = ?`).get(threadId)
      : db.prepare(`SELECT COUNT(*) AS c, COALESCE(MAX(depth), 0) AS md FROM summaries`).get()
  ) || { c: 0, md: 0 };

  const rawSummaries = threadId
    ? db.prepare(`SELECT * FROM summaries WHERE thread_id = ? ORDER BY depth DESC, earliest_at DESC`).all(threadId)
    : db
        .prepare(
          `SELECT * FROM summaries
           ORDER BY depth DESC, latest_at DESC
           LIMIT ?`
        )
        .all(Math.max(20, Math.min(400, Number(limit) || 160)));

  const summaries = rawSummaries.map((s) => ({
    ...s,
    keywords: safeJson(s.keywords_json, []),
    compression_pct:
      s.source_token_total > 0 ? Math.max(0, Math.round((1 - s.token_estimate / s.source_token_total) * 100)) : 0,
  }));

  const parentEdges = threadId
    ? db
        .prepare(
          `SELECT p.parent_summary_id, p.child_summary_id, p.ordinal
           FROM summary_parents p
           JOIN summaries s ON s.id = p.parent_summary_id
           WHERE s.thread_id = ?`
        )
        .all(threadId)
    : db.prepare(`SELECT parent_summary_id, child_summary_id, ordinal FROM summary_parents LIMIT 400`).all();

  const totalMessages = (
    threadId
      ? db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(token_estimate), 0) AS t FROM messages WHERE thread_id = ?`).get(threadId)
      : db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(token_estimate), 0) AS t FROM messages`).get()
  ) || { c: 0, t: 0 };

  const compactedMessages = (
    threadId
      ? db
          .prepare(`SELECT COUNT(*) AS c FROM messages WHERE thread_id = ? AND compacted_into_summary_id IS NOT NULL`)
          .get(threadId)
      : db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE compacted_into_summary_id IS NOT NULL`).get()
  ) || { c: 0 };

  return {
    summaries,
    edges: parentEdges,
    stats: {
      total_messages: totalMessages.c,
      total_raw_tokens: totalMessages.t,
      compacted_messages: compactedMessages.c,
      summary_nodes: Number(summaryStats.c || summaries.length),
      max_depth: Number(summaryStats.md || 0),
    },
  };
}

// ============================================================================
// Letta Core Memory Blocks
// ============================================================================

export function listCoreBlocks() {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM core_memory_blocks ORDER BY rowid ASC`)
    .all()
    .map((b) => ({
      ...b,
      editable_by_agent: Boolean(b.editable_by_agent),
      token_estimate: estimateTokens(b.content),
    }));
}

export function updateCoreBlock(blockKey, content, { updatedBy = 'user', mode = 'replace', label, description } = {}) {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = db.prepare(`SELECT * FROM core_memory_blocks WHERE block_key = ?`).get(blockKey);
  const sanitized = redactSecrets(String(content || ''));

  if (!existing) {
    db.prepare(`
      INSERT INTO core_memory_blocks (block_key, label, description, content, char_limit, editable_by_agent, updated_by, updated_at)
      VALUES (?, ?, ?, ?, 2500, 1, ?, ?)
    `).run(blockKey, label || blockKey, description || '自定义核心记忆块', sanitized.slice(0, 2500), updatedBy, now);
  } else {
    const nextContent =
      mode === 'append' && existing.content
        ? `${existing.content.trimEnd()}\n${sanitized}`.slice(0, existing.char_limit)
        : sanitized.slice(0, existing.char_limit);
    db.prepare(`
      UPDATE core_memory_blocks SET
        label = COALESCE(?, label),
        description = COALESCE(?, description),
        content = ?,
        updated_by = ?,
        updated_at = ?
      WHERE block_key = ?
    `).run(label || null, description || null, nextContent, updatedBy, now, blockKey);
  }

  const block = listCoreBlocks().find((b) => b.block_key === blockKey);
  broadcastEvent('core_memory_updated', { block });
  recordCollabEvent({
    event_type: 'core_edit',
    source_thread_id: updatedBy === 'user' ? 'main' : updatedBy,
    entity_id: blockKey,
    summary: `更新 Letta Core Memory <${blockKey}>（${updatedBy}）`,
    payload: { block_key: blockKey, mode, chars: block.content.length },
  });
  syncMarkdownMirror();
  return block;
}

// ============================================================================
// Categorized Shared Long-Term Memory Vault (Graphiti Supersede + Markdown Mirror)
// ============================================================================

function hydrateMemory(row) {
  if (!row) return null;
  return {
    ...row,
    tags: safeJson(row.tags_json, []),
    source_message_ids: safeJson(row.source_message_ids_json, []),
    pinned: Boolean(row.pinned),
  };
}

export function listMemories({ category = null, domain = null, status = 'active', search = '', limit = 120 } = {}) {
  const db = getDb();
  if (search && search.trim()) {
    const hits = lcmGrep(search, { scope: 'memories', category, limit });
    return status === 'all' ? hits.memories : hits.memories.filter((m) => m.status === status);
  }
  const where = [];
  const params = [];
  if (status && status !== 'all') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (category && category !== 'all') {
    where.push(`category = ?`);
    params.push(category);
  }
  if (domain && domain !== 'all') {
    where.push(`domain = ?`);
    params.push(domain);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM memories ${clause} ORDER BY pinned DESC, updated_at DESC LIMIT ?`)
    .all(...params, Math.max(1, Math.min(600, Number(limit) || 120)));
  return rows.map(hydrateMemory);
}

export function getMemory(id) {
  const db = getDb();
  return hydrateMemory(db.prepare(`SELECT * FROM memories WHERE id = ?`).get(id));
}

export function upsertMemory({
  id = null,
  category = 'fact',
  domain = 'general',
  title,
  content,
  tags = [],
  supersedes_id = null,
  confidence = 0.9,
  pinned = false,
  source_thread_id = 'main',
  source_message_ids = [],
  source_summary_id = null,
  created_by = 'agent',
}) {
  const db = getDb();
  const now = new Date().toISOString();
  const validCats = new Set(MEMORY_CATEGORIES.map((c) => c.key));
  const safeCat = validCats.has(category) ? category : 'fact';
  const safeTitle = redactSecrets(String(title || '未命名记忆')).slice(0, 140);
  const safeContent = redactSecrets(String(content || '')).slice(0, 4000);
  const safeDomain = String(domain || 'general').slice(0, 64);
  const safeTags = Array.isArray(tags)
    ? tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10)
    : extractKeywords(`${safeTitle} ${safeContent}`, 5);

  const memId = id || makeId('mem');
  const existing = id ? db.prepare(`SELECT * FROM memories WHERE id = ?`).get(id) : null;

  if (existing) {
    db.prepare(`
      UPDATE memories SET
        category = ?, domain = ?, title = ?, content = ?, tags_json = ?,
        confidence = ?, pinned = ?, updated_at = ?
      WHERE id = ?
    `).run(safeCat, safeDomain, safeTitle, safeContent, JSON.stringify(safeTags), confidence, pinned ? 1 : 0, now, memId);
    db.prepare(`DELETE FROM memories_fts WHERE memory_id = ?`).run(memId);
  } else {
    db.prepare(`
      INSERT INTO memories (
        id, category, domain, title, content, tags_json, status, supersedes_id,
        confidence, pinned, source_thread_id, source_message_ids_json, source_summary_id,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      memId,
      safeCat,
      safeDomain,
      safeTitle,
      safeContent,
      JSON.stringify(safeTags),
      supersedes_id || null,
      confidence,
      pinned ? 1 : 0,
      source_thread_id,
      JSON.stringify(Array.isArray(source_message_ids) ? source_message_ids : []),
      source_summary_id || null,
      created_by,
      now,
      now
    );
  }

  db.prepare(`INSERT INTO memories_fts (memory_id, category, domain, status, tokens) VALUES (?, ?, ?, 'active', ?)`).run(
    memId,
    safeCat,
    safeDomain,
    tokenizeForIndex(`${safeTitle} ${safeContent} ${safeTags.join(' ')} ${safeDomain}`)
  );

  // Sync compact bilingual semantic vector for hybrid BM25 + vector recall
  try {
    upsertEntityVectorSync('memory', memId, `${safeTitle} ${safeDomain} ${safeCat} ${safeTags.join(' ')} ${safeContent}`, db);
  } catch {
    // non-fatal
  }

  // Graphiti / Letta conflict superseding
  if (supersedes_id && supersedes_id !== memId) {
    const oldMem = db.prepare(`SELECT id, title FROM memories WHERE id = ?`).get(supersedes_id);
    if (oldMem) {
      db.prepare(`UPDATE memories SET status = 'superseded', superseded_by_id = ?, updated_at = ? WHERE id = ?`).run(
        memId,
        now,
        supersedes_id
      );
      db.prepare(`UPDATE memories_fts SET status = 'superseded' WHERE memory_id = ?`).run(supersedes_id);
      try {
        deleteEntityVector('memory', supersedes_id, db);
      } catch {
        // ignore
      }
      recordCollabEvent({
        event_type: 'memory_supersede',
        source_thread_id,
        entity_id: memId,
        summary: `记忆冲突取代：「${safeTitle}」取代旧结论「${oldMem.title}」`,
        payload: { new_id: memId, supersedes_id },
      });
    }
  }

  const mem = getMemory(memId);
  broadcastEvent('memory_upserted', { memory: mem });
  recordCollabEvent({
    event_type: 'memory_upsert',
    source_thread_id,
    entity_id: memId,
    summary: `写入共享记忆 [${safeCat}]：${safeTitle}`,
    payload: { category: safeCat, domain: safeDomain, supersedes_id },
  });
  syncMarkdownMirror();
  return mem;
}

export function archiveMemory(memoryId, status = 'archived') {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`UPDATE memories SET status = ?, updated_at = ? WHERE id = ?`).run(status, now, memoryId);
  db.prepare(`UPDATE memories_fts SET status = ? WHERE memory_id = ?`).run(status, memoryId);
  try {
    if (status !== 'active') deleteEntityVector('memory', memoryId, db);
  } catch {
    // ignore
  }
  const mem = getMemory(memoryId);
  broadcastEvent('memory_updated', { memory: mem });
  syncMarkdownMirror();
  return mem;
}

export function toggleMemoryPin(memoryId) {
  const db = getDb();
  const cur = db.prepare(`SELECT pinned FROM memories WHERE id = ?`).get(memoryId);
  if (!cur) return null;
  const next = cur.pinned ? 0 : 1;
  db.prepare(`UPDATE memories SET pinned = ?, updated_at = ? WHERE id = ?`).run(next, new Date().toISOString(), memoryId);
  const mem = getMemory(memoryId);
  broadcastEvent('memory_updated', { memory: mem });
  syncMarkdownMirror();
  return mem;
}

// ============================================================================
// Human-Readable Markdown Mirror (MEMORY.md + topics/<category>.md)
// ============================================================================

export function syncMarkdownMirror() {
  try {
    fs.mkdirSync(path.join(MEMORY_MIRROR_DIR, 'topics'), { recursive: true });
    const coreBlocks = listCoreBlocks();
    const activeMemories = listMemories({ status: 'active', limit: 300 });
    const allThreads = listThreads({ includeArchived: true });
    const subThreads = allThreads.filter((t) => t.kind === 'sub' && t.status !== 'archived');
    const archivedCount = allThreads.filter((t) => t.kind === 'sub' && t.status === 'archived').length;
    const now = new Date().toISOString();

    const lines = [
      `# Corda Shared Memory Index (MEMORY.md)`,
      `> Updated: ${now} · Active Memories: ${activeMemories.length} · Active Sub-Threads: ${subThreads.length}${archivedCount > 0 ? ` · Archived Imported Threads: ${archivedCount}` : ''}`,
      '',
      '## 1. Letta Core Memory Summary',
    ];
    for (const b of coreBlocks) {
      const firstLine = (b.content || '').split('\n')[0] || '';
      lines.push(`- **<${b.block_key}>** (${b.label}): ${firstLine.slice(0, 120)}`);
    }

    lines.push('', '## 2. Active Categorized Sub-Threads');
    if (subThreads.length === 0) {
      lines.push('- (暂无活跃子对话)');
    } else {
      for (const t of subThreads.slice(0, 16)) {
        lines.push(`- \`${t.id}\` [${t.category}/${t.status}/${t.priority}] **${t.title}** (${t.provider}:${t.model})${t.fold_summary ? ` — ${t.fold_summary.replace(/\s+/g, ' ').slice(0, 90)}` : ''}`);
      }
    }

    lines.push('', '## 3. Categorized Shared Memory Index (Layer 1)');
    const byCat = new Map();
    for (const m of activeMemories) {
      if (!byCat.has(m.category)) byCat.set(m.category, []);
      byCat.get(m.category).push(m);
    }

    for (const catMeta of MEMORY_CATEGORIES) {
      const items = byCat.get(catMeta.key) || [];
      if (items.length === 0) {
        // When the last memory leaves a category, clear only our generated mirror.
        const file = path.join(MEMORY_MIRROR_DIR, 'topics', `${catMeta.key}.md`);
        if (fs.existsSync(file) && fs.lstatSync(file).isFile() &&
            !getDb().prepare("SELECT 1 FROM memories WHERE category=? AND status='active' LIMIT 1").get(catMeta.key)) {
          const prefix = `# ${catMeta.label} (${catMeta.key})\n> Auto-synced: `;
          const old = fs.readFileSync(file, 'utf8');
          if (old.startsWith(prefix) && old.includes('\n## ')) fs.writeFileSync(file, prefix + now + '\n');
        }
        continue;
      }
      lines.push(`### ${catMeta.label} (\`${catMeta.key}\`)`);
      for (const m of items.slice(0, 15)) {
        lines.push(`- \`${m.id}\` ${m.pinned ? '📌 ' : ''}**${m.title}** [${m.domain}] (${m.tags.slice(0, 4).join(', ')})`);
      }

      // Write topic file
      const topicLines = [`# ${catMeta.label} (${catMeta.key})`, `> Auto-synced: ${now}`, ''];
      for (const m of items) {
        topicLines.push(
          `## ${m.title}`,
          `- ID: \`${m.id}\` | Domain: \`${m.domain}\` | Source: \`${m.source_thread_id || 'main'}\` | Updated: ${m.updated_at}`,
          m.supersedes_id ? `- Supersedes: \`${m.supersedes_id}\`` : '',
          '',
          m.content,
          ''
        );
      }
      fs.writeFileSync(path.join(MEMORY_MIRROR_DIR, 'topics', `${catMeta.key}.md`), topicLines.filter((l) => l !== undefined).join('\n'));
    }

    fs.writeFileSync(path.join(MEMORY_MIRROR_DIR, 'MEMORY.md'), lines.join('\n'));
  } catch {
    // Non-fatal mirror write failure
  }
}

export function readMemoryMarkdown() {
  const filePath = path.join(MEMORY_MIRROR_DIR, 'MEMORY.md');
  if (!fs.existsSync(filePath)) syncMarkdownMirror();
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

// ============================================================================
// Working Context Assembly & Context Vial Telemetry
// ============================================================================

export function assembleWorkingContext(threadId) {
  const db = getDb();
  const settings = getSettings(db);
  const thread = getThread(threadId);
  if (!thread) return null;

  const coreBlocks = listCoreBlocks();
  const coreMemoryText = coreBlocks
    .map((b) => `<core_block key="${b.block_key}" label="${b.label}">\n${b.content}\n</core_block>`)
    .join('\n\n');

  const categories = listCategories();
  const catMap = new Map(categories.map((c) => [c.slug, c]));

  const activeMemories = listMemories({ status: 'active', limit: 28 });
  const sharedIndexText = activeMemories
    .map((m) => {
      const domName = catMap.get(m.domain)?.name || m.domain;
      const srcTag = m.source_thread_id && m.source_thread_id !== 'main' ? `|src:${m.source_thread_id}` : '';
      return `- [${m.id}|${m.category}|域:${domName}(${m.domain})${srcTag}] ${m.title}: ${m.content.replace(/\s+/g, ' ').slice(0, 150)}`;
    })
    .join('\n');

  const allSubThreads = listThreads({ includeArchived: true }).filter((t) => t.kind === 'sub');
  const activeSubThreads = allSubThreads.filter((t) => t.status !== 'archived');
  const archivedSubCount = allSubThreads.length - activeSubThreads.length;
  const visibleRoster = activeSubThreads.slice(0, 24);
  const rosterLines = visibleRoster.map((t) => {
    const catName = catMap.get(t.category)?.name || t.category;
    const tagsTxt = t.tags?.length ? ` #${t.tags.slice(0, 3).join(' #')}` : '';
    return `- [${t.id}] (分类:${catName}/${t.category} | ${t.status} | ${t.priority} | ${t.provider}:${t.model}) ${t.title}${tagsTxt}${t.fold_summary ? ` | 成果摘要: ${t.fold_summary.replace(/\s+/g, ' ').slice(0, 100)}` : ''}`;
  });
  if (activeSubThreads.length > visibleRoster.length || archivedSubCount > 0) {
    const catTotals = new Map();
    for (const t of allSubThreads) {
      catTotals.set(t.category, (catTotals.get(t.category) || 0) + 1);
    }
    const dist = [...catTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([slug, c]) => `${catMap.get(slug)?.name || slug}:${c}`)
      .join('、');
    rosterLines.push(
      `- [历史归档索引] 全库共 ${allSubThreads.length} 个分类子对话（展示最近 ${visibleRoster.length} 个，另有 ${activeSubThreads.length - visibleRoster.length} 个活跃 + ${archivedSubCount} 个历史归档；分布：${dist}）。可用 lcm_grep / read_thread_context 无损检索任意历史对话。`
    );
  }
  const subthreadsRosterText = rosterLines.join('\n');

  // Top-level (frontier) un-parented DAG summaries for this thread
  const frontierSummaries = db
    .prepare(
      `SELECT s.* FROM summaries s
       WHERE s.thread_id = ?
         AND NOT EXISTS (SELECT 1 FROM summary_parents p WHERE p.child_summary_id = s.id)
       ORDER BY s.earliest_at ASC`
    )
    .all(threadId);

  const dagFrontierText = frontierSummaries
    .map(
      (s) =>
        `<lcm_summary id="${s.id}" depth="${s.depth}" covers_tokens="${s.source_token_total}">\n标题: ${s.title}\n${s.content}\n</lcm_summary>`
    )
    .join('\n\n');

  // Fresh tail: uncompacted messages (plus recent few if all compacted)
  const freshTail = db
    .prepare(
      `SELECT * FROM messages
       WHERE thread_id = ? AND compacted_into_summary_id IS NULL
       ORDER BY seq ASC`
    )
    .all(threadId)
    .map((m) => ({ ...m, meta: safeJson(m.meta_json, {}) }));

  const rawHistoryStats = db
    .prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(token_estimate), 0) AS tokens FROM messages WHERE thread_id = ?`)
    .get(threadId) || { count: 0, tokens: 0 };

  const coreTokens = estimateTokens(coreMemoryText);
  const sharedIndexTokens = estimateTokens(sharedIndexText);
  const rosterTokens = thread.kind === 'main' ? estimateTokens(subthreadsRosterText) : 0;
  const dagTokens = estimateTokens(dagFrontierText);
  const tailTokens = freshTail.reduce((acc, m) => acc + (m.token_estimate || estimateTokens(m.content)), 0);
  const activeTokens = coreTokens + sharedIndexTokens + rosterTokens + dagTokens + tailTokens;
  const rawHistoryTokens = Number(rawHistoryStats.tokens || 0);
  const budgetTokens = settings.lcm.contextBudgetTokens || 32000;
  const savedTokens = Math.max(0, rawHistoryTokens - (dagTokens + tailTokens));
  const compressionPct =
    rawHistoryTokens > 0 && frontierSummaries.length > 0
      ? Math.max(0, Math.min(99, Math.round((savedTokens / rawHistoryTokens) * 100)))
      : 0;

  return {
    thread,
    coreMemoryText,
    sharedIndexText,
    subthreadsRosterText,
    frontierSummaries: frontierSummaries.map((s) => ({ ...s, keywords: safeJson(s.keywords_json, []) })),
    dagFrontierText,
    freshTail,
    metrics: {
      budgetTokens,
      activeTokens,
      fillRatio: Math.min(1, activeTokens / budgetTokens),
      coreTokens,
      sharedIndexTokens,
      rosterTokens,
      dagTokens,
      tailTokens,
      rawHistoryTokens,
      rawMessageCount: Number(rawHistoryStats.count || 0),
      frontierSummaryCount: frontierSummaries.length,
      savedTokens,
      compressionPct,
    },
  };
}

// ============================================================================
// Turn-Level Checkpoints, Thread Forking & Lossless Rewind (OpenCode / Cline / LangGraph)
// ============================================================================

export function createThreadCheckpoint(
  threadId,
  { messageId, messageSeq, label = '', gitCommit = '', meta = {} } = {}
) {
  const db = getDb();
  const id = makeId('cp');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO thread_checkpoints (id, thread_id, message_id, message_seq, label, git_commit, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    threadId,
    String(messageId || ''),
    Number(messageSeq || 0),
    String(label || '').slice(0, 140),
    String(gitCommit || ''),
    JSON.stringify(meta || {}),
    now
  );
  return {
    id,
    thread_id: threadId,
    message_id: String(messageId || ''),
    message_seq: Number(messageSeq || 0),
    label: String(label || ''),
    git_commit: String(gitCommit || ''),
    meta: meta || {},
    created_at: now,
  };
}

export function listThreadCheckpoints(threadId, { limit = 40 } = {}) {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM thread_checkpoints WHERE thread_id = ? ORDER BY message_seq DESC, created_at DESC LIMIT ?`)
    .all(threadId, Math.max(1, Math.min(100, Number(limit) || 40)))
    .map((r) => ({ ...r, meta: safeJson(r.meta_json, {}) }));
}

/**
 * Fork any thread (Main or Sub) at a chosen message into a brand-new sibling Sub-Thread,
 * cloning all verbatim history up to `fromMessageId` without mutating the source thread.
 */
export function forkThread(sourceThreadId, { fromMessageId = null, title = '' } = {}) {
  const db = getDb();
  const src = getThread(sourceThreadId);
  if (!src) throw new Error(`源对话不存在：${sourceThreadId}`);

  let maxSeq = Infinity;
  let pivotMsg = null;
  if (fromMessageId) {
    pivotMsg = db
      .prepare(`SELECT id, seq FROM messages WHERE thread_id = ? AND id = ?`)
      .get(sourceThreadId, fromMessageId);
    if (!pivotMsg) throw new Error(`未找到分叉锚点消息：${fromMessageId}`);
    maxSeq = Number(pivotMsg.seq);
  }

  const rows = db
    .prepare(
      `SELECT role, content, thinking, meta_json, created_at
       FROM messages
       WHERE thread_id = ? AND seq <= ?
       ORDER BY seq ASC`
    )
    .all(sourceThreadId, Number.isFinite(maxSeq) ? maxSeq : 1_000_000_000);

  const forkTitle =
    String(title || '').trim() ||
    `${src.title.slice(0, 32)} · 分支${pivotMsg ? ` #${pivotMsg.seq}` : ''}`;

  const forked = createSubThread({
    title: forkTitle,
    goal: src.goal || `从「${src.title}」分叉探索新方案`,
    category: src.category || 'general',
    priority: src.priority || 'P1',
    tags: [...new Set([...(src.tags || []), '分支探索'])].slice(0, 8),
    provider: src.provider,
    model: src.model,
    effort: src.effort,
    parent_thread_id: src.id,
    working_dir: src.base_repo_dir || src.working_dir || process.cwd(),
    status: 'idle',
    forked_from_thread_id: src.id,
    forked_from_message_id: pivotMsg?.id || (rows.length > 0 ? String(rows.length) : ''),
  });

  for (const r of rows) {
    const meta = safeJson(r.meta_json, {});
    appendMessage(forked.id, {
      role: r.role,
      content: r.content,
      thinking: r.thinking || '',
      meta: { ...meta, cloned_from_thread: src.id },
    });
  }

  recordCollabEvent({
    event_type: 'thread_fork',
    source_thread_id: src.id,
    target_thread_id: forked.id,
    entity_id: forked.id,
    summary: `对话分叉：从「${src.title}」${pivotMsg ? `#${pivotMsg.seq}` : '末尾'} 创建分支「${forked.title}」（克隆 ${rows.length} 条记录）`,
    payload: { source_thread_id: src.id, from_message_id: pivotMsg?.id || null, cloned_messages: rows.length },
  });

  return { thread: getThread(forked.id), cloned_messages: rows.length };
}

/**
 * Lossless Rewind: preserves any messages after `toMessageId` inside an immutable checkpoint
 * snapshot record (so nothing is ever permanently destroyed) while cleanly rewinding the active
 * thread timeline back to `toMessageId` and resetting `external_session_id` so the next LLM turn
 * continues cleanly from the exact rewound point.
 */
export function rewindThreadToMessage(threadId, toMessageId) {
  const db = getDb();
  const thread = getThread(threadId);
  if (!thread) throw new Error(`对话不存在：${threadId}`);

  const pivot = db
    .prepare(`SELECT id, seq FROM messages WHERE thread_id = ? AND id = ?`)
    .get(threadId, toMessageId);
  if (!pivot) throw new Error(`未找到回溯锚点消息：${toMessageId}`);

  const archivedMemories = [];
  const { trimmed, cp } = atomicWrite(() => {
    const rows = db.prepare(`SELECT * FROM messages WHERE thread_id = ? AND seq > ? ORDER BY seq`)
      .all(threadId, pivot.seq);
    if (!rows.length) return { trimmed: rows, cp: null };

    const removed = new Set(rows.map(m => m.id));
    // Invalidate only summaries touching the removed tail, including all ancestors.
    const invalid = db.prepare(`
      WITH RECURSIVE affected(id) AS (
        SELECT sm.summary_id FROM summary_messages sm JOIN messages m ON sm.message_id = m.id
        WHERE m.thread_id = ? AND m.seq > ?
        UNION
        SELECT p.parent_summary_id FROM summary_parents p JOIN affected a ON p.child_summary_id = a.id
      ) SELECT id FROM affected`).all(threadId, pivot.seq);
    const summaryIds = new Set(invalid.map(s => s.id));
    for (const row of db.prepare(`SELECT id, source_summary_id, source_message_ids_json
        FROM memories WHERE status = 'active' AND source_thread_id = ?`).all(threadId)) {
      const sources = safeJson(row.source_message_ids_json, []);
      if (summaryIds.has(row.source_summary_id) || (Array.isArray(sources) && sources.some(id => removed.has(id)))) {
        archivedMemories.push(row.id);
        db.prepare("UPDATE memories SET status='archived' WHERE id=?").run(row.id);
        db.prepare("UPDATE memories_fts SET status='archived' WHERE memory_id=?").run(row.id);
      }
    }
    const checkpoint = createThreadCheckpoint(threadId, {
      messageId: pivot.id, messageSeq: pivot.seq,
      label: `回溯快照（保留被撤回的 ${rows.length} 条消息）`,
      meta: {
        kind: 'rewind_backup',
        archived_messages: rows.map(({meta_json, ...m}) => ({...m, meta: safeJson(meta_json, {})})),
        archived_memory_ids: archivedMemories,
        previous_fold_summary: thread.fold_summary,
      },
    });
    const clearLink = db.prepare('UPDATE messages SET compacted_into_summary_id=NULL WHERE thread_id=? AND compacted_into_summary_id=?');
    const delSummaryFts = db.prepare('DELETE FROM summaries_fts WHERE summary_id=?');
    const delSummary = db.prepare('DELETE FROM summaries WHERE id=? AND thread_id=?');
    for (const id of summaryIds) {
      clearLink.run(threadId, id);
      delSummaryFts.run(id);
      delSummary.run(id, threadId);
    }
    db.prepare(`DELETE FROM messages_fts WHERE thread_id=? AND msg_id IN
      (SELECT id FROM messages WHERE thread_id=? AND seq>?)`).run(threadId, threadId, pivot.seq);
    withdrawExecutions(db, threadId, pivot.seq);
    db.prepare('DELETE FROM messages WHERE thread_id=? AND seq>?').run(threadId, pivot.seq);
    updateThread(threadId, { external_session_id: '', fold_summary: '', status: 'idle', touchActivity: true });
    return { trimmed: rows, cp: checkpoint };
  });
  if (!cp) return { thread, rewound_count: 0, checkpoint: null };
  for (const id of archivedMemories) broadcastEvent('memory_updated', { memory: getMemory(id) });
  syncMarkdownMirror();
  if (trimmed.some(m => m.compacted_into_summary_id)) broadcastEvent('dag_updated', { thread_id: threadId });

  recordCollabEvent({
    event_type: 'thread_rewind',
    source_thread_id: threadId,
    target_thread_id: threadId,
    entity_id: cp.id,
    summary: `检查点回溯：「${thread.title}」已回溯至消息 #${pivot.seq}（无损归档 ${trimmed.length} 条后续消息至 ${cp.id}）`,
    payload: { to_message_id: pivot.id, to_seq: pivot.seq, rewound_count: trimmed.length, checkpoint_id: cp.id },
  });

  broadcastEvent('thread_rewound', {
    thread_id: threadId,
    to_message_id: pivot.id,
    rewound_count: trimmed.length,
    checkpoint: { id: cp.id, message_seq: cp.message_seq, label: cp.label },
  });

  return { thread: getThread(threadId), rewound_count: trimmed.length, checkpoint: cp };
}

/**
 * Semantic near-duplicate memory detector (for Sleep-Time deduplication & superseding).
 */
export function findNearDuplicateMemory(title, content, { domain = null, minSimilarity = 0.86 } = {}) {
  const hits = vectorSearchMemories(`${title} ${content}`, { limit: 6, minScore: minSimilarity });
  const filtered = domain ? hits.filter((h) => h.row.domain === domain) : hits;
  const top = filtered[0] || hits[0];
  if (!top || top.similarity < minSimilarity) return null;
  return { memory: hydrateMemory(top.row), similarity: top.similarity };
}
