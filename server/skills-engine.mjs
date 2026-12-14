/**
 * PrismClaw Native Local Skills Engine
 *
 * Scans, deduplicates (via symlink realpath), caches, and progressively discloses
 * ALL local skills installed on the user's machine across:
 *   1. Google Antigravity User Skills     (~/.gemini/config/skills)
 *   2. Google Antigravity Plugin Skills   (~/.gemini/config/plugins/<plugin>/skills)
 *   3. Google Antigravity Builtin Skills  (~/.gemini/antigravity/builtin/skills)
 *   4. OpenAI Codex / Shared Agent Skills (~/.agents/skills)
 *   5. OpenAI Codex Dedicated Skills      (~/.codex/skills, including .system/*)
 *
 * Zero destructive mutations to host skill directories — all enable/pin overrides
 * persist safely inside PrismClaw's SQLite `settings.skills`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, getDb, getSettings, updateSettingSection } from './db.mjs';
import { broadcastEvent, recordCollabEvent, safeJson } from './events.mjs';

const HOME = os.homedir();

export const SKILL_ROOT_SPECS = [
  {
    id: 'antigravity',
    label: 'Antigravity 自定义',
    shortLabel: 'AGY',
    color: '#2563EB',
    dir: path.join(HOME, '.gemini', 'config', 'skills'),
    mode: 'direct',
  },
  {
    id: 'codex',
    label: 'Codex 技能库',
    shortLabel: 'Codex',
    color: '#059669',
    dir: path.join(HOME, '.codex', 'skills'),
    mode: 'codex', // scans direct + .system/*
  },
  {
    id: 'agents',
    label: 'Agents 通用技能',
    shortLabel: 'Agents',
    color: '#7C3AED',
    dir: path.join(HOME, '.agents', 'skills'),
    mode: 'direct',
  },
  {
    id: 'antigravity_plugin',
    label: 'Antigravity 插件技能',
    shortLabel: 'Plugin',
    color: '#D97706',
    dir: path.join(HOME, '.gemini', 'config', 'plugins'),
    mode: 'plugins', // scans <plugin>/skills/<skill>
  },
  {
    id: 'antigravity_builtin',
    label: 'Antigravity 内置技能',
    shortLabel: 'Builtin',
    color: '#64748B',
    dir: path.join(HOME, '.gemini', 'antigravity', 'builtin', 'skills'),
    mode: 'direct',
  },
];

let catalogCache = null;
let catalogScannedAt = 0;

function parseSkillFrontmatter(raw) {
  const text = String(raw || '');
  const out = { name: '', description: '', body: text };
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!fmMatch) {
    return out;
  }
  const yamlBlock = fmMatch[1];
  out.body = fmMatch[2] || '';

  const lines = yamlBlock.split(/\r?\n/);
  let currentKey = '';
  let multilineBuf = [];

  const flushMulti = () => {
    if (currentKey && multilineBuf.length > 0) {
      const joined = multilineBuf.join(' ').replace(/\s+/g, ' ').trim();
      if (currentKey === 'name' && !out.name) out.name = joined;
      if (currentKey === 'description' && !out.description) out.description = joined;
    }
    currentKey = '';
    multilineBuf = [];
  };

  for (const line of lines) {
    if (/^\s+/.test(line) && currentKey) {
      multilineBuf.push(line.trim());
      continue;
    }
    flushMulti();
    const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let val = kv[2].trim();
    if (val === '|' || val === '>' || val === '|-' || val === '>-') {
      currentKey = key;
      multilineBuf = [];
      continue;
    }
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key === 'name') out.name = val;
    if (key === 'description') out.description = val;
  }
  flushMulti();
  return out;
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isDirOrSymlinkToDir(fullPath) {
  try {
    return fs.statSync(fullPath).isDirectory();
  } catch {
    return false;
  }
}

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function collectSkillFoldersFromRoot(spec) {
  const hits = [];
  if (!fs.existsSync(spec.dir)) return hits;

  const inspectSkillDir = (skillDir, pluginName = null) => {
    const skillMd = path.join(skillDir, 'SKILL.md');
    if (!fs.existsSync(skillMd)) return;
    hits.push({
      skillDir,
      skillMd,
      folderName: path.basename(skillDir),
      source: spec.id,
      sourceLabel: pluginName ? `${spec.shortLabel}:${pluginName}` : spec.shortLabel,
      pluginName,
    });
  };

  if (spec.mode === 'direct') {
    for (const ent of safeReaddir(spec.dir)) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(spec.dir, ent.name);
      if (isDirOrSymlinkToDir(full)) inspectSkillDir(full);
    }
  } else if (spec.mode === 'codex') {
    for (const ent of safeReaddir(spec.dir)) {
      const full = path.join(spec.dir, ent.name);
      if (!isDirOrSymlinkToDir(full)) continue;
      if (ent.name === '.system') {
        for (const sub of safeReaddir(full)) {
          if (sub.name.startsWith('.')) continue;
          const subFull = path.join(full, sub.name);
          if (isDirOrSymlinkToDir(subFull)) inspectSkillDir(subFull, 'system');
        }
      } else if (!ent.name.startsWith('.')) {
        inspectSkillDir(full);
      }
    }
  } else if (spec.mode === 'plugins') {
    for (const plugEnt of safeReaddir(spec.dir)) {
      if (plugEnt.name.startsWith('.')) continue;
      const plugSkillsDir = path.join(spec.dir, plugEnt.name, 'skills');
      if (!isDirOrSymlinkToDir(plugSkillsDir)) continue;
      for (const skEnt of safeReaddir(plugSkillsDir)) {
        if (skEnt.name.startsWith('.')) continue;
        const skFull = path.join(plugSkillsDir, skEnt.name);
        if (isDirOrSymlinkToDir(skFull)) inspectSkillDir(skFull, plugEnt.name);
      }
    }
  }

  return hits;
}

function scanAllLocalSkills() {
  const byRealPath = new Map();
  const bySlug = new Map();
  const rootStats = [];

  for (const spec of SKILL_ROOT_SPECS) {
    const exists = fs.existsSync(spec.dir);
    const hits = collectSkillFoldersFromRoot(spec);
    rootStats.push({
      id: spec.id,
      label: spec.label,
      short_label: spec.shortLabel,
      color: spec.color,
      dir: spec.dir,
      exists,
      count: hits.length,
    });

    for (const h of hits) {
      const realMd = safeRealpath(h.skillMd);
      const realDir = path.dirname(realMd);
      let existing = byRealPath.get(realMd);

      let raw = '';
      let stat = null;
      if (!existing) {
        try {
          raw = fs.readFileSync(h.skillMd, 'utf8');
          stat = fs.statSync(h.skillMd);
        } catch {
          continue;
        }
        const fm = parseSkillFrontmatter(raw);
        const name = (fm.name || h.folderName).trim();
        const slug = name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, '-');
        const fallbackDesc = fm.body
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, '').trim())
          .find((l) => l.length > 8);
        const description = (fm.description || fallbackDesc || `${name} 本地技能规范`).slice(0, 380);

        // If another directory has a copied identical-named skill, merge sources unless plugin-scoped
        if (bySlug.has(slug) && !h.pluginName) {
          existing = bySlug.get(slug);
        } else {
          const companionDirs = ['scripts', 'references', 'resources', 'examples'].filter((sub) =>
            isDirOrSymlinkToDir(path.join(realDir, sub))
          );
          const id = h.pluginName && bySlug.has(slug) ? `${h.pluginName}:${slug}` : slug;
          existing = {
            id,
            name,
            slug,
            description,
            path: h.skillMd,
            real_path: realMd,
            dir: realDir,
            sources: [],
            source_labels: [],
            paths: [],
            plugin_name: h.pluginName || null,
            companions: companionDirs,
            char_count: raw.length,
            updated_at: stat ? stat.mtime.toISOString() : new Date().toISOString(),
          };
          byRealPath.set(realMd, existing);
          if (!bySlug.has(slug)) bySlug.set(slug, existing);
        }
      }

      if (!existing.sources.includes(h.source)) existing.sources.push(h.source);
      if (!existing.source_labels.includes(h.sourceLabel)) existing.source_labels.push(h.sourceLabel);
      if (!existing.paths.includes(h.skillMd)) existing.paths.push(h.skillMd);
    }
  }

  const skills = [...new Set(byRealPath.values())].sort((a, b) => {
    const rank = (s) =>
      s.sources.includes('antigravity') || s.sources.includes('codex')
        ? 0
        : s.sources.includes('agents')
          ? 1
          : s.sources.includes('antigravity_plugin')
            ? 2
            : 3;
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });

  catalogCache = {
    scanned_at: new Date().toISOString(),
    roots: rootStats,
    skills,
  };
  catalogScannedAt = Date.now();
  return catalogCache;
}

export function getSkillsCatalog({ forceRefresh = false } = {}) {
  if (forceRefresh || !catalogCache || Date.now() - catalogScannedAt > 60000) {
    scanAllLocalSkills();
  }
  const settings = getSettings();
  const disabledSet = new Set(settings.skills?.disabledSkillIds || []);
  const pinnedSet = new Set(settings.skills?.pinnedSkillIds || []);

  const skills = catalogCache.skills.map((s) => ({
    ...s,
    enabled: !disabledSet.has(s.id),
    pinned: pinnedSet.has(s.id),
  }));

  return {
    scanned_at: catalogCache.scanned_at,
    roots: catalogCache.roots,
    total: skills.length,
    enabled_count: skills.filter((s) => s.enabled).length,
    pinned_count: skills.filter((s) => s.pinned).length,
    auto_inject_matched: settings.skills?.autoInjectMatched !== false,
    skills,
  };
}

export function refreshSkillsCatalog() {
  const data = getSkillsCatalog({ forceRefresh: true });
  broadcastEvent('skills_updated', {
    total: data.total,
    enabled_count: data.enabled_count,
    scanned_at: data.scanned_at,
  });
  recordCollabEvent({
    event_type: 'skill_sync',
    source_thread_id: 'main',
    summary: `已同步本机 Skills 技能库：共发现 ${data.total} 个去重技能（Antigravity + Codex + Agents + Plugins）`,
    payload: { total: data.total, roots: data.roots.map((r) => ({ id: r.id, count: r.count })) },
  });
  return data;
}

export function getSkillDetail(skillIdOrName) {
  const cat = getSkillsCatalog();
  const key = String(skillIdOrName || '').trim().toLowerCase();
  const hit = cat.skills.find(
    (s) => s.id.toLowerCase() === key || s.name.toLowerCase() === key || s.slug.toLowerCase() === key
  );
  if (!hit) return null;

  let content = '';
  try {
    content = fs.readFileSync(hit.real_path || hit.path, 'utf8');
  } catch {
    content = '(无法读取 SKILL.md 文件)';
  }

  const files = [];
  for (const sub of hit.companions || []) {
    const subDir = path.join(hit.dir, sub);
    for (const ent of safeReaddir(subDir).slice(0, 20)) {
      files.push(`${sub}/${ent.name}`);
    }
  }

  return {
    ...hit,
    content,
    files,
  };
}

export function updateSkillPreference(skillId, { enabled, pinned } = {}) {
  const cat = getSkillsCatalog();
  const hit = cat.skills.find((s) => s.id === skillId);
  if (!hit) return null;

  const settings = getSettings();
  const disabledSet = new Set(settings.skills?.disabledSkillIds || []);
  const pinnedSet = new Set(settings.skills?.pinnedSkillIds || []);

  if (typeof enabled === 'boolean') {
    if (enabled) disabledSet.delete(skillId);
    else disabledSet.add(skillId);
  }
  if (typeof pinned === 'boolean') {
    if (pinned) pinnedSet.add(skillId);
    else pinnedSet.delete(skillId);
  }

  updateSettingSection('skills', {
    disabledSkillIds: [...disabledSet],
    pinnedSkillIds: [...pinnedSet],
  });

  const next = getSkillsCatalog();
  const updated = next.skills.find((s) => s.id === skillId) || null;
  broadcastEvent('skills_updated', {
    total: next.total,
    enabled_count: next.enabled_count,
    updated_skill: updated,
  });
  return updated;
}

/**
 * Progressive Disclosure Skill Context Selection for each Orchestrator / Sub-Thread turn:
 *  - Layer 1: Compact index of ALL enabled local skills (Codex + Antigravity + Agents + Plugins)
 *  - Layer 2: Full SKILL.md bodies for:
 *      (a) explicitly mounted skills on this thread (`thread.enabled_skills`)
 *      (b) globally pinned skills (`settings.skills.pinnedSkillIds`)
 *      (c) semantically matched skills mentioned in `userText` (up to `maxAuto`)
 */
