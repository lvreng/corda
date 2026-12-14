import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  FolderOpen,
  Layers,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import type { SkillDetail, SkillDraftItem, SkillsCatalog, SkillSummary, ThreadItem } from '../types';
import { MarkdownView } from './MarkdownView';

interface SkillsStudioProps {
  catalog: SkillsCatalog | null;
  skillDrafts?: SkillDraftItem[];
  currentThread: ThreadItem | null;
  onRefresh: () => Promise<void>;
  onToggleEnabled: (skillId: string, enabled: boolean) => Promise<void>;
  onTogglePinned: (skillId: string, pinned: boolean) => Promise<void>;
  onToggleMountThread: (skillId: string) => Promise<void>;
  onJumpToChatWithSkill: (skill: SkillSummary) => void;
  onDistillAuto?: () => Promise<void>;
  onApproveDraft?: (draftId: string, overrides?: { name?: string; slug?: string; content?: string }) => Promise<void>;
  onDeleteDraft?: (draftId: string) => Promise<void>;
}

const SOURCE_TABS: Array<{ id: string; label: string; color?: string }> = [
  { id: 'all', label: '全部本机技能' },
  { id: 'antigravity', label: 'Antigravity 自定义', color: '#2563EB' },
  { id: 'codex', label: 'Codex 专属', color: '#059669' },
  { id: 'agents', label: 'Agents 通用', color: '#7C3AED' },
  { id: 'antigravity_plugin', label: '插件技能', color: '#D97706' },
  { id: 'antigravity_builtin', label: '内置技能', color: '#64748B' },
  { id: 'mounted', label: '当前对话已挂载', color: 'var(--primary)' },
];

