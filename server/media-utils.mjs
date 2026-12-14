/**
 * Safe Local Media & Deliverable Asset Discovery for Corda.
 * - Strictly restricts local file serving to safe user directories (HOME / /mnt/data / /tmp)
 *   and safe visual/preview extensions (never exposes SSH keys, tokens, env files, or configs).
 * - Uses strict turn provenance (final reply + write tools + turn mtime window) and excludes
 *   read-only reference tools (read_file/grep/find) so old reference assets NEVER contaminate
 *   a new deliverable — even when reusing the same sub-thread across multiple tasks.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ALLOWED_MEDIA_MIME = {
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.html': 'text/html; charset=utf-8',
  '.pdf': 'application/pdf',
};

const MAX_MEDIA_BYTES = 64 * 1024 * 1024; // 64 MB

const BLOCKED_PATH_SEGMENTS = [
  '/.ssh/',
  '/.gnupg/',
  '/.aws/',
  '/.kube/',
  '/.codex/auth',
  '/.config/google-chrome',
  '/.config/chromium',
  '/.local/share/keyrings',
  '/.netrc',
  '/.env',
  '/id_rsa',
  '/id_ed25519',
];

const SKIP_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  'dist',
  '.next',
]);

const READ_ONLY_TOOLS = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
  'grep_search',
  'find_by_name',
  'list_dir',
  'find_files',
  'search_web',
  'read_resource',
  'list_resources',
]);

const WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'image-generator',
  'generate_image',
]);

export function isRawToolEchoText(text) {
  const t = String(text || '').trim();
  if (!t) return true;
  return /^\{\s*\[[a-zA-Z0-9_]+\([\s\S]*\)\]\s*\}$/.test(t);
}

export function validateSafeMediaFile(rawPath) {
  const input = String(rawPath || '').trim().replace(/^file:\/\//i, '');
  if (!input || !path.isAbsolute(input)) {
    return { ok: false, error: '路径必须为绝对路径' };
  }

  let real;
  try {
    real = fs.realpathSync(input);
  } catch {
    return { ok: false, error: '文件不存在' };
  }

  const normalized = real.replace(/\\/g, '/');
  const homeDir = os.homedir().replace(/\\/g, '/');
  const allowedRoots = [homeDir, '/mnt/data', '/tmp'];
  if (!allowedRoots.some((root) => normalized === root || normalized.startsWith(`${root}/`))) {
    return { ok: false, error: '路径不在允许的本地工作目录范围内' };
  }

  const lowerNorm = normalized.toLowerCase();
  if (BLOCKED_PATH_SEGMENTS.some((seg) => lowerNorm.includes(seg))) {
    return { ok: false, error: '禁止访问敏感目录或凭证文件' };
  }

  const ext = path.extname(real).toLowerCase();
  const mime = ALLOWED_MEDIA_MIME[ext];
  if (!mime) {
    return { ok: false, error: `不支持的媒体文件扩展名：${ext || '(无)'}` };
  }

  let stat;
  try {
    stat = fs.statSync(real);
  } catch {
    return { ok: false, error: '无法读取文件状态' };
  }
  if (!stat.isFile()) {
    return { ok: false, error: '目标不是普通文件' };
  }
  if (stat.size <= 0 || stat.size > MAX_MEDIA_BYTES) {
    return { ok: false, error: '文件大小超出安全预览限制' };
  }

  return { ok: true, realPath: real, ext, mime, size: stat.size, mtimeMs: stat.mtimeMs };
}

function classifyMediaKind(ext) {
  if (ext === '.gif') return 'gif';
  if (ext === '.svg') return 'svg';
  if (['.png', '.jpg', '.jpeg', '.webp', '.avif', '.bmp'].includes(ext)) return 'image';
  if (['.mp4', '.webm', '.mov'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.ogg'].includes(ext)) return 'audio';
  if (ext === '.html') return 'html';
  if (ext === '.pdf') return 'pdf';
  return 'file';
}

function scanDirectoryForMedia(dirPath, maxDepth = 2) {
  const found = [];
  let rootReal;
  try {
    rootReal = fs.realpathSync(dirPath);
  } catch {
    return found;
  }
  const homeDir = os.homedir().replace(/\\/g, '/');
  const normRoot = rootReal.replace(/\\/g, '/');
  // Never scan broad root dirs like ~ or /tmp directly; require at least one subdirectory under HOME/mnt/tmp
  if (
    normRoot === homeDir ||
    normRoot === `${homeDir}/桌面` ||
    normRoot === `${homeDir}/Desktop` ||
    normRoot === '/tmp' ||
    normRoot === '/mnt/data' ||
    normRoot === '/'
  ) {
    return found;
  }

  const walk = (cur, depth) => {
    if (depth > maxDepth || found.length >= 60) return;
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || SKIP_SCAN_DIRS.has(ent.name)) continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (depth < maxDepth) walk(full, depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (ALLOWED_MEDIA_MIME[ext]) {
          found.push(full);
        }
      }
    }
  };

  walk(rootReal, 0);
  return found;
}

function extractPathsFromText(text, candidateFiles, candidateDirs) {
  if (!text) return;
  const fileRe =
    /(?:file:\/\/)?(\/(?:home|mnt|tmp)\/[^\s"'`<>()[\]{},;]+?\.(?:gif|png|jpe?g|webp|svg|avif|mp4|webm|html|pdf))/gi;
  let m;
  while ((m = fileRe.exec(text))) {
    const p = decodeURIComponent(m[1]).replace(/[。，、！？；：.)]+$/, '');
    if (p.includes('/.gemini/')) continue;
    candidateFiles.add(p);
    candidateDirs.add(path.dirname(p));
  }

  const dirRe = /(\/(?:home|mnt|tmp)\/[A-Za-z0-9._\-\u4e00-\u9fff]+(?:\/[A-Za-z0-9._\-\u4e00-\u9fff]+){1,5})\/?/g;
  while ((m = dirRe.exec(text))) {
    const raw = m[1].replace(/[。，、！？；：.)]+$/, '');
    if (raw.includes('/.gemini/') || raw.includes('/node_modules') || raw.includes('/.git')) continue;
    try {
      if (fs.existsSync(raw) && fs.statSync(raw).isDirectory()) {
        candidateDirs.add(raw);
      }
    } catch {
      // ignore
    }
  }
}

function collectCandidateSet({ primaryBlobs = [], writeToolDirs = [], fallbackBlobs = [] }) {
  const primaryFiles = new Set();
  const primaryDirs = new Set();
  for (const b of primaryBlobs) extractPathsFromText(b, primaryFiles, primaryDirs);
  for (const d of writeToolDirs) primaryDirs.add(d);

  // Scan primary output directories (written by this turn or explicitly listed in final assistant reply)
  for (const dir of [...primaryDirs]) {
    for (const f of scanDirectoryForMedia(dir, 2)) {
      primaryFiles.add(f);
    }
  }

  if (primaryFiles.size > 0) {
    return { files: primaryFiles, writeRoots: new Set(writeToolDirs) };
  }

  // Fallback ONLY if primary reply & write tools named zero media files
  const fbFiles = new Set();
  const fbDirs = new Set();
  for (const b of fallbackBlobs) extractPathsFromText(b, fbFiles, fbDirs);
  for (const dir of [...fbDirs]) {
    for (const f of scanDirectoryForMedia(dir, 2)) {
      fbFiles.add(f);
    }
  }
  return { files: fbFiles, writeRoots: new Set(writeToolDirs) };
}

/**
 * Automatically extract & rank visual deliverable files (GIFs, PNGs, SVGs, Videos, HTML previews)
 * strictly scoped to the CURRENT turn's outputs (ignoring read-only reference inspections and
 * stale files from earlier tasks outside the turn time window).
 */
