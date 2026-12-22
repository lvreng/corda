/**
 * Corda Decoupled Headless Daemon (`cordad`) Lifecycle Manager.
 * Inspired by Orca's daemon/shell separation:
 *  - Closing the Electron window destroys 100% of GPU/Renderer processes (0 idle GPU/RAM),
 *    while lightweight headless `cordad` (~40MB Node) keeps sub-threads, Sleep-Time,
 *    Automations, PTY sessions, and Mobile PWA / Android APK remote access alive!
 *  - Persists private runtime metadata (`pid`, `host`, `port`, `token`, `started_at`) in
 *    `data/cordad.json` (mode 0600) so Electron & `corda` CLI attach seamlessly.
 */

import { CORDA_VERSION } from './version.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ROOT_DIR } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DAEMON_STATE_PATH = path.join(DATA_DIR, 'cordad.json');
export const DAEMON_LOG_PATH = path.join(DATA_DIR, 'cordad.log');
const DEFAULT_HOST = process.env.PRISMCLAW_HOST || '127.0.0.1';
const DEFAULT_PORT = Number(process.env.PRISMCLAW_PORT || 4319);

export function readDaemonState() {
  try {
    if (!fs.existsSync(DAEMON_STATE_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(DAEMON_STATE_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeDaemonState(info) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload = {
      pid: process.pid,
      host: DEFAULT_HOST,
      port: DEFAULT_PORT,
      version: CORDA_VERSION,
      standalone: true,
      started_at: new Date().toISOString(),
      ...info,
    };
    fs.writeFileSync(DAEMON_STATE_PATH, JSON.stringify(payload, null, 2), { mode: 0o600 });
    try {
      fs.chmodSync(DAEMON_STATE_PATH, 0o600);
    } catch {
      // ignore on platforms without chmod
    }
    return payload;
  } catch {
    return null;
  }
}

export function clearDaemonState(expectedPid = null) {
  try {
    if (!fs.existsSync(DAEMON_STATE_PATH)) return;
    if (expectedPid != null) {
      const cur = readDaemonState();
      if (cur && Number(cur.pid) !== Number(expectedPid)) return;
    }
    fs.unlinkSync(DAEMON_STATE_PATH);
  } catch {
    // ignore
  }
}

export function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 1) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}

export async function probeDaemonHealth(host = DEFAULT_HOST, port = DEFAULT_PORT, timeoutMs = 1200) {
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (json?.app === 'corda' || json?.app === 'prismclaw') return json;
    return null;
  } catch {
    return null;
  }
}

export async function getDaemonStatus(host = DEFAULT_HOST, port = DEFAULT_PORT) {
  const state = readDaemonState();
  const health = await probeDaemonHealth(host, port);
  const pidAlive = state?.pid ? isPidAlive(state.pid) : false;
  return {
    running: Boolean(health),
    standalone: Boolean(health?.daemon?.standalone ?? (state?.standalone && pidAlive)),
    pid: health?.daemon?.pid || (pidAlive ? state.pid : null),
    host,
    port,
    version: health?.version || state?.version || CORDA_VERSION,
    started_at: health?.daemon?.started_at || state?.started_at || null,
    uptime_sec: health?.daemon?.uptime_sec ?? null,
    rss_mb: health?.daemon?.rss_mb ?? null,
    active_runs: Array.isArray(health?.active_runs) ? health.active_runs.length : 0,
    state_file: DAEMON_STATE_PATH,
    log_file: DAEMON_LOG_PATH,
  };
}

