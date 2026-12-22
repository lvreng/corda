/**
 * Corda Hybrid Local Semantic Vectorizer & Reciprocal Rank Fusion (RRF) Engine.
 * - Zero mandatory external DB/service: stores compact dense vectors directly in SQLite `memory_vectors`.
 * - Tier 1 (optional): Calls user-configured local Ollama / OpenAI-compatible `/embeddings` endpoint.
 * - Tier 2 (always-available built-in offline engine): 256-dim bilingual semantic feature projection
 *   combining CJK character bigrams/unigrams, stemmed English tokens, AND a curated cross-lingual
 *   domain concept synonym bank (e.g., 振荡↔抖动↔oscillation, 机械臂↔URDF↔IK/FK, 隔离↔worktree)
 *   so semantic & synonymous queries reliably hit memories that pure lexical FTS5 would miss!
 */

import crypto from 'node:crypto';
import { getDb, getSettings } from './db.mjs';

const LOCAL_DIM = 256;
const LOCAL_MODEL_ID = 'local-bilingual-concept-256';

// Bilingual concept synonym clusters: any term in a cluster activates the shared canonical concept bucket!
const CONCEPT_CLUSTERS = [
  ['concept_oscillation', ['振荡', '抖动', '震荡', '颤振', '晃动', '发散', 'oscillation', 'jitter', 'chatter', 'vibration', 'ankle', '踝关节', '下肢']],
  ['concept_robotics', ['机械臂', '人形', '机器人', '关节', '运动学', '逆解', '正解', 'urdf', 'mujoco', 'isaac', 'sim2real', 'robotic', 'humanoid', 'kinematics', 'vla', '强化学习', 'ppo', 'rl']],
  ['concept_memory', ['记忆', '上下文', '摘要', '无损', '折叠', '检索', '召回', '索引', 'memory', 'context', 'lcm', 'dag', 'letta', 'compact', 'recall', 'embedding', '向量']],
  ['concept_git_isolation', ['worktree', '工作树', '分支', '隔离', '合并', '回滚', '快照', '检查点', 'checkpoint', 'fork', 'diff', 'git', '冲突', 'branch', 'merge']],
  ['concept_visual_media', ['表情包', '动图', '贴纸', '绘图', '矢量', '预览', '画廊', '透明', '去白边', 'gif', 'png', 'svg', 'sticker', 'animation', 'rsvg', 'pycairo', 'pillow']],
  ['concept_agent_orch', ['主控', '子对话', '多代理', '编排', '派发', '并发', '队列', '依赖', '流水线', '接力', 'orchestrator', 'subagent', 'dispatch', 'pipeline', 'handoff', 'dag', 'swarm']],
  ['concept_security', ['权限', '沙箱', '拦截', '拒绝', '鉴权', '令牌', '安全', '跨站', 'csrf', 'csp', 'sandbox', 'permission', 'denied', 'token', 'mcp', 'auth']],
  ['concept_llm_bench', ['大模型', '榜单', '排行', '开源', '闭源', '协议', '权重', '推理', '多模态', 'llm', 'benchmark', 'leaderboard', 'arena', 'license', 'open-weight', 'quota', '额度']],
  ['concept_frontend_ui', ['黑曜石', '毛玻璃', '动效', '星系', '主题', '深色', '浅色', '渲染', '帧率', 'gpu', 'webgl', 'obsidian', 'frosted', 'glass', 'electron', 'ui', 'css']],
  ['concept_skill_hook', ['技能', '钩子', '质检', '门禁', '校验', '蒸馏', '自演进', 'skill', 'hooks', 'verifier', 'gate', 'distill', 'workflow']],
  ['concept_deploy_ops', ['部署', '实机', '集群', '超算', '服务器', '网络', '代理', 'ssh', 'jetson', 'slurm', 'docker', 'vpn', 'deploy', 'linux', 'nvidia', 'cuda']],
  ['concept_audio_video', ['交响', '编曲', '伴奏', '人声', '音轨', '视频', '剪辑', '声场', 'symphony', 'daw', 'midi', 'audio', 'video', 'tts', '语音']],
];

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function hashText(text) {
  return crypto.createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16);
}