export function selectSkillsForTurn({ thread, userText = '', maxAuto = 2 } = {}) {
  const cat = getSkillsCatalog();
  const enabledSkills = cat.skills.filter((s) => s.enabled);

  // Layer 1 compact index (cap to keep token footprint light & clean)
  const indexLines = enabledSkills.map((s) => {
    const srcTag = s.source_labels.slice(0, 2).join('/');
    const shortDesc = s.description.replace(/\s+/g, ' ').slice(0, 96);
    return `- ${s.name} [${srcTag}]: ${shortDesc}`;
  });
  const catalogIndexText = indexLines.join('\n');

  const selectedMap = new Map(); // id -> { skill, reason }
  const threadMounted = Array.isArray(thread?.enabled_skills) ? thread.enabled_skills : [];

  for (const id of threadMounted) {
    const found = enabledSkills.find((s) => s.id === id || s.name === id);
    if (found) selectedMap.set(found.id, { skill: found, reason: '对话已挂载' });
  }
  for (const s of enabledSkills) {
    if (s.pinned && !selectedMap.has(s.id)) {
      selectedMap.set(s.id, { skill: s, reason: '全局置顶' });
    }
  }

  // Automatic high-precision match when user explicitly mentions a skill name or strong trigger tokens
  if (cat.auto_inject_matched && userText && maxAuto > 0) {
    const lowerText = String(userText).toLowerCase();
    const scored = [];
    for (const s of enabledSkills) {
      if (selectedMap.has(s.id)) continue;
      let score = 0;
      const nm = s.name.toLowerCase();
      if (nm.length >= 3 && lowerText.includes(nm)) {
        score += 10;
      } else {
        const parts = nm.split(/[-_]+/).filter((p) => p.length >= 4);
        if (parts.length >= 2 && parts.every((p) => lowerText.includes(p))) {
          score += 6;
        }
      }
      if (score > 0) scored.push({ skill: s, score });
    }
    scored.sort((a, b) => b.score - a.score);
    for (const item of scored.slice(0, maxAuto)) {
      selectedMap.set(item.skill.id, { skill: item.skill, reason: '关键词自动匹配' });
    }
  }

  const activeSkills = [];
  for (const { skill, reason } of selectedMap.values()) {
    let body = '';
    try {
      const raw = fs.readFileSync(skill.real_path || skill.path, 'utf8');
      body = raw.length > 3600 ? `${raw.slice(0, 3600)}\n...(已截断，完整文件路径：${skill.real_path || skill.path})` : raw;
    } catch {
      continue;
    }
    activeSkills.push({
      id: skill.id,
      name: skill.name,
      sources: skill.source_labels,
      reason,
      path: skill.real_path || skill.path,
      content: body,
    });
  }

  return {
    totalEnabled: enabledSkills.length,
    catalogIndexText,
    activeSkills,
  };
}

