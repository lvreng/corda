/**
 * PrismClaw Standalone Local Server (HTTP REST + Real-Time SSE + Static Web UI).
 * Zero external runtime dependencies — runs natively on Node.js 22+.
 */

import { CORDA_VERSION } from './version.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { URL } from 'node:url';
import {
  getDb,
  getSettings,
  MEMORY_CATEGORIES,
  ROOT_DIR,
  updateSettingSection,
} from './db.mjs';
import { acknowledgeExecution, listExecutions } from './execution-engine.mjs';
import { addSseClient, broadcastEvent, listCollabEvents } from './events.mjs';
import {
  archiveMemory,
  assembleWorkingContext,
  compactThreadLeaf,
  condenseThreadDag,
  createSubThread,
  deleteSubThread,
  forkThread,
  getDagOverview,
  getMemory,
  getThread,
  lcmDescribe,
  lcmExpand,
  lcmGrep,
  listCategories,
  listCoreBlocks,
  listMemories,
  listMessages,
  listThreadCheckpoints,
  listThreads,
  readMemoryMarkdown,
  readThreadContextSnapshot,
  rewindThreadToMessage,
  syncMarkdownMirror,
  toggleMemoryPin,
  updateCoreBlock,
  updateThread,
  upsertCategory,
  upsertMemory,
} from './memory-engine.mjs';
import {
  cancelQueuedItem,
  foldSubThreadToMain,
  getActiveRunIds,
  getActiveRunsSnapshot,
  getPendingQueuesSnapshot,
  getSleepTimeStatus,
  listRecentDeliverables,
  promoteQueuedItem,
  recoverOrphanedRuns,
  resumePendingTurns,
  retryExecution,
  sendStreamSnapshots,
  resolveClarification,
  resolveDifficultyTierMatrix,
  runSleepTimeCycle,
  runThreadTurn,
  startSleepTimeDaemon,
  stopThreadRun,
  submitThreadTurn,
  threadHasPendingWork,
} from './orchestrator.mjs';
import { validateSafeMediaFile } from './media-utils.mjs';
import { getProvidersStatus, getQuotaStatus, invalidateProviderStatus } from './providers.mjs';
import {
  approveSkillDraft,
  deleteSkillDraft,
  distillRecurringSkills,
  distillSkillFromThread,
  getSkillDetail,
  getSkillsCatalog,
  listSkillDrafts,
  refreshSkillsCatalog,
  updateSkillPreference,
} from './skills-engine.mjs';
import {
  discardWorktree,
  ensureWorktreeForThread,
  getWorktreeDiff,
  mergeWorktreeToBase,
  previewWorktreeCleanup,
  runWorktreeCleanup,
} from './worktree-engine.mjs';
import {
  buildAnnotationsRevisionPrompt,
  createReviewAnnotation,
  deleteReviewAnnotation,
  getNeedsYouInbox,
  listReviewAnnotations,
  listTaskTraces,
  markAnnotationsSent,
  registerDeliverable,
} from './deliverables-engine.mjs';
import {
  createAutomation,
  deleteAutomation,
  listAutomationRuns,
  listAutomations,
  startAutomationsDaemon,
  triggerAutomation,
  updateAutomation,
} from './automations-engine.mjs';
import {
  closeAllPtySessions,
  closePtySession,
  createPtySession,
  getPtySession,
  listPtySessions,
  resizePtySession,
  writePtyInput,
} from './pty-engine.mjs';
import {
  deleteComputeHost,
  execOnComputeHost,
  getLocalHostTelemetry,
  listComputeHosts,
  probeComputeHost,
  upsertComputeHost,
} from './hosts-engine.mjs';
import {
  listExtensions,
  renderSandboxedWidgetHtml,
  toggleExtension,
} from './extensions-engine.mjs';
import { AGENT_CONTEXT_SCHEMA } from '../bin/corda.mjs';
import { clearDaemonState } from './daemon.mjs';
import {
  discoverExternalConversations,
  importExternalConversations,
  importFromFilePayload,
  runFullAntigravitySync,
} from './import-engine.mjs';
import {
  createPairingSession,
  disableTailscaleServe,
  disableVpsTunnel,
  enableTailscaleFunnel,
  enableTailscaleServe,
  enableVpsTunnel,
  getActivePairingSession,
  getTailscaleStatus,
  getVpsTunnelStatus,
  isAllowedRemoteHostHeader,
  isAllowedRemoteOrigin,
  isLocalHostName,
  isRequestOverHttps,
  listRemoteDevices,
  parseCookies,
  redeemPairingCode,
  revokeAllRemoteDevices,
  revokeRemoteDevice,
  verifyRemoteDeviceToken,
} from './remote-engine.mjs';

const HOST = process.env.PRISMCLAW_HOST || '127.0.0.1';
const PORT = Number(process.env.PRISMCLAW_PORT || 4319);
const WEB_DIST_DIR = path.join(ROOT_DIR, 'web', 'dist');
const ANDROID_APK_PATH = path.join(ROOT_DIR, 'dist', 'Corda-Mobile.apk');
const API_SESSION_TOKEN = process.env.PRISMCLAW_API_TOKEN || crypto.randomBytes(24).toString('hex');
const SERVER_STARTED_AT = new Date().toISOString();
let activeHttpServerRef = null;

const DESIGN_MODE_PICKER_SCRIPT = `<script>(function(){
  if (window.__cordaDesignPickerInstalled) return;
  window.__cordaDesignPickerInstalled = true;
  var box = document.createElement('div');
  box.id = '__corda_dp_box';
  box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #5c8dff;background:rgba(92,141,255,0.14);border-radius:4px;box-shadow:0 0 0 1px rgba(255,255,255,0.65);display:none;transition:all 45ms ease;';
  var tag = document.createElement('div');
  tag.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#0e152b;color:#eef4ff;font:600 11px/1.2 ui-monospace,monospace;padding:3px 7px;border-radius:6px;border:1px solid rgba(124,160,255,0.55);display:none;white-space:nowrap;';
  document.documentElement.appendChild(box);
  document.documentElement.appendChild(tag);
  function cssSelector(el){
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + el.id;
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 4) {
      var seg = cur.tagName.toLowerCase();
      if (cur.id) { parts.unshift('#' + cur.id); break; }
      var cls = (cur.className && typeof cur.className === 'string') ? cur.className.trim().split(/\\s+/).filter(Boolean).slice(0,2) : [];
      if (cls.length) seg += '.' + cls.join('.');
      parts.unshift(seg);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }
  document.addEventListener('mousemove', function(e){
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === box || el === tag || el === document.documentElement) return;
    var r = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = r.left + 'px'; box.style.top = r.top + 'px';
    box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
    tag.style.display = 'block';
    tag.textContent = cssSelector(el) + ' (' + Math.round(r.width) + 'x' + Math.round(r.height) + ')';
    tag.style.left = Math.max(6, Math.min(window.innerWidth - 220, r.left)) + 'px';
    tag.style.top = Math.max(6, r.top - 24) + 'px';
  }, true);
  document.addEventListener('click', function(e){
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === box || el === tag) return;
    e.preventDefault(); e.stopPropagation();
    var r = el.getBoundingClientRect();
    var cs = window.getComputedStyle(el);
    window.parent.postMessage({
      type: 'corda-design-pick',
      payload: {
        selector: cssSelector(el),
        tagName: el.tagName.toLowerCase(),
        id: el.id || '',
        className: typeof el.className === 'string' ? el.className.trim() : '',
        textPreview: (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 180),
        outerHtml: (el.outerHTML || '').slice(0, 500),
        rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
        styles: {
          color: cs.color, backgroundColor: cs.backgroundColor, fontSize: cs.fontSize,
          fontFamily: cs.fontFamily, padding: cs.padding, margin: cs.margin,
          borderRadius: cs.borderRadius, border: cs.border, opacity: cs.opacity, display: cs.display,
        }
      }
    }, '*');
  }, true);
})();</script>`;

function getAndroidApkInfo() {
  try {
    if (!fs.existsSync(ANDROID_APK_PATH)) {
      return { available: false, filename: 'Corda-Mobile.apk', size_bytes: 0, updated_at: '', download_path: '/downloads/Corda-Mobile.apk' };
    }
    const st = fs.statSync(ANDROID_APK_PATH);
    return {
      available: st.isFile() && st.size > 100000,
      filename: 'Corda-Mobile.apk',
      size_bytes: st.size,
      updated_at: st.mtime.toISOString(),
      download_path: '/downloads/Corda-Mobile.apk',
    };
  } catch {
    return { available: false, filename: 'Corda-Mobile.apk', size_bytes: 0, updated_at: '', download_path: '/downloads/Corda-Mobile.apk' };
  }
}

