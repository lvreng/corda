import type { ProviderInfo } from '../types';
import { EffortSliderBar } from './EffortSliderBar';
import { resolveModelBrand } from './PrismIcons';

export const EFFORT_RE = /^(.*?)\s*\((none|off|minimal|low|medium|high|xhigh|extra|max|auto)\)\s*$/i;
const EFFORT_ORDER = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'];
const EFFORT_CN: Record<string, string> = {
  none: '无 · None',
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

export function modelFamily(model: string) {
  return EFFORT_RE.exec(model)?.[1].trim() || model;
}

interface ModelFamilyGroup {
  family: string;
  variants: Array<{ key: string; label: string; modelName: string }>;
}

export function groupProviderModels(models: string[]): ModelFamilyGroup[] {
  const map = new Map<string, Array<{ key: string; label: string; modelName: string }>>();
  for (const m of new Set(models)) {
    const match = EFFORT_RE.exec(m.trim());
    const family = modelFamily(m.trim());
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

// Each family has one menu item. Preserve the selected effort when changing
// families, but never synthesize a combination the provider did not advertise.
export function modelChoices(p: ProviderInfo, current: string) {
  const key = EFFORT_RE.exec(current)?.[2]?.toLowerCase();
  return groupProviderModels(p.models).map(({ family, variants }) => {
    const choice = variants.find((v) => v.modelName === current)
      || variants.find((v) => v.key === key)
      || variants.find((v) => v.modelName === p.default_model)
      || variants.find((v) => v.key === 'medium') || variants[0];
    return { model: choice.modelName, label: family, count: variants.length };
  });
}

interface Props {
  provider?: ProviderInfo;
  model: string;
  title: string;
  mode?: 'light' | 'dark';
  onChange: (next: string) => void;
}

export function effortLevels(provider: ProviderInfo | undefined, model: string) {
  const family = groupProviderModels(provider?.models || [])
    .find((g) => g.variants.some((v) => v.modelName === model));
  return family && family.variants.length > 1 ? family.variants : [];
}

export function ModelEffort({ provider, model, title, mode, onChange }: Props) {
  const levels = effortLevels(provider, model);
  const active = levels.find((v) => v.modelName === model);
  if (!provider || !active) return null;
  return (
    <EffortSliderBar
      title={title}
      mode={mode || (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')}
      brand={resolveModelBrand(provider.id, model)}
      levels={levels}
      activeKey={active.key}
      onSelect={(v) => onChange(v.modelName)}
    />
  );
}

export function ModelSelect(props: Props) {
  const { model, title, provider, onChange } = props;
  const choices = provider ? modelChoices(provider, model) : [];
  const selected = choices.find((v) => v.label === modelFamily(model));
  return (
    <>
      <select className="prism-select" aria-label={title} style={{ height: 34 }}
        value={selected?.model || model} onChange={(e) => onChange(e.target.value)}>
        {!selected && <option value={model}>{modelFamily(model) || '请选择模型'}</option>}
        {choices.map((v) => <option key={v.model} value={v.model}>{v.label}</option>)}
      </select>
      <ModelEffort {...props} title={title + '推理强度'} />
    </>
  );
}
