// Silky 2-Level Obsidian Prism Orchestration Mode & Main/Sub-Agent Model Selector
// Level 1: Orchestration Mode switch + Dispatch Strategy + Main Model + Sub-Agent Model + Difficulty Preset + Effort Slider
// Level 2: Smooth hover/click cascading panel with provider-grouped models & auto-difficulty routing matrix

import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  Cpu,
  GitBranch,
  Layers,
  MessageSquare,
  Radio,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import type { AppSettings, ProviderInfo } from '../types';
import { modelFamily, effortLevels, ModelEffort, modelChoices } from './ModelEffort';
import { PrismCascadeMenu, type CascadeMenuItem } from './PrismCascadeMenu';
import { ModelGlyphCrystal, resolveEffortTier, resolveModelBrand } from './PrismIcons';

export type OrchestrationPatch = Partial<NonNullable<AppSettings['orchestration']>>;
export type DifficultyPreset = 'balanced' | 'speed' | 'quality' | 'hybrid';

interface OrchestrationCascadePickerProps {
  providers: ProviderInfo[];
  mainProviderId: string;
  mainModel: string;
  orchestration?: AppSettings['orchestration'];
  defaultSubProvider?: string;
  defaultSubModel?: string;
  mode: 'light' | 'dark';
  compact?: boolean;
  onChangeMainModel: (nextProvider: string, nextModel: string) => void;
  onUpdateOrchestration: (patch: OrchestrationPatch) => void;
}

const PRESET_META: Record<
  DifficultyPreset,
  { label: string; short: string; desc: string; badgeTone: 'emerald' | 'primary' | 'amber' | 'violet' }
> = {
  balanced: {
    label: '均衡智能 · 默认推荐',
    short: '均衡',
    desc: '简单→低档速答 · 中等→均衡主力 · 复杂→旗舰高推',
    badgeTone: 'emerald',
  },
  speed: {
    label: '极致速度与省额优先',
    short: '极速',
    desc: '整体偏向轻量低延迟档位，仅复杂任务升至中高档',
    badgeTone: 'primary',
  },
  quality: {
    label: '顶尖深度质量优先',
    short: '顶配',
    desc: '中等即启用高推理档，复杂任务自动切至 XHigh / 旗舰',
    badgeTone: 'amber',
  },
  hybrid: {
    label: '跨通道混编 (AGY + Codex)',
    short: '混编',
    desc: '简单速答走 AGY 低档，工程主力走 Codex，复杂走旗舰高推',
    badgeTone: 'violet',
  },
};

function shortProviderTag(providerId: string): string {
  if (providerId === 'antigravity') return 'AGY';
  if (providerId === 'codex') return 'GPT';
  if (providerId === 'claude') return 'CLD';
  if (providerId === 'openai_compat') return 'API';
  return 'SIM';
}

function compactModelName(model: string): string {
  return modelFamily(model || '').trim()
    .replace(/^Gemini\s+/i, 'G ')
    .replace(/^Claude\s+/i, 'C ')
    .replace(/^claude-/i, 'C-')
    .replace(/^Muse\s+Glimmer\s+1\.5(?:\s+30B)?/i, 'Glimmer 1.5')
    .replace(/^prism-sim-orchestrator$/i, 'Simulator') || '自动';
}

function pickFromCatalog(models: string[], matchers: Array<string | RegExp>, fallback: string): string {
  const list = models.filter(Boolean);
  if (list.length === 0) return fallback;
  for (const m of matchers) {
    const hit =
      typeof m === 'string'
        ? list.find((item) => item.toLowerCase() === m.toLowerCase())
        : list.find((item) => m.test(item));
    if (hit) return hit;
  }
  return fallback && list.includes(fallback) ? fallback : list[0];
}

