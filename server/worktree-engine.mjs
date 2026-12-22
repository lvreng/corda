/**
 * Corda 2.0 Production-Grade Git Worktree Execution Isolation, Dependency Sharing,
 * Setup Script Bootstrapping, Diff Inspection, Safe Merge & Cleanup Policy Engine.
 * Inspired by Orca (`orca.yaml` sharedDirs / setupScript / workspaceCleanupPolicy) + OpenHands / OpenCode.
 *
 * - Uses `execFileSync('git', ...)` exclusively (zero shell injection risk).
 * - Supports external worktree root directory (e.g. `/mnt/data/corda-worktrees`) to protect system disk `/`,
 *   falling back cleanly to `<repoRoot>/.corda-worktrees/<threadId>`.
 * - Auto-reads repo-level `.corda.json`, `.corda.yaml`, or `orca.yaml` to symlink shared dirs (`node_modules`,
 *   `.venv`, `.env`) and optionally execute a one-time `setupScript` inside the fresh worktree.
 * - Provides `previewWorktreeCleanup()` & `runWorktreeCleanup()` with untracked-file safety (`keepWhenUntracked`).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, getSettings } from './db.mjs';

function runGit(args, cwd, { timeout = 12000 } = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

export function detectGitRepoRoot(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  try {
    const root = runGit(['rev-parse', '--show-toplevel'], dir, { timeout: 3000 }).trim();
    return root && fs.existsSync(root) ? root : null;
  } catch {
    return null;
  }
}

function ensureWorktreeExcluded(repoRoot) {
  try {
    const gitCommonDir = runGit(['rev-parse', '--git-common-dir'], repoRoot, { timeout: 3000 }).trim();
    const resolvedGitDir = path.isAbsolute(gitCommonDir) ? gitCommonDir : path.resolve(repoRoot, gitCommonDir);
    const excludePath = path.join(resolvedGitDir, 'info', 'exclude');
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
    if (!existing.includes('.corda-worktrees')) {
      const next = `${existing.endsWith('\n') || !existing ? existing : `${existing}\n`}\n# Corda isolated sub-agent worktrees\n.corda-worktrees/\n`;
      fs.writeFileSync(excludePath, next, 'utf8');
    }
  } catch {
    // non-fatal
  }
}

/**
 * Lightweight zero-dependency parser for `.corda.json`, `.corda.yaml`, or `orca.yaml`
 * supporting `sharedDirs` / `symlinkDirs` / `shared_dirs` and `setupScript` / `setup_script` / `setup`.
 */
export function loadRepoWorktreeConfig(repoRoot) {
  const out = { source: null, sharedDirs: [], setupScript: '' };
  if (!repoRoot || !fs.existsSync(repoRoot)) return out;

  const jsonPath = path.join(repoRoot, '.corda.json');
  if (fs.existsSync(jsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const wt = parsed.worktree || parsed;
      out.source = '.corda.json';
      out.sharedDirs = Array.isArray(wt.sharedDirs || wt.symlinkDirs || wt.shared_dirs)
        ? (wt.sharedDirs || wt.symlinkDirs || wt.shared_dirs).map(String)
        : [];
      out.setupScript = String(wt.setupScript || wt.setup_script || wt.setup || '').trim();
      return out;
    } catch {
      // fall through
    }
  }

  for (const fname of ['.corda.yaml', '.corda.yml', 'orca.yaml', 'orca.yml']) {
    const fp = path.join(repoRoot, fname);
    if (!fs.existsSync(fp)) continue;
    try {
      const raw = fs.readFileSync(fp, 'utf8');
      out.source = fname;
      const lines = raw.split(/\r?\n/);
      let inSharedList = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const setupMatch = trimmed.match(/^(?:setupScript|setup_script|setup)\s*:\s*["']?(.+?)["']?$/);
        if (setupMatch && setupMatch[1] && setupMatch[1] !== '|' && setupMatch[1] !== '>') {
          out.setupScript = setupMatch[1].trim();
          inSharedList = false;
          continue;
        }
        const inlineArr = trimmed.match(/^(?:sharedDirs|symlinkDirs|shared_dirs|shared)\s*:\s*\[([^\]]+)\]/);
        if (inlineArr) {
          out.sharedDirs = inlineArr[1]
            .split(',')
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
          inSharedList = false;
          continue;
        }
        if (/^(?:sharedDirs|symlinkDirs|shared_dirs|shared)\s*:\s*$/.test(trimmed)) {
          inSharedList = true;
          continue;
        }
        if (inSharedList) {
          const itemMatch = trimmed.match(/^-\s*["']?([^"'#]+?)["']?\s*$/);
          if (itemMatch && itemMatch[1]) {
            out.sharedDirs.push(itemMatch[1].trim());
          } else if (!line.startsWith(' ') && !line.startsWith('\t')) {
            inSharedList = false;
          }
        }
      }
      return out;
    } catch {
      // ignore malformed YAML
    }
  }
  return out;
}

