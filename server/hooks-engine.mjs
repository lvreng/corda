/**
 * Corda Lifecycle Hooks & PreDeliver Quality Verification Gate.
 * Inspired by Claude Code / Gemini CLI lifecycle hooks & obra/superpowers engineering verification.
 * - Zero-config built-in PreDeliver gate validates report integrity, code fences, and visual media files
 *   BEFORE delivering to Main or the Final Deliverables rail.
 * - Supports optional user-defined declarative hooks in `data/hooks.json` (read-only/check hooks).
 */

import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.mjs';
import { isRawToolEchoText, validateSafeMediaFile } from './media-utils.mjs';

const HOOKS_CONFIG_PATH = path.join(DATA_DIR, 'hooks.json');
const runtimeHooks = {
  pre_dispatch: [],
  post_tool: [],
  pre_deliver: [],
  on_error: [],
};

export function registerHook(eventName, fn) {
  if (!runtimeHooks[eventName] || typeof fn !== 'function') return () => {};
  runtimeHooks[eventName].push(fn);
  return () => {
    const idx = runtimeHooks[eventName].indexOf(fn);
    if (idx >= 0) runtimeHooks[eventName].splice(idx, 1);
  };
}

export function loadDeclarativeHooksConfig() {
  try {
    if (!fs.existsSync(HOOKS_CONFIG_PATH)) return { rules: [] };
    const parsed = JSON.parse(fs.readFileSync(HOOKS_CONFIG_PATH, 'utf8'));
    return { rules: Array.isArray(parsed?.rules) ? parsed.rules : [] };
  } catch {
    return { rules: [] };
  }
}

export async function runLifecycleHooks(eventName, context) {
  const list = runtimeHooks[eventName] || [];
  const results = [];
  for (const fn of list) {
    try {
      const res = await fn(context);
      if (res) results.push(res);
    } catch (err) {
      results.push({ ok: false, error: err?.message || 'hook error' });
    }
  }
  return results;
}

const VISUAL_TASK_RE = /(?:表情包|动图|\bgif\b|贴纸|海报|插画|绘图|画一套|生成图片|可视化图|svg\s*动画)/i;
const RESEARCH_TASK_RE = /(?:调研|榜单|排行|对比报告|全景分析|选型报告|深度报告|research|benchmark|survey)/i;

/**
 * Built-in PreDeliver Quality Verification Gate.
 * Fast (<2ms) deterministic validation of a deliverable before folding to Main.
 * Auto-repairs minor syntax defects (e.g. unclosed trailing code fence) and flags critical
 * failures (`needsSelfHeal: true`) when a real CLI run emitted broken/empty output.
 */
