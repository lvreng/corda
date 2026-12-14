/**
 * Corda 2.0 Compute Hosts & Remote SSH Execution Routing Engine.
 * Inspired by Orca's Run Anywhere:
 *  - Auto-discovers host aliases from `~/.ssh/config` (read-only, never reads private keys).
 *  - Stores custom registered compute nodes (DGX / Supercomputer / Jetson / VPS) in `remote_hosts`.
 *  - Provides non-interactive SSH health & GPU telemetry probe (`nvidia-smi`, loadavg, RAM, disk, CLIs)
 *    and remote command execution routed cleanly via `execFile('ssh', ...)`.
 */

import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { getDb } from './db.mjs';
import { broadcastEvent } from './events.mjs';

const execFileAsync = promisify(execFile);

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function discoverSshConfigHosts() {
  const cfgPath = path.join(os.homedir(), '.ssh', 'config');
  if (!fs.existsSync(cfgPath)) return [];
  try {
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const hosts = [];
    let current = null;
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^([A-Za-z]+)\s+(.+)$/);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim();
      if (key === 'host') {
        const alias = val.split(/\s+/)[0];
        if (!alias || alias.includes('*') || alias.includes('?')) {
          current = null;
          continue;
        }
        current = {
          id: `ssh:${alias}`,
          name: alias,
          ssh_alias: alias,
          hostname: '',
          ssh_user: '',
          port: 22,
          identity_file: '',
          remote_workdir: '~',
          tags: ['ssh-config'],
          source: 'ssh_config',
          last_probe: null,
        };
        hosts.push(current);
      } else if (current) {
        if (key === 'hostname') current.hostname = val;
        else if (key === 'user') current.ssh_user = val;
        else if (key === 'port') current.port = Number(val) || 22;
        else if (key === 'identityfile') current.identity_file = val;
      }
    }
    return hosts;
  } catch {
    return [];
  }
}