function addHashedFeature(vec, feature, weight = 1.0) {
  const h1 = fnv1a32(feature);
  const h2 = fnv1a32(`#${feature}`);
  const idx1 = h1 % vec.length;
  const idx2 = h2 % vec.length;
  const sign1 = (h1 & 1) === 0 ? 1 : -1;
  const sign2 = (h2 & 1) === 0 ? 1 : -1;
  vec[idx1] += sign1 * weight;
  vec[idx2] += sign2 * (weight * 0.5);
}

function stemEn(word) {
  let w = word.toLowerCase();
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

/**
 * Deterministic 256-dim bilingual semantic feature vector (0ms, zero external dependency).
 */
export function computeLocalSemanticVector(text) {
  const raw = String(text || '').toLowerCase().trim();
  const vec = new Float32Array(LOCAL_DIM);
  if (!raw) return Array.from(vec);

  // 1. High-weight bilingual domain concept triggers
  for (const [conceptId, triggers] of CONCEPT_CLUSTERS) {
    let hits = 0;
    for (const trig of triggers) {
      if (raw.includes(trig)) hits++;
    }
    if (hits > 0) {
      // Sublinear saturation so matching 1-3 synonyms strongly aligns cross-lingual concepts
      const w = 2.6 + Math.min(2.4, Math.log2(hits + 1) * 1.4);
      addHashedFeature(vec, conceptId, w);
      addHashedFeature(vec, `${conceptId}_alt`, w * 0.8);
    }
  }

  // 2. English / alphanumeric tokens (stemmed + char 3-grams for partial matches)
  const enWords = raw.match(/[a-z0-9][a-z0-9._-]{1,32}/g) || [];
  const enSeen = new Map();
  for (const tok of enWords) {
    const st = stemEn(tok);
    const cnt = (enSeen.get(st) || 0) + 1;
    enSeen.set(st, cnt);
    if (cnt <= 4) {
      addHashedFeature(vec, `en:${st}`, 1.25 / Math.sqrt(cnt));
    }
  }

  // 3. CJK bigrams (primary Chinese lexical/semantic unit) + trigrams + light unigrams
  const cjkRuns = raw.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length; i++) {
      addHashedFeature(vec, `c1:${run[i]}`, 0.35);
      if (i + 1 < run.length) {
        addHashedFeature(vec, `c2:${run.slice(i, i + 2)}`, 1.45);
      }
      if (i + 2 < run.length) {
        addHashedFeature(vec, `c3:${run.slice(i, i + 3)}`, 0.9);
      }
    }
  }

  // L2 normalize
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let i = 0; i < vec.length; i++) {
      vec[i] = Math.round((vec[i] / norm) * 10000) / 10000;
    }
  }
  return Array.from(vec);
}

/**
 * Compute vector via optional local OpenAI/Ollama embedding endpoint, seamlessly falling back
 * to the built-in 256-dim bilingual semantic vectorizer.
 */
export async function computeSemanticVector(text, settingsOverride = null) {
  const settings = settingsOverride || getSettings();
  const baseUrl = String(settings?.sleepTime?.embeddingBaseUrl || '').trim().replace(/\/$/, '');
  const embModel = String(settings?.sleepTime?.embeddingModel || '').trim();

  if (baseUrl && embModel) {
    try {
      const apiKey = baseUrl === String(settings?.providers?.openaiCompatBaseUrl || '').trim().replace(/\/$/, '')
        ? String(settings?.providers?.openaiCompatApiKey || '').trim() : '';
      const res = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model: embModel, input: String(text || '').slice(0, 4000) }),
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        const json = await res.json();
        const vec = json?.data?.[0]?.embedding;
        if (Array.isArray(vec) && vec.length >= 32) {
          return { model: embModel, dim: vec.length, vector: vec };
        }
      }
    } catch {
      // Seamless zero-error fallback to built-in local vectorizer
    }
  }

  const vector = computeLocalSemanticVector(text);
  return { model: LOCAL_MODEL_ID, dim: vector.length, vector };
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-9 ? dot / denom : 0;
}

