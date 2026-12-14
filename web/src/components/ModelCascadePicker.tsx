// 1:1 Obsidian Prism 3-Level Model & Reasoning Selector
// Level 1: Official Provider Camps (Antigravity CLI / OpenAI Codex CLI / OpenAI API / Simulator) + Inline Physics Effort Slider
// Level 2: Model Families under each provider (with ModelGlyphCrystal & Effort indicators)
// Level 3: Exact Reasoning Tiers / Variants (Low / Medium / High / XHigh / Auto)
// Selecting any model triggers Model Glyph pop + Composer Optical Fiber Orbit!

import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, Cpu, Radio, Sparkles } from 'lucide-react';
import type { ProviderInfo } from '../types';
import { EffortSliderBar, type EffortLevelOption } from './EffortSliderBar';
import { PrismCascadeMenu, type CascadeMenuItem } from './PrismCascadeMenu';
import {
  ModelGlyphCrystal,
  resolveEffortTier,
  resolveModelBrand,
} from './PrismIcons';

interface ModelCascadePickerProps {
  providers: ProviderInfo[];
  providerId: string;
  model: string;
  mode: 'light' | 'dark';
  onChange: (nextProvider: string, nextModel: string) => void;
}

const EFFORT_RE = /^(.*?)\s*\((off|minimal|low|medium|high|xhigh|extra|max|auto)\)\s*$/i;
const EFFORT_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'];
const EFFORT_CN: Record<string, string> = {
  off: '关闭',
  minimal: '极简',
  low: '低 · Low',
  medium: '中 · Medium',
  high: '高 · High',
  xhigh: '超高 · XHigh',
  extra: '超高 · XHigh',
  max: '极限 · Max',
  auto: '自适应 · Auto',
};

interface ModelFamilyGroup {
  family: string;
  variants: Array<{ key: string; label: string; modelName: string }>;
}

function groupProviderModels(models: string[]): ModelFamilyGroup[] {
  const map = new Map<string, Array<{ key: string; label: string; modelName: string }>>();
  for (const m of models) {
    const match = EFFORT_RE.exec(m.trim());
    const family = match ? match[1].trim() : m.trim();
    const rawKey = match ? match[2].toLowerCase() : 'default';
    const key = rawKey === 'extra' ? 'xhigh' : rawKey;
    const label = match ? EFFORT_CN[key] || match[2] : '标准档';
    if (!map.has(family)) map.set(family, []);
    map.get(family)!.push({ key, label, modelName: m });
  }
  const result: ModelFamilyGroup[] = [];
  for (const [family, variants] of map.entries()) {
    variants.sort((a, b) => {
      const ia = EFFORT_ORDER.indexOf(a.key);
      const ib = EFFORT_ORDER.indexOf(b.key);
      return (ia < 0 ? 50 : ia) - (ib < 0 ? 50 : ib);
    });
    result.push({ family, variants });
  }
  return result;
}

