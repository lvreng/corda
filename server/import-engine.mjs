/**
 * Corda Universal External Agent Conversation Importer (Zero-Impact Read-Only).
 *
 * Supported Local Agent Stores (NEVER writes, mutates, or locks source files):
 *  1. Google Antigravity (`~/.gemini/antigravity/brain/<cid>/.system_generated/logs/transcript.jsonl` + full sync script)
 *  2. OpenAI Codex CLI / Desktop (`~/.codex/sessions/**\/*.jsonl`)
 *  3. Anthropic Claude Code (`~/.claude/projects/**\/*.jsonl`)
 *  4. Cursor IDE Agent / Composer (`~/.config/Cursor/User/globalStorage/state.vscdb`, opened strictly `mode=ro&immutable=1`)
 *  5. Manual File / Text Import (ChatGPT `conversations.json`, Claude JSON, JSONL, Markdown, Plain Text)
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDb, getSettings, ROOT_DIR } from './db.mjs';
import { atomicWrite, broadcastEvent, recordCollabEvent } from './events.mjs';
import {
  classifyTextCategory,
  findCategory,
  getThread,
  resolveOrCreateCategory,
  syncMarkdownMirror,
  upsertMemory,
} from './memory-engine.mjs';
import { estimateTokens, redactSecrets, tokenizeForIndex } from './tokenizer.mjs';

const HOME = os.homedir();
const MAX_MSG_CHARS = 60_000;

const SOURCE_META = {
  antigravity: {
    id: 'antigravity',
    label: 'Antigravity',
    badge: 'AGY',
    color: '#669DF6',
    defaultProvider: 'antigravity',
    description: 'Google Antigravity 桌面端与 CLI 对话日志',
  },
  codex: {
    id: 'codex',
    label: 'OpenAI Codex',
    badge: 'CODEX',
    color: '#10B981',
    defaultProvider: 'codex',
    description: 'OpenAI Codex CLI / ChatGPT Desktop 本地会话',
  },
  claude: {
    id: 'claude',
    label: 'Claude Code',
    badge: 'CLAUDE',
    color: '#D97757',
    defaultProvider: 'claude',
    description: 'Anthropic Claude Code CLI 本地会话',
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor Agent',
    badge: 'CURSOR',
    color: '#9B72CB',
    defaultProvider: 'antigravity',
    description: 'Cursor IDE Composer / Agent 历史对话（只读无锁）',
  },
  file: {
    id: 'file',
    label: '文件导入',
    badge: 'FILE',
    color: '#F59E0B',
    defaultProvider: 'antigravity',
    description: 'ChatGPT conversations.json / JSONL / Markdown / 纯文本',
  },
};

function execFileAsync(bin, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { timeout: opts.timeout ?? 15000, maxBuffer: opts.maxBuffer ?? 24 * 1024 * 1024, cwd: opts.cwd },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error?.code ?? 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: error ? error.message : '',
        });
      }
    );
  });
}

function shortHash(raw) {
  return crypto.createHash('sha1').update(String(raw || ''), 'utf8').digest('hex').slice(0, 12);
}

function makeDeterministicThreadId(source, externalId) {
  const aliasMap = { antigravity: 'ag', codex: 'codex', claude: 'claude', cursor: 'cursor', file: 'file' };
  const rawSrc = String(source || 'ext').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const cleanSrc = aliasMap[rawSrc] || rawSrc.slice(0, 8) || 'ext';
  const cleanId = String(externalId || '').replace(/[^a-z0-9_-]/gi, '');
  if (rawSrc === 'antigravity' && cleanId.length >= 12) {
    // Check if already imported via scripts/import-antigravity.py (`ag_<cid12>`)
    const legacyId = `ag_${cleanId.replace(/-/g, '').slice(0, 12)}`;
    if (getThread(legacyId)) return legacyId;
  }
  return `imp_${cleanSrc}_${shortHash(`${rawSrc}:${externalId}`)}`;
}

function cleanUserText(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  // Unwrap <USER_REQUEST>...</USER_REQUEST>
  const urMatch = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (urMatch) {
    s = urMatch[1].trim();
  }
  // Unwrap Codex desktop "# My request for Codex:" section if present
  const codexReqMatch = s.match(/#\s*My request for Codex:\s*\n([\s\S]+)$/i);
  if (codexReqMatch) {
    s = codexReqMatch[1].trim();
  }
  // Drop pure boilerplate system injection wrappers
  if (
    /^#\s*AGENTS\.md instructions for\b/i.test(s) ||
    /^<INSTRUCTIONS>/i.test(s) ||
    /^<environment_context>/i.test(s) ||
    /^<permissions instructions>/i.test(s) ||
    /^<app-context>/i.test(s) ||
    /^<CONTEXT_SUMMARY>/i.test(s) ||
    /^The following is a <SYSTEM_MESSAGE>/i.test(s)
  ) {
    return '';
  }
  // Strip trailing <ADDITIONAL_METADATA> blocks
  s = s.replace(/\s*<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>\s*/gi, '').trim();
  // Strip "# Files mentioned by the user:" preamble if actual user text follows
  if (/^#\s*Files mentioned by the user:/i.test(s)) {
    const blocks = s.split(/\n{2,}/).filter((b) => !/^#{1,3}\s+/.test(b.trim()));
    s = blocks.join('\n\n').trim();
  }
  return s.trim();
}