function resolveWorktreeBaseDir(repoRoot, explicitRootDir = '') {
  const settings = (() => {
    try {
      return getSettings();
    } catch {
      return {};
    }
  })();
  const configured = String(explicitRootDir || settings.worktree?.rootDir || '').trim();
  if (configured) {
    try {
      fs.mkdirSync(configured, { recursive: true });
      fs.accessSync(configured, fs.constants.W_OK);
      const repoName = path.basename(repoRoot).replace(/[^a-zA-Z0-9_-]/g, '_') || 'repo';
      const repoHash = crypto.createHash('sha1').update(repoRoot).digest('hex').slice(0, 6);
      return path.join(configured, `${repoName}-${repoHash}`);
    } catch {
      // Fallback to repo-local `.corda-worktrees` if external disk isn't mounted/writable
    }
  }
  ensureWorktreeExcluded(repoRoot);
  return path.join(repoRoot, '.corda-worktrees');
}

function applySharedSymlinks(repoRoot, worktreePath, candidateDirs = []) {
  const linked = [];
  const unique = [...new Set(candidateDirs.map((d) => String(d || '').trim()).filter(Boolean))];
  for (const rel of unique) {
    if (path.isAbsolute(rel) || rel.includes('..')) continue;
    const src = path.join(repoRoot, rel);
    const dst = path.join(worktreePath, rel);
    if (!fs.existsSync(src)) continue;
    if (fs.existsSync(dst)) continue;
    try {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.symlinkSync(src, dst);
      linked.push(rel);
    } catch {
      // non-fatal
    }
  }
  return linked;
}

function runOptionalSetupScript(worktreePath, script) {
  if (!script || !String(script).trim()) return { ran: false, ok: true, output: '' };
  try {
    const res = spawnSync('/bin/bash', ['-lc', String(script)], {
      cwd: worktreePath,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, CORDA_WORKTREE_SETUP: '1' },
    });
    const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim().slice(0, 1200);
    return { ran: true, ok: res.status === 0, exit_code: res.status ?? 0, output: combined };
  } catch (err) {
    return { ran: true, ok: false, exit_code: 1, output: err?.message || 'Setup script failed' };
  }
}

export function readBaseCommit(repoRoot) {
  return runGit(['rev-parse', '--verify', 'HEAD^{commit}'], repoRoot, { timeout: 3000 }).trim();
}