// ============================================================================
// Hermes-Style Self-Evolving Skill Distillation (Draft -> Review -> Promote)
// ============================================================================

const SKILL_DRAFTS_DIR = path.join(DATA_DIR, 'skill-drafts');

function slugifySkillName(raw) {
  const ascii = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 38);
  if (ascii.length >= 3) return `corda-${ascii}`;
  const hash = crypto.createHash('sha1').update(String(raw || Date.now())).digest('hex').slice(0, 8);
  return `corda-workflow-${hash}`;
}

export function listSkillDrafts({ status = 'all' } = {}) {
  const db = getDb();
  const rows =
    status === 'all'
      ? db.prepare(`SELECT * FROM skill_drafts ORDER BY updated_at DESC LIMIT 60`).all()
      : db.prepare(`SELECT * FROM skill_drafts WHERE status = ? ORDER BY updated_at DESC LIMIT 60`).all(status);
  return rows.map((r) => ({
    ...r,
    source_thread_ids: safeJson(r.source_thread_ids_json, []),
  }));
}

/**
 * Distill a reusable SKILL.md workflow draft from a completed high-signal sub-thread
 * (captures verified toolchain steps, deliverable structure, and pitfalls from Shared Memory).
 * Never touches user's live `~/.gemini/config/skills/` until the user explicitly approves!
 */