function pickTierForProvider(
  prov: ProviderInfo | undefined,
  tier: 'simple' | 'medium' | 'complex',
  preset: 'balanced' | 'speed' | 'quality'
): { provider: string; model: string } | null {
  if (!prov) return null;
  const models = prov.models || [];
  const def = prov.default_model || models[0] || '';
  if (prov.id === 'antigravity') {
    const table = {
      speed: {
        simple: ['Gemini Carbon (Low)', 'Gemini Hydrogen (Low)', /\(low\)$/i],
        medium: ['Gemini Carbon (Low)', 'Gemini Carbon (Medium)', /\(medium\)$/i],
        complex: ['Gemini Carbon (High)', 'Gemini Neon (Medium)', 'Gemini Neon (High)', /\(high\)$/i],
      },
      quality: {
        simple: ['Gemini Carbon (Medium)', 'Gemini Neon (Low)', /\(medium\)$/i],
        medium: ['Gemini Neon (High)', 'Claude Sonnet 5.5 (High)', 'Gemini Carbon (High)', /\(high\)$/i],
        complex: ['Gemini Neon (XHigh)', 'Claude Opus 5.5 (High)', 'Gemini Hydrogen (XHigh)', /\(xhigh\)$/i, /\(high\)$/i],
      },
      balanced: {
        simple: ['Gemini Carbon (Low)', 'Gemini Hydrogen (Low)', 'Claude Sonnet 5.5 (Low)', /\(low\)$/i],
        medium: ['Gemini Carbon (Medium)', 'Gemini Neon (Medium)', 'Claude Sonnet 5.5 (Medium)', /\(medium\)$/i],
        complex: ['Gemini Neon (High)', 'Claude Opus 5.5 (High)', 'Gemini Neon (XHigh)', 'Gemini Carbon (High)', /\(high\)$/i],
      },
    };
    return { provider: 'antigravity', model: pickFromCatalog(models, table[preset][tier], def) };
  }
  if (prov.id === 'codex') {
    const table = {
      speed: {
        simple: ['gpt-6.2-sol', 'gpt-6.1-terra', /mini|sol|nano|flash|spark/i],
        medium: ['gpt-6.2-sol', 'gpt-6.2-astra', /sol|astra/i],
        complex: ['gpt-6.2-astra', 'gpt-6.3-astra', /astra|pro|o3/i],
      },
      quality: {
        simple: ['gpt-6.2-astra', 'gpt-6.2-sol', /astra|sol/i],
        medium: ['gpt-6.2-astra', 'gpt-6.3-astra', /astra/i],
        complex: ['gpt-6.3-astra', 'gpt-6.2-astra', /6\.3|pro|o3|astra/i],
      },
      balanced: {
        simple: ['gpt-6.2-sol', 'gpt-6.1-terra', /mini|sol|flash|spark/i],
        medium: ['gpt-6.2-astra', 'gpt-6-astra', /6\.2-astra|astra/i],
        complex: ['gpt-6.3-astra', 'gpt-6.2-astra', /6\.3|pro|o3|astra/i],
      },
    };
    return { provider: 'codex', model: pickFromCatalog(models, table[preset][tier], def) };
  }
  if (prov.id === 'claude') {
    const table = {
      speed: {
        simple: ['claude-haiku-4-5', /haiku/i],
        medium: ['claude-haiku-4-5', 'claude-sonnet-4-6', /sonnet/i],
        complex: ['claude-sonnet-4-6', 'claude-opus-4-6', /sonnet|opus/i],
      },
      quality: {
        simple: ['claude-sonnet-4-6', /sonnet/i],
        medium: ['claude-sonnet-4-6', 'claude-opus-4-6', /sonnet|opus/i],
        complex: ['claude-opus-4-6', /opus/i],
      },
      balanced: {
        simple: ['claude-haiku-4-5', /haiku/i],
        medium: ['claude-sonnet-4-6', /sonnet/i],
        complex: ['claude-opus-4-6', /opus/i],
      },
    };
    return { provider: 'claude', model: pickFromCatalog(models, table[preset][tier], def) };
  }
  if (prov.id === 'openai_compat') {
    const table = {
      speed: {
        simple: ['Muse Glimmer 1.5 30B (Low)', /\(low\)$/i],
        medium: ['Muse Glimmer 1.5 30B (Low)', 'Muse Glimmer 1.5 30B (Medium)', /\(medium\)$/i],
        complex: ['Muse Glimmer 1.5 30B (High)', /\(high\)$/i],
      },
      quality: {
        simple: ['Muse Glimmer 1.5 30B (Medium)', /\(medium\)$/i],
        medium: ['Muse Glimmer 1.5 30B (High)', /\(high\)$/i],
        complex: ['Muse Glimmer 1.5 30B (XHigh)', /\(xhigh\)$/i, /\(high\)$/i],
      },
      balanced: {
        simple: ['Muse Glimmer 1.5 30B (Low)', /\(low\)$/i],
        medium: ['Muse Glimmer 1.5 30B (Medium)', /\(medium\)$/i],
        complex: ['Muse Glimmer 1.5 30B (High)', 'Muse Glimmer 1.5 30B (XHigh)', /\(high\)$/i, /\(xhigh\)$/i],
      },
    };
    return { provider: 'openai_compat', model: pickFromCatalog(models, table[preset][tier], def) };
  }
  return { provider: prov.id, model: def };
}