export function ensureWorktreeForThread(threadId, baseDir, options = {}) {
  const repoRoot = detectGitRepoRoot(baseDir);
  if (!repoRoot) {
    return { ok: false, error: '目标目录不是 Git 仓库，无需创建 Worktree' };
  }

  let baseCommit = '';
  try {
    baseCommit = options.baseCommit || readBaseCommit(repoRoot);
    if (!/^[0-9a-f]{40,64}$/.test(baseCommit)) throw new Error('无效的起始提交');
  } catch {
    return { ok: false, error: 'Git 仓库尚无初始提交（HEAD），暂无法创建 Worktree' };
  }

  const safeId = String(threadId || 'sub').replace(/[^a-zA-Z0-9_-]/g, '_');
  const worktreesRoot = resolveWorktreeBaseDir(repoRoot, options.rootDir || '');
  const worktreePath = path.join(worktreesRoot, safeId);
  const branch = `corda/${safeId}`;

  fs.mkdirSync(worktreesRoot, { recursive: true });

  if (fs.existsSync(path.join(worktreePath, '.git'))) {
    try {
      const previous = verifyWorktree(worktreePath, repoRoot, branch);
      if (options.baseCommit && (previous !== baseCommit || hasLocalFiles(worktreePath))) {
        return { ok: false, error: '同名工作树有历史改动，请核对后再派发' };
      }
    } catch (err) {
      return { ok: false, error: err.message };
    }
    return {
      ok: true,
      reused: true,
      worktree_path: worktreePath,
      worktree_branch: branch,
      base_repo_dir: repoRoot,
      base_commit: baseCommit,
      symlinked_dirs: [],
      setup: { ran: false, ok: true, output: '' },
    };
  }

  try {
    let branchExists = false;
    try {
      runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], repoRoot, { timeout: 3000 });
      branchExists = true;
    } catch {
      branchExists = false;
    }

    if (branchExists) {
      if (options.baseCommit && runGit(['rev-parse', `refs/heads/${branch}`], repoRoot) !== baseCommit) {
        return { ok: false, error: '同名分支偏离本次起点，请先处理已有分支' };
      }
      runGit(['worktree', 'add', worktreePath, branch], repoRoot);
    } else {
      runGit(['worktree', 'add', '-b', branch, worktreePath, baseCommit], repoRoot);
    }

    const settings = (() => {
      try {
        return getSettings();
      } catch {
        return {};
      }
    })();
    const repoCfg = loadRepoWorktreeConfig(repoRoot);
    const mergedShared = [
      ...(Array.isArray(settings.worktree?.autoSymlinkDirs) ? settings.worktree.autoSymlinkDirs : []),
      ...(repoCfg.sharedDirs || []),
    ];
    const symlinkedDirs = applySharedSymlinks(repoRoot, worktreePath, mergedShared);
    const shouldRunSetup = options.runSetupScript ?? settings.worktree?.runSetupScript === true;
    const setupResult = shouldRunSetup && repoCfg.setupScript
      ? runOptionalSetupScript(worktreePath, repoCfg.setupScript)
      : { ran: false, ok: true, output: '' };

    return {
      ok: true,
      reused: false,
      worktree_path: worktreePath,
      worktree_branch: branch,
      base_repo_dir: repoRoot,
      base_commit: baseCommit,
      config_source: repoCfg.source,
      symlinked_dirs: symlinkedDirs,
      setup: setupResult,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.stderr?.toString?.().trim() || err?.message || '创建 Git Worktree 失败',
    };
  }
}

export function createWorktreeCheckpointCommit(worktreePath, label = 'turn checkpoint') {
  if (!worktreePath || !fs.existsSync(worktreePath)) return { ok: false, commit: '' };
  try {
    const curBranch = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], worktreePath, { timeout: 3000 }).trim();
    if (!curBranch.startsWith('corda/')) {
      return { ok: false, commit: '' };
    }
    const status = runGit(['status', '--porcelain'], worktreePath, { timeout: 4000 }).trim();
    if (!status) {
      const head = runGit(['rev-parse', 'HEAD'], worktreePath, { timeout: 3000 }).trim();
      return { ok: true, commit: head, created: false };
    }
    runGit(['add', '-A'], worktreePath, { timeout: 6000 });
    runGit(
      [
        '-c',
        'user.name=Corda Agent',
        '-c',
        'user.email=corda@local',
        'commit',
        '-m',
        `corda checkpoint: ${String(label || 'turn').slice(0, 72)}`,
      ],
      worktreePath,
      { timeout: 8000 }
    );
    const sha = runGit(['rev-parse', 'HEAD'], worktreePath, { timeout: 3000 }).trim();
    return { ok: true, commit: sha, created: true };
  } catch {
    return { ok: false, commit: '' };
  }
}

