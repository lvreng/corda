import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CornerDownLeft, Plus, Terminal, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { PtySessionItem } from '../types';

interface InteractivePtyPanelProps {
  sessions: PtySessionItem[];
  scrollbackMap: Record<string, string>;
  defaultThreadId?: string;
  defaultCwd?: string;
  onRefreshSessions: () => Promise<void>;
  onSeedScrollback: (ptyId: string, text: string) => void;
  onNotify?: (msg: string) => void;
}

function stripAnsiForDisplay(raw: string): string {
  // Preserve newlines/tabs while stripping CSI/OSC escape codes for crisp terminal rendering
  return String(raw || '')
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '');
}

export const InteractivePtyPanel: React.FC<InteractivePtyPanelProps> = ({
  sessions,
  scrollbackMap,
  defaultThreadId = 'main',
  defaultCwd,
  onRefreshSessions,
  onSeedScrollback,
  onNotify,
}) => {
  const [selectedId, setSelectedId] = useState<string>('');
  const [stdinLine, setStdinLine] = useState('');
  const [spawnCmd, setSpawnCmd] = useState('');
  const [spawning, setSpawning] = useState(false);
  const outRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!selectedId && sessions.length > 0) {
      setSelectedId(sessions[0].id);
    } else if (selectedId && !sessions.some((s) => s.id === selectedId)) {
      setSelectedId(sessions[0]?.id || '');
    }
  }, [sessions, selectedId]);

  // Fetch full 64KB scrollback when attaching/switching to a session
  useEffect(() => {
    if (!selectedId) return;
    api
      .getPtySession(selectedId)
      .then((res) => {
        if (res.session?.scrollback != null) {
          onSeedScrollback(selectedId, res.session.scrollback);
        }
      })
      .catch(() => {});
  }, [selectedId, onSeedScrollback]);

  const activeSession = sessions.find((s) => s.id === selectedId) || null;
  const rawBuffer = activeSession
    ? scrollbackMap[activeSession.id] ?? activeSession.scrollback ?? activeSession.tail ?? ''
    : '';
  const cleanBuffer = stripAnsiForDisplay(rawBuffer);

  useEffect(() => {
    if (outRef.current) {
      outRef.current.scrollTop = outRef.current.scrollHeight;
    }
  }, [cleanBuffer]);

  const handleSpawn = async (command = '') => {
    if (spawning) return;
    setSpawning(true);
    try {
      const { session } = await api.createPtySession({
        thread_id: defaultThreadId,
        title: command ? command.slice(0, 36) : '交互式 Bash PTY',
        command,
        cwd: defaultCwd,
        cols: 100,
        rows: 26,
      });
      setSpawnCmd('');
      onSeedScrollback(session.id, session.scrollback || '');
      await onRefreshSessions();
      setSelectedId(session.id);
      onNotify?.(`已启动可重连 PTY 会话：${session.title}`);
    } catch (err) {
      onNotify?.(`启动 PTY 失败：${(err as Error).message}`);
    } finally {
      setSpawning(false);
    }
  };

  const handleSendInput = async (rawData: string) => {
    if (!activeSession) return;
    try {
      await api.writePtyInput(activeSession.id, rawData);
    } catch (err) {
      onNotify?.(`写入 PTY 失败：${(err as Error).message}`);
    }
  };

  const handleCloseSession = async (id: string) => {
    await api.closePtySession(id);
    await onRefreshSessions();
    if (selectedId === id) setSelectedId('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 220, gap: 6 }}>
      {/* Session Selector & Spawn Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          padding: '6px 8px 0',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1, overflowX: 'auto', minWidth: 120 }}>
          {sessions.map((s) => {
            const selected = s.id === selectedId;
            return (
              <button
                key={s.id}
                type="button"
                className="yolo-term-btn"
                style={{
                  background: selected ? 'rgba(92,141,255,0.22)' : undefined,
                  borderColor:
                    s.status === 'needs_input'
                      ? '#f59e0b'
                      : selected
                        ? 'rgba(124,160,255,0.65)'
                        : undefined,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  whiteSpace: 'nowrap',
                }}
                onClick={() => setSelectedId(s.id)}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background:
                      s.status === 'needs_input'
                        ? '#f59e0b'
                        : s.status === 'exited'
                          ? '#64748b'
                          : '#34d399',
                  }}
                />
                <span>{s.title}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="yolo-term-btn"
          disabled={spawning}
          onClick={() => handleSpawn(spawnCmd.trim())}
          title="启动新的可重连交互式 POSIX PTY 终端"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
        >
          <Plus size={11} />
          新建 PTY
        </button>
        {activeSession && (
          <button
            type="button"
            className="yolo-term-btn"
            onClick={() => handleCloseSession(activeSession.id)}
            title="关闭当前 PTY 会话"
          >
            <Trash2 size={11} />
          </button>
        )}
      </div>

      {/* Needs-Input Quick Banner */}
      {activeSession?.status === 'needs_input' && (
        <div
          style={{
            margin: '0 8px',
            padding: '5px 9px',
            borderRadius: 7,
            background: 'rgba(245, 158, 11, 0.16)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#fcd34d',
            fontSize: 11,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <AlertCircle size={12} />
            等待人工确认：{activeSession.last_prompt_line || '请输入响应'}
          </span>
          <div style={{ display: 'inline-flex', gap: 4 }}>
            <button type="button" className="yolo-term-btn" onClick={() => handleSendInput('y\n')}>
              发送 y
            </button>
            <button type="button" className="yolo-term-btn" onClick={() => handleSendInput('n\n')}>
              发送 n
            </button>
            <button type="button" className="yolo-term-btn" onClick={() => handleSendInput('\n')}>
              回车
            </button>
          </div>
        </div>
      )}

      {/* Scrollback Display */}
      {!activeSession ? (
        <div className="yolo-term-body prism-scroll" style={{ padding: 12 }}>
          <div className="yolo-term-welcome">
            <div className="yolo-term-line is-dim">
              <Terminal size={12} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 5 }} />
              Corda 2.0 持久交互式 PTY Host（支持 64KB 滚动缓冲热重连、Ctrl+C、交互式确认检测）
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              <button type="button" className="yolo-term-quick-chip" onClick={() => handleSpawn('')}>
                + 启动交互式 Bash
              </button>
              <button type="button" className="yolo-term-quick-chip" onClick={() => handleSpawn('htop || top -b -n 1')}>
                + 系统负载监控
              </button>
              <button type="button" className="yolo-term-quick-chip" onClick={() => handleSpawn('git status -sb && bash')}>
                + Git 状态会话
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <pre
            ref={outRef}
            className="yolo-term-body prism-scroll"
            style={{
              margin: 0,
              padding: '8px 10px',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: 11.5,
              lineHeight: 1.45,
              color: '#dbe7ff',
              flex: 1,
            }}
          >
            {cleanBuffer || `# PTY ${activeSession.id} (${activeSession.status}) · 等待输出…`}
          </pre>

          <form
            className="yolo-term-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              handleSendInput(`${stdinLine}\n`);
              setStdinLine('');
            }}
          >
            <span className="yolo-term-prompt">PTY&gt;</span>
            <input
              type="text"
              className="yolo-term-input"
              value={stdinLine}
              onChange={(e) => setStdinLine(e.target.value)}
              placeholder={activeSession.status === 'exited' ? '会话已结束' : '输入交互指令或密码/确认后回车…'}
              disabled={activeSession.status === 'exited'}
            />
            <button
              type="button"
              className="yolo-term-btn"
              onClick={() => handleSendInput('\x03')}
              disabled={activeSession.status === 'exited'}
              title="发送 Ctrl+C 中断当前前台进程"
            >
              ^C
            </button>
            <button
              type="submit"
              className="yolo-term-run-btn"
              disabled={activeSession.status === 'exited'}
              title="发送回车"
            >
              <CornerDownLeft size={12} />
            </button>
          </form>
        </>
      )}
    </div>
  );
};