export function upsertEntityVectorSync(entityType, entityId, text, dbOverride = null) {
  const db = dbOverride || getDb();
  const cHash = hashText(text);
  const existing = db
    .prepare(`SELECT content_hash, model FROM memory_vectors WHERE entity_type = ? AND entity_id = ?`)
    .get(entityType, entityId);
  if (existing && existing.content_hash === cHash && existing.model === LOCAL_MODEL_ID) {
    return false;
  }
  const vec = computeLocalSemanticVector(text);
  db.prepare(
    `INSERT INTO memory_vectors (entity_type, entity_id, model, dim, vector_json, content_hash, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(entity_type, entity_id) DO UPDATE SET
       model = excluded.model,
       dim = excluded.dim,
       vector_json = excluded.vector_json,
       content_hash = excluded.content_hash,
       updated_at = excluded.updated_at`
  ).run(entityType, entityId, LOCAL_MODEL_ID, vec.length, JSON.stringify(vec), cHash, new Date().toISOString());
  return true;
}

export function deleteEntityVector(entityType, entityId, dbOverride = null) {
  const db = dbOverride || getDb();
  db.prepare(`DELETE FROM memory_vectors WHERE entity_type = ? AND entity_id = ?`).run(entityType, entityId);
}

// Keep only decoded vectors, never stale memory text or status. Check the current
// active IDs and content hashes on each search, including writes from other processes.
const vectorCaches = new WeakMap();
const MAX_CACHED_VECTORS = 16384;

export function vectorSearchMemories(queryText, { limit = 20, minScore = 0.18, dbOverride = null,
  category = null, domain = null } = {}) {
  const db = dbOverride || getDb();
  const q = computeLocalSemanticVector(queryText);
  const norm = Math.sqrt(q.reduce((v, x) => v + x * x, 0));
  if (!norm || limit <= 0) return [];
  let cache = vectorCaches.get(db);
  if (!cache) {
    cache = new Map();
    vectorCaches.set(db, cache);
  }
  const rows = db.prepare(`SELECT v.entity_id, v.content_hash
    FROM memory_vectors v JOIN memories m ON m.id = v.entity_id
    WHERE v.entity_type='memory' AND v.dim=? AND v.model=? AND m.status='active'
    AND (? IS NULL OR m.category=?) AND (? IS NULL OR m.domain=?)`)
    .all(q.length, LOCAL_MODEL_ID, category, category, domain, domain);
  const missing = rows.filter(r => cache.get(r.entity_id)?.hash !== r.content_hash);
  const available = new Map();
  for (let i = 0; i < missing.length; i += 400) {
    const ids = missing.slice(i, i + 400).map(r => r.entity_id);
    const batch = db.prepare(`SELECT entity_id, content_hash, vector_json FROM memory_vectors
      WHERE entity_type='memory' AND model=? AND entity_id IN (${ids.map(() => '?').join(',')})`).all(LOCAL_MODEL_ID, ...ids);
    for (const r of batch) {
      try {
        const values = JSON.parse(r.vector_json);
        if (!Array.isArray(values) || values.length !== q.length) continue;
        const vec = Float64Array.from(values);
        const length = Math.sqrt(vec.reduce((v, x) => v + x * x, 0));
        if (length > 1e-9) available.set(r.entity_id, { hash: r.content_hash, vec, length });
      } catch {
        // Ignore malformed rows without discarding the other matches.
      }
    }
  }
  const best = [];
  for (const {entity_id: id, content_hash: hash} of rows) {
    const item = available.get(id) || cache.get(id);
    if (!item || item.hash !== hash) continue;
    let dot = 0;
    for (let j = 0; j < q.length; j++) dot += q[j] * item.vec[j];
    const similarity = dot / (norm * item.length);
    if (similarity < minScore || (best.length >= limit && best.at(-1).similarity >= similarity)) continue;
    let pos = best.length;
    while (pos > 0 && best[pos - 1].similarity < similarity) pos--;
    best.splice(pos, 0, { id, similarity });
    if (best.length > limit) best.pop();
  }
  for (const [id, item] of available) cache.set(id, item);
  while (cache.size > MAX_CACHED_VECTORS) cache.delete(cache.keys().next().value);
  const hydrate = db.prepare(`SELECT m.*, t.title AS source_thread_title, t.category AS source_thread_category
    FROM memories m LEFT JOIN threads t ON t.id=m.source_thread_id WHERE m.id=? AND m.status='active'`);
  return best.map(({id, similarity}) => ({row: hydrate.get(id), similarity})).filter(hit => hit.row);
}

