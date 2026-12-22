// agy models prints a CLI id and a selectable display name, separated by a tab.
// Keep exact labels (including the effort variant) for the CLI and for execution history.
import { desktopCliEnv } from './cli-env.mjs';
import { execFile } from 'node:child_process';
import { promisify, stripVTControlCharacters } from 'node:util';

const run = promisify(execFile);
const four = ['Low', 'Medium', 'High', 'XHigh'];
const three = four.slice(0, 3);
const variants = (name, tiers) => tiers.map((tier) => `${name} (${tier})`);
const fallback = [
  ...variants('Gemini Neon', four),
  ...variants('Gemini Carbon', three),
  ...variants('Gemini Helium', four),
  ...variants('Gemini Hydrogen', four),
  'Orchestrator (Neon)', 'Orchestrator (Carbon)',
  ...variants('Claude Opus 5.5', three),
  ...variants('Claude Sonnet 5.5', three),
];
const offline = { models: fallback, ids: new Map(), source: 'builtin' };
let current = offline;
let binary;
let expires = 0;
let pending;

// Restrict legacy renames to the known families. Never change a custom name,
// route to a different provider or silently lower the requested reasoning tier.
export function agyModelName(value, models = current.models) {
  if (!value || typeof value !== 'string') return value;
  const key = value.trim();
  const exact = models.find((m) => m.toLowerCase() === key.toLowerCase());
  if (exact) return exact;
  if (models === current.models && current.ids.has(key)) return current.ids.get(key);
  const legacy = /^Gemini (?:4 )?(Neon|Carbon|Hydrogen|Helium) \((low|medium|high|xhigh)\)$/i;
  if (!legacy.test(key)) return value;
  const base = (s) => s.replace(/^Gemini 4 /i, 'Gemini ').toLowerCase();
  return models.find((m) => base(m) === base(key)) || value;
}

export function agyEffort(model) {
  return /\((none|low|medium|high|xhigh|max)\)$/i.exec(model)?.[1]?.toLowerCase();
}

export function parseAgyModels(stdout) {
  const ids = new Map();
  for (const line of stripVTControlCharacters(String(stdout)).split(/\r?\n/)) {
    const parts = line.trim().split(/\t+/);
    if (parts.length !== 2) continue;
    const [id, label] = parts.map((part) => part.trim());
    if (!/^[a-z0-9][\w.\/:-]{0,160}$/i.test(id) || !label || label.length > 180 ||
        /[\x00-\x1f\x7f]/.test(label) || /^(id|model id)$/i.test(id)) continue;
    ids.set(id, label);
  }
  return { models: [...new Set(ids.values())], ids };
}

export async function readAgyCatalog(bin, refresh = false) {
  if (!bin) return offline;
  if (bin !== binary) {
    binary = bin;
    pending = null;
    expires = 0;
    current = offline;
  }
  if (pending) return pending;
  if (!refresh && Date.now() < expires) return current;
  const job = (async () => {
    try {
      const { stdout } = await run(bin, ['models'], {
        env: await desktopCliEnv(), timeout: 10500, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
      });
      const data = parseAgyModels(stdout);
      if (!data.models.length) throw new Error('No model rows');
      const catalog = { ...data, source: 'cli', fetchedAt: new Date().toISOString() };
      if (bin === binary) {
        current = catalog;
        expires = Date.now() + 5 * 60_000;
      }
      return catalog;
    } catch {
      if (bin !== binary) return offline;
      expires = Date.now() + 60_000;
      if (current.fetchedAt) current = { ...current, source: 'cache' };
      return current;
    }
  })();
  pending = job;
  try { return await job; } finally { if (pending === job) pending = null; }
}
