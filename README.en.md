<div align="center">

<img src="./assets/corda.svg" alt="Corda Logo" width="88" height="88" />

# Corda 2.0

**The Perpetual Single-Thread Multi-Agent Desktop & Mobile Workbench · 0-GPU Decoupled Daemon**

*Every thread, long-term memory, parallel agent, code worktree, and remote GPU host — woven along one unbroken chord.*

<p>
  <a href="https://lvreng.github.io/corda/">
    <img src="https://img.shields.io/badge/🌐_Live_Showcase-Visit_Website-2563EB?style=for-the-badge" alt="Live Showcase" />
  </a>
  <a href="https://github.com/lvreng/corda/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/lvreng/corda/ci.yml?branch=main&style=for-the-badge&label=E2E%2025%2F25" alt="CI Status" />
  </a>
  <img src="https://img.shields.io/badge/Version-2.0.0-7C3AED?style=for-the-badge" alt="Version 2.0.0" />
  <img src="https://img.shields.io/badge/Node.js-22%2B-16A34A?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 22+" />
  <img src="https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge" alt="MIT License" />
</p>

<p>
  <a href="./README.md">简体中文</a> · <strong>English</strong> · <a href="https://lvreng.github.io/corda/">🌐 Interactive Showcase Site</a> · <a href="#-60-second-quickstart">🚀 Quickstart</a>
</p>

</div>

---

## 🌐 Live Interactive Showcase

> **Visit [https://lvreng.github.io/corda/](https://lvreng.github.io/corda/)** for the full interactive bilingual showcase (physical pendulum schematic plates, live optical motion lab, scrubbable mission timelines, and memory HUD). Source lives in [`site/`](./site).

<div align="center">
  <a href="https://lvreng.github.io/corda/">
    <img src="./docs/images/showcase-hero.png" alt="Corda 2.0 Showcase Website" width="100%" />
  </a>
</div>

---

## ✨ Real Interface Previews

<div align="center">
  <img src="./docs/images/corda-yolo-dark.png" alt="Corda 2.0 Obsidian Dark YOLO Cockpit" width="100%" />
  <p><sub><b>Obsidian Dark · YOLO Single-Window Cockpit</b> — WebGL2 optical canvas, concise main orchestrator briefs, tiered Final Deliverables with Trace capsules, and switchable Interactive POSIX PTY.</sub></p>
</div>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/images/corda-v2-hub.png" alt="Corda 2.0 Command Center" width="100%" />
      <p align="center"><sub><b>Corda 2.0 Command Center</b> — Unified "Needs You" inbox, Cron automations, SSH compute hosts, and strict <code>sandboxed-ui</code> telemetry HUD & orbital radar.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/images/corda-memory-light.png" alt="Daylight Crystal Memory Hub" width="100%" />
      <p align="center"><sub><b>Daylight Crystal · Memory & LCM Studio</b> — Letta Core blocks, conflict supersede chains, hybrid bilingual vector + FTS5 recall, and lossless DAG expansion.</sub></p>
    </td>
  </tr>
</table>

---

## 🔥 What's New in Corda 2.0

1. **Decoupled Headless Daemon (`cordad`)**: Closing the Electron shell tears down 100% of GPU/renderer processes (0 idle GPU), leaving a ~70 MB Node daemon running sub-threads, Sleep-Time consolidation, Cron automations, PTY sessions, and zero-trust mobile remote access.
2. **Self-Driving CLI (`corda`) & Deterministic Deliverables**: 14 machine-readable commands (`corda agent-context --json`) plus `corda deliverable publish` and MCP `prism_deliverable_publish` for deterministic Final Deliverable registration.
3. **Production Git Worktree Engine**: Configurable external root dir, `.corda.yaml` / `.corda.json` / `orca.yaml` `sharedDirs` symlinks & `setupScript`, plus safe cleanup previews with `keepWhenUntracked` protection.
4. **Line-Level Review Annotations**: Click any line in a Git Diff or fullscreen Markdown deliverable to leave inline comments and batch-dispatch them back to the sub-thread for targeted revision.
5. **Sandboxed HTML Preview Design Mode**: Toggle `?design_mode=1` inside strict `sandbox allow-scripts` (`connect-src 'none'`) HTML previews to click-pick DOM selectors, dimensions, and computed styles and send targeted edits directly to chat.
6. **Unified "Needs You" Inbox & Scheduled Automations**: Aggregates unresolved clarifications, waiting PTY prompts, unmerged worktrees, open annotations, and skill drafts on both Desktop and Mobile PWA/APK, paired with a zero-dep 5-field Cron / Interval / Webhook scheduler.
7. **Official Multi-CLI + Auto-Failover**: Runs **Google Antigravity (`agy`)**, **OpenAI Codex (`codex`)**, **Claude Code (`claude`)**, and any OpenAI-compatible API with automatic quota/429 failover and per-turn Task Execution Traces.
8. **Reattachable Interactive POSIX PTY**: Zero native ABI dependencies (`pty-helper.py` + `pty-engine.mjs`) with 64 KB scrollback replay, `SIGWINCH` resize, and `[y/N]` prompt detection.
9. **SSH Compute Hosts (Run Anywhere)**: Auto-discovers `~/.ssh/config` aliases, registers custom DGX / HPC / Jetson / VPS nodes, probes remote GPUs/load via non-interactive SSH, and routes sub-threads to remote targets.
10. **Three-Tier Local Extensions**: `data` Theme Packs (CSS tokens + looping video wallpaper opacity), `sandboxed-ui` live iframe widgets (`connect-src 'none'`), and `trusted-worker` SHA-256 content-bound approval fingerprints (`ap2-*`).

---

## 🚀 60-Second Quickstart

```bash
git clone https://github.com/lvreng/corda.git
cd corda

npm install && npm --prefix web install
npm run build:web

# Start 0-GPU headless daemon & attach frameless Electron desktop app
npm run daemon:start
npm run desktop

# Run the isolated 25-test E2E suite (uses a temp SQLite DB)
npm test
```

## 📄 License

Released under the [MIT License](./LICENSE).
