// Resolve a complete plan before mutating threads. The provider may list children
// before parents or refer to an existing thread ID instead of its task key.
export function orderDispatches(actions, getThread) {
  const tasks = actions.filter(a => a.type === 'dispatch_subtask');
  const byKey = new Map();
  for (const task of tasks) {
    const p = task.payload;
    if (!p || (p.depends_on != null && !Array.isArray(p.depends_on))) {
      throw new Error('任务依赖格式错误，已暂停派发');
    }
    for (const name of [p.task_key, p.subthread_id]) {
      const key = String(name || '').trim();
      if (!key) continue;
      if (byKey.has(key) && byKey.get(key) !== task) throw new Error('任务标识重复：' + key);
      byKey.set(key, task);
    }
  }
  const ordered = [];
  const visiting = new Set();
  const done = new Set();
  function visit(task) {
    if (done.has(task)) return;
    if (visiting.has(task)) throw new Error('任务存在循环依赖，已暂停派发');
    visiting.add(task);
    for (const ref of task.payload.depends_on || []) {
      const key = String(ref || '').trim();
      const parent = byKey.get(key);
      if (parent) visit(parent);
      else if (!key || getThread(key)?.kind !== 'sub') throw new Error('找不到上游任务：' + key);
    }
    visiting.delete(task);
    done.add(task);
    ordered.push(task);
  }
  for (const task of tasks) visit(task);
  let i = 0;
  return actions.map(a => a.type === 'dispatch_subtask' ? ordered[i++] : a);
}
