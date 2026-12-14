/**
 * Corda Zero-Trust Remote Access & Tailscale Serve Engine.
 * - Zero external dependencies (Node.js 22 built-in crypto, child_process, os, sqlite).
 * - Single-use 5-minute pairing codes (rate-limited per IP) -> 256-bit hashed device tokens.
 * - Native Tailscale detection + one-click `tailscale serve` HTTPS reverse proxy management.
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDb, getSettings, ROOT_DIR } from './db.mjs';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PAIR_TTL_MS = 5 * 60 * 1000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_PAIR_FAILURES_PER_WINDOW = 10;
const MAX_GLOBAL_FAILURES_PER_CODE = 5;
const VPS_TUNNEL_CONFIG_PATH = path.join(ROOT_DIR, 'data', 'vps-tunnel.json');

// In-memory active one-time pairing codes: Map<normalizedCode, { code, formatted, created_at, expires_at, base_url }>
const activePairingCodes = new Map();
// Global wrong-guess counter for currently active codes (auto-invalidates codes after 5 failed guesses)
let globalCodeFailureCount = 0;
// Per-IP failed pairing attempt timestamps
const pairFailureBuckets = new Map();
// Throttle last_seen_at writes (at most once per 30s per device)
const lastTouchMap = new Map();

export function readVpsTunnelConfig() {
  try {
    if (!fs.existsSync(VPS_TUNNEL_CONFIG_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(VPS_TUNNEL_CONFIG_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      enabled: parsed.enabled !== false,
      domain: String(parsed.domain || '').trim().toLowerCase(),
      url: String(parsed.url || '').trim().replace(/\/+$/, ''),
      vps_host: String(parsed.vps_host || '').trim(),
      remote_port: Number(parsed.remote_port || 14319),
      service_name: String(parsed.service_name || 'corda-vps-tunnel.service').trim(),
      label: String(parsed.label || '自有 VPS 直连 HTTPS').trim(),
    };
  } catch {
    return null;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}

function normalizePairCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

function sweepExpiredCodes() {
  const now = Date.now();
  for (const [key, entry] of activePairingCodes.entries()) {
    if (entry.expires_at_ms <= now) {
      activePairingCodes.delete(key);
    }
  }
}

function execFileAsync(bin, args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error?.code ?? 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: error ? error.message : '',
      });
    });
  });
}

export function parseCookies(rawHeader) {
  const out = {};
  const str = String(rawHeader || '');
  if (!str) return out;
  for (const part of str.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function extractHostname(rawHost) {
  const h = String(rawHost || '').trim().toLowerCase();
  if (!h) return '';
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 ? h.slice(0, end + 1) : h;
  }
  return h.split(':')[0];
}

export function isLocalHostName(rawHost) {
  const host = extractHostname(rawHost);
  if (!host) return true;
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

export function isTailscaleIp(host) {
  const m = String(host || '').match(/^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const second = Number(m[1]);
  const third = Number(m[2]);
  const fourth = Number(m[3]);
  // Tailscale CGNAT range: 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
  return second >= 64 && second <= 127 && third <= 255 && fourth <= 255;
}

export function isTailscaleHostName(rawHost) {
  const host = extractHostname(rawHost);
  if (!host) return false;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net$/.test(host)) return true;
  if (isTailscaleIp(host)) return true;
  return false;
}

export function isAllowedRemoteHostHeader(rawHost, settings = getSettings()) {
  const host = extractHostname(rawHost);
  if (!host || isLocalHostName(host)) return false;
  if (isTailscaleHostName(host)) return true;
  const vpsCfg = readVpsTunnelConfig();
  if (vpsCfg?.enabled && vpsCfg.domain && vpsCfg.domain === host) return true;
  const customBase = String(settings?.remote?.customBaseUrl || '').trim();
  if (customBase) {
    try {
      const parsed = new URL(customBase);
      if (parsed.hostname.toLowerCase() === host) return true;
    } catch {
      // ignore invalid custom URL
    }
  }
  return false;
}

export function isAllowedRemoteOrigin(rawOrigin, requestHost, settings = getSettings()) {
  const o = String(rawOrigin || '').trim();
  if (!o) return true;
  try {
    const parsed = new URL(o);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const reqHostname = extractHostname(requestHost);
    if (reqHostname && parsed.hostname.toLowerCase() === reqHostname) {
      return isAllowedRemoteHostHeader(parsed.host, settings) || isLocalHostName(parsed.host);
    }
    return isAllowedRemoteHostHeader(parsed.host, settings);
  } catch {
    return false;
  }
}

export function isRequestOverHttps(req) {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xfProto === 'https') return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  return Boolean(req.socket?.encrypted);
}

export function inferDeviceLabelFromUa(rawUa) {
  const ua = String(rawUa || '');
  let osLabel = 'Mobile Device';
  if (/iPhone/i.test(ua)) osLabel = 'iPhone';
  else if (/iPad/i.test(ua)) osLabel = 'iPad';
  else if (/Android/i.test(ua)) {
    const modelMatch = ua.match(/Android [^;]+;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
    const cleaned = modelMatch?.[1]?.trim();
    osLabel = cleaned && cleaned.length <= 28 && !/^K$/i.test(cleaned) ? `Android (${cleaned})` : 'Android 手机';
  } else if (/Macintosh/i.test(ua)) osLabel = 'Mac';
  else if (/Windows/i.test(ua)) osLabel = 'Windows';
  else if (/Linux/i.test(ua)) osLabel = 'Linux';

  let browser = '';
  if (/EdgA?|Edge/i.test(ua)) browser = 'Edge';
  else if (/CriOS|Chrome/i.test(ua)) browser = 'Chrome';
  else if (/FxiOS|Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  return browser ? `${osLabel} · ${browser}` : osLabel;
}

export function listRemoteDevices() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, user_agent, token_prefix, tailscale_user, last_ip, created_at, last_seen_at, revoked_at
       FROM remote_devices
       WHERE revoked_at IS NULL
       ORDER BY last_seen_at DESC, created_at DESC`
    )
    .all();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    user_agent: r.user_agent,
    token_prefix: r.token_prefix,
    tailscale_user: r.tailscale_user,
    last_ip: r.last_ip,
    created_at: r.created_at,
    last_seen_at: r.last_seen_at,
  }));
}

export function verifyRemoteDeviceToken(rawToken, meta = {}) {
  const token = String(rawToken || '').trim();
  if (!token || token.length < 24) return null;
  const hash = sha256Hex(token);
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, name, user_agent, token_prefix, tailscale_user, last_ip, created_at, last_seen_at
       FROM remote_devices
       WHERE token_hash = ? AND revoked_at IS NULL`
    )
    .get(hash);
  if (!row) return null;

  const now = Date.now();
  const lastTouch = lastTouchMap.get(row.id) || 0;
  if (now - lastTouch > 30000) {
    lastTouchMap.set(row.id, now);
    const ts = nowIso();
    const nextIp = String(meta.ip || row.last_ip || '').slice(0, 64);
    const nextTsUser = String(meta.tailscaleUser || row.tailscale_user || '').slice(0, 128);
    try {
      db.prepare(`UPDATE remote_devices SET last_seen_at = ?, last_ip = ?, tailscale_user = ? WHERE id = ?`).run(
        ts,
        nextIp,
        nextTsUser,
        row.id
      );
      row.last_seen_at = ts;
      row.last_ip = nextIp;
      row.tailscale_user = nextTsUser;
    } catch {
      // ignore transient touch failure
    }
  }
  return row;
}

export function revokeRemoteDevice(deviceId) {
  const db = getDb();
  const res = db
    .prepare(`UPDATE remote_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
    .run(nowIso(), String(deviceId || ''));
  lastTouchMap.delete(String(deviceId || ''));
  return { ok: true, revoked: res.changes > 0 };
}

export function revokeAllRemoteDevices() {
  const db = getDb();
  const res = db
    .prepare(`UPDATE remote_devices SET revoked_at = ? WHERE revoked_at IS NULL`)
    .run(nowIso());
  lastTouchMap.clear();
  activePairingCodes.clear();
  return { ok: true, revoked_count: res.changes };
}

export function getActivePairingSession() {
  sweepExpiredCodes();
  let newest = null;
  for (const entry of activePairingCodes.values()) {
    if (!newest || entry.created_at_ms > newest.created_at_ms) newest = entry;
  }
  if (!newest) return null;
  return {
    code: newest.formatted,
    created_at: newest.created_at,
    expires_at: newest.expires_at,
    remaining_seconds: Math.max(0, Math.round((newest.expires_at_ms - Date.now()) / 1000)),
    base_url: newest.base_url,
    mobile_url: newest.mobile_url,
    pair_url: newest.pair_url,
  };
}

export function createPairingSession({ baseUrl = '', ttlMs = PAIR_TTL_MS } = {}) {
  sweepExpiredCodes();
  // Keep at most 2 active codes so refreshing replaces older stale ones cleanly
  if (activePairingCodes.size >= 2) {
    const oldestKey = activePairingCodes.keys().next().value;
    if (oldestKey) activePairingCodes.delete(oldestKey);
  }
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  const now = Date.now();
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const mobileUrl = cleanBase ? `${cleanBase}/mobile` : '/mobile';
  const pairUrl = cleanBase ? `${cleanBase}/mobile?pair=${encodeURIComponent(formatted)}` : `/mobile?pair=${encodeURIComponent(formatted)}`;

  const entry = {
    raw,
    formatted,
    created_at_ms: now,
    created_at: new Date(now).toISOString(),
    expires_at_ms: now + ttlMs,
    expires_at: new Date(now + ttlMs).toISOString(),
    base_url: cleanBase,
    mobile_url: mobileUrl,
    pair_url: pairUrl,
  };
  activePairingCodes.set(raw, entry);
  globalCodeFailureCount = 0;
  return {
    code: entry.formatted,
    created_at: entry.created_at,
    expires_at: entry.expires_at,
    remaining_seconds: Math.round(ttlMs / 1000),
    base_url: entry.base_url,
    mobile_url: entry.mobile_url,
    pair_url: entry.pair_url,
  };
}

function checkRateLimit(ip) {
  const key = String(ip || 'unknown');
  const now = Date.now();
  const prev = (pairFailureBuckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  pairFailureBuckets.set(key, prev);
  return prev.length < MAX_PAIR_FAILURES_PER_WINDOW;
}

function recordPairFailure(ip) {
  const key = String(ip || 'unknown');
  const now = Date.now();
  const prev = (pairFailureBuckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  prev.push(now);
  pairFailureBuckets.set(key, prev);
  if (activePairingCodes.size > 0) {
    globalCodeFailureCount += 1;
    if (globalCodeFailureCount >= MAX_GLOBAL_FAILURES_PER_CODE) {
      // Anti-brute-force circuit breaker: burn all active codes after 5 wrong guesses across any IP
      activePairingCodes.clear();
      globalCodeFailureCount = 0;
      return true;
    }
  }
  return false;
}

export function redeemPairingCode({ code, deviceName = '', userAgent = '', ip = '', tailscaleUser = '' } = {}) {
  sweepExpiredCodes();
  if (!checkRateLimit(ip)) {
    return { ok: false, status: 429, error: '配对尝试过于频繁，请 10 分钟后再试' };
  }
  const norm = normalizePairCode(code);
  if (norm.length < 6) {
    const burned = recordPairFailure(ip);
    return {
      ok: false,
      status: 400,
      error: burned ? '配对码输错次数过多已自动作废，请在电脑端重新生成二维码' : '请输入电脑端显示的 8 位配对码',
    };
  }

  let matchedKey = null;
  for (const key of activePairingCodes.keys()) {
    if (key.length === norm.length) {
      const a = Buffer.from(key, 'utf8');
      const b = Buffer.from(norm, 'utf8');
      if (crypto.timingSafeEqual(a, b)) {
        matchedKey = key;
        break;
      }
    }
  }

  if (!matchedKey) {
    const burned = recordPairFailure(ip);
    return {
      ok: false,
      status: 401,
      error: burned
        ? '配对码连续输错 5 次已触发熔断作废，请在电脑端刷新二维码重试'
        : '配对码无效或已过期，请在电脑端刷新二维码重试',
    };
  }

  // Strictly single-use
  activePairingCodes.delete(matchedKey);
  globalCodeFailureCount = 0;

  const rawToken = `corda_dev_${crypto.randomBytes(28).toString('hex')}`;
  const tokenHash = sha256Hex(rawToken);
  const deviceId = `dev_${crypto.randomUUID().slice(0, 12)}`;
  const finalName = String(deviceName || '').trim().slice(0, 60) || inferDeviceLabelFromUa(userAgent);
  const ts = nowIso();

  const db = getDb();
  db.prepare(
    `INSERT INTO remote_devices (id, name, user_agent, token_hash, token_prefix, tailscale_user, last_ip, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    deviceId,
    finalName,
    String(userAgent || '').slice(0, 240),
    tokenHash,
    rawToken.slice(0, 16),
    String(tailscaleUser || '').slice(0, 128),
    String(ip || '').slice(0, 64),
    ts,
    ts
  );

  return {
    ok: true,
    status: 200,
    token: rawToken,
    device: {
      id: deviceId,
      name: finalName,
      token_prefix: rawToken.slice(0, 16),
      tailscale_user: String(tailscaleUser || ''),
      last_ip: String(ip || ''),
      created_at: ts,
      last_seen_at: ts,
    },
  };
}

function detectServeTargetPort(serveJson, port) {
  if (!serveJson || typeof serveJson !== 'object') {
    return { active: false, funnelActive: false, url: '', hostPort: '' };
  }
  const web = serveJson.Web || {};
  const allowFunnel = serveJson.AllowFunnel || {};
  for (const [hostPort, cfg] of Object.entries(web)) {
    const handlers = cfg?.Handlers || {};
    for (const handler of Object.values(handlers)) {
      const proxy = String(handler?.Proxy || '');
      if (proxy.includes(`:${port}`)) {
        const cleanHost = hostPort.replace(/:443$/, '');
        const funnelOn = Boolean(allowFunnel[hostPort] || allowFunnel[`${cleanHost}:443`]);
        return { active: true, funnelActive: funnelOn, url: `https://${cleanHost}`, hostPort };
      }
    }
  }
  return { active: false, funnelActive: false, url: '', hostPort: '' };
}

export async function getTailscaleStatus(port = 4319) {
  const user = os.userInfo()?.username || process.env.USER || 'user';
  const hostName = os.hostname();
  const manualServeCmd = `tailscale serve --bg http://127.0.0.1:${port}`;
  const manualFunnelCmd = `tailscale funnel --bg http://127.0.0.1:${port}`;
  const operatorCmd = `sudo tailscale set --operator=${user} && ${manualFunnelCmd}`;

  const statusRes = await execFileAsync('tailscale', ['status', '--json'], 4500);
  if (!statusRes.ok && /ENOENT/i.test(statusRes.error)) {
    return {
      installed: false,
      running: false,
      host_name: hostName,
      dns_name: '',
      tailscale_ips: [],
      https_capable: false,
      funnel_capable: false,
      serve_active: false,
      funnel_active: false,
      access_mode: 'off',
      serve_url: '',
      fallback_http_url: '',
      recommended_base_url: '',
      peers_count: 0,
      operator_cmd: operatorCmd,
      manual_serve_cmd: manualServeCmd,
      manual_funnel_cmd: manualFunnelCmd,
      status_text: '本机未检测到 Tailscale，请先安装并登录 Tailscale',
    };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(statusRes.stdout || '{}');
  } catch {
    parsed = null;
  }

  const running = parsed?.BackendState === 'Running';
  const dnsName = String(parsed?.Self?.DNSName || '').replace(/\.$/, '');
  const ips = Array.isArray(parsed?.TailscaleIPs) ? parsed.TailscaleIPs : [];
  const ipv4 = ips.find((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip)) || '';
  const certDomains = Array.isArray(parsed?.CertDomains) ? parsed.CertDomains : [];
  const capabilities = Array.isArray(parsed?.Self?.Capabilities) ? parsed.Self.Capabilities : [];
  const httpsCapable = Boolean(dnsName && certDomains.length > 0);
  const funnelCapable = Boolean(
    httpsCapable && capabilities.some((c) => c === 'funnel' || String(c).includes('/cap/funnel'))
  );
  const peersCount = parsed?.Peer ? Object.keys(parsed.Peer).length : 0;

  let serveActive = false;
  let funnelActive = false;
  let serveUrl = '';
  if (running) {
    const serveRes = await execFileAsync('tailscale', ['serve', 'status', '--json'], 4000);
    if (serveRes.ok) {
      try {
        const serveJson = JSON.parse(serveRes.stdout || '{}');
        const hit = detectServeTargetPort(serveJson, port);
        serveActive = hit.active;
        funnelActive = hit.funnelActive;
        serveUrl = hit.url;
      } catch {
        // ignore
      }
    }
  }

  const settings = getSettings();
  const customBase = String(settings?.remote?.customBaseUrl || '').trim().replace(/\/+$/, '');
  const httpsUrl = dnsName ? `https://${dnsName}` : '';
  const fallbackHttpUrl = ipv4 ? `http://${ipv4}:${port}` : '';
  const accessMode = funnelActive ? 'funnel' : serveActive ? 'serve' : 'off';
  const recommendedBaseUrl = customBase || (serveActive ? serveUrl : httpsCapable ? httpsUrl : fallbackHttpUrl);

  return {
    installed: true,
    running,
    host_name: hostName,
    dns_name: dnsName,
    tailscale_ips: ips,
    tailscale_ipv4: ipv4,
    https_capable: httpsCapable,
    funnel_capable: funnelCapable,
    serve_active: serveActive,
    funnel_active: funnelActive,
    access_mode: accessMode,
    serve_url: serveUrl || (serveActive ? httpsUrl : ''),
    https_url: httpsUrl,
    fallback_http_url: fallbackHttpUrl,
    recommended_base_url: recommendedBaseUrl,
    peers_count: peersCount,
    operator_cmd: operatorCmd,
    manual_serve_cmd: manualServeCmd,
    manual_funnel_cmd: manualFunnelCmd,
    status_text: !running
      ? `Tailscale 当前状态：${parsed?.BackendState || '未连接'}`
      : funnelActive
        ? `Tailscale Funnel 免 VPN 模式已就绪（手机可开梯子 / 4G/5G 扫码直连，受 Corda 零信任令牌锁保护）`
        : serveActive
          ? `Tailscale 私网模式已就绪（仅同账号 Tailscale VPN 设备可达）`
          : httpsCapable
            ? `Tailscale 在线（${ipv4}），可一键开启免 VPN Funnel 或私网 Serve`
            : `Tailscale 在线（${ipv4}），请在 Tailscale 控制台开启 MagicDNS 与 HTTPS Certificates`,
  };
}

export async function enableTailscaleServe(port = 4319) {
  const user = os.userInfo()?.username || process.env.USER || 'user';
  const target = `http://127.0.0.1:${port}`;
  const operatorCmd = `sudo tailscale set --operator=${user} && tailscale serve --bg ${target}`;

  // Clear Funnel if previously enabled so Serve mode is strictly tailnet-only
  await execFileAsync('tailscale', ['funnel', 'reset'], 5000);
  let res = await execFileAsync('tailscale', ['serve', '--bg', '--yes', target], 9000);
  if (!res.ok && /flag provided but not defined.*-yes/i.test(res.stderr + res.error)) {
    res = await execFileAsync('tailscale', ['serve', '--bg', target], 9000);
  }

  const combined = `${res.stderr}\n${res.stdout}\n${res.error}`.trim();
  const needsOperator = /access denied|permission denied|must be run as root|operator/i.test(combined);
  const status = await getTailscaleStatus(port);

  if (status.serve_active && !status.funnel_active) {
    return {
      ok: true,
      needs_operator: false,
      operator_cmd: operatorCmd,
      status,
      message: `已切换为 Tailscale 私网模式（仅同账号设备可达）：${status.serve_url}`,
    };
  }

  return {
    ok: false,
    needs_operator: needsOperator,
    operator_cmd: operatorCmd,
    status,
    error: needsOperator
      ? `当前普通用户尚无 tailscale serve 权限，请在终端执行一次授权命令即可永久生效：${operatorCmd}`
      : combined || '无法自动开启 Tailscale Serve，请检查 Tailscale 状态',
  };
}

export async function enableTailscaleFunnel(port = 4319) {
  const user = os.userInfo()?.username || process.env.USER || 'user';
  const target = `http://127.0.0.1:${port}`;
  const operatorCmd = `sudo tailscale set --operator=${user} && tailscale funnel --bg ${target}`;

  let res = await execFileAsync('tailscale', ['funnel', '--bg', '--yes', target], 12000);
  if (!res.ok && /flag provided but not defined.*-yes/i.test(res.stderr + res.error)) {
    res = await execFileAsync('tailscale', ['funnel', '--bg', target], 12000);
  }

  const combined = `${res.stderr}\n${res.stdout}\n${res.error}`.trim();
  const needsOperator = /access denied|permission denied|must be run as root|operator/i.test(combined);
  const status = await getTailscaleStatus(port);

  if (status.funnel_active) {
    return {
      ok: true,
      needs_operator: false,
      operator_cmd: operatorCmd,
      status,
      message: `已开启 Tailscale Funnel 免 VPN HTTPS 通道：${status.serve_url}`,
    };
  }

  return {
    ok: false,
    needs_operator: needsOperator,
    operator_cmd: operatorCmd,
    status,
    error: needsOperator
      ? `当前普通用户尚无 tailscale funnel 权限，请在终端执行一次授权命令即可永久生效：${operatorCmd}`
      : combined || '无法自动开启 Tailscale Funnel，请检查 Tailscale 账号是否已启用 Funnel',
  };
}

export async function disableTailscaleServe(port = 4319) {
  const user = os.userInfo()?.username || process.env.USER || 'user';
  await execFileAsync('tailscale', ['funnel', 'reset'], 5000);
  const res = await execFileAsync('tailscale', ['serve', 'reset'], 7000);
  const combined = `${res.stderr}\n${res.stdout}\n${res.error}`.trim();
  const needsOperator = /access denied|permission denied|must be run as root|operator/i.test(combined);
  const status = await getTailscaleStatus(port);
  return {
    ok: !status.serve_active && !status.funnel_active,
    needs_operator: needsOperator,
    operator_cmd: `sudo tailscale set --operator=${user} && tailscale funnel reset && tailscale serve reset`,
    status,
    message: !status.serve_active ? '已关闭 Tailscale HTTPS 映射（Serve & Funnel）' : '',
    error: status.serve_active ? combined || '关闭 Tailscale Serve/Funnel 失败' : '',
  };
}

export async function getVpsTunnelStatus() {
  const cfg = readVpsTunnelConfig();
  if (!cfg || !cfg.url) {
    return {
      configured: false,
      active: false,
      service_state: 'not-configured',
      domain: '',
      url: '',
      vps_host: '',
      remote_port: 14319,
      service_name: 'corda-vps-tunnel.service',
      status_text: '未配置自有 VPS 反向隧道',
    };
  }

  const stateRes = await execFileAsync('systemctl', ['--user', 'is-active', cfg.service_name], 3500);
  const rawState = (stateRes.stdout || stateRes.stderr || '').trim().split('\n')[0] || 'unknown';
  const active = stateRes.ok && rawState === 'active';

  return {
    configured: true,
    active,
    service_state: rawState,
    domain: cfg.domain,
    url: cfg.url,
    vps_host: cfg.vps_host,
    remote_port: cfg.remote_port,
    service_name: cfg.service_name,
    status_text: active
      ? `自有 VPS 加密直连已就绪（国内 4G/5G 免梯子可直连 · ${cfg.url}）`
      : `自有 VPS 反向隧道当前状态：${rawState}（可点击一键启动）`,
  };
}

export async function enableVpsTunnel() {
  const cfg = readVpsTunnelConfig();
  if (!cfg || !cfg.url) {
    return {
      ok: false,
      status: await getVpsTunnelStatus(),
      error: '尚未配置自有 VPS 反向隧道',
    };
  }
  const res = await execFileAsync('systemctl', ['--user', 'start', cfg.service_name], 8000);
  await new Promise((r) => setTimeout(r, 700));
  const status = await getVpsTunnelStatus();
  return {
    ok: status.active,
    status,
    message: status.active ? `已启动自有 VPS 加密隧道：${status.url}` : '',
    error: status.active ? '' : (res.stderr || res.error || '启动 VPS 隧道服务失败').trim(),
  };
}

export async function disableVpsTunnel() {
  const cfg = readVpsTunnelConfig();
  if (!cfg || !cfg.url) {
    return {
      ok: true,
      status: await getVpsTunnelStatus(),
      message: '未配置 VPS 隧道',
    };
  }
  const res = await execFileAsync('systemctl', ['--user', 'stop', cfg.service_name], 8000);
  const status = await getVpsTunnelStatus();
  return {
    ok: !status.active,
    status,
    message: !status.active ? '已停止自有 VPS 加密反向隧道' : '',
    error: status.active ? (res.stderr || res.error || '停止 VPS 隧道失败').trim() : '',
  };
}
