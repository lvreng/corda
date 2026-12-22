/**
 * PrismClaw Legitimate Multi-Provider Adapter Layer.
 *
 * Strictly uses official, locally authenticated CLI entrypoints and standard APIs:
 *  1. Google Antigravity Official CLI (`agy -p ... --output-format stream-json`)
 *  2. OpenAI Codex Official CLI (`codex exec --json`, authenticates via official ChatGPT subscription login)
 *  3. Standard OpenAI-Compatible HTTP Streaming API (OpenAI API / Ollama / LM Studio / vLLM)
 *  4. Built-in Offline Orchestration Simulator (zero-quota demos & automated E2E testing)
 */

import { CORDA_VERSION } from './version.mjs';
import { agyWaitPolicy, agyWaitStatus, validAgySession } from './agy-progress.mjs';
import { desktopCliEnv } from './cli-env.mjs';
import { agyModelName, readAgyCatalog } from './agy-models.mjs';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { getSettings, ROOT_DIR } from './db.mjs';
import { readDaemonState } from './daemon.mjs';
import { execOnComputeHost, listComputeHosts } from './hosts-engine.mjs';

const execFileAsync = promisify(execFile);

const DEFAULT_CLAUDE_MODELS = [
  'claude-sonnet-4-6',
  'claude-opus-4-6',
  'claude-haiku-4-5',
];

export const MUSE_GLIMMER_TIERS = [
  'Muse Glimmer 1.5 30B (Low)',
  'Muse Glimmer 1.5 30B (Medium)',
  'Muse Glimmer 1.5 30B (High)',
  'Muse Glimmer 1.5 30B (XHigh)',
];

const OPENAI_EFFORT_SUFFIX_RE = /^(.*?)\s*\((off|minimal|low|medium|high|xhigh|extra|max|auto)\)\s*$/i;
let cachedOpenAICompatLiveIds = [];

function directHttpGetJson(targetUrl, headers = {}, timeoutMs = 2600) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (err) {
      return reject(err);
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request(
      parsed,
      {
        method: 'GET',
        headers,
        agent: false,
        timeout: timeoutMs,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (raw.length < 512 * 1024) raw += chunk;
        });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(raw));
            } catch (err) {
              reject(new Error(`Invalid JSON from ${targetUrl}: ${err.message}`));
            }
          } else {
            reject(new Error(`HTTP ${res.statusCode || 0}: ${raw.slice(0, 180)}`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

async function probeOpenAICompatEndpoint(baseUrlRaw, apiKey, configuredModelRaw) {
  const baseUrl = String(baseUrlRaw || '').trim().replace(/\/+$/, '');
  const configuredModel = String(configuredModelRaw || '').trim();
  if (!baseUrl) {
    return {
      authenticated: false,
      name: '标准 API / 本地模型 (OpenAI 兼容)',
      status_text: '未配置兼容端点 URL（可在设置中填入 DGX Spark vLLM 或 Ollama 端点）',
      models: configuredModel ? [configuredModel] : ['Muse Glimmer 1.5 30B (High)'],
      default_model: configuredModel || 'Muse Glimmer 1.5 30B (High)',
      live_ids: [],
    };
  }

  const headers = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let liveIds = [];
  let reachable = false;
  let probeError = '';
  try {
    const data = await directHttpGetJson(`${baseUrl}/models`, headers, 2600);
    const arr = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    for (const item of arr) {
      const id = String(item?.id || item?.name || '').trim();
      if (id && !liveIds.includes(id)) liveIds.push(id);
    }
    reachable = true;
    cachedOpenAICompatLiveIds = liveIds;
  } catch (err) {
    probeError = String(err?.message || '连接失败').slice(0, 100);
  }

  const hasMuseGlimmer =
    liveIds.some((id) => /muse[-_\s]*glimmer[-_\s]*1\.5/i.test(id)) ||
    /muse[-_\s]*glimmer[-_\s]*1\.5/i.test(configuredModel);
  const isDgxEndpoint = /100\.70\.147\.11|spark-6110|192\.168\.31\.51|192\.168\.111\.124|dgx/i.test(baseUrl);

  const models = [];
  const pushUnique = (m) => {
    const clean = String(m || '').trim();
    if (clean && !models.includes(clean)) models.push(clean);
  };

  if (hasMuseGlimmer) {
    for (const tierName of MUSE_GLIMMER_TIERS) pushUnique(tierName);
  }
  if (configuredModel) pushUnique(configuredModel);
  for (const id of liveIds) pushUnique(id);
  if (models.length === 0) {
    pushUnique('Muse Glimmer 1.5 30B (High)');
  }

  const defaultModel =
    configuredModel && models.includes(configuredModel)
      ? configuredModel
      : hasMuseGlimmer
        ? 'Muse Glimmer 1.5 30B (High)'
        : models[0];

  const providerName =
    hasMuseGlimmer && isDgxEndpoint
      ? 'DGX Spark · Muse Glimmer 1.5 (vLLM)'
      : hasMuseGlimmer
        ? 'Muse Glimmer 1.5 (OpenAI/vLLM)'
        : '标准 API / 本地模型 (OpenAI 兼容)';

  // External cloud endpoints (e.g. api.openai.com) may require API key or block /models without key
  const isCloudWithKey = !reachable && Boolean(apiKey) && !/^(https?:\/\/)?(127\.|localhost|10\.|192\.168\.|100\.)/i.test(baseUrl);
  const authenticated = reachable || isCloudWithKey;

  const statusText = reachable
    ? `已连通 · ${baseUrl} (${liveIds.length || 1} 模型在线${hasMuseGlimmer ? ' · 支持四档可控推理 + 多模态 + 工具流' : ''})`
    : isCloudWithKey
      ? `已配置密钥端点 · ${baseUrl}`
      : `端点未就绪：${baseUrl} (${probeError || '请确认 vLLM / API 服务已启动'})`;

  return {
    authenticated,
    name: providerName,
    status_text: statusText,
    models,
    default_model: defaultModel,
    live_ids: liveIds,
  };
}

const RATE_LIMIT_RE = /(?:429|503|rate[_\s-]?limit|quota|usage\s+limit|exhausted|too\s+many\s+requests|credit\s+balance|at\s+capacity|overloaded|try\s+a\s+different\s+model|service\s+unavailable)/i;

function buildCordaChildEnv(threadId = '') {
  const daemonState = readDaemonState();
  const host = daemonState?.host || process.env.PRISMCLAW_HOST || '127.0.0.1';
  const port = daemonState?.port || process.env.PRISMCLAW_PORT || 4319;
  const token = daemonState?.token || process.env.PRISMCLAW_API_TOKEN || '';
  return {
    ...process.env,
    CORDA_CLI_PATH: path.join(ROOT_DIR, 'bin', 'corda.mjs'),
    CORDA_API_URL: `http://${host}:${port}`,
    ...(token ? { CORDA_API_TOKEN: token } : {}),
    ...(threadId ? { CORDA_THREAD_ID: String(threadId) } : {}),
  };
}

function findBinary(candidates) {
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const cand of candidates) {
    if (cand.includes(path.sep)) {
      if (fs.existsSync(cand)) return cand;
      continue;
    }
    for (const dir of pathDirs) {
      const full = path.join(dir, cand);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

export function resolveAgyBinary() {
  return findBinary([
    process.env.PRISMCLAW_AGY_BIN || '',
    'agy',
    path.join(os.homedir(), '.local', 'bin', 'agy'),
  ].filter(Boolean));
}

export function resolveCodexBinary() {
  return findBinary([
    process.env.PRISMCLAW_CODEX_BIN || '',
    'codex',
    path.join(os.homedir(), '.local', 'share', 'codex-esp32', 'bin', 'codex'),
    path.join(os.homedir(), '.local', 'bin', 'codex'),
    path.join(os.homedir(), '.npm-global', 'bin', 'codex'),
  ].filter(Boolean));
}

export function resolveClaudeBinary() {
  return findBinary([
    process.env.PRISMCLAW_CLAUDE_BIN || '',
    'claude',
    path.join(os.homedir(), '.npm-global', 'bin', 'claude'),
    path.join(os.homedir(), '.local', 'bin', 'claude'),
  ].filter(Boolean));
}

function readCodexModelsCatalog() {
  const home = os.homedir();
  const models = [];
  let defaultModel = 'gpt-6.2-astra';

  try {
    const cfgPath = path.join(home, '.codex', 'config.toml');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const m = raw.match(/^\s*model\s*=\s*"([^"]+)"/m);
      if (m && m[1]) defaultModel = m[1];
    }
  } catch {
    // ignore
  }

  try {
    const cachePath = path.join(home, '.codex', 'models_cache.json');
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.models) ? parsed.models : [];
      for (const item of list) {
        const slug = item?.slug || item?.id || item?.name;
        if (slug && !models.includes(slug)) models.push(slug);
      }
    }
  } catch {
    // ignore
  }

  if (models.length === 0) {
    models.push(defaultModel, 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-astra');
  } else if (!models.includes(defaultModel)) {
    models.unshift(defaultModel);
  }
  return { defaultModel, models };
}

let cachedStatus = null;
let cachedAt = 0;
export function invalidateProviderStatus() {
  cachedStatus = null;
}
let cachedQuota = null;
let cachedQuotaAt = 0;

function formatEpochReset(epochSec) {
  if (!epochSec || !Number.isFinite(Number(epochSec))) return null;
  try {
    const d = new Date(Number(epochSec) * 1000);
    if (Number.isNaN(d.getTime())) return null;
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return null;
  }
}

/**
 * Query live ChatGPT/Codex 5h & Weekly rate limits via official `codex app-server` stdio JSON-RPC.
 * Zero credential file scraping; strictly uses the authenticated official `codex` CLI.
 */
async function fetchCodexQuota(codexBin) {
  if (!codexBin) {
    return { quotas: [], plan: null, error: null };
  }
  const childEnv = await desktopCliEnv();
  return await new Promise((resolve) => {
    let settled = false;
    let buf = '';
    const child = spawn(codexBin, ['app-server', '--listen', 'stdio://'], {
      env: childEnv,
      stdio: ['pipe', 'pipe', 'ignore'],
    });

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (!child.killed) child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 600).unref?.();
      resolve(payload);
    };

    const timer = setTimeout(() => {
      finish({ quotas: [], plan: null, error: '读取 Codex 实时额度超时' });
    }, 5500);
    timer.unref?.();

    const parseRateLimits = (resObj) => {
      const rl =
        resObj?.rateLimits ||
        resObj?.rateLimitsByLimitId?.codex ||
        Object.values(resObj?.rateLimitsByLimitId || {})[0] ||
        null;
      if (!rl) return { quotas: [], plan: null, error: null };
      const plan = rl.planType ? String(rl.planType) : null;
      const quotas = [];
      const pushSlot = (slot, fallbackWindow) => {
        if (!slot || typeof slot.usedPercent !== 'number') return;
        const mins = Number(slot.windowDurationMins || 0);
        const isFiveHour = mins > 0 ? mins <= 360 : /five|5h/i.test(fallbackWindow);
        const isWeekly = mins >= 1440 || /week|7d/i.test(fallbackWindow);
        const windowLabel = isFiveHour
          ? 'Five Hour Limit Remaining'
          : isWeekly
            ? 'Weekly Limit Remaining'
            : fallbackWindow || `${Math.round(mins / 60)}h Limit Remaining`;
        const remainingPct = Math.max(0, Math.min(100, Math.round(100 - slot.usedPercent)));
        quotas.push({
          group: 'Codex',
          window: windowLabel,
          remaining_pct: remainingPct,
          remaining_text: `${remainingPct}%`,
          reset_at: formatEpochReset(slot.resetsAt),
        });
      };
      pushSlot(rl.primary, 'Five Hour Limit Remaining');
      pushSlot(rl.secondary, 'Weekly Limit Remaining');
      return { quotas, plan, error: null };
    };

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const raw of lines) {
        const t = raw.trim();
        if (!t.startsWith('{')) continue;
        try {
          const msg = JSON.parse(t);
          if (msg.id === 2) {
            if (msg.error) {
              return finish({
                quotas: [],
                plan: null,
                error: msg.error.message || 'Codex 额度接口返回错误',
              });
            }
            return finish(parseRateLimits(msg.result || {}));
          }
        } catch {
          // ignore non-json line
        }
      }
    });

    child.on('error', (err) => {
      finish({ quotas: [], plan: null, error: err.message || '无法启动 codex app-server' });
    });

    child.on('close', () => {
      finish({ quotas: [], plan: null, error: null });
    });

    try {
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { clientInfo: { name: 'corda', version: CORDA_VERSION } },
        })}\n`
      );
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`);
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read', params: {} })}\n`
      );
    } catch (err) {
      finish({ quotas: [], plan: null, error: err.message });
    }
  });
}