function resolveClientDifficultyTiers(
  providers: ProviderInfo[],
  preset: DifficultyPreset,
  preferredProvider: string,
  defaultSubProvider: string
) {
  const byId = new Map(providers.map((p) => [p.id, p]));
  const realAuthed = providers.filter((p) => p.id !== 'simulator' && p.authenticated && p.models.length > 0);
  const pickPrimary = () => {
    if (preferredProvider && preferredProvider !== 'simulator') {
      const p = byId.get(preferredProvider);
      if (p?.authenticated && p.models.length > 0) return p;
    }
    const def = byId.get(defaultSubProvider);
    if (def && def.id !== 'simulator' && def.authenticated && def.models.length > 0) return def;
    return realAuthed[0] || byId.get('antigravity') || providers[0];
  };
  const primary = pickPrimary();
  const agy = byId.get('antigravity');
  const codex = byId.get('codex');
  const claude = byId.get('claude');

  if (preset === 'hybrid' && agy?.authenticated && codex?.authenticated) {
    return {
      simple: pickTierForProvider(agy, 'simple', 'balanced') || { provider: 'antigravity', model: 'Gemini Carbon (Low)' },
      medium: pickTierForProvider(codex, 'medium', 'balanced') || { provider: 'codex', model: 'gpt-6.2-astra' },
      complex: pickTierForProvider(agy, 'complex', 'balanced') || { provider: 'antigravity', model: 'Gemini Neon (High)' },
      hybridReady: true,
    };
  }
  if (preset === 'hybrid' && agy?.authenticated && claude?.authenticated) {
    return {
      simple: pickTierForProvider(agy, 'simple', 'balanced') || { provider: 'antigravity', model: 'Gemini Carbon (Low)' },
      medium: pickTierForProvider(claude, 'medium', 'balanced') || { provider: 'claude', model: 'claude-sonnet-4-6' },
      complex: pickTierForProvider(claude, 'complex', 'quality') || { provider: 'claude', model: 'claude-opus-4-6' },
      hybridReady: true,
    };
  }
  const basePreset = preset === 'hybrid' ? 'balanced' : preset;
  return {
    simple: pickTierForProvider(primary, 'simple', basePreset) || { provider: 'antigravity', model: 'Gemini Carbon (Low)' },
    medium: pickTierForProvider(primary, 'medium', basePreset) || { provider: 'antigravity', model: 'Gemini Carbon (Medium)' },
    complex: pickTierForProvider(primary, 'complex', basePreset) || { provider: 'antigravity', model: 'Gemini Neon (High)' },
    hybridReady: Boolean(agy?.authenticated && (codex?.authenticated || claude?.authenticated)),
  };
}