export function getWorktreeDiff(worktreePath, baseRepoDir = '', branch = '') {
  const targetDir = worktreePath && fs.existsSync(worktreePath) ? worktreePath : baseRepoDir;
  if (!targetDir || !fs.existsSync(targetDir)) {
    return { is_git: false, clean: true, changed_files: [], insertions: 0, deletions: 0, diff_preview: '' };
  }
  const repoRoot = detectGitRepoRoot(targetDir);
  if (!repoRoot) {
    return { is_git: false, clean: true, changed_files: [], insertions: 0, deletions: 0, diff_preview: '' };
  }

  try {
    const curBranch = branch || runGit(['rev-parse', '--abbrev-ref', 'HEAD'], targetDir, { timeout: 3000 }).trim();
    let baseRef = 'HEAD';
    let commitsAhead = 0;

    if (baseRepoDir && fs.existsSync(baseRepoDir) && curBranch.startsWith('corda/')) {
      try {
        const mainHead = runGit(['rev-parse', 'HEAD'], baseRepoDir, { timeout: 3000 }).trim();
        if (mainHead) {
          baseRef = mainHead;
          const cntStr = runGit(['rev-list', '--count', `${mainHead}..HEAD`], targetDir, { timeout: 3000 }).trim();
          commitsAhead = Number(cntStr || 0);
        }
      } catch {
        // ignore
      }
    }

    const statusLines = runGit(['status', '--porcelain'], targetDir, { timeout: 4000 })
      .split('\n')
      .map((l) => l.trimEnd())
      .filter(Boolean);

    const numstat = runGit(['diff', '--numstat', baseRef], targetDir, { timeout: 6000 })
      .split('\n')
      .filter(Boolean);

    const fileMap = new Map();
    let insertions = 0;
    let deletions = 0;

    for (const line of numstat) {
      const [addStr, delStr, file] = line.split('\t');
      if (!file) continue;
      const add = Number.isFinite(Number(addStr)) ? Number(addStr) : 0;
      const del = Number.isFinite(Number(delStr)) ? Number(delStr) : 0;
      insertions += add;
      deletions += del;
      fileMap.set(file, { path: file, status: 'M', insertions: add, deletions: del });
    }

    for (const st of statusLines) {
      const code = st.slice(0, 2).trim() || 'M';
      const file = st.slice(3).trim();
      if (!file) continue;
      const prev = fileMap.get(file);
      if (prev) {
        prev.status = code === '??' ? 'A' : code;
      } else {
        fileMap.set(file, { path: file, status: code === '??' ? 'A' : code, insertions: 0, deletions: 0 });
      }
    }

    const diffRaw = runGit(['diff', '--no-color', '--unified=2', baseRef], targetDir, { timeout: 6000 });
    const diffPreview = diffRaw.slice(0, 14000);
    const changedFiles = [...fileMap.values()].slice(0, 80);

    const isClean = changedFiles.length === 0 && commitsAhead === 0;
    return {
      is_git: true,
      isolated: Boolean(worktreePath && fs.existsSync(worktreePath)),
      branch: curBranch,
      worktree_path: worktreePath || '',
      base_repo_dir: baseRepoDir || repoRoot,
      commits_ahead: commitsAhead,
      changed_files: changedFiles,
      insertions,
      deletions,
      total_insertions: insertions,
      total_deletions: deletions,
      clean: isClean,
      has_changes: !isClean,
      diff_preview: diffPreview,
      diff_excerpt: diffPreview,
    };
  } catch (err) {
    return {
      is_git: true,
      clean: false,
      changed_files: [],
      insertions: 0,
      deletions: 0,
      diff_preview: '',
      error: err?.message || '读取 Git Diff 失败',
    };
  }
}

// Refuse stale mappings, renamed branches and directories outside this repository.
export function verifyWorktree(dir, base, branch) {
  if (!branch?.startsWith('corda/') || !dir || !base) throw new Error('工作树信息不完整');
  const root = fs.realpathSync(dir);
  const baseRoot = fs.realpathSync(base);
  const common = (cwd) => fs.realpathSync(path.resolve(cwd, runGit(['rev-parse', '--git-common-dir'], cwd)));
  if (root === baseRoot || fs.realpathSync(runGit(['rev-parse', '--show-toplevel'], dir)) !== root ||
      common(dir) !== common(base) || runGit(['symbolic-ref', '--short', 'HEAD'], dir) !== branch) {
    throw new Error('工作树与登记的仓库或分支不匹配，已停止操作');
  }
  return runGit(['rev-parse', 'HEAD'], dir);
}

function hasLocalFiles(dir) {
  // Include ignored build outputs and user files. Never auto-remove these on merge.
  return Boolean(runGit(['status', '--porcelain', '--ignored', '--untracked-files=normal'], dir));
}