export function getLocalHostTelemetry() {
  const cpus = os.cpus() || [];
  const totalMemMb = Math.round(os.totalmem() / 1048576);
  const freeMemMb = Math.round(os.freemem() / 1048576);
  const usedMemMb = Math.max(0, totalMemMb - freeMemMb);
  const load = os.loadavg();
  const procMem = process.memoryUsage();

  let disk = null;
  try {
    const dfOut = execFileSync('df', ['-k', '/'], { encoding: 'utf8', timeout: 1500 });
    const parts = dfOut.trim().split('\n')[1]?.trim().split(/\s+/);
    if (parts && parts.length >= 5) {
      disk = {
        total_gb: Number((Number(parts[1]) / 1048576).toFixed(1)),
        used_gb: Number((Number(parts[2]) / 1048576).toFixed(1)),
        avail_gb: Number((Number(parts[3]) / 1048576).toFixed(1)),
        used_pct: Number(String(parts[4]).replace('%', '')) || 0,
      };
    }
  } catch {
    // ignore
  }

  let gpus = [];
  try {
    const nv = execFileSync(
      'nvidia-smi',
      ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    if (nv) {
      gpus = nv
        .split('\n')
        .map((line) => line.split(',').map((s) => s.trim()))
        .filter((p) => p.length >= 5)
        .map((p) => ({
          name: p[0],
          util_pct: Number(p[1]) || 0,
          mem_used_mb: Number(p[2]) || 0,
          mem_total_mb: Number(p[3]) || 0,
          temp_c: Number(p[4]) || 0,
        }));
    }
  } catch {
    // no GPU or nvidia-smi unavailable
  }

  return {
    id: 'local',
    reachable: true,
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.arch()}`,
    cpu_cores: cpus.length,
    load_1m: Number((load[0] || 0).toFixed(2)),
    load_5m: Number((load[1] || 0).toFixed(2)),
    mem_used_mb: usedMemMb,
    mem_total_mb: totalMemMb,
    mem_pct: totalMemMb > 0 ? Math.round((usedMemMb / totalMemMb) * 100) : 0,
    disk,
    gpus,
    daemon_rss_mb: Math.round((procMem.rss || 0) / 1048576),
    daemon_uptime_sec: Math.round(process.uptime()),
    checked_at: new Date().toISOString(),
  };
}

export function listComputeHosts() {
  const db = getDb();
  const saved = db
    .prepare(`SELECT * FROM remote_hosts ORDER BY updated_at DESC`)
    .all()
    .map((r) => ({
      id: r.id,
      name: r.name,
      ssh_alias: r.ssh_alias,
      hostname: r.hostname,
      ssh_user: r.ssh_user,
      port: r.port,
      identity_file: r.identity_file,
      remote_workdir: r.remote_workdir || '~',
      tags: safeJsonParse(r.tags_json, []),
      last_probe: safeJsonParse(r.last_probe_json, null),
      source: 'registered',
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));

  const savedAliases = new Set(saved.map((h) => h.ssh_alias).filter(Boolean));
  const discovered = discoverSshConfigHosts().filter((h) => !savedAliases.has(h.ssh_alias));

  const localEntry = {
    id: 'local',
    name: `本机 (${os.hostname()})`,
    ssh_alias: '',
    hostname: '127.0.0.1',
    ssh_user: os.userInfo().username,
    port: 0,
    remote_workdir: process.cwd(),
    tags: ['local', 'primary'],
    source: 'local',
    last_probe: getLocalHostTelemetry(),
  };

  return [localEntry, ...saved, ...discovered];
}

export function upsertComputeHost(input = {}) {
  const name = String(input.name || input.ssh_alias || input.hostname || '').trim();
  if (!name) throw new Error('主机名称或 SSH 别名不能为空');
  const db = getDb();
  const now = new Date().toISOString();
  const id = String(input.id || `host_${crypto.randomBytes(5).toString('hex')}`);
  const tags = Array.isArray(input.tags) ? input.tags.map(String) : ['remote'];

  db.prepare(`
    INSERT INTO remote_hosts (
      id, name, ssh_alias, hostname, ssh_user, port, identity_file, remote_workdir, tags_json, last_probe_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, ssh_alias=excluded.ssh_alias, hostname=excluded.hostname,
      ssh_user=excluded.ssh_user, port=excluded.port, identity_file=excluded.identity_file,
      remote_workdir=excluded.remote_workdir, tags_json=excluded.tags_json, updated_at=excluded.updated_at
  `).run(
    id,
    name.slice(0, 100),
    String(input.ssh_alias || '').trim(),
    String(input.hostname || '').trim(),
    String(input.ssh_user || '').trim(),
    Math.max(1, Math.min(65535, Number(input.port) || 22)),
    String(input.identity_file || '').trim(),
    String(input.remote_workdir || '~').trim(),
    JSON.stringify(tags),
    now,
    now
  );

  broadcastEvent('hosts_changed', { action: 'upserted', id });
  return listComputeHosts().find((h) => h.id === id) || null;
}

export function deleteComputeHost(id) {
  if (!id || id === 'local') return { ok: false, error: '不能删除本机节点' };
  const db = getDb();
  db.prepare(`DELETE FROM remote_hosts WHERE id = ?`).run(id);
  broadcastEvent('hosts_changed', { action: 'deleted', id });
  return { ok: true, deleted: true, id };
}

function buildSshArgs(host) {
  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=5',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];
  if (host.identity_file) {
    args.push('-i', host.identity_file.replace(/^~(?=\/)/, os.homedir()));
  }
  if (host.port && Number(host.port) !== 22 && !host.ssh_alias) {
    args.push('-p', String(host.port));
  }
  const target = host.ssh_alias
    ? host.ssh_alias
    : host.ssh_user
      ? `${host.ssh_user}@${host.hostname}`
      : host.hostname;
  if (!target) throw new Error('缺少 SSH 目标地址或别名');
  args.push(target);
  return args;
}

export async function probeComputeHost(id) {
  if (id === 'local') {
    return { ok: true, id: 'local', telemetry: getLocalHostTelemetry() };
  }
  const host = listComputeHosts().find((h) => h.id === id || h.ssh_alias === id);
  if (!host) return { ok: false, error: `未找到计算节点：${id}` };

  const probeScript = [
    'echo "HOST=$(hostname)"',
    'echo "OS=$(uname -s -m)"',
    'echo "LOAD=$(cut -d\" \" -f1 /proc/loadavg 2>/dev/null || uptime)"',
    'echo "MEM=$(free -m 2>/dev/null | awk \'/Mem:/ {print $3\"/\"$2}\' || echo 0/0)"',
    'echo "CLIS=$(for c in claude codex agy python3 nvidia-smi; do command -v $c >/dev/null 2>&1 && printf \"%s,\" \"$c\"; done)"',
    'nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits 2>/dev/null | sed \'s/^/GPU=/\' || true',
  ].join('; ');

  const startedAt = Date.now();
  try {
    const sshArgs = [...buildSshArgs(host), probeScript];
    const { stdout } = await execFileAsync('ssh', sshArgs, { timeout: 9000, maxBuffer: 512 * 1024 });
    const lines = String(stdout || '').split('\n');
    let hostname = host.hostname || host.ssh_alias;
    let platform = 'linux';
    let load1m = 0;
    let memUsed = 0;
    let memTotal = 0;
    let clis = [];
    const gpus = [];

    for (const l of lines) {
      if (l.startsWith('HOST=')) hostname = l.slice(5).trim();
      else if (l.startsWith('OS=')) platform = l.slice(3).trim();
      else if (l.startsWith('LOAD=')) load1m = Number(l.slice(5).trim().split(/\s+/)[0]) || 0;
      else if (l.startsWith('MEM=')) {
        const [u, t] = l.slice(4).trim().split('/');
        memUsed = Number(u) || 0;
        memTotal = Number(t) || 0;
      } else if (l.startsWith('CLIS=')) {
        clis = l
          .slice(5)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      } else if (l.startsWith('GPU=')) {
        const p = l.slice(4).split(',').map((s) => s.trim());
        if (p.length >= 5) {
          gpus.push({
            name: p[0],
            util_pct: Number(p[1]) || 0,
            mem_used_mb: Number(p[2]) || 0,
            mem_total_mb: Number(p[3]) || 0,
            temp_c: Number(p[4]) || 0,
          });
        }
      }
    }

    const telemetry = {
      id: host.id,
      reachable: true,
      latency_ms: Date.now() - startedAt,
      hostname,
      platform,
      load_1m: load1m,
      mem_used_mb: memUsed,
      mem_total_mb: memTotal,
      mem_pct: memTotal > 0 ? Math.round((memUsed / memTotal) * 100) : 0,
      clis,
      gpus,
      checked_at: new Date().toISOString(),
    };

    if (host.source === 'registered') {
      getDb()
        .prepare(`UPDATE remote_hosts SET last_probe_json = ?, updated_at = ? WHERE id = ?`)
        .run(JSON.stringify(telemetry), telemetry.checked_at, host.id);
    }
    return { ok: true, id: host.id, telemetry };
  } catch (err) {
    const telemetry = {
      id: host.id,
      reachable: false,
      latency_ms: Date.now() - startedAt,
      error: (err?.stderr || err?.message || 'SSH 探测失败').trim().slice(0, 260),
      checked_at: new Date().toISOString(),
    };
    if (host.source === 'registered') {
      getDb()
        .prepare(`UPDATE remote_hosts SET last_probe_json = ?, updated_at = ? WHERE id = ?`)
        .run(JSON.stringify(telemetry), telemetry.checked_at, host.id);
    }
    return { ok: false, id: host.id, telemetry, error: telemetry.error };
  }
}

export async function execOnComputeHost(id, command, { cwd = '', timeoutMs = 20000 } = {}) {
  const cmd = String(command || '').trim();
  if (!cmd) throw new Error('远程命令不能为空');
  const startedAt = Date.now();

  if (!id || id === 'local') {
    const safeCwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    try {
      const { stdout, stderr } = await execFileAsync('/bin/bash', ['-lc', cmd], {
        cwd: safeCwd,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      });
      return {
        ok: true,
        host_id: 'local',
        exit_code: 0,
        stdout: stdout.trimEnd(),
        stderr: stderr.trimEnd(),
        duration_ms: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        host_id: 'local',
        exit_code: Number(err?.code) || 1,
        stdout: String(err?.stdout || '').trimEnd(),
        stderr: String(err?.stderr || err?.message || '').trimEnd(),
        duration_ms: Date.now() - startedAt,
      };
    }
  }

  const host = listComputeHosts().find((h) => h.id === id || h.ssh_alias === id);
  if (!host) throw new Error(`未找到目标算力主机：${id}`);

  const remoteDir = cwd || host.remote_workdir || '~';
  const wrapped = remoteDir && remoteDir !== '~'
    ? `cd ${JSON.stringify(remoteDir)} && ${cmd}`
    : cmd;

  try {
    const sshArgs = [...buildSshArgs(host), wrapped];
    const { stdout, stderr } = await execFileAsync('ssh', sshArgs, {
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      ok: true,
      host_id: host.id,
      host_name: host.name,
      exit_code: 0,
      stdout: stdout.trimEnd(),
      stderr: stderr.trimEnd(),
      duration_ms: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      host_id: host.id,
      host_name: host.name,
      exit_code: Number(err?.code) || 1,
      stdout: String(err?.stdout || '').trimEnd(),
      stderr: String(err?.stderr || err?.message || '').trimEnd(),
      duration_ms: Date.now() - startedAt,
    };
  }
}