function buildQuotaChannels(agyQuotas, codexQuotas, codexPlan) {
  const channels = [];
  const findSlot = (list, groupRe, winRe) =>
    list.find((q) => groupRe.test(q.group) && winRe.test(q.window)) || null;

  const toSlot = (q) =>
    q && q.remaining_pct != null
      ? { pct: q.remaining_pct, text: q.remaining_text, reset_at: q.reset_at || null }
      : null;

  const agyGem5h = findSlot(agyQuotas, /gemini/i, /five hour|5h/i);
  const agyGemWk = findSlot(agyQuotas, /gemini/i, /weekly|7d/i);
  if (agyGem5h || agyGemWk) {
    channels.push({
      id: 'agy_gemini',
      provider: 'antigravity',
      label: 'AGY·Gemini',
      short_label: 'Gemini',
      sublabel: 'Antigravity',
      five_hour: toSlot(agyGem5h),
      weekly: toSlot(agyGemWk),
    });
  }

  const agyCg5h = findSlot(agyQuotas, /claude|gpt/i, /five hour|5h/i);
  const agyCgWk = findSlot(agyQuotas, /claude|gpt/i, /weekly|7d/i);
  if (agyCg5h || agyCgWk) {
    channels.push({
      id: 'agy_claude_gpt',
      provider: 'antigravity',
      label: 'AGY·Claude',
      short_label: 'Claude',
      sublabel: 'Antigravity Claude/GPT',
      five_hour: toSlot(agyCg5h),
      weekly: toSlot(agyCgWk),
    });
  }

  const codex5h = findSlot(codexQuotas, /codex/i, /five hour|5h/i);
  const codexWk = findSlot(codexQuotas, /codex/i, /weekly|7d/i);
  if (codex5h || codexWk) {
    const planLabel = codexPlan ? `Codex ${codexPlan.charAt(0).toUpperCase()}${codexPlan.slice(1)}` : 'OpenAI Codex';
    channels.push({
      id: 'codex',
      provider: 'codex',
      label: 'Codex',
      short_label: 'Codex',
      sublabel: planLabel,
      five_hour: toSlot(codex5h),
      weekly: toSlot(codexWk),
    });
  }

  return channels;
}

/**
 * Query real local account quota via official `agy usage` + official `codex app-server` rateLimits.
 */
export async function getQuotaStatus({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedQuota && now - cachedQuotaAt < 60000) {
    return cachedQuota;
  }

  const agyBin = resolveAgyBinary();
  const codexBin = resolveCodexBinary();

  const fetchAgy = async () => {
    const agyQuotas = [];
    let agyError = '';
    if (!agyBin) return { quotas: agyQuotas, error: null };
    try {
      const { stdout } = await execFileAsync(agyBin, ['usage'], { env: await desktopCliEnv(), timeout: 6500, killSignal: 'SIGKILL' });
      for (const rawLine of String(stdout || '').split(/\r?\n/)) {
        // Strip carriage-return spinner frames if any
        const cleaned = rawLine.includes('\r') ? rawLine.split('\r').pop() || '' : rawLine;
        const line = cleaned.trim();
        if (!line || /^quota:?$/i.test(line)) continue;
        const cols = line.includes('\t')
          ? line.split('\t').map((c) => c.trim())
          : line.split(/\s{2,}/).map((c) => c.trim());
        if (cols.length >= 3) {
          const pctMatch = cols[2].match(/(\d+(?:\.\d+)?)\s*%/);
          const pct = pctMatch ? Math.max(0, Math.min(100, Number(pctMatch[1]))) : null;
          if (pct !== null) {
            agyQuotas.push({
              group: cols[0],
              window: cols[1],
              remaining_pct: pct,
              remaining_text: cols[2],
              reset_at: cols[3] || null,
            });
          }
        }
      }
    } catch (err) {
      agyError = err.message || '无法读取 agy usage';
    }
    return { quotas: agyQuotas, error: agyError || null };
  };

  const [agyRes, codexRes] = await Promise.all([fetchAgy(), fetchCodexQuota(codexBin)]);
  const channels = buildQuotaChannels(agyRes.quotas, codexRes.quotas, codexRes.plan);

  cachedQuota = {
    checked_at: new Date().toISOString(),
    agy_quotas: agyRes.quotas,
    agy_error: agyRes.error,
    codex_quotas: codexRes.quotas,
    codex_plan: codexRes.plan,
    codex_error: codexRes.error,
    channels,
  };
  cachedQuotaAt = now;
  return cachedQuota;
}

export async function getProvidersStatus({ forceRefresh = false, refreshModels = forceRefresh } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedStatus && now - cachedAt < 30000) {
    return cachedStatus;
  }

  const settings = getSettings();
  const agyBin = resolveAgyBinary();
  const codexBin = resolveCodexBinary();
  const claudeBin = resolveClaudeBinary();

  const catalogRequest = readAgyCatalog(agyBin, refreshModels);

  // Check Claude Code CLI
  let claudeVersion = null;
  let claudeReady = false;
  let claudeHint = '未检测到 claude CLI（可安装 @anthropic-ai/claude-code 后执行 claude login）';
  if (claudeBin) {
    try {
      const { stdout: cv } = await execFileAsync(claudeBin, ['--version'], { timeout: 5000 });
      claudeVersion = cv.trim().split('\n')[0] || 'installed';
      claudeReady = true;
      claudeHint = `已就绪 · 官方 Claude Code CLI (${claudeVersion})`;
    } catch (err) {
      claudeHint = `检测到 claude 但无法获取版本：${err.message}`;
    }
  }

  // Check Antigravity CLI
  let agyVersion = null;
  let agyReady = false;
  let agyAuthHint = '通过官方 `agy` 登录 Google Antigravity 账户';
  if (agyBin) {
    try {
      const { stdout } = await execFileAsync(agyBin, ['--version'], { timeout: 5000 });
      agyVersion = stdout.trim().split('\n')[0] || 'installed';
      agyReady = true;
      agyAuthHint = `已就绪 · 官方 Antigravity CLI (${agyVersion})`;
    } catch (err) {
      agyAuthHint = `检测到 agy 但无法获取版本：${err.message}`;
    }
  } else {
    agyAuthHint = '未检测到 agy 命令，请安装官方 Google Antigravity CLI 后执行登录';
  }

  // Check OpenAI Codex CLI (ChatGPT / GPT Subscription)
  let codexVersion = null;
  let codexReady = false;
  let codexLoginText = '未检测到 codex CLI';
  const codexCatalog = readCodexModelsCatalog();
  if (codexBin) {
    try {
      const { stdout: vOut } = await execFileAsync(codexBin, ['--version'], { timeout: 5000 });
      codexVersion = vOut.trim().split('\n')[0] || 'installed';
    } catch {
      codexVersion = 'installed';
    }
    try {
      const { stdout: lOut, stderr: lErr } = await execFileAsync(codexBin, ['login', 'status'], { timeout: 6000 });
      codexLoginText = (lOut || lErr || '').trim() || 'Logged in';
      codexReady = /logged in/i.test(codexLoginText);
    } catch (err) {
      codexLoginText = (err.stdout || err.stderr || err.message || '未登录').trim();
      codexReady = false;
    }
  }

  const openaiCompatStatus = await probeOpenAICompatEndpoint(
    settings.providers.openaiCompatBaseUrl,
    settings.providers.openaiCompatApiKey || '',
    settings.providers.openaiCompatModel
  );

  const catalog = await catalogRequest;
  const preferred = settings.providers.defaultMainProvider === 'antigravity'
    ? settings.providers.defaultMainModel
    : settings.providers.defaultSubProvider === 'antigravity' ? settings.providers.defaultSubModel : '';
  const agyDefault = [agyModelName(preferred, catalog.models), 'Gemini Carbon (Medium)', 'Gemini Neon (High)']
    .find((name) => catalog.models.includes(name)) || catalog.models[0];
  const source = { cli: '实时目录', cache: '刷新失败，使用上次目录', builtin: '内置备选目录' }[catalog.source];
  cachedStatus = {
    checked_at: new Date().toISOString(),
    providers: [
      {
        id: 'antigravity',
        name: 'Google Antigravity (官方 agy)',
        channel: 'official_cli',
        installed: Boolean(agyBin),
        authenticated: agyReady,
        binary: agyBin,
        version: agyVersion,
        status_text: `${agyAuthHint} · ${source}`,
        login_command: 'agy',
        models: catalog.models,
        catalog_source: catalog.source,
        catalog_updated_at: catalog.fetchedAt || null,
        default_model: agyDefault,
      },
      {
        id: 'codex',
        name: 'GPT 订阅 · OpenAI Codex (官方 codex)',
        channel: 'official_cli',
        installed: Boolean(codexBin),
        authenticated: codexReady,
        binary: codexBin,
        version: codexVersion,
        status_text: codexReady ? `${codexLoginText} (${codexVersion})` : `需要官方登录：${codexLoginText}`,
        login_command: 'codex login',
        models: codexCatalog.models,
        default_model: settings.providers.defaultCodexModel || codexCatalog.defaultModel,
      },
      {
        id: 'claude',
        name: 'Anthropic Claude Code (官方 claude)',
        channel: 'official_cli',
        installed: Boolean(claudeBin),
        authenticated: claudeReady,
        binary: claudeBin,
        version: claudeVersion,
        status_text: claudeHint,
        login_command: 'claude login',
        models: DEFAULT_CLAUDE_MODELS,
        default_model: settings.providers.defaultClaudeModel || 'claude-sonnet-4-6',
      },
      {
        id: 'openai_compat',
        name: openaiCompatStatus.name,
        channel: 'standard_api',
        installed: true,
        authenticated: openaiCompatStatus.authenticated,
        binary: null,
        version: 'HTTP SSE',
        status_text: openaiCompatStatus.status_text,
        login_command: null,
        models: openaiCompatStatus.models,
        default_model: openaiCompatStatus.default_model,
      },
      {
        id: 'simulator',
        name: '本地零配额演示引擎 (Offline Sim)',
        channel: 'local_sim',
        installed: true,
        authenticated: true,
        binary: 'built-in',
        version: '1.0',
        status_text: '内置极速编排引擎 · 零配额消耗（适合演示/测试分发与无损 DAG）',
        login_command: null,
        models: ['prism-sim-orchestrator'],
        default_model: 'prism-sim-orchestrator',
      },
    ],
  };
  cachedAt = now;
  return cachedStatus;
}

/**
 * Robustly unwrap structured CLI / RPC error objects into a human-readable string.
 * Prevents JS `String(obj)` from ever surfacing `[object Object]`.
 */
