import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Database,
  FolderDown,
  MessageSquare,
  Moon,
  Network,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Wrench,
} from 'lucide-react';
import type { MemoryItem, ThreadItem } from '../types';

export interface CommandAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  threads: ThreadItem[];
  memories: MemoryItem[];
  onClose: () => void;
  onSelectThread: (id: string) => void;
  onSwitchTab: (tab: 'chat' | 'board' | 'memory' | 'skills') => void;
  onNewSubThread: () => void;
  onImportConversations?: () => void;
  onRunSleepCycle: () => void;
  onOpenSettings: () => void;
  onApplyPreset: (mode: 'light' | 'dark', palette: 'obsidian' | 'warm') => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  threads,
  memories,
  onClose,
  onSelectThread,
  onSwitchTab,
  onNewSubThread,
  onImportConversations,
  onRunSleepCycle,
  onOpenSettings,
  onApplyPreset,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setQuery('');
      setActiveIdx(0);
      dlg.showModal();
      setTimeout(() => inputRef.current?.focus(), 20);
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const actions = useMemo<CommandAction[]>(() => {
    const list: CommandAction[] = [
      {
        id: 'act:new-sub',
        group: '快捷动作',
        label: '新建分类子对话并安排任务',
        hint: 'Sub-Thread',
        icon: <Plus size={14} color="var(--primary)" />,
        run: () => onNewSubThread(),
      },
      ...(onImportConversations
        ? [
            {
              id: 'act:import-agents',
              group: '快捷动作',
              label: '导入其他 Agent 对话（Antigravity / Codex / Claude Code / Cursor / 文件）',
              hint: 'Import',
              icon: <FolderDown size={14} color="var(--primary)" />,
              run: () => onImportConversations(),
            },
          ]
        : []),
      {
        id: 'act:board',
        group: '工作视图',
        label: '切换到实时协作看板（星图拓扑 & 分类看板）',
        hint: 'Board',
        icon: <Network size={14} color="var(--prism-sky)" />,
        run: () => onSwitchTab('board'),
      },
      {
        id: 'act:memory',
        group: '工作视图',
        label: '打开记忆中枢 & Lossless-Claw 无损 DAG',
        hint: 'Memory',
        icon: <Database size={14} color="var(--prism-iris)" />,
        run: () => onSwitchTab('memory'),
      },
      {
        id: 'act:skills',
        group: '工作视图',
        label: '打开本机技能库（Codex + Antigravity Skills Hub）',
        hint: 'Skills',
        icon: <Wrench size={14} color="var(--prism-emerald)" />,
        run: () => onSwitchTab('skills'),
      },
      {
        id: 'act:sleep',
        group: '快捷动作',
        label: '立即执行 Letta Sleep-Time 后台记忆与分类整理',
        hint: 'Sleep-Time',
        icon: <Moon size={14} color="var(--prism-iris)" />,
        run: () => onRunSleepCycle(),
      },
      {
        id: 'theme:crystal',
        group: '黑曜石棱镜主题',
        label: '切换主题：晶曜浅色 (Daylight Crystal · 黑曜石浅色)',
        hint: 'Light',
        icon: <Sun size={14} color="#2563EB" />,
        run: () => onApplyPreset('light', 'obsidian'),
      },
      {
        id: 'theme:alabaster',
        group: '黑曜石棱镜主题',
        label: '切换主题：暖雪花石 (Warm Alabaster · 暖浅色)',
        hint: 'Light',
        icon: <Sun size={14} color="#C25934" />,
        run: () => onApplyPreset('light', 'warm'),
      },
      {
        id: 'theme:obsidian',
        group: '黑曜石棱镜主题',
        label: '切换主题：黑曜石深色 (Obsidian Dark)',
        hint: 'Dark',
        icon: <Moon size={14} color="#669DF6" />,
        run: () => onApplyPreset('dark', 'obsidian'),
      },
      {
        id: 'theme:charcoal',
        group: '黑曜石棱镜主题',
        label: '切换主题：暖炭黑 (Warm Charcoal)',
        hint: 'Dark',
        icon: <Moon size={14} color="#D97757" />,
        run: () => onApplyPreset('dark', 'warm'),
      },
      {
        id: 'act:settings',
        group: '快捷动作',
        label: '打开模型合规接入与主题外观设置',
        hint: 'Settings',
        icon: <Settings size={14} color="var(--fg-muted)" />,
        run: () => onOpenSettings(),
      },
    ];

    for (const t of threads) {
      list.push({
        id: `thread:${t.id}`,
        group: t.kind === 'main' ? '永续主控' : '分类子对话',
        label: t.title,
        hint: `${t.category} · ${t.provider.toUpperCase()}`,
        icon: t.kind === 'main' ? <Sparkles size={14} color="var(--primary)" /> : <MessageSquare size={14} color="var(--fg-muted)" />,
        run: () => onSelectThread(t.id),
      });
    }

    for (const m of memories.filter((x) => x.status === 'active').slice(0, 20)) {
      list.push({
        id: `mem:${m.id}`,
        group: '共享记忆库',
        label: m.title,
        hint: m.category,
        icon: <Database size={14} color="var(--prism-iris)" />,
        run: () => onSwitchTab('memory'),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 14);
    return list
      .filter((item) => item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q) || (item.hint || '').toLowerCase().includes(q))
      .slice(0, 16);
  }, [threads, memories, query, onApplyPreset, onImportConversations, onNewSubThread, onOpenSettings, onRunSleepCycle, onSelectThread, onSwitchTab]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const execute = (item?: CommandAction) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <dialog
      ref={dialogRef}
      className="prism-dialog is-cmd-palette"
      aria-label="全局命令与记忆跳转面板"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '12px 15px', borderBottom: '1px solid var(--border-1)' }}>
        <Search size={15} color="var(--primary)" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((i) => (actions.length ? (i + 1) % actions.length : 0));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((i) => (actions.length ? (i - 1 + actions.length) % actions.length : 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              execute(actions[activeIdx]);
            }
          }}
          placeholder="搜索对话、共享记忆、切换深浅色主题或执行快捷动作…"
          style={{
            flex: 1,
            border: 0,
            outline: 'none',
            background: 'transparent',
            fontSize: 13.5,
            color: 'var(--fg)',
          }}
        />
        <span className="kbd-hint">ESC</span>
      </div>

      <div className="prism-scroll" style={{ padding: 8, maxHeight: 400, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
        {actions.length === 0 ? (
          <div className="empty-state" style={{ padding: 20 }}>
            未匹配到相关命令或记忆条目
          </div>
        ) : (
          actions.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`cmd-item ${idx === activeIdx ? 'is-active' : ''}`}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => execute(item)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                {item.icon}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span className="mini-chip" style={{ fontSize: 10 }}>
                  {item.group}
                </span>
                {item.hint && <span className="kbd-hint">{item.hint}</span>}
              </span>
            </button>
          ))
        )}
      </div>
    </dialog>
  );
};