export async function runPreDeliverGate({
  thread = null,
  userPrompt = '',
  content = '',
  media = [],
  toolSteps = [],
  provider = '',
  enableGate = true,
} = {}) {
  const verifiedAt = new Date().toISOString();
  const raw = String(content || '');
  if (!enableGate) {
    return {
      passed: true,
      score: 100,
      needsSelfHeal: false,
      repairReason: '',
      repairedContent: raw,
      checks: [{ id: 'gate_bypassed', label: '质检门禁已关闭', ok: true, detail: '跳过校验' }],
      verified_at: verifiedAt,
    };
  }

  const checks = [];
  let repairedContent = raw.trim();
  let needsSelfHeal = false;
  let repairReason = '';

  // 1. Non-empty & non-raw-tool-echo check
  const notRawEcho = Boolean(repairedContent) && !isRawToolEchoText(repairedContent);
  checks.push({
    id: 'content_valid',
    label: '正文有效且无原始工具回显',
    ok: notRawEcho,
    detail: notRawEcho ? `${repairedContent.length} 字` : '正文为空或仅含原始工具调用文本',
  });
  if (!notRawEcho) {
    needsSelfHeal = true;
    repairReason = '最终输出为空或仅包含原始工具调用回显，请直接输出完整结构化中文报告。';
  }

  // 2. Balanced Markdown code fences (auto-repair trailing unclosed fence!)
  const fenceMatches = repairedContent.match(/^```/gm) || [];
  const fencesBalanced = fenceMatches.length % 2 === 0;
  if (!fencesBalanced) {
    repairedContent = `${repairedContent}\n\`\`\``;
  }
  checks.push({
    id: 'code_fences',
    label: '代码块围栏闭合',
    ok: true,
    detail: fencesBalanced ? `${fenceMatches.length / 2} 处完整代码块` : '已自动闭合末尾未闭合代码块',
  });

  // 3. No dangling incomplete <prism_action tag truncation
  const hasDanglingTag = /<prism_action\s+type=["'][^"']+["'][^>]*>\s*\{[^}]*$/i.test(repairedContent);
  if (hasDanglingTag) {
    repairedContent = repairedContent.replace(/<prism_action[\s\S]*$/i, '').trim();
  }
  checks.push({
    id: 'no_truncation',
    label: '无协议标签截断残片',
    ok: !hasDanglingTag,
    detail: hasDanglingTag ? '已自动清理末尾截断标签' : '结构完整',
  });

  // 4. Visual / Media asset physical verification
  const mediaList = Array.isArray(media) ? media : [];
  const taskContext = `${thread?.title || ''} ${thread?.goal || ''} ${userPrompt || ''}`;
  const expectsVisual = VISUAL_TASK_RE.test(taskContext);
  if (mediaList.length > 0) {
    let validCount = 0;
    for (const item of mediaList) {
      const v = validateSafeMediaFile(item.path);
      if (v.ok && v.size > 0) validCount++;
    }
    const allMediaOk = validCount === mediaList.length;
    checks.push({
      id: 'media_files',
      label: '可视化成品文件核验',
      ok: allMediaOk,
      detail: `${validCount}/${mediaList.length} 项非空文件已落盘可读`,
    });
    if (!allMediaOk && validCount === 0) {
      needsSelfHeal = true;
      repairReason = '引用的可视化成品文件不存在或为空文件，请核实导出路径后重新汇总有效文件绝对路径。';
    }
  } else if (expectsVisual && provider !== 'simulator') {
    checks.push({
      id: 'media_expected',
      label: '可视化成品路径检测',
      ok: false,
      detail: '任务要求生成视觉/动图成品，但回复中未发现有效绝对文件路径',
    });
    if (toolSteps.length > 0) {
      needsSelfHeal = true;
      repairReason = '当前视觉/动图任务的最终回复缺少可直接渲染的文件绝对路径（.gif/.png/.svg/.html），请列出本轮实际导出的全部成品完整绝对路径。';
    }
  }

  // 5. Research / Report structural completeness check
  const expectsResearch = RESEARCH_TASK_RE.test(taskContext);
  if (expectsResearch && provider !== 'simulator') {
    const hasStructure =
      repairedContent.length >= 220 &&
      (/(^|\n)#{1,4}\s+/.test(repairedContent) || /\|.+\|/.test(repairedContent) || /(^|\n)\s*[-*\d.]+\s+/.test(repairedContent));
    checks.push({
      id: 'report_structure',
      label: '调研报告结构完整性',
      ok: hasStructure,
      detail: hasStructure ? '含分级标题/表格或要点列表' : '内容偏短或缺少结构化章节',
    });
    if (!hasStructure && repairedContent.length < 180) {
      needsSelfHeal = true;
      repairReason = '调研类任务的最终回复过于简短，未包含完整结构化报告，请基于已检索资料输出完整报告。';
    }
  }

  // 6. Optional declarative rules from data/hooks.json
  const decl = loadDeclarativeHooksConfig();
  for (const rule of decl.rules) {
    if (rule?.event !== 'pre_deliver') continue;
    if (rule.forbid_regex) {
      try {
        const re = new RegExp(rule.forbid_regex, 'i');
        const hit = re.test(repairedContent);
        checks.push({
          id: `custom_${rule.id || 'rule'}`,
          label: rule.label || '自定义交付规则',
          ok: !hit,
          detail: hit ? `命中禁用模式：${rule.forbid_regex}` : '通过',
        });
      } catch {
        // ignore invalid user regex
      }
    }
  }

  // 7. Run any programmatically registered pre_deliver hooks
  const extraResults = await runLifecycleHooks('pre_deliver', {
    thread,
    userPrompt,
    content: repairedContent,
    media: mediaList,
    toolSteps,
  });
  for (const er of extraResults) {
    if (er && typeof er.ok === 'boolean') {
      checks.push({
        id: er.id || 'plugin_hook',
        label: er.label || '扩展钩子校验',
        ok: er.ok,
        detail: er.detail || (er.ok ? '通过' : er.error || '未通过'),
      });
    }
  }

  const normalizedChecks = checks.map((c) => ({ ...c, passed: Boolean(c.ok) }));
  const passedCount = normalizedChecks.filter((c) => c.ok).length;
  const score = normalizedChecks.length > 0 ? Math.round((passedCount / normalizedChecks.length) * 100) : 100;
  const passed = normalizedChecks.every((c) => c.ok);

  return {
    passed,
    score,
    needsSelfHeal,
    repairReason,
    repairedContent,
    checks: normalizedChecks,
    verified_at: verifiedAt,
  };
}
