/**
 * Corda 2.0 Scheduled Automations & Event Triggers Engine (Cron / Interval / Webhook).
 * Inspired by Orca Bots Schedules & OpenClaw Heartbeat Cron.
 * - Zero external dependencies: includes a clean standard 5-field Cron parser.
 * - Runs inside `cordad` so scheduled prompts execute even when the Electron shell is closed,
 *   dispatching into categorized sub-threads and pushing deliverables to Desktop & Mobile PWA.
 */

import crypto from 'node:crypto';
import { getDb } from './db.mjs';
import { broadcastEvent, recordCollabEvent } from './events.mjs';
import { createSubThread, getThread } from './memory-engine.mjs';

let timerHandle = null;
let dispatchCallback = null;
const activeAutoRuns = new Set();

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function matchCronField(expr, value, min, max) {
  const s = String(expr || '*').trim();
  if (s === '*') return true;
  const parts = s.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('*/')) {
      const step = Number(trimmed.slice(2));
      if (Number.isInteger(step) && step > 0 && (value - min) % step === 0) return true;
      continue;
    }
    const stepSplit = trimmed.split('/');
    const base = stepSplit[0];
    const step = stepSplit[1] ? Number(stepSplit[1]) : 1;
    if (!Number.isInteger(step) || step <= 0) continue;

    if (base === '*') {
      if ((value - min) % step === 0) return true;
    } else if (base.includes('-')) {
      const [aStr, bStr] = base.split('-');
      const a = Math.max(min, Number(aStr));
      const b = Math.min(max, Number(bStr));
      if (Number.isInteger(a) && Number.isInteger(b) && value >= a && value <= b && (value - a) % step === 0) {
        return true;
      }
    } else {
      const exact = Number(base);
      if (Number.isInteger(exact) && value === exact) return true;
    }
  }
  return false;
}

/**
 * Standard 5-field Cron matcher: `minute hour dayOfMonth month dayOfWeek` (0=Sun..6=Sat).
 */
export function matchesCronExpression(cronExpr, date = new Date()) {
  const fields = String(cronExpr || '').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = fields;
  return (
    matchCronField(minF, date.getMinutes(), 0, 59) &&
    matchCronField(hourF, date.getHours(), 0, 23) &&
    matchCronField(domF, date.getDate(), 1, 31) &&
    matchCronField(monF, date.getMonth() + 1, 1, 12) &&
    matchCronField(dowF, date.getDay(), 0, 6)
  );
}

export function computeNextRunIso(auto, fromDate = new Date()) {
  if (!auto || !auto.enabled) return null;
  if (auto.trigger_type === 'webhook') return null;
  if (auto.trigger_type === 'interval') {
    const mins = Math.max(1, Number(auto.interval_minutes) || 60);
    return new Date(fromDate.getTime() + mins * 60000).toISOString();
  }
  // Check calendar dates first. Even a leap-day/weekday combination may be
  // decades away. Preserve the existing day-of-month AND weekday convention.
  const fields = String(auto.schedule_expr || '').trim().split(/\s+/);
  if (fields.length !== 5 || !Number.isFinite(fromDate.getTime())) return null;
  const slots = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]].map(([min, max], i) => {
    const values = new Set();
    for (let n = min; n <= max; n++) if (matchCronField(fields[i], n, min, max)) values.add(n);
    return values;
  });
  if (slots.some(set => !set.size)) return null;
  const [minutes, hours, days, months, weekdays] = slots;
  const day = new Date(fromDate);
  day.setHours(12, 0, 0, 0);
  // A full Gregorian cycle covers every possible weekday/date pairing.
  for (let i = 0; i < 146097; i++, day.setDate(day.getDate() + 1)) {
    if (!months.has(day.getMonth() + 1) || !days.has(day.getDate()) || !weekdays.has(day.getDay())) continue;
    for (const h of hours) {
      if (!i && h < fromDate.getHours()) continue;
      for (const m of minutes) {
        if (!i && h === fromDate.getHours() && m <= fromDate.getMinutes()) continue;
        const next = new Date(day);
        next.setHours(h, m, 0, 0);
        if (next.getHours() === h && next.getMinutes() === m && next > fromDate) return next.toISOString();
      }
    }
  }
  return null;
}