/**
 * Reciprocal Rank Fusion (RRF) + Recency / Access / Pin weighting.
 * Merges lexical FTS5 BM25 hits and semantic vector hits cleanly.
 */
export function fuseHybridMemoryResults(bm25Rows, vectorHits, { limit = 20 } = {}) {
  const K = 40;
  const nowMs = Date.now();
  const byId = new Map();

  const ensureEntry = (row) => {
    let e = byId.get(row.id);
    if (!e) {
      e = { row, rrfScore: 0, vectorSim: 0, bm25Rank: null };
      byId.set(row.id, e);
    }
    return e;
  };

  bm25Rows.forEach((row, idx) => {
    const e = ensureEntry(row);
    e.bm25Rank = idx + 1;
    e.rrfScore += 1.15 / (K + idx + 1);
  });

  vectorHits.forEach((hit, idx) => {
    const e = ensureEntry(hit.row);
    e.vectorSim = Math.max(e.vectorSim, hit.similarity);
    e.rrfScore += (1.0 / (K + idx + 1)) * (0.7 + hit.similarity * 0.8);
  });

  const fused = [...byId.values()].map((e) => {
    const ageDays = Math.max(0, (nowMs - Date.parse(e.row.updated_at || e.row.created_at || '')) / 86_400_000);
    const recencyBoost = Number.isFinite(ageDays) ? 1 / (1 + ageDays / 45) : 0.5;
    const accessBoost = Math.min(0.18, Math.log2((Number(e.row.access_count || 0) + 1)) * 0.04);
    const pinBoost = e.row.pinned ? 0.14 : 0;
    const totalScore = e.rrfScore * (1 + recencyBoost * 0.25 + accessBoost + pinBoost);
    return {
      ...e.row,
      hybrid_score: Math.round(totalScore * 10000) / 10000,
      vector_similarity: Math.round(e.vectorSim * 1000) / 1000,
    };
  });

  fused.sort((a, b) => b.hybrid_score - a.hybrid_score);
  return fused.slice(0, limit);
}

/**
 * Backfill missing vectors for active memories during Sleep-Time or on demand.
 */
export function backfillMemoryVectors(limit = 200) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT m.id, m.title, m.content, m.domain, m.category, m.tags_json
       FROM memories m
       LEFT JOIN memory_vectors v ON v.entity_type = 'memory' AND v.entity_id = m.id
       WHERE m.status = 'active' AND v.entity_id IS NULL
       LIMIT ?`
    )
    .all(limit);

  let indexed = 0;
  for (const r of rows) {
    let tags = '';
    try {
      tags = JSON.parse(r.tags_json || '[]').join(' ');
    } catch {
      tags = '';
    }
    if (upsertEntityVectorSync('memory', r.id, `${r.title} ${r.domain} ${r.category} ${tags} ${r.content}`, db)) {
      indexed++;
    }
  }
  return { indexed, scanned: rows.length };
}
