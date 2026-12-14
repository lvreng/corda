/**
 * CJK Bigram + Code Identifier Tokenizer, FTS5 Query Builder,
 * Secret Redactor, and Token Estimator (zero external dependencies).
 *
 * Inspired by project-memory CJK FTS5 and Lossless-Claw indexing.
 */

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const ASCII_TOKEN_RE = /[A-Za-z0-9][A-Za-z0-9_./:-]{0,63}/g;
const CAMEL_SPLIT_RE = /(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g;
const SEP_SPLIT_RE = /[_./:\-]+/;

const MAX_INDEX_TOKENS = 4000;
const MAX_QUERY_TERMS = 16;

const REDACT_PATTERNS = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gm, '[REDACTED_PRIVATE_KEY]'],
  [/\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]'],
  [/\bAIza[0-9A-Za-z_-]{28,}\b/g, '[REDACTED_GOOGLE_KEY]'],
  [/\bgh[pousr]_[A-Za-z0-9]{24,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g, '[REDACTED_SLACK_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, '$1 [REDACTED_TOKEN]'],
  [/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/g, '$1[REDACTED]$3'],
  [
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|secret[_-]?key|client[_-]?secret|password|passwd|csrf[_-]?token|auth[_-]?token)\b(\s*[:=]\s*['"]?)([^\s'",;}{]{8,})/gi,
    '$1$2[REDACTED]',
  ],
  [/([?&](?:token|key|api_key|access_token|secret)=)([^&\s'"]{8,})/gi, '$1[REDACTED]'],
];

export function redactSecrets(text) {
  if (!text) return '';
  let out = String(text);
  for (const [pat, repl] of REDACT_PATTERNS) {
    out = out.replace(pat, repl);
  }
  return out;
}

function emitAsciiTokens(raw, out, forQuery = false) {
  ASCII_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = ASCII_TOKEN_RE.exec(raw)) !== null) {
    const tok = m[0].replace(/^[._:/-]+|[._:/-]+$/g, '');
    if (!tok) continue;
    const low = tok.toLowerCase();
    if (low.length >= 2 || /^\d+$/.test(low)) {
      out.push(low);
    }
    const parts = tok.split(SEP_SPLIT_RE);
    for (const p of parts) {
      if (!p) continue;
      const subparts = p.split(CAMEL_SPLIT_RE);
      for (const sp of subparts) {
        const sl = sp.toLowerCase();
        if (sl.length >= 2 && sl !== low) {
          out.push(sl);
          if (forQuery && out.length >= MAX_QUERY_TERMS) return;
        }
      }
    }
    if (forQuery && out.length >= MAX_QUERY_TERMS) return;
  }
}

function emitCjkTokens(raw, out, forQuery = false) {
  CJK_RE.lastIndex = 0;
  let m;
  while ((m = CJK_RE.exec(raw)) !== null) {
    const run = m[0];
    const n = run.length;
    if (n === 1) {
      out.push(run);
    } else {
      for (let i = 0; i < n - 1; i++) {
        out.push(run.slice(i, i + 2));
        if (forQuery && out.length >= MAX_QUERY_TERMS) return;
      }
    }
  }
}

export function tokenizeForIndex(text, maxTokens = MAX_INDEX_TOKENS) {
  if (!text) return '';
  const str = String(text);
  const out = [];
  emitAsciiTokens(str, out, false);
  emitCjkTokens(str, out, false);
  if (out.length > maxTokens) {
    const half = Math.floor(maxTokens / 2);
    return [...out.slice(0, half), ...out.slice(-half)].join(' ');
  }
  return out.join(' ');
}

export function buildFtsQuery(query) {
  if (!query || !String(query).trim()) return '';
  const rawTerms = [];
  emitAsciiTokens(String(query), rawTerms, true);
  emitCjkTokens(String(query), rawTerms, true);
  const seen = new Set();
  const terms = [];
  for (const t of rawTerms) {
    const clean = t.replace(/"/g, '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    terms.push(`"${clean}"`);
    if (terms.length >= MAX_QUERY_TERMS) break;
  }
  return terms.join(' OR ');
}

export function estimateTokens(text) {
  if (!text) return 0;
  const s = String(text);
  let cjkCount = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0x3400 && code <= 0x9fff) cjkCount++;
  }
  const nonCjk = s.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 0.72 + nonCjk / 3.8));
}

export function extractKeywords(text, limit = 8) {
  if (!text) return [];
  const freq = new Map();
  const stop = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'have', 'has',
    'will', 'not', 'but', 'you', 'your', 'can', 'into', 'about', 'http', 'https',
    '我们', '可以', '需要', '进行', '一个', '这个', '以及', '通过', '使用', '实现', '问题', '已经',
  ]);
  const cjkWords = String(text).match(/[\u4e00-\u9fff]{2,6}/g) || [];
  const ascWords = String(text).match(/[A-Za-z][A-Za-z0-9_-]{2,28}/g) || [];
  for (const w of [...cjkWords, ...ascWords]) {
    const k = w.toLowerCase();
    if (stop.has(k)) continue;
    freq.set(k, (freq.get(k) || 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => k);
}