export const SkillsStudio: React.FC<SkillsStudioProps> = ({
  catalog,
  skillDrafts = [],
  currentThread,
  onRefresh,
  onToggleEnabled,
  onTogglePinned,
  onToggleMountThread,
  onJumpToChatWithSkill,
  onDistillAuto,
  onApproveDraft,
  onDeleteDraft,
}) => {
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [distilling, setDistilling] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [draftEditorContent, setDraftEditorContent] = useState<string>('');
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const pendingDrafts = useMemo(
    () => skillDrafts.filter((d) => d.status === 'draft'),
    [skillDrafts]
  );
  const selectedDraft = useMemo(
    () => pendingDrafts.find((d) => d.id === selectedDraftId) || null,
    [pendingDrafts, selectedDraftId]
  );

  const mountedSet = useMemo(
    () => new Set(currentThread?.enabled_skills || []),
    [currentThread?.enabled_skills]
  );

  const skills = catalog?.skills || [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      if (sourceFilter === 'mounted') {
        if (!mountedSet.has(s.id) && !s.pinned) return false;
      } else if (sourceFilter !== 'all') {
        if (!s.sources.includes(sourceFilter)) return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.source_labels.some((lbl) => lbl.toLowerCase().includes(q)) ||
        s.path.toLowerCase().includes(q)
      );
    });
  }, [skills, sourceFilter, query, mountedSet]);

  const openSkillPreview = async (s: SkillSummary) => {
    setSelectedDraftId(null);
    setSelectedId(s.id);
    setLoadingDetail(true);
    try {
      const res = await api.getSkill(s.id);
      setDetail(res.skill);
    } catch {
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const openDraftPreview = (draft: SkillDraftItem) => {
    setSelectedId(null);
    setDetail(null);
    setSelectedDraftId(draft.id);
    setDraftEditorContent(draft.content);
  };

  const handleDistillNow = async () => {
    if (!onDistillAuto) return;
    setDistilling(true);
    try {
      await onDistillAuto();
    } finally {
      setDistilling(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section className="studio-container prism-scroll" aria-label="本机 Codex 与 Antigravity Skills 技能库">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700 }}>
            <Wrench size={16} color="var(--primary)" />
            本机技能中枢 · Codex & Antigravity Native Skills Hub
          </div>
          <div style={{ fontSize: 12, color: 'var(--fg-muted)', marginTop: 2 }}>
            自动实时扫描并软链去重本机 5 大技能目录（`~/.gemini/config/skills`、`~/.codex/skills`、`~/.agents/skills`、插件与内置技能），采用渐进式披露自动注入主控与子对话
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="mini-chip is-done">已启用 {catalog?.enabled_count ?? 0} / {catalog?.total ?? 0}</span>
          {pendingDrafts.length > 0 && (
            <span className="mini-chip is-running">
              <Wand2 size={11} /> {pendingDrafts.length} 待审草稿
            </span>
          )}
          {mountedSet.size > 0 && (
            <span className="mini-chip is-running">当前对话已挂载 {mountedSet.size}</span>
          )}
          {onDistillAuto && (
            <button
              type="button"
              className="prism-btn"
              disabled={distilling}
              onClick={handleDistillNow}
              title="Hermes 自演进：扫描近期已完成子对话，自动提炼可复用的 SKILL.md 草稿"
            >
              <Wand2 size={13} color="var(--prism-iris)" />
              {distilling ? '扫描蒸馏中…' : '自动蒸馏草稿'}
            </button>
          )}
          <button
            type="button"
            className="prism-btn is-primary"
            disabled={refreshing}
            onClick={handleRefresh}
          >
            <RefreshCw size={13} />
            {refreshing ? '扫描同步中…' : '重新扫描本机目录'}
          </button>
        </div>
      </div>

      {/* P1-C: Hermes-Style Self-Evolving Skill Drafts Deck */}
      {pendingDrafts.length > 0 && (
        <div className="skill-draft-deck" aria-label="Hermes 自演进技能草稿待审区">
          <div className="skill-draft-deck-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.6 }}>
              <Wand2 size={14} color="var(--prism-iris)" />
              自演进技能草稿 · 待人工审批转正 ({pendingDrafts.length})
            </span>
            <span style={{ fontSize: 11.2, color: 'var(--fg-muted)' }}>
              审批后将自动写入 ~/.gemini/config/skills/&lt;slug&gt;/SKILL.md 并即刻热装载
            </span>
          </div>
          <div className="skill-draft-grid">
            {pendingDrafts.map((d) => {
              const isSel = selectedDraftId === d.id;
              return (
                <div
                  key={d.id}
                  className={`skill-draft-card ${isSel ? 'is-selected' : ''}`}
                  onClick={() => openDraftPreview(d)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span className="mini-chip is-running mono" style={{ fontSize: 10 }}>
                      DRAFT · {d.slug}
                    </span>
                    <span className="mini-chip" style={{ fontSize: 10 }}>{d.category}</span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 12.8 }}>{d.name}</div>
                  <div style={{ fontSize: 11.4, color: 'var(--fg-secondary)', lineHeight: 1.45 }}>
                    {d.description}
                  </div>
                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 'auto', paddingTop: 6 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {onApproveDraft && (
                      <button
                        type="button"
                        className="prism-btn is-primary"
                        style={{ height: 24, fontSize: 11, flex: 1 }}
                        disabled={approvingId === d.id}
                        onClick={async () => {
                          setApprovingId(d.id);
                          try {
                            await onApproveDraft(
                              d.id,
                              selectedDraftId === d.id ? { content: draftEditorContent } : undefined
                            );
                            if (selectedDraftId === d.id) setSelectedDraftId(null);
                          } finally {
                            setApprovingId(null);
                          }
                        }}
                      >
                        <CheckCircle2 size={11.5} />
                        {approvingId === d.id ? '写入中…' : '审批转正生效'}
                      </button>
                    )}
                    {onDeleteDraft && (
                      <button
                        type="button"
                        className="prism-btn is-icon is-ghost"
                        style={{ height: 24, width: 26 }}
                        title="丢弃此草稿"
                        onClick={() => {
                          if (selectedDraftId === d.id) setSelectedDraftId(null);
                          onDeleteDraft(d.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Host Skill Roots Strip */}
      {catalog?.roots && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
          {catalog.roots.map((r) => (
            <div
              key={r.id}
              className="mini-chip"
              title={r.dir}
              style={{
                padding: '3px 9px',
                fontSize: 11,
                borderColor: r.exists ? `color-mix(in srgb, ${r.color} 42%, var(--border-2))` : undefined,
              }}
            >
              <span className="cat-dot" style={{ background: r.exists ? r.color : 'var(--fg-muted)' }} />
              <span style={{ fontWeight: 600 }}>{r.label}</span>
              <span className="mono" style={{ opacity: 0.78 }}>{r.count}</span>
            </div>
          ))}
        </div>
      )}

      {/* Search & Source Filters */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div className="sidebar-search" style={{ flex: '1 1 280px', height: 34 }}>
          <Search size={13.5} color="var(--primary)" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索技能名称、用途描述、来源（如 pm01 / lumine / colab / codex / canvas）…"
          />
        </div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {SOURCE_TABS.map((t) => {
            const active = sourceFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`prism-btn ${active ? 'is-primary' : ''}`}
                style={{ height: 28, fontSize: 11.5 }}
                onClick={() => setSourceFilter(t.id)}
              >
                {t.color && !active && <span className="cat-dot" style={{ background: t.color }} />}
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Split Grid: Left Cards + Right SKILL.md Reader */}
      <div className="dag-pyramid-layout" style={{ gridTemplateColumns: 'minmax(0, 1.35fr) minmax(320px, 0.95fr)' }}>
        <div className="memory-cards-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
          {filtered.length === 0 ? (
            <div className="empty-state" style={{ gridColumn: '1 / -1' }}>
              当前筛选条件下未找到本地 Skill，可清空搜索词或点击「重新扫描本机目录」。
            </div>
          ) : (
            filtered.map((s) => {
              const isMounted = mountedSet.has(s.id);
              const isSelected = selectedId === s.id;
              return (
                <article
                  key={s.id}
                  className={`memory-card prism-rim-card ${!s.enabled ? 'is-superseded' : ''}`}
                  style={{
                    cursor: 'pointer',
                    borderColor: isSelected ? 'var(--primary)' : isMounted ? 'var(--chip-run-bd)' : undefined,
                    boxShadow: isSelected
                      ? '0 0 0 2px color-mix(in srgb, var(--primary) 24%, transparent), var(--surface-shadow)'
                      : undefined,
                  }}
                  onClick={() => openSkillPreview(s)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {s.source_labels.slice(0, 3).map((lbl) => (
                        <span
                          key={lbl}
                          className={`mini-chip ${
                            lbl.startsWith('Codex')
                              ? 'is-codex'
                              : lbl.startsWith('AGY')
                                ? 'is-agy'
                                : ''
                          }`}
                          style={{ fontSize: 10 }}
                        >
                          {lbl}
                        </span>
                      ))}
                    </div>

                    <div
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="prism-btn is-icon is-ghost"
                        style={{ width: 24, height: 24 }}
                        title={s.pinned ? '取消全局置顶常驻' : '全局置顶（所有对话自动加载 SKILL.md）'}
                        onClick={() => onTogglePinned(s.id, !s.pinned)}
                      >
                        <Pin size={12} color={s.pinned ? 'var(--prism-amber)' : 'var(--fg-muted)'} />
                      </button>
                      <button
                        type="button"
                        className={`mini-chip ${s.enabled ? 'is-done' : ''}`}
                        style={{ cursor: 'pointer', fontSize: 10 }}
                        title={s.enabled ? '点击停用此 Skill' : '点击启用此 Skill'}
                        onClick={() => onToggleEnabled(s.id, !s.enabled)}
                      >
                        {s.enabled ? '已启用' : '已停用'}
                      </button>
                    </div>
                  </div>

                  <div style={{ fontWeight: 700, fontSize: 13.2, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={13} color={isMounted ? 'var(--primary)' : 'var(--prism-iris)'} />
                    <span>{s.name}</span>
                  </div>

                  <div
                    style={{
                      fontSize: 11.8,
                      color: 'var(--fg-secondary)',
                      lineHeight: 1.52,
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {s.description}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      marginTop: 'auto',
                      paddingTop: 6,
                      borderTop: '1px solid var(--border-1)',
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {s.companions.map((c) => (
                        <span key={c} className="mini-chip mono" style={{ fontSize: 9.8 }}>
                          {c}/
                        </span>
                      ))}
                      {s.companions.length === 0 && (
                        <span className="mini-chip mono" style={{ fontSize: 9.8 }}>
                          SKILL.md
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      className={`prism-btn ${isMounted ? 'is-primary' : ''}`}
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => onToggleMountThread(s.id)}
                      title={`将 ${s.name} 挂载/卸载到当前对话「${currentThread?.title || '主控'}」`}
                    >
                      {isMounted ? (
                        <>
                          <Check size={11} /> 已挂载
                        </>
                      ) : (
                        <>
                          <Plus size={11} /> 挂载到对话
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Right: SKILL.md Live Spec Inspector */}
        <div
          style={{
            padding: 15,
            borderRadius: 14,
            border: '1px solid var(--border-2)',
            background: 'var(--card)',
            boxShadow: 'var(--surface-shadow)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            position: 'sticky',
            top: 0,
            maxHeight: 'calc(100vh - 210px)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {selectedDraft ? <Wand2 size={14} color="var(--prism-iris)" /> : <BookOpen size={14} color="var(--primary)" />}
              {selectedDraft ? `草稿审阅 · ${selectedDraft.name}` : detail ? detail.name : 'SKILL.md 规范预览'}
            </span>
            {selectedDraft && onApproveDraft ? (
              <button
                type="button"
                className="prism-btn is-primary"
                style={{ height: 26, fontSize: 11 }}
                disabled={approvingId === selectedDraft.id}
                onClick={async () => {
                  setApprovingId(selectedDraft.id);
                  try {
                    await onApproveDraft(selectedDraft.id, { content: draftEditorContent });
                    setSelectedDraftId(null);
                  } finally {
                    setApprovingId(null);
                  }
                }}
              >
                <CheckCircle2 size={12} />
                {approvingId === selectedDraft.id ? '写入生效中…' : '保存并转正生效'}
              </button>
            ) : detail ? (
              <button
                type="button"
                className="prism-btn is-primary"
                style={{ height: 26, fontSize: 11 }}
                onClick={() => onJumpToChatWithSkill(detail)}
              >
                挂载并去对话执行 →
              </button>
            ) : null}
          </div>

          {selectedDraft ? (
            <>
              <div style={{ fontSize: 11.2, color: 'var(--fg-muted)' }}>
                可直接微调下方生成的 SKILL.md 规范，确认后点击右上角「保存并转正生效」写入本机技能目录：
              </div>
              <textarea
                className="prism-input mono prism-scroll"
                style={{
                  flex: 1,
                  minHeight: 320,
                  resize: 'none',
                  fontSize: 11.5,
                  lineHeight: 1.55,
                  padding: 10,
                }}
                value={draftEditorContent}
                onChange={(e) => setDraftEditorContent(e.target.value)}
              />
            </>
          ) : !selectedId ? (
            <div style={{ fontSize: 12.2, color: 'var(--fg-secondary)', lineHeight: 1.65 }}>
              点击左侧任意本机 Skill 卡片，可查看其完整 `SKILL.md` 规范、所在目录和附带脚本资源。
              <div style={{ marginTop: 10, padding: 10, borderRadius: 10, background: 'var(--tonal-1)', fontSize: 11.5 }}>
                <strong>渐进式披露注入机制：</strong>
                <br />• <strong>Layer 1</strong>：所有已启用 Skills 的精简目录会自动注入主控与子对话；
                <br />• <strong>Layer 2</strong>：「当前对话已挂载」「全局置顶」或输入关键词命中的 Skill 会自动注入完整 `SKILL.md`；
                <br />• <strong>按需动态加载</strong>：模型也可随时发出 <code>load_skill</code> 动作动态装载任意技能。
              </div>
            </div>
          ) : loadingDetail ? (
            <div style={{ fontSize: 12, color: 'var(--primary)' }}>正在读取 SKILL.md 规范…</div>
          ) : detail ? (
            <>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--fg-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexWrap: 'wrap',
                  padding: '6px 9px',
                  borderRadius: 8,
                  background: 'var(--tonal-1)',
                  border: '1px solid var(--border-1)',
                }}
              >
                <FolderOpen size={12} color="var(--primary)" />
                <span className="mono" style={{ wordBreak: 'break-all' }}>
                  {detail.real_path}
                </span>
              </div>
              {detail.files.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  <span className="mini-chip">
                    <Layers size={10} /> 附带资源
                  </span>
                  {detail.files.slice(0, 10).map((f) => (
                    <span key={f} className="mini-chip mono" style={{ fontSize: 10 }}>
                      {f}
                    </span>
                  ))}
                </div>
              )}
              <div
                className="prism-scroll"
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: 'auto',
                  paddingRight: 4,
                  fontSize: 12.2,
                }}
              >
                <MarkdownView content={detail.content} />
              </div>
            </>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--fg-muted)' }}>无法读取该 Skill 详情。</div>
          )}
        </div>
      </div>
    </section>
  );
};
