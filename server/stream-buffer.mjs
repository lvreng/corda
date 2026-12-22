import { broadcastEvent } from './events.mjs';

// Old clients already understand both delta and replacement fields. Normal
// frames append text. Corrections and reattachments replace the local snapshot.
export function createStreamBuffer(run, sanitize) {
  const base = { run_id: run.runId, thread_id: run.threadId };
  const signal = run.controller.signal;
  let raw = '', thinking = '', sent = '', sentThinking = '', seq = 0;
  let timer = null, pending = 0, closed = false, markup = false;

  function emit(type, field, previous, value) {
    if (previous === value) return;
    const patch = value.startsWith(previous) ? { delta: value.slice(previous.length) } : { [field]: value };
    broadcastEvent(type, { ...base, seq: ++seq, ...patch });
  }
  function flush() {
    clearTimeout(timer);
    timer = null;
    pending = 0;
    if (closed || signal.aborted) return;
    const visible = markup ? sanitize(raw) : raw;
    emit('stream_delta', 'visible_text', sent, visible);
    emit('stream_thinking', 'thinking_text', sentThinking, thinking);
    sent = visible;
    sentThinking = thinking;
    run.visibleChars = visible.length;
    run.thinkingChars = thinking.length;
  }
  function schedule(delta) {
    pending += delta.length;
    if (pending >= 4096) flush();
    else timer ??= setTimeout(flush, 35);
  }
  function close() {
    flush();
    closed = true;
    signal.removeEventListener('abort', close);
  }
  signal.addEventListener('abort', close, { once: true });
  return {
    text(delta) {
      if (closed || signal.aborted) return;
      raw += delta;
      markup ||= delta.includes('<');
      run.stage = 'streaming';
      schedule(delta);
    },
    thinking(delta) {
      if (closed || signal.aborted) return;
      thinking += delta;
      if (run.stage === 'connecting') run.stage = 'thinking';
      schedule(delta);
    },
    snapshot(res) {
      const write = (event, data) =>
        res.write('event: ' + event + '\ndata: ' + JSON.stringify({ ...base, seq, ...data }) + '\n\n');
      if (sent) write('stream_delta', { visible_text: sent });
      if (sentThinking) write('stream_thinking', { thinking_text: sentThinking });
    },
    get rawText() { return raw; },
    get reasoning() { return thinking; },
    close,
  };
}