function mapAutomationRow(row) {
  if (!row) return null;
  return {
    ...row,
    enabled: Boolean(row.enabled),
  };
}

export function listAutomations() {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM automations ORDER BY enabled DESC, updated_at DESC`)
    .all()
    .map(mapAutomationRow);
}

export function getAutomation(id) {
  const db = getDb();
  return mapAutomationRow(db.prepare(`SELECT * FROM automations WHERE id = ?`).get(id));
}

export function createAutomation(input = {}) {
  const name = String(input.name || '').trim();
  const prompt = String(input.prompt || '').trim();
  if (!name) throw new Error('自动化任务名称不能为空');
  if (!prompt) throw new Error('自动化任务提示词不能为空');

  const triggerType = ['cron', 'interval', 'webhook'].includes(input.trigger_type) ? input.trigger_type : 'cron';
  const scheduleExpr = String(input.schedule_expr || '0 9 * * *').trim();
  if (triggerType === 'cron' && scheduleExpr.split(/\s+/).length !== 5) {
    throw new Error('Cron 表达式需为标准 5 段格式，例如 "0 9 * * *"');
  }
  const intervalMinutes = Math.max(1, Math.min(10080, Number(input.interval_minutes) || 60));
  const enabled = input.enabled !== false;
  const now = new Date();
  const nowIso = now.toISOString();
  const id = makeId('auto');
  const webhookSecret = triggerType === 'webhook' ? `wh_${crypto.randomBytes(12).toString('hex')}` : '';

  const nextRun = computeNextRunIso(
    { enabled, trigger_type: triggerType, schedule_expr: scheduleExpr, interval_minutes: intervalMinutes },
    now
  );

  if (enabled && !nextRun && triggerType === 'cron') throw new Error('Cron 无有效的下一次执行时间');
  const db = getDb();
  db.prepare(`
    INSERT INTO automations (
      id, name, description, enabled, trigger_type, schedule_expr, interval_minutes, webhook_secret,
      target_category, target_thread_id, target_host, prompt, provider, model,
      last_run_at, next_run_at, run_count, last_status, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, 'idle', '', ?, ?)
  `).run(
    id,
    name.slice(0, 120),
    String(input.description || '').slice(0, 400),
    enabled ? 1 : 0,
    triggerType,
    scheduleExpr,
    intervalMinutes,
    webhookSecret,
    String(input.target_category || 'research').trim() || 'research',
    String(input.target_thread_id || '').trim(),
    String(input.target_host || 'local').trim() || 'local',
    prompt.slice(0, 8000),
    String(input.provider || '').trim(),
    String(input.model || '').trim(),
    nextRun,
    nowIso,
    nowIso
  );

  const created = getAutomation(id);
  broadcastEvent('automations_changed', { action: 'created', automation: created });
  return created;
}

export function updateAutomation(id, patch = {}) {
  const existing = getAutomation(id);
  if (!existing) return null;

  const next = {
    name: patch.name !== undefined ? String(patch.name).trim() || existing.name : existing.name,
    description: patch.description !== undefined ? String(patch.description) : existing.description,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
    trigger_type: ['cron', 'interval', 'webhook'].includes(patch.trigger_type) ? patch.trigger_type : existing.trigger_type,
    schedule_expr: patch.schedule_expr !== undefined ? String(patch.schedule_expr).trim() : existing.schedule_expr,
    interval_minutes: patch.interval_minutes !== undefined ? Math.max(1, Number(patch.interval_minutes) || 60) : existing.interval_minutes,
    target_category: patch.target_category !== undefined ? String(patch.target_category).trim() : existing.target_category,
    target_thread_id: patch.target_thread_id !== undefined ? String(patch.target_thread_id).trim() : existing.target_thread_id,
    target_host: patch.target_host !== undefined ? String(patch.target_host).trim() || 'local' : existing.target_host,
    prompt: patch.prompt !== undefined ? String(patch.prompt).trim() || existing.prompt : existing.prompt,
    provider: patch.provider !== undefined ? String(patch.provider).trim() : existing.provider,
    model: patch.model !== undefined ? String(patch.model).trim() : existing.model,
  };

  if (next.trigger_type === 'cron' && next.schedule_expr.split(/\s+/).length !== 5) {
    throw new Error('Cron 表达式需为标准 5 段格式');
  }

  const now = new Date();
  const nextRun = computeNextRunIso(next, now);
  if (next.enabled && next.trigger_type === 'cron' && !nextRun) throw new Error('Cron 无有效的下一次执行时间');
  const db = getDb();
  db.prepare(`
    UPDATE automations SET
      name=?, description=?, enabled=?, trigger_type=?, schedule_expr=?, interval_minutes=?,
      target_category=?, target_thread_id=?, target_host=?, prompt=?, provider=?, model=?,
      next_run_at=?, updated_at=?
    WHERE id=?
  `).run(
    next.name,
    next.description,
    next.enabled ? 1 : 0,
    next.trigger_type,
    next.schedule_expr,
    next.interval_minutes,
    next.target_category,
    next.target_thread_id,
    next.target_host,
    next.prompt,
    next.provider,
    next.model,
    nextRun,
    now.toISOString(),
    id
  );

  const updated = getAutomation(id);
  broadcastEvent('automations_changed', { action: 'updated', automation: updated });
  return updated;
}

export function deleteAutomation(id) {
  const db = getDb();
  const existing = getAutomation(id);
  if (!existing) return { ok: false, deleted: false };
  db.prepare(`DELETE FROM automations WHERE id = ?`).run(id);
  broadcastEvent('automations_changed', { action: 'deleted', id });
  return { ok: true, deleted: true, id };
}

export function listAutomationRuns(automationId = null, limit = 30) {
  const db = getDb();
  const cap = Math.max(1, Math.min(100, Number(limit) || 30));
  return automationId
    ? db.prepare(`SELECT * FROM automation_runs WHERE automation_id = ? ORDER BY started_at DESC LIMIT ?`).all(automationId, cap)
    : db.prepare(`SELECT * FROM automation_runs ORDER BY started_at DESC LIMIT ?`).all(cap);
}

export async function triggerAutomation(id, { triggerSource = 'manual', extraPrompt = '', sync = false } = {}) {
  const auto = getAutomation(id);
  if (!auto) throw new Error('自动化任务不存在');
  if (activeAutoRuns.has(id)) {
    return { ok: false, skipped: true, reason: '该自动化任务正在运行中' };
  }
  activeAutoRuns.add(id);

  const db = getDb();
  const runId = makeId('arun');
  const startedAt = new Date().toISOString();

  // Reuse target_thread_id if configured & alive, otherwise create a clean categorized sub-thread
  let targetThread = auto.target_thread_id ? getThread(auto.target_thread_id) : null;
  if (!targetThread) {
    targetThread = createSubThread({
      title: `[自动] ${auto.name}`,
      goal: auto.description || auto.prompt.slice(0, 120),
      category: auto.target_category || 'research',
      priority: 'P1',
      provider: auto.provider || undefined,
      model: auto.model || undefined,
      target_host: auto.target_host || 'local',
      tags: ['automation', auto.trigger_type],
    });
    db.prepare(`UPDATE automations SET target_thread_id = ? WHERE id = ?`).run(targetThread.id, id);
  }

  db.prepare(`
    INSERT INTO automation_runs (id, automation_id, thread_id, trigger_source, status, summary, error, started_at)
    VALUES (?, ?, ?, ?, 'running', '', '', ?)
  `).run(runId, id, targetThread.id, String(triggerSource || 'manual'), startedAt);

  const nextRun = computeNextRunIso(auto, new Date());
  db.prepare(`
    UPDATE automations SET last_run_at = ?, next_run_at = ?, run_count = run_count + 1, last_status = 'running', last_error = '', updated_at = ?
    WHERE id = ?
  `).run(startedAt, nextRun, startedAt, id);

  recordCollabEvent({
    event_type: 'automation_triggered',
    source_thread_id: 'main',
    target_thread_id: targetThread.id,
    entity_id: id,
    summary: `自动化任务「${auto.name}」已触发 (${triggerSource}) → 子对话「${targetThread.title}」`,
    payload: { automation_id: id, run_id: runId, trigger: triggerSource },
  });
  broadcastEvent('automations_changed', { action: 'triggered', automation: getAutomation(id), run_id: runId });

  const fullPrompt = extraPrompt
    ? `【定时/事件自动化任务 · ${auto.name}】\n${auto.prompt}\n\n附加触发载荷：\n${extraPrompt}`
    : `【定时/事件自动化任务 · ${auto.name}】\n${auto.prompt}`;

  const execPromise = (async () => {
    try {
      if (!dispatchCallback) {
        throw new Error('Automation dispatcher not wired');
      }
      const res = await dispatchCallback(targetThread.id, fullPrompt, {
        providerOverride: auto.provider || undefined,
        modelOverride: auto.model || undefined,
        autoFoldToMain: true,
      });
      const finishedAt = new Date().toISOString();
      if (res?.needs_review || res?.cancelled) {
        const status = res.cancelled ? 'cancelled' : 'review';
        const summary = res.cancelled ? '任务已取消' : '产出需要复核';
        db.prepare('UPDATE automation_runs SET status=?, summary=?, finished_at=? WHERE id=?')
          .run(status, summary, finishedAt, runId);
        db.prepare('UPDATE automations SET last_status=?, updated_at=? WHERE id=?').run(status, finishedAt, id);
        broadcastEvent('automations_changed', { action: status, automation: getAutomation(id), run_id: runId });
        return { ok: false, run_id: runId, thread_id: targetThread.id, status, summary };
      }
      const summaryText = String(res?.assistant_message?.content || res?.summary || '执行完成').slice(0, 300);
      db.prepare(`UPDATE automation_runs SET status = 'done', summary = ?, finished_at = ? WHERE id = ?`).run(
        summaryText,
        finishedAt,
        runId
      );
      db.prepare(`UPDATE automations SET last_status = 'done', last_error = '', updated_at = ? WHERE id = ?`).run(
        finishedAt,
        id
      );
      broadcastEvent('automations_changed', { action: 'finished', automation: getAutomation(id), run_id: runId });
      return { ok: true, run_id: runId, thread_id: targetThread.id, status: 'done', summary: summaryText };
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const errMsg = String(err?.message || '执行失败').slice(0, 400);
      db.prepare(`UPDATE automation_runs SET status = 'error', error = ?, finished_at = ? WHERE id = ?`).run(
        errMsg,
        finishedAt,
        runId
      );
      db.prepare(`UPDATE automations SET last_status = 'error', last_error = ?, updated_at = ? WHERE id = ?`).run(
        errMsg,
        finishedAt,
        id
      );
      broadcastEvent('automations_changed', { action: 'error', automation: getAutomation(id), run_id: runId, error: errMsg });
      return { ok: false, run_id: runId, thread_id: targetThread.id, status: 'error', error: errMsg };
    } finally {
      activeAutoRuns.delete(id);
    }
  })();

  if (sync) {
    return await execPromise;
  }
  execPromise.catch(() => {});
  return { ok: true, accepted: true, run_id: runId, thread_id: targetThread.id, automation: getAutomation(id) };
}

export function startAutomationsDaemon(dispatcher) {
  dispatchCallback = dispatcher;
  if (timerHandle) return;
  // Repair enabled monthly schedules saved without a next date by earlier versions.
  for (const job of listAutomations()) {
    if (!job.enabled || job.trigger_type !== 'cron' || job.next_run_at) continue;
    const next = computeNextRunIso(job);
    if (next) getDb().prepare('UPDATE automations SET next_run_at=? WHERE id=?').run(next, job.id);
  }
  // Tick every 30s to evaluate due scheduled automations
  timerHandle = setInterval(() => {
    try {
      const now = new Date();
      const due = listAutomations().filter((a) => {
        if (!a.enabled || a.trigger_type === 'webhook') return false;
        if (activeAutoRuns.has(a.id)) return false;
        if (!a.next_run_at) return false;
        return Date.parse(a.next_run_at) <= now.getTime();
      });
      for (const a of due) {
        triggerAutomation(a.id, { triggerSource: a.trigger_type, sync: false }).catch(() => {});
      }
    } catch {
      // non-fatal scheduler tick
    }
  }, 30000);
  timerHandle.unref?.();
}

export function stopAutomationsDaemon() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}