export function discoverDeliverableMedia({
  texts = [],
  finalTexts = null,
  fallbackTexts = [],
  toolSteps = [],
  turnStartedAt = null,
  turnEndedAt = null,
  cwd = '',
  maxItems = 14,
} = {}) {
  const primaryBlobs = [];
  const secondaryBlobs = [];
  const writeToolDirs = [];

  const authTexts = Array.isArray(finalTexts) ? finalTexts : texts;
  for (const t of authTexts) {
    if (typeof t === 'string' && t.trim()) primaryBlobs.push(t);
  }
  for (const t of fallbackTexts || []) {
    if (typeof t === 'string' && t.trim()) secondaryBlobs.push(t);
  }

  for (const s of toolSteps || []) {
    const toolName = String(s?.name || '').toLowerCase();
    // CRITICAL: Never treat read-only inspection tools (read_file, grep, list_dir, etc.) as deliverables!
    if (READ_ONLY_TOOLS.has(toolName)) continue;

    if (WRITE_TOOLS.has(toolName)) {
      const targetPath = String(
        s?.parameters?.Path || s?.parameters?.path || s?.parameters?.TargetFile || s?.command || ''
      ).trim();
      if (targetPath && path.isAbsolute(targetPath) && !targetPath.includes('/.gemini/')) {
        primaryBlobs.push(targetPath);
        try {
          const d = fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()
            ? targetPath
            : path.dirname(targetPath);
          if (d && !d.includes('/.gemini/')) writeToolDirs.push(d);
        } catch {
          // ignore
        }
      }
      continue;
    }

    // For shell/run_command steps, treat ONLY command + output as low-priority fallback
    // (never let an exploratory `ls` or `glob('/home/user/*sticker*')` pollute primary deliverables!)
    if (s?.command) secondaryBlobs.push(String(s.command));
    if (s?.output_preview) secondaryBlobs.push(String(s.output_preview));
  }

  const { files: candidateFiles, writeRoots } = collectCandidateSet({
    primaryBlobs,
    writeToolDirs,
    fallbackBlobs: secondaryBlobs,
  });

  if (candidateFiles.size === 0) return [];

  // Normalize optional turn time window (ms) for strict temporal provenance
  const startMs =
    typeof turnStartedAt === 'number'
      ? turnStartedAt
      : turnStartedAt
        ? Date.parse(String(turnStartedAt))
        : NaN;
  const endMs =
    typeof turnEndedAt === 'number'
      ? turnEndedAt
      : turnEndedAt
        ? Date.parse(String(turnEndedAt))
        : NaN;
  const hasStartWindow = Number.isFinite(startMs);
  const hasEndWindow = Number.isFinite(endMs);

  // Validate every candidate safely
  const valid = [];
  const seenReal = new Set();
  for (const p of candidateFiles) {
    const check = validateSafeMediaFile(p);
    if (!check.ok || seenReal.has(check.realPath)) continue;
    seenReal.add(check.realPath);
    const base = path.basename(check.realPath);
    const lowerBase = base.toLowerCase();
    const isDebug = /^(qa_|mask_|debug_|tmp_|test_check)/i.test(lowerBase);
    const inWriteRoot = [...writeRoots].some(
      (root) => check.realPath === root || check.realPath.startsWith(`${root}/`)
    );
    const inTimeWindow =
      hasStartWindow
        ? check.mtimeMs >= startMs - 15_000 && (!hasEndWindow || check.mtimeMs <= endMs + 180_000)
        : false;
    valid.push({
      kind: classifyMediaKind(check.ext),
      title: base,
      stem: path.basename(base, check.ext).toLowerCase(),
      path: check.realPath,
      url: `/api/local-media?path=${encodeURIComponent(check.realPath)}`,
      size_bytes: check.size,
      mtimeMs: check.mtimeMs,
      ext: check.ext,
      isDebug,
      inWriteRoot,
      inTimeWindow,
      isOverview: /(sheet|overview|grid|preview|summary|hero|collage)/i.test(lowerBase),
      isCompactGif: check.ext === '.gif' && /(240|small|thumb|compact)/i.test(check.realPath),
    });
  }

  if (valid.length === 0) return [];

  // Provenance isolation:
  // 1) If write_file/edit_file targeted a specific project directory and media exists inside it, restrict to write roots!
  let scoped = valid;
  const fromWriteRoots = scoped.filter((v) => v.inWriteRoot);
  if (fromWriteRoots.length > 0) {
    scoped = fromWriteRoots;
  }

  // 2) If turn timestamps exist and files were actually created/modified during this turn, drop older untouched files!
  if (hasStartWindow) {
    const freshInTurn = scoped.filter((v) => v.inTimeWindow);
    if (freshInTurn.length > 0) {
      scoped = freshInTurn;
    }
  }

  const nonDebug = scoped.filter((v) => !v.isDebug);
  const pool = nonDebug.length > 0 ? nonDebug : scoped;

  // Deduplicate multi-resolution GIFs (e.g. gif_240/01_happy.gif + gif_512/01_happy.gif -> keep fast crisp 240px GIF)
  const gifByStem = new Map();
  for (const item of pool.filter((x) => x.kind === 'gif')) {
    const prev = gifByStem.get(item.stem);
    if (!prev || (item.isCompactGif && !prev.isCompactGif) || (!prev.isCompactGif && item.size_bytes < prev.size_bytes)) {
      gifByStem.set(item.stem, item);
    }
  }
  const gifStems = new Set(gifByStem.keys());

  const finalList = [];
  // Priority 1: Overview / Sheet PNG/WebP/JPG
  const overviews = pool
    .filter((x) => x.kind === 'image' && x.isOverview)
    .sort((a, b) => a.title.localeCompare(b.title));
  finalList.push(...overviews);

  // Priority 2: Animated GIFs (sorted nicely by filename)
  const gifs = [...gifByStem.values()].sort((a, b) => a.title.localeCompare(b.title));
  finalList.push(...gifs);

  // Priority 3: Other images & SVGs (skip SVGs that already have an animated GIF of the exact same stem!)
  const otherImages = pool
    .filter((x) => (x.kind === 'image' && !x.isOverview) || (x.kind === 'svg' && !gifStems.has(x.stem)))
    .sort((a, b) => a.title.localeCompare(b.title));
  finalList.push(...otherImages);

  // Priority 4: Videos
  finalList.push(...pool.filter((x) => x.kind === 'video'));

  // Priority 5: Interactive HTML / PDF previews
  finalList.push(...pool.filter((x) => x.kind === 'html' || x.kind === 'pdf'));

  return finalList.slice(0, maxItems).map(({ kind, title, path: p, url, size_bytes, ext }) => ({
    kind,
    title,
    path: p,
    url,
    size_bytes,
    ext,
  }));
}