export const OrchestrationCascadePicker: React.FC<OrchestrationCascadePickerProps> = ({
  providers,
  mainProviderId,
  mainModel,
  orchestration,
  defaultSubProvider = 'antigravity',
  defaultSubModel = 'Gemini Carbon (Low)',
  mode,
  compact = false,
  onChangeMainModel,
  onUpdateOrchestration,
}) => {
  const [open, setOpen] = useState(false);
  const [pulsing, setPulsing] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const orchEnabled = orchestration?.enabled !== false;
  const subMode: 'auto_difficulty' | 'fixed' =
    orchestration?.subAgentModelMode === 'fixed' ? 'fixed' : 'auto_difficulty';
  const difficultyPreset: DifficultyPreset =
    orchestration?.difficultyPreset && orchestration.difficultyPreset in PRESET_META
      ? orchestration.difficultyPreset
      : 'balanced';

  const fixedSubProvider = orchestration?.subAgentProvider || defaultSubProvider || mainProviderId || 'antigravity';
  const fixedSubProviderObj = useMemo(
    () => providers.find((p) => p.id === fixedSubProvider) || providers[0],
    [providers, fixedSubProvider]
  );
  const fixedSubModel =
    orchestration?.subAgentModel ||
    (fixedSubProvider === defaultSubProvider ? defaultSubModel : '') ||
    fixedSubProviderObj?.default_model ||
    fixedSubProviderObj?.models?.[0] ||
    'Gemini Carbon (Low)';

  const mainProviderObj = useMemo(
    () => providers.find((p) => p.id === mainProviderId) || providers[0],
    [providers, mainProviderId]
  );

  // Order providers so authenticated real channels appear first in L2 panels
  const sortedProviders = useMemo(() => {
    return [...providers].sort((a, b) => {
      const score = (p: ProviderInfo) => {
        if (p.id === 'simulator') return 0;
        if (p.authenticated && p.models.length > 0) return 3;
        if (p.installed) return 2;
        return 1;
      };
      return score(b) - score(a);
    });
  }, [providers]);

  const tierPreview = useMemo(
    () => resolveClientDifficultyTiers(providers, difficultyPreset, mainProviderId, defaultSubProvider),
    [providers, difficultyPreset, mainProviderId, defaultSubProvider]
  );

  const mainBrand = resolveModelBrand(mainProviderId, mainModel);
  const mainTier = resolveEffortTier(mainModel);
  const subBrand = resolveModelBrand(fixedSubProvider, fixedSubModel);
  const subTier = resolveEffortTier(fixedSubModel);

  const pulseFeedback = () => {
    setPulsing(true);
    window.setTimeout(() => setPulsing(false), 320);
  };

  const commitMainModel = (nextProv: string, nextModel: string) => {
    pulseFeedback();
    onChangeMainModel(nextProv, nextModel);
  };

  const commitOrch = (patch: OrchestrationPatch) => {
    pulseFeedback();
    onUpdateOrchestration(patch);
  };

  const commitFixed = (provider: string, model: string) =>
    commitOrch({ enabled: true, subAgentModelMode: 'fixed', subAgentProvider: provider, subAgentModel: model });

  const renderTierFooter = () => (
    <div className="prism-orch-tier-preview" data-testid="orch-tier-preview">
      <div className="prism-orch-tier-title">
        <Sparkles size={11} />
        <span>当前按难度自动映射（{PRESET_META[difficultyPreset].short}）</span>
      </div>
      <div className="prism-orch-tier-grid">
        <div className="prism-orch-tier-row">
          <span className="prism-orch-tier-dot is-simple">简单</span>
          <span className="prism-orch-tier-model" title={`${tierPreview.simple.provider} / ${tierPreview.simple.model}`}>
            <span className="prism-orch-tier-prov">{shortProviderTag(tierPreview.simple.provider)}</span>
            {compactModelName(tierPreview.simple.model)}
          </span>
        </div>
        <div className="prism-orch-tier-row">
          <span className="prism-orch-tier-dot is-medium">中等</span>
          <span className="prism-orch-tier-model" title={`${tierPreview.medium.provider} / ${tierPreview.medium.model}`}>
            <span className="prism-orch-tier-prov">{shortProviderTag(tierPreview.medium.provider)}</span>
            {compactModelName(tierPreview.medium.model)}
          </span>
        </div>
        <div className="prism-orch-tier-row">
          <span className="prism-orch-tier-dot is-complex">复杂</span>
          <span className="prism-orch-tier-model" title={`${tierPreview.complex.provider} / ${tierPreview.complex.model}`}>
            <span className="prism-orch-tier-prov">{shortProviderTag(tierPreview.complex.provider)}</span>
            {compactModelName(tierPreview.complex.model)}
          </span>
        </div>
      </div>
    </div>
  );

  // Build silky strictly-2-level Cascade Tree (L1 -> L2)
  const menuItems = useMemo((): CascadeMenuItem[] => {
    // L2: Main Model flat grouped list (strictly 2 levels — hover L1 row -> immediate pick in L2!)
    const mainL2Items: CascadeMenuItem[] = [];
    sortedProviders.forEach((p, idx) => {
      if (idx > 0) mainL2Items.push({ id: `main-sep-${p.id}`, type: 'separator' });
      mainL2Items.push({
        id: `main-hdr-${p.id}`,
        type: 'header',
        label: `${p.name} · ${p.authenticated ? `${modelChoices(p, '').length} 可用` : p.id === 'simulator' ? '离线模拟' : '未登录'}`,
      });
      for (const { model: m, label, count } of modelChoices(p, mainProviderId === p.id ? mainModel : '')) {
        const b = resolveModelBrand(p.id, m);
        const t = resolveEffortTier(label);
        const isSel = p.id === mainProviderId && m === mainModel;
        mainL2Items.push({
          id: `main-opt-${p.id}-${m}`,
          label,
          keepOpenOnSelect: count > 1,
          icon: <ModelGlyphCrystal brand={b} tier={t} size={15} inRow />,
          selected: isSel,
          checked: isSel,
          onSelect: () => commitMainModel(p.id, m),
        });
      }
    });

    // L2: Sub-Agent Strategy & Model list (Auto-Difficulty pinned on top + provider-grouped fixed models)
    const subL2Items: CascadeMenuItem[] = [
      {
        id: 'sub-opt-auto',
        label: '由主对话按任务难度自动选择',
        sublabel: `简→${compactModelName(tierPreview.simple.model)} · 中→${compactModelName(tierPreview.medium.model)} · 复→${compactModelName(tierPreview.complex.model)}`,
        badge: '自动选型',
        badgeTone: 'violet',
        icon: <Wand2 size={14.5} color="var(--prism-iris)" />,
        selected: orchEnabled && subMode === 'auto_difficulty',
        checked: orchEnabled && subMode === 'auto_difficulty',
        onSelect: () => commitOrch({ enabled: true, subAgentModelMode: 'auto_difficulty' }),
      },
      { id: 'sub-sep-top', type: 'separator' },
      {
        id: 'sub-hdr-fixed',
        type: 'header',
        label: '或锁定指定固定子代理模型',
      },
    ];

    sortedProviders.forEach((p, idx) => {
      if (idx > 0) subL2Items.push({ id: `sub-sep-${p.id}`, type: 'separator' });
      subL2Items.push({
        id: `sub-hdr-${p.id}`,
        type: 'header',
        label: `${p.name} · ${p.authenticated ? '已就绪' : p.id === 'simulator' ? '离线模拟' : '未登录'}`,
      });
      for (const { model: m, label, count } of modelChoices(p, fixedSubProvider === p.id ? fixedSubModel : '')) {
        const b = resolveModelBrand(p.id, m);
        const t = resolveEffortTier(label);
        const isSel = orchEnabled && subMode === 'fixed' && p.id === fixedSubProvider && m === fixedSubModel;
        subL2Items.push({
          id: `sub-opt-${p.id}-${m}`,
          label,
          keepOpenOnSelect: count > 1,
          icon: <ModelGlyphCrystal brand={b} tier={t} size={15} inRow />,
          selected: isSel,
          checked: isSel,
          onSelect: () => commitFixed(p.id, m),
        });
      }
    });

    // L2: Difficulty Tier Preset options (when Auto-Difficulty is active)
    const presetL2Items: CascadeMenuItem[] = (['balanced', 'speed', 'quality', 'hybrid'] as DifficultyPreset[]).map(
      (key) => {
        const meta = PRESET_META[key];
        const unavailableHybrid = key === 'hybrid' && !tierPreview.hybridReady;
        return {
          id: `preset-${key}`,
          label: meta.label,
          sublabel: unavailableHybrid ? '需同时登录 Antigravity 与 Codex/Claude（当前将回退均衡档）' : meta.desc,
          badge: meta.short,
          badgeTone: meta.badgeTone,
          icon:
            key === 'speed' ? (
              <Zap size={14} color="var(--primary)" />
            ) : key === 'quality' ? (
              <Sparkles size={14} color="var(--prism-amber)" />
            ) : key === 'hybrid' ? (
              <Layers size={14} color="var(--prism-iris)" />
            ) : (
              <SlidersHorizontal size={14} color="var(--prism-emerald)" />
            ),
          selected: difficultyPreset === key,
          checked: difficultyPreset === key,
          keepOpenOnSelect: true,
          onSelect: () =>
            commitOrch({
              enabled: true,
              subAgentModelMode: 'auto_difficulty',
              difficultyPreset: key,
            }),
        };
      }
    );

    const out: CascadeMenuItem[] = [
      {
        id: 'hdr-orch-mode',
        type: 'header',
        label: '编排调度模式',
      },
      {
        id: 'mode-auto',
        label: '自动编排 · 按任务难度分配',
        sublabel: '主控评估 简单 / 中等 / 复杂，动态选派子代理模型',
        badge: '智能',
        badgeTone: 'violet',
        icon: <Wand2 size={14.5} color="var(--prism-iris)" />,
        selected: orchEnabled && subMode === 'auto_difficulty',
        checked: orchEnabled && subMode === 'auto_difficulty',
        keepOpenOnSelect: true,
        onSelect: () => commitOrch({ enabled: true, subAgentModelMode: 'auto_difficulty' }),
      },
      {
        id: 'mode-fixed',
        label: '固定编排 · 指定子代理模型',
        sublabel: `所有拆解子任务锁定使用 ${compactModelName(fixedSubModel)}`,
        badge: shortProviderTag(fixedSubProvider),
        badgeTone: 'primary',
        icon: <GitBranch size={14.5} color="var(--primary)" />,
        selected: orchEnabled && subMode === 'fixed',
        checked: orchEnabled && subMode === 'fixed',
        keepOpenOnSelect: true,
        onSelect: () =>
          commitOrch({
            enabled: true,
            subAgentModelMode: 'fixed',
            subAgentProvider: fixedSubProvider,
            subAgentModel: fixedSubModel,
          }),
      },
      {
        id: 'mode-direct',
        label: '单对话直答 · 关闭编排',
        sublabel: '仅由主对话直接回复，不自动拆分子代理',
        icon: <MessageSquare size={14} color="var(--fg-muted)" />,
        selected: !orchEnabled,
        checked: !orchEnabled,
        keepOpenOnSelect: true,
        onSelect: () => commitOrch({ enabled: false }),
      },
      { id: 'sep-models', type: 'separator' },
      {
        id: 'hdr-models',
        type: 'header',
        label: '模型配置 · 悬停展开二级菜单',
      },
      {
        id: 'l1-main-model',
        label: '主对话模型 (Main)',
        sublabel: modelFamily(mainModel),
        badge: shortProviderTag(mainProviderId),
        badgeTone: 'primary',
        icon: <ModelGlyphCrystal brand={mainBrand} tier={mainTier} size={16} inRow />,
        selected: true,
        children: mainL2Items,
        submenuWidth: 304,
        submenuMaxWidth: 348,
        header: (
          <div className="prism-orch-l2-hdr">
            <Cpu size={12.5} color="var(--primary)" />
            <span>选择主对话模型 · 负责总控规划与路由</span>
          </div>
        ),
      },
      {
        id: 'l1-sub-model',
        label: '子代理模型 (Sub-Agent)',
        sublabel: !orchEnabled
          ? '编排已关闭（选择任意项将自动开启编排）'
          : subMode === 'auto_difficulty'
            ? `✨ 按难度自动（${PRESET_META[difficultyPreset].short}）`
            : modelFamily(fixedSubModel),
        badge: !orchEnabled ? '已暂停' : subMode === 'auto_difficulty' ? '自动难度' : shortProviderTag(fixedSubProvider),
        badgeTone: !orchEnabled ? 'default' : subMode === 'auto_difficulty' ? 'violet' : 'amber',
        icon:
          subMode === 'auto_difficulty' ? (
            <Sparkles size={15} color="var(--prism-iris)" />
          ) : (
            <ModelGlyphCrystal brand={subBrand} tier={subTier} size={16} inRow />
          ),
        selected: orchEnabled,
        children: subL2Items,
        submenuWidth: 316,
        submenuMaxWidth: 360,
        header: (
          <div className="prism-orch-l2-hdr">
            <GitBranch size={12.5} color="var(--prism-iris)" />
            <span>子代理模型策略 · 自动按难度或锁定指定</span>
          </div>
        ),
        footer: subMode === 'auto_difficulty' ? renderTierFooter() : undefined,
      },
    ];

    if (orchEnabled && subMode === 'auto_difficulty') {
      out.push({
        id: 'l1-difficulty-preset',
        label: '任务难度档位预设',
        sublabel: PRESET_META[difficultyPreset].desc,
        badge: PRESET_META[difficultyPreset].short,
        badgeTone: PRESET_META[difficultyPreset].badgeTone,
        icon: <SlidersHorizontal size={14.5} color="var(--prism-emerald)" />,
        children: presetL2Items,
        submenuWidth: 314,
        submenuMaxWidth: 356,
        header: (
          <div className="prism-orch-l2-hdr">
            <Radio size={12.5} color="var(--prism-emerald)" />
            <span>自动难度选型 · 档位映射策略</span>
          </div>
        ),
        footer: renderTierFooter(),
      });
    }

    return out;
  }, [
    sortedProviders,
    mainProviderId,
    mainModel,
    mainProviderObj,
    mainBrand,
    mainTier,
    orchEnabled,
    subMode,
    fixedSubProvider,
    fixedSubModel,
    fixedSubProviderObj,
    subBrand,
    subTier,
    difficultyPreset,
    tierPreview,
  ]);

  const l1Header = (
    <div className="prism-orch-l1-hdr">
      <div className="prism-orch-l1-top">
        <span className="prism-orch-l1-title">
          <Sparkles size={13} color={orchEnabled ? 'var(--prism-iris)' : 'var(--fg-muted)'} />
          <span>多代理编排模式</span>
        </span>
        <button
          type="button"
          className={`prism-orch-switch ${orchEnabled ? 'is-on' : 'is-off'}`}
          data-testid="orch-mode-switch"
          onClick={(e) => {
            e.stopPropagation();
            commitOrch({ enabled: !orchEnabled });
          }}
          title={orchEnabled ? '点击切换为单对话直答模式' : '点击开启多代理编排模式'}
        >
          <span className="prism-orch-switch-dot" />
          <span>{orchEnabled ? '编排已开启' : '已关闭'}</span>
        </button>
      </div>

      <div className={`prism-orch-route-strip ${orchEnabled ? 'is-active' : 'is-direct'}`}>
        <span className="prism-orch-route-node is-main" title={`主对话：${mainProviderId} / ${mainModel}`}>
          <ModelGlyphCrystal brand={mainBrand} tier={mainTier} size={12} />
          <span>主控 · {compactModelName(mainModel)}</span>
        </span>
        {orchEnabled ? (
          <>
            <ArrowRight size={11} className="prism-orch-route-arrow" />
            <span
              className={`prism-orch-route-node ${subMode === 'auto_difficulty' ? 'is-auto' : 'is-sub'}`}
              title={
                subMode === 'auto_difficulty'
                  ? `自动按难度分配（${PRESET_META[difficultyPreset].label}）`
                  : `固定子代理：${fixedSubProvider} / ${fixedSubModel}`
              }
            >
              {subMode === 'auto_difficulty' ? (
                <>
                  <Wand2 size={11} />
                  <span>子代理 · 自动难度</span>
                </>
              ) : (
                <>
                  <ModelGlyphCrystal brand={subBrand} tier={subTier} size={12} />
                  <span>子代理 · {compactModelName(fixedSubModel)}</span>
                </>
              )}
            </span>
          </>
        ) : (
          <span className="prism-orch-route-direct-hint">单对话直接响应</span>
        )}
      </div>
    </div>
  );

  const mainSlider = effortLevels(mainProviderObj, mainModel).length > 1;
  const subSlider = orchEnabled && subMode === 'fixed' && effortLevels(fixedSubProviderObj, fixedSubModel).length > 1;
  const l1Footer = mainSlider || subSlider ? (
    <>
      {mainSlider && <ModelEffort provider={mainProviderObj} model={mainModel} mode={mode} title="主对话推理强度"
        onChange={(m) => commitMainModel(mainProviderId, m)} />}
      {subSlider && <ModelEffort provider={fixedSubProviderObj} model={fixedSubModel} mode={mode} title="子代理推理强度"
        onChange={(m) => commitFixed(fixedSubProvider, m)} />}
    </>
  ) : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`prism-orch-trigger ${orchEnabled ? 'is-orch-on' : 'is-orch-off'} ${
          compact ? 'is-compact' : ''
        } ${pulsing ? 'is-pulsing' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="model-selector-trigger"
        data-orch-trigger="1"
        data-orch-enabled={orchEnabled ? 'true' : 'false'}
        data-orch-sub-mode={subMode}
        onClick={() => setOpen((v) => !v)}
        title={
          orchEnabled
            ? `编排模式已开启｜主对话：${mainModel} → 子代理：${
                subMode === 'auto_difficulty'
                  ? `按任务难度自动选型（${PRESET_META[difficultyPreset].short}）`
                  : fixedSubModel
              }（点击展开二级菜单）`
            : `单对话直答模式｜当前模型：${mainModel}（点击开启编排模式或切换模型）`
        }
      >
        <span className={`prism-orch-pill-tag ${orchEnabled ? 'is-on' : 'is-off'}`}>
          {orchEnabled ? <Sparkles size={10.5} /> : <MessageSquare size={10} />}
          <span>{orchEnabled ? '编排' : '直答'}</span>
        </span>

        <span className="prism-orch-seg-main">
          <ModelGlyphCrystal brand={mainBrand} tier={mainTier} size={14} pulsing={pulsing} />
          <span className="prism-orch-seg-label">{compactModelName(mainModel)}</span>
        </span>

        {orchEnabled && (
          <>
            <ArrowRight size={10.5} className="prism-orch-seg-arrow" />
            <span className={`prism-orch-seg-sub ${subMode === 'auto_difficulty' ? 'is-auto' : 'is-fixed'}`}>
              {subMode === 'auto_difficulty' ? (
                <>
                  <Wand2 size={10.5} />
                  <span>自动难度</span>
                </>
              ) : (
                <>
                  <ModelGlyphCrystal brand={subBrand} tier={subTier} size={13} pulsing={pulsing} />
                  <span className="prism-orch-seg-label">{compactModelName(fixedSubModel)}</span>
                </>
              )}
            </span>
          </>
        )}

        <ChevronDown
          size={11.5}
          className="prism-orch-chevron"
          style={{
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
          }}
        />
      </button>

      <PrismCascadeMenu
        open={open}
        onClose={() => setOpen(false)}
        anchorEl={triggerRef.current}
        preferredPlacement="top-start"
        minWidth={296}
        maxWidth={342}
        ariaLabel="编排模式与主控子代理模型二级菜单"
        header={l1Header}
        footer={l1Footer}
        items={menuItems}
      />
    </>
  );
};
