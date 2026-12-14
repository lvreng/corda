/**
 * Real-Time SSE Event Bus & Collaboration Activity Logger.
 * Streams live token deltas, dispatch beams, fold completions,
 * memory updates, LCM DAG compactions, and sleep-time cycles to all clients.
 */

import { getDb } from './db.mjs';

const clients = new Set();

export function addSseClient(res) {
  clients.add(res);
  res.on('close', () => {
    clients.delete(res);
  });
}

export function broadcastEvent(type, data) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

export function recordCollabEvent({
  event_type,
  source_thread_id = null,
  target_thread_id = null,
  entity_id = null,
  summary,
  payload = {},
}) {
  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO collab_events (event_type, source_thread_id, target_thread_id, entity_id, summary, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(event_type, source_thread_id, target_thread_id, entity_id, summary, JSON.stringify(payload), now);

  const event = {
    id: Number(info.lastInsertRowid),
    event_type,
    source_thread_id,
    target_thread_id,
    entity_id,
    summary,
    payload,
    created_at: now,
  };
  broadcastEvent('collab_event', event);
  return event;
}

export function listCollabEvents(limit = 60) {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM collab_events ORDER BY id DESC LIMIT ?`)
    .all(Math.max(1, Math.min(200, Number(limit) || 60)));
  return rows.map((r) => ({
    ...r,
    payload: safeJson(r.payload_json, {}),
  }));
}

export function safeJson(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
