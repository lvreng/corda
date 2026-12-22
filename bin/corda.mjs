#!/usr/bin/env node
/**
 * Corda Self-Driving CLI (`corda`).
 * Inspired by Orca's `orca agent-context --json` & CLI orchestration:
 * Anything a human can do in Corda, sub-agents and shell scripts can do deterministically:
 *  - `corda deliverable publish <file...> --title "..." [--thread <id>]` (zero regex guessing!)
 *  - `corda agent-context [--json]` (machine-readable command schema)
 *  - `corda status [--json]` / `corda daemon start|stop|status`
 *  - `corda subthread list|create|send`
 *  - `corda memory search|upsert`
 *  - `corda worktree cleanup [--apply]`
 *  - `corda needs-you [--json]`
 *  - `corda automations list|trigger <id>`
 *  - `corda hosts list|probe <id>`
 *  - `corda pty list`
 */

import { CORDA_VERSION } from '../server/version.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.PRISMCLAW_DATA_DIR || path.join(ROOT_DIR, 'data');

function readDaemonAuth() {
  const host = process.env.PRISMCLAW_HOST || '127.0.0.1';
  const port = Number(process.env.PRISMCLAW_PORT || 4319);
  let url = process.env.CORDA_API_URL || `http://${host}:${port}`;
  let token = process.env.CORDA_API_TOKEN || process.env.PRISMCLAW_API_TOKEN || '';
  try {
    const fp = path.join(DATA_DIR, 'cordad.json');
    if (fs.existsSync(fp)) {
      const st = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!process.env.CORDA_API_URL && st.host && st.port) {
        url = `http://${st.host}:${st.port}`;
      }
      if (!token && st.token) token = st.token;
    }
  } catch {
    // ignore
  }
  return { url: url.replace(/\/+$/, ''), token };
}

async function apiCall(method, reqPath, body = undefined) {
  const { url, token } = readDaemonAuth();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { 'X-Corda-Token': token } : {}),
  };
  const res = await fetch(`${url}${reqPath}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status} on ${method} ${reqPath}`);
  }
  return data;
}

function parseFlags(argv) {
  const flags = {};
  const multi = {};
  const positionals = [];
  const pushFlag = (k, v) => {
    flags[k] = v;
    if (!multi[k]) multi[k] = [];
    multi[k].push(v);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) {
        pushFlag(a.slice(2, eq), a.slice(eq + 1));
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          pushFlag(key, next);
          i++;
        } else {
          pushFlag(key, true);
        }
      }
    } else {
      positionals.push(a);
    }
  }
  return { flags, multi, positionals };
}

export const AGENT_CONTEXT_SCHEMA = {
  app: 'corda',
  version: CORDA_VERSION,
  schema_version: 1,
  commands: [
    { command: 'corda status [--json]', summary: 'Show cordad daemon, active runs, and health readiness' },
    { command: 'corda agent-context [--json]', summary: 'Print machine-readable Corda CLI command schema' },
    { command: 'corda daemon status|start|stop|restart', summary: 'Manage decoupled headless cordad background daemon' },
    { command: 'corda deliverable publish <file...> --title <text> [--summary <text>] [--content <md>] [--thread <id>] [--tier final|process]', summary: 'Deterministically register a verified Final Deliverable with files and full report' },
    { command: 'corda subthread list [--json]', summary: 'List categorized sub-threads and statuses' },
    { command: 'corda subthread create --title <text> [--category <slug>] [--goal <text>] [--host <id>] [--prompt <text>]', summary: 'Create and optionally launch a categorized sub-thread' },
    { command: 'corda subthread send <threadId> --message <text>', summary: 'Send a prompt into an existing thread' },
    { command: 'corda memory search <query> [--scope all|memories|summaries|messages]', summary: 'Hybrid FTS5 + semantic vector search across lossless Corda memory' },
    { command: 'corda memory upsert --category <cat> --title <text> --content <text> [--domain <slug>]', summary: 'Write a categorized shared memory item' },
    { command: 'corda worktree cleanup [--apply]', summary: 'Preview or execute safe worktree cleanup policy' },
    { command: 'corda needs-you [--json]', summary: 'List all pending clarifications, unmerged worktrees, skill drafts, and open annotations' },
    { command: 'corda automations list|trigger <id>', summary: 'List or trigger scheduled Corda automations' },
    { command: 'corda hosts list|probe <id>', summary: 'List or SSH-probe registered local and remote compute nodes (DGX/VPS/SSH)' },
    { command: 'corda pty list', summary: 'List active and parked interactive PTY terminal sessions' },
  ],
};