export function distillSkillFromThread(threadId) {
  const db = getDb();
  const thread = db.prepare(`SELECT * FROM threads WHERE id = ?`).get(threadId);
  if (!thread) throw new Error(`未找到目标对话：${threadId}`);

  const msgs = db
    .prepare(`SELECT id, seq, role, content, meta_json, created_at FROM messages WHERE thread_id = ? ORDER BY seq ASC`)
    .all(threadId);
  const assistants = msgs.filter((m) => m.role === 'assistant' && m.content.trim().length > 80);
  if (assistants.length === 0) {
    throw new Error('该子对话暂无足够的有效执行记录可供蒸馏技能');
  }

  const toolNames = [];
  const sampleCmds = [];
  for (const a of assistants) {
    const meta = safeJson(a.meta_json, {});
    for (const s of meta.tool_steps || []) {
      if (s?.name && !toolNames.includes(s.name)) toolNames.push(s.name);
      if (s?.command && sampleCmds.length < 6 && !sampleCmds.includes(s.command)) {
        sampleCmds.push(String(s.command).slice(0, 140));
      }
    }
  }

  const relatedMems = db
    .prepare(
      `SELECT category, title, content FROM memories
       WHERE status = 'active' AND (source_thread_id = ? OR domain = ?)
       ORDER BY pinned DESC, updated_at DESC LIMIT 6`
    )
    .all(threadId, thread.category || 'general');

  const pitfalls = relatedMems.filter((m) => m.category === 'pitfall');
  const insights = relatedMems.filter((m) => m.category !== 'pitfall');

  const slug = slugifySkillName(`${thread.category}-${thread.title}`);
  const displayName = `${String(thread.title).slice(0, 32)} · 工作流技能`;
  const description = `从已验证子对话「${thread.title}」自动蒸馏的 ${thread.category || 'general'} 复用流程（含工具链步骤、交付标准与避坑清单）。`;

  const lastAssist = assistants[assistants.length - 1];
  const headings = (lastAssist.content.match(/^#{1,3}\s+.+$/gm) || []).slice(0, 6);
  const keySteps = (lastAssist.content.match(/^\s*(?:\d+\.|[-*])\s+.{8,220}$/gm) || [])
    .map((l) => l.trim().replace(/^\s*(?:\d+\.|[-*])\s+/, ''))
    .slice(0, 6);

  const mdLines = [
    '---',
    `name: ${slug}`,
    `description: ${description}`,
    '---',
    '',
    `# ${displayName}`,
    '',
    '## 适用场景',
    `- 当任务与「${thread.title}」（领域：\`${thread.category || 'general'}\`）同源时自动触发并复用本工作流。`,
    thread.goal ? `- 原始目标参考：${String(thread.goal).replace(/\s+/g, ' ').slice(0, 220)}` : '',
    '',
    '## 已验证执行步骤与工具链',
    toolNames.length > 0 ? `- 关键工具链路：${toolNames.map((t) => `\`${t}\``).join(' → ')}` : '- 结构化检索、规划与验证闭环',
    ...(sampleCmds.length > 0
      ? ['- 典型命令/资产参考：', ...sampleCmds.map((c) => `  - \`${c.replace(/`/g, "'")}\``)]
      : []),
    ...(keySteps.length > 0
      ? ['- 提炼核心操作清单：', ...keySteps.map((s, idx) => `  ${idx + 1}. ${s}`)]
      : []),
    ...(headings.length > 0
      ? ['', '## 推荐交付报告结构', ...headings.map((h) => `- ${h.replace(/^#+\s*/, '')}`)]
      : []),
    '',
    '## 沉淀经验与关键避坑',
    ...(pitfalls.length > 0
      ? pitfalls.map((p) => `- **[避坑] ${p.title}**：${String(p.content).replace(/\s+/g, ' ').slice(0, 200)}`)
      : ['- 最终交付前核验所有生成文件路径可读、非空，且不混入历史参考目录文件。']),
    ...(insights.length > 0
      ? insights.slice(0, 3).map((m) => `- **${m.title}**：${String(m.content).replace(/\s+/g, ' ').slice(0, 200)}`)
      : []),
    '',
    '## 验收标准',
    '- 输出完整、结构化、可直接验收的最终成果；若生成本地可视化文件，明确列出本轮新生成文件的完整绝对路径。',
    '- 严禁调用外部 MCP 记忆工具，统一通过 Corda 原生 `<prism_action type="memory_upsert">` 沉淀新结论。',
    '',
  ].filter((x) => x !== null && x !== undefined);

  const content = mdLines.join('\n');
  const now = new Date().toISOString();
  const existing = db.prepare(`SELECT * FROM skill_drafts WHERE slug = ?`).get(slug);
  let draftId;

  if (existing) {
    draftId = existing.id;
    const prevIds = safeJson(existing.source_thread_ids_json, []);
    const nextIds = [...new Set([...prevIds, threadId])];
    db.prepare(
      `UPDATE skill_drafts SET
        name = ?, description = ?, category = ?, content = ?,
        source_thread_ids_json = ?, evidence_count = ?, status = CASE WHEN status = 'approved' THEN 'approved' ELSE 'draft' END, updated_at = ?
       WHERE id = ?`
    ).run(displayName, description, thread.category || 'general', content, JSON.stringify(nextIds), nextIds.length, now, draftId);
  } else {
    draftId = `skd_${crypto.randomBytes(5).toString('hex')}`;
    db.prepare(
      `INSERT INTO skill_drafts (id, slug, name, description, category, content, source_thread_ids_json, evidence_count, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'draft', ?, ?)`
    ).run(draftId, slug, displayName, description, thread.category || 'general', content, JSON.stringify([threadId]), now, now);
  }

  // Also mirror draft file under data/skill-drafts/<slug>/SKILL.md for easy inspection
  try {
    const dir = path.join(SKILL_DRAFTS_DIR, slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
  } catch {
    // non-fatal
  }

  const saved = db.prepare(`SELECT * FROM skill_drafts WHERE id = ?`).get(draftId);
  const out = { ...saved, source_thread_ids: safeJson(saved.source_thread_ids_json, []) };
  broadcastEvent('skill_drafts_updated', { draft: out });
  recordCollabEvent({
    event_type: 'skill_distill',
    source_thread_id: threadId,
    entity_id: draftId,
    summary: `Hermes 自演进蒸馏技能草稿：「${displayName}」（待审批转正）`,
    payload: { draft_id: draftId, slug, category: thread.category },
  });
  return out;
}

