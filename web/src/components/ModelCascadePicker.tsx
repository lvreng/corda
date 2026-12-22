// One row per model family, with a separate slider for the selected family.
import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, Cpu, Radio, Sparkles } from 'lucide-react';
import type { ProviderInfo } from '../types';
import { effortLevels, modelFamily, ModelEffort, modelChoices } from './ModelEffort';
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

  const menuItems = useMemo((): CascadeMenuItem[] => {
    const out: CascadeMenuItem[] = [
      {
        id: 'hdr-providers',
        type: 'header',
        label: '选择通道与模型族',
      },
    ];

    for (const p of providers) {
      const isProvSelected = p.id === providerId;
      const choices = modelChoices(p, isProvSelected ? model : '');
      const l2Items: CascadeMenuItem[] = [
        { id: `hdr-l2-${p.id}`, type: 'header', label: `${p.name} · ${choices.length} 个模型` },
      ];
      for (const { model: selected, label, count } of choices) {
        const selectedHere = isProvSelected && selected === model;
        l2Items.push({
          id: `l2-${p.id}-${label}`, label,
          icon: <ModelGlyphCrystal brand={resolveModelBrand(p.id, label)} tier={resolveEffortTier(label)} size={15} inRow />,
          selected: selectedHere, checked: selectedHere, keepOpenOnSelect: count > 1,
          onSelect: () => commitModel(p.id, selected),
        });
      }

      out.push({
        id: `l1-${p.id}`,
        label: p.name,
        sublabel: p.status_text,
        badge: p.authenticated ? `${choices.length} 模型` : '未登录',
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
      const quickModels = modelChoices(currentProvider, model).slice(0, 5);
      for (const { model: qm, label, count } of quickModels) {
        const qb = resolveModelBrand(currentProvider.id, qm);
        const qt = resolveEffortTier(label);
        out.push({
          id: `quick-${qm}`,
          label,
          keepOpenOnSelect: count > 1,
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
        title="选择通道、模型和推理强度"
      >
        <ModelGlyphCrystal brand={brand} tier={tier} size={16} pulsing={pulsing} />
        <span className="prism-model-trigger-prov">{shortProvider}</span>
        <span className="prism-model-trigger-name">{modelFamily(model)}</span>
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
        ariaLabel="模型选择器"
        items={menuItems}
        footer={
          effortLevels(currentProvider, model).length > 1 ? (
            <ModelEffort provider={currentProvider} model={model} mode={mode} title="当前对话推理强度"
              onChange={(next) => commitModel(providerId, next)} />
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
              选择支持多档推理的模型后可调节强度
            </div>
          )
        }
      />
    </>
  );
};
