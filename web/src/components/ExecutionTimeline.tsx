import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { ExecutionTask } from '../types';
import './execution-timeline.css';

const labels: Record<string, string> = {
  waiting: '等待上游',
  queued: '已排队',
  running: '执行中',
  done: '已完成',
  review: '待复核',
  failed: '执行失败',
  interrupted: '已中断',
  merged: '已并入后续要求',
  cancelled: '已取消',
  withdrawn: '已撤回',
};
const showTime = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

interface Props {
  initialWorkflow?: string;
  onOpen: (threadId: string) => void;
  onNotify: (text: string) => void;
}

export default function ExecutionTimeline({ initialWorkflow, onOpen, onNotify }: Props) {
  const [workflow, setWorkflow] = useState(initialWorkflow);
  const [tasks, setTasks] = useState<ExecutionTask[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<{ attempt: string; action: 'resume' | 'retry' } | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const token = ++generation.current;
    try {
      const result = await api.listExecutions(workflow);
      if (token === generation.current) {
        setTasks(result.tasks);
        setError('');
      }
    } catch (err) {
      if (token === generation.current) setError((err as Error).message);
    }
  }, [workflow]);

  useEffect(() => {
    setTasks(null);
    setConfirm(null);
    void refresh();
    let timer: number | undefined;
    const reload = () => {
      if (timer === undefined)
        timer = window.setTimeout(() => {
          timer = undefined;
          void refresh();
        }, 180);
    };
    window.addEventListener('corda:execution', reload);
    window.addEventListener('focus', reload);
    return () => {
      generation.current++;
      window.clearTimeout(timer);
      window.removeEventListener('corda:execution', reload);
      window.removeEventListener('focus', reload);
    };
  }, [refresh]);

  const act = async (task: ExecutionTask, action: 'retry' | 'resume' | 'acknowledge') => {
    if (busy || (action !== 'acknowledge' && !task.active_attempt_id)) return;
    setBusy(task.id);
    try {
      await api.executionAction(task.id, task.active_attempt_id || task.id, action);
      onNotify(action === 'resume' ? '已请求 Antigravity 从上次会话继续'
        : action === 'retry' ? '重试已启动，保留之前的执行记录' : '已移出待办，任务结果保持不变');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setConfirm(null);
      setBusy('');
      await refresh();
    }
  };
  const titles = new Map(tasks?.map((t) => [t.id, t.title]));
  return (
    <section className="exec-history" aria-label="任务执行时间线">
      <header>
        <strong>{workflow ? '本次流程' : '最近执行'}</strong>
        <span>{tasks ? `${tasks.length} 项` : ''}</span>
        {workflow && (
          <button disabled={!!busy} onClick={() => setWorkflow(undefined)}>
            查看全部
          </button>
        )}
        <button onClick={() => void refresh()}>
          <RefreshCw size={13} /> 刷新
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {!tasks && !error && <p role="status">正在读取执行记录…</p>}
      {tasks?.length === 0 && <p>发送新任务后，这里会记录各阶段的执行过程。</p>}
      {tasks?.map((t) => (
        <article key={t.id} data-state={t.status}>
          <header>
            <b>{labels[t.status] || t.status}</b>
            <strong>{t.title}</strong>
            <time>{showTime(t.updated_at)}</time>
          </header>
          <div className="exec-meta">
            {t.thread_title} · {t.parent_task_id ? '子任务' : '发起任务'} · {t.attempts.length} 次执行
          </div>
          {Object.keys(t.dependencies).length > 0 && (
            <div className="exec-meta">
              依赖{' '}
              {Object.entries(t.dependencies)
                .map(([thread, key]) => (key ? titles.get(key) || key.slice(0, 13) : thread))
                .join('、')}
            </div>
          )}
          {!t.attempts.length && t.note && <p>{t.note}</p>}
          <ol>
            {t.attempts.map((a) => (
              <li key={a.id} data-state={a.status}>
                <div>
                  第 {a.attempt_no} 次 · {labels[a.status] || a.status} · {a.provider} / {a.model} · {a.host}
                </div>
                <time>
                  {showTime(a.started_at)}
                  {a.finished_at &&
                    ` · ${((Date.parse(a.finished_at) - Date.parse(a.started_at)) / 1000).toFixed(1)} 秒`}
                </time>
                {a.result_message_id && (
                  <span title={a.result_message_id}> · 成果 {a.result_message_id.slice(-8)}</span>
                )}
                {a.detail && <p>{a.detail}</p>}
              </li>
            ))}
          </ol>
          <footer>
            <button onClick={() => onOpen(t.thread_id)}>打开对话</button>
            {!workflow && (
              <button disabled={!!busy} onClick={() => setWorkflow(t.workflow_id)}>
                查看流程
              </button>
            )}
            {!t.acknowledged_at && ['failed', 'review', 'interrupted'].includes(t.status) && (
              <button disabled={!!busy} onClick={() => void act(t, 'acknowledge')}>
                标为已阅
              </button>
            )}
            {t.can_retry && t.active_attempt_id && confirm?.attempt !== t.active_attempt_id && (
              <>
                {t.can_resume && (
                  <button disabled={!!busy} onClick={() => setConfirm({ attempt: t.active_attempt_id!, action: 'resume' })}>
                    继续上次会话
                  </button>
                )}
                <button disabled={!!busy} onClick={() => setConfirm({ attempt: t.active_attempt_id!, action: 'retry' })}>
                  {t.can_resume ? '从头重试' : '重试'}
                </button>
              </>
            )}
          </footer>
          {t.can_retry && confirm && confirm.attempt === t.active_attempt_id && (
            <div className="exec-confirm">
              <p>{confirm.action === 'resume'
                ? '将使用原 Antigravity 会话和模型，先核对已有文件和检索结果，再继续未完成的工作。可能消耗模型额度，成功后会按原流程启动下游。'
                : '会在原对话重新发送这条请求。请先核对文件、远端作业和已完成的操作，避免重复执行。'}</p>
              <footer>
                <button disabled={!!busy} onClick={() => setConfirm(null)}>
                  取消
                </button>
                <button disabled={!!busy || (confirm.action === 'resume' && !t.can_resume)}
                  onClick={() => void act(t, confirm.action)}>
                  {busy ? '提交中…' : confirm.action === 'resume' ? '确认继续' : '确认重试'}
                </button>
              </footer>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
