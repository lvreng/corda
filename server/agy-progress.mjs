// Several web searches can run together. The last event often belongs to a
// finished sibling while an earlier call is still awaiting its response.
const terminal = /^(DONE|COMPLETED|SUCCESS|CANCELLED|CANCELED|ERROR|FAILED|SKIPPED)$/i;
const search = /^(search_web|web_search|read_url_content|fetch_url|web_fetch)$/i;
const seconds = (raw, fallback) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 && n <= 86400 ? Math.floor(n) : fallback;
};

export function agyWaitPolicy(env = process.env) {
  const normal = seconds(env.CORDA_IDLE_STALL_SEC, 240);
  // Preserve an operator's explicit timeout unless a separate tool budget was set.
  const tool = seconds(env.CORDA_AGY_TOOL_IDLE_SEC, seconds(env.CORDA_IDLE_STALL_SEC, 600));
  return { normal, tool, pollMs: Math.min(15, normal, tool) * 1000 };
}

export function agyWaitStatus(steps, idle, elapsed, policy) {
  const pending = steps.filter((s) => !terminal.test(s.state));
  const web = pending.some((s) => search.test(s.name)) || search.test(steps.at(-1)?.name || '');
  const limit = pending.length || web ? policy.tool : policy.normal;
  const reason = web ? '网页检索' : pending.length ? '工具执行' : '模型响应';
  const label = pending.length ? `${reason} · ${pending.length} 个工具未返回` : `等待${reason}后续输出`;
  return {
    expired: idle >= limit,
    stage: `${label} · 已用 ${elapsed}s · ${idle}s 无新进展 · 空闲上限 ${limit}s`,
    elapsed_sec: elapsed, idle_sec: idle, idle_limit_sec: limit,
    pending_tools: pending.length, tool_count: steps.length, web,
  };
}

export function validAgySession(id) {
  return typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
}

export const resumeInstruction = [
  '用户已确认从这个会话继续上次因等待超时而中断的任务。保留原目标、交付路径、权限和约束。',
  '先核对上次步骤的返回结果及磁盘上已有文件，复用已完成的工作，仅补齐缺失部分。不要重复提交作业或覆盖原始文件。',
  '如果有未响应的网页检索，先整理已获取的可核实资料，按需逐条补查。避免整批重复检索，注明未核实的内容。',
  '结束前核验要求交付的文件是否已经生成。若缺少原任务上下文或仍未完成，请明确说明阻塞，不能宣称完成。',
].join('\n');