export function formatCliError(raw, depth = 0) {
  if (raw == null) return '';
  if (typeof raw === 'string') {
    const s = raw.trim();
    return s === '[object Object]' ? '' : s;
  }
  if (raw instanceof Error) {
    return raw.message ? String(raw.message).trim() : String(raw);
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  if (depth > 3) return '';
  if (Array.isArray(raw)) {
    return raw
      .map((item) => formatCliError(item, depth + 1))
      .filter(Boolean)
      .join('；');
  }
  if (typeof raw === 'object') {
    const preferredKeys = [
      'user_error_message',
      'message',
      'short_error',
      'error_message',
      'detail',
      'reason',
      'error',
      'status_message',
      'description',
      'content',
      'summary',
    ];
    for (const key of preferredKeys) {
      if (raw[key] != null) {
        const extracted = formatCliError(raw[key], depth + 1);
        if (extracted) {
          const codePart =
            raw.code && !extracted.includes(String(raw.code)) ? `[${raw.code}] ` : '';
          return `${codePart}${extracted}`.trim();
        }
      }
    }
    try {
      const compact = JSON.stringify(raw);
      return compact && compact !== '{}' ? compact.slice(0, 320) : '';
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * Stream completion through Official Google Antigravity CLI (`agy`).
 */
async function runAntigravity({
  prompt,
  model,
  cwd,
  threadId,
  externalSessionId,
  onDelta,
  onThinking,
  onStatus,
  onToolStep,
  signal,
  _recoveryAttempted = false,
}) {
  const agyBin = resolveAgyBinary();
  if (!agyBin) {
    throw new Error('未找到官方 Google Antigravity CLI (`agy`)，请先安装并完成登录。');
  }

  const settings = getSettings();
  model = agyModelName(model);
  const childEnv = await desktopCliEnv(buildCordaChildEnv(threadId));
  if (signal?.aborted) throw new Error('执行已取消');
  const permMode = String(settings.providers?.agyPermissionMode || 'sandbox').trim().toLowerCase();

  // Guard against Linux MAX_ARG_STRLEN (128KB per argv entry) so huge contexts never crash with E2BIG
  let safePrompt = String(prompt || '');
  if (Buffer.byteLength(safePrompt, 'utf8') > 112000) {
    const head = safePrompt.slice(0, 26000);
    const tail = safePrompt.slice(-14000);
    safePrompt = `${head}\n\n[...上下文超长已自动安全截断中段以防 CLI 参数溢出...]\n\n${tail}`;
  }

  const args = [
    '-p',
    safePrompt,
    '--output-format',
    'stream-json',
  ];
  if (permMode === 'sandbox') {
    args.push('--sandbox');
  } else if (permMode === 'auto') {
    args.push('--mode', 'auto');
  } else if (permMode === 'accept-edits') {
    args.push('--mode', 'accept-edits');
  }
  if (model) {
    args.push('--model', model);
  }
  if (externalSessionId) {
    args.push('--conversation', externalSessionId);
  }

  return await new Promise((resolve, reject) => {
    const child = spawn(agyBin, args, {
      cwd: cwd && fs.existsSync(cwd) ? cwd : process.cwd(),
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let text = '';
    let finalResultText = '';
    let lastPlannerStepIndex = -1;
    let lastPlannerStepText = '';
    let thinking = '';
    const isRawToolEcho = (s) => /^\s*\{\s*\[[a-zA-Z0-9_]+\([\s\S]*\)\]\s*\}\s*$/.test(String(s || ''));
    let conversationId = externalSessionId || '';
    let usage = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, total_tokens: 0 };
    let finalError = '';
    let resultStatus = '';
    const toolSteps = [];
    const stepErrors = [];
    const startedAt = Date.now();
    let lastActivityAt = startedAt;
    let settled = false;
    let postResultTimer = null;

    const cleanup = () => {
      clearInterval(watchdogTimer);
      if (postResultTimer) {
        clearTimeout(postResultTimer);
        postResultTimer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };

    const killChildSafe = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
      setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
          else if (!child.killed) child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 1500).unref?.();
    };

    const waitPolicy = agyWaitPolicy();
    const watchdogTimer = setInterval(() => {
      if (settled) return;
      const now = Date.now();
      const idle = Math.floor((now - lastActivityAt) / 1000);
      if (!idle) return;
      const elapsed = Math.floor((now - startedAt) / 1000);
      const progress = agyWaitStatus(toolSteps, idle, elapsed, waitPolicy);
      if (!progress.expired) {
        if (idle >= 15) onStatus?.(progress);
        return;
      }
      settled = true;
      cleanup();
      killChildSafe();
      const reason = progress.web ? '网页检索' : progress.pending_tools ? '工具执行' : '模型响应';
      const error = new Error(
        `Antigravity ${reason}超时，连续 ${idle}s 无新进展，已用 ${elapsed}s。` +
        `记录了 ${toolSteps.length} 个工具步骤，请先核对已有成果。`
      );
      error.code = 'AGY_IDLE_TIMEOUT';
      error.toolCount = toolSteps.length;
      if (validAgySession(conversationId)) error.externalSessionId = conversationId;
      reject(error);
    }, waitPolicy.pollMs);
    watchdogTimer.unref?.();

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      killChildSafe();
      reject(new Error('生成已被用户中止'));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const stepStates = new Map();
    let connected = false;
    const recordToolStep = (su) => {
      const name = su.tool_name || su.tool_info?.name || su.step_type || 'tool';
      const idx = su.step_index;
      const errMsg =
        formatCliError(su.error) ||
        formatCliError(su.tool_info?.error) ||
        (su.state === 'ERROR' ? formatCliError(su.content) : '');
      const params = su.tool_info?.parameters || undefined;
      const isSubagent = /^(invoke_subagent|browser_subagent|define_subagent|run_workflow|swarm)$/i.test(name);
      const subagentRole = isSubagent
        ? String(
            params?.Role ||
              params?.role ||
              params?.TaskName ||
              params?.name ||
              params?.Description ||
              params?.TypeName ||
              name
          ).slice(0, 80)
        : '';
      const subagentType = isSubagent
        ? String(
            params?.TypeName ||
              params?.type_name ||
              (name === 'browser_subagent'
                ? 'browser'
                : name === 'run_workflow'
                  ? 'workflow'
                  : name === 'swarm'
                    ? 'swarm'
                    : 'subagent')
          )
        : '';
      const cmdLine =
        params?.CommandLine ||
        params?.command ||
        params?.Role ||
        params?.TaskName ||
        params?.Description ||
        params?.Path ||
        params?.path ||
        params?.Query ||
        params?.query ||
        (typeof params?.Prompt === 'string' ? params.Prompt.slice(0, 120) : '') ||
        (typeof params?.Task === 'string' ? params.Task.slice(0, 120) : '') ||
        '';
      const outText = su.tool_info?.output ? String(su.tool_info.output) : '';
      let target = toolSteps.find((s) => s.step_index === idx && s.name === name);
      if (target) {
        target.state = su.state || target.state;
        if (errMsg) target.error = String(errMsg);
        if (outText) target.output_preview = outText.slice(0, 600);
        if (typeof su.duration_seconds === 'number') target.duration_seconds = su.duration_seconds;
        if (subagentRole && !target.subagent_role) target.subagent_role = subagentRole;
      } else {
        target = {
          step_index: idx,
          provider: 'antigravity',
          name,
          is_subagent: isSubagent,
          subagent_role: subagentRole || undefined,
          subagent_type: subagentType || undefined,
          command: cmdLine ? String(cmdLine).slice(0, 400) : '',
          state: su.state || 'ACTIVE',
          parameters: params,
          error: errMsg ? String(errMsg) : '',
          output_preview: outText.slice(0, 600),
          duration_seconds: typeof su.duration_seconds === 'number' ? su.duration_seconds : undefined,
          ts: new Date().toISOString(),
        };
        toolSteps.push(target);
      }
      onToolStep?.({ ...target });
      if (errMsg || su.state === 'ERROR') {
        const msg = String(errMsg || `${name} 执行失败`);
        if (!stepErrors.includes(msg)) stepErrors.push(msg);
      }
    };

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('{')) return;
      try {
        const evt = JSON.parse(trimmed);
        const session = evt.conversation_id || evt.init?.conversation_id ||
          evt.step_update?.conversation_id || evt.result?.conversation_id;
        if (externalSessionId && session && session !== externalSessionId) {
          finalError = 'Antigravity 返回了不同的会话，已停止继续。请核对原任务。';
          killChildSafe();
          return;
        }
        if (session) conversationId = session;
        if (evt.event === 'init') {
          if (!connected) lastActivityAt = Date.now();
          connected = true;
          onStatus?.({
            stage: 'connected',
            provider: 'antigravity',
            model: evt.init?.model || model,
            permission_mode: evt.init?.permission_mode || permMode,
          });
        } else if (evt.event === 'step_update' && evt.step_update) {
          const su = evt.step_update;
          // Heartbeats and repeated unchanged state notifications cannot
          // keep a hung process alive. A real delta or a changed step can.
          const key = [su.step_index, su.step_type, su.tool_name || su.tool_info?.name].join(':');
          const state = [su.state, su.tool_info?.output?.length, su.thinking?.length].join(':');
          if (state !== stepStates.get(key) || su.text_delta || su.thought_delta || su.thinking_delta || su.output_delta) {
            lastActivityAt = Date.now();
            stepStates.set(key, state);
          }
          const tDelta =
            su.thought_delta ||
            su.thinking_delta ||
            (su.step_type === 'thinking' ? su.text_delta || su.thinking || '' : '');
          if (tDelta) {
            thinking += tDelta;
            onThinking?.(tDelta);
          } else if (
            su.text_delta &&
            (su.step_type === 'agent_response' || su.step_type === 'planner_response' || !su.step_type)
          ) {
            if (!isRawToolEcho(su.text_delta)) {
              text += su.text_delta;
              if (typeof su.step_index === 'number') {
                if (su.step_index !== lastPlannerStepIndex) {
                  lastPlannerStepIndex = su.step_index;
                  lastPlannerStepText = su.text_delta;
                } else {
                  lastPlannerStepText += su.text_delta;
                }
              }
              onDelta?.(su.text_delta);
            }
          } else if (su.step_type === 'tool' || su.tool_name || su.tool_info) {
            recordToolStep(su);
            const tName = su.tool_name || su.tool_info?.name || 'tool';
            onStatus?.({
              stage: su.state === 'DONE' ? `已完成工具：${tName}` : `调用工具：${tName}`,
              tool_name: tName,
              state: su.state,
            });
          } else if (su.state === 'ERROR' || su.error) {
            const errTxt =
              formatCliError(su.error) ||
              formatCliError(su.content) ||
              '步骤执行被拦截或失败';
            if (errTxt && !stepErrors.includes(errTxt)) stepErrors.push(errTxt);
            onStatus?.({ stage: 'error', error: errTxt });
          } else if (su.step_type && su.step_type !== 'user_input' && su.step_type !== 'system_message') {
            onStatus?.({ stage: su.step_type, state: su.state });
          }
          if (su.usage) {
            usage = { ...usage, ...su.usage };
          }
        } else if (evt.event === 'result' && evt.result) {
          const r = evt.result;
          lastActivityAt = Date.now();
          if (r.usage) usage = { ...usage, ...r.usage };
          resultStatus = String(r.status || '');
          if (r.status === 'ERROR' || r.error) {
            finalError = formatCliError(r.error) || 'Antigravity CLI 执行失败';
          } else if (r.response && String(r.response).trim() && !isRawToolEcho(r.response)) {
            finalResultText = String(r.response).trim();
            if (!text.includes(finalResultText)) {
              onDelta?.(text ? `\n\n${finalResultText}` : finalResultText);
            }
          }
          // Safeguard: if agy emitted final result but child MCP/subprocess lingers, settle cleanly after 2s
          if (!postResultTimer && !settled) {
            postResultTimer = setTimeout(() => {
              if (!settled) {
                finalizeAgy(0);
                killChildSafe();
              }
            }, 2000);
            postResultTimer.unref?.();
          }
        }
      } catch {
        // ignore non-json log line
      }
    };

    child.stdout.on('data', (chunk) => {
      if (settled) return;
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    const rejectWithSession = (message) => {
      const err = new Error(message);
      if (conversationId) err.externalSessionId = conversationId;
      return reject(err);
    };

    const finalizeAgy = (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      if (finalError) {
        return rejectWithSession(finalError);
      }

      if (externalSessionId && !_recoveryAttempted &&
          (code !== 0 || !/^(SUCCESS|DONE|COMPLETED)$/i.test(resultStatus) || !(finalResultText || lastPlannerStepText.trim()))) {
        return rejectWithSession('原会话未返回完整的成功结果，已保留下游任务等待状态。请核对执行记录。');
      }

      const rawAccum = text.trim();
      const lastStepClean = lastPlannerStepText.trim();
      // Prefer authoritative final `result.response` (or clean final planner step when `rawAccum` concatenated earlier
      // progress narration), so intermediate "已完成第一阶段…接下来…" notes don't pollute the final report!
      let resolvedText = '';
      if (finalResultText && !isRawToolEcho(finalResultText)) {
        if (
          lastStepClean.length >= 400 &&
          finalResultText.length > lastStepClean.length &&
          finalResultText.endsWith(lastStepClean)
        ) {
          resolvedText = lastStepClean;
        } else {
          resolvedText =
            finalResultText.length >= 100
              ? finalResultText
              : rawAccum && rawAccum.length > finalResultText.length * 1.4 && rawAccum.includes(finalResultText)
                ? rawAccum
                : finalResultText;
        }
      } else if (lastStepClean.length >= 400 && !isRawToolEcho(lastStepClean)) {
        resolvedText = lastStepClean;
      } else if (rawAccum && !isRawToolEcho(rawAccum)) {
        resolvedText = rawAccum;
      }
      const trimmedText = resolvedText;
      if (!trimmedText) {
        const mcpDenied = stepErrors.find((e) =>
          /permission check failed for mcp|user denied permission for mcp|project_memory/i.test(e)
        );
        // Compliant single-pass continuation: if an external MCP call was denied after prior research steps succeeded,
        // respect the denial (call zero MCP tools) and ask the same conversation to emit its already-researched report in plain text!
        if (mcpDenied && conversationId && toolSteps.length >= 1 && !_recoveryAttempted && !signal?.aborted) {
          onStatus?.({
            stage: '外部 MCP 权限受限，改用 Corda 原生协议汇总已完成检索…',
            recovery: true,
          });
          runAntigravity({
            prompt:
              '上一步外部 MCP 工具调用已被权限策略拒绝。请严格遵守该拒绝提示：不要再调用任何 MCP 工具或尝试绕过。请直接基于本会话前面已经获取到的全部真实检索与工具结果，立即输出完整、结构化的最终报告正文；如需沉淀共享记忆，请仅在正文最末尾使用 Corda 原生文本标签 <prism_action type="memory_upsert">{"category":"fact","domain":"general","title":"...","content":"..."}</prism_action>。',
            model,
            cwd,
            externalSessionId: conversationId,
            onDelta,
            onThinking,
            onStatus,
            onToolStep,
            signal,
            _recoveryAttempted: true,
          })
            .then((rec) => {
              resolve({
                ...rec,
                toolSteps: [...toolSteps, ...(rec.toolSteps || [])],
              });
            })
            .catch(reject);
          return;
        }

        const permDenied = stepErrors.find((e) => /permission|denied|unsandboxed/i.test(e));
        if (permDenied) {
          return rejectWithSession(
            mcpDenied
              ? `外部 MCP 工具在非交互模式下被权限拦截（${permDenied.slice(0, 180)}）。Corda 已改用原生记忆标签机制，重试即可直接完成。`
              : `Antigravity 工具执行被权限模式拦截：${permDenied.slice(0, 260)}。建议在右上角「设置 → Antigravity 执行权限模式」切换为「安全沙箱 (--sandbox)」或「自动模式 (--mode auto)」。`
          );
        }
        if (stepErrors.length > 0) {
          return rejectWithSession(`Antigravity 步骤执行异常：${stepErrors[0].slice(0, 280)}`);
        }
        if (resultStatus && resultStatus !== 'SUCCESS') {
          return rejectWithSession(`Antigravity CLI 返回非完成状态：${resultStatus}（会话 ${conversationId || 'unknown'}）`);
        }
        if (code !== 0) {
          return rejectWithSession(stderrBuf.trim() || `agy 进程退出码 ${code}`);
        }
        if (toolSteps.length > 0) {
          const summaryLines = toolSteps.map(
            (s) => `- \`${s.name}\` [${s.state}]${s.error ? `：${s.error.slice(0, 140)}` : ''}`
          );
          return resolve({
            text: `Antigravity 执行了以下工具步骤，但模型未返回最终自然语言总结：\n\n${summaryLines.join('\n')}`,
            thinking: thinking.trim(),
            externalSessionId: conversationId,
            usage,
            toolSteps,
            provider: 'antigravity',
            model,
          });
        }
        // Fallback diagnostic if truly zero text and zero tool errors
        const stderrClean = stderrBuf
          .split('\n')
          .filter((l) => l.trim() && !/warning:.*slash command/i.test(l))
          .join(' ')
          .trim();
        if (stderrClean) {
          return reject(new Error(`Antigravity 未返回正文：${stderrClean.slice(0, 280)}`));
        }
      }

      resolve({
        text: trimmedText,
        processNotes: finalResultText && rawAccum && rawAccum !== finalResultText ? rawAccum : '',
        thinking: thinking.trim(),
        externalSessionId: conversationId,
        usage,
        toolSteps,
        provider: 'antigravity',
        model,
      });
    };

    child.on('close', finalizeAgy);
  });
}

/**
 * Stream completion through Official OpenAI Codex CLI (`codex exec --json`),
 * using the user's legitimate ChatGPT / GPT subscription login.
 */
async function runCodex({
  prompt,
  model,
  effort,
  cwd,
  threadId: cordaThreadId,
  sandboxMode,
  externalSessionId,
  onDelta,
  onThinking,
  onStatus,
  onToolStep,
  signal,
}) {
  const codexBin = resolveCodexBinary();
  if (!codexBin) {
    throw new Error('未找到官方 OpenAI Codex CLI (`codex`)，请先安装并执行 `codex login`。');
  }

  const settings = getSettings();
  const eff = effort || settings.providers.codexReasoningEffort || 'low';
  const sandbox = sandboxMode || settings.providers.codexSandboxMode || 'read-only';

  const args = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '-c',
    'approval_policy="never"',
    '-c',
    `model_reasoning_effort="${eff}"`,
    '-c',
    'model_providers.custom.supports_websockets=false',
    '-c',
    'mcp_servers={}',
  ];
  if (!externalSessionId) {
    args.push('-s', sandbox);
  }
  if (model) {
    args.push('-m', model);
  }
  if (externalSessionId) {
    args.push('resume', externalSessionId, '-');
  } else {
    args.push('--ephemeral', '-');
  }

  const childEnv = await desktopCliEnv(buildCordaChildEnv(cordaThreadId));
  if (signal?.aborted) throw new Error('生成已被用户中止');
  return await new Promise((resolve, reject) => {
    const child = spawn(codexBin, args, {
      cwd: cwd && fs.existsSync(cwd) ? cwd : process.cwd(),
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });

    child.stdin.write(prompt);
    child.stdin.end();

    let stdoutBuf = '';
    let stderrBuf = '';
    let text = '';
    let thinking = '';
    let threadId = externalSessionId || '';
    let usage = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, total_tokens: 0 };
    let fatalError = '';
    let lastErrorHint = '';
    let capacityRetryCount = 0;
    const toolSteps = [];
    const startedAt = Date.now();
    let lastActivityAt = startedAt;
    let settled = false;
    let postTurnTimer = null;

    const cleanup = () => {
      clearInterval(watchdogTimer);
      if (postTurnTimer) {
        clearTimeout(postTurnTimer);
        postTurnTimer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };

    const killChildSafe = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
      setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
          else if (!child.killed) child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 1200).unref?.();
    };

    const finalizeCodex = (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      if (fatalError) {
        killChildSafe();
        return reject(new Error(fatalError));
      }
      if (code !== 0 && !text.trim()) {
        const stderrClean = stderrBuf
          .split('\n')
          .filter((l) => l.trim() && !/WARNING:|service tier|codex_models_manager|codex_mcp_startup/i.test(l))
          .join(' ')
          .trim();
        return reject(new Error(lastErrorHint || stderrClean || `codex exec 退出码 ${code}`));
      }
      resolve({
        text: text.trim(),
        thinking: thinking.trim(),
        externalSessionId: externalSessionId ? threadId : '',
        usage,
        toolSteps,
        provider: 'codex',
        model,
      });
    };

    const IDLE_STALL_SEC = Number(process.env.CORDA_IDLE_STALL_SEC || 240);
    const INITIAL_STALL_SEC = Number(process.env.CORDA_INITIAL_STALL_SEC || 90);
    const watchdogTimer = setInterval(() => {
      if (settled) return;
      const now = Date.now();
      const idleSec = Math.floor((now - lastActivityAt) / 1000);
      const elapsedSec = Math.floor((now - startedAt) / 1000);
      const limitSec = !text.trim() && toolSteps.length === 0 ? Math.min(INITIAL_STALL_SEC, IDLE_STALL_SEC) : IDLE_STALL_SEC;
      if (idleSec >= limitSec) {
        settled = true;
        cleanup();
        killChildSafe();
        const hintSuffix = lastErrorHint ? `（最后状态：${lastErrorHint.slice(0, 140)}）` : '';
        reject(
          new Error(
            `Codex CLI 连续 ${idleSec}s 无任何输出响应（总耗时 ${elapsedSec}s）${hintSuffix}，已自动中止防止永久卡死，请重试或切换模型。`
          )
        );
        return;
      }
      if (idleSec >= 12) {
        onStatus?.({
          stage: lastErrorHint
            ? `Codex 重试中 · ${elapsedSec}s (${lastErrorHint.slice(0, 48)})`
            : `Codex 推演中 · ${elapsedSec}s`,
          elapsed_sec: elapsedSec,
          idle_sec: idleSec,
        });
      }
    }, 10000);
    watchdogTimer.unref?.();

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      killChildSafe();
      reject(new Error('生成已被用户中止'));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('{')) return;
      try {
        const evt = JSON.parse(trimmed);
        if (evt.type === 'thread.started' && evt.thread_id) {
          threadId = evt.thread_id;
          onStatus?.({ stage: 'connected', provider: 'codex', model });
        } else if (evt.type === 'turn.started') {
          onStatus?.({ stage: 'thinking', provider: 'codex' });
        } else if (evt.type === 'error') {
          const msg = formatCliError(evt.message || evt.error);
          if (msg && !/service tier.*ultrafast/i.test(msg)) {
            lastErrorHint = msg;
            onStatus?.({ stage: `Codex 提示：${msg.slice(0, 80)}`, error: msg });
            if (RATE_LIMIT_RE.test(msg)) {
              capacityRetryCount += 1;
              // Fail fast on repeated capacity/rate-limit errors so auto-failover kicks in promptly
              if (capacityRetryCount >= 2 && !text.trim() && !settled) {
                fatalError = `Codex 模型 (${model || 'default'}) 容量拥堵：${msg}`;
                finalizeCodex(1);
                return;
              }
            }
          }
        } else if (evt.type === 'item.started' && evt.item) {
          const item = evt.item;
          if (item.type === 'command_execution') {
            onStatus?.({ stage: `执行命令：${String(item.command || '').slice(0, 56)}`, command: item.command });
          }
        } else if (evt.type === 'item.completed' && evt.item) {
          const item = evt.item;
          if (item.type === 'agent_message' && item.text) {
            text += (text ? '\n' : '') + item.text;
            onDelta?.(item.text);
          } else if (item.type === 'reasoning' && (item.text || item.summary)) {
            const rt = item.text || (Array.isArray(item.summary) ? item.summary.join('\n') : String(item.summary));
            thinking += (thinking ? '\n' : '') + rt;
            onThinking?.(rt);
          } else if (item.type === 'error' && item.message) {
            const msg = formatCliError(item.message);
            if (msg && !/service tier.*ultrafast/i.test(msg)) {
              lastErrorHint = msg;
              onStatus?.({ stage: `Codex 警告：${msg.slice(0, 80)}` });
            }
          } else if (item.type === 'command_execution') {
            const step = {
              step_index: toolSteps.length + 1,
              provider: 'codex',
              name: 'command_execution',
              command: String(item.command || ''),
              state: item.exit_code === 0 || item.status === 'completed' ? 'DONE' : 'ERROR',
              output_preview: String(item.aggregated_output || item.output || '').slice(0, 600),
              error: item.exit_code && item.exit_code !== 0 ? `exit code ${item.exit_code}` : '',
              ts: new Date().toISOString(),
            };
            toolSteps.push(step);
            onStatus?.({ stage: `已完成命令：${String(item.command || '').slice(0, 48)}`, command: item.command });
            onToolStep?.(step);
          }
        } else if (evt.type === 'item.delta' || evt.type === 'response.output_text.delta') {
          const d = evt.delta || evt.text || '';
          if (d) {
            text += d;
            onDelta?.(d);
          }
        } else if (evt.type === 'turn.completed') {
          if (evt.usage) {
            usage = {
              input_tokens: Number(evt.usage.input_tokens || 0),
              output_tokens: Number(evt.usage.output_tokens || 0),
              thinking_tokens: Number(evt.usage.reasoning_output_tokens || 0),
              total_tokens: Number(evt.usage.input_tokens || 0) + Number(evt.usage.output_tokens || 0),
            };
          }
          // CRITICAL: codex exec can leave background MCP/hook subprocesses open after turn.completed.
          // Resolve immediately after a short 350ms flush window and tear down the process group cleanly!
          if (!postTurnTimer && !settled) {
            postTurnTimer = setTimeout(() => {
              if (!settled) {
                finalizeCodex(0);
                killChildSafe();
              }
            }, 350);
            postTurnTimer.unref?.();
          }
        } else if (evt.type === 'turn.failed') {
          fatalError = formatCliError(evt.error || evt.message) || lastErrorHint || 'Codex turn failed';
          if (!settled) {
            finalizeCodex(1);
          }
        }
      } catch {
        // ignore
      }
    };

    child.stdout.on('data', (chunk) => {
      lastActivityAt = Date.now();
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', finalizeCodex);
  });
}

/**
 * Resolve display model label (e.g. `Muse Glimmer 1.5 30B (High)`) into exact API model ID + `reasoning_effort`.
 */
export function resolveOpenAICompatModelAndEffort(requestedModelRaw, explicitEffort = '', liveIds = []) {
  const requested = String(requestedModelRaw || '').trim();
  const m = OPENAI_EFFORT_SUFFIX_RE.exec(requested);
  const baseFamily = m ? m[1].trim() : requested;
  const rawSuffix = m ? m[2].toLowerCase() : '';
  const mapTier = (t) => {
    const k = String(t || '').toLowerCase();
    if (k === 'extra' || k === 'max' || k === 'xhigh') return 'xhigh';
    if (k === 'high') return 'high';
    if (k === 'medium' || k === 'med') return 'medium';
    if (k === 'low' || k === 'minimal' || k === 'off') return 'low';
    return '';
  };
  const suffixEffort = mapTier(rawSuffix);
  const fallbackEffort = mapTier(explicitEffort);

  const isMuseGlimmer =
    /muse[\s_-]*glimmer[\s_-]*1\.5/i.test(baseFamily) || /muse[\s_-]*glimmer[\s_-]*1\.5/i.test(requested);

  if (isMuseGlimmer) {
    const knownLive = liveIds.length > 0 ? liveIds : cachedOpenAICompatLiveIds;
    const apiModel =
      knownLive.find((id) => id === requested) ||
      knownLive.find((id) => id === baseFamily) ||
      knownLive.find((id) => id === 'muse-glimmer-1.5-30b') ||
      knownLive.find((id) => /muse[-_]?glimmer[-_]?1\.5/i.test(id)) ||
      'muse-glimmer-1.5-30b';
    return {
      apiModel,
      isMuseGlimmer: true,
      reasoningEffort: suffixEffort || fallbackEffort || 'high',
    };
  }

  const knownLive = liveIds.length > 0 ? liveIds : cachedOpenAICompatLiveIds;
  const apiModel =
    knownLive.includes(requested)
      ? requested
      : m && knownLive.includes(baseFamily)
        ? baseFamily
        : baseFamily || requested;

  return {
    apiModel,
    isMuseGlimmer: false,
    reasoningEffort: suffixEffort || '',
  };
}

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function buildOpenAICompatUserContent(promptText, userText = '', cwd = '') {
  const scanSource = String(userText || '');
  if (!scanSource) return promptText;

  const foundPaths = [];
  const pathRe = /(?:file:\/\/)?((?:\/|\.\.?\/)[^\s"'`<>()[\]]+\.(?:png|jpg|jpeg|webp|gif))/gi;
  let match;
  while ((match = pathRe.exec(scanSource)) !== null) {
    const rawP = match[1];
    const resolved = path.isAbsolute(rawP) ? rawP : path.resolve(cwd || process.cwd(), rawP);
    if (!foundPaths.includes(resolved) && fs.existsSync(resolved)) {
      try {
        const st = fs.statSync(resolved);
        if (st.isFile() && st.size > 0 && st.size <= 10 * 1024 * 1024) {
          foundPaths.push(resolved);
        }
      } catch {
        // ignore unreadable file
      }
    }
    if (foundPaths.length >= 4) break;
  }

  if (foundPaths.length === 0) return promptText;

  const parts = [];
  for (const imgPath of foundPaths) {
    try {
      const ext = path.extname(imgPath).toLowerCase();
      const mime = IMAGE_MIME_BY_EXT[ext] || 'image/png';
      const b64 = fs.readFileSync(imgPath).toString('base64');
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${mime};base64,${b64}` },
      });
    } catch {
      // ignore failed image read
    }
  }
  if (parts.length === 0) return promptText;
  parts.push({ type: 'text', text: promptText });
  return parts;
}

const OPENAI_COMPAT_AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Execute a non-interactive bash command in the workspace (or bound remote compute host) and return stdout/stderr.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Exact bash command line to execute' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a local text file (optionally within a line range).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Absolute or workspace-relative file path' },
          start_line: { type: 'integer', description: '1-based start line (optional)' },
          end_line: { type: 'integer', description: '1-based end line inclusive (optional)' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a local file with the provided text content.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Absolute or workspace-relative file path' },
          content: { type: 'string', description: 'Full file content to write' },
        },
        required: ['path', 'content'],
      },
    },
  },
];

function streamOpenAICompatSinglePass({ url, headers, payload, onDelta, onThinking, signal }) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch (err) {
      return reject(err);
    }
    const lib = parsedUrl.protocol === 'https:' ? https : http;
    const bodyStr = JSON.stringify(payload);

    const req = lib.request(
      parsedUrl,
      {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr, 'utf8'),
        },
        agent: false,
      },
      (res) => {
        res.setEncoding('utf8');
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          let errBody = '';
          res.on('data', (c) => {
            if (errBody.length < 4096) errBody += c;
          });
          res.on('end', () => {
            const err = new Error(`OpenAI-Compatible API HTTP ${res.statusCode || 0}: ${errBody.slice(0, 360)}`);
            err.httpStatus = res.statusCode || 0;
            err.responseBody = errBody;
            reject(err);
          });
          return;
        }

        let buf = '';
        let text = '';
        let thinking = '';
        let usage = null;
        const toolCallsByIdx = new Map();

        const processLine = (line) => {
          const t = line.trim();
          if (!t.startsWith('data:')) return;
          const rawJson = t.slice(5).trim();
          if (!rawJson || rawJson === '[DONE]') return;
          try {
            const json = JSON.parse(rawJson);
            if (json.usage) {
              const pTok = Number(json.usage.prompt_tokens || 0);
              const cTok = Number(json.usage.completion_tokens || 0);
              const rTok = Number(json.usage.completion_tokens_details?.reasoning_tokens || 0);
              usage = {
                input_tokens: pTok,
                output_tokens: cTok,
                thinking_tokens: rTok,
                total_tokens: Number(json.usage.total_tokens || pTok + cTok),
              };
            }
            const delta = json.choices?.[0]?.delta;
            if (!delta) return;
            const rDelta = delta.reasoning_content ?? delta.reasoning;
            if (rDelta) {
              thinking += rDelta;
              onThinking?.(rDelta);
            }
            if (delta.content) {
              text += delta.content;
              onDelta?.(delta.content);
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = typeof tc.index === 'number' ? tc.index : 0;
                let cur = toolCallsByIdx.get(idx);
                if (!cur) {
                  cur = {
                    id: tc.id || `call_${idx}_${Date.now()}`,
                    type: 'function',
                    function: { name: '', arguments: '' },
                  };
                  toolCallsByIdx.set(idx, cur);
                }
                if (tc.id) cur.id = tc.id;
                if (tc.function?.name) cur.function.name += tc.function.name;
                if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
              }
            }
          } catch {
            // ignore partial / non-JSON SSE frame
          }
        };

        res.on('data', (chunk) => {
          buf += chunk;
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const l of lines) processLine(l);
        });

        res.on('end', () => {
          if (buf.trim()) processLine(buf);
          const toolCalls = [...toolCallsByIdx.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, v]) => v)
            .filter((v) => v.function.name);
          resolve({ text, thinking, toolCalls, usage });
        });

        res.on('error', reject);
      }
    );

    const onAbort = () => {
      req.destroy(new Error('生成已被用户中止'));
    };
    if (signal) {
      if (signal.aborted) {
        req.destroy();
        return reject(new Error('生成已被用户中止'));
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('close', () => {
      signal?.removeEventListener?.('abort', onAbort);
    });
    req.on('error', (err) => {
      signal?.removeEventListener?.('abort', onAbort);
      reject(err);
    });

    req.write(bodyStr);
    req.end();
  });
}

async function executeOpenAICompatTool(tc, { safeCwd, threadId, targetHost, stepIndex, onStatus, onToolStep }) {
  const fnName = tc.function?.name || 'tool';
  let args = {};
  try {
    args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
  } catch (err) {
    return {
      output: `Invalid JSON tool arguments: ${err.message}`,
      step: {
        step_index: stepIndex,
        provider: 'openai_compat',
        name: fnName,
        command: String(tc.function?.arguments || '').slice(0, 200),
        state: 'ERROR',
        error: `JSON parse error: ${err.message}`,
        output_preview: '',
        ts: new Date().toISOString(),
      },
    };
  }

  const startedAt = Date.now();
  if (fnName === 'run_command') {
    const cmd = String(args.command || '').trim();
    onStatus?.({ stage: `执行命令：${cmd.slice(0, 56)}`, tool_name: 'run_command', command: cmd });
    const runningStep = {
      step_index: stepIndex,
      provider: 'openai_compat',
      name: 'run_command',
      command: cmd.slice(0, 400),
      state: 'RUNNING',
      output_preview: '',
      error: '',
      ts: new Date().toISOString(),
    };
    onToolStep?.(runningStep);

    let exitCode = 0;
    let stdout = '';
    let stderr = '';
    if (targetHost && targetHost !== 'local') {
      const remoteRes = await execOnComputeHost(targetHost, cmd, { cwd: '', timeoutMs: 45000 });
      exitCode = remoteRes.exit_code;
      stdout = remoteRes.stdout || '';
      stderr = remoteRes.stderr || '';
    } else {
      try {
        const res = await execFileAsync('/bin/bash', ['-lc', cmd], {
          cwd: safeCwd,
          env: buildCordaChildEnv(threadId),
          timeout: 45000,
          maxBuffer: 2 * 1024 * 1024,
        });
        stdout = String(res.stdout || '').trimEnd();
        stderr = String(res.stderr || '').trimEnd();
      } catch (err) {
        exitCode = Number(err?.code) || 1;
        stdout = String(err?.stdout || '').trimEnd();
        stderr = String(err?.stderr || err?.message || '').trimEnd();
      }
    }

    const durationSec = +((Date.now() - startedAt) / 1000).toFixed(2);
    const combined = [stdout, stderr ? `[stderr]\n${stderr}` : ''].filter(Boolean).join('\n').trim();
    const doneStep = {
      ...runningStep,
      state: exitCode === 0 ? 'DONE' : 'ERROR',
      output_preview: (combined || `(exit ${exitCode})`).slice(0, 800),
      error: exitCode !== 0 ? (stderr || `exit code ${exitCode}`).slice(0, 260) : '',
      duration_seconds: durationSec,
    };
    onToolStep?.(doneStep);
    onStatus?.({ stage: `已完成命令：${cmd.slice(0, 48)}`, tool_name: 'run_command', state: doneStep.state });
    return {
      output: `exit_code: ${exitCode}\n${(combined || '(no output)').slice(0, 24000)}`,
      step: doneStep,
    };
  }

  if (fnName === 'read_file') {
    const rawPath = String(args.path || '').trim();
    const fullPath = path.isAbsolute(rawPath) ? rawPath : path.resolve(safeCwd, rawPath);
    onStatus?.({ stage: `读取文件：${path.basename(fullPath)}`, tool_name: 'read_file' });
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      const allLines = content.split('\n');
      const sLine = Math.max(1, Number(args.start_line) || 1);
      const eLine = Math.min(allLines.length, Number(args.end_line) || sLine + 399);
      const sliced = allLines
        .slice(sLine - 1, eLine)
        .map((l, idx) => `${sLine + idx}: ${l}`)
        .join('\n')
        .slice(0, 32000);
      const step = {
        step_index: stepIndex,
        provider: 'openai_compat',
        name: 'read_file',
        command: `${fullPath} (L${sLine}-L${eLine})`,
        state: 'DONE',
        output_preview: sliced.slice(0, 600),
        error: '',
        duration_seconds: +((Date.now() - startedAt) / 1000).toFixed(2),
        ts: new Date().toISOString(),
      };
      onToolStep?.(step);
      return {
        output: `File: ${fullPath} (showing lines ${sLine}-${eLine} of ${allLines.length})\n${sliced}`,
        step,
      };
    } catch (err) {
      const step = {
        step_index: stepIndex,
        provider: 'openai_compat',
        name: 'read_file',
        command: fullPath,
        state: 'ERROR',
        output_preview: '',
        error: err.message,
        ts: new Date().toISOString(),
      };
      onToolStep?.(step);
      return { output: `Error reading ${fullPath}: ${err.message}`, step };
    }
  }

  if (fnName === 'write_file') {
    const rawPath = String(args.path || '').trim();
    const fullPath = path.isAbsolute(rawPath) ? rawPath : path.resolve(safeCwd, rawPath);
    const fileContent = String(args.content ?? '');
    onStatus?.({ stage: `写入文件：${path.basename(fullPath)}`, tool_name: 'write_file' });
    try {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, fileContent, 'utf8');
      const step = {
        step_index: stepIndex,
        provider: 'openai_compat',
        name: 'write_file',
        command: `${fullPath} (${Buffer.byteLength(fileContent, 'utf8')} bytes)`,
        state: 'DONE',
        output_preview: `Wrote ${Buffer.byteLength(fileContent, 'utf8')} bytes to ${fullPath}`,
        error: '',
        duration_seconds: +((Date.now() - startedAt) / 1000).toFixed(2),
        ts: new Date().toISOString(),
      };
      onToolStep?.(step);
      return { output: `Successfully wrote ${Buffer.byteLength(fileContent, 'utf8')} bytes to ${fullPath}`, step };
    } catch (err) {
      const step = {
        step_index: stepIndex,
        provider: 'openai_compat',
        name: 'write_file',
        command: fullPath,
        state: 'ERROR',
        output_preview: '',
        error: err.message,
        ts: new Date().toISOString(),
      };
      onToolStep?.(step);
      return { output: `Error writing ${fullPath}: ${err.message}`, step };
    }
  }

  return {
    output: `Unsupported tool: ${fnName}`,
    step: {
      step_index: stepIndex,
      provider: 'openai_compat',
      name: fnName,
      command: '',
      state: 'ERROR',
      error: `Unsupported tool: ${fnName}`,
      output_preview: '',
      ts: new Date().toISOString(),
    },
  };
}

/**
 * Standard OpenAI-Compatible Chat Completions Streaming API (vLLM / Muse Glimmer 1.5 / OpenAI API / Ollama / LM Studio).
 * Supports:
 *  - Direct proxy-safe HTTP(S) streaming (Tailscale / LAN / localhost friendly)
 *  - Controllable reasoning tiers (`Low` / `Medium` / `High` / `XHigh` -> `reasoning_effort`)
 *  - Dual thinking stream fields (`delta.reasoning` & `delta.reasoning_content`)
 *  - Multimodal local image attachment (`image_url` base64 data URI)
 *  - Multi-turn agentic tool loop (`run_command`, `read_file`, `write_file`) for coding & terminal tasks
 */
async function runOpenAICompat({
  prompt,
  systemPrompt,
  userText = '',
  model,
  effort,
  cwd,
  threadId = '',
  targetHost = 'local',
  orchestrationEnabled,
  threadKind = 'main',
  onDelta,
  onThinking,
  onStatus,
  onToolStep,
  signal,
}) {
  const settings = getSettings();
  const baseUrl = (settings.providers.openaiCompatBaseUrl || '').replace(/\/+$/, '');
  const apiKey = settings.providers.openaiCompatApiKey || '';
  if (!baseUrl) {
    throw new Error('未配置 OpenAI 兼容端点 URL，请在设置中填写。');
  }

  const chosenLabel = model || settings.providers.openaiCompatModel || 'Muse Glimmer 1.5 30B (High)';
  const { apiModel, isMuseGlimmer, reasoningEffort } = resolveOpenAICompatModelAndEffort(chosenLabel, effort);
  const safeCwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();

  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  onStatus?.({
    stage: 'connected',
    provider: 'openai_compat',
    model: chosenLabel,
    api_model: apiModel,
    reasoning_effort: reasoningEffort || undefined,
  });

  const userContent = isMuseGlimmer
    ? buildOpenAICompatUserContent(prompt, userText, safeCwd)
    : prompt;

  const messages = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    { role: 'user', content: userContent },
  ];

  // Enable agentic tool execution in sub-threads or when Main Thread is in direct non-orchestration mode
  let enableTools = threadKind !== 'main' || (orchestrationEnabled ?? settings.orchestration?.enabled) === false;
  const remote = Boolean(targetHost && targetHost !== 'local');
  const availableTools = remote
    ? OPENAI_COMPAT_AGENT_TOOLS.filter(t => t.function.name === 'run_command')
    : OPENAI_COMPAT_AGENT_TOOLS;
  let sendEffort = Boolean(reasoningEffort);

  let fullText = '';
  let fullThinking = '';
  const toolSteps = [];
  const totalUsage = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, total_tokens: 0 };
  let hasRealUsage = false;
  const MAX_ROUNDS = 10;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const payload = {
      model: apiModel,
      stream: true,
      stream_options: { include_usage: true },
      messages,
      ...(isMuseGlimmer ? { temperature: 1.0, top_p: 0.95 } : {}),
      ...(sendEffort && reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      ...(enableTools ? { tools: availableTools, tool_choice: 'auto' } : {}),
    };

    let passRes;
    try {
      passRes = await streamOpenAICompatSinglePass({
        url: `${baseUrl}/chat/completions`,
        headers,
        payload,
        onDelta,
        onThinking,
        signal,
      });
    } catch (err) {
      // Graceful fallback for generic OpenAI-compatible servers that don't support `tools` or `reasoning_effort`
      if (round === 0 && err?.httpStatus === 400 && (enableTools || sendEffort)) {
        enableTools = false;
        sendEffort = false;
        const fallbackPayload = {
          model: apiModel,
          stream: true,
          messages: [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            { role: 'user', content: prompt },
          ],
        };
        passRes = await streamOpenAICompatSinglePass({
          url: `${baseUrl}/chat/completions`,
          headers,
          payload: fallbackPayload,
          onDelta,
          onThinking,
          signal,
        });
      } else {
        throw err;
      }
    }

    if (passRes.thinking) {
      fullThinking += (fullThinking ? '\n' : '') + passRes.thinking;
    }
    if (passRes.text) {
      fullText += passRes.text;
    }
    if (passRes.usage) {
      hasRealUsage = true;
      totalUsage.input_tokens += passRes.usage.input_tokens;
      totalUsage.output_tokens += passRes.usage.output_tokens;
      totalUsage.thinking_tokens += passRes.usage.thinking_tokens;
      totalUsage.total_tokens += passRes.usage.total_tokens;
    }

    if (!enableTools || !passRes.toolCalls || passRes.toolCalls.length === 0) {
      break;
    }

    // Record assistant tool_calls turn and execute each tool
    messages.push({
      role: 'assistant',
      content: passRes.text || '',
      tool_calls: passRes.toolCalls,
    });

    if (passRes.text && !passRes.text.endsWith('\n')) {
      fullText += '\n\n';
      onDelta?.('\n\n');
    }

    for (const tc of passRes.toolCalls) {
      if (!availableTools.some(tool => tool.function.name === tc.function?.name)) {
        throw new Error('当前执行位置不支持此工具，已停止，未回退到本机执行');
      }
      if (signal?.aborted) throw new Error('生成已被用户中止');
      const { output, step } = await executeOpenAICompatTool(tc, {
        safeCwd,
        threadId,
        targetHost,
        stepIndex: toolSteps.length + 1,
        onStatus,
        onToolStep,
      });
      toolSteps.push(step);
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: tc.function.name,
        content: output,
      });
    }
  }

  if (!hasRealUsage) {
    totalUsage.input_tokens = Math.ceil(prompt.length / 3);
    totalUsage.output_tokens = Math.ceil(fullText.length / 3);
    totalUsage.thinking_tokens = Math.ceil(fullThinking.length / 3);
    totalUsage.total_tokens = totalUsage.input_tokens + totalUsage.output_tokens;
  }

  return {
    text: fullText.trim(),
    thinking: fullThinking.trim(),
    externalSessionId: '',
    usage: totalUsage,
    toolSteps,
    provider: 'openai_compat',
    model: chosenLabel,
  };
}

/**
 * Built-in Zero-Quota Local Orchestration Simulator (instant streaming, showcases full Letta+OpenClaw+LCM workflow
 * including dynamic domain category creation & cross-category shared memory/context access).
 */
async function runSimulator({ threadKind, userText, threadTitle, systemPrompt = '', onDelta, onThinking, signal }) {
  const clean = String(userText || '').trim();
  const hasRecallEvidence = systemPrompt.includes('=== Lossless & Cross-Category Evidence Retrieved Just Now ===');
  const hasProactiveCross = systemPrompt.includes('=== Proactive Cross-Category Shared Memories & Sibling Evidence ===');

  const checkAbort = () => {
    if (signal?.aborted) throw new Error('已被用户中止');
  };
  const sleep = (ms) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('已被用户中止'));
      const t = setTimeout(() => {
        signal?.removeEventListener?.('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        reject(new Error('已被用户中止'));
      };
      signal?.addEventListener?.('abort', onAbort, { once: true });
    });

  const think =
    threadKind === 'main'
      ? `正在分析主对话意图：「${clean.slice(0, 60)}」。检查现有分类体系、共享记忆索引与活跃子对话，判断是否需要动态新建领域分类并拆解多路并行子任务…`
      : `正在隔离上下文子对话「${threadTitle}」中推进任务：「${clean.slice(0, 60)}」。已扫描跨分类共享记忆索引与异类子对话地图，准备结合跨类成果输出可执行结论…`;

  for (const ch of think.match(/.{1,12}/g) || []) {
    checkAbort();
    onThinking?.(ch);
    await sleep(12);
  }

  let out = '';
  if (threadKind === 'main') {
    const hasAmbiguitySignal = systemPrompt.includes('⚠️ AMBIGUITY_DETECTED:');
    const confirmedDirect = systemPrompt.includes('✅ 用户已明确确认：请**直接在主对话回复/分析**');
    const confirmedNewSub = systemPrompt.includes('✅ 用户已明确确认：请**新建独立子对话**');
    const orchestrationDisabled = systemPrompt.includes('=== 编排模式：已关闭（单对话直答模式）===');
    const isRobotics = /机械臂|机器人|urdf|运动学|kinematics|robotic/i.test(clean);
    const customDomainMatch = clean.match(/(?:新增|新建|启动|开始|做一个|开发一个)一个?([\u4e00-\u9fffA-Za-z0-9]{2,10})(?:的?开发|项目|系统|平台|任务)/);
    const wantsMulti = /拆分|并行|同时|调研|开发|设计|方案|架构|实现|规划|任务|帮我/i.test(clean);

    if (orchestrationDisabled && !confirmedNewSub) {
      out = [
        `<prism_brief>当前为单对话直答模式，已在主对话直接回复，未派发子代理。</prism_brief>`,
        `当前 **编排模式已关闭（单对话直答）**，我已直接在主对话为你处理「${clean.slice(0, 64)}」：\n\n- 保持全部上下文留在永续主对话内，不额外拆分子代理；\n- 如需自动并行拆分并由主控按任务难度调配子代理模型，可随时在输入框左下角开启 **编排模式**。`,
      ].join('\n');
    } else if (hasAmbiguitySignal) {
      // Parse candidate sub-threads surfaced by Corda's single-thread ambiguity detector
      const candSection = systemPrompt.split('=== Task Routing Candidates & Ambiguity Signal')[1] || '';
      const candMatches = [...candSection.matchAll(/^\d+\.\s+\[(sub_[a-z0-9_]+)\]\s+\(分类:([^/]+)\/([^|\s]+)\s+\|[^)]+\)\s+([^—\n]+)(?:\s+—\s+([^\n]+))?/gim)];
      const options = candMatches.slice(0, 4).map((m, i) => ({
        id: `opt_${i + 1}`,
        kind: 'continue_subthread',
        label: `继续：${m[4].trim()}`,
        description: (m[5] || `接续「${m[2].trim()}」分类下该子对话的现有上下文与成果`).trim().slice(0, 90),
        thread_id: m[1].trim(),
        category: m[3].trim(),
        category_name: m[2].trim(),
        recommended: i === 0,
        followup_prompt: `继续在子对话「${m[4].trim()}」中推进：${clean}`,
      }));
      options.push({
        id: `opt_${options.length + 1}`,
        kind: 'new_subthread',
        label: '新建独立子对话执行本次任务',
        description: '不沿用旧上下文，另开一条干净任务分支并自动归类',
        followup_prompt: `请新建独立子对话处理：${clean}`,
      });
      options.push({
        id: `opt_${options.length + 1}`,
        kind: 'direct_main',
        label: '仅在主对话直接对比 / 讨论',
        description: '暂不派发子对话，直接在主控中横向分析',
        followup_prompt: `直接在主对话回复或横向比较：${clean}`,
      });
      out = [
        `<prism_brief>检测到 ${candMatches.length || options.length} 个相近历史任务，请先点选确认本次要推进的准确目标。</prism_brief>`,
        `由于我们在同一永续主对话下并行沉淀了多个相似主题的子对话，为避免误判或把指令派发到错误的上下文，请先在下方确认本次要推进的目标：`,
        '',
        `<prism_action type="clarify_intent">${JSON.stringify({
          question: '你想继续推进哪一个具体任务目标？',
          reason: `检测到 ${candMatches.length || 2} 个与当前描述相近的历史子对话，先确认再执行以防误判`,
          original_prompt: clean,
          allow_custom: true,
          options,
        })}</prism_action>`,
      ].join('\n');
    } else if (confirmedDirect) {
      out = [
        `<prism_brief>已按你的确认直接在主对话作答，未新建或改动任何子对话。</prism_brief>`,
        `收到确认，本次直接在永续主对话为你梳理：\n- 围绕「${clean.replace(/【已确认目标[^】]*】\s*/g, '').slice(0, 80)}」，已保留各子对话隔离上下文不被干扰。\n- 如后续决定落到某个具体任务分支，随时点选或直接指明即可无缝接续。`,
      ].join('\n');
    } else if (confirmedNewSub) {
      const topic = clean.replace(/【已确认目标[^】]*】\s*/g, '').replace(/^请(?:不要沿用旧子对话，直接)?新建(?:一个)?独立子对话(?:来)?处理[：:\s]*/g, '').trim();
      out = [
        `<prism_brief>已按你的确认新建独立子对话推进，未修改原有历史分支。</prism_brief>`,
        `收到确认，已为你新建一条干净的独立子对话推进 **「${topic.slice(0, 32)}」**：`,
        '',
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: `${topic.slice(0, 26)} · 新独立任务`,
          goal: `独立推进：${topic}`,
          priority: 'P1',
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: topic,
        })}</prism_action>`,
      ].join('\n');
    } else if (isRobotics) {
      out = [
        `<prism_brief>已动态新建「机械臂」专属分类，并并行拆解 URDF 构建、运动学求解与可视化仿真 3 个子对话推进。</prism_brief>`,
        `我检测到这是一个独立的**机械臂工程领域任务**，已自动动态新增子对话分类 **「机械臂」(\`robotic-arm\`)**，并将核心工作拆解为 **3 个并行子对话** 归入该分类下，同时登记共享记忆索引供其他类别任务随时检索复用：`,
        '',
        `1. **机械臂 · URDF 模型构建**：构建连杆/关节拓扑、惯量与碰撞网格；`,
        `2. **机械臂 · 运动学正逆解 (FK/IK)**：推导 DH 参数、雅可比与数值/解析逆解接口；`,
        `3. **机械臂 · 三维可视化仿真**：加载 URDF 渲染关节轨迹与工作空间。`,
        '',
        `<prism_action type="upsert_category">${JSON.stringify({
          slug: 'robotic-arm',
          name: '机械臂',
          description: '机械臂本体建模、URDF构建、运动学正逆解与三维可视化仿真',
          color: '#06B6D4',
          icon: 'cpu',
          auto_rules: ['机械臂', 'URDF', '运动学', '正逆解', 'FK', 'IK', '关节', '连杆', '末端执行器', 'DH参数', '机器人'],
        })}</prism_action>`,
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: 'URDF 构建与连杆参数定义',
          goal: '完成 6-DOF 机械臂 URDF 文件结构、连杆坐标系、关节限位与网格资源规范，并将关键关节接口写入共享记忆',
          category: 'robotic-arm',
          category_name: '机械臂',
          priority: 'P0',
          difficulty: 'medium',
          tags: ['机械臂', 'URDF', '连杆拓扑'],
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: `针对「${clean}」，构建 6-DOF 机械臂 URDF 模型结构（base_link → link1..link6 + joint1..joint6 限位与 DH 关键尺寸），把可复用的关节命名与参数写入共享记忆。`,
        })}</prism_action>`,
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: '运动学正逆解求解器 (FK/IK)',
          goal: '实现 6-DOF 机械臂正运动学与逆运动学求解接口及奇异点检测，并沉淀接口契约至共享记忆',
          category: 'robotic-arm',
          category_name: '机械臂',
          priority: 'P0',
          difficulty: 'complex',
          tags: ['机械臂', '运动学', 'FK', 'IK'],
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: `针对「${clean}」，设计运动学正逆解（FK/IK）求解器接口、关节角输入输出格式与阻尼最小二乘收敛参数，写入共享记忆供可视化与控制模块调用。`,
        })}</prism_action>`,
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: '三维运动可视化与轨迹预览',
          goal: '基于 URDF 模型与运动学关节角流实现机械臂实时 3D 可视化与碰撞边界展示',
          category: 'robotic-arm',
          category_name: '机械臂',
          priority: 'P1',
          difficulty: 'simple',
          tags: ['机械臂', '可视化', '3D仿真'],
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: `针对「${clean}」，设计机械臂 3D 可视化场景、URDF 加载管线与实时关节角驱动协议，完成后折叠结论并写入共享记忆。`,
        })}</prism_action>`,
        `<prism_action type="memory_upsert">${JSON.stringify({
          category: 'architecture',
          domain: 'robotic-arm',
          title: '机械臂开发总控架构与模块接口',
          content: `新建「机械臂 (robotic-arm)」领域分类，拆分为 URDF 构建、运动学正逆解 (FK/IK)、三维可视化 3 条并行子对话；统一约定 6-DOF 关节命名 joint1..joint6、弧度制输入与标准 SE(3) 末端位姿接口，供跨分类任务检索引用。`,
          tags: ['机械臂', 'URDF', '运动学', '可视化'],
        })}</prism_action>`,
      ].join('\n');
    } else if (customDomainMatch && wantsMulti) {
      const domainName = customDomainMatch[1];
      out = [
        `<prism_brief>已动态新建「${domainName}」分类，并拆分核心架构与工程落地子对话并行推进。</prism_brief>`,
        `已根据新任务需求动态新建专属分类 **「${domainName}」**，并拆解以下并行子对话归类其中：`,
        '',
        `<prism_action type="upsert_category">${JSON.stringify({
          slug: domainName,
          name: domainName,
          description: `${domainName}专项任务建模、研发与验证`,
          auto_rules: [domainName],
        })}</prism_action>`,
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: `${domainName} · 架构与核心建模`,
          goal: `围绕「${clean}」完成 ${domainName} 核心模型与接口定义`,
          category: domainName,
          category_name: domainName,
          priority: 'P0',
          tags: [domainName, '建模'],
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: `请围绕「${clean}」完成 ${domainName} 的核心建模与接口规范，并写入共享记忆。`,
        })}</prism_action>`,
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: `${domainName} · 算法实现与可视化验证`,
          goal: `围绕「${clean}」完成 ${domainName} 核心算法与交互可视化`,
          category: domainName,
          category_name: domainName,
          priority: 'P1',
          tags: [domainName, '实现', '验证'],
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: `请围绕「${clean}」给出 ${domainName} 的核心算法实现与可视化验证方案，完成后折叠回报。`,
        })}</prism_action>`,
      ].join('\n');
    } else if (wantsMulti) {
      const subTitle1 = `${clean.slice(0, 22).replace(/[，。！？\s]+/g, '') || '核心任务'} · 架构与调研`;
      const subTitle2 = `${clean.slice(0, 22).replace(/[，。！？\s]+/g, '') || '核心任务'} · 工程落地实现`;
      out = [
        `我已分析你的需求，为避免污染永续主对话上下文，我自动将其拆解为 **2 个分类子对话** 并行推进，同时把关键需求沉淀至共享记忆索引：`,
        '',
        `1. **架构与调研子对话**：自动归类至 \`research\`，负责方案对比与核心接口边界；`,
        `2. **工程实现子对话**：自动归类至 \`engineering\`，负责代码落地与验证。`,
        '',
        `你可以在右侧/上方 **实时协作看板** 实时查看两路子对话的推进脉动，或直接点击下方任务卡进入任意子对话继续下达细粒度指令。完成后它们会自动通过 Context-Folding 折回精简结论。`,
        '',
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: subTitle1,
          goal: `围绕「${clean}」完成技术调研与结构设计`,
          category: 'research',
          priority: 'P1',
          difficulty: 'medium',
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: `请围绕用户目标「${clean}」梳理核心方案要点、关键权衡与风险，并沉淀一条 architecture 共享记忆。`,
        })}</prism_action>`,
        `<prism_action type="dispatch_subtask">${JSON.stringify({
          title: subTitle2,
          goal: `围绕「${clean}」产出落地步骤与验证清单`,
          category: 'engineering',
          priority: 'P0',
          difficulty: 'complex',
          provider: 'simulator',
          model: 'prism-sim-orchestrator',
          prompt: `请围绕用户目标「${clean}」给出可执行实施步骤与验收标准，完成后折叠总结汇报主对话。`,
        })}</prism_action>`,
        `<prism_action type="memory_upsert">${JSON.stringify({
          category: 'decision',
          domain: 'workspace',
          title: `主线目标登记：${clean.slice(0, 36)}`,
          content: `用户在永续主对话提出目标：「${clean}」。已自动拆分为调研与工程两路子对话协同推进。`,
          tags: ['主线任务', '自动拆解'],
        })}</prism_action>`,
      ].join('\n');
    } else {
      out = [
        `已在永续主控中收到：「${clean}」。`,
        '',
        `这是一条轻量级交互，已在当前主线程直接响应（未额外创建多余子对话），并已同步更新工作上下文与无损原文库。若需要展开多步并行推进，随时告诉我目标，我会自动动态分类并派发子对话。`,
      ].join('\n');
    }
  } else {
    // Sub-thread simulator: demonstrate cross-category read_thread_context when user asks to reference another category!
    const asksCrossRobotic =
      !hasRecallEvidence &&
      /机械臂|urdf|运动学|参考.*其他|跨分类|跨对话/i.test(clean) &&
      !/urdf|运动学|可视化/i.test(threadTitle || '') &&
      systemPrompt.includes('robotic-arm');

    if (asksCrossRobotic) {
      out = [
        `正在跨分类检索「机械臂」类别下的共享记忆与子对话上下文…`,
        `<prism_action type="read_thread_context">${JSON.stringify({
          category: 'robotic-arm',
          query: clean.slice(0, 40),
          max_messages: 4,
        })}</prism_action>`,
      ].join('\n');
    } else {
      const crossEvidenceNote = hasRecallEvidence
        ? `- **跨分类上下文引用**：已通过 \`read_thread_context\` 成功读取其他分类子对话的完整上下文与共享记忆，并直接复用其接口规范（如 6-DOF \`joint1..joint6\`、URDF 连杆拓扑与 FK/IK 接口）；`
        : hasProactiveCross
          ? `- **跨分类共享记忆关联**：已自动命中并复用全局共享记忆索引中来自其他分类的成果摘要；`
          : `- **核心结论**：明确了输入/输出边界与可复用的关键步骤，确保与全局共享记忆保持一致；`;

      const isUrdf = /urdf/i.test(`${threadTitle} ${clean}`);
      const isKin = /运动学|fk|ik/i.test(`${threadTitle} ${clean}`);
      const memTitle = isUrdf
        ? 'URDF 6-DOF 机械臂连杆与关节限位规范'
        : isKin
          ? '6-DOF 机械臂 FK/IK 求解器接口契约'
          : `${threadTitle} · 阶段结论`;
      const memContent = isUrdf
        ? '定义 6-DOF 机械臂 URDF：base_link → link1..link6，关节 joint1..joint6（弧度限位 ±3.14 rad），DH 标称臂长 L1=0.32m、L2=0.45m、L3=0.38m，导出标准 meshes 与 collision 几何，供运动学与可视化以及外部控制台跨类复用。'
        : isKin
          ? '提供 forwardKinematics(q[6]) -> SE(3) 与 inverseKinematics(targetPose, qInit) -> q[6] 阻尼最小二乘求解器（λ=0.02，误差阈值 1e-4m），严格匹配 URDF 的 joint1..joint6 顺序。'
          : `子对话「${threadTitle}」处理指令「${clean.slice(0, 100)}」后产出阶段性结论，已同步至共享记忆索引供主对话及其他分类分支复用。`;

      out = [
        `### 子对话「${threadTitle}」执行完成`,
        '',
        `针对指令「${clean.slice(0, 120)}」，已完成隔离上下文推演：`,
        crossEvidenceNote,
        `- **成果沉淀**：${memContent}`,
        '',
        `<prism_action type="memory_upsert">${JSON.stringify({
          category: isUrdf || isKin ? 'architecture' : 'handoff',
          domain: isUrdf || isKin ? 'robotic-arm' : 'subthread',
          title: memTitle,
          content: memContent,
          tags: [threadTitle.slice(0, 16), '子对话成果', '跨类可检索'],
        })}</prism_action>`,
        `<prism_action type="fold_to_main">${JSON.stringify({
          summary: `子对话「${threadTitle}」已完成：${memContent.slice(0, 140)}`,
        })}</prism_action>`,
      ].join('\n');
    }
  }

  for (const ch of out.match(/.{1,18}/gs) || []) {
    checkAbort();
    onDelta?.(ch);
    await sleep(10);
  }

  return {
    text: out,
    thinking: think,
    externalSessionId: '',
    usage: {
      input_tokens: Math.ceil(clean.length * 1.5 + 120),
      output_tokens: Math.ceil(out.length / 2),
      thinking_tokens: Math.ceil(think.length / 2),
      total_tokens: Math.ceil(clean.length * 1.5 + out.length / 2 + 120),
    },
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  };
}

