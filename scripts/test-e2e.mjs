#!/usr/bin/env node
/**
 * PrismClaw End-to-End Automated Verification Suite (runs on isolated temp DB).
 */

import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prismclaw-e2e-'));
process.env.PRISMCLAW_DATA_DIR = tmpDir;

const { closeDb, getDb, getSettings, updateSettingSection, MEMORY_MIRROR_DIR } = await import('../server/db.mjs');
const {
  appendMessage,
  assembleWorkingContext,
  classifyTextCategory,
  compactThreadLeaf,
  condenseThreadDag,
  createSubThread,
  getDagOverview,
  lcmDescribe,
  lcmExpand,
  lcmGrep,
  listCategories,
  listCoreBlocks,
  listMemories,
  listMessages,
  listThreads,
  readThreadContextSnapshot,
  updateCoreBlock,
  upsertMemory,
} = await import('../server/memory-engine.mjs');
const {
  findHighlyMatchingReusableSubThread,
  foldSubThreadToMain,
  parsePrismActions,
  resolveDifficultyTierMatrix,
  resolveSubAgentModelRouting,
  runSleepTimeCycle,
  runThreadTurn,
  submitThreadTurn,
} = await import('../server/orchestrator.mjs');
const { formatCliError, getProvidersStatus } = await import('../server/providers.mjs');
const { discoverDeliverableMedia } = await import('../server/media-utils.mjs');
const { runPreDeliverGate } = await import('../server/hooks-engine.mjs');
const { startServer } = await import('../server/index.mjs');

let server = null;

