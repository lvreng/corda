/**
 * Corda 2.0 Interactive Reattachable PTY Host (`pty-engine.mjs`).
 * Inspired by Orca's `pty-host-v1` (Hidden View Parking + Output Tail Replay + Needs-Input Probe):
 *  - Hosts persistent interactive POSIX pseudo-terminals via zero-ABI `pty-helper.py`.
 *  - Maintains a 64KB scrollback ring buffer per session so switching tabs or reconnecting Desktop/Mobile
 *    instantly replays full terminal context.
 *  - Automatically probes interactive prompts (e.g. `[y/N]`, `password:`, `Allow?`, `Press Enter`)
 *    and raises status to `needs_input` -> surfaced in the unified "Needs You" inbox!
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { broadcastEvent } from './events.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PTY_HELPER_PATH = path.join(__dirname, 'pty-helper.py');
const MAX_SCROLLBACK_CHARS = 65536;

const sessions = new Map();

const NEEDS_INPUT_RE =
  /(?:\[y\/n\]|\[Y\/n\]|\[y\/N\]|\(yes\/no\)|password\s*:|passphrase\s*:|press enter|continue\?\s*$|allow\s+.+\?\s*$|approve\?\s*$|confirm\?\s*$)/i;

function stripAnsi(str) {
  return String(str || '').replace(/\x1B\[[0-9;?]*[ -/]*[@-~]|\x1B\][^\x07]*\x07/g, '');
}

function serializeSession(s, { includeScrollback = false } = {}) {
  return {
    id: s.id,
    thread_id: s.threadId,
    title: s.title,
    command: s.commandDisplay,
    cwd: s.cwd,
    cols: s.cols,
    rows: s.rows,
    status: s.status, // running | needs_input | idle | exited
    exit_code: s.exitCode,
    pid: s.child?.pid || null,
    last_prompt_line: s.lastPromptLine,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
    scrollback_bytes: s.scrollback.length,
    ...(includeScrollback ? { scrollback: s.scrollback } : { tail: s.scrollback.slice(-4000) }),
  };
}

export function listPtySessions({ threadId = null } = {}) {
  const arr = [...sessions.values()];
  const filtered = threadId ? arr.filter((s) => s.threadId === threadId) : arr;
  return filtered
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .map((s) => serializeSession(s, { includeScrollback: false }));
}

export function getPtySession(id, { includeScrollback = true } = {}) {
  const s = sessions.get(id);
  return s ? serializeSession(s, { includeScrollback }) : null;
}

export function createPtySession({
  thread_id = 'main',
  title = '',
  command = '',
  cwd = process.cwd(),
  cols = 100,
  rows = 28,
  extraEnv = {},
} = {}) {
  const id = `pty_${crypto.randomBytes(5).toString('hex')}`;
  const safeCwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
  const cmdStr = String(command || '').trim();
  const spawnArgs = cmdStr
    ? [PTY_HELPER_PATH, '/bin/bash', '-lc', cmdStr]
    : [PTY_HELPER_PATH, '/bin/bash', '-i'];

  const child = spawn('python3', spawnArgs, {
    cwd: safeCwd,
    env: {
      ...process.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      CORDA_PTY_COLS: String(cols),
      CORDA_PTY_ROWS: String(rows),
      CORDA_THREAD_ID: String(thread_id || 'main'),
      ...extraEnv,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const now = new Date().toISOString();
  const session = {
    id,
    threadId: String(thread_id || 'main'),
    title: String(title || (cmdStr ? cmdStr.slice(0, 48) : '交互式终端')).trim(),
    commandDisplay: cmdStr || '/bin/bash -i',
    cwd: safeCwd,
    cols: Math.max(40, Number(cols) || 100),
    rows: Math.max(10, Number(rows) || 28),
    status: 'running',
    exitCode: null,
    lastPromptLine: '',
    scrollback: '',
    child,
    idleTimer: null,
    createdAt: now,
    updatedAt: now,
  };

  sessions.set(id, session);

  const scheduleIdleProbe = () => {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      if (session.status === 'exited') return;
      const tailPlain = stripAnsi(session.scrollback.slice(-400));
      const lastLine =
        tailPlain
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-1)[0] || '';
      if (NEEDS_INPUT_RE.test(lastLine)) {
        if (session.status !== 'needs_input') {
          session.status = 'needs_input';
          session.lastPromptLine = lastLine.slice(0, 180);
          session.updatedAt = new Date().toISOString();
          broadcastEvent('pty_status', { session: serializeSession(session) });
          broadcastEvent('needs_you_changed', { reason: 'pty_needs_input', pty_id: id });
        }
      } else if (session.status === 'running') {
        session.status = 'idle';
        session.updatedAt = new Date().toISOString();
        broadcastEvent('pty_status', { session: serializeSession(session) });
      }
    }, 1400);
    session.idleTimer.unref?.();
  };

  const handleChunk = (buf) => {
    const text = buf.toString('utf8');
    if (!text) return;
    session.scrollback += text;
    if (session.scrollback.length > MAX_SCROLLBACK_CHARS) {
      session.scrollback = session.scrollback.slice(-MAX_SCROLLBACK_CHARS);
    }
    session.updatedAt = new Date().toISOString();
    if (session.status === 'idle' || session.status === 'needs_input') {
      session.status = 'running';
      session.lastPromptLine = '';
      broadcastEvent('pty_status', { session: serializeSession(session) });
    }
    broadcastEvent('pty_data', {
      pty_id: id,
      thread_id: session.threadId,
      chunk: text,
      ts: session.updatedAt,
    });
    scheduleIdleProbe();
  };

  child.stdout.on('data', handleChunk);
  child.stderr.on('data', handleChunk);

  child.on('close', (code) => {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.status = 'exited';
    session.exitCode = code ?? 0;
    session.updatedAt = new Date().toISOString();
    broadcastEvent('pty_status', { session: serializeSession(session) });
    broadcastEvent('needs_you_changed', { reason: 'pty_exited', pty_id: id });
  });

  child.on('error', (err) => {
    session.scrollback += `\r\n[PTY Error] ${err.message}\r\n`;
    session.status = 'exited';
    session.exitCode = 1;
    session.updatedAt = new Date().toISOString();
    broadcastEvent('pty_status', { session: serializeSession(session) });
  });

  broadcastEvent('pty_status', { session: serializeSession(session) });
  return serializeSession(session, { includeScrollback: true });
}

export function writePtyInput(id, data) {
  const s = sessions.get(id);
  if (!s) return { ok: false, error: 'PTY 会话不存在' };
  if (s.status === 'exited' || !s.child?.stdin?.writable) {
    return { ok: false, error: 'PTY 会话已结束' };
  }
  const prevNeedsInput = s.status === 'needs_input';
  s.child.stdin.write(String(data ?? ''));
  s.status = 'running';
  s.lastPromptLine = '';
  s.updatedAt = new Date().toISOString();
  if (prevNeedsInput) {
    broadcastEvent('pty_status', { session: serializeSession(s) });
    broadcastEvent('needs_you_changed', { reason: 'pty_input_sent', pty_id: id });
  }
  return { ok: true, id };
}

export function resizePtySession(id, cols, rows) {
  const s = sessions.get(id);
  if (!s) return { ok: false, error: 'PTY 会话不存在' };
  s.cols = Math.max(40, Math.min(300, Number(cols) || s.cols));
  s.rows = Math.max(10, Math.min(120, Number(rows) || s.rows));
  if (s.status !== 'exited' && s.child?.stdin?.writable) {
    s.child.stdin.write(`\x00CORDA_CTRL:${JSON.stringify({ type: 'resize', cols: s.cols, rows: s.rows })}\n`);
  }
  return { ok: true, id, cols: s.cols, rows: s.rows };
}

export function closePtySession(id) {
  const s = sessions.get(id);
  if (!s) return { ok: false, closed: false };
  if (s.idleTimer) clearTimeout(s.idleTimer);
  try {
    if (s.child && !s.child.killed) {
      s.child.kill('SIGTERM');
    }
  } catch {
    // ignore
  }
  sessions.delete(id);
  broadcastEvent('pty_closed', { pty_id: id, thread_id: s.threadId });
  broadcastEvent('needs_you_changed', { reason: 'pty_closed', pty_id: id });
  return { ok: true, closed: true, id };
}

export function closeAllPtySessions() {
  for (const id of [...sessions.keys()]) {
    closePtySession(id);
  }
}