/**
 * Run Anthropic Claude Code official CLI (`claude -p ... --output-format stream-json --verbose`).
 */
async function runClaudeCode({
  prompt,
  model,
  cwd,
  threadId = '',
  onDelta,
  onThinking,
  onStatus,
  onToolStep,
  signal,
}) {
  const claudeBin = resolveClaudeBinary();
  if (!claudeBin) {
    throw new Error('未检测到官方 Claude Code CLI (`claude`)，请先安装并执行 `claude login`。');
  }
  const settings = getSettings();
  const selectedModel = model || settings.providers.defaultClaudeModel || 'claude-sonnet-4-6';
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose'];
  if (selectedModel && selectedModel !== 'default') {
    args.push('--model', selectedModel);
  }
  if (settings.providers.claudePermissionMode === 'acceptEdits') {
    args.push('--permission-mode', 'acceptEdits');
  }

  onStatus?.({ stage: 'connecting', provider: 'claude', model: selectedModel });

  return await new Promise((resolve, reject) => {
    const child = spawn(claudeBin, args, {
      cwd: cwd && fs.existsSync(cwd) ? cwd : process.cwd(),
      env: buildCordaChildEnv(threadId),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let buf = '';
    let fullText = '';
    let fullThinking = '';
    let sessionId = '';
    let stderrText = '';
    let usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
    const toolSteps = [];

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      reject(new Error('运行已被用户中止'));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith('{')) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.session_id) sessionId = String(ev.session_id);
        if (ev.type === 'assistant' && ev.message?.content) {
          for (const block of Array.isArray(ev.message.content) ? ev.message.content : []) {
            if (block.type === 'text' && block.text) {
              const delta = block.text.startsWith(fullText) ? block.text.slice(fullText.length) : block.text;
              if (delta) {
                fullText += delta;
                onDelta?.(delta);
              }
            } else if (block.type === 'thinking' && block.thinking) {
              fullThinking += block.thinking;
              onThinking?.(block.thinking);
            } else if (block.type === 'tool_use') {
              const step = {
                step_index: toolSteps.length + 1,
                provider: 'claude',
                name: block.name || 'tool',
                command: typeof block.input?.command === 'string' ? block.input.command : JSON.stringify(block.input || {}).slice(0, 140),
                state: 'RUNNING',
                ts: new Date().toISOString(),
              };
              toolSteps.push(step);
              onToolStep?.(step);
            }
          }
        } else if (ev.type === 'result') {
          if (typeof ev.result === 'string' && ev.result && !fullText) {
            fullText = ev.result;
            onDelta?.(ev.result);
          }
          if (ev.usage) {
            usage = {
              input_tokens: Number(ev.usage.input_tokens || 0),
              output_tokens: Number(ev.usage.output_tokens || 0),
              total_tokens: Number(ev.usage.input_tokens || 0) + Number(ev.usage.output_tokens || 0),
            };
          }
          if (ev.is_error) {
            stderrText = formatCliError(ev.result || ev.error) || stderrText;
          }
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderrText.length < 8000) stderrText += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      signal?.removeEventListener?.('abort', onAbort);
      reject(new Error(`Claude Code CLI 启动失败：${err.message}`));
    });

    child.on('close', (code) => {
      signal?.removeEventListener?.('abort', onAbort);
      if (code !== 0 && !fullText.trim()) {
        return reject(new Error(formatCliError(stderrText) || `Claude Code CLI 退出码 ${code}`));
      }
      resolve({
        text: fullText.trim() || '(Claude Code 未返回文本内容)',
        thinking: fullThinking,
        externalSessionId: sessionId,
        usage,
        toolSteps,
        provider: 'claude',
        model: selectedModel,
      });
    });
  });
}