try {
  console.log('1. Testing DB bootstrap & Letta Core Memory...');
  getDb();
  const blocks = listCoreBlocks();
  assert.ok(blocks.length >= 4, 'Expected at least 4 default Core Memory blocks');
  const updatedCore = updateCoreBlock('human', '测试用户偏好：黑曜石主题与 sk-secret1234567890abcdef', {
    updatedBy: 'test',
    mode: 'append',
  });
  assert.ok(updatedCore.content.includes('[REDACTED_API_KEY]'), 'Secret must be redacted in Core Memory');
  console.log('   ✓ Core Memory + Secret Redaction PASS');

  console.log('2. Testing Categorized Shared Memory + Conflict Supersede + CJK FTS5 + MEMORY.md mirror...');
  const oldMem = upsertMemory({
    category: 'decision',
    domain: 'storage',
    title: '初版缓存选型：使用内存数组保存历史',
    content: '初版计划只用内存保存上下文，重启后可能丢失。',
    tags: ['缓存', '旧方案'],
  });
  const newMem = upsertMemory({
    category: 'decision',
    domain: 'storage',
    title: '正式存储架构：SQLite WAL + Lossless-Claw 分层 DAG',
    content: '取代纯内存方案，所有原始消息不可变落盘至 SQLite WAL，并建立 CJK Bigram FTS5 索引支持毫秒级无损回溯。',
    tags: ['SQLite', 'LCM', '黑曜石工作台'],
    supersedes_id: oldMem.id,
  });
  const allMems = listMemories({ status: 'all' });
  const oldAfter = allMems.find((m) => m.id === oldMem.id);
  assert.equal(oldAfter.status, 'superseded', 'Old memory must be marked superseded');
  assert.equal(oldAfter.superseded_by_id, newMem.id, 'Old memory must link to replacing memory');

  const cjkHit = lcmGrep('黑曜石工作台 不可变落盘', { scope: 'memories' });
  assert.ok(cjkHit.memories.some((m) => m.id === newMem.id), 'CJK FTS5 search must recall new memory');
  assert.ok(fs.existsSync(path.join(MEMORY_MIRROR_DIR, 'MEMORY.md')), 'MEMORY.md mirror must exist');
  console.log('   ✓ Categorized Memory + Supersede + CJK FTS5 + Mirror PASS');

  console.log('3. Testing Lossless-Claw Immutable Store + Multi-Tier DAG Compaction + Verbatim Expand...');
  const sub = createSubThread({
    title: '深度测试：Lossless-Claw 多层摘要金字塔',
    goal: '验证多层 DAG 压缩与原始消息无损还原',
    category: 'architecture',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });

  const sentinelToken = 'UNIQUE_SENTINEL_EVIDENCE_99421';
  for (let i = 1; i <= 14; i++) {
    appendMessage(sub.id, {
      role: i % 2 === 1 ? 'user' : 'assistant',
      content:
        i === 3
          ? `第 ${i} 条关键原始证据：包含唯一校验标记 ${sentinelToken} 与长程上下文细节说明。`.repeat(3)
          : `第 ${i} 条测试对话消息：讨论多智能体长期记忆分级索引与并行子任务协作策略。`.repeat(3),
    });
  }

  const leaves = await compactThreadLeaf(sub.id, { chunkSize: 3, freshTailCount: 2, force: false });
  assert.ok(leaves.length >= 3, `Expected >= 3 depth-0 leaf summaries, got ${leaves.length}`);
  const condensed = await condenseThreadDag(sub.id, { fanout: 3 });
  assert.ok(condensed.length >= 1, `Expected >= 1 depth-1 condensed summary, got ${condensed.length}`);
  assert.equal(condensed[0].depth, 1, 'Condensed node must have depth=1');

  const desc = lcmDescribe(condensed[0].id);
  assert.equal(desc.children.length, 3, 'Depth-1 node must point to 3 depth-0 children');

  const expanded = lcmExpand(condensed[0].id);
  assert.ok(expanded.messages.length >= 9, `Expected >= 9 verbatim raw messages restored, got ${expanded.messages.length}`);
  assert.ok(
    expanded.messages.some((m) => m.content.includes(sentinelToken)),
    'Lossless expand from Depth-1 node MUST restore exact verbatim original sentinel message!'
  );

  const ctx = assembleWorkingContext(sub.id);
  assert.ok(ctx.metrics.savedTokens > 0, 'Working context must show positive token savings');
  console.log(
    `   ✓ LCM DAG Depth 0 (${leaves.length}) -> Depth 1 (${condensed.length}) -> Restored ${expanded.messages.length} verbatim msgs (saved ${ctx.metrics.savedTokens} tok) PASS`
  );

  console.log('4. Testing Perpetual Main Orchestrator Parallel Dispatch + Context Folding + Sleep-Time...');
  const turn = await runThreadTurn('main', '帮我并行拆分并规划一套反重力黑曜石工作台的调研与开发实现方案', {
    providerOverride: 'simulator',
    modelOverride: 'prism-sim-orchestrator',
  });
  assert.ok(turn.dispatched.length >= 2, `Expected >= 2 dispatched sub-threads, got ${turn.dispatched.length}`);

  // Wait briefly for async parallel sub-threads (simulator takes ~450ms) to finish and fold back to Main
  await new Promise((r) => setTimeout(r, 1800));
  const threadsAfter = listThreads();
  const dispatchedDone = turn.dispatched.every((d) => threadsAfter.find((t) => t.id === d.id)?.fold_summary);
  assert.ok(dispatchedDone, 'Dispatched sub-threads must automatically fold summaries back to Main');

  const sleepRes = await runSleepTimeCycle({ forceCompact: true, trigger: 'test' });
  assert.ok(sleepRes.threads_scanned >= 3, 'Sleep-Time cycle must scan Main and all Sub-Threads');
  console.log('   ✓ Parallel Dispatch + Auto Context-Folding + Sleep-Time Consolidation PASS');

  console.log('5. Testing Official Providers Discovery & Live HTTP Server Bootstrap...');
  const provStatus = await getProvidersStatus({ forceRefresh: true });
  const agy = provStatus.providers.find((p) => p.id === 'antigravity');
  const codex = provStatus.providers.find((p) => p.id === 'codex');
  console.log(`   - Antigravity CLI: installed=${agy.installed}, auth=${agy.authenticated}, models=${agy.models.length}`);
  console.log(`   - GPT Codex CLI:   installed=${codex.installed}, auth=${codex.authenticated}, models=${codex.models.length}`);
  if (process.env.CI !== 'true') {
    assert.ok(agy.installed && agy.authenticated, 'Official Antigravity CLI should be detected and ready');
    assert.ok(codex.installed && codex.authenticated, 'Official Codex CLI ChatGPT login should be detected and ready');
  } else {
    assert.ok(agy && codex, 'Provider descriptors must always be returned in CI');
  }

  server = await startServer(0, '127.0.0.1');
  const testPort = server.address().port;
  await assert.rejects(startServer(testPort, '127.0.0.1'), { code: 'EADDRINUSE' });
  const demoKey = 'test-only-credential';
  updateSettingSection('providers', { openaiCompatBaseUrl: '', openaiCompatApiKey: demoKey });
  const bootRes = await fetch(`http://127.0.0.1:${testPort}/api/bootstrap`);
  assert.equal(bootRes.status, 200);
  const bootJson = await bootRes.json();
  assert.ok(bootJson.threads.length >= 4, 'Bootstrap should include Main + Sub-Threads');
  assert.ok(bootJson.dag.stats.summary_nodes >= 4, 'Bootstrap DAG should include multi-tier summaries');

  assert.equal(bootJson.settings.providers.openaiCompatKeyConfigured, true);
  assert.ok(!JSON.stringify(bootJson).includes(demoKey));
  const settingsUrl = `http://127.0.0.1:${testPort}/api/settings`;
  const publicProviders = (await (await fetch(settingsUrl)).json()).providers;
  assert.ok(!('openaiCompatApiKey' in publicProviders));
  const saveProviders = async providers => {
    const response = await fetch(settingsUrl, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providers }),
    });
    assert.equal(response.status, 200);
    assert.ok(!(await response.text()).includes(demoKey));
  };
  await saveProviders(publicProviders);
  assert.equal(getSettings().providers.openaiCompatApiKey, demoKey);
  await saveProviders({ openaiCompatBaseUrl: `http://127.0.0.1:${testPort}/mock` });
  assert.equal(getSettings().providers.openaiCompatApiKey, '');
  await saveProviders({ openaiCompatBaseUrl: '' });

  const uiRes = await fetch(`http://127.0.0.1:${testPort}/`);
  assert.equal(uiRes.status, 200);
  const uiHtml = await uiRes.text();
  assert.ok(uiHtml.includes('Corda'), 'Built Corda Obsidian Prism UI HTML should be served at /');
  console.log('   ✓ HTTP API + Static Obsidian UI Bundle + Official CLI Discovery PASS');

  console.log('6. Testing Native Local Codex + Antigravity Skills Integration...');
  assert.ok(bootJson.skills_catalog, 'Bootstrap must include skills_catalog');
  const skillsRes = await fetch(`http://127.0.0.1:${testPort}/api/skills`);
  assert.equal(skillsRes.status, 200);
  const skillsJson = await skillsRes.json();
  if (process.env.CI !== 'true') {
    assert.ok(bootJson.skills_catalog.total > 0, `Expected >0 local skills discovered, got ${bootJson.skills_catalog.total}`);
  }
  if (skillsJson.skills.length > 0) {
    const firstSkill = skillsJson.skills[0];
    const detailRes = await fetch(`http://127.0.0.1:${testPort}/api/skills/${encodeURIComponent(firstSkill.id)}`);
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.ok(detailJson.skill.content.length > 20, 'Skill detail must load SKILL.md content');
    console.log(
      `   ✓ Discovered ${skillsJson.total} deduplicated local skills across ${skillsJson.roots.length} roots (sample: ${firstSkill.name} [${firstSkill.source_labels.join('/')}]) PASS`
    );
  } else {
    console.log(`   ✓ Skills catalog API healthy in clean CI environment (0 local skills across ${skillsJson.roots.length} roots) PASS`);
  }

  console.log('7. Testing YOLO Immersive Mode (Settings, Quota API, Live Terminal Exec, Brief/Artifact Routing)...');
  const patchYoloRes = await fetch(`http://127.0.0.1:${testPort}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ yolo: { enabled: true, showTerminalCard: true, showThinkingRibbon: true, autoRouteArtifacts: true } }),
  });
  assert.equal(patchYoloRes.status, 200);
  const patchedSettings = await patchYoloRes.json();
  assert.equal(patchedSettings.yolo.enabled, true, 'YOLO setting must persist as enabled');

  const quotaRes = await fetch(`http://127.0.0.1:${testPort}/api/quota`);
  assert.equal(quotaRes.status, 200);
  const quotaJson = await quotaRes.json();
  assert.ok(Array.isArray(quotaJson.agy_quotas), 'Quota API must return agy_quotas array');
  assert.ok(quotaJson.local_stats && typeof quotaJson.local_stats.total_messages === 'number', 'Quota API must return local_stats');

  const termRes = await fetch(`http://127.0.0.1:${testPort}/api/terminal/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: 'echo prismclaw-yolo-ok' }),
  });
  assert.equal(termRes.status, 200);
  const termJson = await termRes.json();
  assert.equal(termJson.exit_code, 0, 'Terminal exec must exit 0');
  assert.equal(termJson.stdout.trim(), 'prismclaw-yolo-ok', 'Terminal exec must return exact stdout');

  const yoloTurn = await runThreadTurn('main', '输出一份详细的架构对比与代码示例报告', {
    providerOverride: 'simulator',
    modelOverride: 'prism-sim-orchestrator',
  });
  assert.ok(yoloTurn.assistant_message?.meta?.yolo_brief, 'YOLO turn must extract concise yolo_brief');
  assert.ok(
    Array.isArray(yoloTurn.assistant_message?.meta?.yolo_artifacts) &&
      yoloTurn.assistant_message.meta.yolo_artifacts.length >= 1,
    'YOLO turn must extract structured yolo_artifacts for the right rail'
  );
  console.log(
    `   ✓ YOLO Settings + Quota (${quotaJson.agy_quotas.length} agy meters) + Live Terminal Exec + Brief/Artifacts (${yoloTurn.assistant_message.meta.yolo_artifacts.length} cards) PASS`
  );

  console.log('8. Testing Dynamic Domain Category Creation (Robotic Arm) + Cross-Category Shared Memory & Context Access...');
  const armTurn = await runThreadTurn(
    'main',
    '新增一个6自由度机械臂的开发任务，包含URDF构建、运动学求解与可视化仿真',
    {
      providerOverride: 'simulator',
      modelOverride: 'prism-sim-orchestrator',
    }
  );
  const catsAfterArm = listCategories();
  const armCat = catsAfterArm.find((c) => c.slug === 'robotic-arm');
  assert.ok(armCat && armCat.name === '机械臂', 'Dynamic category robotic-arm (机械臂) must be created automatically');
  assert.ok(armTurn.dispatched.length >= 3, `Expected >= 3 robotic-arm sub-threads dispatched, got ${armTurn.dispatched.length}`);
  assert.ok(
    armTurn.dispatched.every((t) => t.category === 'robotic-arm'),
    'All URDF / Kinematics / Visualization sub-threads must be classified under robotic-arm'
  );
  // Future robotic tasks must auto-classify into the dynamically created robotic-arm category!
  const autoArmCat = classifyTextCategory('优化机械臂URDF连杆碰撞检测与逆解精度');
  assert.equal(autoArmCat.category, 'robotic-arm', 'classifyTextCategory must dynamically match newly created category');

  // Wait for the 3 robotic-arm sub-threads to complete, write shared memories, and fold back
  await new Promise((r) => setTimeout(r, 2000));
  const armMems = listMemories({ domain: 'robotic-arm', status: 'active' });
  assert.ok(armMems.length >= 2, `Expected >= 2 active shared memories in robotic-arm domain, got ${armMems.length}`);

  // Create an UNRELATED category sub-thread (category: design) and verify it can retrieve robotic-arm shared memories & context!
  const designSub = createSubThread({
    title: '控制面板前端交互设计',
    goal: '设计通用控制台界面，并在需要时跨分类引用硬件/机械臂参数',
    category: 'design',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  const crossHits = lcmGrep('URDF 关节 运动学', { scope: 'all', excludeThreadId: designSub.id, limit: 8 });
  assert.ok(
    crossHits.memories.some((m) => m.domain === 'robotic-arm'),
    'Cross-category lcmGrep must discover shared memories from robotic-arm domain'
  );
  assert.ok(
    crossHits.messages.some((m) => m.thread_category === 'robotic-arm'),
    'Cross-category lcmGrep must discover sibling messages from robotic-arm category'
  );

  const crossTurn = await runThreadTurn(
    designSub.id,
    '请参考之前机械臂类别下 URDF 关节命名和运动学求解器接口，设计前端操控面板的数据绑定方案',
    {
      providerOverride: 'simulator',
      modelOverride: 'prism-sim-orchestrator',
    }
  );
  assert.equal(
    crossTurn.assistant_message?.meta?.recalled_evidence,
    true,
    'Unrelated design sub-thread must successfully execute cross-category read_thread_context recall'
  );
  assert.ok(
    /joint1\.\.joint6|URDF|FK\/IK/i.test(crossTurn.assistant_message?.content || ''),
    'Unrelated design sub-thread reply must incorporate robotic-arm cross-category deliverables'
  );

  const snapRes = await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(armTurn.dispatched[0].id)}/snapshot`);
  assert.equal(snapRes.status, 200);
  const snapJson = await snapRes.json();
  assert.ok(snapJson.snapshots?.[0]?.thread?.category === 'robotic-arm', 'Thread snapshot API must return robotic-arm thread context');
  const catSnap = readThreadContextSnapshot({ category: '机械臂' }, { actorThreadId: designSub.id });
  assert.ok(catSnap && catSnap.snapshots.length >= 3, 'readThreadContextSnapshot by category name must return all 3 robotic-arm sub-threads');
  console.log(
    `   ✓ Dynamic Category [${armCat.name}] (${armTurn.dispatched.length} sub-threads) + Auto-Classify + Cross-Category Shared Memory & Context Access PASS`
  );

  console.log('9. Testing Perpetual Single-Thread Task Disambiguation (clarify_intent) & One-Click Resolve...');
  const ambTurn = await runThreadTurn('main', '继续优化一下刚才那个机械臂任务', {
    providerOverride: 'simulator',
    modelOverride: 'prism-sim-orchestrator',
  });
  assert.equal(ambTurn.dispatched.length, 0, 'Ambiguous continuation prompt must NOT blind-dispatch any sub-thread');
  const clar = ambTurn.assistant_message?.meta?.clarification;
  assert.ok(clar && Array.isArray(clar.options) && clar.options.length >= 4, 'Must return structured clarification options');
  const continueOpts = clar.options.filter((o) => o.kind === 'continue_subthread' && o.thread_id);
  assert.ok(continueOpts.length >= 2, `Expected >= 2 candidate continue_subthread options, got ${continueOpts.length}`);
  assert.ok(clar.options.some((o) => o.kind === 'new_subthread'), 'Must include new_subthread escape option');
  assert.ok(clar.options.some((o) => o.kind === 'direct_main'), 'Must include direct_main escape option');

  const chosenOpt = continueOpts[1];
  const resolveRes = await fetch(`http://127.0.0.1:${testPort}/api/threads/main/clarify-resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message_id: ambTurn.assistant_message.id,
      option_id: chosenOpt.id,
      kind: chosenOpt.kind,
      thread_id: chosenOpt.thread_id,
      label: chosenOpt.label,
      followup_prompt: chosenOpt.followup_prompt,
      custom_text: '重点核对奇异点检测与收敛阈值',
      provider: 'simulator',
      model: 'prism-sim-orchestrator',
      sync: true,
    }),
  });
  assert.equal(resolveRes.status, 200, 'Sync clarify-resolve must return HTTP 200');
  const resolveJson = await resolveRes.json();
  assert.equal(resolveJson.resolved, true);
  assert.equal(resolveJson.target_thread_id, chosenOpt.thread_id, 'Must execute the EXACT confirmed sub-thread');
  assert.ok(resolveJson.clarification?.resolved?.option_id === chosenOpt.id, 'Clarification state must be locked in SQLite');

  // Idempotency check: re-submitting same clarification message must return already_resolved
  const dupRes = await fetch(`http://127.0.0.1:${testPort}/api/threads/main/clarify-resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message_id: ambTurn.assistant_message.id, option_id: chosenOpt.id, sync: true }),
  });
  const dupJson = await dupRes.json();
  assert.equal(dupJson.already_resolved, true, 'Repeated resolve must be idempotent');
  console.log(
    `   ✓ Single-Thread Disambiguation (${continueOpts.length} candidates + escape hatches) + Exact Target Resolve (${chosenOpt.thread_id}) PASS`
  );

  console.log('10. Testing Scheme D: Non-Blocking Concurrent Main Runs, Per-runId Abort & Sub-Thread Serial Queue...');
  // 10a. Fire 2 parallel turns on `main` simultaneously
  const [c1Res, c2Res] = await Promise.all([
    fetch(`http://127.0.0.1:${testPort}/api/threads/main/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '快速问候并发任务一号：请问你好吗',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
        queue_mode: 'parallel',
      }),
    }),
    fetch(`http://127.0.0.1:${testPort}/api/threads/main/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '快速问候并发任务二号：汇总当前系统状态',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
        queue_mode: 'parallel',
      }),
    }),
  ]);
  assert.equal(c1Res.status, 202);
  assert.equal(c2Res.status, 202);
  const c1 = await c1Res.json();
  const c2 = await c2Res.json();
  assert.equal(c1.queued, false, 'Main concurrent turn #1 must launch immediately');
  assert.equal(c2.queued, false, 'Main concurrent turn #2 must launch immediately without blocking');
  assert.ok(c1.run_id && c2.run_id && c1.run_id !== c2.run_id, 'Concurrent main turns must get distinct run_ids');

  const hDuring = await (await fetch(`http://127.0.0.1:${testPort}/api/health`)).json();
  const liveMainIds = (hDuring.active_run_details || []).filter((r) => r.thread_id === 'main').map((r) => r.run_id);
  assert.ok(liveMainIds.includes(c1.run_id) && liveMainIds.includes(c2.run_id), 'Health snapshot must list both live concurrent main run_ids');

  // 10b. Queue a sequential follow-up (#3) + a throwaway (#4) and cancel #4
  const c3Res = await fetch(`http://127.0.0.1:${testPort}/api/threads/main/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: '排队跟进任务三号：简单回答收到即可',
      provider: 'simulator',
      model: 'prism-sim-orchestrator',
      queue_mode: 'queue',
    }),
  });
  const c3 = await c3Res.json();
  assert.equal(c3.queued, true, 'queue_mode="queue" while main is busy must enqueue cleanly');
  assert.ok(c3.queue_id, 'Queued main turn must receive queue_id');

  const c4 = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/main/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '待取消的排队任务四号',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
        queue_mode: 'queue',
      }),
    })
  ).json();
  assert.equal(c4.queued, true);
  const cancelRes = await (
    await fetch(`http://127.0.0.1:${testPort}/api/queue/${encodeURIComponent(c4.queue_id)}`, { method: 'DELETE' })
  ).json();
  assert.equal(cancelRes.cancelled, true, 'DELETE /api/queue/:queueId must cancel queued turn cleanly');

  // 10c. Abort ONLY c1.run_id and verify c2.run_id survives and finishes!
  const stopOneRes = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/main/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_id: c1.run_id }),
    })
  ).json();
  assert.equal(stopOneRes.stopped, true, 'Stopping individual run_id must succeed');

  const hAfterStopOne = await (await fetch(`http://127.0.0.1:${testPort}/api/health`)).json();
  const stillRunning = (hAfterStopOne.active_run_details || []).map((r) => r.run_id);
  assert.ok(!stillRunning.includes(c1.run_id), 'Aborted run_id must be removed immediately');
  assert.ok(stillRunning.includes(c2.run_id), 'Sibling concurrent run_id must continue uninterrupted');

  // Wait for c2 and queued c3 to drain cleanly
  for (let i = 0; i < 40; i++) {
    const h = await (await fetch(`http://127.0.0.1:${testPort}/api/health`)).json();
    if ((h.active_run_details || []).length === 0 && (h.pending_queues || []).length === 0) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const mainAfter = listMessages('main', { limit: 120 });
  assert.ok(
    mainAfter.some((m) => m.role === 'assistant' && m.meta?.run_id === c2.run_id),
    'Surviving sibling main run c2 must persist its assistant reply'
  );
  assert.ok(
    mainAfter.some((m) => m.role === 'user' && m.content.includes('排队跟进任务三号')),
    'Queued main turn c3 must automatically drain and execute after active runs finish'
  );
  assert.ok(
    !mainAfter.some((m) => m.content.includes('待取消的排队任务四号')),
    'Cancelled queued turn c4 must leave zero orphaned messages in SQLite'
  );

  // 10d. Sub-thread serial queue protection (2 rapid sends to same sub-thread must serialize safely)
  const [s1, s2] = await Promise.all([
    fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(designSub.id)}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '子对话串行第一轮：检查色彩变量',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
      }),
    }).then((r) => r.json()),
    fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(designSub.id)}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '子对话串行第二轮：输出校验结论',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
      }),
    }).then((r) => r.json()),
  ]);
  assert.equal(s1.queued, false, 'First sub-thread turn must start immediately');
  assert.equal(s2.queued, true, 'Second concurrent send to same sub-thread must auto-queue to protect workspace');
  assert.equal(s2.position, 1);

  for (let i = 0; i < 40; i++) {
    const h = await (await fetch(`http://127.0.0.1:${testPort}/api/health`)).json();
    if ((h.active_run_details || []).length === 0 && (h.pending_queues || []).length === 0) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const subMsgsAfter = listMessages(designSub.id, { limit: 60 });
  assert.ok(
    subMsgsAfter.some((m) => m.role === 'user' && m.content.includes('子对话串行第二轮')),
    'Queued sub-thread turn must drain and execute automatically'
  );
  console.log(
    `   ✓ Non-Blocking Main Concurrency (${c1.run_id}, ${c2.run_id}) + Isolated Per-runId Abort + Queue Drain/Cancel + Sub-Thread Serial Queue PASS`
  );

  console.log('11. Testing Final Deliverables, Local Media Security & Ultra-Concise Main Completion Briefs...');
  const mediaDir = path.join(tmpDir, 'cat_stickers_test');
  fs.mkdirSync(mediaDir, { recursive: true });
  const tinyGif = Buffer.from(
    'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    'base64'
  );
  const gifPath = path.join(mediaDir, '01_cat_wave.gif');
  fs.writeFileSync(gifPath, tinyGif);

  // Valid local media under /tmp must return 200 image/gif
  const okMediaRes = await fetch(
    `http://127.0.0.1:${testPort}/api/local-media?path=${encodeURIComponent(gifPath)}`
  );
  assert.equal(okMediaRes.status, 200, 'Valid safe local GIF must return HTTP 200');
  assert.equal(okMediaRes.headers.get('content-type'), 'image/gif');

  // Sensitive / out-of-bounds files must be blocked with 403
  const blockedRes = await fetch(
    `http://127.0.0.1:${testPort}/api/local-media?path=${encodeURIComponent('/etc/passwd')}`
  );
  assert.equal(blockedRes.status, 403, 'Out-of-bounds system files must return HTTP 403');

  // Fold sub-thread referencing the generated GIF -> must deliver media + ultra-concise main brief
  const stickerSub = createSubThread({
    title: '小猫动态表情包测试',
    goal: `生成动图到 ${mediaDir}`,
    category: 'design',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  const foldOut = foldSubThreadToMain(
    stickerSub.id,
    `已完成表情包绘制，成品保存在 ${gifPath}，共 1 款动图并包含 240px 与 512px 双尺寸细节参数。`,
    {
      fullContent: `## 完整表情包交付清单\n\n| 编号 | 动作 | 文件 |\n| --- | --- | --- |\n| 01 | 挥手打招呼 | \`${gifPath}\` |\n`,
    }
  );
  assert.ok(foldOut.deliverable, 'foldSubThreadToMain must emit structured deliverable');
  assert.equal(foldOut.deliverable.tier, 'final');
  assert.ok(
    foldOut.deliverable.media.some((m) => m.kind === 'gif' && m.path === gifPath),
    'Deliverable must automatically discover generated GIF media'
  );
  assert.ok(
    foldOut.fold_message.meta?.yolo_brief &&
      foldOut.fold_message.meta.yolo_brief.includes('已完成') &&
      foldOut.fold_message.meta.yolo_brief.length <= 60 &&
      !foldOut.fold_message.meta.yolo_brief.includes('512px'),
    `Main completion brief must stay ultra-concise without internal details, got: ${foldOut.fold_message.meta?.yolo_brief}`
  );

  const delivRes = await (await fetch(`http://127.0.0.1:${testPort}/api/deliverables`)).json();
  assert.ok(
    Array.isArray(delivRes.deliverables) && delivRes.deliverables.some((d) => d.thread_id === stickerSub.id),
    'GET /api/deliverables must include completed sub-thread final deliverable'
  );
  console.log(
    `   ✓ Final Deliverables (${delivRes.deliverables.length}) + Local Media Safe Serving + Ultra-Concise Brief ("${foldOut.fold_message.meta.yolo_brief}") PASS`
  );

  console.log('12. Testing CLI Error Unwrapping, Strict Media Provenance Isolation & Smart Sub-Thread Reuse...');
  // 12a. Structured CLI error object must never become "[object Object]"
  const errStr = formatCliError({
    code: 'PERMISSION_DENIED',
    message: 'permission check failed for mcp project_memory_upsert',
  });
  assert.ok(errStr.includes('permission check failed') && !errStr.includes('[object Object]'));
  assert.equal(formatCliError('[object Object]'), '');

  // 12b. Strict provenance isolation: read_file on old cat_dir must NOT pollute new husky_dir deliverables!
  const oldRefDir = path.join(tmpDir, 'ref_old_cat');
  const newOutDir = path.join(tmpDir, 'out_new_husky');
  fs.mkdirSync(oldRefDir, { recursive: true });
  fs.mkdirSync(newOutDir, { recursive: true });
  const oldGif = path.join(oldRefDir, '01_old_cat.gif');
  const newGif = path.join(newOutDir, '01_new_husky.gif');
  fs.writeFileSync(oldGif, tinyGif);
  // Backdate old reference GIF by 10 minutes
  const oldTime = new Date(Date.now() - 600_000);
  fs.utimesSync(oldGif, oldTime, oldTime);
  const turnStart = Date.now();
  fs.writeFileSync(newGif, tinyGif);

  const isolatedMedia = discoverDeliverableMedia({
    finalTexts: [`已完成哈士奇表情包绘制，成品保存在 ${newGif}`],
    fallbackTexts: [`参考 ${oldRefDir}`],
    toolSteps: [
      { name: 'read_file', parameters: { Path: oldGif } },
      { name: 'run_command', command: `ls ${oldRefDir}`, output_preview: oldGif },
      { name: 'write_file', parameters: { Path: path.join(newOutDir, 'preview.html') } },
    ],
    turnStartedAt: turnStart,
    turnEndedAt: Date.now(),
  });
  assert.ok(
    isolatedMedia.some((m) => m.path === newGif),
    'Current turn written GIF must be discovered'
  );
  assert.ok(
    !isolatedMedia.some((m) => m.path === oldGif),
    'Read-only reference GIF from old directory MUST NOT contaminate current turn deliverable'
  );

  // 12c. High-affinity sub-thread smart reuse & title generalization without false merges
  const reusePool = [
    { id: 'sub_cat1', kind: 'sub', title: '小猫动态表情包绘制与动图生成', category: 'design' },
    { id: 'sub_res1', kind: 'sub', title: '开源 Agent 项目 GitHub Star 榜实时调研', category: 'research' },
    { id: 'sub_arm1', kind: 'sub', title: '机械臂 URDF 构建', category: 'robotic-arm' },
  ];
  const reuseMatch = findHighlyMatchingReusableSubThread(
    { title: '哈士奇动态表情包绘制与动图生成', category: 'design' },
    '再帮我画一套哈士奇动态表情包',
    { existingSubs: reusePool }
  );
  assert.equal(reuseMatch?.thread?.id, 'sub_cat1', 'Highly matching sticker workflow must auto-reuse existing sub-thread');
  assert.equal(reuseMatch?.generalizedTitle, '动态表情包绘制与动图生成', 'Reused workflow title should generalize cleanly');

  const noReuseResearch = findHighlyMatchingReusableSubThread(
    { title: '最新 VLA 模型前沿进展与核心特点调研', category: 'research' },
    '调研最新 VLA 模型',
    { existingSubs: reusePool }
  );
  assert.equal(noReuseResearch, null, 'Distinct research topics must NOT falsely merge');

  const noReuseFanout = findHighlyMatchingReusableSubThread(
    { title: '机械臂运动学求解', category: 'robotic-arm' },
    '拆分机械臂运动学',
    { existingSubs: reusePool, totalDispatchesInTurn: 3 }
  );
  assert.equal(noReuseFanout, null, 'Distinct modules in parallel decomposition must NOT falsely merge');

  console.log(
    `   ✓ Error Unwrap ("${errStr.slice(0, 42)}...") + Zero Reference Contamination + Smart Sub-Thread Reuse ("${reuseMatch.generalizedTitle}") PASS`
  );

  console.log('13. Testing Deferred Coalesced Delivery for Appended Requirements & Safe <prism_action> Parsing...');
  // 13a. Unclosed backticked <prism_action> mention inside prose must NEVER swallow a report!
  const reportWithBacktickMention = [
    '准备写入共享记忆，注意在回复末尾附带 `<prism_action type="memory_upsert">` 即可。',
    '',
    '# 2026 大模型开闭源分榜完整报告',
    '这是一份不能被截断的完整核心正文内容：包含闭源旗舰榜、开源权重榜与协议边界。',
    '',
    '<prism_action type="memory_upsert">{"category":"fact","domain":"research","title":"2026开闭源基线","content":"完整基线结论"}</prism_action>',
  ].join('\n');
  const parsed = parsePrismActions(reportWithBacktickMention);
  assert.ok(
    parsed.cleanText.includes('# 2026 大模型开闭源分榜完整报告') &&
      parsed.cleanText.includes('包含闭源旗舰榜、开源权重榜与协议边界'),
    'parsePrismActions must NEVER delete report prose between a backticked example tag and the real closing tag!'
  );
  assert.equal(parsed.actions.length, 1, 'Should extract exactly the 1 real trailing JSON action');
  assert.equal(parsed.actions[0].payload?.title, '2026开闭源基线');

  // 13b. Appending requirements while a sub-thread is STILL running must defer Turn 1's fold,
  // coalesce multiple queued addenda into ONE refinement turn, and produce ONLY ONE fold in `main`!
  const coalSub = createSubThread({
    title: '大模型开闭源分榜合并交付测试',
    goal: '调研大模型榜单排行',
    category: 'research',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  const mainFoldsBefore = listMessages('main', { limit: 200 }).filter(
    (m) => m.role === 'fold' && m.meta?.from_thread_id === coalSub.id
  ).length;
  assert.equal(mainFoldsBefore, 0);

  // Launch Turn 1 (running) and immediately enqueue 2 rapid appended requirements while Turn 1 is in-flight!
  const t1 = submitThreadTurn(coalSub.id, '调研最新大模型进展与榜单排行', {
    providerOverride: 'simulator',
    modelOverride: 'prism-sim-orchestrator',
    autoFoldToMain: true,
    dispatchedFromMain: true,
  });
  const a1 = submitThreadTurn(coalSub.id, '追加要求1：排行需要严格分开源和闭源', {
    providerOverride: 'simulator',
    modelOverride: 'prism-sim-orchestrator',
    autoFoldToMain: true,
    dispatchedFromMain: true,
    isAppendedRequirement: true,
    supersedesPriorDeliverable: true,
  });
  const a2 = submitThreadTurn(coalSub.id, '追加要求2：补充各模型开源协议与定价', {
    providerOverride: 'simulator',
    modelOverride: 'prism-sim-orchestrator',
    autoFoldToMain: true,
    dispatchedFromMain: true,
    isAppendedRequirement: true,
    supersedesPriorDeliverable: true,
  });
  assert.equal(t1.queued, false);
  assert.equal(a1.queued, true);
  assert.equal(a2.queued, true);

  await Promise.all([t1.promise, a1.promise, a2.promise]);

  const coalFolds = listMessages('main', { limit: 200 }).filter(
    (m) => m.role === 'fold' && m.meta?.from_thread_id === coalSub.id
  );
  assert.equal(
    coalFolds.length,
    1,
    `In-flight appended requirements must produce ONLY 1 unified final fold in main, got ${coalFolds.length}`
  );
  assert.equal(
    coalFolds[0].meta?.deliverable?.supersedes_thread_deliverable,
    true,
    'Unified final deliverable should carry supersedes_thread_deliverable=true'
  );
  const coalSubUsers = listMessages(coalSub.id, { limit: 20 }).filter((m) => m.role === 'user');
  assert.equal(
    coalSubUsers.length,
    2,
    `2 rapid queued addenda should coalesce into 1 merged refinement turn (total 2 user msgs, got ${coalSubUsers.length})`
  );
  assert.ok(
    coalSubUsers[1].content.includes('追加要求1') && coalSubUsers[1].content.includes('追加要求2'),
    'Coalesced turn must contain both appended requirements'
  );
  console.log(
    `   ✓ Safe <prism_action> Parser + Deferred Coalesced Delivery (3 turns -> 1 unified final fold in main) PASS`
  );

  console.log('14. Testing P0 Local API CSRF/Origin Hardening & Sandboxed HTML Preview with Sibling Assets...');
  const tokenMatch = uiHtml.match(/<meta\s+name="corda-token"\s+content="([^"]+)"/i);
  assert.ok(tokenMatch && tokenMatch[1].length >= 32, 'index.html must inject per-session corda-token meta tag');
  const cordaToken = tokenMatch[1];
  const historyUrl = `http://127.0.0.1:${testPort}/api/executions`;
  const history = await (await fetch(`${historyUrl}?threadId=${coalSub.id}`)).json();
  const completed = history.tasks.find(t => t.status === 'done');
  assert.ok(completed?.active_attempt_id && completed.attempts[0].result_message_id);
  assert.ok(history.tasks.every(t => t.thread_id === coalSub.id));
  assert.ok(!JSON.stringify(history).includes('options_json'));
  const staleRetry = await fetch(`${historyUrl}/${completed.id}/retry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
    body: JSON.stringify({ attempt_id: completed.active_attempt_id }),
  });
  assert.equal(staleRetry.status, 409, 'Completed work cannot be replayed through retry');

  // Cross-site Origin must be rejected (403)
  const evilOriginRes = await fetch(`http://127.0.0.1:${testPort}/api/terminal/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ command: 'echo pwn' }),
  });
  assert.equal(evilOriginRes.status, 403, 'Foreign Origin must be blocked with 403');

  // Sec-Fetch-Site: cross-site must be rejected (403)
  const crossSiteRes = await fetch(`http://127.0.0.1:${testPort}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
    body: JSON.stringify({}),
  });
  assert.equal(crossSiteRes.status, 403, 'Sec-Fetch-Site: cross-site must be blocked with 403');

  // Browser-originating mutating request without X-Corda-Token must be rejected (403), with token succeeds (200)
  const noTokRes = await fetch(`http://127.0.0.1:${testPort}/api/terminal/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${testPort}` },
    body: JSON.stringify({ command: 'echo no-token' }),
  });
  assert.equal(noTokRes.status, 403, 'Browser mutating request without X-Corda-Token must return 403');

  const withTokRes = await fetch(`http://127.0.0.1:${testPort}/api/terminal/exec`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: `http://127.0.0.1:${testPort}`,
      'X-Corda-Token': cordaToken,
    },
    body: JSON.stringify({ command: 'echo token-ok' }),
  });
  assert.equal(withTokRes.status, 200, 'Browser mutating request with valid X-Corda-Token must return 200');

  // Sandboxed .html preview + sibling relative GIF asset loading + traversal block
  const htmlSubDir = path.join(mediaDir, 'sub');
  fs.mkdirSync(htmlSubDir, { recursive: true });
  fs.writeFileSync(path.join(htmlSubDir, 'sibling.gif'), tinyGif);
  const previewHtmlPath = path.join(mediaDir, 'preview.html');
  fs.writeFileSync(previewHtmlPath, '<!doctype html><html><head><title>Preview</title></head><body><img src="sub/sibling.gif"></body></html>');

  const htmlRes = await fetch(`http://127.0.0.1:${testPort}/api/local-media?path=${encodeURIComponent(previewHtmlPath)}`);
  assert.equal(htmlRes.status, 200);
  const csp = htmlRes.headers.get('content-security-policy') || '';
  assert.ok(csp.includes('sandbox allow-scripts') && csp.includes("connect-src 'none'"), `Expected sandbox CSP, got: ${csp}`);
  const htmlBody = await htmlRes.text();
  const baseMatch = htmlBody.match(/<base href="(\/api\/local-media-dir\/[^"]+)"/i);
  assert.ok(baseMatch, 'Sandboxed HTML must inject <base href="/api/local-media-dir/...">');

  const siblingAssetRes = await fetch(`http://127.0.0.1:${testPort}${baseMatch[1]}sub/sibling.gif`);
  assert.equal(siblingAssetRes.status, 200, 'Sibling relative asset under preview.html dir must return 200');
  assert.equal(siblingAssetRes.headers.get('content-type'), 'image/gif');

  const traversalRes = await fetch(`http://127.0.0.1:${testPort}${baseMatch[1]}..%2F..%2Fetc%2Fpasswd`);
  assert.equal(traversalRes.status, 403, 'Directory traversal via local-media-dir must be blocked with 403');
  console.log('   ✓ CSRF/Origin/Token Defense + Sandboxed HTML Preview + Safe Relative Sibling Assets PASS');

  console.log('15. Testing P1-A Stage Dependency Task DAG & PreDeliver Quality Gate...');
  const brokenFenceReport = await runPreDeliverGate({
    thread: { id: 'sub_q', kind: 'sub', category: 'coding', title: '代码测试' },
    content: '## 修复方案\n\n```ts\nexport const ok = true;\n',
    media: [],
  });
  assert.ok(brokenFenceReport.repairedContent.trim().endsWith('```'), 'PreDeliver gate must auto-close unbalanced code fence');
  assert.equal(brokenFenceReport.passed, true, 'Auto-repaired code fence should pass gate');

  const emptyGate = await runPreDeliverGate({
    thread: { id: 'sub_empty', kind: 'sub', category: 'research', title: '空输出检测' },
    content: '',
    media: [],
  });
  assert.equal(emptyGate.passed, false);
  assert.equal(emptyGate.needsSelfHeal, true, 'Empty output must flag needsSelfHeal=true');

  // Stage DAG: subB depends_on [subA]; folding subA must auto-inject handoff & wake subB!
  const dagUp = createSubThread({
    title: 'DAG 上游：数据收集与接口定义',
    goal: '产出协议字段给下游实现',
    category: 'architecture',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  const dagDown = createSubThread({
    title: 'DAG 下游：基于上游协议落地实现',
    goal: '消费上游协议并编写验证代码',
    category: 'coding',
    status: 'queued',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
    depends_on: [dagUp.id],
  });
  appendMessage(dagDown.id, {
    role: 'user',
    content: '等待上游协议完成后，立即基于上游结论落地接口验证。',
    meta: { dispatchedFromMain: true },
  });
  foldSubThreadToMain(dagUp.id, '已完成协议定义：字段包括 session_id、vector_dim=256、handoff_token。', {
    fullContent: '## 上游协议规范\n- session_id: string\n- vector_dim: 256\n- handoff_token: hex\n',
  });
  for (let i = 0; i < 40; i++) {
    const tDown = listThreads().find((t) => t.id === dagDown.id);
    if (tDown && tDown.status === 'done') break;
    await new Promise((r) => setTimeout(r, 120));
  }
  const dagDownAfter = listThreads().find((t) => t.id === dagDown.id);
  assert.equal(dagDownAfter?.status, 'done', 'Downstream DAG sub-thread must auto-wake and finish after upstream folds');
  assert.ok(
    Boolean(dagDownAfter?.handoff_payload?.handed_off_at) &&
      Array.isArray(dagDownAfter?.handoff_payload?.received_from) &&
      dagDownAfter.handoff_payload.received_from.includes(dagUp.id),
    'Downstream DAG sub-thread must persist upstream handoff_payload.received_from'
  );
  console.log('   ✓ PreDeliver Quality Gate (Auto-Close Fence + Self-Heal Flag) + Stage Dependency DAG Handoff PASS');

  console.log('16. Testing P1-B Git Worktree Isolation, Live Diff, Safe Merge, Thread Fork & Lossless Rewind...');
  const demoRepo = path.join(tmpDir, 'demo-git-repo');
  fs.mkdirSync(demoRepo, { recursive: true });
  execFileSync('git', ['init'], { cwd: demoRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'corda-test@local'], { cwd: demoRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Corda Test'], { cwd: demoRepo, stdio: 'ignore' });
  fs.writeFileSync(path.join(demoRepo, 'app.js'), 'export const version = 1;\n');
  execFileSync('git', ['add', '-A'], { cwd: demoRepo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: demoRepo, stdio: 'ignore' });

  const wtSub = createSubThread({
    title: '并行代码改造：升级版本逻辑',
    goal: '在独立 Worktree 中修改 app.js',
    category: 'coding',
    working_dir: demoRepo,
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  const enWtRes = await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(wtSub.id)}/worktree/enable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
  });
  assert.equal(enWtRes.status, 200);
  const enWtJson = await enWtRes.json();
  assert.equal(enWtJson.ok, true);
  assert.ok(enWtJson.worktree_path && fs.existsSync(enWtJson.worktree_path), 'Worktree directory must exist');

  // Edit file inside isolated worktree -> host repo MUST stay untouched!
  fs.writeFileSync(path.join(enWtJson.worktree_path, 'app.js'), 'export const version = 2;\nexport const isolated = true;\n');
  assert.equal(fs.readFileSync(path.join(demoRepo, 'app.js'), 'utf8'), 'export const version = 1;\n', 'Host repo must stay untouched before merge');

  const diffRes = await (await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(wtSub.id)}/diff`)).json();
  assert.equal(diffRes.diff.has_changes, true, 'Worktree diff must detect file edits');
  assert.ok(diffRes.diff.total_insertions >= 2 && diffRes.diff.diff_excerpt.includes('isolated = true'));

  const mergeRes = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(wtSub.id)}/worktree/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ cleanup_after_merge: true }),
    })
  ).json();
  assert.equal(mergeRes.ok, true, `Worktree merge failed: ${JSON.stringify(mergeRes)}`);
  assert.ok(fs.readFileSync(path.join(demoRepo, 'app.js'), 'utf8').includes('isolated = true'), 'Merged change must land in base repo');
  assert.equal(fs.existsSync(enWtJson.worktree_path), false, 'Worktree dir should be cleaned after merge');

  // Fork & Lossless Rewind
  const m1 = appendMessage(wtSub.id, { role: 'user', content: '第1轮：初始需求分析' });
  const m2 = appendMessage(wtSub.id, { role: 'assistant', content: '第1轮答复：完成需求分析' });
  appendMessage(wtSub.id, { role: 'user', content: '第2轮：走偏的尝试方向' });
  appendMessage(wtSub.id, { role: 'assistant', content: '第2轮答复：走偏结果' });

  const forkJson = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(wtSub.id)}/fork`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ up_to_message_id: m2.id, title: '分支探索 B' }),
    })
  ).json();
  assert.equal(forkJson.copied_messages, 2, 'Fork up to m2 must copy exact 2 messages');
  assert.equal(forkJson.thread.forked_from_thread_id, wtSub.id);

  const rewindJson = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(wtSub.id)}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ up_to_message_id: m2.id }),
    })
  ).json();
  assert.equal(rewindJson.ok, true);
  assert.equal(rewindJson.removed_count, 2, 'Rewind must trim 2 subsequent messages');
  assert.equal(rewindJson.messages.length, 2, 'Rewound thread must retain exact 2 prefix messages');
  const cpJson = await (await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(wtSub.id)}/checkpoints`)).json();
  assert.ok(cpJson.checkpoints.some((c) => c.id === rewindJson.checkpoint_id), 'Trimmed messages must be archived losslessly in checkpoints');
  console.log('   ✓ Git Worktree Isolation + Live Diff + Safe Merge + Thread Fork + Lossless Rewind PASS');

  console.log('17. Testing P1-C Hybrid Bilingual Vector+FTS5 Recall, Sleep-Time Consolidation & Hermes Skill Distillation...');
  const vecMem = upsertMemory({
    category: 'pitfall',
    domain: 'robotics-rl',
    title: '平行踝关节高频抖动抑制策略',
    content: '在 500Hz 控制闭环中通过低通滤波与力矩阻尼消除脚踝抖动。',
    tags: ['踝关节', '控制闭环'],
  });
  // Query with ZERO overlapping characters ("下肢振荡") -> must recall via bilingual semantic concept vector!
  const semanticHit = lcmGrep('下肢振荡', { scope: 'memories', limit: 8 });
  assert.ok(
    semanticHit.memories.some((m) => m.id === vecMem.id),
    `Hybrid semantic vector recall must hit "${vecMem.title}" for synonym query "下肢振荡"`
  );

  // Distill a Hermes SKILL.md draft from a completed sub-thread and clean up via DELETE
  const distillSub = createSubThread({
    title: '部署 PM01 并行踝关节控制闭环验证',
    goal: '记录完整的部署、标定与防抖检查步骤',
    category: 'coding',
    status: 'done',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
    fold_summary: '已完成 500Hz 闭环标定与力矩保护验收',
  });
  appendMessage(distillSub.id, { role: 'user', content: '请执行 500Hz 并行踝关节部署并核验防抖参数。' });
  appendMessage(distillSub.id, {
    role: 'assistant',
    content: [
      '## 完整操作步骤',
      '1. 检查并联踝关节零点标定与限位保护参数。',
      '2. 执行 500Hz FFT 频谱采集确认高频抖动低于阈值。',
      '3. 在安全测试架上完成低速步态回放并核对遥测日志。',
      '4. 固化配置并归档验证报告至共享记忆库。',
    ].join('\n'),
    meta: {
      tool_steps: [{ name: 'run_command', command: 'python verify_ankle_fft.py', state: 'DONE' }],
    },
  });

  const distillJson = await (
    await fetch(`http://127.0.0.1:${testPort}/api/skills/distill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ thread_id: distillSub.id }),
    })
  ).json();
  assert.ok(distillJson.draft && distillJson.draft.id, 'POST /api/skills/distill must create a SKILL.md draft');
  assert.ok(distillJson.draft.content.startsWith('---') && distillJson.draft.content.includes('500Hz'), 'Draft must contain YAML frontmatter and distilled workflow');

  const draftsList = await (await fetch(`http://127.0.0.1:${testPort}/api/skills/drafts`)).json();
  assert.ok(draftsList.drafts.some((d) => d.id === distillJson.draft.id));

  const sleepV2 = await runSleepTimeCycle({ forceCompact: false, trigger: 'e2e_v2' });
  assert.equal(typeof sleepV2.vectors_indexed, 'number');
  assert.equal(typeof sleepV2.memories_extracted, 'number');
  assert.equal(typeof sleepV2.skills_distilled, 'number');

  const delDraftRes = await fetch(`http://127.0.0.1:${testPort}/api/skills/drafts/${encodeURIComponent(distillJson.draft.id)}`, {
    method: 'DELETE',
    headers: { 'X-Corda-Token': cordaToken },
  });
  assert.equal(delDraftRes.status, 200);
  console.log(
    `   ✓ Hybrid Vector+BM25 Synonym Recall ("下肢振荡" -> "${vecMem.title}") + Sleep-Time V2 + Hermes Skill Draft (${distillJson.draft.slug}) PASS`
  );

  console.log('18. Testing Zero-Trust Remote Mobile Pairing, Tailscale Host Gate, Bearer CSRF Guard & Revocation...');
  const httpMod = await import('node:http');
  const rawHttpReq = ({ method = 'GET', reqPath = '/', headers = {}, body = null }) =>
    new Promise((resolve, reject) => {
      const req = httpMod.request(
        { host: '127.0.0.1', port: testPort, method, path: reqPath, headers },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let json = null;
            try {
              json = JSON.parse(text);
            } catch {
              json = null;
            }
            resolve({ status: res.statusCode, headers: res.headers, text, json });
          });
        }
      );
      req.on('error', reject);
      if (body != null) req.write(typeof body === 'string' ? body : JSON.stringify(body));
      req.end();
    });

  // 18a. Untrusted public host header must be rejected on both API and static HTML
  const evilApi = await rawHttpReq({ reqPath: '/api/bootstrap', headers: { Host: 'evil.example.com' } });
  assert.equal(evilApi.status, 403, 'Untrusted Host header must be 403 on /api/*');
  const evilHtml = await rawHttpReq({ reqPath: '/mobile', headers: { Host: 'evil.example.com' } });
  assert.equal(evilHtml.status, 403, 'Untrusted Host header must be 403 on /mobile');

  // 18b. Trusted Tailscale host without pairing: HTML never leaks local corda-token; API requires pairing (401); admin routes blocked (403)
  const tsHost = 'demo-pc.tail000000.ts.net';
  const mobileHtml = await rawHttpReq({ reqPath: '/mobile', headers: { Host: tsHost } });
  assert.equal(mobileHtml.status, 200, 'Trusted Tailscale host must serve /mobile shell');
  assert.ok(!mobileHtml.text.includes('name="corda-token"'), 'Remote HTML must NEVER leak local X-Corda-Token!');
  assert.ok(mobileHtml.text.includes('name="corda-remote-mode"'), 'Remote HTML must advertise corda-remote-mode');

  const unauthApi = await rawHttpReq({ reqPath: '/api/bootstrap', headers: { Host: tsHost } });
  assert.equal(unauthApi.status, 401, 'Unpaired Tailscale device must get 401 on /api/bootstrap');
  const remoteAdmin = await rawHttpReq({ reqPath: '/api/remote/status', headers: { Host: tsHost } });
  assert.equal(remoteAdmin.status, 403, 'Localhost-only remote admin route must return 403 from remote host');

  // 18c. Localhost mints 1-time pairing code -> Tailscale phone redeems -> gets Bearer + HttpOnly cookie -> replay fails (401)
  const mintRes = await rawHttpReq({
    method: 'POST',
    reqPath: '/api/remote/pairing-code',
    headers: { Host: `127.0.0.1:${testPort}`, 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
    body: { base_url: `https://${tsHost}` },
  });
  assert.equal(mintRes.status, 201);
  const pairCode = mintRes.json?.pairing?.code;
  assert.ok(pairCode && pairCode.includes('-'), 'Expected formatted 8-char pairing code');

  const pairRes = await rawHttpReq({
    method: 'POST',
    reqPath: '/api/remote/pair',
    headers: {
      Host: tsHost,
      Origin: `https://${tsHost}`,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': 'tester@example.com',
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
      'Content-Type': 'application/json',
    },
    body: { code: pairCode, device_name: '测试 iPhone' },
  });
  assert.equal(pairRes.status, 200, `Expected pairing 200, got ${pairRes.status}: ${pairRes.text}`);
  const devToken = pairRes.json?.token;
  const devId = pairRes.json?.device?.id;
  assert.ok(devToken && devToken.startsWith('corda_dev_'), 'Expected 256-bit corda_dev_ token');
  const setCookie = String(pairRes.headers['set-cookie'] || '');
  assert.ok(setCookie.includes('corda_device_session=') && setCookie.includes('HttpOnly') && setCookie.includes('Secure'), 'Expected HttpOnly Secure session cookie');

  // Replay of same 1-time code MUST fail
  const replayRes = await rawHttpReq({
    method: 'POST',
    reqPath: '/api/remote/pair',
    headers: { Host: tsHost, Origin: `https://${tsHost}`, 'Content-Type': 'application/json' },
    body: { code: pairCode },
  });
  assert.equal(replayRes.status, 401, 'Replaying a consumed pairing code must fail with 401');

  // 18d. Paired phone can read via Bearer or Cookie, mutate ONLY with Bearer (blocks cookie CSRF), and cannot exec shell by default
  const cookieHeader = setCookie.split(';')[0];
  const readByCookie = await rawHttpReq({ reqPath: '/api/bootstrap', headers: { Host: tsHost, Cookie: cookieHeader } });
  assert.equal(readByCookie.status, 200, 'Paired phone must be able to read /api/bootstrap via HttpOnly cookie');

  const mutateCookieOnly = await rawHttpReq({
    method: 'POST',
    reqPath: '/api/threads/main/send',
    headers: { Host: tsHost, Origin: `https://${tsHost}`, Cookie: cookieHeader, 'Content-Type': 'application/json' },
    body: { content: 'CSRF check' },
  });
  assert.equal(mutateCookieOnly.status, 401, 'Cookie-only remote mutation without Bearer header must be rejected');

  const remoteShellBlocked = await rawHttpReq({
    method: 'POST',
    reqPath: '/api/terminal/exec',
    headers: {
      Host: tsHost,
      Origin: `https://${tsHost}`,
      Authorization: `Bearer ${devToken}`,
      'Content-Type': 'application/json',
    },
    body: { command: 'echo blocked' },
  });
  assert.equal(remoteShellBlocked.status, 403, 'Remote terminal exec must be blocked by default');

  const remoteSendOk = await rawHttpReq({
    method: 'POST',
    reqPath: '/api/threads/main/send',
    headers: {
      Host: tsHost,
      Origin: `https://${tsHost}`,
      Authorization: `Bearer ${devToken}`,
      'Content-Type': 'application/json',
    },
    body: { content: '手机端测试指令：汇报当前系统状态', provider: 'simulator' },
  });
  assert.ok(remoteSendOk.status === 200 || remoteSendOk.status === 202, `Remote paired send failed: ${remoteSendOk.status} ${remoteSendOk.text}`);

  // 18e. Revoking device immediately invalidates token
  const revokeRes = await rawHttpReq({
    method: 'DELETE',
    reqPath: `/api/remote/devices/${encodeURIComponent(devId)}`,
    headers: { Host: `127.0.0.1:${testPort}`, 'X-Corda-Token': cordaToken },
  });
  assert.equal(revokeRes.status, 200);
  const afterRevoke = await rawHttpReq({
    reqPath: '/api/bootstrap',
    headers: { Host: tsHost, Authorization: `Bearer ${devToken}` },
  });
  assert.equal(afterRevoke.status, 401, 'Revoked device token must immediately fail with 401');
  console.log('   ✓ Zero-Trust Remote Mobile Pairing + CSRF Defense + Default Terminal Block + Instant Revocation PASS');

  // ==========================================================================
  // Corda End-to-End Verification Suite (#19 - #25)
  // ==========================================================================

  console.log('19. Testing Corda Health, Agent-Context Schema & Self-Driving CLI Deliverable Publish...');
  const health2 = await (await fetch(`http://127.0.0.1:${testPort}/api/health`)).json();
  assert.equal(health2.version, '2.1.0', 'Health endpoint must report Corda version 2.1.0');
  assert.ok(health2.daemon && typeof health2.daemon.pid === 'number' && typeof health2.daemon.rss_mb === 'number');

  const daemonStatus = await (await fetch(`http://127.0.0.1:${testPort}/api/daemon/status`)).json();
  assert.equal(daemonStatus.ok, true);
  assert.equal(daemonStatus.version, '2.1.0');

  const agentCtx = await (await fetch(`http://127.0.0.1:${testPort}/api/agent-context`)).json();
  assert.equal(agentCtx.version, '2.1.0');
  assert.ok(Array.isArray(agentCtx.commands) && agentCtx.commands.length >= 10, 'Agent context must advertise CLI commands');

  // Invoke actual self-driving CLI `bin/corda.mjs deliverable publish` against live test server!
  const { stdout: cliOut } = await execFileAsync(
    process.execPath,
    [
      path.join(process.cwd(), 'bin', 'corda.mjs'),
      'deliverable',
      'publish',
      '--thread',
      'main',
      '--title',
      'CLI 确定性最终成果测试',
      '--summary',
      '通过 corda CLI 显式登记带可视化附件的最终产出',
      '--file',
      previewHtmlPath,
      '--json',
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        CORDA_API_URL: `http://127.0.0.1:${testPort}`,
        CORDA_API_TOKEN: cordaToken,
      },
      timeout: 8000,
    }
  );
  const cliJson = JSON.parse(cliOut);
  assert.equal(cliJson.ok, true, 'CLI deliverable publish must succeed');
  assert.equal(cliJson.deliverable.registered, true);
  assert.equal(cliJson.deliverable.media.length, 1);

  const delivList = await (await fetch(`http://127.0.0.1:${testPort}/api/deliverables?limit=10`)).json();
  assert.ok(
    delivList.deliverables.some((d) => d.id === cliJson.deliverable.id && d.registered === true),
    'Explicitly registered CLI deliverable must appear in /api/deliverables'
  );
  console.log('   ✓ Corda Health/Daemon + /api/agent-context + Self-Driving CLI Deliverable Registration PASS');

  console.log('20. Testing Corda Production Worktree Engine (.corda.yaml sharedDirs, setupScript & Safe Cleanup)...');
  const wtExtRoot = path.join(tmpDir, 'ext-worktrees');
  await fetch(`http://127.0.0.1:${testPort}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
    body: JSON.stringify({
      worktree: {
        rootDir: wtExtRoot,
        autoSymlinkDirs: ['node_modules'],
        runSetupScript: true,
        cleanupPolicy: { removeMerged: true, maxAgeDays: 14, keepWhenUntracked: true },
      },
    }),
  });
  const demoRepo2 = path.join(tmpDir, 'demo-git-repo-v2');
  fs.mkdirSync(path.join(demoRepo2, 'shared_assets'), { recursive: true });
  fs.writeFileSync(path.join(demoRepo2, 'shared_assets', 'weights.txt'), 'pretrained-v2');
  fs.writeFileSync(
    path.join(demoRepo2, '.corda.yaml'),
    'sharedDirs:\n  - shared_assets\nsetupScript: "echo setup-ok > .corda-setup-done"\n'
  );
  fs.writeFileSync(path.join(demoRepo2, 'README.md'), '# Repo V2\n');
  execFileSync('git', ['init'], { cwd: demoRepo2, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'corda-test@local'], { cwd: demoRepo2, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Corda Test'], { cwd: demoRepo2, stdio: 'ignore' });
  execFileSync('git', ['add', 'README.md', '.corda.yaml'], { cwd: demoRepo2, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init v2'], { cwd: demoRepo2, stdio: 'ignore' });

  const wtSub2 = createSubThread({
    title: 'Worktree 2.0 共享目录与安全清理测试',
    category: 'coding',
    status: 'done',
    working_dir: demoRepo2,
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  const enWt2 = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/${encodeURIComponent(wtSub2.id)}/worktree/enable`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
    })
  ).json();
  assert.equal(enWt2.ok, true);
  assert.ok(enWt2.worktree_path.startsWith(wtExtRoot), `Worktree must be created inside external rootDir ${wtExtRoot}`);
  assert.ok(fs.lstatSync(path.join(enWt2.worktree_path, 'shared_assets')).isSymbolicLink(), 'sharedDirs must be symlinked');
  assert.ok(fs.existsSync(path.join(enWt2.worktree_path, '.corda-setup-done')), 'setupScript must have executed');

  // Untracked file inside worktree must protect it from cleanup!
  const cleanPrevProtected = await (await fetch(`http://127.0.0.1:${testPort}/api/worktrees/cleanup/preview`)).json();
  assert.ok(
    cleanPrevProtected.kept.some((k) => k.thread_id === wtSub2.id && k.reason === 'uncommitted_files'),
    'Worktree with untracked .corda-setup-done must be protected by keepWhenUntracked'
  );
  // Once untracked file is removed, clean merged worktree becomes removable and cleanup removes it!
  fs.unlinkSync(path.join(enWt2.worktree_path, '.corda-setup-done'));
  fs.unlinkSync(path.join(enWt2.worktree_path, 'shared_assets'));
  const cleanPrevReady = await (await fetch(`http://127.0.0.1:${testPort}/api/worktrees/cleanup/preview`)).json();
  assert.ok(cleanPrevReady.candidates.some((c) => c.thread_id === wtSub2.id), 'Clean merged worktree should be removable');
  const cleanRun = await (
    await fetch(`http://127.0.0.1:${testPort}/api/worktrees/cleanup/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ dry_run: false }),
    })
  ).json();
  assert.ok(cleanRun.removed_count >= 1 && !fs.existsSync(enWt2.worktree_path), 'Worktree cleanup must remove clean candidate');
  console.log('   ✓ External Worktree Root + .corda.yaml Symlink/Setup + Untracked Protection & Safe Cleanup PASS');

  console.log('21. Testing Line-Level Review Annotations Batch Dispatch & Design Mode HTML Element Picker...');
  const annSub = createSubThread({
    title: '行级批注定向返工验证',
    category: 'coding',
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  const ann1 = await (
    await fetch(`http://127.0.0.1:${testPort}/api/annotations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({
        thread_id: annSub.id,
        deliverable_id: cliJson.deliverable.id,
        target_type: 'markdown',
        file_path: 'report.md',
        line_number: 12,
        line_text: '## 性能指标',
        comment: '请补充 P99 延迟对比表格',
      }),
    })
  ).json();
  assert.ok(ann1.annotation?.id && ann1.annotation.status === 'open');

  // Verify Needs-You inbox surfaces the open annotation before dispatch
  const nyBefore = await (await fetch(`http://127.0.0.1:${testPort}/api/needs-you`)).json();
  assert.ok(
    nyBefore.items.some((i) => i.kind === 'review_annotations' && i.thread_id === annSub.id),
    'Needs-You inbox must surface open review annotations'
  );

  // Batch dispatch open annotations back to sub-thread synchronously
  const dispRes = await (
    await fetch(`http://127.0.0.1:${testPort}/api/annotations/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ thread_id: annSub.id, extra_note: '保持简洁', sync: true }),
    })
  ).json();
  assert.equal(dispRes.ok, true);
  assert.equal(dispRes.dispatched_count, 1);

  const openAfter = await (
    await fetch(`http://127.0.0.1:${testPort}/api/annotations?threadId=${encodeURIComponent(annSub.id)}&status=open`)
  ).json();
  assert.equal(openAfter.annotations.length, 0, 'Dispatched annotations must transition out of open status');

  // Design Mode HTML Picker injection (`?design_mode=1`) with strict sandbox CSP
  const dmRes = await fetch(
    `http://127.0.0.1:${testPort}/api/local-media?path=${encodeURIComponent(previewHtmlPath)}&design_mode=1`
  );
  assert.equal(dmRes.status, 200);
  const dmCsp = dmRes.headers.get('content-security-policy') || '';
  assert.ok(dmCsp.includes('sandbox allow-scripts') && dmCsp.includes("connect-src 'none'"));
  const dmHtml = await dmRes.text();
  assert.ok(dmHtml.includes('corda-design-pick') && dmHtml.includes('__cordaDesignPickerInstalled'));
  console.log('   ✓ Line-Level Annotations CRUD + Batch Dispatch + Design Mode Picker Injection PASS');

  console.log('22. Testing Corda Scheduled Automations (5-Field Cron Matcher + CRUD + Manual Trigger)...');
  const { matchesCronExpression } = await import('../server/automations-engine.mjs');
  assert.equal(matchesCronExpression('30 9 * * 1-5', new Date('2026-12-14T09:30:00')), true, 'Mon 09:30 must match 30 9 * * 1-5');
  assert.equal(matchesCronExpression('30 9 * * 1-5', new Date('2026-12-13T09:30:00')), false, 'Sun 09:30 must not match 1-5');
  assert.equal(matchesCronExpression('*/15 * * * *', new Date('2026-12-14T10:45:00')), true, 'Minute 45 must match */15');

  const autoCreated = await (
    await fetch(`http://127.0.0.1:${testPort}/api/automations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({
        name: '每日系统巡检自动化',
        trigger_type: 'cron',
        schedule_expr: '0 9 * * *',
        target_category: 'research',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
        prompt: '巡检系统状态并汇报摘要',
      }),
    })
  ).json();
  assert.ok(autoCreated.automation?.id && autoCreated.automation.next_run_at, 'Created automation must compute next_run_at');

  const autoTrig = await (
    await fetch(`http://127.0.0.1:${testPort}/api/automations/${encodeURIComponent(autoCreated.automation.id)}/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ sync: true }),
    })
  ).json();
  assert.equal(autoTrig.ok, true);
  assert.equal(autoTrig.status, 'done');

  const autoRuns = await (
    await fetch(`http://127.0.0.1:${testPort}/api/automations/${encodeURIComponent(autoCreated.automation.id)}/runs`)
  ).json();
  assert.ok(autoRuns.runs.length >= 1 && autoRuns.runs[0].status === 'done');
  await fetch(`http://127.0.0.1:${testPort}/api/automations/${encodeURIComponent(autoCreated.automation.id)}`, {
    method: 'DELETE',
    headers: { 'X-Corda-Token': cordaToken },
  });
  console.log('   ✓ 5-Field Cron Engine + Automation CRUD + Synchronous Trigger & Run Log PASS');

  console.log('23. Testing Reattachable Interactive POSIX PTY Host & Remote Security Guards...');
  const ptyCreated = await (
    await fetch(`http://127.0.0.1:${testPort}/api/pty/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({
        thread_id: 'main',
        title: 'PTY E2E 验证会话',
        command: 'echo CORDA_PTY_ALIVE && read -r line && echo GOT:$line',
        cols: 90,
        rows: 24,
      }),
    })
  ).json();
  assert.ok(ptyCreated.session?.id, 'PTY session must be created');
  const ptyId = ptyCreated.session.id;

  const resizeRes = await (
    await fetch(`http://127.0.0.1:${testPort}/api/pty/sessions/${encodeURIComponent(ptyId)}/resize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ cols: 110, rows: 30 }),
    })
  ).json();
  assert.equal(resizeRes.ok, true);

  await new Promise((r) => setTimeout(r, 350));
  const inputRes = await (
    await fetch(`http://127.0.0.1:${testPort}/api/pty/sessions/${encodeURIComponent(ptyId)}/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ data: 'HELLO_2_0\n' }),
    })
  ).json();
  assert.equal(inputRes.ok, true);

  let ptySnap = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 120));
    ptySnap = (await (await fetch(`http://127.0.0.1:${testPort}/api/pty/sessions/${encodeURIComponent(ptyId)}`)).json()).session;
    if (ptySnap?.scrollback?.includes('GOT:HELLO_2_0')) break;
  }
  assert.ok(
    ptySnap?.scrollback?.includes('CORDA_PTY_ALIVE') && ptySnap?.scrollback?.includes('GOT:HELLO_2_0'),
    `PTY scrollback must capture full interactive I/O, got: ${ptySnap?.scrollback}`
  );
  await fetch(`http://127.0.0.1:${testPort}/api/pty/sessions/${encodeURIComponent(ptyId)}`, {
    method: 'DELETE',
    headers: { 'X-Corda-Token': cordaToken },
  });

  // Remote requests MUST be blocked from /api/daemon/shutdown (403)
  const remoteShutdown = await rawHttpReq({
    method: 'POST',
    reqPath: '/api/daemon/shutdown',
    headers: { Host: tsHost, Origin: `https://${tsHost}` },
  });
  assert.equal(remoteShutdown.status, 403, 'Remote client must NEVER be allowed to hit /api/daemon/shutdown');
  console.log('   ✓ POSIX PTY Interactive Session + Resize + 64KB Scrollback + Remote Shutdown Block PASS');

  console.log('24. Testing SSH Compute Hosts, Claude Code Provider Discovery & Task Execution Traces...');
  const hostsList = await (await fetch(`http://127.0.0.1:${testPort}/api/hosts`)).json();
  assert.ok(hostsList.hosts.some((h) => h.id === 'local' && h.last_probe?.reachable === true), 'local compute host must be present');

  const addedHost = await (
    await fetch(`http://127.0.0.1:${testPort}/api/hosts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({
        name: 'DGX Spark Test Node',
        ssh_alias: 'spark-test',
        hostname: '100.64.0.10',
        ssh_user: 'developer',
        remote_workdir: '~/workspace',
      }),
    })
  ).json();
  assert.ok(addedHost.host?.id && addedHost.host.ssh_alias === 'spark-test');

  const remoteTargetSub = createSubThread({
    title: '远端节点路由子对话',
    category: 'coding',
    target_host: addedHost.host.id,
    provider: 'simulator',
    model: 'prism-sim-orchestrator',
  });
  assert.equal(remoteTargetSub.target_host, addedHost.host.id, 'target_host must persist on sub-thread');

  await fetch(`http://127.0.0.1:${testPort}/api/hosts/${encodeURIComponent(addedHost.host.id)}`, {
    method: 'DELETE',
    headers: { 'X-Corda-Token': cordaToken },
  });

  const provs2 = await (await fetch(`http://127.0.0.1:${testPort}/api/providers`)).json();
  assert.ok(provs2.providers.some((p) => p.id === 'claude'), 'Claude Code CLI provider must be registered in /api/providers');

  const tracesRes = await (await fetch(`http://127.0.0.1:${testPort}/api/traces?limit=20`)).json();
  assert.ok(Array.isArray(tracesRes.traces) && tracesRes.traces.length >= 1, 'Task execution traces must be recorded on turns');
  assert.equal(typeof tracesRes.traces[0].duration_ms, 'number');
  console.log(`   ✓ Compute Hosts CRUD + Claude Code Discovery + Task Traces (${tracesRes.traces.length} traces) PASS`);

  console.log('25. Testing Three-Tier Local Extensions (Theme Packs, Sandboxed Widgets CSP & Trusted Approval Fingerprint)...');
  const exts = await (await fetch(`http://127.0.0.1:${testPort}/api/extensions`)).json();
  assert.ok(exts.theme_packs.length >= 3, 'Should provide 3 built-in data Theme Packs');
  assert.ok(exts.widgets.length >= 2, 'Should provide 2 built-in sandboxed-ui HUD widgets');

  const toggleTheme = await (
    await fetch(`http://127.0.0.1:${testPort}/api/extensions/obsidian-aurora-prism/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({ active: true }),
    })
  ).json();
  assert.equal(toggleTheme.ok, true);
  assert.equal(toggleTheme.active, true);

  const widgetRes = await fetch(`http://127.0.0.1:${testPort}/api/extensions/system-telemetry-hud/widget`);
  assert.equal(widgetRes.status, 200);
  const wCsp = widgetRes.headers.get('content-security-policy') || '';
  assert.ok(wCsp.includes('sandbox allow-scripts') && wCsp.includes("connect-src 'none'"), 'Widget iframe must enforce strict sandbox CSP');

  const telemRes = await (await fetch(`http://127.0.0.1:${testPort}/api/telemetry/host`)).json();
  assert.ok(telemRes.host?.hostname && typeof telemRes.active_runs === 'number');

  // Tier 3 trusted-worker extension must require explicit SHA-256 fingerprint approval (`409` before approval, `200` with fingerprint)
  const trustedExtDir = path.join(exts.extensions_dir, 'test-trusted-worker');
  fs.mkdirSync(trustedExtDir, { recursive: true });
  fs.writeFileSync(
    path.join(trustedExtDir, 'corda-extension.json'),
    JSON.stringify({ id: 'test-trusted-worker', name: 'Test Worker', tier: 'trusted-worker', kind: 'widget', description: 'Approval test' })
  );
  const unapprovedRes = await fetch(`http://127.0.0.1:${testPort}/api/extensions/test-trusted-worker/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(unapprovedRes.status, 409, 'Unapproved trusted-worker must fail with 409 approval_required');
  const unapprovedJson = await unapprovedRes.json();
  assert.ok(unapprovedJson.fingerprint && unapprovedJson.fingerprint.startsWith('ap2-'), 'Must return content-bound ap2- fingerprint');

  const approvedRes = await fetch(`http://127.0.0.1:${testPort}/api/extensions/test-trusted-worker/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
    body: JSON.stringify({ enabled: true, approve_fingerprint: unapprovedJson.fingerprint }),
  });
  assert.equal(approvedRes.status, 200, 'Trusted-worker with matching fingerprint must approve and enable cleanly');
  console.log(`   ✓ Three-Tier Extensions (Theme Pack + Sandboxed Widget CSP + Fingerprint ${unapprovedJson.fingerprint}) PASS`);

  console.log('26. Testing Orchestration Mode (Auto-Difficulty Tier Routing, Fixed Sub-Model Enforcement & Direct Mode)...');
  // 26a. Deterministic difficulty tier matrix across presets using real multi-provider catalog
  const mockProvidersStatus = {
    checked_at: new Date().toISOString(),
    providers: [
      {
        id: 'antigravity',
        name: 'Google Antigravity CLI',
        authenticated: true,
        installed: true,
        default_model: 'Gemini 4 Carbon (Medium)',
        models: [
          'Gemini 4 Carbon (Low)',
          'Gemini 4 Carbon (Medium)',
          'Gemini 4 Carbon (High)',
          'Gemini 4 Neon (High)',
          'Gemini 4 Neon (XHigh)',
          'Claude Opus 5.5 (High)',
        ],
      },
      {
        id: 'codex',
        name: 'OpenAI Codex CLI',
        authenticated: true,
        installed: true,
        default_model: 'gpt-6.2-astra',
        models: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.3-astra'],
      },
    ],
  };

  const balancedMatrix = resolveDifficultyTierMatrix(mockProvidersStatus, undefined, {
    preferredProvider: 'antigravity',
    preset: 'balanced',
  });
  assert.equal(balancedMatrix.simple.model, 'Gemini 4 Carbon (Low)', 'Simple tier should map to fast Low model');
  assert.equal(balancedMatrix.medium.model, 'Gemini 4 Carbon (Medium)', 'Medium tier should map to balanced Medium model');
  assert.equal(balancedMatrix.complex.model, 'Gemini 4 Neon (High)', 'Complex tier should map to High flagship model');

  const hybridMatrix = resolveDifficultyTierMatrix(mockProvidersStatus, undefined, {
    preferredProvider: 'antigravity',
    preset: 'hybrid',
  });
  assert.equal(hybridMatrix.simple.provider, 'antigravity');
  assert.equal(hybridMatrix.medium.provider, 'codex', 'Hybrid preset should route medium tasks to Codex');
  assert.equal(hybridMatrix.complex.provider, 'antigravity');

  // 26b. Auto-difficulty routing honors explicit difficulty AND validates LLM model picks (rejecting hallucinated names)
  const autoSimple = resolveSubAgentModelRouting({
    payload: { title: '翻译配置说明', difficulty: 'simple' },
    activeProvider: 'antigravity',
    orchestrationPolicy: {
      enabled: true,
      subAgentModelMode: 'auto_difficulty',
      difficultyPreset: 'balanced',
      difficultyMatrix: balancedMatrix,
    },
    providersStatus: mockProvidersStatus,
  });
  assert.equal(autoSimple.provider, 'antigravity');
  assert.equal(autoSimple.model, 'Gemini 4 Carbon (Low)');
  assert.equal(autoSimple.difficulty, 'simple');

  const autoComplexValidated = resolveSubAgentModelRouting({
    payload: { title: '分布式架构深度重构', difficulty: 'complex', provider: 'codex', model: 'gpt-6.3-astra' },
    activeProvider: 'antigravity',
    orchestrationPolicy: {
      enabled: true,
      subAgentModelMode: 'auto_difficulty',
      difficultyPreset: 'balanced',
      difficultyMatrix: balancedMatrix,
    },
    providersStatus: mockProvidersStatus,
  });
  assert.equal(autoComplexValidated.provider, 'codex');
  assert.equal(autoComplexValidated.model, 'gpt-6.3-astra');
  assert.equal(autoComplexValidated.routing_source, 'main_llm');

  const autoHallucinatedFallback = resolveSubAgentModelRouting({
    payload: { title: '算法求解器深度调试', difficulty: 'complex', provider: 'codex', model: 'non-existent-model-99' },
    activeProvider: 'antigravity',
    orchestrationPolicy: {
      enabled: true,
      subAgentModelMode: 'auto_difficulty',
      difficultyPreset: 'balanced',
      difficultyMatrix: balancedMatrix,
    },
    providersStatus: mockProvidersStatus,
  });
  assert.equal(autoHallucinatedFallback.model, 'Gemini 4 Neon (High)', 'Hallucinated model must safely fall back to tier matrix');

  // 26c. Fixed mode strictly overrides LLM provider/model guesses
  const fixedRoute = resolveSubAgentModelRouting({
    payload: { title: '任意任务', difficulty: 'simple', provider: 'antigravity', model: 'Gemini 4 Carbon (Low)' },
    activeProvider: 'antigravity',
    orchestrationPolicy: {
      enabled: true,
      subAgentModelMode: 'fixed',
      fixedProvider: 'codex',
      fixedModel: 'gpt-6.2-astra',
      difficultyPreset: 'balanced',
      difficultyMatrix: balancedMatrix,
    },
    providersStatus: mockProvidersStatus,
  });
  assert.equal(fixedRoute.provider, 'codex');
  assert.equal(fixedRoute.model, 'gpt-6.2-astra');
  assert.equal(fixedRoute.routing_mode, 'fixed');

  // 26d. GET /api/orchestration/matrix + Direct Mode (`orchestration_enabled: false`) suppresses sub-thread dispatch
  const matrixRes = await (await fetch(`http://127.0.0.1:${testPort}/api/orchestration/matrix?preset=quality`)).json();
  assert.ok(matrixRes.matrix?.simple?.model && matrixRes.matrix?.medium?.model && matrixRes.matrix?.complex?.model);
  assert.equal(matrixRes.matrix.preset, 'quality');

  const directTurn = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/main/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({
        content: '帮我并行拆分并设计一个全新量子网络协议架构方案',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
        orchestration_enabled: false,
        sync: true,
      }),
    })
  ).json();
  assert.equal(
    (directTurn.dispatched || []).length,
    0,
    'When orchestration_enabled=false (direct mode), main thread must NOT dispatch sub-threads'
  );
  assert.ok(
    String(directTurn.assistant_message?.content || '').includes('编排模式已关闭'),
    'Direct mode turn should respond directly in main conversation'
  );

  // 26e. Orchestration Mode ON + auto_difficulty records difficulty & routing metadata on dispatched actions
  const orchTurn = await (
    await fetch(`http://127.0.0.1:${testPort}/api/threads/main/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Corda-Token': cordaToken },
      body: JSON.stringify({
        content: '帮我并行拆分调研一个全新星链边缘调度系统并给出架构与落地清单',
        provider: 'simulator',
        model: 'prism-sim-orchestrator',
        orchestration_enabled: true,
        sub_model_mode: 'auto_difficulty',
        difficulty_preset: 'balanced',
        sync: true,
      }),
    })
  ).json();
  const dispatchedActs = (orchTurn.actions || []).filter((a) => a.type === 'dispatch_subtask');
  assert.ok(dispatchedActs.length >= 2, 'Orchestration mode ON must dispatch sub-tasks');
  assert.ok(
    dispatchedActs.every((a) => a.routing_mode === 'auto_difficulty' && ['simple', 'medium', 'complex'].includes(a.difficulty)),
    'Every dispatched action must carry auto_difficulty routing metadata and difficulty tier'
  );
  console.log(
    `   ✓ Orchestration Mode (Auto-Difficulty Matrix + Fixed Lock + Direct Suppression + API Matrix) PASS`
  );

  console.log('\n✦ ALL CORDA 2.1 E2E TESTS PASSED (26/26) ✦');
} finally {
  if (server) server.close();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
