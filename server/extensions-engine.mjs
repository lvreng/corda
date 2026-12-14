/**
 * Corda 2.0 Three-Tier Local Extension Engine (Theme Packs + Sandboxed UI Widgets + Approval Fingerprints).
 * Inspired by Orca's `data` / `sandboxed-ui` / `trusted-worker` security tiers:
 *  - Tier 1 (`data`): Theme Packs (CSS custom tokens + optional seamless looping H.264/WebM video wallpaper).
 *    Zero executable code, activates immediately without approval.
 *  - Tier 2 (`sandboxed-ui`): Live HTML/Canvas/SVG Sidebar Widgets rendered inside a strict opaque-origin
 *    sandboxed iframe (`sandbox="allow-scripts"`, `connect-src 'none'`), fed read-only telemetry via postMessage.
 *  - Tier 3 (`trusted-worker`): User extensions in `data/extensions/` requesting host actions require an
 *    explicit SHA-256 content-bound approval fingerprint (`ap2-<16hex>`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, getSettings, updateSettingSection } from './db.mjs';

export const EXTENSIONS_DIR = path.join(DATA_DIR, 'extensions');

const BUILTIN_THEME_PACKS = [
  {
    id: 'obsidian-aurora-prism',
    name: 'Obsidian Aurora Prism（黑曜石极光棱镜）',
    tier: 'data',
    kind: 'theme-pack',
    builtin: true,
    description: '融合黑曜石深色基底与极光流光色带，支持自定义无损循环视频背景与玻璃透明度调节。',
    mode_hint: 'dark',
    preview_gradient: 'linear-gradient(135deg, #090d1a 0%, #1c284d 45%, #37255c 75%, #0f2933 100%)',
    css_tokens: {
      '--primary': '#8FA4FF',
      '--prism-iris': '#C78BFF',
      '--prism-sky': '#66E3F4',
      '--prism-emerald': '#5CE8B5',
      '--bg-canvas': '#080B14',
      '--surface-glass': 'rgba(13, 18, 34, 0.72)',
    },
    video_url: '',
  },
  {
    id: 'obsidian-ember-gold',
    name: 'Obsidian Ember Gold（暗金熔曜）',
    tier: 'data',
    kind: 'theme-pack',
    builtin: true,
    description: '深曜石炭黑配琥珀鎏金高光与细腻冷灰边线，长时间专注编码低疲劳。',
    mode_hint: 'dark',
    preview_gradient: 'linear-gradient(135deg, #0d0c0b 0%, #261b12 52%, #4a2e16 100%)',
    css_tokens: {
      '--primary': '#F5B553',
      '--prism-iris': '#E28C63',
      '--prism-sky': '#8AB8E6',
      '--prism-emerald': '#6CD49B',
      '--bg-canvas': '#0D0C0B',
      '--surface-glass': 'rgba(20, 17, 14, 0.76)',
    },
    video_url: '',
  },
  {
    id: 'daylight-porcelain-crystal',
    name: 'Daylight Porcelain（冷瓷水晶浅色）',
    tier: 'data',
    kind: 'theme-pack',
    builtin: true,
    description: '灵感源自 Lumine 2 瓷白刊物与钴蓝折射的极简高对比浅色主题包。',
    mode_hint: 'light',
    preview_gradient: 'linear-gradient(135deg, #f8fafc 0%, #e7eefb 50%, #f3ecff 100%)',
    css_tokens: {
      '--primary': '#3B6FF5',
      '--prism-iris': '#7B5CE6',
      '--prism-sky': '#1C94D9',
      '--prism-emerald': '#159A63',
      '--bg-canvas': '#F5F7FC',
      '--surface-glass': 'rgba(255, 255, 255, 0.78)',
    },
    video_url: '',
  },
];

const BUILTIN_WIDGETS = [
  {
    id: 'system-telemetry-hud',
    name: 'System & GPU Telemetry HUD（算力遥测仪表）',
    tier: 'sandboxed-ui',
    kind: 'widget',
    builtin: true,
    description: '在严格沙箱 iframe 中实时渲染本机 CPU、内存、磁盘、NVIDIA GPU 显存/温度与 cordad 守护进程占用。',
  },
  {
    id: 'agent-radar-stage',
    name: 'Agent Orbital Radar（多智能体脉冲雷达）',
    tier: 'sandboxed-ui',
    kind: 'widget',
    builtin: true,
    description: '基于 Canvas 实时绘制主控核心、并行子对话轨道、Needs-You 阻塞节点与记忆同步脉冲的动态舞台。',
  },
];

function computeDirFingerprint(dirPath) {
  const hash = crypto.createHash('sha256');
  const walk = (d) => {
    const entries = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      const rel = path.relative(dirPath, full);
      hash.update(rel);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) hash.update(fs.readFileSync(full));
    }
  };
  walk(dirPath);
  return `ap2-${hash.digest('hex').slice(0, 16)}`;
}

function scanUserExtensions() {
  const results = [];
  if (!fs.existsSync(EXTENSIONS_DIR)) return results;
  try {
    const dirs = fs.readdirSync(EXTENSIONS_DIR, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const extDir = path.join(EXTENSIONS_DIR, d.name);
      const manifestPath = path.join(extDir, 'corda-extension.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const id = String(m.id || d.name).trim();
        const tier = ['data', 'sandboxed-ui', 'trusted-worker'].includes(m.tier) ? m.tier : 'data';
        const fingerprint = computeDirFingerprint(extDir);
        const videoFile = m.video ? path.resolve(extDir, String(m.video)) : '';
        results.push({
          id,
          name: String(m.name || id),
          tier,
          kind: m.kind === 'widget' ? 'widget' : 'theme-pack',
          builtin: false,
          description: String(m.description || ''),
          mode_hint: m.mode_hint || 'dark',
          preview_gradient: m.preview_gradient || 'linear-gradient(135deg, #111827, #1e293b)',
          css_tokens: m.css_tokens && typeof m.css_tokens === 'object' ? m.css_tokens : {},
          video_url: videoFile && fs.existsSync(videoFile) ? `/api/local-media?path=${encodeURIComponent(videoFile)}` : '',
          widget_entry: m.entry ? path.resolve(extDir, String(m.entry)) : '',
          fingerprint,
        });
      } catch {
        // skip invalid manifest
      }
    }
  } catch {
    // ignore
  }
  return results;
}

export function listExtensions() {
  const settings = getSettings();
  const extCfg = settings.extensions || {};
  const enabledWidgets = new Set(Array.isArray(extCfg.enabledWidgets) ? extCfg.enabledWidgets : ['system-telemetry-hud', 'agent-radar-stage']);
  const approvedMap = extCfg.approvedFingerprints && typeof extCfg.approvedFingerprints === 'object' ? extCfg.approvedFingerprints : {};
  const activeThemePack = String(extCfg.activeThemePack || '');

  const userExts = scanUserExtensions();
  const themePacks = [...BUILTIN_THEME_PACKS, ...userExts.filter((e) => e.kind === 'theme-pack')].map((t) => ({
    ...t,
    active: activeThemePack === t.id,
    approved: true,
  }));

  const widgets = [...BUILTIN_WIDGETS, ...userExts.filter((e) => e.kind === 'widget')].map((w) => {
    const needsApproval = w.tier === 'trusted-worker' && approvedMap[w.id] !== w.fingerprint;
    return {
      ...w,
      enabled: !needsApproval && enabledWidgets.has(w.id),
      approved: !needsApproval,
      needs_approval: needsApproval,
    };
  });

  return {
    extensions_dir: EXTENSIONS_DIR,
    active_theme_pack: activeThemePack,
    video_wallpaper_opacity: Number(extCfg.videoWallpaperOpacity ?? 0.86),
    theme_packs: themePacks,
    widgets,
  };
}

export function toggleExtension(id, { enabled, active, approve_fingerprint } = {}) {
  const catalog = listExtensions();
  const settings = getSettings();
  const extCfg = { ...(settings.extensions || {}) };

  const theme = catalog.theme_packs.find((t) => t.id === id);
  if (theme) {
    const shouldActivate = active !== undefined ? Boolean(active) : enabled !== undefined ? Boolean(enabled) : !theme.active;
    extCfg.activeThemePack = shouldActivate ? theme.id : '';
    updateSettingSection('extensions', extCfg);
    return { ok: true, kind: 'theme-pack', id, active: extCfg.activeThemePack === theme.id, catalog: listExtensions() };
  }

  const widget = catalog.widgets.find((w) => w.id === id);
  if (!widget) {
    return { ok: false, error: `未找到扩展：${id}` };
  }
  if (widget.tier === 'trusted-worker' && widget.needs_approval) {
    if (approve_fingerprint !== widget.fingerprint) {
      return {
        ok: false,
        code: 'approval_required',
        fingerprint: widget.fingerprint,
        error: `扩展 ${id} 属于 trusted-worker，需要显式审批指纹 ${widget.fingerprint}`,
      };
    }
    extCfg.approvedFingerprints = { ...(extCfg.approvedFingerprints || {}), [id]: widget.fingerprint };
  }
  const set = new Set(Array.isArray(extCfg.enabledWidgets) ? extCfg.enabledWidgets : []);
  const nextEnabled = enabled !== undefined ? Boolean(enabled) : !widget.enabled;
  if (nextEnabled) set.add(id);
  else set.delete(id);
  extCfg.enabledWidgets = [...set];
  updateSettingSection('extensions', extCfg);
  return { ok: true, kind: 'widget', id, enabled: nextEnabled, catalog: listExtensions() };
}

export function renderSandboxedWidgetHtml(id) {
  const catalog = listExtensions();
  const widget = catalog.widgets.find((w) => w.id === id);
  if (!widget) return null;

  if (!widget.builtin && widget.widget_entry && fs.existsSync(widget.widget_entry)) {
    return fs.readFileSync(widget.widget_entry, 'utf8');
  }

  if (id === 'system-telemetry-hud') {
    return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<style>
  :root { color-scheme: dark; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: transparent; color: #e6ecff; padding: 10px; font-size: 12px; }
  .card { background: rgba(14, 18, 32, 0.72); border: 1px solid rgba(130, 160, 255, 0.22); border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; }
  .row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; }
  .k { color: #8c99b8; font-size: 11px; }
  .v { font-family: ui-monospace, monospace; font-weight: 600; color: #9ec0ff; }
  .bar { height: 6px; border-radius: 99px; background: rgba(255,255,255,0.08); overflow: hidden; margin-bottom: 8px; }
  .fill { height: 100%; border-radius: 99px; background: linear-gradient(90deg, #669df6, #9b72cb, #5ce8b5); transition: width .35s ease; }
  .pill { display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; padding: 2px 7px; border-radius: 999px; background: rgba(92, 232, 181, 0.14); color: #6ef0c2; border: 1px solid rgba(92,232,181,0.3); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: #5ce8b5; box-shadow: 0 0 8px #5ce8b5; }
  .gpu { border-top: 1px dashed rgba(130,160,255,0.18); padding-top: 7px; margin-top: 6px; }
</style></head><body>
<div class="card">
  <div class="row"><strong style="font-size:12.5px">Corda 2.0 算力遥测 HUD</strong><span class="pill"><span class="dot"></span><span id="host">等待遥测...</span></span></div>
  <div class="row"><span class="k">内存使用</span><span class="v" id="mem">--</span></div>
  <div class="bar"><div class="fill" id="memBar" style="width:0%"></div></div>
  <div class="row"><span class="k">系统负载 (1m / 5m)</span><span class="v" id="load">--</span></div>
  <div class="row"><span class="k">根分区磁盘</span><span class="v" id="disk">--</span></div>
  <div class="row"><span class="k">cordad 守护引擎占用</span><span class="v" id="daemon">--</span></div>
  <div id="gpuBox"></div>
</div>
<script>
window.addEventListener('message', (ev) => {
  const d = ev.data && ev.data.type === 'corda-widget-telemetry' ? ev.data.payload : null;
  if (!d) return;
  const h = d.host || {};
  document.getElementById('host').textContent = h.hostname || 'local';
  document.getElementById('mem').textContent = (h.mem_used_mb||0) + ' / ' + (h.mem_total_mb||0) + ' MB (' + (h.mem_pct||0) + '%)';
  document.getElementById('memBar').style.width = Math.min(100, h.mem_pct || 0) + '%';
  document.getElementById('load').textContent = (h.load_1m ?? 0) + ' / ' + (h.load_5m ?? 0) + ' (' + (h.cpu_cores||0) + 'C)';
  document.getElementById('disk').textContent = h.disk ? (h.disk.avail_gb + ' GB 可用 (' + h.disk.used_pct + '%)') : 'N/A';
  document.getElementById('daemon').textContent = (h.daemon_rss_mb || 0) + ' MB · 运行 ' + (h.daemon_uptime_sec || 0) + 's';
  const gpus = Array.isArray(h.gpus) ? h.gpus : [];
  document.getElementById('gpuBox').innerHTML = gpus.map((g, i) =>
    '<div class="gpu"><div class="row"><span class="k">GPU ' + i + ' · ' + g.name + '</span><span class="v">' + g.util_pct + '% · ' + g.temp_c + '°C</span></div>' +
    '<div class="bar"><div class="fill" style="width:' + Math.min(100, Math.round((g.mem_used_mb/(g.mem_total_mb||1))*100)) + '%"></div></div>' +
    '<div class="row"><span class="k">显存</span><span class="v">' + g.mem_used_mb + ' / ' + g.mem_total_mb + ' MB</span></div></div>'
  ).join('');
});
window.parent.postMessage({ type: 'corda-widget-ready', widgetId: 'system-telemetry-hud' }, '*');
</script></body></html>`;
  }

  // Default: agent-radar-stage
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: transparent; color: #e6ecff; font-family: ui-sans-serif, system-ui, sans-serif; padding: 6px; overflow: hidden; }
  .wrap { position: relative; border-radius: 12px; border: 1px solid rgba(143,164,255,0.24); background: radial-gradient(circle at 50% 50%, rgba(30,42,84,0.68), rgba(8,11,20,0.88)); padding: 8px; }
  canvas { width: 100%; height: 175px; display: block; }
  .foot { display: flex; justify-content: space-between; font-size: 11px; color: #95a4cc; padding-top: 4px; font-family: ui-monospace, monospace; }
</style></head><body>
<div class="wrap">
  <canvas id="c" width="320" height="175"></canvas>
  <div class="foot"><span id="stat">活跃子代理: 0</span><span id="ny">待拍板: 0</span></div>
</div>
<script>
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
let state = { active: 0, totalSubs: 0, needsYou: 0, memories: 0, nodes: [] };
window.addEventListener('message', (ev) => {
  if (ev.data && ev.data.type === 'corda-widget-telemetry') {
    const p = ev.data.payload || {};
    state = {
      active: p.active_runs || 0,
      totalSubs: p.sub_threads || 0,
      needsYou: p.needs_you || 0,
      memories: p.memories || 0,
      nodes: Array.isArray(p.nodes) ? p.nodes : [],
    };
    document.getElementById('stat').textContent = '活跃: ' + state.active + ' / 子对话: ' + state.totalSubs;
    document.getElementById('ny').textContent = '待拍板: ' + state.needsYou;
  }
});
let t = 0;
function draw() {
  t += 0.02;
  const w = canvas.width, h = canvas.height, cx = w/2, cy = h/2;
  ctx.clearRect(0, 0, w, h);
  for (const r of [28, 52, 74]) {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2);
    ctx.strokeStyle = 'rgba(143,164,255,0.16)'; ctx.lineWidth = 1; ctx.stroke();
  }
  const ang = t * 1.1;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, 74, ang, ang + 0.55); ctx.closePath();
  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 74);
  grad.addColorStop(0, 'rgba(102,227,244,0.34)'); grad.addColorStop(1, 'rgba(102,227,244,0)');
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); ctx.arc(cx, cy, 7 + Math.sin(t*2)*1.2, 0, Math.PI*2);
  ctx.fillStyle = '#8fa4ff'; ctx.fill();
  const count = Math.max(3, Math.min(10, state.nodes.length || state.totalSubs || 4));
  for (let i = 0; i < count; i++) {
    const n = state.nodes[i] || {};
    const r = n.running ? 36 : 58 + (i % 2) * 14;
    const a = (i / count) * Math.PI * 2 + t * (n.running ? 0.55 : 0.18);
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    ctx.beginPath(); ctx.arc(x, y, n.running ? 4.5 : 3, 0, Math.PI*2);
    ctx.fillStyle = n.running ? '#5ce8b5' : (n.needsYou ? '#fbbc04' : '#9b72cb');
    ctx.fill();
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
window.parent.postMessage({ type: 'corda-widget-ready', widgetId: 'agent-radar-stage' }, '*');
</script></body></html>`;
}