function deriveTitle(rawTitle, messages, fallback = '导入的外部 Agent 对话') {
  const cleaned = String(rawTitle || '')
    .replace(/\s+/g, ' ')
    .replace(/^#+\s*/, '')
    .trim();
  if (cleaned && cleaned.length >= 2 && !/^(new chat|untitled|conversation)$/i.test(cleaned)) {
    return cleaned.slice(0, 90);
  }
  const firstUser = (messages || []).find((m) => m.role === 'user' && String(m.content || '').trim().length >= 2);
  if (firstUser) {
    const firstLine = String(firstUser.content)
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('```') && !l.startsWith('[Attachment'));
    if (firstLine) return firstLine.slice(0, 90);
  }
  return fallback;
}

function walkFilesByExt(rootDir, ext, maxDepth = 5, maxFiles = 260) {
  const out = [];
  if (!fs.existsSync(rootDir)) return out;
  const walk = (dir, depth) => {
    if (depth > maxDepth || out.length >= maxFiles * 2) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name.startsWith('.') && ent.name !== '.system_generated') continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith(ext)) {
        try {
          const st = fs.statSync(full);
          if (st.size > 40) out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          // ignore unreadable
        }
      }
    }
  };
  walk(rootDir, 0);
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, maxFiles);
}

function extractTextFromContentField(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const blk of content) {
      if (typeof blk === 'string') {
        parts.push(blk);
      } else if (blk && typeof blk === 'object') {
        if (
          (blk.type === 'text' || blk.type === 'input_text' || blk.type === 'output_text') &&
          typeof blk.text === 'string'
        ) {
          parts.push(blk.text);
        }
      }
    }
    return parts.join('\n').trim();
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') {
    return content.text;
  }
  return '';
}

function parseCodexJsonl(filePath, { previewOnly = false } = {}) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  const lines = raw.split('\n');
  let sessionId = path.basename(filePath, '.jsonl');
  let cwd = '';
  let model = '';
  let createdAt = '';
  let updatedAt = '';
  const messages = [];
  // Codex can emit the same turn in both event_msg and response_item form.
  // Pair records one-to-one, preserving repeated turns and common prefixes.
  const pending = new Map();
  function addMessage(role, clean, ts, type) {
    const content = clean.slice(0, MAX_MSG_CHARS);
    const key = JSON.stringify([role, content]);
    const counts = pending.get(key) || { response_item: 0, event_msg: 0 };
    const other = type === 'response_item' ? 'event_msg' : 'response_item';
    if (counts[other]) counts[other]--;
    else {
      counts[type]++;
      messages.push({ role, content, ts });
    }
    pending.set(key, counts);
  }

  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = obj.timestamp || '';
    if (ts) {
      if (!createdAt) createdAt = ts;
      updatedAt = ts;
    }
    const type = obj.type;
    const pay = obj.payload || {};

    if (type === 'session_meta') {
      if (pay.session_id || pay.id) sessionId = String(pay.session_id || pay.id);
      if (pay.cwd) cwd = String(pay.cwd);
      if (pay.model) model = String(pay.model);
      continue;
    }
    if (type === 'turn_context') {
      if (pay.cwd) cwd = String(pay.cwd);
      if (pay.model) model = String(pay.model);
      continue;
    }

    if (type === 'response_item' && pay.type === 'message' && (pay.role === 'user' || pay.role === 'assistant')) {
      const txt = extractTextFromContentField(pay.content);
      const clean = pay.role === 'user' ? cleanUserText(txt) : txt.trim();
      if (!clean) continue;
      addMessage(pay.role, clean, ts, type);
    } else if (type === 'event_msg' && (pay.type === 'user_message' || pay.type === 'agent_message')) {
      const role = pay.type === 'user_message' ? 'user' : 'assistant';
      const txt = String(pay.message || pay.text || '');
      const clean = role === 'user' ? cleanUserText(txt) : txt.trim();
      if (!clean) continue;
      addMessage(role, clean, ts, type);
    }
    if (previewOnly && messages.length >= 60) break;
  }

  if (messages.length === 0) return null;
  const st = fs.statSync(filePath);
  const fallbackIso = new Date(st.mtimeMs).toISOString();
  return {
    source: 'codex',
    external_id: sessionId,
    file_path: filePath,
    title: deriveTitle('', messages, `Codex 会话 ${sessionId.slice(0, 8)}`),
    cwd,
    model: model || 'Codex',
    created_at: createdAt || fallbackIso,
    updated_at: updatedAt || fallbackIso,
    message_count: messages.length,
    preview: (messages.find((m) => m.role === 'user') || messages[0]).content.slice(0, 160),
    messages: previewOnly ? [] : messages,
  };
}

function parseClaudeJsonl(filePath, { previewOnly = false } = {}) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  const lines = raw.split('\n');
  let sessionId = path.basename(filePath, '.jsonl');
  let cwd = '';
  let model = '';
  let createdAt = '';
  let updatedAt = '';
  const messages = [];

  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.sessionId) sessionId = String(obj.sessionId);
    if (obj.cwd && !cwd) cwd = String(obj.cwd);
    if (obj.attachment?.snapshot?.workingDirectory && !cwd) {
      cwd = String(obj.attachment.snapshot.workingDirectory);
    }
    if (obj.attachment?.identity?.modelId && !model) {
      model = String(obj.attachment.identity.modelId);
    }
    const ts = obj.timestamp || '';
    if (ts) {
      if (!createdAt) createdAt = ts;
      updatedAt = ts;
    }

    if (obj.type === 'user' || obj.type === 'assistant') {
      const msgObj = obj.message || {};
      const role = msgObj.role === 'assistant' || obj.type === 'assistant' ? 'assistant' : 'user';
      if (msgObj.model && !model) model = String(msgObj.model);
      const txt = extractTextFromContentField(msgObj.content);
      const clean = role === 'user' ? cleanUserText(txt) : txt.trim();
      if (!clean) continue;
      // Avoid merging duplicate consecutive chunks with same content
      const prev = messages[messages.length - 1];
      if (prev && obj.uuid && prev.source_id === obj.uuid) continue;
      messages.push({ role, content: clean.slice(0, MAX_MSG_CHARS), ts, source_id: obj.uuid });
    }
    if (previewOnly && messages.length >= 60) break;
  }

  if (messages.length === 0) return null;
  const st = fs.statSync(filePath);
  const fallbackIso = new Date(st.mtimeMs).toISOString();
  return {
    source: 'claude',
    external_id: sessionId,
    file_path: filePath,
    title: deriveTitle('', messages, `Claude Code ${sessionId.slice(0, 8)}`),
    cwd,
    model: model || 'Claude Code',
    created_at: createdAt || fallbackIso,
    updated_at: updatedAt || fallbackIso,
    message_count: messages.length,
    preview: (messages.find((m) => m.role === 'user') || messages[0]).content.slice(0, 160),
    messages: previewOnly ? [] : messages,
  };
}

