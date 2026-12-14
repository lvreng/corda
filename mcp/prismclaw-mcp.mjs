#!/usr/bin/env node
/**
 * PrismClaw Stdio MCP Server (JSON-RPC 2.0, zero external dependencies).
 * Lets external Antigravity (`agy mcp add`) or Codex (`codex mcp add`) agents
 * share the exact same Letta Core Memory, Categorized Shared Memory Vault,
 * Lossless-Claw (LCM) DAG recall tools, and Sub-Thread dispatch queue.
 */

import readline from 'node:readline';
import { getDb } from '../server/db.mjs';
import {
  createSubThread,
  lcmDescribe,
  lcmExpand,
  lcmGrep,
  listCoreBlocks,
  listMemories,
  listThreads,
  updateCoreBlock,
  upsertMemory,
} from '../server/memory-engine.mjs';
import { getNeedsYouInbox, registerDeliverable } from '../server/deliverables-engine.mjs';
import { listAutomations } from '../server/automations-engine.mjs';
import { listComputeHosts } from '../server/hosts-engine.mjs';

getDb();

const TOOLS = [
  {
    name: 'prism_core_memory_list',
    description: 'Read all Letta Core Memory blocks (persona, human, workspace_state, routing_policy).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'prism_core_memory_update',
    description: 'Update or append to a Letta Core Memory block.',
    inputSchema: {
      type: 'object',
      properties: {
        block_key: { type: 'string' },
        content: { type: 'string' },
        mode: { type: 'string', enum: ['replace', 'append'] },
      },
      required: ['block_key', 'content'],
    },
  },
  {
    name: 'prism_memory_upsert',
    description: 'Write or supersede a categorized shared memory (decision, architecture, pitfall, preference, skill, handoff, fact).',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string' },
        domain: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        supersedes_id: { type: 'string' },
      },
      required: ['category', 'title', 'content'],
    },
  },
  {
    name: 'prism_lcm_grep',
    description: 'Search across PrismClaw immutable raw messages, DAG summaries, and categorized memories using CJK+Code FTS5 BM25.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        scope: { type: 'string', enum: ['all', 'memories', 'summaries', 'messages'] },
        limit: { type: 'number' },
      },
      required: ['query'],
    },
  },
  {
    name: 'prism_lcm_describe',
    description: 'Inspect a Lossless-Claw DAG summary node metadata, compression ratio, and lineage.',
    inputSchema: {
      type: 'object',
      properties: { summary_id: { type: 'string' } },
      required: ['summary_id'],
    },
  },
  {
    name: 'prism_lcm_expand',
    description: 'Losslessly expand a DAG summary node back down to verbatim original messages.',
    inputSchema: {
      type: 'object',
      properties: { summary_id: { type: 'string' }, max_messages: { type: 'number' } },
      required: ['summary_id'],
    },
  },
  {
    name: 'prism_subthreads_list',
    description: 'List all active categorized sub-conversations and their fold summaries.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'prism_subthread_create',
    description: 'Create a categorized sub-conversation in PrismClaw.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        goal: { type: 'string' },
        category: { type: 'string' },
        priority: { type: 'string' },
        target_host: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'prism_deliverable_publish',
    description: 'Deterministically publish a verified Final Deliverable (title, summary, markdown content, media file paths) to Corda.',
    inputSchema: {
      type: 'object',
      properties: {
        thread_id: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        content: { type: 'string' },
        files: { type: 'array', items: { type: 'string' } },
        tier: { type: 'string', enum: ['final', 'process'] },
      },
      required: ['title'],
    },
  },
  {
    name: 'prism_needs_you_list',
    description: 'List all pending human approval items in Corda (clarifications, unmerged worktrees, skill drafts, open annotations).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'prism_automations_list',
    description: 'List configured Cron / Interval / Webhook automations in Corda.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'prism_hosts_list',
    description: 'List local and SSH remote compute hosts (DGX / Jetson / VPS) available for Corda sub-threads.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleRequest(req) {
  const { id, method, params } = req;
  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'prismclaw-mcp', version: '1.0.0' },
      },
    });
  }
  if (method === 'notifications/initialized') return;
  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }
  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    try {
      let data = null;
      if (name === 'prism_core_memory_list') data = listCoreBlocks();
      else if (name === 'prism_core_memory_update')
        data = updateCoreBlock(args.block_key, args.content, { updatedBy: 'mcp', mode: args.mode || 'replace' });
      else if (name === 'prism_memory_upsert') data = upsertMemory({ ...args, created_by: 'mcp' });
      else if (name === 'prism_lcm_grep') data = lcmGrep(args.query, { scope: args.scope || 'all', limit: args.limit || 12 });
      else if (name === 'prism_lcm_describe') data = lcmDescribe(args.summary_id);
      else if (name === 'prism_lcm_expand') data = lcmExpand(args.summary_id, { maxMessages: args.max_messages || 40 });
      else if (name === 'prism_subthreads_list') data = { threads: listThreads(), memories: listMemories({ status: 'active', limit: 20 }) };
      else if (name === 'prism_subthread_create') data = createSubThread(args);
      else if (name === 'prism_deliverable_publish') data = registerDeliverable({ ...args, source: 'mcp' });
      else if (name === 'prism_needs_you_list') data = getNeedsYouInbox();
      else if (name === 'prism_automations_list') data = listAutomations();
      else if (name === 'prism_hosts_list') data = listComputeHosts();
      else throw new Error(`Unknown tool: ${name}`);

      return send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
      });
    } catch (err) {
      return send({
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: String(err.message || err) }] },
      });
    }
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const t = line.trim();
  if (!t) return;
  try {
    handleRequest(JSON.parse(t));
  } catch {
    // ignore malformed line
  }
});
