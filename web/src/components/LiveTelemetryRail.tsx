import React, { useState } from 'react';
import { Activity, Database, GitBranch, Layers, Moon, Search, Sparkles } from 'lucide-react';
import { api } from '../api';
import type { CollabEvent } from '../types';

interface LiveTelemetryRailProps {
  events: CollabEvent[];
  onSelectThread: (threadId: string) => void;
}

const EVENT_META: Record<string, { label: string; color: string }> = {
  dispatch: { label: '任务分发', color: 'var(--primary)' },
  fold: { label: '折叠回报', color: 'var(--prism-emerald)' },
  memory_upsert: { label: '写入记忆', color: 'var(--prism-iris)' },
  memory_supersede: { label: '冲突取代', color: 'var(--prism-amber)' },
  core_edit: { label: 'Core更新', color: 'var(--prism-cobalt)' },
  lcm_compact: { label: 'LCM折叠', color: 'var(--prism-iris)' },
  lcm_expand: { label: '原文回溯', color: 'var(--prism-sky)' },
  lcm_grep: { label: 'FTS检索', color: 'var(--primary)' },
  cross_recall: { label: '跨类互访', color: 'var(--prism-emerald)' },
  category_upsert: { label: '动态分类', color: 'var(--prism-sky)' },
  reclassify: { label: '自动归类', color: 'var(--prism-amber)' },
  sleep_cycle: { label: 'Sleep整理', color: 'var(--prism-iris)' },
  skill_sync: { label: '技能同步', color: 'var(--prism-emerald)' },
  skill_load: { label: '装载Skill', color: 'var(--primary)' },
  thread_status: { label: '状态变更', color: 'var(--fg-muted)' },
};

export const LiveTelemetryRail: React.FC<LiveTelemetryRailProps> = ({ events, onSelectThread }) => {
  const [quickQ, setQuickQ] = useState('');
  const [quickHits, setQuickHits] = useState<Array<{ id: string; title: string; snippet: string; threadId?: string }> | null>(null);

  const runQuickSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickQ.trim()) {
      setQuickHits(null);
      return;
    }
    const res = await api.lcmGrep(quickQ.trim(), 'all');
    const items = [
      ...res.memories.slice(0, 3).map((m) => ({
        id: m.id,
        title: `[记忆/${m.category}] ${m.title}`,
        snippet: m.content.slice(0, 90),
        threadId: m.source_thread_id || undefined,
      })),
      ...res.messages.slice(0, 4).map((m) => ({
        id: m.id,
        title: `[原文 #${m.seq}] ${m.thread_title || m.thread_id}`,
        snippet: m.content.slice(0, 90),
        threadId: m.thread_id,
      })),
    ];
    setQuickHits(items);
  };

  return (
    <aside className="telemetry-rail" aria-label="实时协同遥测与快速记忆检索">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 12.5 }}>
          <Activity size={14} color="var(--primary)" />
          实时协同脉动
        </span>
        <span className="mini-chip">{events.length} 事件</span>
      </div>

      {/* Quick Global LCM Grep */}
      <form onSubmit={runQuickSearch} className="sidebar-search">
        <Search size={12} color="var(--fg-muted)" />
        <input
          type="search"
          value={quickQ}
          onChange={(e) => {
            setQuickQ(e.target.value);
            if (!e.target.value.trim()) setQuickHits(null);
          }}
          placeholder="快速检索记忆 / 历史原文…"
          aria-label="快速检索记忆与原始消息"
        />
      </form>

      {quickHits && (
        <div
          style={{
            padding: 8,
            borderRadius: 10,
            background: 'var(--card)',
            border: '1px solid var(--chip-run-bd)',
            boxShadow: 'var(--surface-shadow)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            maxHeight: 220,
            overflowY: 'auto',
          }}
          className="prism-scroll"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--primary)', fontWeight: 600 }}>
            <span>命中 {quickHits.length} 条</span>
            <button
              type="button"
              style={{ background: 'transparent', border: 0, color: 'var(--fg-muted)', fontSize: 11 }}
              onClick={() => setQuickHits(null)}
            >
              关闭
            </button>
          </div>
          {quickHits.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>无匹配记录</div>
          ) : (
            quickHits.map((h) => (
              <button
                key={h.id}
                type="button"
                style={{
                  textAlign: 'left',
                  padding: '6px 7px',
                  borderRadius: 7,
                  border: '1px solid var(--border-1)',
                  background: 'var(--tonal-1)',
                }}
                onClick={() => h.threadId && onSelectThread(h.threadId)}
              >
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fg)' }}>{h.title}</div>
                <div style={{ fontSize: 10.5, color: 'var(--fg-muted)', marginTop: 2 }}>{h.snippet}</div>
              </button>
            ))
          )}
        </div>
      )}

      {/* Real-Time Event Feed */}
      <div className="telemetry-feed prism-scroll">
        {events.map((ev) => {
          const meta = EVENT_META[ev.event_type] || { label: ev.event_type, color: 'var(--fg-muted)' };
          const targetId = ev.target_thread_id || ev.source_thread_id;
          return (
            <div key={ev.id} className="telemetry-item">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 650, color: meta.color }}>
                  {ev.event_type === 'dispatch' ? (
                    <Sparkles size={11} />
                  ) : ev.event_type === 'fold' ? (
                    <GitBranch size={11} />
                  ) : ev.event_type === 'sleep_cycle' ? (
                    <Moon size={11} />
                  ) : ev.event_type === 'lcm_compact' ? (
                    <Layers size={11} />
                  ) : (
                    <Database size={11} />
                  )}
                  {meta.label}
                </span>
                <span style={{ fontSize: 10, color: 'var(--fg-muted)' }} className="mono">
                  {new Date(ev.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
              <div style={{ color: 'var(--fg-secondary)', lineHeight: 1.46 }}>{ev.summary}</div>
              {targetId && (
                <button
                  type="button"
                  style={{
                    alignSelf: 'flex-start',
                    padding: 0,
                    border: 0,
                    background: 'transparent',
                    color: 'var(--primary)',
                    fontSize: 10.5,
                    fontWeight: 550,
                  }}
                  onClick={() => onSelectThread(targetId)}
                >
                  跳转对话 →
                </button>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
};
