// Workflow IDs group a root turn and its children. The existing streaming run_id
// identifies one attempt. A retry keeps the same task, but always gets a new run_id.
import { validAgySession } from './agy-progress.mjs';
import { randomUUID } from 'node:crypto';
import { getDb } from './db.mjs';
import { atomicWrite, broadcastEvent, safeJson } from './events.mjs';
import { redactSecrets } from './tokenizer.mjs';

const iso = () => new Date().toISOString();
const retryable = ['review', 'failed', 'interrupted'];
const changed = (taskId, status) => {
  broadcastEvent('execution_changed', { task_id: taskId, status });
  if (retryable.includes(status) || status === 'done' || status === 'cancelled') {
    broadcastEvent('needs_you_changed', { reason: 'execution', task_id: taskId });
  }
};

export function planTask(thread, { parent = null, dependencies = {}, status = 'queued', title } = {}) {
  return atomicWrite((db) => {
    const now = iso();
    const task = { id: 'task_' + randomUUID(), workflow_id: parent?.workflow_id || 'flow_' + randomUUID() };
    if (!parent) db.prepare('INSERT INTO execution_runs VALUES (?,?)').run(task.workflow_id, now);
    db.prepare(
      `INSERT INTO execution_tasks
      (id,workflow_id,parent_task_id,thread_id,title,dependencies_json,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run(
      task.id,
      task.workflow_id,
      parent?.id || null,
      thread.id,
      redactSecrets(title || thread.title).slice(0, 120),
      JSON.stringify(dependencies),
      status,
      now,
      now,
    );
    changed(task.id, status);
    return task;
  });
}

export function getTask(id) {
  return getDb().prepare('SELECT * FROM execution_tasks WHERE id=?').get(id);
}

export function lastTask(threadId) {
  return getDb()
    .prepare('SELECT * FROM execution_tasks WHERE thread_id=? ORDER BY rowid DESC LIMIT 1')
    .get(threadId);
}

export function settlePending(taskId, mergedInto = null) {
  if (!taskId) return;
  const status = mergedInto ? 'merged' : 'cancelled';
  const info = getDb()
    .prepare(
      `UPDATE execution_tasks SET status=?,merged_into=?,updated_at=?
    WHERE id=? AND status IN ('queued','waiting')`,
    )
    .run(status, mergedInto, iso(), taskId);
  if (info.changes) changed(taskId, status);
}

// Call inside the same synchronous transaction that records the user's message.
export function beginAttempt({
  thread,
  taskId,
  attemptId,
  inputId,
  options,
  provider,
  model,
  retryOf,
  continuation,
  title,
}) {
  const db = getDb();
  const task = taskId ? getTask(taskId) : planTask(thread, { title });
  if (!task || (task.thread_id && task.thread_id !== thread.id)) throw new Error('该任务与对话不匹配');
  if (continuation) {
    if (task.active_attempt_id !== attemptId || task.status !== 'running') throw new Error('已过期的执行');
    return task;
  }
  if (retryOf) {
    if (retryOf !== task.active_attempt_id || !retryable.includes(task.status)) throw new Error('重试已失效');
  } else if (task.status && !['queued', 'waiting'].includes(task.status)) {
    throw new Error('该任务已经启动或结束');
  }
  const now = iso();
  db.prepare(
    `INSERT INTO execution_attempts
    (id,task_id,attempt_no,input_message_id,provider,model,host,cwd,options_json,status,started_at)
    VALUES (?,?,(SELECT COALESCE(MAX(attempt_no),0)+1 FROM execution_attempts WHERE task_id=?),
            ?,?,?,?,?,?,'running',?)`,
  ).run(
    attemptId,
    task.id,
    task.id,
    inputId,
    provider,
    model,
    thread.target_host || 'local',
    thread.working_dir || '',
    JSON.stringify(options),
    now,
  );
  db.prepare(
    "UPDATE execution_tasks SET active_attempt_id=?,acknowledged_at=NULL,status='running',updated_at=? WHERE id=?",
  ).run(attemptId, now, task.id);
  changed(task.id, 'running');
  if (retryOf) broadcastEvent('needs_you_changed', { reason: 'retry' });
  return task;
}

export function finishAttempt(
  attemptId,
  status,
  { messageId = null, detail = '', provider, model, mergedInto = null, agySession = null } = {},
) {
  return atomicWrite((db) => {
    const now = iso();
    const row = db
      .prepare(
        `UPDATE execution_tasks SET status=?,updated_at=?,merged_into=?
      WHERE active_attempt_id=? AND status='running' RETURNING id`,
      )
      .get(status, now, mergedInto, attemptId);
    if (!row) return false;
    db.prepare(
      `UPDATE execution_attempts SET result_message_id=?,status=?,detail=?,finished_at=?,
        provider=COALESCE(?,provider),model=COALESCE(?,model)
        WHERE id=? AND status='running'`,
    ).run(
      messageId,
      status,
      redactSecrets(detail).slice(0, 480),
      now,
      provider ?? null,
      model ?? null,
      attemptId,
    );
    if (status === 'failed' && validAgySession(agySession)) {
      db.prepare(`UPDATE execution_attempts SET options_json=json_set(options_json,'$.agyResumeId',?)
        WHERE id=? AND provider='antigravity' AND host='local' AND status='failed'`).run(agySession, attemptId);
    }
    changed(row.id, status);
    return true;
  });
}

// Never replay a command whose launch could not be confirmed.
export function interruptPending(taskId, reason) {
  if (!taskId) return;
  const row = getDb()
    .prepare(
      `UPDATE execution_tasks SET status='interrupted',updated_at=?,note=?
    WHERE id=? AND status IN ('queued','waiting') RETURNING id`,
    )
    .get(iso(), redactSecrets(reason).slice(0, 480), taskId);
  if (row) changed(row.id, 'interrupted');
}

export function recoverAttempts(live) {
  const db = getDb();
  const queued = new Set(
    db
      .prepare(
        "SELECT json_extract(options_json,'$.taskId') AS id FROM pending_turns WHERE json_valid(options_json)",
      )
      .all()
      .map((r) => r.id),
  );
  for (const row of db
    .prepare(
      `SELECT e.id,e.status,t.handoff_payload_json FROM execution_tasks e
     JOIN threads t ON t.id=e.thread_id WHERE e.status IN ('queued','waiting')`,
    )
    .all()) {
    if (queued.has(row.id)) continue;
    const pending = safeJson(row.handoff_payload_json, {});
    if (row.status === 'waiting' && pending.task_id === row.id && pending.pending_prompt) continue;
    interruptPending(row.id, '任务在启动前中断，请打开对话核对派发记录');
  }
  for (const row of db.prepare("SELECT id FROM execution_attempts WHERE status='running'").all()) {
    if (!live.has(row.id))
      finishAttempt(row.id, 'interrupted', { detail: '运行中断，核对已有产出后再决定是否重试' });
  }
}

export function withdrawExecutions(db, threadId, afterSeq) {
  // Invalidate before the message foreign keys are nulled during a rewind.
  const affected = db
    .prepare(
      `WITH withdrawn AS (SELECT id FROM messages WHERE thread_id=? AND seq>?)
    UPDATE execution_attempts SET status='withdrawn', detail='', options_json='{}'
    WHERE input_message_id IN (SELECT id FROM withdrawn) OR result_message_id IN (SELECT id FROM withdrawn)
    RETURNING id, task_id`,
    )
    .all(threadId, afterSeq);
  const mark = db.prepare(`UPDATE execution_tasks SET status='withdrawn',title='已撤回的请求',updated_at=?
    WHERE id=? AND active_attempt_id=?`);
  for (const a of affected) mark.run(iso(), a.task_id, a.id);
  if (affected.length) {
    broadcastEvent('execution_changed', { thread_id: threadId });
    broadcastEvent('needs_you_changed', { reason: 'rewind' });
  }
}

// A completed sibling in the same conversation cannot satisfy a pinned dependency.
export function completedSource(taskId, threadId) {
  const db = getDb();
  const visited = new Set();
  while (taskId && !visited.has(taskId)) {
    visited.add(taskId);
    const task = getTask(taskId);
    if (!task || task.thread_id !== threadId) return null;
    if (task.status === 'merged') {
      taskId = task.merged_into;
      continue;
    }
    if (task.status !== 'done') return null;
    return (
      db
        .prepare(
          `SELECT a.result_message_id FROM execution_attempts a
      JOIN messages m ON m.id=a.result_message_id
      WHERE a.id=? AND a.status='done' AND m.thread_id=? AND m.role='assistant'`,
        )
        .get(task.active_attempt_id, threadId)?.result_message_id || null
    );
  }
  return null;
}

export function acknowledgeExecution(taskId, expectedId) {
  const row = getDb()
    .prepare(
      `UPDATE execution_tasks SET acknowledged_at=?
    WHERE id=? AND COALESCE(active_attempt_id,id)=? AND status IN ('review','interrupted','failed')
    AND acknowledged_at IS NULL RETURNING status`,
    )
    .get(iso(), taskId, expectedId);
  if (!row) throw new Error('待办已处理或任务已更新');
  changed(taskId, row.status);
}

// Never accept an external conversation id from the browser. Only the latest
// failed attempt can supply its own recovery handle, and only on its original host.
function resumable(row, id) {
  return row.status === 'failed' && row.provider === 'antigravity' && row.host === 'local'
    && row.current_provider === row.provider && row.current_model === row.model && validAgySession(id);
}

export function getRetry(taskId, expectedId, { resume = false } = {}) {
  const db = getDb();
  const task = getTask(taskId);
  if (!task || !retryable.includes(task.status) || !expectedId || task.active_attempt_id !== expectedId)
    throw new Error('任务状态已改变，请刷新执行记录');
  const row = db
    .prepare(
      `SELECT a.*,m.content,t.provider AS current_provider,t.model AS current_model
    FROM execution_attempts a JOIN messages m ON m.id=a.input_message_id
    JOIN threads t ON t.id=m.thread_id WHERE a.id=? AND a.task_id=? AND m.role='user' AND m.thread_id=?
    AND t.status!='archived' AND a.host=t.target_host AND a.cwd=t.working_dir`,
    )
    .get(expectedId, task.id, task.thread_id);
  if (db.prepare('SELECT 1 FROM execution_tasks WHERE parent_task_id=? LIMIT 1').get(taskId)) {
    throw new Error('已有子任务，请单独核对并重试失败的阶段');
  }
  if (!row || lastTask(task.thread_id)?.id !== task.id)
    throw new Error('原请求已撤回、工作区已变更或对话已有新任务，请打开对话核对');
  const { agyResumeId, ...options } = JSON.parse(row.options_json);
  if (resume && !resumable(row, agyResumeId)) throw new Error('原会话不可继续，或模型已改变。请核对执行记录');
  if (resume) {
    options.providerOverride = row.provider;
    options.modelOverride = row.model;
  }
  return { threadId: task.thread_id, content: row.content, inputId: row.input_message_id, options,
    resumeSessionId: resume ? agyResumeId : null };
}

export function listExecutions({ threadId = null, workflowId = null, limit = 50, attention = false } = {}) {
  const db = getDb();
  const filters = ["t.status != 'archived'"];
  const args = [];
  if (threadId) {
    filters.push('e.thread_id=?');
    args.push(threadId);
  }
  if (workflowId) {
    filters.push('e.workflow_id=?');
    args.push(workflowId);
  }
  if (attention) filters.push("e.acknowledged_at IS NULL AND e.status IN ('review','failed','interrupted')");
  const rows = db
    .prepare(
      `SELECT e.*,t.title AS thread_title,t.status AS thread_status,
    COALESCE(a.detail,e.note) AS detail, a.input_message_id, a.result_message_id,
    a.provider AS attempt_provider,a.host AS attempt_host,a.model AS attempt_model,
    t.provider AS current_provider,t.model AS current_model,
    CASE WHEN e.status='failed' AND json_valid(a.options_json) THEN json_extract(a.options_json,'$.agyResumeId') END AS resume_id,
    CASE WHEN a.input_message_id IS NOT NULL AND e.status IN ('review','failed','interrupted')
      AND NOT EXISTS (SELECT 1 FROM execution_tasks child WHERE child.parent_task_id=e.id)
      AND a.cwd=t.working_dir AND a.host=t.target_host AND NOT EXISTS
      (SELECT 1 FROM execution_tasks newer WHERE newer.thread_id=e.thread_id AND newer.rowid>e.rowid)
      THEN 1 ELSE 0 END AS can_retry
    FROM execution_tasks e JOIN threads t ON t.id=e.thread_id
    LEFT JOIN execution_attempts a ON a.id=e.active_attempt_id
    WHERE ${filters.join(' AND ')} ORDER BY e.updated_at DESC, e.rowid DESC LIMIT ?`,
    )
    .all(...args, Math.min(200, Math.max(1, Math.trunc(Number(limit) || 50))));
  const history = db.prepare(`SELECT id,attempt_no,provider,model,host,status,detail,started_at,finished_at,
    input_message_id,result_message_id FROM execution_attempts WHERE task_id=? ORDER BY attempt_no DESC`);
  return rows.map(({ dependencies_json, resume_id, attempt_provider, attempt_host, attempt_model,
    current_provider, current_model, ...row }) => ({
    can_resume: Boolean(row.can_retry) && resumable({ status: row.status, provider: attempt_provider,
      host: attempt_host, model: attempt_model, current_provider, current_model }, resume_id),
    ...row,
    can_retry: Boolean(row.can_retry),
    dependencies: JSON.parse(dependencies_json),
    attempts: attention ? undefined : history.all(row.id),
  }));
}