export const ModelCascadePicker: React.FC<ModelCascadePickerProps> = ({
  providers,
  providerId,
  model,
  mode,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [pulsing, setPulsing] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const currentProvider = useMemo(
    () => providers.find((p) => p.id === providerId) || providers[0],
    [providers, providerId]
  );

  const brand = resolveModelBrand(providerId, model);
  const tier = resolveEffortTier(model);

  const commitModel = (nextProv: string, nextModel: string) => {
    setPulsing(true);
    window.setTimeout(() => setPulsing(false), 320);
    onChange(nextProv, nextModel);
  };

  // Current model family's effort slider levels (for L1 inline physics slider!)
  const activeFamilyLevels = useMemo((): EffortLevelOption[] => {
    const provModels = currentProvider?.models || [model];
    const groups = groupProviderModels(provModels);
    const curMatch = EFFORT_RE.exec(model.trim());
    const curFamily = curMatch ? curMatch[1].trim() : model.trim();
    const hit = groups.find((g) => g.family === curFamily);
    if (hit && hit.variants.length > 1) return hit.variants;
    // If Codex / single-tier model, provide curated quick family variants across top models in same provider
    if (groups.length > 1 && providerId === 'codex') {
      return groups.slice(0, 4).map((g) => ({
        key: g.family,
        label: g.family.replace(/^gpt-/i, ''),
        modelName: g.variants[0].modelName,
      }));
    }
    return [];
  }, [currentProvider, model, providerId]);

  const activeSliderKey = useMemo(() => {
    const m = EFFORT_RE.exec(model.trim());
    if (m) {
      const k = m[2].toLowerCase();
      return k === 'extra' ? 'xhigh' : k;
    }
    return model.trim();
  }, [model]);

  // Build authentic 3-Level Cascade Tree: L1 Provider -> L2 Model Family -> L3 Reasoning Tier
  const menuItems = useMemo((): CascadeMenuItem[] => {
    const out: CascadeMenuItem[] = [
      {
        id: 'hdr-providers',
        type: 'header',
        label: '官方合法通道 · 三级级联选择 (通道 → 模型族 → 推理档)',
      },
    ];

    for (const p of providers) {
      const pBrand = resolveModelBrand(p.id, p.default_model || p.models[0] || '');
      const isProvSelected = p.id === providerId;
      const families = groupProviderModels(p.models || []);

      const l2Items: CascadeMenuItem[] = [
        {
          id: `hdr-l2-${p.id}`,
          type: 'header',
          label: `${p.name} · 模型家族 (${p.models.length})`,
        },
      ];

      for (const fam of families) {
        const fBrand = resolveModelBrand(p.id, fam.family);
        const famSelected = isProvSelected && fam.variants.some((v) => v.modelName === model);

        if (fam.variants.length > 1) {
          // Has L3 reasoning tier submenu!
          const l3Items: CascadeMenuItem[] = [
            {
              id: `hdr-l3-${p.id}-${fam.family}`,
              type: 'header',
              label: `${fam.family} · 推理档位 (L3)`,
            },
            ...fam.variants.map((v): CascadeMenuItem => {
              const vTier = resolveEffortTier(v.modelName, v.key);
              return {
                id: `l3-${p.id}-${v.modelName}`,
                label: v.label,
                sublabel: v.modelName,
                icon: <ModelGlyphCrystal brand={fBrand} tier={vTier} size={15} inRow />,
                selected: isProvSelected && model === v.modelName,
                checked: isProvSelected && model === v.modelName,
                onSelect: () => commitModel(p.id, v.modelName),
              };
            }),
          ];

          l2Items.push({
            id: `l2-${p.id}-${fam.family}`,
            label: fam.family,
            badge: `${fam.variants.length} 档`,
            icon: <ModelGlyphCrystal brand={fBrand} tier={famSelected ? tier : 'high'} size={15} inRow />,
            selected: famSelected,
            children: l3Items,
            submenuWidth: 236,
          });
        } else {
          const single = fam.variants[0];
          l2Items.push({
            id: `l2-${p.id}-${single.modelName}`,
            label: fam.family,
            badge: p.id === 'codex' ? 'GPT' : p.id === 'simulator' ? 'OFFLINE' : undefined,
            icon: <ModelGlyphCrystal brand={fBrand} tier={resolveEffortTier(single.modelName)} size={15} inRow />,
            selected: isProvSelected && model === single.modelName,
            checked: isProvSelected && model === single.modelName,
            onSelect: () => commitModel(p.id, single.modelName),
          });
        }
      }

      out.push({
        id: `l1-${p.id}`,
        label: p.name,
        sublabel: p.status_text,
        badge: p.authenticated ? `${p.models.length} 模型` : '未登录',
        icon:
          p.id === 'antigravity' ? (
            <ModelGlyphCrystal brand="antigravity" tier="xhigh" size={16} inRow />
          ) : p.id === 'codex' ? (
            <ModelGlyphCrystal brand="openai" tier="high" size={16} inRow />
          ) : p.id === 'openai_compat' ? (
            <Radio size={14} color="var(--prism-amber)" />
          ) : (
            <Cpu size={14} color="var(--fg-muted)" />
          ),
        selected: isProvSelected,
        children: l2Items,
        submenuWidth: 248,
      });
    }

    // Quick-switch current provider's top models right in L1 too
    if (currentProvider && currentProvider.models.length > 0) {
      out.push({ id: 'sep-quick', type: 'separator' });
      out.push({
        id: 'hdr-quick',
        type: 'header',
        label: `当前通道快速切换 · ${currentProvider.name}`,
      });
      const quickModels = currentProvider.models.slice(0, 5);
      for (const qm of quickModels) {
        const qb = resolveModelBrand(currentProvider.id, qm);
        const qt = resolveEffortTier(qm);
        out.push({
          id: `quick-${qm}`,
          label: qm,
          icon: <ModelGlyphCrystal brand={qb} tier={qt} size={15} inRow />,
          selected: model === qm,
          checked: model === qm,
          onSelect: () => commitModel(currentProvider.id, qm),
        });
      }
    }

    return out;
  }, [providers, providerId, model, currentProvider, tier]);

  const shortProvider =
    providerId === 'antigravity'
      ? 'AGY'
      : providerId === 'codex'
        ? 'GPT'
        : providerId === 'openai_compat'
          ? 'API'
          : 'SIM';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="prism-model-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="model-selector-trigger"
        onClick={() => setOpen((v) => !v)}
        title="点击展开三级级联模型与推理档位菜单（通道 → 模型族 → 推理档 + 物理滑条）"
      >
        <ModelGlyphCrystal brand={brand} tier={tier} size={16} pulsing={pulsing} />
        <span className="prism-model-trigger-prov">{shortProvider}</span>
        <span className="prism-model-trigger-name">{model}</span>
        <ChevronDown
          size={13}
          style={{
            opacity: 0.68,
            flexShrink: 0,
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 180ms var(--ease-spring)',
          }}
        />
      </button>

      <PrismCascadeMenu
        open={open}
        onClose={() => setOpen(false)}
        anchorEl={triggerRef.current}
        preferredPlacement="top-start"
        minWidth={268}
        maxWidth={320}
        ariaLabel="三级级联模型选择器"
        items={menuItems}
        footer={
          activeFamilyLevels.length > 1 ? (
            <EffortSliderBar
              brand={brand}
              levels={activeFamilyLevels}
              activeKey={activeSliderKey}
              mode={mode}
              onSelect={(opt) => commitModel(providerId, opt.modelName)}
            />
          ) : (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 6px',
                fontSize: 11,
                color: 'var(--fg-muted)',
              }}
            >
              <Sparkles size={11.5} color="var(--primary)" />
              悬停通道与模型族可展开二级 / 三级推理档菜单
            </div>
          )
        }
      />
    </>
  );
};