export function mergeWorktreeToBase(worktreePath, baseRepoDir, branch, { cleanupAfter = true } = {}) {
  if (!baseRepoDir || !fs.existsSync(baseRepoDir)) {
    return { ok: false, error: '基础 Git 仓库目录不存在' };
  }
  if (!branch || !branch.startsWith('corda/')) {
    return { ok: false, error: '仅允许合并 Corda 隔离分支 (corda/*)' };
  }

  let expectedHead;
  try {
    verifyWorktree(worktreePath, baseRepoDir, branch);
    const checkpoint = createWorktreeCheckpointCommit(worktreePath, 'final merge snapshot');
    if (!checkpoint.ok || !checkpoint.commit) throw new Error('检查点提交失败，请检查 Git 钩子和暂存区');
    expectedHead = verifyWorktree(worktreePath, baseRepoDir, branch);
    if (checkpoint.commit !== expectedHead || runGit(['status', '--porcelain'], worktreePath)) {
      throw new Error('提交后工作树又发生变化');
    }
  } catch (err) {
    return { ok: false, error: `${err.message}，已保留工作树并停止合并` };
  }

  const baseStatus = runGit(['status', '--porcelain'], baseRepoDir, { timeout: 4000 }).trim();
  if (baseStatus) {
    return {
      ok: false,
      error: '主仓库当前存在未提交改动，为防止覆盖你的工作区已中止合并；请先提交或暂存主仓库修改后再合并。',
    };
  }

  try {
    const mergeOut = runGit(
      [
        '-c',
        'user.name=Corda Agent',
        '-c',
        'user.email=corda@local',
        'merge',
        '--no-ff',
        expectedHead,
        '-m',
        `Merge isolated Corda sub-thread ${branch}`,
      ],
      baseRepoDir,
      { timeout: 12000 }
    );

    const cleanup = cleanupAfter
      ? discardWorktree(worktreePath, baseRepoDir, branch, { expectedHead })
      : null;
    return {
      ok: true, merged: true, branch, output: mergeOut.slice(0, 600), cleanup,
      warning: cleanup && !cleanup.ok ? `已合并，清理未完成：${cleanup.error}` : undefined,
    };
  } catch (err) {
    try {
      runGit(['merge', '--abort'], baseRepoDir, { timeout: 4000 });
    } catch {
      // ignore
    }
    return {
      ok: false,
      conflict: true,
      error: `自动合并存在冲突，已安全中止保持主仓库原状：${(err?.stderr?.toString?.() || err?.message || '').slice(0, 260)}`,
    };
  }
}

export function discardWorktree(worktreePath, baseRepoDir, branch, { force = false, expectedHead } = {}) {
  const result = { removed_worktree: false, deleted_branch: false };
  try {
    const head = verifyWorktree(worktreePath, baseRepoDir, branch);
    if (!force) {
      if (expectedHead && head !== expectedHead) throw new Error('工作树出现了新的提交');
      runGit(['merge-base', '--is-ancestor', head, 'HEAD'], baseRepoDir);
      if (hasLocalFiles(worktreePath)) throw new Error('存在本地文件或未提交变更，已保留工作树');
    }
    // Only an explicit user discard may force removal. Never fall back to recursive fs deletion.
    runGit(['worktree', 'remove', ...(force ? ['--force'] : []), worktreePath], baseRepoDir);
    result.removed_worktree = true;
    // The branch may have advanced or been checked out again during cleanup.
    if (runGit(['rev-parse', `refs/heads/${branch}`], baseRepoDir) !== head) {
      throw new Error('分支已更新，已保留分支');
    }
    runGit(['branch', force ? '-D' : '-d', branch], baseRepoDir);
    result.deleted_branch = true;
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, ...result, error: String(err.message).slice(0, 350) };
  }
}

/**
 * Orca-inspired Workspace Cleanup Preview:
 * Inspects all Corda-tracked isolated worktrees and classifies which ones are safe to prune
 * (stale/merged/clean/orphaned) vs protected (`keepWhenUntracked` / active running / unmerged commits).
 */