function isNativeAppOrigin(rawOrigin) {
  const o = String(rawOrigin || '').trim().toLowerCase();
  return o === 'https://localhost' || o === 'capacitor://localhost' || o === 'http://localhost';
}

function applyNativeCorsHeaders(req, res) {
  const origin = String(req.headers.origin || '').trim();
  if (!isNativeAppOrigin(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Corda-Client');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
  return true;
}

export function getApiToken() {
  return API_SESSION_TOKEN;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
};

// Never include stored provider credentials in a bootstrap or settings response.
function publicSettings(settings) {
  const { openaiCompatApiKey, ...providers } = settings.providers;
  return { ...settings, providers: { ...providers, openaiCompatKeyConfigured: Boolean(openaiCompatApiKey) } };
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function isAllowedLocalHostHeader(rawHost) {
  const h = String(rawHost || '').trim().toLowerCase();
  if (!h) return true;
  return (
    /^127\.0\.0\.1(?::\d+)?$/.test(h) ||
    /^localhost(?::\d+)?$/.test(h) ||
    /^\[::1\](?::\d+)?$/.test(h)
  );
}

function isAllowedLocalOrigin(rawOrigin) {
  const o = String(rawOrigin || '').trim().toLowerCase();
  if (!o) return true;
  return (
    /^https?:\/\/127\.0\.0\.1(?::\d+)?$/.test(o) ||
    /^https?:\/\/localhost(?::\d+)?$/.test(o) ||
    /^https?:\/\/\[::1\](?::\d+)?$/.test(o)
  );
}

function extractBearerToken(req) {
  const auth = String(req.headers.authorization || '').trim();
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function getClientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.socket?.remoteAddress || '';
}

function buildDeviceCookie(token, overHttps) {
  const parts = [
    `corda_device_session=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    token ? 'Max-Age=15552000' : 'Max-Age=0',
  ];
  if (overHttps) parts.push('Secure');
  return parts.join('; ');
}

function isLocalOnlyRemoteAdminRoute(pathname) {
  return (
    pathname === '/api/daemon/shutdown' ||
    pathname === '/api/remote/status' ||
    pathname === '/api/remote/pairing-code' ||
    pathname === '/api/remote/devices' ||
    pathname.startsWith('/api/remote/devices/') ||
    pathname.startsWith('/api/remote/tailscale/') ||
    pathname.startsWith('/api/remote/vps/')
  );
}

/**
 * Two-Tier Zero-Trust Security Gate:
 * 1) Localhost (`127.0.0.1` / `localhost` / `[::1]`): preserves full P0 CSRF / DNS-rebinding guard (`X-Corda-Token`).
 * 2) Trusted Remote Host (Tailscale `*.ts.net` / `100.64.0.0/10` / configured customBaseUrl):
 *    - Strictly requires `settings.remote.enabled !== false`
 *    - Never exposes local `API_SESSION_TOKEN`
 *    - Requires valid paired device token (Bearer header required on all mutations to defeat CSRF;
 *      Bearer or HttpOnly `corda_device_session` cookie accepted on read/SSE/media routes)
 *    - Blocks localhost-only remote admin routes & blocks `/api/terminal/exec` unless explicitly enabled
 */
function verifyRequestSecurity(req, res, urlObj) {
  const hostHeader = req.headers.host || '';
  const settings = getSettings();
  const isLocal = isAllowedLocalHostHeader(hostHeader);
  const isTrustedRemote = !isLocal && isAllowedRemoteHostHeader(hostHeader, settings);

  if (!isLocal && !isTrustedRemote) {
    sendJson(res, 403, { error: 'Forbidden host header' });
    return { ok: false, isRemote: true, device: null };
  }

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const originHeader = String(req.headers.origin || '');
  const refererHeader = String(req.headers.referer || '');
  const method = String(req.method || 'GET').toUpperCase();
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const isMediaRead =
    (method === 'GET' || method === 'HEAD') &&
    (urlObj.pathname === '/api/local-media' || urlObj.pathname.startsWith('/api/local-media-dir/'));

  if (isLocal) {
    if (!isMediaRead) {
      if (secFetchSite === 'cross-site') {
        sendJson(res, 403, { error: 'Forbidden cross-site request' });
        return { ok: false, isRemote: false, device: null };
      }
      if (originHeader && !isAllowedLocalOrigin(originHeader)) {
        sendJson(res, 403, { error: 'Forbidden cross-origin request' });
        return { ok: false, isRemote: false, device: null };
      }
    }

    const ua = String(req.headers['user-agent'] || '');
    const isBrowserRequest = Boolean(
      originHeader ||
        refererHeader ||
        secFetchSite ||
        req.headers['sec-fetch-dest'] ||
        (req.headers['sec-fetch-mode'] && !/^node\b/i.test(ua))
    );

    if (isMutating && isBrowserRequest) {
      const providedToken = String(req.headers['x-corda-token'] || '');
      if (providedToken !== API_SESSION_TOKEN) {
        sendJson(res, 403, { error: 'Missing or invalid X-Corda-Token session header' });
        return { ok: false, isRemote: false, device: null };
      }
    }
    return { ok: true, isRemote: false, device: null };
  }

  // --- Trusted Remote Access (Tailscale / VPS / Native Android App) ---
  const isNativeOrigin = applyNativeCorsHeaders(req, res);

  if (method === 'OPTIONS' && isNativeOrigin) {
    res.writeHead(204);
    res.end();
    return { ok: false, isRemote: true, device: null };
  }

  if (settings.remote?.enabled === false) {
    sendJson(res, 403, { error: '手机远程控制已在电脑端暂停，请在电脑端设置中重新开启', code: 'REMOTE_DISABLED' });
    return { ok: false, isRemote: true, device: null };
  }

  if (!isMediaRead && !isNativeOrigin) {
    if (secFetchSite === 'cross-site') {
      sendJson(res, 403, { error: 'Forbidden cross-site request' });
      return { ok: false, isRemote: true, device: null };
    }
    if (originHeader && !isAllowedRemoteOrigin(originHeader, hostHeader, settings)) {
      sendJson(res, 403, { error: 'Forbidden cross-origin request' });
      return { ok: false, isRemote: true, device: null };
    }
  }

  if (isLocalOnlyRemoteAdminRoute(urlObj.pathname)) {
    sendJson(res, 403, { error: '此远程管理接口仅限电脑本机调用' });
    return { ok: false, isRemote: true, device: null };
  }

  const bearer = extractBearerToken(req);
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies.corda_device_session || '';
  const queryMediaToken = isMediaRead ? String(urlObj.searchParams.get('device_token') || '').trim() : '';
  const meta = {
    ip: getClientIp(req),
    tailscaleUser: String(req.headers['tailscale-user-login'] || ''),
  };

  // Unauthenticated remote handshake routes (check session / redeem 1-time pairing code)
  if (
    (method === 'GET' && urlObj.pathname === '/api/remote/session') ||
    (method === 'POST' && urlObj.pathname === '/api/remote/pair')
  ) {
    const dev = verifyRemoteDeviceToken(bearer || cookieToken, meta);
    return { ok: true, isRemote: true, device: dev };
  }

  // Mutating remote requests MUST authenticate with Authorization: Bearer <token> (defeats cookie CSRF)
  const device = isMutating
    ? verifyRemoteDeviceToken(bearer, meta)
    : verifyRemoteDeviceToken(bearer || cookieToken || queryMediaToken, meta);

  if (!device) {
    sendJson(res, 401, {
      error: '设备未配对或令牌已失效，请在电脑端重新扫码配对',
      code: 'REMOTE_AUTH_REQUIRED',
    });
    return { ok: false, isRemote: true, device: null };
  }

  const isTerminalOrRemoteExecRoute =
    urlObj.pathname === '/api/terminal/exec' ||
    urlObj.pathname.startsWith('/api/pty/') ||
    /^\/api\/hosts\/[^/]+\/exec$/.test(urlObj.pathname);

  if (isTerminalOrRemoteExecRoute && !settings.remote?.allowTerminalExec) {
    sendJson(res, 403, {
      error: '安全策略：手机端默认禁止直接执行电脑终端或 SSH 命令（可在电脑端「手机远程控制」设置中开启）',
      code: 'REMOTE_TERMINAL_DISABLED',
    });
    return { ok: false, isRemote: true, device };
  }

  return { ok: true, isRemote: true, device };
}

function serveStatic(reqPath, res, { isRemote = false } = {}) {
  if (!fs.existsSync(WEB_DIST_DIR)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>Corda Server Running</h1><p>Run <code>npm run build:web</code> to build the Corda Obsidian Prism UI.</p>');
    return;
  }

  let rel = decodeURIComponent(reqPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const safePath = path.normalize(path.join(WEB_DIST_DIR, rel));
  if (!safePath.startsWith(WEB_DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const target = fs.existsSync(safePath) && fs.statSync(safePath).isFile()
    ? safePath
    : path.join(WEB_DIST_DIR, 'index.html');

  const ext = path.extname(target).toLowerCase();
  if (ext === '.html') {
    let html = fs.readFileSync(target, 'utf8');
    // CRITICAL: NEVER inject local API_SESSION_TOKEN into HTML served to remote devices!
    const metaTags = isRemote
      ? `<meta name="corda-remote-mode" content="1" />`
      : `<meta name="corda-token" content="${API_SESSION_TOKEN}" />`;
    html = html.includes('</head>') ? html.replace('</head>', `  ${metaTags}\n</head>`) : `${metaTags}\n${html}`;
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'SAMEORIGIN',
    });
    res.end(html);
    return;
  }

  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': rel === '/sw.js' || rel === '/manifest.webmanifest' ? 'no-cache' : 'public, max-age=3600',
  };
  if (rel === '/sw.js') {
    headers['Service-Worker-Allowed'] = '/';
  }
  res.writeHead(200, headers);
  fs.createReadStream(target).pipe(res);
}

async function handleApi(req, res, urlObj, authCtx = { isRemote: false, device: null }) {
  const method = req.method || 'GET';
  const pathname = urlObj.pathname;

  // Real-time Server-Sent Events stream
  if (method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: new Date().toISOString() })}\n\n`);
    addSseClient(res);
    sendStreamSnapshots(res);
    const keepalive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepalive);
      }
    }, 20000);
    req.on('close', () => clearInterval(keepalive));
    return;
  }

  // Bootstrap full state in one request
  if (method === 'GET' && pathname === '/api/bootstrap') {
    const providers = await getProvidersStatus();
    const threads = listThreads({ includeArchived: true });
    const mainContext = assembleWorkingContext('main');
    const skills_catalog = getSkillsCatalog();
    const pty_sessions = listPtySessions();
    const memUsage = process.memoryUsage();
    return sendJson(res, 200, {
      version: CORDA_VERSION,
      threads,
      categories: listCategories(),
      memory_categories: MEMORY_CATEGORIES,
      core_blocks: listCoreBlocks(),
      memories: listMemories({ status: 'all', limit: 500 }),
      dag: getDagOverview(null),
      events: listCollabEvents(80),
      settings: publicSettings(getSettings()),
      providers,
      skills_catalog,
      skill_drafts: listSkillDrafts({ status: 'all' }),
      active_runs: getActiveRunIds(),
      active_run_details: getActiveRunsSnapshot(),
      pending_queues: getPendingQueuesSnapshot(),
      deliverables: listRecentDeliverables({ limit: 20 }),
      needs_you: getNeedsYouInbox({ ptySessions: pty_sessions }),
      automations: listAutomations(),
      hosts: listComputeHosts(),
      extensions: listExtensions(),
      pty_sessions,
      daemon: {
        pid: process.pid,
        standalone: process.env.PRISMCLAW_DAEMON_MODE === '1',
        started_at: SERVER_STARTED_AT,
        uptime_sec: Math.round(process.uptime()),
        rss_mb: Math.round((memUsage.rss || 0) / 1048576),
      },
      sleep_time: getSleepTimeStatus(),
      main_context_metrics: mainContext?.metrics || null,
    });
  }

  // Final Deliverables list & deterministic CLI/MCP/API registration
  if (method === 'GET' && pathname === '/api/deliverables') {
    const limit = Number(urlObj.searchParams.get('limit') || 20);
    return sendJson(res, 200, { deliverables: listRecentDeliverables({ limit }) });
  }
  if (method === 'POST' && pathname === '/api/deliverables/register') {
    const body = await readBody(req);
    const out = registerDeliverable(body || {});
    return sendJson(res, 201, out);
  }

  // Orchestration Difficulty Tier Matrix Preview (live authenticated provider routing)
  if (method === 'GET' && pathname === '/api/orchestration/matrix') {
    const preset = urlObj.searchParams.get('preset') || '';
    const preferredProvider = urlObj.searchParams.get('provider') || '';
    const settings = getSettings();
    const providersStatus = await getProvidersStatus();
    const matrix = resolveDifficultyTierMatrix(providersStatus, settings, { preferredProvider, preset });
    return sendJson(res, 200, {
      orchestration: settings.orchestration,
      matrix,
    });
  }

  // Machine-readable CLI & Agent Schema (`corda agent-context --json`)
  if (method === 'GET' && pathname === '/api/agent-context') {
    return sendJson(res, 200, AGENT_CONTEXT_SCHEMA);
  }

  // Decoupled Daemon Status & Clean Local Shutdown
  if (method === 'GET' && pathname === '/api/daemon/status') {
    const memUsage = process.memoryUsage();
    return sendJson(res, 200, {
      ok: true,
      version: CORDA_VERSION,
      pid: process.pid,
      standalone: process.env.PRISMCLAW_DAEMON_MODE === '1',
      host: HOST,
      port: PORT,
      started_at: SERVER_STARTED_AT,
      uptime_sec: Math.round(process.uptime()),
      rss_mb: Math.round((memUsage.rss || 0) / 1048576),
      active_runs: getActiveRunIds().length,
      pty_sessions: listPtySessions().length,
    });
  }
  if (method === 'POST' && pathname === '/api/daemon/shutdown') {
    sendJson(res, 200, { ok: true, shutting_down: true, pid: process.pid });
    setTimeout(() => {
      try {
        closeAllPtySessions();
      } catch {
        // ignore
      }
      try {
        activeHttpServerRef?.closeAllConnections?.();
        activeHttpServerRef?.close?.();
      } catch {
        // ignore
      }
      clearDaemonState(process.pid);
      process.exit(0);
    }, 80);
    return;
  }

  // Safe local visual media & Sandboxed HTML preview endpoint (opaque sandbox origin blocks all /api/* access!)
  if (method === 'GET' && pathname === '/api/local-media') {
    const rawPath = urlObj.searchParams.get('path') || '';
    const check = validateSafeMediaFile(rawPath);
    if (!check.ok) {
      return sendJson(res, 403, { error: check.error || '无法访问该本地媒体文件' });
    }
    if (check.ext === '.html') {
      const parentDir = path.dirname(check.realPath);
      const b64Dir = Buffer.from(parentDir, 'utf8').toString('base64url');
      let html = fs.readFileSync(check.realPath, 'utf8');
      if (!/<base\s/i.test(html)) {
        const baseTag = `<base href="/api/local-media-dir/${b64Dir}/" />`;
        html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}\n  ${baseTag}`) : `${baseTag}\n${html}`;
      }
      if (urlObj.searchParams.get('design_mode') === '1') {
        html = /<\/body>/i.test(html)
          ? html.replace(/<\/body>/i, `${DESIGN_MODE_PICKER_SCRIPT}\n</body>`)
          : `${html}\n${DESIGN_MODE_PICKER_SCRIPT}`;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "sandbox allow-scripts allow-downloads allow-modals; default-src 'unsafe-inline' data: blob: http://127.0.0.1:* http://localhost:* https://*.ts.net; img-src data: blob: http://127.0.0.1:* http://localhost:* https://*.ts.net; media-src data: blob: http://127.0.0.1:* http://localhost:* https://*.ts.net; connect-src 'none';",
      });
      res.end(html);
      return;
    }
    res.writeHead(200, {
      'Content-Type': check.mime,
      'Content-Length': check.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(check.realPath).pipe(res);
    return;
  }

  // Safe sibling asset route for sandboxed HTML previews (resolves relative gif_240/*.gif, svg/*.svg, etc.)
  const mediaDirMatch = pathname.match(/^\/api\/local-media-dir\/([A-Za-z0-9_-]+)\/(.+)$/);
  if (method === 'GET' && mediaDirMatch) {
    let baseDir = '';
    try {
      baseDir = Buffer.from(mediaDirMatch[1], 'base64url').toString('utf8');
    } catch {
      return sendJson(res, 400, { error: '无效的预览目录编码' });
    }
    const relSub = decodeURIComponent(mediaDirMatch[2]);
    const joined = path.resolve(baseDir, relSub);
    const normBase = path.resolve(baseDir);
    if (joined !== normBase && !joined.startsWith(`${normBase}${path.sep}`)) {
      return sendJson(res, 403, { error: '禁止目录穿越访问' });
    }
    const check = validateSafeMediaFile(joined);
    if (!check.ok || check.ext === '.html') {
      return sendJson(res, 403, { error: check.error || '不允许访问该预览资源' });
    }
    res.writeHead(200, {
      'Content-Type': check.mime,
      'Content-Length': check.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(check.realPath).pipe(res);
    return;
  }

  if (method === 'GET' && pathname === '/api/health') {
    const memUsage = process.memoryUsage();
    return sendJson(res, 200, {
      ok: true,
      app: 'corda',
      version: CORDA_VERSION,
      legacy_app: 'prismclaw',
      daemon: {
        pid: process.pid,
        standalone: process.env.PRISMCLAW_DAEMON_MODE === '1',
        started_at: SERVER_STARTED_AT,
        uptime_sec: Math.round(process.uptime()),
        rss_mb: Math.round((memUsage.rss || 0) / 1048576),
      },
      active_runs: getActiveRunIds(),
      active_run_details: getActiveRunsSnapshot(),
      pending_queues: getPendingQueuesSnapshot(),
    });
  }

  // Providers & Live Account Quota
  if (method === 'GET' && pathname === '/api/providers') {
    const refresh = urlObj.searchParams.get('refresh') === '1';
    return sendJson(res, 200, await getProvidersStatus({ forceRefresh: refresh }));
  }
  if (method === 'GET' && pathname === '/api/quota') {
    const refresh = urlObj.searchParams.get('refresh') === '1';
    const quota = await getQuotaStatus({ forceRefresh: refresh });
    const db = getDb();
    const agg = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM messages) AS total_messages,
          (SELECT COALESCE(SUM(token_estimate), 0) FROM messages) AS total_tokens_est,
          (SELECT COUNT(*) FROM summaries) AS total_summaries,
          (SELECT COUNT(*) FROM memories WHERE status='active') AS active_memories,
          (SELECT COUNT(*) FROM threads WHERE kind='sub') AS sub_threads`
      )
      .get();
    return sendJson(res, 200, { ...quota, local_stats: agg });
  }

  // Interactive Runtime Terminal Card Command Execution (explicitly user-invoked)
  if (method === 'POST' && pathname === '/api/terminal/exec') {
    const body = await readBody(req);
    const command = String(body.command || '').trim();
    if (!command) return sendJson(res, 400, { error: '命令不能为空' });
    const cwd = body.cwd && fs.existsSync(body.cwd) ? body.cwd : process.cwd();
    const startedAt = Date.now();
    const result = await new Promise((resolve) => {
      const child = spawn('/bin/bash', ['-lc', command], {
        cwd,
        env: { ...process.env, TERM: 'xterm-256color' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }, 15000);
      child.stdout.on('data', (chunk) => {
        if (stdout.length < 48000) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 24000) stderr += chunk.toString('utf8');
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({
          command,
          cwd,
          exit_code: timedOut ? 124 : code ?? 0,
          timed_out: timedOut,
          stdout: stdout.trimEnd(),
          stderr: stderr.trimEnd(),
          duration_ms: Date.now() - startedAt,
          ts: new Date().toISOString(),
        });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({
          command,
          cwd,
          exit_code: 1,
          timed_out: false,
          stdout: '',
          stderr: err.message,
          duration_ms: Date.now() - startedAt,
          ts: new Date().toISOString(),
        });
      });
    });
    broadcastEvent('stream_tool', {
      thread_id: 'main',
      thread_title: 'YOLO 实时终端',
      provider: 'terminal',
      model: 'local-shell',
      step: {
        provider: 'terminal',
        name: 'shell',
        command,
        state: result.exit_code === 0 ? 'DONE' : 'ERROR',
        output_preview: (result.stdout || result.stderr || '(exit 0)').slice(0, 1200),
        error: result.exit_code !== 0 ? result.stderr.slice(0, 300) || `exit ${result.exit_code}` : '',
        duration_seconds: +(result.duration_ms / 1000).toFixed(2),
        ts: result.ts,
      },
    });
    return sendJson(res, 200, result);
  }

  // Settings
  if (method === 'GET' && pathname === '/api/settings') {
    return sendJson(res, 200, publicSettings(getSettings()));
  }
  if (method === 'PATCH' && pathname === '/api/settings') {
    const body = await readBody(req);
    let updated = getSettings();
    for (const [section, patch] of Object.entries(body || {})) {
      if (patch && typeof patch === 'object') {
        if (section === 'providers') {
          delete patch.openaiCompatKeyConfigured;
          // An omitted key preserves the saved value only for an unchanged endpoint.
          if ('openaiCompatBaseUrl' in patch && patch.openaiCompatBaseUrl !== updated.providers.openaiCompatBaseUrl) {
            patch.openaiCompatApiKey ??= '';
          }
        }
        updated = updateSettingSection(section, patch);
      }
    }
    if (body.providers) {
      // A slider change should not wait for account probes or spawn another CLI.
      const defaultsOnly = Object.keys(body.providers).every((key) => /^default(Main|Sub)(Provider|Model)$/.test(key));
      if (defaultsOnly) invalidateProviderStatus();
      else await getProvidersStatus({ forceRefresh: true, refreshModels: false });
    }
    return sendJson(res, 200, publicSettings(updated));
  }

  // Categories
  if (method === 'GET' && pathname === '/api/categories') {
    return sendJson(res, 200, { categories: listCategories() });
  }
  if (method === 'POST' && pathname === '/api/categories') {
    const body = await readBody(req);
    return sendJson(res, 201, { category: upsertCategory(body) });
  }

  // Threads collection (default includes all imported original conversations unless explicitly excluded)
  if (method === 'GET' && pathname === '/api/threads') {
    const includeArchived = urlObj.searchParams.get('includeArchived') !== '0';
    return sendJson(res, 200, { threads: listThreads({ includeArchived }) });
  }
  if (method === 'POST' && pathname === '/api/threads') {
    const body = await readBody(req);
    const thread = createSubThread(body);
    if (body.initial_prompt && String(body.initial_prompt).trim()) {
      setTimeout(() => {
        runThreadTurn(thread.id, body.initial_prompt, {
          autoFoldToMain: Boolean(body.auto_fold),
        }).catch(() => {});
      }, 40);
    }
    return sendJson(res, 201, { thread });
  }

  // Thread Worktree management routes (P1-B: enable / merge / discard)
  const wtMatch = pathname.match(/^\/api\/threads\/([^/]+)\/worktree\/(enable|merge|discard)$/);
  if (wtMatch && method === 'POST') {
    const threadId = decodeURIComponent(wtMatch[1]);
    const wtAction = wtMatch[2];
    const t = getThread(threadId);
    if (!t) return sendJson(res, 404, { error: 'Thread not found' });

    if (threadHasPendingWork(threadId)) {
      return sendJson(res, 409, { error: '请先等待任务和排队指令完成' });
    }
    if (wtAction === 'enable') {
      const wt = ensureWorktreeForThread(threadId, t.base_repo_dir || t.working_dir || process.cwd());
      if (!wt.ok) return sendJson(res, 400, { error: wt.error });
      const updated = updateThread(threadId, {
        working_dir: wt.worktree_path,
        worktree_path: wt.worktree_path,
        worktree_branch: wt.worktree_branch,
        base_repo_dir: wt.base_repo_dir,
      });
      return sendJson(res, 200, {
        ok: true,
        thread: updated,
        worktree: wt,
        worktree_path: wt.worktree_path,
        branch: wt.worktree_branch,
      });
    }
    if (wtAction === 'merge') {
      const resMerge = mergeWorktreeToBase(t.worktree_path, t.base_repo_dir, t.worktree_branch);
      if (resMerge.ok && resMerge.cleanup && !resMerge.cleanup.removed_worktree) {
        return sendJson(res, 200, { ...resMerge, thread: t });
      }
      if (!resMerge.ok) return sendJson(res, resMerge.conflict ? 409 : 400, { ...resMerge, reason: resMerge.error });
      const updated = updateThread(threadId, {
        working_dir: t.base_repo_dir || t.working_dir,
        worktree_path: '',
        worktree_branch: '',
      });
      return sendJson(res, 200, { ...resMerge, thread: updated });
    }
    if (wtAction === 'discard') {
      const resDisc = discardWorktree(t.worktree_path, t.base_repo_dir, t.worktree_branch, { force: true });
      if (!resDisc.removed_worktree) return sendJson(res, 409, resDisc);
      const updated = updateThread(threadId, {
        working_dir: t.base_repo_dir || t.working_dir,
        worktree_path: '',
        worktree_branch: '',
      });
      return sendJson(res, 200, { ...resDisc, thread: updated });
    }
  }

  // Thread-specific routes
  const threadMatch = pathname.match(/^\/api\/threads\/([^/]+)(?:\/([a-z-]+))?$/);
  if (threadMatch) {
    const threadId = decodeURIComponent(threadMatch[1]);
    const subAction = threadMatch[2] || '';

    if (method === 'GET' && subAction === 'diff') {
      const t = getThread(threadId);
      if (!t) return sendJson(res, 404, { error: 'Thread not found' });
      const diff = getWorktreeDiff(t.worktree_path, t.base_repo_dir || t.working_dir, t.worktree_branch);
      return sendJson(res, 200, { ...diff, diff, thread: t });
    }
    if (method === 'GET' && subAction === 'checkpoints') {
      return sendJson(res, 200, { checkpoints: listThreadCheckpoints(threadId) });
    }
    if (method === 'POST' && subAction === 'fork') {
      const body = await readBody(req);
      const result = forkThread(threadId, {
        fromMessageId: body.from_message_id || body.up_to_message_id || null,
        title: body.title || '',
      });
      return sendJson(res, 201, { ...result, copied_messages: result.cloned_messages });
    }
    if (method === 'POST' && subAction === 'rewind') {
      const body = await readBody(req);
      const targetMsgId = body.to_message_id || body.up_to_message_id;
      if (!targetMsgId) return sendJson(res, 400, { error: '缺少 to_message_id / up_to_message_id 参数' });
      if (threadHasPendingWork(threadId)) {
        return sendJson(res, 409, { error: '请先结束正在运行或排队的指令再回溯' });
      }
      const result = rewindThreadToMessage(threadId, targetMsgId);
      return sendJson(res, 200, {
        ok: true,
        ...result,
        removed_count: result.rewound_count,
        checkpoint_id: result.checkpoint?.id || null,
        messages: listMessages(threadId, { limit: 200 }),
      });
    }

    if (method === 'GET' && !subAction) {
      const thread = getThread(threadId);
      if (!thread) return sendJson(res, 404, { error: 'Thread not found' });
      return sendJson(res, 200, { thread, context: assembleWorkingContext(threadId) });
    }
    if (method === 'PATCH' && !subAction) {
      const body = await readBody(req);
      const updated = updateThread(threadId, body);
      if (!updated) return sendJson(res, 404, { error: 'Thread not found' });
      return sendJson(res, 200, { thread: updated });
    }
    if (method === 'DELETE' && !subAction) {
      if (threadHasPendingWork(threadId)) {
        return sendJson(res, 409, { error: '请先结束正在运行或排队的指令再删除' });
      }
      deleteSubThread(threadId);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'GET' && subAction === 'messages') {
      const limit = Number(urlObj.searchParams.get('limit') || 200);
      const beforeSeq = urlObj.searchParams.get('beforeSeq');
      return sendJson(res, 200, {
        messages: listMessages(threadId, { limit, beforeSeq: beforeSeq ? Number(beforeSeq) : null }),
        context: assembleWorkingContext(threadId)?.metrics || null,
      });
    }
    if (method === 'GET' && subAction === 'context') {
      const ctx = assembleWorkingContext(threadId);
      if (!ctx) return sendJson(res, 404, { error: 'Thread not found' });
      return sendJson(res, 200, ctx);
    }
    if (method === 'GET' && subAction === 'snapshot') {
      const q = urlObj.searchParams.get('q') || '';
      const snap = readThreadContextSnapshot({ thread_id: threadId }, { query: q, actorThreadId: 'api' });
      if (!snap) return sendJson(res, 404, { error: 'Thread not found' });
      return sendJson(res, 200, snap);
    }
    if (method === 'POST' && subAction === 'send') {
      const body = await readBody(req);
      const sync = Boolean(body.sync);
      const queueMode = body.queue_mode === 'queue' ? 'queue' : 'parallel';
      const submitted = submitThreadTurn(threadId, body.content, {
        providerOverride: body.provider,
        modelOverride: body.model,
        effortOverride: body.effort,
        orchestrationEnabledOverride:
          typeof body.orchestration_enabled === 'boolean' ? body.orchestration_enabled : undefined,
        subAgentModelModeOverride: body.sub_model_mode || null,
        subAgentProviderOverride: body.sub_provider || null,
        subAgentModelOverride: body.sub_model || null,
        difficultyPresetOverride: body.difficulty_preset || null,
        autoFoldToMain: Boolean(body.auto_fold),
        queueMode,
      });
      if (sync) {
        const result = await submitted.promise;
        return sendJson(res, 200, {
          ...result,
          run_id: submitted.run_id || result?.run_id || null,
          queued: Boolean(submitted.queued),
        });
      }
      // Asynchronous streaming execution: immediately acknowledge with run_id or queue_id, stream via SSE!
      submitted.promise.catch((err) => {
        // Error already broadcast via stream_error
        if (!/已被用户中止/.test(String(err?.message || ''))) {
          console.error(`[Corda] Thread ${threadId} error:`, err.message);
        }
      });
      return sendJson(res, 202, {
        accepted: true,
        thread_id: threadId,
        run_id: submitted.run_id || null,
        task_id: submitted.task_id,
        workflow_id: submitted.workflow_id,
        queued: Boolean(submitted.queued),
        queue_id: submitted.queue_id || null,
        position: submitted.position || 0,
      });
    }
    if (method === 'POST' && subAction === 'stop') {
      const body = await readBody(req);
      return sendJson(res, 200, {
        stopped: stopThreadRun(threadId, {
          runId: body.run_id || null,
          clearQueue: Boolean(body.clear_queue),
        }),
      });
    }
    if (method === 'POST' && subAction === 'clarify-resolve') {
      const body = await readBody(req);
      const resPayload = await resolveClarification(threadId, {
        messageId: body.message_id,
        optionId: body.option_id || '',
        kind: body.kind || '',
        threadIdTarget: body.thread_id || '',
        label: body.label || '',
        followupPrompt: body.followup_prompt || '',
        customText: body.custom_text || '',
        providerOverride: body.provider || null,
        modelOverride: body.model || null,
        effortOverride: body.effort || null,
        sync: Boolean(body.sync),
      });
      return sendJson(res, body.sync ? 200 : 202, resPayload);
    }
    if (method === 'POST' && subAction === 'fold') {
      const body = await readBody(req);
      return sendJson(res, 200, foldSubThreadToMain(threadId, body.summary || null));
    }
    if (method === 'POST' && subAction === 'compact') {
      const body = await readBody(req);
      const leaves = await compactThreadLeaf(threadId, { force: body.force !== false });
      const condensed = await condenseThreadDag(threadId);
      return sendJson(res, 200, { leaves, condensed, dag: getDagOverview(threadId) });
    }
  }

  // Pending Queue Management (cancel or promote queued turns)
  const queueMatch = pathname.match(/^\/api\/queue\/([^/]+)(?:\/([a-z-]+))?$/);
  if (queueMatch) {
    const queueId = decodeURIComponent(queueMatch[1]);
    const subAction = queueMatch[2] || '';
    if (method === 'DELETE' && !subAction) {
      return sendJson(res, 200, cancelQueuedItem(queueId));
    }
    if (method === 'POST' && subAction === 'promote') {
      return sendJson(res, 200, promoteQueuedItem(queueId));
    }
  }

  // Letta Core Memory Blocks
  if (method === 'GET' && pathname === '/api/core-memory') {
    return sendJson(res, 200, { blocks: listCoreBlocks() });
  }
  const coreMatch = pathname.match(/^\/api\/core-memory\/([^/]+)$/);
  if (coreMatch && method === 'PUT') {
    const key = decodeURIComponent(coreMatch[1]);
    const body = await readBody(req);
    const block = updateCoreBlock(key, body.content, {
      updatedBy: 'user',
      mode: body.mode || 'replace',
      label: body.label,
      description: body.description,
    });
    return sendJson(res, 200, { block });
  }

  // Categorized Shared Memory Vault
  if (method === 'GET' && pathname === '/api/memories') {
    return sendJson(res, 200, {
      memories: listMemories({
        category: urlObj.searchParams.get('category') || 'all',
        domain: urlObj.searchParams.get('domain') || 'all',
        status: urlObj.searchParams.get('status') || 'all',
        search: urlObj.searchParams.get('q') || '',
        limit: Number(urlObj.searchParams.get('limit') || 200),
      }),
    });
  }
  if (method === 'POST' && pathname === '/api/memories') {
    const body = await readBody(req);
    const mem = upsertMemory({ ...body, created_by: body.created_by || 'user' });
    return sendJson(res, 201, { memory: mem });
  }
  const memMatch = pathname.match(/^\/api\/memories\/([^/]+)(?:\/([a-z-]+))?$/);
  if (memMatch) {
    const memId = decodeURIComponent(memMatch[1]);
    const subAction = memMatch[2] || '';
    if (method === 'GET' && !subAction) {
      const m = getMemory(memId);
      return m ? sendJson(res, 200, { memory: m }) : sendJson(res, 404, { error: 'Not found' });
    }
    if (method === 'PATCH' && !subAction) {
      const body = await readBody(req);
      const existing = getMemory(memId);
      if (!existing) return sendJson(res, 404, { error: 'Not found' });
      const mem = upsertMemory({ ...existing, ...body, id: memId, created_by: existing.created_by });
      return sendJson(res, 200, { memory: mem });
    }
    if (method === 'POST' && subAction === 'pin') {
      return sendJson(res, 200, { memory: toggleMemoryPin(memId) });
    }
    if (method === 'DELETE' && !subAction) {
      return sendJson(res, 200, { memory: archiveMemory(memId, 'archived') });
    }
  }

  // Human-readable MEMORY.md mirror
  if (method === 'GET' && pathname === '/api/memory-markdown') {
    return sendJson(res, 200, { markdown: readMemoryMarkdown() });
  }

  // Lossless-Claw (LCM) DAG Inspection & Recall
  if (method === 'GET' && pathname === '/api/lcm/dag') {
    const threadId = urlObj.searchParams.get('threadId') || null;
    return sendJson(res, 200, getDagOverview(threadId));
  }
  if (method === 'GET' && pathname === '/api/lcm/grep') {
    const q = urlObj.searchParams.get('q') || '';
    const scope = urlObj.searchParams.get('scope') || 'all';
    const threadId = urlObj.searchParams.get('threadId') || null;
    const category = urlObj.searchParams.get('category') || null;
    return sendJson(res, 200, lcmGrep(q, { scope, threadId, category, limit: 25 }));
  }
  const lcmDescMatch = pathname.match(/^\/api\/lcm\/describe\/([^/]+)$/);
  if (lcmDescMatch && method === 'GET') {
    const info = lcmDescribe(decodeURIComponent(lcmDescMatch[1]));
    return info ? sendJson(res, 200, info) : sendJson(res, 404, { error: 'Summary not found' });
  }
  const lcmExpMatch = pathname.match(/^\/api\/lcm\/expand\/([^/]+)$/);
  if (lcmExpMatch && method === 'GET') {
    const exp = lcmExpand(decodeURIComponent(lcmExpMatch[1]), { maxMessages: 80 });
    return exp ? sendJson(res, 200, exp) : sendJson(res, 404, { error: 'Summary not found' });
  }

  // Hermes-Style Self-Evolving Skill Drafts (list / distill / approve / delete)
  if (method === 'GET' && pathname === '/api/skills/drafts') {
    const status = urlObj.searchParams.get('status') || 'all';
    return sendJson(res, 200, { drafts: listSkillDrafts({ status }) });
  }
  if (method === 'POST' && pathname === '/api/skills/distill') {
    const body = await readBody(req);
    if (body.thread_id) {
      const draft = distillSkillFromThread(String(body.thread_id));
      return sendJson(res, 201, { draft, drafts: listSkillDrafts({ status: 'all' }) });
    }
    const created = distillRecurringSkills({ limit: Number(body.limit || 3) });
    return sendJson(res, 200, { created, drafts: listSkillDrafts({ status: 'all' }) });
  }
  const draftMatch = pathname.match(/^\/api\/skills\/drafts\/([^/]+)(?:\/(approve))?$/);
  if (draftMatch) {
    const draftId = decodeURIComponent(draftMatch[1]);
    const subAction = draftMatch[2] || '';
    if (method === 'POST' && subAction === 'approve') {
      const body = await readBody(req);
      return sendJson(res, 200, approveSkillDraft(draftId, body));
    }
    if (method === 'DELETE' && !subAction) {
      return sendJson(res, 200, deleteSkillDraft(draftId));
    }
  }

  // Local Integrated Skills (Antigravity + Codex + Agents + Plugins)
  if (method === 'GET' && pathname === '/api/skills') {
    const refresh = urlObj.searchParams.get('refresh') === '1';
    return sendJson(res, 200, getSkillsCatalog({ forceRefresh: refresh }));
  }
  if (method === 'POST' && pathname === '/api/skills/refresh') {
    return sendJson(res, 200, refreshSkillsCatalog());
  }
  const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
  if (skillMatch) {
    const skillId = decodeURIComponent(skillMatch[1]);
    if (method === 'GET') {
      const detail = getSkillDetail(skillId);
      return detail ? sendJson(res, 200, { skill: detail }) : sendJson(res, 404, { error: 'Skill not found' });
    }
    if (method === 'PATCH') {
      const body = await readBody(req);
      const updated = updateSkillPreference(skillId, body);
      return updated ? sendJson(res, 200, { skill: updated }) : sendJson(res, 404, { error: 'Skill not found' });
    }
  }

  // Universal External Agent Conversations Importer (Antigravity / Codex / Claude Code / Cursor / File)
  if (method === 'GET' && pathname === '/api/imports/discover') {
    if (authCtx.isRemote) {
      return sendJson(res, 403, { error: '本机外部 Agent 目录扫描仅限电脑本机调用' });
    }
    const source = urlObj.searchParams.get('source') || 'all';
    const query = urlObj.searchParams.get('q') || '';
    const limit = Number(urlObj.searchParams.get('limit') || 100);
    const data = await discoverExternalConversations({ source, query, limit });
    return sendJson(res, 200, data);
  }

  if (method === 'POST' && pathname === '/api/imports/run') {
    if (authCtx.isRemote) {
      return sendJson(res, 403, { error: '本机外部 Agent 对话导入仅限电脑本机调用' });
    }
    const body = await readBody(req);
    const out = await importExternalConversations({
      items: Array.isArray(body.items) ? body.items : [],
      category: String(body.category || ''),
      extractMemory: body.extract_memory !== false,
    });
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && pathname === '/api/imports/file') {
    const body = await readBody(req, 12 * 1024 * 1024);
    const out = importFromFilePayload({
      filename: String(body.filename || 'imported.md'),
      content: String(body.content || ''),
      title: String(body.title || ''),
      category: String(body.category || ''),
      extractMemory: body.extract_memory !== false,
    });
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && pathname === '/api/imports/antigravity/sync') {
    if (authCtx.isRemote) {
      return sendJson(res, 403, { error: 'Antigravity 全量同步仅限电脑本机调用' });
    }
    const out = await runFullAntigravitySync();
    return sendJson(res, out.ok ? 200 : 500, out);
  }

  // Antigravity Zero-Impact Import Manifest Status
  if (method === 'GET' && pathname === '/api/imports/antigravity') {
    const manifestPath = path.join(ROOT_DIR, 'data', 'imports', 'antigravity', 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return sendJson(res, 200, { imported: false, totals: null });
    }
    try {
      const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      return sendJson(res, 200, {
        imported: true,
        imported_at: data.imported_at,
        totals: data.totals,
        by_origin: data.by_origin,
        by_category: data.by_category,
      });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  // Remote Mobile PWA Pairing & Zero-Trust Tailscale Management
  if (method === 'GET' && pathname === '/api/remote/session') {
    const settings = getSettings();
    const isRemote = Boolean(authCtx.isRemote);
    const authenticated = !isRemote || Boolean(authCtx.device);
    const extraHeaders = {};
    if (isRemote && authCtx.device) {
      const bearer = extractBearerToken(req);
      const cookies = parseCookies(req.headers.cookie);
      if (bearer && cookies.corda_device_session !== bearer) {
        extraHeaders['Set-Cookie'] = buildDeviceCookie(bearer, isRequestOverHttps(req));
      }
    }
    return sendJson(
      res,
      200,
      {
        is_remote: isRemote,
        authenticated,
        remote_enabled: settings.remote?.enabled !== false,
        allow_terminal: !isRemote || Boolean(settings.remote?.allowTerminalExec),
        // Never leak real host machine name to unauthenticated remote visitors
        host_name: authenticated ? os.hostname() : 'Corda Host',
        device: authCtx.device
          ? {
              id: authCtx.device.id,
              name: authCtx.device.name,
              token_prefix: authCtx.device.token_prefix,
              tailscale_user: authCtx.device.tailscale_user,
              last_seen_at: authCtx.device.last_seen_at,
            }
          : null,
      },
      extraHeaders
    );
  }

  if (method === 'POST' && pathname === '/api/remote/pair') {
    const body = await readBody(req);
    const result = redeemPairingCode({
      code: body.code,
      deviceName: body.device_name,
      userAgent: req.headers['user-agent'] || '',
      ip: getClientIp(req),
      tailscaleUser: String(req.headers['tailscale-user-login'] || ''),
    });
    if (!result.ok) {
      return sendJson(res, result.status || 401, { error: result.error });
    }
    const overHttps = isRequestOverHttps(req);
    broadcastEvent('remote_devices_changed', {
      action: 'paired',
      device: result.device,
    });
    return sendJson(
      res,
      200,
      {
        ok: true,
        token: result.token,
        device: result.device,
        host_name: os.hostname(),
      },
      {
        'Set-Cookie': buildDeviceCookie(result.token, overHttps),
      }
    );
  }

  if (method === 'POST' && pathname === '/api/remote/logout') {
    const overHttps = isRequestOverHttps(req);
    if (authCtx.device?.id) {
      revokeRemoteDevice(authCtx.device.id);
      broadcastEvent('remote_devices_changed', {
        action: 'revoked',
        device_id: authCtx.device.id,
      });
    }
    return sendJson(
      res,
      200,
      { ok: true },
      {
        'Set-Cookie': buildDeviceCookie('', overHttps),
      }
    );
  }

  if (method === 'GET' && pathname === '/api/remote/status') {
    const settings = getSettings();
    const [tailscale, vps] = await Promise.all([getTailscaleStatus(PORT), getVpsTunnelStatus()]);
    const preferredBaseUrl =
      (vps.active && vps.url) ||
      (tailscale.funnel_active && tailscale.serve_url) ||
      tailscale.recommended_base_url ||
      vps.url ||
      `http://127.0.0.1:${PORT}`;
    return sendJson(res, 200, {
      remote: settings.remote || { enabled: true, allowTerminalExec: false, customBaseUrl: '' },
      tailscale,
      vps,
      apk: getAndroidApkInfo(),
      preferred_base_url: preferredBaseUrl,
      devices: listRemoteDevices(),
      active_pairing: getActivePairingSession(),
      port: PORT,
    });
  }

  if (method === 'POST' && pathname === '/api/remote/pairing-code') {
    const body = await readBody(req);
    const [tailscale, vps] = await Promise.all([getTailscaleStatus(PORT), getVpsTunnelStatus()]);
    const defaultBase =
      (vps.active && vps.url) ||
      (tailscale.funnel_active && tailscale.serve_url) ||
      tailscale.recommended_base_url ||
      vps.url ||
      `http://127.0.0.1:${PORT}`;
    const baseUrl = String(body.base_url || defaultBase).trim();
    const pairing = createPairingSession({ baseUrl });
    return sendJson(res, 201, { pairing, tailscale, vps });
  }

  if (method === 'GET' && pathname === '/api/remote/devices') {
    return sendJson(res, 200, { devices: listRemoteDevices() });
  }

  if (method === 'POST' && pathname === '/api/remote/devices/revoke-all') {
    const out = revokeAllRemoteDevices();
    broadcastEvent('remote_devices_changed', { action: 'revoked_all' });
    return sendJson(res, 200, out);
  }

  const remoteDevMatch = pathname.match(/^\/api\/remote\/devices\/([^/]+)$/);
  if (remoteDevMatch && method === 'DELETE') {
    const devId = decodeURIComponent(remoteDevMatch[1]);
    const out = revokeRemoteDevice(devId);
    broadcastEvent('remote_devices_changed', { action: 'revoked', device_id: devId });
    return sendJson(res, 200, out);
  }

  if (method === 'POST' && pathname === '/api/remote/tailscale/enable') {
    const body = await readBody(req);
    const out = body.mode === 'funnel' ? await enableTailscaleFunnel(PORT) : await enableTailscaleServe(PORT);
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && pathname === '/api/remote/tailscale/funnel') {
    const out = await enableTailscaleFunnel(PORT);
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && pathname === '/api/remote/tailscale/disable') {
    const out = await disableTailscaleServe(PORT);
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && pathname === '/api/remote/vps/enable') {
    const out = await enableVpsTunnel();
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && pathname === '/api/remote/vps/disable') {
    const out = await disableVpsTunnel();
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // Sleep-Time Consolidation Trigger
  if (method === 'POST' && pathname === '/api/sleep-cycle') {
    const body = await readBody(req);
    const summary = await runSleepTimeCycle({ forceCompact: Boolean(body.force), trigger: 'manual' });
    return sendJson(res, 200, summary);
  }

  // ============================================================================
  // Corda APIs: Worktree Cleanup, Review Annotations, Needs-You, Automations,
  // Interactive PTY Host, SSH Compute Hosts, Task Traces & 3-Tier Local Extensions
  // ============================================================================

  // 1. Production Worktree Cleanup Policy (Preview & Run)
  if (method === 'GET' && pathname === '/api/worktrees/cleanup/preview') {
    return sendJson(res, 200, previewWorktreeCleanup());
  }
  if (method === 'POST' && pathname === '/api/worktrees/cleanup/run') {
    const body = await readBody(req);
    return sendJson(res, 200, runWorktreeCleanup({
      dryRun: Boolean(body.dry_run),
      removeMerged: body.remove_merged,
      maxAgeDays: body.max_age_days,
      keepWhenUntracked: body.keep_when_untracked,
    }));
  }

  // 2. Line-Level Review Annotations (Diff & Markdown Report -> Batch Dispatch)
  if (method === 'GET' && pathname === '/api/annotations') {
    return sendJson(res, 200, {
      annotations: listReviewAnnotations({
        threadId: urlObj.searchParams.get('threadId') || null,
        deliverableId: urlObj.searchParams.get('deliverableId') || null,
        status: urlObj.searchParams.get('status') || 'all',
      }),
    });
  }
  if (method === 'POST' && pathname === '/api/annotations') {
    const body = await readBody(req);
    const annotation = createReviewAnnotation(body || {});
    return sendJson(res, 201, { annotation });
  }
  if (method === 'POST' && pathname === '/api/annotations/dispatch') {
    const body = await readBody(req);
    const threadId = String(body.thread_id || 'main');
    const deliverableId = body.deliverable_id ? String(body.deliverable_id) : null;
    const open = listReviewAnnotations({ threadId, deliverableId, status: 'open' });
    if (open.length === 0) {
      return sendJson(res, 400, { error: '当前没有待发回的开放行级批注' });
    }
    const revisionPrompt = buildAnnotationsRevisionPrompt(open, body.extra_note || '');
    const submitted = submitThreadTurn(threadId, revisionPrompt, {
      autoFoldToMain: threadId !== 'main',
      queueMode: 'parallel',
    });
    markAnnotationsSent(open.map((a) => a.id));
    if (body.sync) {
      const resTurn = await submitted.promise;
      return sendJson(res, 200, { ok: true, dispatched_count: open.length, thread_id: threadId, result: resTurn });
    }
    submitted.promise.catch(() => {});
    return sendJson(res, 202, {
      ok: true,
      accepted: true,
      dispatched_count: open.length,
      thread_id: threadId,
      run_id: submitted.run_id || null,
    });
  }
  const annDelMatch = pathname.match(/^\/api\/annotations\/([^/]+)$/);
  if (annDelMatch && method === 'DELETE') {
    return sendJson(res, 200, deleteReviewAnnotation(decodeURIComponent(annDelMatch[1])));
  }

  if (method === 'GET' && pathname === '/api/executions') {
    const tasks = listExecutions({
      threadId: urlObj.searchParams.get('threadId'),
      workflowId: urlObj.searchParams.get('workflowId'),
      limit: urlObj.searchParams.get('limit') || 60,
    });
    return sendJson(res, 200, { tasks });
  }
  const execution = pathname.match(/^\/api\/executions\/(task_[\da-f-]+)\/(retry|resume|acknowledge)$/);
  if (method === 'POST' && execution) {
    const body = await readBody(req);
    if (!body?.attempt_id || typeof body.attempt_id !== 'string') {
      return sendJson(res, 400, { error: '请提供本次执行标识' });
    }
    try {
      if (execution[2] === 'acknowledge') {
        acknowledgeExecution(execution[1], body.attempt_id);
        return sendJson(res, 200, { ok: true });
      }
      const submitted = retryExecution(execution[1], body.attempt_id, { resume: execution[2] === 'resume' });
      submitted.promise.catch(() => {}); // Lifecycle and errors are recorded in the timeline.
      return sendJson(res, 202, { accepted: true, task_id: submitted.task_id, run_id: submitted.run_id });
    } catch (err) {
      return sendJson(res, 409, { error: err.message });
    }
  }

  // 3. Unified "Needs You" Approval & Decision Inbox
  if (method === 'GET' && pathname === '/api/needs-you') {
    return sendJson(res, 200, getNeedsYouInbox({ ptySessions: listPtySessions() }));
  }

  // 4. Scheduled Automations (Cron / Interval / Webhook)
  if (method === 'GET' && pathname === '/api/automations') {
    return sendJson(res, 200, {
      automations: listAutomations(),
      recent_runs: listAutomationRuns(null, 20),
    });
  }
  if (method === 'POST' && pathname === '/api/automations') {
    const body = await readBody(req);
    const automation = createAutomation(body || {});
    return sendJson(res, 201, { automation });
  }
  if (method === 'GET' && pathname === '/api/automations/runs') {
    const autoId = urlObj.searchParams.get('automationId') || null;
    return sendJson(res, 200, { runs: listAutomationRuns(autoId, 40) });
  }
  const autoMatch = pathname.match(/^\/api\/automations\/([^/]+)(?:\/(trigger|runs))?$/);
  if (autoMatch) {
    const autoId = decodeURIComponent(autoMatch[1]);
    const subAction = autoMatch[2] || '';
    if (method === 'PATCH' && !subAction) {
      const body = await readBody(req);
      const updated = updateAutomation(autoId, body || {});
      return updated ? sendJson(res, 200, { automation: updated }) : sendJson(res, 404, { error: 'Automation not found' });
    }
    if (method === 'DELETE' && !subAction) {
      return sendJson(res, 200, deleteAutomation(autoId));
    }
    if (method === 'GET' && subAction === 'runs') {
      return sendJson(res, 200, { runs: listAutomationRuns(autoId, 30) });
    }
    if (method === 'POST' && subAction === 'trigger') {
      const body = await readBody(req);
      const out = await triggerAutomation(autoId, {
        triggerSource: body.trigger || 'manual',
        extraPrompt: body.extra_prompt || '',
        sync: Boolean(body.sync),
      });
      return sendJson(res, body.sync ? 200 : 202, out);
    }
  }

  // 5. Reattachable Interactive PTY Sessions
  if (method === 'GET' && pathname === '/api/pty/sessions') {
    const threadId = urlObj.searchParams.get('threadId') || null;
    return sendJson(res, 200, { sessions: listPtySessions({ threadId }) });
  }
  if (method === 'POST' && pathname === '/api/pty/sessions') {
    const body = await readBody(req);
    const session = createPtySession({
      thread_id: body.thread_id || 'main',
      title: body.title || '',
      command: body.command || '',
      cwd: body.cwd || process.cwd(),
      cols: body.cols || 100,
      rows: body.rows || 28,
    });
    return sendJson(res, 201, { session });
  }
  const ptyMatch = pathname.match(/^\/api\/pty\/sessions\/([^/]+)(?:\/(input|resize))?$/);
  if (ptyMatch) {
    const ptyId = decodeURIComponent(ptyMatch[1]);
    const subAction = ptyMatch[2] || '';
    if (method === 'GET' && !subAction) {
      const s = getPtySession(ptyId, { includeScrollback: true });
      return s ? sendJson(res, 200, { session: s }) : sendJson(res, 404, { error: 'PTY session not found' });
    }
    if (method === 'POST' && subAction === 'input') {
      const body = await readBody(req);
      if (body.expected_prompt_at !== undefined) {
        const current = getPtySession(ptyId, { includeScrollback: false });
        if (current?.status !== 'needs_input' || current.updated_at !== body.expected_prompt_at) {
          return sendJson(res, 409, { error: '终端提示已变化，请重新查看' });
        }
      }
      const out = writePtyInput(ptyId, body.data ?? '');
      return sendJson(res, out.ok ? 200 : 400, out);
    }
    if (method === 'POST' && subAction === 'resize') {
      const body = await readBody(req);
      const out = resizePtySession(ptyId, body.cols, body.rows);
      return sendJson(res, out.ok ? 200 : 400, out);
    }
    if (method === 'DELETE' && !subAction) {
      return sendJson(res, 200, closePtySession(ptyId));
    }
  }

  // 6. Compute Hosts & Remote SSH Execution Routing (Local + DGX / Jetson / SSH)
  if (method === 'GET' && pathname === '/api/hosts') {
    return sendJson(res, 200, { hosts: listComputeHosts() });
  }
  if (method === 'POST' && pathname === '/api/hosts') {
    const body = await readBody(req);
    const host = upsertComputeHost(body || {});
    return sendJson(res, 201, { host });
  }
  const hostMatch = pathname.match(/^\/api\/hosts\/([^/]+)(?:\/(probe|exec))?$/);
  if (hostMatch) {
    const hostId = decodeURIComponent(hostMatch[1]);
    const subAction = hostMatch[2] || '';
    if (method === 'DELETE' && !subAction) {
      return sendJson(res, 200, deleteComputeHost(hostId));
    }
    if (method === 'POST' && subAction === 'probe') {
      const out = await probeComputeHost(hostId);
      return sendJson(res, 200, out);
    }
    if (method === 'POST' && subAction === 'exec') {
      const body = await readBody(req);
      const out = await execOnComputeHost(hostId, body.command, {
        cwd: body.cwd || '',
        timeoutMs: Number(body.timeout_ms || 20000),
      });
      return sendJson(res, 200, out);
    }
  }

  // 7. Task Execution Traces
  if (method === 'GET' && pathname === '/api/traces') {
    const threadId = urlObj.searchParams.get('threadId') || null;
    const limit = Number(urlObj.searchParams.get('limit') || 40);
    return sendJson(res, 200, { traces: listTaskTraces({ threadId, limit }) });
  }

  // 8. Three-Tier Local Extensions (Theme Packs + Sandboxed UI Widgets) & Host Telemetry
  if (method === 'GET' && pathname === '/api/extensions') {
    return sendJson(res, 200, listExtensions());
  }
  const extMatch = pathname.match(/^\/api\/extensions\/([^/]+)\/(toggle|widget)$/);
  if (extMatch) {
    const extId = decodeURIComponent(extMatch[1]);
    const subAction = extMatch[2];
    if (method === 'POST' && subAction === 'toggle') {
      const body = await readBody(req);
      const out = toggleExtension(extId, body || {});
      return sendJson(res, out.ok ? 200 : out.code === 'approval_required' ? 409 : 404, out);
    }
    if (method === 'GET' && subAction === 'widget') {
      const html = renderSandboxedWidgetHtml(extId);
      if (!html) return sendJson(res, 404, { error: 'Widget not found' });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "sandbox allow-scripts; default-src 'unsafe-inline' data: blob:; img-src data: blob:; connect-src 'none';",
      });
      res.end(html);
      return;
    }
  }
  if (method === 'GET' && pathname === '/api/telemetry/host') {
    const host = getLocalHostTelemetry();
    const threads = listThreads({ includeArchived: false });
    const active = getActiveRunIds();
    const ny = getNeedsYouInbox({ ptySessions: listPtySessions() });
    return sendJson(res, 200, {
      host,
      active_runs: active.length,
      sub_threads: threads.filter((t) => t.kind === 'sub').length,
      needs_you: ny.total,
      nodes: threads
        .filter((t) => t.kind === 'sub')
        .slice(0, 10)
        .map((t) => ({ id: t.id, title: t.title, running: active.includes(t.id), status: t.status })),
    });
  }

  return sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
}