function parseAntigravityTranscript(filePath, { previewOnly = false } = {}) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  const parts = filePath.split(path.sep);
  const brainIdx = parts.lastIndexOf('brain');
  const convId = brainIdx >= 0 && parts[brainIdx + 1] ? parts[brainIdx + 1] : shortHash(filePath);

  const lines = raw.split('\n');
  let createdAt = '';
  let updatedAt = '';
  let model = '';
  const messages = [];

  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = obj.created_at || '';
    if (ts) {
      if (!createdAt) createdAt = ts;
      updatedAt = ts;
    }
    if (obj.model && !model) model = String(obj.model);

    if (obj.type === 'USER_INPUT' || obj.source === 'USER_EXPLICIT') {
      const clean = cleanUserText(obj.content);
      if (clean) {
        messages.push({ role: 'user', content: clean.slice(0, MAX_MSG_CHARS), ts });
      }
    } else if (obj.type === 'PLANNER_RESPONSE' && typeof obj.content === 'string' && obj.content.trim()) {
      messages.push({
        role: 'assistant',
        content: obj.content.trim().slice(0, MAX_MSG_CHARS),
        thinking: typeof obj.thinking === 'string' ? obj.thinking.slice(0, 8000) : '',
        ts,
      });
    }
    if (previewOnly && messages.length >= 60) break;
  }

  if (messages.length === 0) return null;
  const st = fs.statSync(filePath);
  const fallbackIso = new Date(st.mtimeMs).toISOString();
  return {
    source: 'antigravity',
    external_id: convId,
    file_path: filePath,
    title: deriveTitle('', messages, `Antigravity ${convId.slice(0, 8)}`),
    cwd: '',
    model: model || 'Antigravity',
    created_at: createdAt || fallbackIso,
    updated_at: updatedAt || fallbackIso,
    message_count: messages.length,
    preview: (messages.find((m) => m.role === 'user') || messages[0]).content.slice(0, 160),
    messages: previewOnly ? [] : messages,
  };
}