/**
 * Unified provider execution entrypoint with:
 *  - Official AGY / Codex / Claude Code / OpenAI-Compat / Simulator routing
 *  - Optional Remote SSH Compute Host context banner (`targetHost !== 'local'`)
 *  - Automatic Quota / Rate-Limit Failover across `settings.providers.failoverChain`
 */
async function invokeSingleProvider({
  provider,
  model,
  effort,
  prompt,
  systemPrompt,
  threadId,
  targetHost,
  orchestrationEnabled,
  threadKind,
  threadTitle,
  userText,
  cwd,
  externalSessionId,
  onDelta,
  onThinking,
  onStatus,
  onToolStep,
  signal,
}) {
  const fullPrompt = systemPrompt ? `${systemPrompt}\n\n---\n\n${prompt}` : prompt;

  if (provider === 'antigravity') {
    return runAntigravity({
      prompt: fullPrompt,
      model,
      cwd,
      threadId,
      externalSessionId,
      onDelta,
      onThinking,
      onStatus,
      onToolStep,
      signal,
    });
  }
  if (provider === 'codex') {
    return runCodex({
      prompt: fullPrompt,
      model,
      effort,
      cwd,
      threadId,
      externalSessionId,
      onDelta,
      onThinking,
      onStatus,
      onToolStep,
      signal,
    });
  }
  if (provider === 'claude') {
    return runClaudeCode({
      prompt: fullPrompt,
      model,
      cwd,
      threadId,
      onDelta,
      onThinking,
      onStatus,
      onToolStep,
      signal,
    });
  }
  if (provider === 'openai_compat') {
    return runOpenAICompat({
      prompt,
      systemPrompt,
      userText,
      model,
      effort,
      cwd,
      threadId,
      targetHost,
      orchestrationEnabled,
      threadKind,
      onDelta,
      onThinking,
      onStatus,
      onToolStep,
      signal,
    });
  }
  return runSimulator({
    threadKind,
    userText,
    threadTitle,
    systemPrompt,
    onDelta,
    onThinking,
    signal,
  });
}

