import React, { useEffect, useRef, useState } from 'react';
import { ModelSelect, modelChoices, modelFamily, ModelEffort } from './ModelEffort';
import { EffortSliderBar } from './EffortSliderBar';
import { RefreshCw, ShieldCheck, Smartphone, Sparkles, X, Zap } from 'lucide-react';
import type { AppSettings, ProvidersStatus } from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  providers: ProvidersStatus | null;
  onClose: () => void;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshProviders: () => Promise<void>;
  onOpenRemoteMobile?: () => void;
}

const THEME_CARDS: Array<{
  mode: 'light' | 'dark';
  palette: 'obsidian' | 'warm';
  name: string;
  desc: string;
  swatch: string;
}> = [
  {
    mode: 'light',
    palette: 'obsidian',
    name: '晶曜浅色 · Daylight Crystal',
    desc: '黑曜石浅色 · 冰蓝冷白与高饱和宝石棱镜',
    swatch: 'linear-gradient(135deg, #E8EEF6 45%, #2563EB 100%)',
  },
  {
    mode: 'light',
    palette: 'warm',
    name: '暖雪花石 · Warm Alabaster',
    desc: '暖纸白浅色 · 柔和护眼赤陶琥珀光感',
    swatch: 'linear-gradient(135deg, #EBE6DC 45%, #C25934 100%)',
  },
  {
    mode: 'dark',
    palette: 'obsidian',
    name: '曜黑深色 · Obsidian Dark',
    desc: '深空冷黑曜石 · 钴蓝虹紫玻璃折射',
    swatch: 'linear-gradient(135deg, #0B0B0E 45%, #669DF6 100%)',
  },
  {
    mode: 'dark',
    palette: 'warm',
    name: '暖炭黑 · Warm Charcoal',
    desc: '低蓝光暖炭深色 · 琥珀铜辉微光',
    swatch: 'linear-gradient(135deg, #141413 45%, #D97757 100%)',
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  providers,
  onClose,
  onSaveSettings,
  onRefreshProviders,
  onOpenRemoteMobile,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const outside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dlg.close();
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, []);

  const agyProv = providers?.providers.find((p) => p.id === 'antigravity');
  const codexProv = providers?.providers.find((p) => p.id === 'codex');
  const openaiCompatProv = providers?.providers.find((p) => p.id === 'openai_compat');
  const fastModel = draft.orchestration?.fastRouterModel || '';
  const fastProvider = [agyProv, codexProv].find((p) => p?.models.includes(fastModel));
  const compatChoices = openaiCompatProv ? modelChoices(openaiCompatProv, draft.providers.openaiCompatModel) : [];

  return (
    <dialog
      ref={dialogRef}
      className="prism-dialog"
      aria-labelledby="settings-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-head">
        <h1 id="settings-title">模型合规接入 · 黑曜石棱镜外观 & 光学动效</h1>
        <button type="button" className="prism-btn is-icon is-ghost" onClick={onClose} aria-label="关闭设置">
          <X size={16} />
        </button>
      </div>

      <div className="dialog-body prism-scroll">
        {/* 1. 4-Theme Obsidian Prism Appearance */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontWeight: 650, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={14} color="var(--primary)" />
            黑曜石棱镜主题（深浅四主题 + 跟随系统）
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 8 }}>
            {THEME_CARDS.map((card) => {
              const selected = draft.theme.mode === card.mode && draft.theme.palette === card.palette;
              return (
                <button
                  key={`${card.mode}-${card.palette}`}
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      theme: { ...d.theme, mode: card.mode, palette: card.palette },
                    }))
                  }
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 11,
                    border: selected ? '1.5px solid var(--primary)' : '1px solid var(--border-2)',
                    background: selected ? 'var(--active-wash)' : 'var(--tonal-1)',
                    textAlign: 'left',
                  }}
                >
                  <span className="theme-swatch" style={{ width: 26, height: 26, borderRadius: 8, background: card.swatch }} />
                  <div>
                    <div style={{ fontWeight: 650, fontSize: 12.5 }}>{card.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--fg-muted)', marginTop: 1 }}>{card.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            <div className="form-field">
              <label>明暗模式 (Color Scheme)</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={draft.theme.mode}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    theme: { ...d.theme, mode: e.target.value as 'light' | 'dark' | 'system' },
                  }))
                }
              >
                <option value="light">浅色模式 (Light · 黑曜石浅色)</option>
                <option value="dark">深色模式 (Dark · 黑曜石深色)</option>
                <option value="system">跟随系统 (System)</option>
              </select>
            </div>
            <div className="form-field">
              <label>棱镜强调色 (Accent Tone)</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={draft.theme.accent}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    theme: { ...d.theme, accent: e.target.value as AppSettings['theme']['accent'] },
                  }))
                }
              >
                <option value="follow">Prism Spectrum（棱镜原彩）</option>
                <option value="cobalt">Cobalt（钴蓝）</option>
                <option value="iris">Iris（虹紫）</option>
                <option value="amber">Amber（琥珀金）</option>
                <option value="mono">Graphite Mono（石墨单色）</option>
              </select>
            </div>
            <div className="form-field">
              <label>动效强度 (Motion Level)</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={
                  draft.theme.motionLevel === 'balanced'
                    ? 'standard'
                    : draft.theme.motionLevel === 'calm'
                      ? 'subtle'
                      : draft.theme.motionLevel || 'ultra'
                }
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    theme: {
                      ...d.theme,
                      motionLevel: e.target.value as 'ultra' | 'standard' | 'subtle' | 'off',
                    },
                  }))
                }
              >
                <option value="ultra">Ultra · 完整黑曜石物理动效（弹簧/光环/焦散/多级菜单）</option>
                <option value="standard">Standard · 标准丝滑动效（弹簧 + 滑轨 + 多级菜单）</option>
                <option value="subtle">Subtle · 轻盈克制（轻量淡入）</option>
                <option value="off">Off · 关闭全部动画</option>
              </select>
            </div>
            <div className="form-field">
              <label>渲染性能模式 (Performance Mode)</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={draft.theme.perfMode || 'balanced'}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    theme: {
                      ...d.theme,
                      perfMode: e.target.value as 'balanced' | 'performance',
                    },
                  }))
                }
              >
                <option value="balanced">流畅平衡 · Balanced（毛玻璃 + GPU 合成层 + 失焦休眠）</option>
                <option value="performance">极速高性能 · Performance（零模糊滤镜，满帧 120fps）</option>
              </select>
            </div>
          </div>

          {/* Optical Motion Toggles */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 14,
              padding: '9px 12px',
              borderRadius: 10,
              background: 'var(--tonal-1)',
              border: '1px solid var(--border-1)',
              fontSize: 12,
            }}
          >
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.theme.rippleEnabled !== false}
                onChange={(e) => setDraft((d) => ({ ...d, theme: { ...d.theme, rippleEnabled: e.target.checked } }))}
              />
              光学字符波纹背景
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.theme.horizonAuraEnabled !== false}
                onChange={(e) => setDraft((d) => ({ ...d, theme: { ...d.theme, horizonAuraEnabled: e.target.checked } }))}
              />
              地平线棱镜极光
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.theme.prismRimEnabled !== false}
                onChange={(e) => setDraft((d) => ({ ...d, theme: { ...d.theme, prismRimEnabled: e.target.checked } }))}
              />
              卡片悬停棱镜光边
            </label>
          </div>
        </section>

        {/* 1.5 YOLO Immersive Single-Window Cockpit Mode */}
        <section
          className={`yolo-settings-card ${draft.yolo?.enabled ? 'is-enabled' : ''}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 12,
            border: draft.yolo?.enabled ? '1.5px solid var(--primary)' : '1px solid var(--border-2)',
            background: draft.yolo?.enabled
              ? 'linear-gradient(135deg, color-mix(in srgb, var(--primary) 11%, var(--tonal-1)), color-mix(in srgb, var(--prism-amber) 7%, var(--tonal-1)))'
              : 'var(--tonal-1)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontWeight: 700, fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Zap size={15} color="var(--prism-amber)" />
                YOLO 沉浸式单窗口主控模式
                <span className="mini-chip mono" style={{ fontSize: 10 }}>Ctrl+Shift+Y</span>
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--fg-secondary)' }}>
                开启后主控窗口隐藏历史消息流，仅呈现 1–2 句极简播报与大屏交互动效（模型 / 上下文 / 真实额度 HUD）；所有长回复、代码、折叠产物与实时命令行窗口卡片自动输出到右侧栏；左侧子对话仍保留完整结果与过程。
              </span>
            </div>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                cursor: 'pointer',
                flexShrink: 0,
                padding: '6px 11px',
                borderRadius: 999,
                border: '1px solid var(--border-2)',
                background: draft.yolo?.enabled ? 'var(--primary)' : 'var(--card)',
                color: draft.yolo?.enabled ? 'var(--primary-fg)' : 'var(--fg)',
                fontWeight: 650,
                fontSize: 12,
              }}
            >
              <input
                type="checkbox"
                checked={Boolean(draft.yolo?.enabled)}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    yolo: {
                      enabled: e.target.checked,
                      briefMaxChars: d.yolo?.briefMaxChars ?? 120,
                      showTerminalCard: d.yolo?.showTerminalCard !== false,
                      showThinkingRibbon: d.yolo?.showThinkingRibbon !== false,
                      autoRouteArtifacts: d.yolo?.autoRouteArtifacts !== false,
                    },
                  }))
                }
                style={{ accentColor: 'var(--prism-amber)' }}
              />
              {draft.yolo?.enabled ? '已开启 YOLO' : '开启 YOLO'}
            </label>
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 14,
              fontSize: 12,
              color: 'var(--fg-secondary)',
              paddingTop: 2,
            }}
          >
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.yolo?.showTerminalCard !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    yolo: {
                      enabled: Boolean(d.yolo?.enabled),
                      briefMaxChars: d.yolo?.briefMaxChars ?? 120,
                      showTerminalCard: e.target.checked,
                      showThinkingRibbon: d.yolo?.showThinkingRibbon !== false,
                      autoRouteArtifacts: d.yolo?.autoRouteArtifacts !== false,
                    },
                  }))
                }
              />
              右侧显示运行时命令行窗口卡片
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.yolo?.showThinkingRibbon !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    yolo: {
                      enabled: Boolean(d.yolo?.enabled),
                      briefMaxChars: d.yolo?.briefMaxChars ?? 120,
                      showTerminalCard: d.yolo?.showTerminalCard !== false,
                      showThinkingRibbon: e.target.checked,
                      autoRouteArtifacts: d.yolo?.autoRouteArtifacts !== false,
                    },
                  }))
                }
              />
              主控大屏显示实时思考流光弹幕
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.yolo?.autoRouteArtifacts !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    yolo: {
                      enabled: Boolean(d.yolo?.enabled),
                      briefMaxChars: d.yolo?.briefMaxChars ?? 120,
                      showTerminalCard: d.yolo?.showTerminalCard !== false,
                      showThinkingRibbon: d.yolo?.showThinkingRibbon !== false,
                      autoRouteArtifacts: e.target.checked,
                    },
                  }))
                }
              />
              自动路由完整输出与代码块至右侧产物卡片
            </label>
          </div>
        </section>

        {/* 1.6 Non-Blocking Perpetual Main Orchestrator & Fast/Slow Brain */}
        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 12,
            border:
              draft.orchestration?.nonBlockingMain !== false
                ? '1.5px solid color-mix(in srgb, var(--prism-cyan) 48%, var(--border-2))'
                : '1px solid var(--border-2)',
            background:
              draft.orchestration?.nonBlockingMain !== false
                ? 'linear-gradient(135deg, color-mix(in srgb, var(--prism-cyan) 9%, var(--tonal-1)), color-mix(in srgb, var(--primary) 6%, var(--tonal-1)))'
                : 'var(--tonal-1)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontWeight: 700, fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Zap size={15} color="var(--prism-cyan)" />
                无阻塞永续主控 & 快慢双脑并发调度
                <span className="mini-chip mono" style={{ fontSize: 10 }}>
                  并发上限 {draft.orchestration?.maxMainConcurrency ?? 4}
                </span>
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--fg-secondary)' }}>
                主控调配子代理或推理期间输入框永不锁死，可随时并行下发新任务（每路拥有独立 runId 流式卡片与单独中止按钮）；具体子对话自动串行排队保护工作区文件。
              </span>
            </div>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                cursor: 'pointer',
                flexShrink: 0,
                padding: '6px 11px',
                borderRadius: 999,
                border: '1px solid var(--border-2)',
                background: draft.orchestration?.nonBlockingMain !== false ? 'var(--primary)' : 'var(--card)',
                color: draft.orchestration?.nonBlockingMain !== false ? 'var(--primary-fg)' : 'var(--fg)',
                fontWeight: 650,
                fontSize: 12,
              }}
            >
              <input
                type="checkbox"
                checked={draft.orchestration?.nonBlockingMain !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      nonBlockingMain: e.target.checked,
                      maxMainConcurrency: d.orchestration?.maxMainConcurrency ?? 4,
                      fastRouterMode: d.orchestration?.fastRouterMode !== false,
                      fastRouterModel: d.orchestration?.fastRouterModel ?? '',
                    },
                  }))
                }
              />
              {draft.orchestration?.nonBlockingMain !== false ? '无阻塞已开启' : '串行模式'}
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
            <div className="form-field">
              <label>多代理编排模式（同步输入框二级菜单）</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={
                  draft.orchestration?.enabled === false
                    ? 'direct'
                    : draft.orchestration?.subAgentModelMode === 'fixed'
                      ? 'fixed'
                      : 'auto_difficulty'
                }
                onChange={(e) => {
                  const val = e.target.value;
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      enabled: val !== 'direct',
                      subAgentModelMode: val === 'fixed' ? 'fixed' : 'auto_difficulty',
                    },
                  }));
                }}
              >
                <option value="auto_difficulty">自动编排 · 按任务难度分配子代理模型（推荐）</option>
                <option value="fixed">固定编排 · 锁定指定子代理模型</option>
                <option value="direct">关闭编排 · 单对话直答模式</option>
              </select>
            </div>
            <div className="form-field">
              <label>自动难度选型档位预设</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={draft.orchestration?.difficultyPreset || 'balanced'}
                disabled={draft.orchestration?.enabled === false || draft.orchestration?.subAgentModelMode === 'fixed'}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      difficultyPreset: e.target.value as 'balanced' | 'speed' | 'quality' | 'hybrid',
                    },
                  }))
                }
              >
                <option value="balanced">均衡智能（简单低档 · 中等主力 · 复杂高推）</option>
                <option value="speed">极致速度与省额优先</option>
                <option value="quality">顶尖深度质量优先（高推/XHigh）</option>
                <option value="hybrid">跨通道混编（AGY + Codex / Claude）</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
            <div className="form-field">
              <label>主对话最大并行任务数（超额自动排队）</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={String(draft.orchestration?.maxMainConcurrency ?? 4)}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      nonBlockingMain: d.orchestration?.nonBlockingMain !== false,
                      maxMainConcurrency: Number(e.target.value) || 4,
                      fastRouterMode: d.orchestration?.fastRouterMode !== false,
                      fastRouterModel: d.orchestration?.fastRouterModel ?? '',
                    },
                  }))
                }
              >
                <option value="2">2 路并行（轻量低并发）</option>
                <option value="3">3 路并行（均衡）</option>
                <option value="4">4 路并行（推荐 · 默认）</option>
                <option value="6">6 路并行（高频多任务）</option>
                <option value="8">8 路并行（极限并发）</option>
              </select>
            </div>
            <div className="form-field">
              <label>主控专属「快脑」路由模型（可选）</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={draft.orchestration?.fastRouterModel || ''}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      nonBlockingMain: d.orchestration?.nonBlockingMain !== false,
                      maxMainConcurrency: d.orchestration?.maxMainConcurrency ?? 4,
                      fastRouterMode: d.orchestration?.fastRouterMode !== false,
                      fastRouterModel: e.target.value,
                    },
                  }))
                }
              >
                <option value="">跟随主对话默认模型（不额外覆盖）</option>
                {[agyProv, codexProv].map((p) => p && modelChoices(p, fastModel).map((v) => (
                  <option key={`${p.id}-${v.label}`} value={v.model}>
                    {p.id === 'codex' ? 'Codex' : 'Antigravity'} · {v.label}
                  </option>
                )))}
              </select>
              <ModelEffort provider={fastProvider} model={fastModel} title="快脑推理强度"
                onChange={(m) => setDraft((d) => ({ ...d, orchestration: { ...d.orchestration, fastRouterModel: m } }))} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12, color: 'var(--fg-secondary)' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.orchestration?.fastRouterMode !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      nonBlockingMain: d.orchestration?.nonBlockingMain !== false,
                      maxMainConcurrency: d.orchestration?.maxMainConcurrency ?? 4,
                      fastRouterMode: e.target.checked,
                      fastRouterModel: d.orchestration?.fastRouterModel ?? '',
                    },
                  }))
                }
              />
              启用「快慢双脑」路由约束（主控优先秒级澄清与派发子代理，不把重型工具链卡死在主对话内）
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.orchestration?.autoWorktreeForParallelCode !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      autoWorktreeForParallelCode: e.target.checked,
                    },
                  }))
                }
              />
              并行代码子对话自动建立独立 Git Worktree 分支沙箱（防并行文件冲突，支持 Diff 审阅与安全合并）
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.orchestration?.enablePreDeliverGate !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    orchestration: {
                      ...d.orchestration,
                      enablePreDeliverGate: e.target.checked,
                    },
                  }))
                }
              />
              开启 PreDeliver 交付质检门禁（自动校验报告完整度、媒体落盘与未闭合代码块，异常可触发 1 轮自愈）
            </label>
          </div>
        </section>

        {/* 1.7 Desktop Tray, Native Notifications, Hybrid Vector Recall & Self-Evolving Skills */}
        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: '11px 14px',
            borderRadius: 12,
            border: '1px solid var(--border-2)',
            background: 'var(--tonal-1)',
          }}
        >
          <div style={{ fontWeight: 650, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={14} color="var(--prism-emerald)" />
            桌面托盘守护 · 混合语义向量记忆 & Hermes 自演进技能
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 8, fontSize: 12, color: 'var(--fg-secondary)' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.desktop?.minimizeToTray !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    desktop: {
                      ...d.desktop,
                      minimizeToTray: e.target.checked,
                      notifyOnDeliverable: d.desktop?.notifyOnDeliverable !== false,
                    },
                  }))
                }
              />
              关闭窗口时最小化到系统托盘（后台持续运行子代理）
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.desktop?.notifyOnDeliverable !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    desktop: {
                      ...d.desktop,
                      minimizeToTray: d.desktop?.minimizeToTray !== false,
                      notifyOnDeliverable: e.target.checked,
                    },
                  }))
                }
              />
              子对话最终产出完成时弹出系统原生桌面通知
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.sleepTime.hybridVectorRecall !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    sleepTime: { ...d.sleepTime, hybridVectorRecall: e.target.checked },
                  }))
                }
              />
              开启中英混合语义向量 + FTS5 召回（支持跨同义词检索）
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.sleepTime.autoDistillSkills !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    sleepTime: { ...d.sleepTime, autoDistillSkills: e.target.checked },
                  }))
                }
              />
              Sleep-Time 自动蒸馏高频复用经验为技能草稿（待人工审批生效）
            </label>
          </div>
        </section>

        {/* 2. Legitimate Provider Connection Diagnostics */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontWeight: 650, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={15} color="var(--prism-emerald)" />
              官方合规模型通道状态（零凭证抓取 · 纯官方 CLI / 标准 API）
            </span>
            <button
              type="button"
              className="prism-btn"
              style={{ height: 27 }}
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                try {
                  await onRefreshProviders();
                } finally {
                  setRefreshing(false);
                }
              }}
            >
              <RefreshCw size={12} /> {refreshing ? '检测中…' : '重新检测'}
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 9 }}>
            {(providers?.providers || []).map((p) => (
              <div
                key={p.id}
                style={{
                  padding: 11,
                  borderRadius: 11,
                  border: '1px solid var(--border-2)',
                  background: 'var(--tonal-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontWeight: 650, fontSize: 12.5 }}>{p.name}</span>
                  <span className={`mini-chip ${p.authenticated ? 'is-done' : ''}`}>
                    <span className={`status-dot ${p.authenticated ? 'is-online' : 'is-warn'}`} />
                    {p.authenticated ? '已合法就绪' : '待登录'}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>{p.status_text}</div>
                {p.login_command && !p.authenticated && (
                  <div style={{ fontSize: 11, color: 'var(--prism-amber)' }} className="mono">
                    终端执行官方登录：{p.login_command}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 3. Default Provider, Permission Mode & LCM / Sleep-Time Config */}
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          <div className="form-field">
            <label>Antigravity (agy) 执行权限模式</label>
            <select
              className="prism-select"
              style={{ height: 34 }}
              value={draft.providers.agyPermissionMode || 'sandbox'}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  providers: {
                    ...d.providers,
                    agyPermissionMode: e.target.value as 'sandbox' | 'auto' | 'accept-edits' | 'default',
                  },
                }))
              }
            >
              <option value="sandbox">安全沙箱模式 · --sandbox（推荐，防止无交互权限拦截）</option>
              <option value="auto">自动执行模式 · --mode auto（允许自动工具执行）</option>
              <option value="accept-edits">自动接受编辑 · --mode accept-edits</option>
              <option value="default">严格审阅模式 · request-review（无交互命令会被拦截）</option>
            </select>
          </div>
          <div className="form-field">
            <label>新子对话默认模型通道</label>
            <select
              className="prism-select"
              style={{ height: 34 }}
              value={draft.providers.defaultSubProvider}
              onChange={(e) =>
                setDraft((d) => ({ ...d, providers: { ...d.providers, defaultSubProvider: e.target.value } }))
              }
            >
              <option value="antigravity">Google Antigravity (agy)</option>
              <option value="codex">ChatGPT / GPT Codex 订阅 (codex)</option>
              <option value="claude">Anthropic Claude Code CLI (claude)</option>
              <option value="openai_compat">DGX / vLLM / 标准 OpenAI 兼容 API</option>
              <option value="simulator">本地零配额演示引擎</option>
            </select>
          </div>
          <div className="form-field">
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>OpenAI 兼容 / vLLM 端点 URL</span>
              <button
                type="button"
                className="prism-btn is-ghost"
                style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    providers: {
                      ...d.providers,
                      openaiCompatBaseUrl: 'http://100.70.147.11:8000/v1',
                      openaiCompatApiKey: undefined,
                      openaiCompatModel: 'Muse Glimmer 1.5 30B (High)',
                    },
                  }))
                }
              >
                填入 DGX Spark · Glimmer 1.5
              </button>
            </label>
            <input
              type="text"
              className="prism-input mono"
              placeholder="http://127.0.0.1:8000/v1"
              value={draft.providers.openaiCompatBaseUrl || ''}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  providers: { ...d.providers, openaiCompatBaseUrl: e.target.value, openaiCompatApiKey: undefined },
                }))
              }
            />
          </div>
          <div className="form-field">
            <label>OpenAI 兼容 / vLLM 默认模型</label>
            <input
              type="text"
              list="openai-compat-models-list"
              className="prism-input"
              placeholder="Muse Glimmer 1.5 30B"
              value={modelFamily(draft.providers.openaiCompatModel || '')}
              onChange={(e) => {
                const label = e.target.value;
                const next = compatChoices.find((v) => v.label === label)?.model || label;
                setDraft((d) => ({ ...d, providers: { ...d.providers, openaiCompatModel: next } }));
              }}
            />
            <ModelEffort provider={openaiCompatProv} model={draft.providers.openaiCompatModel} title="兼容模型推理强度"
              onChange={(next) => setDraft((d) => ({ ...d, providers: { ...d.providers, openaiCompatModel: next } }))} />
            <datalist id="openai-compat-models-list">
              {compatChoices.map((v) => <option key={v.label} value={v.label} />)}
            </datalist>
          </div>
          <div className="form-field">
            <label>OpenAI 兼容 API Key（更换端点需重新填写）</label>
            {draft.providers.openaiCompatKeyConfigured &&
              draft.providers.openaiCompatBaseUrl === settings.providers.openaiCompatBaseUrl && (
              <button type="button" className="prism-btn is-ghost"
                onClick={() => setDraft(d => ({ ...d, providers: { ...d.providers,
                  openaiCompatApiKey: d.providers.openaiCompatApiKey === '' ? undefined : '' } }))}>
                {draft.providers.openaiCompatApiKey === '' ? '撤销清除' : '保存时清除已存密钥'}
              </button>
            )}
            <input
              type="password"
              className="prism-input mono"
              autoComplete="new-password"
              placeholder={draft.providers.openaiCompatKeyConfigured &&
                draft.providers.openaiCompatBaseUrl === settings.providers.openaiCompatBaseUrl &&
                draft.providers.openaiCompatApiKey === undefined ? '已保存，留空保持不变' : '仅使用此端点专用密钥'}
              value={draft.providers.openaiCompatApiKey || ''}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  providers: { ...d.providers, openaiCompatApiKey: e.target.value },
                }))
              }
            />
          </div>
          <div className="form-field">
            <label>Antigravity 默认子对话模型</label>
            <ModelSelect provider={agyProv} model={draft.providers.defaultSubModel} title="默认子对话"
              onChange={(next) => setDraft((d) => ({
                ...d,
                providers: { ...d.providers, defaultSubModel: next },
                ...(d.orchestration?.subAgentModelMode === 'fixed' &&
                  (d.orchestration.subAgentProvider || d.providers.defaultSubProvider) === 'antigravity'
                  ? { orchestration: { ...d.orchestration, subAgentModel: next } } : {}),
              }))} />
          </div>
          <div className="form-field">
            <label>GPT 订阅 Codex 默认模型</label>
            <ModelSelect provider={codexProv} model={draft.providers.defaultCodexModel} title="Codex 默认模型"
              onChange={(next) => setDraft((d) => ({ ...d, providers: { ...d.providers, defaultCodexModel: next } }))} />
          </div>
          <div className="form-field">
            <EffortSliderBar brand="openai" mode={draft.theme.mode === 'dark' ? 'dark' : 'light'}
              title="Codex 推理强度" activeKey={draft.providers.codexReasoningEffort}
              levels={['low', 'medium', 'high'].map((key) => ({ key, label: key, modelName: key }))}
              onSelect={({ key }) => setDraft((d) => ({ ...d, providers: { ...d.providers, codexReasoningEffort: key } }))} />
          </div>
          <div className="form-field">
            <label>LCM 原文尾部保留条数</label>
            <input
              type="number"
              min={2}
              max={24}
              className="prism-input"
              value={draft.lcm.freshTailCount}
              onChange={(e) =>
                setDraft((d) => ({ ...d, lcm: { ...d.lcm, freshTailCount: Number(e.target.value) || 6 } }))
              }
            />
          </div>
          <div className="form-field">
            <label>Sleep-Time 后台整理间隔（秒）</label>
            <input
              type="number"
              min={30}
              max={3600}
              className="prism-input"
              value={draft.sleepTime.intervalSeconds}
              onChange={(e) =>
                setDraft((d) => ({ ...d, sleepTime: { ...d.sleepTime, intervalSeconds: Number(e.target.value) || 180 } }))
              }
            />
          </div>
          <div className="form-field">
            <label>Worktree 外部隔离根目录（防系统盘占满）</label>
            <input
              type="text"
              className="prism-input mono"
              value={draft.worktree?.rootDir || '/mnt/data/corda-worktrees'}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  worktree: {
                    ...(d.worktree || {}),
                    rootDir: e.target.value,
                  },
                }))
              }
            />
          </div>
          <div className="form-field">
            <label>多通道配额耗尽自动 Failover 容灾切换</label>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                height: 34,
                fontSize: 12,
                color: 'var(--fg-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={draft.providers.autoFailoverOnQuota !== false}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    providers: {
                      ...d.providers,
                      autoFailoverOnQuota: e.target.checked,
                    },
                  }))
                }
              />
              遇 429 / Quota 耗尽时自动沿通道链降级接力
            </label>
          </div>
        </section>

        {/* 4. Desktop Close Behavior & Background Tray */}
        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 12,
            border: '1px solid var(--border-2)',
            background: 'var(--tonal-1)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 650, fontSize: 13 }}>桌面窗口关闭行为与 `cordad` 独立常驻引擎</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {typeof window !== 'undefined' && (window as unknown as { prismDesktop?: { quitApp?: () => Promise<void>; quitAll?: () => Promise<void> } }).prismDesktop?.quitApp && (
                <button
                  type="button"
                  className="prism-btn"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={() => (window as unknown as { prismDesktop?: { quitApp?: () => Promise<void> } }).prismDesktop?.quitApp?.()}
                >
                  仅关闭桌面界面 (释放 GPU)
                </button>
              )}
              {typeof window !== 'undefined' && (window as unknown as { prismDesktop?: { quitAll?: () => Promise<void> } }).prismDesktop?.quitAll && (
                <button
                  type="button"
                  className="prism-btn"
                  style={{ height: 28, fontSize: 12, color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.35)' }}
                  onClick={() => (window as unknown as { prismDesktop?: { quitAll?: () => Promise<void> } }).prismDesktop?.quitAll?.()}
                >
                  连同后台引擎完全停止 (Ctrl+Shift+Q)
                </button>
              )}
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, cursor: 'pointer' }}>
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>关闭桌面窗口后保持 `cordad` 无头守护引擎常驻（推荐）</div>
              <div style={{ fontSize: 11.2, color: 'var(--fg-muted)', marginTop: 2 }}>
                关闭 Electron 窗口立即销毁全部 GPU 渲染进程（0 GPU 占用），仅留 ~45MB 纯 Node 后台引擎继续运行子对话、定时自动化与手机 App 远程访问。
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.desktop?.keepDaemonOnClose !== false}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  desktop: {
                    ...(d.desktop || {}),
                    decoupledDaemon: true,
                    keepDaemonOnClose: e.target.checked,
                  },
                }))
              }
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, cursor: 'pointer' }}>
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>点击 × 时最小化到系统托盘（保持后台运行）</div>
              <div style={{ fontSize: 11.2, color: 'var(--fg-muted)', marginTop: 2 }}>
                默认关闭（点击 × 直接完全退出，不驻留后台）。如需手机外网随时远程唤醒电脑，可开启此项；隐藏时自动暂停动效以节省 CPU/GPU，随时可按 Ctrl+Q 或点上方按钮彻底退出。
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.desktop?.minimizeToTray === true}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  desktop: {
                    ...(d.desktop || {}),
                    minimizeToTray: e.target.checked,
                  },
                }))
              }
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, cursor: 'pointer' }}>
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>最终产出到达时弹出系统原生通知</div>
              <div style={{ fontSize: 11.2, color: 'var(--fg-muted)', marginTop: 2 }}>
                窗口未聚焦或最小化时，子对话完成后通过桌面通知提醒你查看成果。
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.desktop?.notifyOnDeliverable !== false}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  desktop: {
                    ...(d.desktop || {}),
                    notifyOnDeliverable: e.target.checked,
                  },
                }))
              }
            />
          </label>
        </section>

        {/* 5. Mobile PWA Remote Control Shortcut */}
        {onOpenRemoteMobile && (
          <section
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 14px',
              borderRadius: 12,
              border: '1px solid var(--border-2)',
              background: 'var(--tonal-1)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Smartphone size={17} color="var(--primary)" />
              <div>
                <div style={{ fontWeight: 650, fontSize: 13 }}>手机端 PWA App · 非局域网远程控制</div>
                <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', marginTop: 2 }}>
                  通过 Tailscale 零信任私网自动 HTTPS 与扫码配对，随时在 4G/5G 下指挥本机完成任务。
                </div>
              </div>
            </div>
            <button type="button" className="prism-btn is-primary" onClick={onOpenRemoteMobile}>
              <Smartphone size={13.5} />
              打开扫码配对与设备管理
            </button>
          </section>
        )}
      </div>

      <div className="dialog-foot">
        <button type="button" className="prism-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="prism-btn is-primary"
          onClick={async () => {
            await onSaveSettings(draft);
            onClose();
          }}
        >
          保存并立即生效
        </button>
      </div>
    </dialog>
  );
};