export function startServer(port = PORT, host = HOST) {
  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${host}:${port}`);
      if (urlObj.pathname.startsWith('/api/')) {
        const authCtx = verifyRequestSecurity(req, res, urlObj);
        if (!authCtx.ok) return;
        await handleApi(req, res, urlObj, authCtx);
        return;
      }
      const hostHeader = req.headers.host || '';
      const isLocal = isLocalHostName(hostHeader);
      if (!isLocal && !isAllowedRemoteHostHeader(hostHeader, getSettings())) {
        sendJson(res, 403, { error: 'Forbidden host header' });
        return;
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && urlObj.pathname === '/downloads/Corda-Mobile.apk') {
        const apkInfo = getAndroidApkInfo();
        if (!apkInfo.available) {
          sendJson(res, 404, { error: 'Android APK 尚未构建，请先运行 npm run build:android' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Length': String(apkInfo.size_bytes),
          'Content-Disposition': 'attachment; filename="Corda-Mobile.apk"',
          'Cache-Control': 'no-cache',
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          fs.createReadStream(ANDROID_APK_PATH).pipe(res);
        }
        return;
      }
      serveStatic(urlObj.pathname, res, { isRemote: !isLocal });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  });

  // A second daemon that cannot bind must not reset another daemon's live runs.
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      try {
        getDb();
        const recoveredIds = recoverOrphanedRuns();
        if (recoveredIds.length > 0) {
          console.log(`✦ Corda recovered ${recoveredIds.length} orphaned running thread(s): ${recoveredIds.join(', ')}`);
        }
        syncMarkdownMirror();
        startSleepTimeDaemon();
        startAutomationsDaemon((targetThreadId, promptText, opts) =>
          runThreadTurn(targetThreadId, promptText, opts)
        );
        activeHttpServerRef = server;
        server.on('close', () => {
          if (activeHttpServerRef === server) activeHttpServerRef = null;
          closeAllPtySessions();
        });
        resumePendingTurns();
        console.log(`✦ Corda ${CORDA_VERSION} Server listening at http://${host}:${server.address().port}`);
        resolve(server);
      } catch (err) {
        server.close();
        reject(err);
      }
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer();
}