export async function invokeProvider(opts) {
  const settings = getSettings();
  let effectiveSystemPrompt = opts.systemPrompt || '';

  // Inject Remote SSH Compute Host routing guidance when thread targets a remote host (e.g. DGX / Jetson / SSH node)
  if (opts.targetHost && opts.targetHost !== 'local') {
    const hostInfo = listComputeHosts().find((h) => h.id === opts.targetHost || h.ssh_alias === opts.targetHost);
    const sshTarget = hostInfo?.ssh_alias || hostInfo?.hostname || opts.targetHost;
    const remoteDir = hostInfo?.remote_workdir || '~';
    if (opts.provider === 'openai_compat') {
      effectiveSystemPrompt += `\n\n[Corda 远端算力路由]\n文件操作也请使用远端命令。当前不提供本机文件读写工具。本子对话已绑定远端计算节点：**${hostInfo?.name || opts.targetHost}** (目标主机: \`${sshTarget}\`, 默认远端目录: \`${remoteDir}\`)。你的 \`run_command\` 工具已直接路由到该远端节点执行，请直接传入远端 Shell 命令，无需在命令外再包裹 \`ssh\`。`;
    } else {
      effectiveSystemPrompt += `\n\n[Corda 远端算力路由]\n本子对话已绑定远端计算节点：**${hostInfo?.name || opts.targetHost}** (SSH 目标: \`${sshTarget}\`, 默认远端目录: \`${remoteDir}\`)。需要执行重计算/训练/远端查询时，请通过非交互 SSH (\`ssh -o BatchMode=yes ${sshTarget} ...\`) 在该节点执行，并将最终图表/报告摘要回传本机。`;
    }
  }

  try {
    return await invokeSingleProvider({ ...opts, systemPrompt: effectiveSystemPrompt });
  } catch (err) {
    const msg = String(err?.message || '');
    const allowFailover = settings.providers?.autoFailoverOnQuota !== false;
    if (!allowFailover || opts.externalSessionId || err?.code === 'AGY_IDLE_TIMEOUT' ||
        opts.provider === 'simulator' || opts.signal?.aborted || !RATE_LIMIT_RE.test(msg)) {
      throw err;
    }

    const status = await getProvidersStatus();
    const chain = Array.isArray(settings.providers?.failoverChain)
      ? settings.providers.failoverChain
      : ['antigravity', 'codex', 'claude', 'openai_compat'];

    for (const candidateId of chain) {
      if (!candidateId || candidateId === opts.provider) continue;
      const pInfo = status.providers.find((p) => p.id === candidateId);
      if (!pInfo || !pInfo.installed || !pInfo.authenticated) continue;
      opts.onStatus?.({
        stage: 'failover',
        from_provider: opts.provider,
        to_provider: candidateId,
        reason: msg.slice(0, 120),
      });
      try {
        const res = await invokeSingleProvider({
          ...opts,
          provider: candidateId,
          model: pInfo.default_model,
          systemPrompt: effectiveSystemPrompt,
        });
        return { ...res, failover_from: opts.provider };
      } catch {
        // try next provider in chain
      }
    }
    throw err;
  }
}