async function discoverCursorSessions(limit = 60) {
  const dbPath = path.join(HOME, '.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  if (!fs.existsSync(dbPath)) return [];

  const pyCode = `
import sqlite3, json, sys, datetime
db_path = sys.argv[1]
limit = int(sys.argv[2])
conn = sqlite3.connect(f"file:{db_path}?mode=ro&immutable=1", uri=True)
cur = conn.cursor()
rows = cur.execute("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").fetchall()
items = []
for k, v in rows:
    if not v: continue
    try:
        d = json.loads(v)
    except Exception:
        continue
    headers = d.get("fullConversationHeadersOnly") or []
    if len(headers) < 2: continue
    cid = str(d.get("composerId") or k.split(":", 1)[1])
    name = str(d.get("name") or "").strip()
    upd = int(d.get("lastUpdatedAt") or d.get("createdAt") or 0)
    crt = int(d.get("createdAt") or upd or 0)
    items.append((upd, crt, cid, name, len(headers), headers[:4]))
items.sort(key=lambda x: x[0], reverse=True)
out = []
for upd, crt, cid, name, hlen, first_headers in items[:limit]:
    preview = ""
    for h in first_headers:
        if h.get("type") == 1 and h.get("bubbleId"):
            brow = cur.execute("SELECT value FROM cursorDiskKV WHERE key=?", (f"bubbleId:{cid}:{h['bubbleId']}",)).fetchone()
            if brow and brow[0]:
                try:
                    bd = json.loads(brow[0])
                    txt = str(bd.get("text") or bd.get("rawText") or "").strip()
                    if txt:
                        preview = txt[:160]
                        break
                except Exception:
                    pass
    if not preview and not name:
        continue
    def to_iso(ms):
        if not ms or ms < 1000000000: return ""
        sec = ms / 1000.0 if ms > 1e11 else ms
        try:
            return datetime.datetime.fromtimestamp(sec, datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        except Exception:
            return ""
    first_line = (preview.splitlines()[0] if preview else "").strip()
    out.append({
        "source": "cursor",
        "external_id": cid,
        "title": (name or first_line)[:90] or f"Cursor {cid[:8]}",
        "cwd": "",
        "model": "Cursor Agent",
        "created_at": to_iso(crt),
        "updated_at": to_iso(upd),
        "message_count": hlen,
        "preview": (preview or name)[:160],
    })
conn.close()
print(json.dumps(out, ensure_ascii=False))
`;
  const res = await execFileAsync('python3', ['-c', pyCode, dbPath, String(limit)], { timeout: 12000 });
  if (!res.ok) return [];
  try {
    const parsed = JSON.parse(res.stdout || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function loadCursorSessionFull(composerId) {
  const dbPath = path.join(HOME, '.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  if (!fs.existsSync(dbPath)) return null;

  const pyCode = `
import sqlite3, json, sys, datetime
db_path = sys.argv[1]
cid = sys.argv[2]
conn = sqlite3.connect(f"file:{db_path}?mode=ro&immutable=1", uri=True)
cur = conn.cursor()
row = cur.execute("SELECT value FROM cursorDiskKV WHERE key=?", (f"composerData:{cid}",)).fetchone()
if not row or not row[0]:
    print("null")
    sys.exit(0)
d = json.loads(row[0])
headers = d.get("fullConversationHeadersOnly") or []
messages = []
for h in headers:
    bid = h.get("bubbleId")
    btype = h.get("type")
    if not bid: continue
    brow = cur.execute("SELECT value FROM cursorDiskKV WHERE key=?", (f"bubbleId:{cid}:{bid}",)).fetchone()
    if not brow or not brow[0]: continue
    try:
        bd = json.loads(brow[0])
    except Exception:
        continue
    txt = str(bd.get("text") or bd.get("rawText") or "").strip()
    if not txt: continue
    role = "user" if btype == 1 else "assistant"
    if messages and messages[-1]["role"] == role and role == "assistant":
        messages[-1]["content"] = (messages[-1]["content"] + chr(10) + chr(10) + txt)[:60000]
    else:
        messages.append({"role": role, "content": txt[:60000], "ts": ""})
def to_iso(ms):
    if not ms or ms < 1000000000: return ""
    sec = ms / 1000.0 if ms > 1e11 else ms
    try:
        return datetime.datetime.fromtimestamp(sec, datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    except Exception:
        return ""
out = {
    "source": "cursor",
    "external_id": cid,
    "title": str(d.get("name") or "").strip(),
    "cwd": "",
    "model": "Cursor Agent",
    "created_at": to_iso(int(d.get("createdAt") or 0)),
    "updated_at": to_iso(int(d.get("lastUpdatedAt") or d.get("createdAt") or 0)),
    "messages": messages,
}
conn.close()
print(json.dumps(out, ensure_ascii=False))
`;
  const res = await execFileAsync('python3', ['-c', pyCode, dbPath, String(composerId)], { timeout: 12000 });
  if (!res.ok) return null;
  try {
    const parsed = JSON.parse(res.stdout || 'null');
    if (!parsed || !Array.isArray(parsed.messages) || parsed.messages.length === 0) return null;
    parsed.title = deriveTitle(parsed.title, parsed.messages, `Cursor ${String(composerId).slice(0, 8)}`);
    return parsed;
  } catch {
    return null;
  }
}

function getImportedThreadIndex() {
  const db = getDb();
  const rows = db.prepare(`SELECT id, title, category, updated_at, (SELECT COUNT(*) FROM messages m WHERE m.thread_id = threads.id) AS msg_cnt FROM threads`).all();
  const map = new Map();
  for (const r of rows) {
    map.set(r.id, r);
  }
  return map;
}

/**
 * Scan all supported local Agent conversation stores read-only.
 */
export async function discoverExternalConversations({ source = 'all', query = '', limit = 80 } = {}) {
  const wanted = source === 'all' ? ['antigravity', 'codex', 'claude', 'cursor'] : [source];
  const importedMap = getImportedThreadIndex();
  const allItems = [];
  const counts = { antigravity: 0, codex: 0, claude: 0, cursor: 0 };

  if (wanted.includes('codex')) {
    const files = walkFilesByExt(path.join(HOME, '.codex', 'sessions'), '.jsonl', 5, 100);
    for (const f of files) {
      const parsed = parseCodexJsonl(f.path, { previewOnly: true });
      if (parsed) {
        counts.codex += 1;
        allItems.push(parsed);
      }
    }
  }

  if (wanted.includes('claude')) {
    const files = walkFilesByExt(path.join(HOME, '.claude', 'projects'), '.jsonl', 4, 100);
    for (const f of files) {
      const parsed = parseClaudeJsonl(f.path, { previewOnly: true });
      if (parsed) {
        counts.claude += 1;
        allItems.push(parsed);
      }
    }
  }

  if (wanted.includes('antigravity')) {
    const brainDir = path.join(HOME, '.gemini', 'antigravity', 'brain');
    if (fs.existsSync(brainDir)) {
      let dirs = [];
      try {
        dirs = fs.readdirSync(brainDir, { withFileTypes: true });
      } catch {
        dirs = [];
      }
      const candidates = [];
      for (const ent of dirs) {
        if (!ent.isDirectory()) continue;
        const tPath = path.join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          const st = fs.statSync(tPath);
          if (st.size > 80) candidates.push({ path: tPath, mtimeMs: st.mtimeMs });
        } catch {
          // skip brain dir without transcript
        }
      }
      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const c of candidates.slice(0, 80)) {
        const parsed = parseAntigravityTranscript(c.path, { previewOnly: true });
        if (parsed) {
          counts.antigravity += 1;
          allItems.push(parsed);
        }
      }
    }
  }

  if (wanted.includes('cursor')) {
    const cursorItems = await discoverCursorSessions(80);
    counts.cursor = cursorItems.length;
    for (const item of cursorItems) {
      allItems.push(item);
    }
  }

  // Enrich with already-imported status & suggested Corda category
  const q = String(query || '').trim().toLowerCase();
  const enriched = [];
  for (const item of allItems) {
    const cordaThreadId = makeDeterministicThreadId(item.source, item.external_id);
    const existing = importedMap.get(cordaThreadId) || null;
    if (q) {
      const hay = `${item.title} ${item.preview} ${item.cwd || ''} ${item.model || ''} ${item.source}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const auto = classifyTextCategory(`${item.title} ${item.preview}`);
    enriched.push({
      source: item.source,
      source_label: SOURCE_META[item.source]?.label || item.source,
      source_badge: SOURCE_META[item.source]?.badge || item.source.toUpperCase(),
      source_color: SOURCE_META[item.source]?.color || '#669DF6',
      external_id: item.external_id,
      file_path: item.file_path || '',
      title: item.title,
      preview: item.preview,
      cwd: item.cwd || '',
      model: item.model || '',
      message_count: item.message_count || 0,
      created_at: item.created_at || '',
      updated_at: item.updated_at || '',
      suggested_category: auto.category,
      already_imported: Boolean(existing),
      corda_thread_id: existing ? existing.id : cordaThreadId,
      imported_message_count: existing ? Number(existing.msg_cnt || 0) : 0,
    });
  }

  enriched.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

  return {
    sources: Object.values(SOURCE_META).map((m) => ({
      ...m,
      count: counts[m.id] ?? 0,
    })),
    counts,
    total: enriched.length,
    items: enriched.slice(0, Math.min(400, Math.max(10, Number(limit) || 120))),
  };
}

function upsertImportedConversationRecord(conv, options = {}) {
  return atomicWrite(() => writeConversation(conv, options));
}

function writeConversation(conv, { category = '', extractMemory = true } = {}) {
  const db = getDb();
  const settings = getSettings(db);
  const now = new Date().toISOString();
  const srcMeta = SOURCE_META[conv.source] || SOURCE_META.file;
  const threadId = makeDeterministicThreadId(conv.source, conv.external_id);
  const messages = Array.isArray(conv.messages) ? conv.messages.filter((m) => String(m.content || '').trim()) : [];
  if (messages.length === 0) {
    return { ok: false, error: '该对话没有可导入的有效文本消息', external_id: conv.external_id };
  }

  const title = redactSecrets(deriveTitle(conv.title, messages));
  const sampleText = `${title}\n${messages
    .slice(0, 4)
    .map((m) => m.content.slice(0, 300))
    .join('\n')}`;
  const finalCategory = resolveOrCreateCategory({
    category: category || '',
    fallbackText: sampleText,
    actorThreadId: 'main',
  });
  const catObj = findCategory(finalCategory);

  const existing = getThread(threadId);
  const firstUserGoal = redactSecrets(messages.find((m) => m.role === 'user')?.content || title).slice(0, 600);
  const tags = [...new Set(['imported', srcMeta.label, conv.source])];
  const provider = srcMeta.defaultProvider || settings.providers.defaultSubProvider || 'antigravity';
  const model =
    conv.model ||
    (provider === 'codex'
      ? settings.providers.defaultCodexModel
      : provider === 'claude'
        ? settings.providers.defaultClaudeModel || 'claude-sonnet-4-6'
        : settings.providers.defaultSubModel);

  const createdAt = conv.created_at || now;
  const updatedAt = conv.updated_at || now;

  if (!existing) {
    db.prepare(`
      INSERT INTO threads (
        id, kind, parent_thread_id, title, goal, category, status, priority,
        tags_json, provider, model, effort, external_session_id, fold_summary,
        working_dir, depends_on_json, handoff_payload_json, worktree_path, worktree_branch,
        base_repo_dir, forked_from_thread_id, forked_from_message_id, target_host, account_slot,
        pinned, unread_count, created_at, updated_at, last_activity_at
      ) VALUES (?, 'sub', 'main', ?, ?, ?, 'idle', 'P1', ?, ?, ?, 'medium', '', ?, ?, '[]', '{}', '', '', '', '', '', 'local', '', 0, 0, ?, ?, ?)
    `).run(
      threadId,
      title.slice(0, 140),
      firstUserGoal,
      finalCategory,
      JSON.stringify(tags),
      provider,
      String(model || '').slice(0, 80),
      `从 ${srcMeta.label} 导入（${messages.length} 条消息）`,
      conv.cwd && fs.existsSync(conv.cwd) ? conv.cwd : process.cwd(),
      createdAt,
      now,
      updatedAt
    );
  } else {
    db.prepare(`
      UPDATE threads SET
        title = COALESCE(NULLIF(?, ''), title),
        category = ?,
        updated_at = ?,
        last_activity_at = ?
      WHERE id = ?
    `).run(title.slice(0, 140), category ? finalCategory : existing.category, now, updatedAt, threadId);
  }

  // Existing installations have unkeyed imported rows. Match each of those at most
  // once by exact stored role and text. Never treat locally authored rows as imports.
  const legacy = new Map();
  const legacyRows = db.prepare(`SELECT m.id, m.role, m.content, m.meta_json FROM messages m
    LEFT JOIN imported_message_keys k ON k.message_id=m.id
    WHERE m.thread_id=? AND k.message_id IS NULL ORDER BY m.seq DESC`);
  for (const row of legacyRows.iterate(threadId)) {
    const meta = JSON.parse(row.meta_json || '{}');
    if (!(meta.imported && meta.import_source === conv.source) && meta.imported_from !== conv.source) continue;
    const key = JSON.stringify([row.role, row.content]);
    if (!legacy.has(key)) legacy.set(key, []);
    legacy.get(key).push(row.id);
  }
  const seen = new Map();
  const known = db.prepare('SELECT 1 FROM imported_message_keys WHERE thread_id=? AND source_key=?');
  const remember = db.prepare('INSERT INTO imported_message_keys(thread_id,source_key,message_id) VALUES(?,?,?)');
  let insertedCount = 0;
  let seq = Number(db.prepare(`SELECT COALESCE(MAX(seq), 0) AS m FROM messages WHERE thread_id = ?`).get(threadId)?.m || 0);

  const insertMsgStmt = db.prepare(`
    INSERT INTO messages (id, thread_id, seq, role, content, thinking, meta_json, token_estimate, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFtsStmt = db.prepare(`
    INSERT INTO messages_fts (msg_id, thread_id, role, tokens, raw_preview)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user';
    const safeContent = redactSecrets(String(m.content || '')).slice(0, MAX_MSG_CHARS);
    const identity = m.source_id ? ['id', m.source_id] : ['text', role, safeContent, m.ts || ''];
    const hash = crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    const occurrence = (seen.get(hash) || 0) + 1;
    seen.set(hash, occurrence);
    const sourceKey = `${hash}:${occurrence}`;
    if (known.get(threadId, sourceKey)) continue;
    const oldId = legacy.get(JSON.stringify([role, safeContent]))?.pop();
    if (oldId) {
      remember.run(threadId, sourceKey, oldId);
      continue;
    }
    seq++;
    const msgId = `msg_${crypto.randomUUID()}`;
    const safeThinking = redactSecrets(String(m.thinking || '')).slice(0, 8000);
    const tokens = estimateTokens(safeContent);
    const msgTs = m.ts || updatedAt || now;
    const meta = {
      imported: true,
      import_source: conv.source,
      import_source_label: srcMeta.label,
      external_id: conv.external_id,
    };
    insertMsgStmt.run(msgId, threadId, seq, role, safeContent, safeThinking, JSON.stringify(meta), tokens, msgTs);
    insertFtsStmt.run(
      msgId,
      threadId,
      role,
      tokenizeForIndex(safeContent),
      safeContent.slice(0, 260)
    );
    remember.run(threadId, sourceKey, msgId);
    insertedCount += 1;
  }

  let memoryCreated = null;
  if (extractMemory && (insertedCount > 0 || !existing)) {
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    const summaryContent = [
      `来源：${srcMeta.label}（原始会话 \`${String(conv.external_id).slice(0, 36)}\`，共 ${messages.length} 条消息）`,
      conv.cwd ? `工作目录：\`${conv.cwd}\`` : '',
      `核心诉求：${redactSecrets(firstUserGoal).slice(0, 360)}`,
      lastAssistant ? `最新进展摘录：${redactSecrets(lastAssistant.content).slice(0, 620)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    memoryCreated = upsertMemory({
      category: 'handoff',
      domain: finalCategory,
      title: `[${srcMeta.badge}导入] ${title}`.slice(0, 120),
      content: summaryContent,
      tags: ['imported', conv.source, srcMeta.label],
      importance: 3,
      confidence: 0.85,
      source_thread_id: threadId,
      silent: true,
    });
  }

  const savedThread = getThread(threadId);
  broadcastEvent(existing ? 'thread_updated' : 'thread_created', { thread: savedThread });
  recordCollabEvent({
    event_type: 'agent_import',
    source_thread_id: 'main',
    target_thread_id: threadId,
    entity_id: threadId,
    summary: existing
      ? `增量同步 ${srcMeta.label} 对话「${title}」（新增 ${insertedCount} 条消息）`
      : `导入 ${srcMeta.label} 对话至 [${catObj?.name || finalCategory}]：「${title}」（${insertedCount} 条消息）`,
    payload: {
      source: conv.source,
      external_id: conv.external_id,
      inserted_messages: insertedCount,
      total_messages: messages.length,
      category: finalCategory,
      memory_id: memoryCreated?.id || null,
    },
  });

  return {
    ok: true,
    is_new: !existing,
    thread: savedThread,
    inserted_messages: insertedCount,
    skipped_messages: messages.length - insertedCount,
    total_messages: messages.length,
    memory_id: memoryCreated?.id || null,
  };
}

/**
 * Load full conversation by `(source, external_id)` and import into Corda.
 */
export async function importExternalConversations({ items = [], category = '', extractMemory = true } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: '请至少选择一个要导入的对话', results: [] };
  }

  // Build quick lookup maps for file-backed sources
  const codexFiles = items.some((i) => i.source === 'codex')
    ? walkFilesByExt(path.join(HOME, '.codex', 'sessions'), '.jsonl', 5, 160)
    : [];
  const claudeFiles = items.some((i) => i.source === 'claude')
    ? walkFilesByExt(path.join(HOME, '.claude', 'projects'), '.jsonl', 4, 160)
    : [];

  const results = [];
  for (const item of items.slice(0, 30)) {
    const src = String(item.source || '').trim().toLowerCase();
    const extId = String(item.external_id || '').trim();
    const explicitPath = String(item.file_path || '').trim();
    if (!src || !extId) continue;

    let conv = null;
    if (src === 'codex') {
      let targetFile = explicitPath && explicitPath.startsWith(path.join(HOME, '.codex')) && fs.existsSync(explicitPath)
        ? explicitPath
        : codexFiles.find((f) => f.path.includes(extId))?.path;
      if (!targetFile) {
        for (const f of codexFiles) {
          const p = parseCodexJsonl(f.path, { previewOnly: true });
          if (p && p.external_id === extId) {
            targetFile = f.path;
            break;
          }
        }
      }
      if (targetFile) conv = parseCodexJsonl(targetFile, { previewOnly: false });
    } else if (src === 'claude') {
      let targetFile = explicitPath && explicitPath.startsWith(path.join(HOME, '.claude')) && fs.existsSync(explicitPath)
        ? explicitPath
        : claudeFiles.find((f) => f.path.includes(extId))?.path;
      if (!targetFile) {
        for (const f of claudeFiles) {
          const p = parseClaudeJsonl(f.path, { previewOnly: true });
          if (p && p.external_id === extId) {
            targetFile = f.path;
            break;
          }
        }
      }
      if (targetFile) conv = parseClaudeJsonl(targetFile, { previewOnly: false });
    } else if (src === 'antigravity') {
      const safeCid = path.basename(extId);
      const tPath = path.join(HOME, '.gemini', 'antigravity', 'brain', safeCid, '.system_generated', 'logs', 'transcript.jsonl');
      if (fs.existsSync(tPath)) {
        conv = parseAntigravityTranscript(tPath, { previewOnly: false });
      }
    } else if (src === 'cursor') {
      conv = await loadCursorSessionFull(extId);
    }

    if (!conv) {
      results.push({ ok: false, source: src, external_id: extId, error: '未找到对应源会话文件或会话为空' });
      continue;
    }

    const res = upsertImportedConversationRecord(conv, { category, extractMemory });
    results.push({ source: src, external_id: extId, ...res });
  }

  syncMarkdownMirror();
  const importedCount = results.filter((r) => r.ok).length;
  const totalNewMsgs = results.reduce((sum, r) => sum + (r.inserted_messages || 0), 0);
  return {
    ok: importedCount > 0,
    imported_count: importedCount,
    failed_count: results.length - importedCount,
    total_inserted_messages: totalNewMsgs,
    results,
  };
}

/**
 * Parse uploaded / pasted conversation file (ChatGPT conversations.json, Claude JSON, JSONL, Markdown, plain text).
 */
export function parseGenericConversationContent(rawContent, filename = 'imported.txt') {
  const raw = String(rawContent || '').trim();
  if (!raw) return [];

  const ext = path.extname(String(filename || '')).toLowerCase();
  const baseName = path.basename(String(filename || '导入对话'), ext);

  // 1. Try JSON (ChatGPT conversations.json, Claude export, or { title, messages })
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);

      // ChatGPT official export array: [{ id, title, mapping: { nodeId: { message: { author: { role }, content: { parts } } } } }]
      if (Array.isArray(parsed) && parsed.some((x) => x && typeof x === 'object' && x.mapping)) {
        const out = [];
        for (const conv of parsed.slice(0, 20)) {
          if (!conv?.mapping) continue;
          const nodes = Object.values(conv.mapping)
            .filter((n) => n?.message?.author?.role && ['user', 'assistant'].includes(n.message.author.role))
            .sort((a, b) => Number(a.message.create_time || 0) - Number(b.message.create_time || 0));
          const msgs = [];
          for (const n of nodes) {
            const parts = n.message?.content?.parts;
            const text = Array.isArray(parts)
              ? parts.filter((p) => typeof p === 'string').join('\n').trim()
              : extractTextFromContentField(n.message?.content);
            if (!text) continue;
            msgs.push({
              source_id: n.message.id || n.id,
              role: n.message.author.role === 'assistant' ? 'assistant' : 'user',
              content: text.slice(0, MAX_MSG_CHARS),
              ts: n.message.create_time ? new Date(n.message.create_time * 1000).toISOString() : '',
            });
          }
          if (msgs.length > 0) {
            out.push({
              source: 'file',
              external_id: String(conv.id || shortHash(conv.title || JSON.stringify(msgs[0]))),
              title: deriveTitle(conv.title, msgs, baseName),
              model: 'ChatGPT Export',
              messages: msgs,
            });
          }
        }
        if (out.length > 0) return out;
      }

      // Array of messages: [{ role, content }]
      if (Array.isArray(parsed) && parsed.some((x) => x && (x.role || x.sender))) {
        const msgs = parsed
          .map((m) => ({
            role: /assistant|model|bot|ai/i.test(String(m.role || m.sender || '')) ? 'assistant' : 'user',
            source_id: m.id || m.uuid,
            content: extractTextFromContentField(m.content ?? m.text ?? m.message).trim().slice(0, MAX_MSG_CHARS),
            ts: m.created_at || m.timestamp || '',
          }))
          .filter((m) => m.content);
        if (msgs.length > 0) {
          return [
            {
              source: 'file',
              external_id: shortHash(`${filename}:${msgs[0].content.slice(0, 80)}`),
              title: deriveTitle(baseName, msgs),
              model: 'JSON Import',
              messages: msgs,
            },
          ];
        }
      }

      // Object with messages / chat_messages array
      const msgList = parsed?.messages || parsed?.chat_messages || parsed?.conversation;
      if (Array.isArray(msgList)) {
        const msgs = msgList
          .map((m) => ({
            role: /assistant|model|bot|ai/i.test(String(m.role || m.sender || '')) ? 'assistant' : 'user',
            source_id: m.id || m.uuid,
            content: extractTextFromContentField(m.content ?? m.text ?? m.message).trim().slice(0, MAX_MSG_CHARS),
            ts: m.created_at || m.timestamp || '',
          }))
          .filter((m) => m.content);
        if (msgs.length > 0) {
          return [
            {
              source: 'file',
              external_id: String(parsed.id || parsed.uuid || shortHash(`${filename}:${raw.slice(0, 120)}`)),
              title: deriveTitle(parsed.title || parsed.name || baseName, msgs),
              model: String(parsed.model || 'JSON Import'),
              messages: msgs,
            },
          ];
        }
      }
    } catch {
      // Fall through to JSONL / Markdown
    }
  }

  // 2. Try JSONL (Codex / Claude / Antigravity / Generic JSONL)
  const lines = raw.split('\n').filter((l) => l.trim().startsWith('{'));
  if (lines.length >= 2) {
    const msgs = [];
    for (const l of lines) {
      try {
        const d = JSON.parse(l);
        if (d.type === 'USER_INPUT' || d.source === 'USER_EXPLICIT') {
          const c = cleanUserText(d.content);
          if (c) msgs.push({ role: 'user', content: c.slice(0, MAX_MSG_CHARS), ts: d.created_at || '' });
        } else if (d.type === 'PLANNER_RESPONSE' && typeof d.content === 'string' && d.content.trim()) {
          msgs.push({ role: 'assistant', content: d.content.trim().slice(0, MAX_MSG_CHARS), ts: d.created_at || '' });
        } else if (d.type === 'response_item' && d.payload?.type === 'message' && ['user', 'assistant'].includes(d.payload.role)) {
          const c = d.payload.role === 'user'
            ? cleanUserText(extractTextFromContentField(d.payload.content))
            : extractTextFromContentField(d.payload.content).trim();
          if (c) msgs.push({ role: d.payload.role, content: c.slice(0, MAX_MSG_CHARS), ts: d.timestamp || '' });
        } else if ((d.type === 'user' || d.type === 'assistant') && d.message) {
          const c = extractTextFromContentField(d.message.content).trim();
          if (c) msgs.push({ role: d.type, content: c.slice(0, MAX_MSG_CHARS), ts: d.timestamp || '' });
        } else if (d.role && (d.content || d.text)) {
          const role = /assistant|model|bot|ai/i.test(String(d.role)) ? 'assistant' : 'user';
          const c = extractTextFromContentField(d.content ?? d.text).trim();
          if (c) msgs.push({ role, content: c.slice(0, MAX_MSG_CHARS), ts: d.timestamp || d.created_at || '' });
        }
      } catch {
        // skip invalid line
      }
    }
    if (msgs.length > 0) {
      return [
        {
          source: 'file',
          external_id: shortHash(`${filename}:${raw.slice(0, 160)}`),
          title: deriveTitle(baseName, msgs),
          model: 'JSONL Import',
          messages: msgs,
        },
      ];
    }
  }

  // 3. Markdown / Plain-text turn parser (`## User`, `**Assistant:**`, `用户：`, `助手：`, etc.)
  const turnMarkerRe = /^(?:#{1,4}\s*|\*\*)?(User|Human|You|用户|我|Assistant|AI|Claude|Codex|ChatGPT|Gemini|Antigravity|助手|模型)(?:\*\*)?\s*[:：]?\s*$/i;
  const rawLines = raw.split('\n');
  const mdMsgs = [];
  let curRole = null;
  let buf = [];
  const flush = () => {
    const content = buf.join('\n').trim();
    if (curRole && content) {
      mdMsgs.push({ role: curRole, content: content.slice(0, MAX_MSG_CHARS), ts: '' });
    }
    buf = [];
  };
  for (const line of rawLines) {
    const m = line.trim().match(turnMarkerRe);
    if (m) {
      flush();
      curRole = /^(User|Human|You|用户|我)$/i.test(m[1]) ? 'user' : 'assistant';
    } else {
      buf.push(line);
    }
  }
  flush();

  if (mdMsgs.length >= 2) {
    return [
      {
        source: 'file',
        external_id: shortHash(`${filename}:${raw.slice(0, 160)}`),
        title: deriveTitle(baseName, mdMsgs),
        model: 'Markdown Import',
        messages: mdMsgs,
      },
    ];
  }

  // 4. Fallback: import entire pasted transcript as a single context seed turn
  return [
    {
      source: 'file',
      external_id: shortHash(`${filename}:${raw.slice(0, 200)}`),
      title: deriveTitle(baseName, [{ role: 'user', content: raw }], baseName || '外部对话导入'),
      model: 'Text Import',
      messages: [{ role: 'user', content: raw.slice(0, MAX_MSG_CHARS), ts: '' }],
    },
  ];
}

export function importFromFilePayload({ filename = 'imported.md', content = '', title = '', category = '', extractMemory = true } = {}) {
  const parsedList = parseGenericConversationContent(content, filename);
  if (parsedList.length === 0) {
    return { ok: false, error: '未能从文件内容中解析出有效对话消息', results: [] };
  }
  const results = [];
  for (const conv of parsedList) {
    if (title && parsedList.length === 1) conv.title = String(title).trim();
    const res = upsertImportedConversationRecord(conv, { category, extractMemory });
    results.push({ source: 'file', external_id: conv.external_id, ...res });
  }
  syncMarkdownMirror();
  const importedCount = results.filter((r) => r.ok).length;
  const totalNewMsgs = results.reduce((sum, r) => sum + (r.inserted_messages || 0), 0);
  return {
    ok: importedCount > 0,
    imported_count: importedCount,
    failed_count: results.length - importedCount,
    total_inserted_messages: totalNewMsgs,
    results,
  };
}

/**
 * Trigger full zero-impact incremental Antigravity Desktop + Memories + Artifacts sync script.
 */
export async function runFullAntigravitySync() {
  const scriptPath = path.join(ROOT_DIR, 'scripts', 'import-antigravity.py');
  if (!fs.existsSync(scriptPath)) {
    return { ok: false, error: '未找到 scripts/import-antigravity.py' };
  }
  const res = await execFileAsync('python3', [scriptPath], { timeout: 120000, cwd: ROOT_DIR });
  if (!res.ok) {
    return { ok: false, error: (res.stderr || res.error || 'Antigravity 全量同步失败').slice(0, 400) };
  }
  let manifest = null;
  const manifestPath = path.join(ROOT_DIR, 'data', 'imports', 'antigravity', 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      manifest = null;
    }
  }
  broadcastEvent('threads_updated', { reason: 'antigravity_full_sync' });
  return {
    ok: true,
    manifest,
    stdout_tail: res.stdout.slice(-600),
  };
}