export async function ensureDaemonStarted({ host = DEFAULT_HOST, port = DEFAULT_PORT, waitMs = 6000 } = {}) {
  const existing = await probeDaemonHealth(host, port, 800);
  if (existing) {
    return { ok: true, already_running: true, health: existing };
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const token = process.env.PRISMCLAW_API_TOKEN || crypto.randomBytes(24).toString('hex');
  const logFd = fs.openSync(DAEMON_LOG_PATH, 'a');
  const child = spawn(process.execPath, [path.join(__dirname, 'daemon.mjs'), 'run'], {
    cwd: ROOT_DIR,
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      PRISMCLAW_HOST: String(host),
      PRISMCLAW_PORT: String(port),
      PRISMCLAW_API_TOKEN: token,
      PRISMCLAW_DAEMON_MODE: '1',
    },
  });
  child.unref();
  try {
    fs.closeSync(logFd);
  } catch {
    // ignore
  }

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 140));
    const h = await probeDaemonHealth(host, port, 600);
    if (h) {
      return { ok: true, already_running: false, pid: child.pid, health: h };
    }
  }
  return { ok: false, error: `cordad 守护进程启动超时（查看日志：${DAEMON_LOG_PATH}）` };
}

export async function stopDaemon({ host = DEFAULT_HOST, port = DEFAULT_PORT } = {}) {
  const state = readDaemonState();
  const token = state?.token || process.env.PRISMCLAW_API_TOKEN || '';

  // 1. Ask daemon cleanly over HTTP first so SQLite checkpoints & PTYs terminate gracefully
  try {
    await fetch(`http://${host}:${port}/api/daemon/shutdown`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'X-Corda-Token': token } : {}),
      },
      body: '{}',
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // ignore if already stopped or non-daemon server
  }

  // 2. Fallback to SIGTERM on recorded PID if still alive
  for (let i = 0; i < 12; i++) {
    if (!(await probeDaemonHealth(host, port, 300))) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  if (state?.pid && isPidAlive(state.pid)) {
    try {
      process.kill(Number(state.pid), 'SIGTERM');
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 400));
    if (isPidAlive(state.pid)) {
      try {
        process.kill(Number(state.pid), 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }

  clearDaemonState();
  const stillUp = await probeDaemonHealth(host, port, 300);
  return { ok: !stillUp, stopped: !stillUp };
}

// Direct CLI execution: `node server/daemon.mjs run|start|stop|status|restart`
// Wrapped in a deferred async function (zero top-level await!) so `index.mjs` can safely
// import `{ clearDaemonState }` from `daemon.mjs` without any ESM TLA circular deadlock.
if (import.meta.url === `file://${process.argv[1]}`) {
  setImmediate(async () => {
    try {
      const cmd = String(process.argv[2] || 'status').toLowerCase();
      if (cmd === 'run') {
        process.env.PRISMCLAW_DAEMON_MODE = '1';
        const { startServer, getApiToken } = await import('./index.mjs');
        const { closeDb } = await import('./db.mjs');
        const server = await startServer(DEFAULT_PORT, DEFAULT_HOST);
        writeDaemonState({
          pid: process.pid,
          host: DEFAULT_HOST,
          port: DEFAULT_PORT,
          token: getApiToken(),
          standalone: true,
        });
        const shutdown = () => {
          try {
            server.closeAllConnections?.();
            server.close();
          } catch {
            // ignore
          }
          try {
            closeDb();
          } catch {
            // ignore
          }
          clearDaemonState(process.pid);
          process.exit(0);
        };
        process.on('SIGTERM', shutdown);
        process.on('SIGINT', shutdown);
      } else if (cmd === 'start') {
        const out = await ensureDaemonStarted();
        console.log(JSON.stringify(out, null, 2));
        process.exit(out.ok ? 0 : 1);
      } else if (cmd === 'stop') {
        const out = await stopDaemon();
        console.log(JSON.stringify(out, null, 2));
        process.exit(out.ok ? 0 : 1);
      } else if (cmd === 'restart') {
        await stopDaemon();
        const out = await ensureDaemonStarted();
        console.log(JSON.stringify(out, null, 2));
        process.exit(out.ok ? 0 : 1);
      } else {
        const st = await getDaemonStatus();
        console.log(JSON.stringify(st, null, 2));
      }
    } catch (err) {
      console.error('[cordad] Fatal startup error:', err?.stack || err?.message || err);
      process.exit(1);
    }
  });
}
