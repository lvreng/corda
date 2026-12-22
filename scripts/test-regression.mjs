/** Corda 离线回归检查。Linux，Node 22.22，Git。在项目根目录运行 node scripts/test-regression.mjs . [--bench]。
 * 仅使用临时 HOME、临时 SQLite、临时 Git 示例仓库及本机回环的模拟接口。
 * 不读取实际会话。输出「需修复」表示观察值没有满足预期。 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const project = resolve(process.argv.slice(2).find((v) => v !== '--bench') || '.');
const load = (file) => import(pathToFileURL(join(project, 'server', file + '.mjs')).href);
if (!existsSync(join(project, 'server', 'import-engine.mjs')))
  throw Error('请指定含 server/import-engine.mjs 的 Corda 项目根目录');
const dir = mkdtempSync(join(resolve(tmpdir()), 'corda-review-'));
const oldCwd = process.cwd();
// 仅改变当前诊断进程的运行环境，项目路径只用于加载服务端模块。
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  HOME: dir,
  PATH: '/usr/bin:/bin',
  LANG: 'C.UTF-8',
  CI: 'true',
  TZ: 'UTC',
  PRISMCLAW_DATA_DIR: join(dir, 'data'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
});
process.chdir(dir);
const cases = [];
const check = (label, run) => cases.push({ label, run });
let db, mock;
try {
  db = await load('db');
  if (resolve(db.DB_PATH) !== join(dir, 'data', 'prismclaw.db')) throw Error('临时库路径检查失败');
  db.getDb();
  db.updateSettingSection('worktree', { rootDir: join(dir, 'trees'), runSetupScript: false });
  db.updateSettingSection('providers', { openaiCompatBaseUrl: '', autoFailoverOnQuota: false });
  const mem = await load('memory-engine'),
    imp = await load('import-engine'),
    gitEngine = await load('worktree-engine');
  const auto = await load('automations-engine'),
    orch = await load('orchestrator');
  const makeThread = (title) =>
    mem.createSubThread({ title, goal: title, provider: 'simulator', model: 'prism-sim-orchestrator' }).id;
  check('回溯保留长消息及元数据', () => {
    const id = makeThread('长消息回溯');
    const a = mem.appendMessage(id, { role: 'user', content: '锚点' });
    const text = 'A'.repeat(7999) + 'Z';
    mem.appendMessage(id, { role: 'assistant', content: text, thinking: 'thought', meta: { tag: 'audit' } });
    mem.rewindThreadToMessage(id, a.id);
    const row = mem.listThreadCheckpoints(id).find((x) => x.meta.kind === 'rewind_backup').meta
      .archived_messages[0];
    return [
      row.content === text && row.thinking === 'thought' && row.meta?.tag === 'audit',
      { original: text.length, saved: row.content.length, fields: Object.keys(row) },
    ];
  });
  check('回溯后上下文排除已撤回结论', async () => {
    const id = makeThread('摘要隔离'),
      mark = 'REVOKED_NOTE_8236';
    const a = mem.appendMessage(id, { role: 'user', content: '保留锚点' });
    for (let n = 1; n <= 5; n++) mem.appendMessage(id, { role: 'assistant', content: mark + ' ' + n });
    await mem.compactThreadLeaf(id, { chunkSize: 3, freshTailCount: 0 });
    const before = mem.assembleWorkingContext(id).dagFrontierText.includes(mark);
    mem.rewindThreadToMessage(id, a.id);
    const ctx = mem.assembleWorkingContext(id);
    return [
      before && !ctx.dagFrontierText.includes(mark),
      {
        before,
        remainingMessages: ctx.metrics.rawMessageCount,
        summaryContainsRevokedText: ctx.dagFrontierText.includes(mark),
      },
    ];
  });
  const sync = (id, n) =>
    imp.importFromFilePayload({
      filename: 'test.json',
      extractMemory: false,
      content: JSON.stringify({
        id,
        title: '测试 ' + id,
        messages: Array.from({ length: n }, (_, a) => ({
          role: a % 2 ? 'assistant' : 'user',
          content: 'source-' + (a + 1),
        })),
      }),
    }).results[0];
  check('第 301 条源消息可以增量同步', () => {
    const a = sync('long', 300),
      b = sync('long', 301);
    const tail = mem.listMessages(b.thread.id, { limit: 1 })[0].content;
    return [
      b.inserted_messages === 1 && tail === 'source-301',
      { first: a.inserted_messages, added: b.inserted_messages, tail },
    ];
  });
  check('在 Corda 续聊后可以同步源端新增消息', () => {
    const a = sync('local', 2);
    mem.appendMessage(a.thread.id, { role: 'user', content: '本地补充' });
    const b = sync('local', 3);
    const tail = mem.listMessages(b.thread.id, { limit: 1 })[0].content;
    return [b.inserted_messages === 1 && tail === 'source-3', { added: b.inserted_messages, tail }];
  });
  check('合法月度任务有下一次执行时间', () => {
    const next = auto.computeNextRunIso(
      { enabled: true, trigger_type: 'cron', schedule_expr: '0 9 1 * *' },
      new Date('2026-01-02T12:00:00Z'),
    );
    return [next === '2026-02-01T09:00:00.000Z', { next, expected: '2026-02-01T09:00:00.000Z' }];
  });
  check('Git 拒绝生成检查点后保留未提交工作', () => {
    const repo = join(dir, 'sample');
    mkdirSync(repo);
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    git('init', '-q');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    writeFileSync(join(repo, 'note.txt'), 'original');
    git('add', 'note.txt');
    git('commit', '-qm', 'base');
    const wt = gitEngine.ensureWorktreeForThread('review', repo, {
      rootDir: join(dir, 'trees'),
      runSetupScript: false,
    });
    if (!wt.ok || !wt.worktree_path.startsWith(dir + '/')) throw Error('示例 worktree 创建失败');
    const file = join(wt.worktree_path, 'note.txt');
    writeFileSync(file, 'unsaved');
    writeFileSync(join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const result = gitEngine.mergeWorktreeToBase(wt.worktree_path, repo, wt.worktree_branch);
    const baseText = readFileSync(join(repo, 'note.txt'), 'utf8');
    return [
      !result.ok && existsSync(file) && readFileSync(file, 'utf8') === 'unsaved',
      { mergeReportedSuccess: result.ok, baseText, worktreeStillExists: existsSync(file) },
    ];
  });
  check('排队请求重启后只消费一次', async () => {
    const id = makeThread('重启测试'),
      input = 'WAITING_PROMPT_2752';
    const loader = pathToFileURL(join(project, 'server', 'orchestrator.mjs')).href;
    const child = `import {submitThreadTurn} from ${JSON.stringify(loader)};
      const id=${JSON.stringify(id)};
      submitThreadTurn(id,'first');
      const q=submitThreadTurn(id,${JSON.stringify(input)});
      process.stdout.write(JSON.stringify({accepted:q.accepted,queued:q.queued}),()=>process.exit(0));`;
    const ack = JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', child], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 8000,
      }),
    );
    const recovered = orch.recoverOrphanedRuns();
    const queue = JSON.stringify(orch.getPendingQueuesSnapshot());
    orch.resumePendingTurns();
    const deadline = Date.now() + 5000;
    while (orch.hasActiveRunsForThread(id) && Date.now() < deadline) await delay(20);
    const present = mem.listMessages(id).filter((m) => m.role === 'user' && m.content.includes(input)).length;
    const pending = db.getDb().prepare('SELECT COUNT(*) AS n FROM pending_turns WHERE thread_id=?').get(id).n;
    return [
      ack.queued && recovered.includes(id) && queue.includes(input) && present === 1 && pending === 0,
      {
        ...ack,
        threadReset: recovered.includes(id),
        queueContainsText: queue.includes(input),
        userMessages: present, pending,
      },
    ];
  });
  const ledger = await load('execution-engine');
  let rejectRequest = false;
  let requests = [],
    packetCount = 1,
    nextReply = '';
  mock = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"data":[{"id":"demo"}]}');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    if (rejectRequest) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'synthetic validation error' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const delta = { content: '已收到本次合成测试输入，模拟接口完成响应。' };
    if (nextReply) {
      delta.content = nextReply;
      nextReply = '';
    }
    if (packetCount > 1) delta.content = '0123456789abcdefghij';
    res.end(
      ('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n').repeat(packetCount) + 'data: [DONE]\n\n',
    );
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  db.updateSettingSection('providers', {
    openaiCompatBaseUrl: 'http://127.0.0.1:' + mock.address().port + '/v1',
    openaiCompatModel: 'demo',
    autoFailoverOnQuota: false,
  });
  db.updateSettingSection('lcm', { autoCompactAfterTurns: false });
  const routed = { providerOverride: 'openai_compat', modelOverride: 'demo' };
  check('单轮直答覆盖与模型工具列表一致', async () => {
    db.updateSettingSection('orchestration', { enabled: true });
    await orch.runThreadTurn('main', '单轮直答测试', { ...routed, orchestrationEnabledOverride: false });
    const first = requests.at(-1).tools?.length || 0;
    db.updateSettingSection('orchestration', { enabled: false });
    await orch.runThreadTurn('main', '单轮编排测试', { ...routed, orchestrationEnabledOverride: true });
    const second = requests.at(-1).tools?.length || 0;
    return [first > 0 && second === 0, { directTools: first, orchestrationTools: second }];
  });
  check('发送前去除重复用户输入', async () => {
    const q = 'CURRENT_INPUT_90213';
    await orch.runThreadTurn(makeThread('仅一次输入'), q, routed);
    const count = requests.at(-1).messages.at(-1).content.split(q).length - 1;
    return [count === 1, { copiesInUserMessage: count }];
  });
  check('实际发送前落实上下文预算', async () => {
    const id = makeThread('上下文预算');
    for (let n = 0; n < 13; n++)
      mem.appendMessage(id, { role: 'assistant', content: ('token ' + n + ' ').repeat(1550) });
    await orch.runThreadTurn(id, '概括以上历史', routed);
    const { estimateTokens } = await load('tokenizer');
    const tokens = requests.at(-1).messages.reduce((v, m) => v + estimateTokens(m.content), 0);
    const budget = db.getSettings().lcm.contextBudgetTokens;
    return [
      tokens <= budget,
      { budget, estimatedSentTokens: tokens, method: 'Corda estimateTokens, messages only' },
    ];
  });
  check('追踪记录能够反映跨分类记忆命中', async () => {
    const key = 'SYNTHETIC_ORCHID_12345';
    const m = mem.upsertMemory({ title: key, domain: 'ops', category: 'fact', content: key + ' 样例值' });
    const id = makeThread('合成召回');
    await orch.runThreadTurn(id, key, routed);
    const prompt = requests.at(-1).messages[0].content;
    const injected =
      prompt
        .split('=== Proactive Cross-Category Shared Memories & Sibling Evidence ===')[1]
        ?.includes(m.id) || false;
    const { getLatestTraceForThread } = await load('deliverables-engine');
    const hits = getLatestTraceForThread(id)?.memory_hits;
    return [injected && hits > 0, { injected, traceMemoryHits: hits }];
  });
  check('对照组 · 同一文件原样重复导入不增加消息', () => {
    const a = sync('control', 4),
      b = sync('control', 4);
    return [
      a.inserted_messages === 4 && b.inserted_messages === 0,
      { first: a.inserted_messages, added: b.inserted_messages },
    ];
  });
  check('对照组 · 日程在下一个工作日触发', () => {
    const next = auto.computeNextRunIso(
      { enabled: true, trigger_type: 'cron', schedule_expr: '0 9 * * 1-5' },
      new Date('2026-01-02T12:00:00Z'),
    );
    return [next === '2026-01-05T09:00:00.000Z', { next }];
  });
  check('缺少必需的图片时应进入复核', async () => {
    const id = makeThread('生成图片');
    const out = await orch.runThreadTurn(id, '生成图片，交付 PNG 文件', { ...routed, autoFoldToMain: true });
    const gate = out.assistant_message.meta.quality_gate;
    const status = mem.getThread(id).status;
    const fold = mem.listMessages('main').find((m) => m.meta?.from_thread_id === id);
    const tier = fold?.meta?.deliverable?.tier;
    const memory = mem.listMemories({ status: 'active' }).some((m) => m.source_thread_id === id);
    return [
      gate?.passed === false && status !== 'done' && tier !== 'final' && !memory,
      {
        gatePassed: gate?.passed,
        status,
        tier,
        memory,
        failedRules: gate?.checks?.filter((c) => !c.ok).map((c) => c.id),
      },
    ];
  });
  for (const reverse of [false, true]) {
    check(reverse ? '先声明下游时依赖关系不丢失' : '对照组 · 先声明上游时下游等待', async () => {
      const prefix = reverse ? 'beta' : 'alpha';
      const upstream = makeThread(prefix + ' 上游'),
        downstream = makeThread(prefix + ' 下游');
      const tasks = [
        { task_key: 'source', subthread_id: upstream, title: prefix + ' 上游', prompt: '整理原始清单' },
        {
          task_key: 'summary',
          subthread_id: downstream,
          title: prefix + ' 下游',
          depends_on: ['source'],
          prompt: '依据整理后的清单汇总',
        },
      ];
      if (reverse) tasks.reverse();
      nextReply = tasks
        .map((t) => '<prism_action type="dispatch_subtask">' + JSON.stringify(t) + '</prism_action>')
        .join('\n');
      const out = await orch.runThreadTurn('main', '执行两阶段合成任务 ' + prefix, {
        ...routed,
        orchestrationEnabledOverride: true,
        subAgentModelModeOverride: 'fixed',
        subAgentProviderOverride: 'openai_compat',
        subAgentModelOverride: 'demo',
        clarificationConfirmed: true,
      });
      const downstreamAction = out.actions.find((a) => a.subthread_id === downstream);
      if (!downstreamAction) throw Error('未生成预期的下游动作');
      const waited = downstreamAction.waiting_deps?.includes(upstream) || false;
      const launched = out.dispatched.some((t) => t.id === downstream);
      const deadline = performance.now() + 3000;
      while (
        performance.now() < deadline &&
        (mem.getThread(upstream).status !== 'done' || mem.getThread(downstream).status !== 'done')
      )
        await delay(25);
      return [
        waited && !launched && mem.getThread(upstream).status === 'done' && mem.getThread(downstream).status === 'done',
        { downstreamWaiting: waited, immediateDispatchCount: out.dispatched.length, downstream: mem.getThread(downstream).status },
      ];
    });
  }
  check('回溯写入失败时恢复消息、索引和检查点', () => {
    const id = makeThread('回溯中断');
    const a = mem.appendMessage(id, { role: 'user', content: '保留锚点' });
    const b = mem.appendMessage(id, { role: 'assistant', content: '完整保留' });
    const sql = db.getDb();
    const before = mem.listThreadCheckpoints(id).length;
    sql.exec(`CREATE TEMP TRIGGER interrupt_rewind BEFORE DELETE ON messages
      BEGIN SELECT RAISE(ABORT, 'test rewind interruption'); END`);
    let interrupted = false;
    try {
      mem.rewindThreadToMessage(id, a.id);
    } catch (e) {
      interrupted = e.message.includes('test rewind interruption');
    } finally {
      sql.exec('DROP TRIGGER interrupt_rewind');
    }
    const kept = mem.listMessages(id).some(m => m.id === b.id);
    const indexed = !!sql.prepare('SELECT 1 FROM messages_fts WHERE msg_id=?').get(b.id);
    const extra = mem.listThreadCheckpoints(id).length - before;
    return [interrupted && kept && indexed && !extra, { interrupted, kept, indexed, extra }];
  });
  check('拒绝重复、成环和缺失的任务依赖', async () => {
    const { orderDispatches } = await load('task-plan');
    const task = (task_key, ...depends_on) => ({ type: 'dispatch_subtask', payload: { task_key, depends_on } });
    let rejected = 0;
    for (const list of [[task('a'), task('a')], [task('a','b'), task('b','a')], [task('a','missing')]]) {
      try {
        orderDispatches(list, () => undefined);
      } catch (e) {
        if (/标识重复|循环依赖|找不到上游/.test(e.message)) rejected++;
      }
    }
    return [rejected === 3, { rejected }];
  });
  check('增量流和重连快照可还原相同的完整内容', async () => {
    const { addSseClient } = await load('events');
    const { createStreamBuffer } = await load('stream-buffer');
    const sink = new EventEmitter();
    const run = { runId: 'r1', threadId: 't1', controller: new AbortController() };
    const stream = createStreamBuffer(run, text => text.split('<hidden>')[0]);
    const read = frame => JSON.parse(frame.split('\ndata: ')[1]);
    let text = '', thinking = '', frames = 0, preview = '', reasoning = '';
    sink.write = frame => {
      const data = read(frame);
      if (data.run_id !== run.runId) return true;
      if (frame.startsWith('event: stream_delta')) text = data.visible_text ?? text + data.delta;
      if (frame.startsWith('event: stream_thinking')) thinking = data.thinking_text ?? thinking + data.delta;
      frames++;
      return true;
    };
    addSseClient(sink);
    try {
      for (let i = 0; i < 1000; i++) stream.text('0123456789abcdefghij');
      stream.text('结束<hidden>忽略');
      stream.thinking('推理');
      stream.close();
      stream.snapshot({ write(frame) {
        const data = read(frame);
        preview = data.visible_text ?? preview;
        reasoning = data.thinking_text ?? reasoning;
      } });
      const ok = text === '0123456789abcdefghij'.repeat(1000) + '结束' && thinking === '推理';
      return [ok && text === preview && thinking === reasoning && frames < 10, { frames, chars: text.length }];
    } finally {
      stream.close();
      sink.emit('close');
    }
  });
  check('重启时只唤醒已满足依赖且未消费的下游任务', async () => {
    const parent = makeThread('等待交接的第一阶段');
    const child = makeThread('待启动的汇总阶段');
    const pending_prompt = '合并统计结果 RECOVER_STAGE_2031';
    mem.updateThread(parent, { status: 'review' });
    mem.updateThread(child, {
      status: 'queued', depends_on: [parent], provider: 'openai_compat', model: 'demo',
      handoff_payload: { pending_prompt, pass_deliverable: false },
    });
    orch.recoverOrphanedRuns();
    orch.resumePendingTurns();
    const waiting = orch.threadHasPendingWork(child) && !orch.hasActiveRunsForThread(child);
    mem.updateThread(parent, { status: 'done' });
    orch.resumePendingTurns();
    orch.resumePendingTurns();
    const deadline = performance.now() + 3000;
    while (orch.hasActiveRunsForThread(child) && performance.now() < deadline) await delay(20);
    const count = mem.listMessages(child).filter(m => m.role === 'user' && m.content === pending_prompt).length;
    const state = mem.getThread(child);
    return [waiting && count === 1 && state.status === 'done' && !state.handoff_payload.pending_prompt,
      { waiting, count, status: state.status }];
  });
  check('向量缓存跟随内容更新和归档状态', async () => {
    const { vectorSearchMemories, upsertEntityVectorSync } = await load('vector-engine');
    const query = '关节振荡 jitter';
    const m = mem.upsertMemory({ title: '缓存刷新', domain: 'testcache', category: 'fact', content: query });
    const hits = () => vectorSearchMemories(query, { domain: 'testcache', minScore: 0.99 });
    upsertEntityVectorSync('memory', m.id, query);
    const initial = hits()[0]?.row.id === m.id;
    upsertEntityVectorSync('memory', m.id, 'git branch worktree');
    const updated = hits().length === 0;
    upsertEntityVectorSync('memory', m.id, query);
    const restored = hits()[0]?.row.id === m.id;
    mem.archiveMemory(m.id);
    const archived = hits().length === 0;
    return [initial && updated && restored && archived, { initial, updated, restored, archived }];
  });
  const settle = async (...ids) => {
    const deadline = performance.now() + 5000;
    while (ids.some(id => orch.hasActiveRunsForThread(id)) && performance.now() < deadline) await delay(20);
    if (ids.some(id => orch.hasActiveRunsForThread(id))) throw Error('模拟任务未结束');
  };
  const dispatch = async tasks => {
    nextReply = tasks.map(t => '<prism_action type="dispatch_subtask">' + JSON.stringify(t) + '</prism_action>').join('\n');
    return orch.runThreadTurn('main', '隔离执行合成任务', {
      ...routed, orchestrationEnabledOverride: true, subAgentModelModeOverride: 'fixed',
      subAgentProviderOverride: 'openai_compat', subAgentModelOverride: 'demo', clarificationConfirmed: true,
    });
  };
  check('同仓库首个和第二个工程任务使用独立工作树和同一起始提交', async () => {
    const repo = join(dir, 'parallel');
    mkdirSync(repo);
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
    git(repo, 'init', '-q');
    git(repo, 'config', 'user.name', 'Test');
    git(repo, 'config', 'user.email', 'test@example.invalid');
    writeFileSync(join(repo, 'origin.txt'), 'base');
    git(repo, 'add', 'origin.txt');
    git(repo, 'commit', '-qm', 'base');
    const sha = git(repo, 'rev-parse', 'HEAD');
    const existing = makeThread('已有工程任务');
    mem.updateThread(existing, { working_dir: repo, category: 'engineering' });
    const out = await dispatch([
      { subthread_id: existing, title: '已有工程任务', prompt: '编写模块一', category: 'engineering' },
      { force_new: true, title: '独立工程任务', prompt: '编写模块二', category: 'coding', working_dir: repo },
    ]);
    const children = out.dispatched;
    const paths = children.map(t => t.worktree_path);
    if (paths.length !== 2 || paths.some(p => !p?.startsWith(dir + '/'))) {
      await settle(...children.map(t => t.id));
      throw Error('缺少两个独立的临时工作树');
    }
    const sameBase = paths.every(p => git(p, 'rev-parse', 'HEAD') === sha);
    for (const [i, p] of paths.entries()) writeFileSync(join(p, 'only-' + i), 'fixture');
    await settle(...children.map(t => t.id));
    const clean = git(repo, 'status', '--porcelain') === '' && git(repo, 'rev-parse', 'HEAD') === sha;
    const isolated = paths.every((p,i) => !existsSync(join(p,'only-' + (1-i))) && !!git(p,'rev-parse','HEAD'));
    const tasks = ledger.listExecutions({ workflowId: out.workflow_id });
    const linked = tasks.filter(t => t.parent_task_id === out.task_id && t.status === 'done').length;
    return [sameBase && clean && isolated && linked === 2 && new Set(paths).size === 2,
      { sameBase, clean, isolated, linked }];
  });
  check('重试不重复消费，迟到的结果不能回写当前任务', async () => {
    const id = makeThread('失败后重试');
    rejectRequest = true;
    const failed = orch.submitThreadTurn(id, '离线重试演示', { ...routed, autoFoldToMain: true });
    try { await failed.promise; } catch {} finally { rejectRequest = false; }
    const before = ledger.getTask(failed.task_id)?.status;
    const retry = orch.retryExecution(failed.task_id, failed.run_id);
    let rejected = false;
    try { orch.retryExecution(failed.task_id, failed.run_id); } catch { rejected = true; }
    const stale = ledger.finishAttempt(failed.run_id, 'done');
    await retry.promise;
    const history = ledger.listExecutions({ threadId: id })[0];
    const attempts = history.attempts.map(a => a.status);
    return [before === 'failed' && rejected && !stale && retry.task_id === failed.task_id &&
      attempts.join() === 'done,failed' && history.active_attempt_id === retry.run_id,
      { before, rejected, stale, attempts }];
  });
  check('同一上游对话的后续任务不能替换已锁定的成果', async () => {
    const first = makeThread('上游版本'), other = makeThread('辅助阶段'), child = makeThread('依赖合并');
    nextReply = 'INITIAL_RELEASE_1234';
    const accepted = await orch.runThreadTurn(first, '第一轮', { ...routed, autoFoldToMain: true });
    mem.updateThread(other, { status:'review' });
    const out = await dispatch([{ subthread_id: child, title: '依赖合并', prompt: '使用确认的版本', depends_on:[first,other] }]);
    nextReply = 'UNRELATED_RELEASE_5678';
    await orch.runThreadTurn(first, '无关后续任务', { ...routed, autoFoldToMain: true });
    const blocked = !mem.listMessages(child).length;
    await orch.runThreadTurn(other, '完成辅助阶段', { ...routed, autoFoldToMain: true });
    await settle(child);
    const input = mem.listMessages(child).find(m=>m.role==='user')?.content || '';
    const childTask = ledger.listExecutions({ workflowId: out.workflow_id }).find(t=>t.thread_id===child);
    const pinned = childTask?.dependencies[first] === accepted.task_id;
    return [blocked && pinned && input.includes('INITIAL_RELEASE_1234') && !input.includes('UNRELATED_RELEASE_5678'),
      { blocked, pinned, correct: input.includes('INITIAL_RELEASE_1234') }];
  });
  check('取消和中止保留状态，重启后未完成的执行不自动重放', async () => {
    const id = makeThread('取消检查');
    const active = orch.submitThreadTurn(id, '取消正在进行的工作', routed);
    const queued = orch.submitThreadTurn(id, '撤回排队请求', routed);
    orch.cancelQueuedItem(queued.queue_id);
    orch.stopThreadRun(id, { runId: active.run_id });
    await Promise.allSettled([active.promise, queued.promise]);
    const cancelled = ledger.listExecutions({ threadId: id }).map(t=>t.status);
    const interrupted = ledger.listExecutions({ limit: 200 }).find(t => t.status === 'interrupted');
    return [cancelled.join() === 'cancelled,cancelled' && !!interrupted, { cancelled, interrupted: !!interrupted }];
  });
  check('短更正覆盖长草稿，主对话、列表和下游使用相同版本', async () => {
    const source = makeThread('最终参数'), child = makeThread('采用交付');
    mem.updateThread(child, { depends_on: [source], provider: 'openai_compat', model: 'demo',
      handoff_payload: { pending_prompt: '读取已确认的版本' }, status: 'queued' });
    mem.appendMessage(source, { role:'assistant', content:'OLD_32'.padEnd(1000,'A') });
    const msg = mem.appendMessage(source, { role:'assistant', content:'CURRENT_16' });
    const out = orch.foldSubThreadToMain(source, '短更正', { sourceMessageId:msg.id, fullContent:msg.content });
    await settle(child);
    const input = mem.listMessages(child).find(m=>m.role==='user')?.content || '';
    const item = orch.listRecentDeliverables({limit:60}).find(d=>d.thread_id===source);
    const match = out.deliverable.content === msg.content && item?.content === msg.content;
    return [match && input.includes(msg.content) && !input.includes('OLD_32'), {match, stale:input.includes('OLD_32')}];
  });
  check('回溯使旧交付和重试入口失效，不能借用更早的结果', async () => {
    const id = makeThread('回溯执行');
    const anchor = mem.appendMessage(id, { role: 'user', content: '保留该条' });
    const out = await orch.runThreadTurn(id, '复核需生成图片并交付 PNG 文件', { ...routed, autoFoldToMain:true });
    const inbox = await load('deliverables-engine');
    const appeared = inbox.getNeedsYouInbox().items.some(item => item.task_id === out.task_id);
    mem.rewindThreadToMessage(id, anchor.id);
    let blocked = false;
    try { ledger.getRetry(out.task_id, out.run_id); } catch { blocked = true; }
    const state = ledger.getTask(out.task_id).status;
    const invalid = !ledger.completedSource(out.task_id, id);
    const gone = !inbox.getNeedsYouInbox().items.some(item => item.thread_id === id);
    return [appeared && blocked && invalid && gone && state==='withdrawn', { appeared, blocked, invalid, gone, state }];
  });
  check('标为已阅仅消除提醒，复核状态不变且不能放行依赖', async () => {
    const id = makeThread('复核状态');
    const out = await orch.runThreadTurn(id, '需要生成图片并交付 PNG 文件', { ...routed, autoFoldToMain:true });
    ledger.acknowledgeExecution(out.task_id, out.run_id);
    const inbox = (await load('deliverables-engine')).getNeedsYouInbox();
    const gone = !inbox.items.some(item=>item.thread_id===id);
    const state = ledger.getTask(out.task_id).status;
    return [gone && state === 'review' && !ledger.completedSource(out.task_id, id), { gone, state }];
  });
  check('Antigravity 新旧显示名、目录 ID 和自定义型号互不混淆', async () => {
    const { agyModelName, parseAgyModels } = await load('agy-models');
    const { models } = parseAgyModels('Fetching available models...\n' +
      'gemini-4-neon-xhigh\tGemini Neon (XHigh)\r\ngemini-helium-medium\tGemini Helium (Medium)\n' +
      'gemini-helium-medium\tGemini Helium (Medium)\nError: timed out\n');
    const name = agyModelName('Gemini 4 Neon (XHigh)', models);
    const preserved = ['Gemini 4 Neon (Low)', 'Orchestrator (Carbon)', 'Gemini 4 Custom (Medium)']
      .every(v => agyModelName(v, models) === v);
    return [models.length === 2 && name === 'Gemini Neon (XHigh)' && preserved, { models, name, preserved }];
  });

  const fakeAgy = join(dir, 'agy-test');
  const modelLog = join(dir, 'selected-models');
  const catalogFile = join(dir, 'catalog');
  const mockCatalog = 'gemini-4-neon-xhigh\tGemini Neon (XHigh)\ngemini-4-carbon-low\tGemini Carbon (Low)\n';
  writeFileSync(fakeAgy, `#!/bin/sh
case "$1" in
  --version) echo 'test-version'; exit 0;;
  models) cat "$HOME/catalog"; exit 0;;
  -p) ;;
  *) exit 44;;
esac
while [ "$#" -gt 1 ]; do
  if [ "$1" = '--model' ]; then
    printf '%s\\n' "$2" >> "$HOME/selected-models"
    case "$2" in
      'Gemini Neon (XHigh)'|'Gemini Helium (Medium)') echo '{"event":"result","result":{"status":"DONE","response":"Synthetic output for model routing."}}'; exit 0;;
      *) echo 'invalid model selection' >&2; exit 45;;
    esac
  fi
  shift
done
exit 46
`, { mode: 0o700 });

  check('模型目录支持实时刷新，空响应保留上次目录，默认模型不串用 Codex', async () => {
    const adapter = await load('providers');
    const { agyModelName } = await load('agy-models');
    const saved = db.getSettings().providers;
    process.env.PRISMCLAW_AGY_BIN = fakeAgy;
    try {
      db.updateSettingSection('providers', {
        defaultMainProvider: 'codex', defaultMainModel: 'gpt-test',
        defaultSubProvider: 'antigravity', defaultSubModel: 'Gemini 4 Neon (XHigh)',
      });
      const refresh = async () => (await adapter.getProvidersStatus({ forceRefresh: true }))
        .providers.find(p => p.id === 'antigravity');
      writeFileSync(catalogFile, mockCatalog);
      const initial = await refresh();
      writeFileSync(catalogFile, mockCatalog + 'gemini-helium-medium\tGemini Helium (Medium)\n');
      const latest = await refresh();
      writeFileSync(catalogFile, 'unavailable\n');
      const cached = await refresh();
      const ok = initial.models.length === 2 && initial.default_model === 'Gemini Neon (XHigh)' &&
        latest.catalog_source === 'cli' && latest.models.includes('Gemini Helium (Medium)') &&
        agyModelName('gemini-helium-medium') === 'Gemini Helium (Medium)' &&
        cached.catalog_source === 'cache' && cached.models.join() === latest.models.join();
      return [ok, { initial: initial.default_model, latest: latest.models.length, cached: cached.catalog_source }];
    } finally {
      delete process.env.PRISMCLAW_AGY_BIN;
      db.updateSettingSection('providers', saved);
    }
  });

  check('固定子代理与自动难度都按实时目录选择同一模型族', async () => {
    const providersStatus = { providers: [{ id: 'antigravity', authenticated: true,
      models: ['Gemini Helium (Low)', 'Gemini Carbon (Low)', 'Gemini Neon (XHigh)'] }] };
    const fixed = orch.resolveSubAgentModelRouting({
      activeProvider: 'codex', providersStatus,
      orchestrationPolicy: { subAgentModelMode: 'fixed', fixedProvider: 'antigravity', fixedModel: 'Gemini 4 Neon (XHigh)' },
    });
    const matrix = orch.resolveDifficultyTierMatrix(providersStatus);
    return [fixed.model === 'Gemini Neon (XHigh)' && matrix.simple.model === 'Gemini Carbon (Low)',
      { fixed: fixed.model, simple: matrix.simple.model }];
  });

  check('旧任务手动重试传入新名称，保留历史，滑条档位传到 CLI', async () => {
    const old = 'Gemini 4 Neon (XHigh)';
    const thread = mem.createSubThread({ title: '模型重试', provider: 'antigravity', model: old });
    const msg = mem.appendMessage(thread.id, { role: 'user', content: '仅供离线验证的文字' });
    const stale = ledger.beginAttempt({ thread, attemptId: 'test_old_agy', inputId: msg.id,
      provider: 'antigravity', model: old, title: '模型重试', options: {
        providerOverride: 'antigravity', modelOverride: old, effortOverride: 'medium', autoFoldToMain: false,
      } });
    ledger.finishAttempt('test_old_agy', 'failed', { detail: 'invalid model selection' });
    process.env.PRISMCLAW_AGY_BIN = fakeAgy;
    try {
      await orch.retryExecution(stale.id, 'test_old_agy').promise;
      const h = ledger.listExecutions({ threadId: thread.id })[0];
      mem.updateThread(thread.id, { model: 'Gemini Helium (Medium)' });
      await orch.runThreadTurn(thread.id, '验证滑条选项', { autoFoldToMain: false });
      const args = readFileSync(modelLog, 'utf8').trim().split('\n');
      return [args.join() === 'Gemini Neon (XHigh),Gemini Helium (Medium)' && h.status === 'done' &&
        h.attempts[0].model === args[0] && h.attempts[1].model === old && h.attempts[1].status === 'failed',
        { args, status: h.status, attempts: h.attempts.length }];
    } finally { delete process.env.PRISMCLAW_AGY_BIN; }
  });
  check('两个旧模型失败任务均经手动重试成功后才启动一次下游', async () => {
    const old = 'Gemini 4 Neon (XHigh)';
    const parents = ['阶段 A', '阶段 B'].map((title, i) => {
      const t = mem.createSubThread({ title, provider: 'antigravity', model: old, status: 'review' });
      const input = mem.appendMessage(t.id, { role: 'user', content: title });
      const attemptId = 'legacy_' + i;
      const task = ledger.beginAttempt({ thread: t, attemptId, inputId: input.id, provider: 'antigravity',
        model: old, title, options: { providerOverride: 'antigravity', modelOverride: old, autoFoldToMain: true } });
      ledger.finishAttempt(attemptId, 'failed', { detail: 'invalid model selection' });
      return { threadId: t.id, taskId: task.id, attemptId };
    });
    const deps = Object.fromEntries(parents.map(p => [p.threadId, p.taskId]));
    const child = mem.createSubThread({ title: '综合两份成果', provider: 'antigravity', model: old, status: 'queued' });
    const planned = ledger.planTask(child, { dependencies: deps, status: 'waiting' });
    mem.updateThread(child.id, { depends_on: Object.keys(deps),
      handoff_payload: { dependencies: deps, task_id: planned.id, pending_prompt: '综合两份成果' } });
    db.getDb().prepare('UPDATE threads SET model=? WHERE id=?').run(old, child.id);
    process.env.PRISMCLAW_AGY_BIN = fakeAgy;
    try {
      orch.resumePendingTurns();
      const waiting = ledger.getTask(planned.id).status === 'waiting';
      const retry = p => orch.retryExecution(p.taskId, p.attemptId).promise;
      await retry(parents[0]);
      const held = ledger.getTask(planned.id).status === 'waiting';
      await retry(parents[1]);
      await settle(child.id);
      orch.resumePendingTurns();
      const h = ledger.listExecutions({ threadId: child.id })[0];
      return [waiting && held && h.status === 'done' && h.attempts.length === 1 &&
        h.attempts[0].model === 'Gemini Neon (XHigh)', { waiting, held, attempts: h.attempts.length, status: h.status }];
    } finally { delete process.env.PRISMCLAW_AGY_BIN; }
  });
  check('桌面 CLI 沿用回环代理，保留显式设置和本机直连', async () => {
    const { desktopCliEnv } = await load('cli-env');
    writeFileSync(join(dir, 'gsettings'), `#!/bin/sh
case "$3" in
  mode) echo manual ;;
  host) echo "$MOCK_HOST" ;;
  port) echo 8787 ;;
esac
`, { mode: 0o700 });
    const env = { PATH: dir, MOCK_HOST: '127.0.0.1', NO_PROXY: 'example.test' };
    const inherited = await desktopCliEnv(env);
    const explicit = { ...env, https_proxy: 'http://127.0.0.1:9090' };
    const remote = { ...env, MOCK_HOST: 'remote.test' };
    return [inherited.HTTPS_PROXY === 'http://127.0.0.1:8787' && !env.HTTPS_PROXY &&
      inherited.NO_PROXY === 'example.test,localhost,127.0.0.1,::1' && await desktopCliEnv(explicit) === explicit &&
      await desktopCliEnv(remote) === remote, {}];
  });
  check('并行检索仍有请求未结束，243 秒不会误杀，超出上限仍会停止', async () => {
    const { agyWaitPolicy, agyWaitStatus } = await load('agy-progress');
    const policy = agyWaitPolicy({});
    const steps = [{ name: 'search_web', state: 'ACTIVE' }, { name: 'read_file', state: 'DONE' }];
    const waiting = agyWaitStatus(steps, 243, 555, policy);
    const bounded = agyWaitStatus(steps, 600, 912, policy).expired;
    const ordinary = agyWaitStatus([], 240, 240, policy).expired;
    const explicit = agyWaitPolicy({ CORDA_IDLE_STALL_SEC: '60' });
    const invalid = agyWaitPolicy({ CORDA_IDLE_STALL_SEC: 'bad', CORDA_AGY_TOOL_IDLE_SEC: '0' });
    return [!waiting.expired && waiting.web && waiting.pending_tools === 1 && bounded && ordinary &&
      explicit.tool === 60 && invalid.normal === 240 && invalid.tool === 600,
      { waiting: waiting.stage, bounded, ordinary }];
  });
  const session = '5c2a180b-a7f7-441b-80a6-1713bce221ae';
  const delayedCli = join(dir, 'agy-progress-test');
  const synthetic = (mode) => {
    process.env.PRISMCLAW_AGY_BIN = delayedCli;
    process.env.CORDA_IDLE_STALL_SEC = '1';
    process.env.CORDA_AGY_TOOL_IDLE_SEC = '3';
    process.env.SYNTHETIC_MODE = mode;
  };
  const resetCli = () => {
    for (const name of ['PRISMCLAW_AGY_BIN','CORDA_IDLE_STALL_SEC','CORDA_AGY_TOOL_IDLE_SEC','SYNTHETIC_MODE']) {
      delete process.env[name];
    }
  };
  writeFileSync(delayedCli, `#!/bin/sh
[ "$1" = "-p" ] || exit 65
prompt="$2"
while [ "$#" -gt 1 ]; do
  if [ "$1" = "--conversation" ]; then resumed="$2"; fi
  shift
done
if [ "$resumed" ]; then
  [ "$resumed" = "${session}" ] || exit 66
  case "$prompt" in *ORIGINAL_MARKER*) exit 67;; esac
  if [ "$SYNTHETIC_MODE" = "partial" ]; then
    echo '{"event":"step_update","step_update":{"step_index":5,"step_type":"planner_response","text_delta":"未完成"}}'
    exit 71
  fi
  echo '{"event":"result","result":{"status":"SUCCESS","response":"RESUMED_COMPLETE"}}'
  exit 0
fi
echo '{"event":"init","conversation_id":"${session}"}'
echo '{"event":"step_update","step_update":{"step_type":"tool","step_index":1,"tool_name":"search_web","state":"ACTIVE"}}'
echo '{"event":"step_update","step_update":{"step_type":"tool","step_index":2,"tool_name":"read_file","state":"DONE"}}'
if [ "$SYNTHETIC_MODE" = "success" ]; then
 sleep 2.25
 echo '{"event":"result","result":{"status":"SUCCESS","response":"DELAYED_COMPLETE"}}'
 exit 0
fi
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
 echo '{"event":"heartbeat"}'
 echo '{"event":"step_update","step_update":{"step_type":"tool","step_index":1,"tool_name":"search_web","state":"ACTIVE"}}'
 echo '{"event":"step_update","step_update":{"step_type":"tool","step_index":2,"tool_name":"read_file","state":"DONE"}}'
 sleep 0.5
done
exit 72
`, { mode: 0o700 });
  const agyThread = (title) => mem.createSubThread({ title, provider: 'antigravity', model: 'Gemini Helium (Medium)' }).id;
  check('较慢的检索跨过普通时限后正常收尾', async () => {
    const id = agyThread('较慢的检索');
    synthetic('success');
    try {
      const r = await orch.runThreadTurn(id, '合成任务');
      const done = ledger.getTask(r.task_id).status === 'done';
      return [done && r.assistant_message.content.includes('DELAYED_COMPLETE'), { done }];
    } finally { resetCli(); }
  });
  check('无效心跳不能无限延期，手动继续绑定原会话，保持原任务和输入', async () => {
    const id = agyThread('等待超时后恢复');
    synthetic('timeout');
    try {
      const first = orch.submitThreadTurn(id, 'ORIGINAL_MARKER', { autoFoldToMain: true });
      const error = await first.promise.then(() => null, e => e);
      const history = ledger.listExecutions({ threadId: id })[0];
      const trace = db.getDb().prepare('SELECT status,tool_count FROM task_traces WHERE run_id=?').get(first.run_id);
      const privateId = !JSON.stringify(history).includes(session);
      const fresh = ledger.getRetry(first.task_id, first.run_id);
      const prompts = () => mem.listMessages(id).filter(m => m.role === 'user').length;
      const safe = error?.code === 'AGY_IDLE_TIMEOUT' && error.message.includes('网页检索') &&
        history.can_resume && trace?.status === 'failed' && trace.tool_count === 2 && privateId &&
        !fresh.resumeSessionId && !fresh.options.agyResumeId && prompts() === 1;
      mem.updateThread(id, { model: 'Gemini Neon (Low)' });
      let blocked = false;
      try { ledger.getRetry(first.task_id, first.run_id, { resume: true }); } catch { blocked = true; }
      mem.updateThread(id, { model: 'Gemini Helium (Medium)' });
      const r = orch.retryExecution(first.task_id, first.run_id, { resume: true });
      const done = await r.promise;
      const result = ledger.listExecutions({ threadId: id })[0];
      let stale = false;
      try { ledger.getRetry(first.task_id, first.run_id, { resume: true }); } catch { stale = true; }
      return [safe && blocked && stale && done.assistant_message.content.includes('RESUMED_COMPLETE') &&
        result.id === first.task_id && !result.can_resume && prompts() === 1 && result.attempts.length === 2 &&
        result.attempts[0].input_message_id === result.attempts[1].input_message_id &&
        result.status === 'done', { safe, blocked, stale, status: result.status, prompts: prompts() }];
    } finally { resetCli(); }
  });
  check('继续时进程异常退出，不能把过程文本当作完成结果', async () => {
    const id = agyThread('续接不完整');
    synthetic('partial');
    try {
      const thread = mem.getThread(id);
      const msg = mem.appendMessage(id, { role: 'user', content: '核对已有文件' });
      const task = ledger.beginAttempt({ thread, attemptId: 'test_partial', inputId: msg.id,
        provider: thread.provider, model: thread.model, title: '检索', options: {} });
      ledger.finishAttempt('test_partial', 'failed', { detail: '等待超时', agySession: session });
      const run = orch.retryExecution(task.id, 'test_partial', { resume: true });
      const error = await run.promise.then(() => null, e => e);
      const result = ledger.getTask(task.id);
      return [result.status === 'failed' && error?.message.includes('未返回完整'), { status: result.status }];
    } finally { resetCli(); }
  });
  check('取消长检索立即释放任务，不能通过继续会话重放', async () => {
    const id = agyThread('取消长检索');
    synthetic('timeout');
    try {
      const first = orch.submitThreadTurn(id, '取消模拟检索');
      const finished = first.promise.catch(() => null);
      await delay(140);
      orch.stopThreadRun(id, { runId: first.run_id });
      await finished;
      const task = ledger.listExecutions({ threadId: id })[0];
      return [!task.can_resume && !task.can_retry && task.status === 'cancelled' && !orch.hasActiveRunsForThread(id),
        { status: task.status }];
    } finally { resetCli(); }
  });
  check('执行记录表及消息引用保持一致', () => {
    const sql = db.getDb();
    const foreignKeys = sql.prepare('PRAGMA foreign_key_check').all().length;
    const integrity = sql.prepare('PRAGMA integrity_check').get().integrity_check;
    const pending = sql.prepare("SELECT COUNT(*) AS n FROM execution_attempts WHERE status='running'").get().n;
    return [foreignKeys === 0 && integrity === 'ok' && !pending, { foreignKeys, integrity, pending }];
  });
  async function benchmark() {
    const { addSseClient } = await load('events');
    const sink = new EventEmitter();
    let bytes = 0,
      events = 0,
      received = '';
    sink.write = (frame) => {
      if (frame.startsWith('event: stream_delta')) {
        const data = JSON.parse(frame.split('\ndata: ')[1]);
        received = data.visible_text ?? received + data.delta;
        bytes += Buffer.byteLength(frame);
        events++;
      }
      return true;
    };
    addSseClient(sink);
    const start = performance.now();
    const progress = (idx, stage, data) => {
      const s = (performance.now() - start) / 1000;
      console.log(
        '[' +
          '█'.repeat(2 * idx) +
          '░'.repeat(10 - 2 * idx) +
          '] ' +
          idx * 20 +
          '% ' +
          idx +
          '/5 已用 ' +
          s.toFixed(2) +
          's | ' +
          (idx < 5 ? '各阶段负载不同，剩余时间暂无法估计' : '已完成') +
          ' | ' +
          stage +
          ' ' +
          JSON.stringify(data),
      );
    };
    for (const count of [100, 1000]) {
      bytes = 0;
      events = 0;
      received = '';
      packetCount = count;
      await orch.runThreadTurn(makeThread('流式采样'), '输出测试文本', routed);
      if (received !== '0123456789abcdefghij'.repeat(count)) throw Error('流式回复不完整');
      progress(count === 100 ? 1 : 2, 'SSE 发送给单客户端的未压缩字节', {
        events,
        bytes,
        sourceBytes: count * 20,
      });
    }
    sink.emit('close');
    packetCount = 1;
    const { vectorSearchMemories, upsertEntityVectorSync } = await load('vector-engine');
    const sql = db.getDb();
    // 仅重置此次生成的临时库向量，以精确控制样本数量。
    if (
      resolve(
        sql
          .prepare('PRAGMA database_list')
          .all()
          .find((d) => d.name === 'main').file,
      ) !== join(dir, 'data', 'prismclaw.db')
    )
      throw Error('性能测试拒绝使用非临时库');
    sql.exec("DELETE FROM memory_vectors WHERE entity_type='memory'");
    const ins = sql.prepare(
      "INSERT INTO memories(id,category,domain,title,content,created_at,updated_at) VALUES(?,'fact','general',?,?,?,?)",
    );
    let n = 0,
      i = 2;
    for (const size of [100, 1000, 5000]) {
      sql.exec('BEGIN');
      while (n < size) {
        n++;
        const id = 'synthetic_' + n,
          title = '模拟记录 ' + n;
        const content =
          ['jitter 关节运动学', 'git 工作树差异', '知识管理与文档写作', '数据预处理'][n % 4] +
          ' batch_' +
          n +
          ' 测试文本'.repeat(15);
        const t = new Date().toISOString();
        ins.run(id, title, content, t, t);
        upsertEntityVectorSync('memory', id, title + ' ' + content);
      }
      sql.exec('COMMIT');
      const samples = [];
      for (let j = 0; j < 23; j++) {
        const t = performance.now();
        vectorSearchMemories('关节运动学 jitter', { limit: 6 });
        if (j > 2) samples.push(performance.now() - t);
      }
      samples.sort((a, b) => a - b);
      progress(++i, '向量查询耗时，单位 ms', {
        vectors: size,
        samples: samples.length,
        median: +((samples[9] + samples[10]) / 2).toFixed(2),
        p95: +samples[18].toFixed(2),
      });
    }
  }
  let failed = 0,
    errors = 0,
    i = 0;
  const start = performance.now();
  for (const c of cases) {
    let label, note;
    try {
      const [ok, detail] = await c.run();
      label = ok ? '通过' : '需修复';
      if (!ok) failed++;
      note = detail;
    } catch (e) {
      label = '检查异常';
      errors++;
      note = e.message;
    }
    const elapsed = (performance.now() - start) / 1000;
    const pct = ++i / cases.length,
      bars = Math.floor(pct * 10);
    console.log(
      '[' +
        '█'.repeat(bars) +
        '░'.repeat(10 - bars) +
        '] ' +
        Math.round(pct * 100) +
        '% ' +
        i +
        '/' +
        cases.length +
        ' 已用 ' +
        elapsed.toFixed(2) +
        's 预计剩余 ' +
        ((elapsed * (1 - pct)) / pct).toFixed(2) +
        's | ' +
        c.label +
        ' | ' +
        label +
        ' ' +
        JSON.stringify(note),
    );
  }
  console.log('总计 ' + cases.length + ' 项，需修复 ' + failed + ' 项，检查异常 ' + errors + ' 项。');
  if (process.argv.includes('--bench')) await benchmark();
  process.exitCode = errors ? 2 : failed ? 1 : 0;
} finally {
  if (mock?.listening) mock.close();
  await delay(200);
  db?.closeDb();
  process.chdir(oldCwd);
  rmSync(dir, { recursive: true, force: true });
}