function printHelp() {
  console.log(`Corda ${CORDA_VERSION} CLI (铭弦自驱命令行)\n`);
  for (const c of AGENT_CONTEXT_SCHEMA.commands) {
    console.log(`  ${c.command.padEnd(56)} ${c.summary}`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    printHelp();
    return;
  }

  const [group, sub, ...rest] = argv;
  const { flags, positionals } = parseFlags([sub, ...rest].filter((x) => x !== undefined));
  const asJson = Boolean(flags.json);

  if (group === 'agent-context') {
    if (asJson) {
      console.log(JSON.stringify(AGENT_CONTEXT_SCHEMA, null, 2));
    } else {
      console.log(`${AGENT_CONTEXT_SCHEMA.commands.length} commands (Corda ${AGENT_CONTEXT_SCHEMA.version}, schema v1).`);
      console.log('Run `corda agent-context --json` for full machine-readable schema.');
    }
    return;
  }

  if (group === 'daemon') {
    const daemonMod = await import('../server/daemon.mjs');
    if (sub === 'start') {
      const out = await daemonMod.ensureDaemonStarted();
      console.log(JSON.stringify(out, null, 2));
      process.exit(out.ok ? 0 : 1);
    } else if (sub === 'stop') {
      const out = await daemonMod.stopDaemon();
      console.log(JSON.stringify(out, null, 2));
      process.exit(out.ok ? 0 : 1);
    } else if (sub === 'restart') {
      await daemonMod.stopDaemon();
      const out = await daemonMod.ensureDaemonStarted();
      console.log(JSON.stringify(out, null, 2));
      process.exit(out.ok ? 0 : 1);
    } else {
      const out = await daemonMod.getDaemonStatus();
      console.log(JSON.stringify(out, null, 2));
    }
    return;
  }

  if (group === 'status') {
    const health = await apiCall('GET', '/api/health');
    console.log(JSON.stringify(health, null, 2));
    return;
  }

  if (group === 'deliverable' && sub === 'publish') {
    const parsed = parseFlags(rest);
    const flagFiles = [
      ...(parsed.multi.file || []),
      ...(parsed.multi.files || []).flatMap((s) => String(s).split(',')),
    ]
      .filter((v) => typeof v === 'string' && v.trim())
      .map((v) => v.trim());
    const files = [...new Set([...parsed.positionals, ...flagFiles])].map((f) => path.resolve(f));
    const threadId = String(parsed.flags.thread || process.env.CORDA_THREAD_ID || 'main');
    const title = String(parsed.flags.title || (files[0] ? path.basename(files[0]) : '最终产出')).trim();
    const summary = String(parsed.flags.summary || '').trim();
    let content = String(parsed.flags.content || '').trim();
    if (!content && parsed.flags['content-file']) {
      content = fs.readFileSync(path.resolve(String(parsed.flags['content-file'])), 'utf8');
    }
    const tier = parsed.flags.tier === 'process' ? 'process' : 'final';
    const out = await apiCall('POST', '/api/deliverables/register', {
      thread_id: threadId,
      title,
      summary,
      content,
      files,
      tier,
      source: 'cli',
    });
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (group === 'subthread') {
    const parsed = parseFlags(rest);
    if (sub === 'list') {
      const data = await apiCall('GET', '/api/threads?includeArchived=0');
      const subs = (data.threads || []).filter((t) => t.kind === 'sub');
      if (asJson) {
        console.log(JSON.stringify({ threads: subs }, null, 2));
      } else {
        for (const t of subs.slice(0, 30)) {
          console.log(`${t.id}  [${t.status}]  (${t.category})  ${t.title}`);
        }
      }
      return;
    }
    if (sub === 'create') {
      const out = await apiCall('POST', '/api/threads', {
        title: String(parsed.flags.title || parsed.positionals[0] || '新子对话'),
        category: String(parsed.flags.category || 'general'),
        goal: String(parsed.flags.goal || ''),
        target_host: String(parsed.flags.host || 'local'),
        initial_prompt: parsed.flags.prompt ? String(parsed.flags.prompt) : undefined,
        auto_fold: parsed.flags['auto-fold'] !== 'false',
      });
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    if (sub === 'send') {
      const targetId = parsed.positionals[0];
      const msg = String(parsed.flags.message || parsed.positionals.slice(1).join(' ')).trim();
      if (!targetId || !msg) throw new Error('Usage: corda subthread send <threadId> --message "..."');
      const out = await apiCall('POST', `/api/threads/${encodeURIComponent(targetId)}/send`, {
        content: msg,
        auto_fold: true,
      });
      console.log(JSON.stringify(out, null, 2));
      return;
    }
  }

  if (group === 'memory') {
    const parsed = parseFlags(rest);
    if (sub === 'search') {
      const q = parsed.positionals.join(' ') || String(parsed.flags.q || '');
      const scope = String(parsed.flags.scope || 'all');
      const out = await apiCall('GET', `/api/lcm/grep?q=${encodeURIComponent(q)}&scope=${encodeURIComponent(scope)}`);
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    if (sub === 'upsert') {
      const out = await apiCall('POST', '/api/memories', {
        category: String(parsed.flags.category || 'fact'),
        domain: String(parsed.flags.domain || 'general'),
        title: String(parsed.flags.title || 'CLI 记忆条目'),
        content: String(parsed.flags.content || ''),
        source_thread_id: String(parsed.flags.thread || process.env.CORDA_THREAD_ID || 'main'),
        created_by: 'cli-agent',
      });
      console.log(JSON.stringify(out, null, 2));
      return;
    }
  }

  if (group === 'worktree' && sub === 'cleanup') {
    const parsed = parseFlags(rest);
    const apply = Boolean(parsed.flags.apply);
    const out = apply
      ? await apiCall('POST', '/api/worktrees/cleanup/run', { dry_run: false })
      : await apiCall('GET', '/api/worktrees/cleanup/preview');
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (group === 'needs-you') {
    const out = await apiCall('GET', '/api/needs-you');
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (group === 'automations') {
    if (sub === 'trigger' && rest[0]) {
      const out = await apiCall('POST', `/api/automations/${encodeURIComponent(rest[0])}/trigger`, { trigger: 'cli' });
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    const out = await apiCall('GET', '/api/automations');
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (group === 'hosts') {
    if (sub === 'probe' && rest[0]) {
      const out = await apiCall('POST', `/api/hosts/${encodeURIComponent(rest[0])}/probe`, {});
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    const out = await apiCall('GET', '/api/hosts');
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (group === 'pty' && sub === 'list') {
    const out = await apiCall('GET', '/api/pty/sessions');
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  throw new Error(`Unknown command: corda ${argv.join(' ')} (run 'corda --help')`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    process.exit(1);
  });
}