export function previewWorktreeCleanup(options = {}) {
  const settings = (() => {
    try {
      return getSettings();
    } catch {
      return {};
    }
  })();
  const policy = {
    removeMerged: options.removeMerged ?? settings.worktree?.cleanupPolicy?.removeMerged ?? true,
    maxAgeDays: Number(options.maxAgeDays ?? settings.worktree?.cleanupPolicy?.maxAgeDays ?? 14),
    keepWhenUntracked: options.keepWhenUntracked ?? settings.worktree?.cleanupPolicy?.keepWhenUntracked ?? true,
  };

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, title, status, worktree_path, worktree_branch, base_repo_dir, updated_at
       FROM threads WHERE worktree_path != '' ORDER BY updated_at DESC`
    )
    .all();

  const candidates = [];
  const kept = [];
  const nowMs = Date.now();

  for (const row of rows) {
    const wtPath = row.worktree_path;
    const baseRepo = row.base_repo_dir;
    const branch = row.worktree_branch;
    const exists = Boolean(wtPath && fs.existsSync(wtPath));
    const ageDays = Math.max(0, (nowMs - Date.parse(row.updated_at || '')) / 86400000);

    if (!exists) {
      kept.push({
        thread_id: row.id,
        title: row.title,
        worktree_path: wtPath,
        branch,
        base_repo_dir: baseRepo,
        reason: 'missing_on_disk',
        reason_label: '未找到工作树，请确认磁盘已挂载，保留记录与分支',
        age_days: Number(ageDays.toFixed(1)),
      });
      continue;
    }

    if (row.status === 'running' || row.status === 'queued' || row.status === 'review' ||
        db.prepare("SELECT 1 FROM execution_tasks WHERE thread_id=? AND status IN ('waiting','queued','running','failed','interrupted','review') AND acknowledged_at IS NULL LIMIT 1").get(row.id)) {
      kept.push({
        thread_id: row.id,
        title: row.title,
        worktree_path: wtPath,
        branch,
        reason: 'active_thread',
        reason_label: '子对话正在运行、排队或等待复核',
      });
      continue;
    }

    const diff = getWorktreeDiff(wtPath, baseRepo, branch);
    let hasUntrackedOrDirty;
    try {
      if (!diff.is_git || diff.error) throw new Error(diff.error || 'Git 状态未知');
      verifyWorktree(wtPath, baseRepo, branch);
      hasUntrackedOrDirty = hasLocalFiles(wtPath);
    } catch (err) {
      kept.push({ thread_id: row.id, title: row.title, worktree_path: wtPath, branch,
        reason: 'inspection_failed', reason_label: `无法验证工作树，已保留：${err.message}` });
      continue;
    }
    if (hasUntrackedOrDirty) {
      kept.push({
        thread_id: row.id,
        title: row.title,
        worktree_path: wtPath,
        branch,
        reason: 'uncommitted_files',
        reason_label: '存在未提交、未追踪或忽略文件，已保留',
      });
      continue;
    }

    let isMerged = false;
    if (baseRepo && fs.existsSync(baseRepo) && branch) {
      try {
        const mergedList = runGit(['branch', '--merged', 'HEAD'], baseRepo, { timeout: 3000 });
        isMerged = mergedList.split('\n').some((l) => l.replace(/^[*+\s]+/, '').trim() === branch);
      } catch {
        isMerged = false;
      }
    }

    if (policy.removeMerged && isMerged && diff.commits_ahead === 0) {
      candidates.push({
        thread_id: row.id,
        title: row.title,
        worktree_path: wtPath,
        branch,
        base_repo_dir: baseRepo,
        reason: 'merged_and_clean',
        reason_label: '分支已合并且无未提交改动',
        age_days: Number(ageDays.toFixed(1)),
      });
    } else if (isMerged && diff.clean && ageDays >= policy.maxAgeDays) {
      candidates.push({
        thread_id: row.id,
        title: row.title,
        worktree_path: wtPath,
        branch,
        base_repo_dir: baseRepo,
        reason: 'stale_clean',
        reason_label: `超过 ${policy.maxAgeDays} 天无活动且工作区干净`,
        age_days: Number(ageDays.toFixed(1)),
      });
    } else {
      kept.push({
        thread_id: row.id,
        title: row.title,
        worktree_path: wtPath,
        branch,
        reason: diff.commits_ahead > 0 ? 'unmerged_commits' : 'recent',
        reason_label: diff.commits_ahead > 0 ? `仍有 ${diff.commits_ahead} 个待审阅提交未合并` : '近期活跃保留',
      });
    }
  }

  return {
    policy,
    root_dir: settings.worktree?.rootDir || '/mnt/data/corda-worktrees',
    total: rows.length,
    removable_count: candidates.length,
    kept_count: kept.length,
    candidates,
    kept,
  };
}

export function runWorktreeCleanup(options = {}) {
  const preview = previewWorktreeCleanup(options);
  if (options.dryRun) {
    return { dry_run: true, ...preview, removed: [], failed: [] };
  }
  const db = getDb();
  const removed = [];
  const failed = [];
  const now = new Date().toISOString();

  for (const item of preview.candidates) {
    try {
      const result = discardWorktree(item.worktree_path, item.base_repo_dir, item.branch);
      if (!result.ok) throw new Error(result.error);
      db.prepare(
        `UPDATE threads SET worktree_path = '', worktree_branch = '', working_dir = CASE WHEN base_repo_dir != '' THEN base_repo_dir ELSE working_dir END, updated_at = ? WHERE id = ?`
      ).run(now, item.thread_id);
      removed.push(item);
    } catch (err) {
      failed.push({ ...item, error: err?.message || '清理失败' });
    }
  }

  return {
    dry_run: false,
    policy: preview.policy,
    removed_count: removed.length,
    kept_count: preview.kept.length,
    failed_count: failed.length,
    removed,
    kept: preview.kept,
    failed,
  };
}