/**
 * Background Sleep-Time pass: discover completed high-signal native sub-threads and distill drafts.
 */
export function distillRecurringSkills({ limit = 2 } = {}) {
  const db = getDb();
  const candidates = db
    .prepare(
      `SELECT t.id, t.title, t.category FROM threads t
       WHERE t.kind = 'sub' AND t.id LIKE 'sub_%' AND t.status = 'done'
       ORDER BY t.updated_at DESC LIMIT 16`
    )
    .all();

  const existingDrafts = listSkillDrafts({ status: 'all' });
  const coveredThreads = new Set(existingDrafts.flatMap((d) => d.source_thread_ids || []));

  const created = [];
  for (const c of candidates) {
    if (created.length >= limit) break;
    if (coveredThreads.has(c.id)) continue;
    const assistCount = db
      .prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE thread_id = ? AND role = 'assistant' AND length(content) >= 240`)
      .get(c.id)?.cnt;
    if (!assistCount || assistCount < 1) continue;
    try {
      const draft = distillSkillFromThread(c.id);
      created.push(draft);
      coveredThreads.add(c.id);
    } catch {
      // skip
    }
  }
  return created;
}

/**
 * Promote a reviewed skill draft into `~/.gemini/config/skills/<slug>/SKILL.md` and refresh the live catalog!
 */
export function approveSkillDraft(draftId, { content = null, name = null, description = null } = {}) {
  const db = getDb();
  const draft = db.prepare(`SELECT * FROM skill_drafts WHERE id = ?`).get(draftId);
  if (!draft) throw new Error(`未找到技能草稿：${draftId}`);

  const finalContent = String(content != null ? content : draft.content);
  const finalName = String(name != null ? name : draft.name);
  const finalDesc = String(description != null ? description : draft.description);
  const targetDir = path.join(HOME, '.gemini', 'config', 'skills', draft.slug);
  const targetFile = path.join(targetDir, 'SKILL.md');

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(targetFile, finalContent, 'utf8');

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE skill_drafts SET name = ?, description = ?, content = ?, status = 'approved', updated_at = ? WHERE id = ?`
  ).run(finalName, finalDesc, finalContent, now, draftId);

  const catalog = refreshSkillsCatalog();
  const updated = db.prepare(`SELECT * FROM skill_drafts WHERE id = ?`).get(draftId);
  const out = { ...updated, source_thread_ids: safeJson(updated.source_thread_ids_json, []), installed_path: targetFile };
  broadcastEvent('skill_drafts_updated', { draft: out });
  recordCollabEvent({
    event_type: 'skill_promote',
    source_thread_id: 'main',
    entity_id: draftId,
    summary: `技能草稿已转正生效：「${finalName}」→ ${targetFile}`,
    payload: { draft_id: draftId, slug: draft.slug, installed_path: targetFile },
  });
  return { draft: out, catalog };
}

export function deleteSkillDraft(draftId) {
  const db = getDb();
  const draft = db.prepare(`SELECT slug FROM skill_drafts WHERE id = ?`).get(draftId);
  db.prepare(`DELETE FROM skill_drafts WHERE id = ?`).run(draftId);
  if (draft?.slug) {
    try {
      fs.rmSync(path.join(SKILL_DRAFTS_DIR, draft.slug), { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
  broadcastEvent('skill_drafts_updated', { deleted_id: draftId });
  return { ok: true, id: draftId };
}
