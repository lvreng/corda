<div align="center">

<img src="./assets/corda.svg" alt="Corda Logo" width="88" height="88" />

# Corda 2.1（铭弦）

**在桌面和手机上用一个主对话安排多个智能体，跟踪任务、审阅成果、继续未完成的工作。**

<p>
  <a href="https://lvreng.github.io/corda/">
    <img src="https://img.shields.io/badge/🌐_在线宣传网页-Live_Showcase-2563EB?style=for-the-badge" alt="Live Showcase" />
  </a>
  <a href="https://github.com/lvreng/corda/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/lvreng/corda/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI Status" />
  </a>
  <img src="https://img.shields.io/badge/Version-2.1.0-7C3AED?style=for-the-badge" alt="Version 2.1.0" />
  <img src="https://img.shields.io/badge/Node.js-22%2B-16A34A?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 22+" />
  <img src="https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge" alt="MIT License" />
</p>

<p>
  <strong>简体中文</strong> · <a href="./README.en.md">English</a> · <a href="https://lvreng.github.io/corda/">🌐 访问交互式宣传网页</a> · <a href="#-60-秒快速上手">🚀 快速开始</a> · <a href="#-核心架构一览">🧭 系统架构</a>
</p>

</div>

---

## 从 2.0 到 2.1

2.0 让你在一个主对话里调度多个智能体。**2.1 让你看清每个阶段在等谁、交了哪一版结果，以及从哪里继续。**

以编写一份报告为例。两个智能体分别核对资料、分析数据，第三个负责汇总。如果数据分析需要复核，你只需处理这一步，已核对的资料可以直接沿用。等两项结果都就绪，写作助手会收到本轮对应的成果。

| 使用场景 | 2.0 已有能力 | 2.1 的升级 |
| --- | --- | --- |
| 跟进多阶段任务 | 在主对话查看进度，在子对话查看详情 | **执行时间线**把同一轮任务放在一起，展开即可查看依赖、每次执行的模型、耗时和结果。桌面和手机都能回到原对话。 |
| 继续长任务 | 后台守护进程让任务在关窗后继续运行 | **按阶段继续**。重启后恢复尚未执行的队列。符合条件的本地 Antigravity 任务超时后，可手动续接原会话或从头重试，保留历次执行记录。 |
| 交接成果 | 等待前置任务完成后自动启动下一步 | **按成果版本交接**。下游引用本轮上游任务对应的结果，待复核的阶段保留在「待你拍板」。 |
| 并行开发 | Git 工作树分开保存代码改动 | **从同一提交出发**。开启自动隔离后，同批新建的本地工作树共享起点，方便逐个比较实现、审阅差异和合并。 |
| 选择模型 | 可接入多家模型，也能调整推理档位 | **型号和强度分开选**。Antigravity 目录可从本机刷新，同一型号只列一次。主对话与固定子代理可分别用滑条调整支持的档位。 |
| 沿用已有对话 | 可通过脚本导入 Antigravity 历史 | **在桌面端预览并选择导入**。支持 Antigravity、Codex、Claude Code、Cursor 和本地文件，再次同步时跳过重复消息。 |
| 长对话与移动访问 | 流式显示回复，支持从记忆库检索历史 | **减少重复传输和计算**。长回复分批发送新增内容，检索时复用已解码的向量，移动端按需加载界面。 |

桌面端打开 **指挥中枢 → 执行时间线**，移动端打开 **任务 → 执行记录**。选择「查看流程」即可查看同一轮的主任务和子任务。

![Corda 2.1 执行时间线示例，展示资料核对、数据分析和报告汇总的交接关系](./docs/images/corda-2.1-timeline.png)

---

## 🌐 在线交互式宣传主页（Live Showcase）

> **在线体验地址：[https://lvreng.github.io/corda/](https://lvreng.github.io/corda/)**（支持中/英双语切换、物理摆动原理图版、光学交互特效实验室与可拖动任务时间轴，源码位于 [`site/`](./site) 目录）

<div align="center">
  <a href="https://lvreng.github.io/corda/">
    <img src="./docs/images/showcase-hero.png" alt="Corda 在线宣传主页预览" width="100%" />
  </a>
  <p><sub>点击上方预览图直达在线交互式宣传主页 · 基于 Lumine Editorial Motion 风格打造</sub></p>
</div>

---

## ✨ 实机界面预览

### 1. Obsidian Dark · YOLO 单窗口主控与最终产出分流舱
主控中心保持 **1–2 句极简播报** 与双子座 WebGL2 光学流体动效；右侧输出舱将 **「最终产出结果」**（含 `CLI 确定性登记` 徽章、耗时/工具数/Token/记忆命中 **Trace 胶囊**、PreDeliver 质检与行级批注返工）与 **「过程产物」**、**「交互式 POSIX PTY」** 彻底分流。

<div align="center">
  <img src="./docs/images/corda-yolo-dark.png" alt="Corda Obsidian Dark YOLO Cockpit" width="100%" />
</div>

### 2. Corda 指挥中枢 & 无损记忆金字塔（深浅双主题）
<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/images/corda-v2-hub.png" alt="Corda 指挥中枢与沙箱遥测 HUD" width="100%" />
      <p align="center"><sub><b>Corda 指挥中枢</b>：统一「待你拍板」、Cron 定时自动化、SSH 算力主机与严格沙箱 <code>sandboxed-ui</code> GPU/雷达实时 HUD</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/images/corda-memory-light.png" alt="Corda 晶曜浅色与无损记忆中枢" width="100%" />
      <p align="center"><sub><b>晶曜浅色 · 记忆中枢 & LCM</b>：Letta Core Memory、冲突取代链、中英混合语义向量 + FTS5 无损回溯</sub></p>
    </td>
  </tr>
</table>

---

## 💡 Corda 适合哪些场景？

| 常见痛点 | Corda 的系统级解法 |
| :--- | :--- |
| 几十个聊天窗口来回翻找，进度失控 | **永续单入口主控 + 统一「待你拍板」收件箱**：所有任务在一个主控入口下达，自动拆发分类子对话；所有阻塞确认、PTY 输入、待合并分支与技能草稿集中呈现，桌面端与手机端实时同步 |
| 上下文爆掉后丢失关键参数与早期决定 | **Letta + Lossless-Claw 无损摘要金字塔**：SQLite WAL 永久保留 100% 原始消息，超长对话自动折叠为多层 DAG 摘要，结合 **中英混合语义向量 + CJK FTS5** 随时无损还原原文 |
| 多个 Agent 并行改代码互相覆盖 | **生产级 Git Worktree 隔离引擎**：并行编码子对话自动分配外部隔离分支（支持 `.corda.yaml` 自动软链 `node_modules`/`.venv` 与初始化脚本），提供可视化 Diff、**行级批注打包返工**与防误删安全回收 |
| 关闭桌面窗口就掉线，常驻又狂吃显存 | **解耦无头引擎 `cordad`（0 GPU 常驻）**：关闭 Electron 界面立刻销毁全部 GPU/渲染进程，仅留 ~70 MB 纯 Node 后台守护继续跑子对话、Cron 定时任务、PTY 与手机远程访问 |
| 单一模型限流 / 锁死单一厂商 | **官方合规多通道 + 配额容灾 Failover**：原生支持 **Antigravity (`agy`)**、**OpenAI Codex (`codex`)**、**Claude Code (`claude`)** 与标准 OpenAI 兼容 API（Ollama/DeepSeek/vLLM），遇 429/Quota 自动无缝接力 |

---

## 🔥 Corda 核心特性全景

<details open>
<summary><b>🏛️ 1. 解耦无头引擎 <code>cordad</code> 与自驱命令行 <code>corda</code> CLI</b></summary>

- **界面与引擎彻底解耦**：Electron 桌面壳秒级附着 `cordad`；关闭桌面窗口时 0 GPU 占用，随时可重新打开界面或通过手机 App/浏览器接入；支持 `Ctrl+Shift+Q` 一键连同守护进程完全退出。
- **14 个自驱 CLI 命令**：`corda status`、`corda agent-context --json`、`corda deliverable publish`、`corda needs-you`、`corda subthread`、`corda memory`、`corda worktree cleanup`、`corda automations`、`corda hosts`、`corda pty list`。
- **确定性最终产出登记**：子 Agent 可直接通过 `corda deliverable publish` 或 MCP 工具 `prism_deliverable_publish` 显式登记最终报告与多媒体附件，彻底告别脆弱正则猜测。

</details>

<details open>
<summary><b>🧠 2. 三层无损记忆架构（Letta Core + 共享记忆库 + Lossless-Claw DAG）</b></summary>

- **Letta Core Memory**：`<persona>` / `<human>` / `<workspace_state>` / `<routing_policy>` 常驻上下文且人机共编。
- **跨分类共享记忆**：7 大结构化分类、`supersedes_id` 冲突取代链、敏感 Token 自动脱敏、人机共读 `MEMORY.md` 实时镜像。
- **Lossless-Claw 无损金字塔**：原始消息永不删除，自动逐层折叠为 Depth 0 → Depth 1+ 摘要，通过 `lcm_grep` / `lcm_expand` + 中英混合语义向量秒级召回原文。
- **Sleep-Time 后台整理 & Hermes 技能自演进**：空闲时自动整理记忆、重分类子对话，并从高频成功路径自动蒸馏标准 `SKILL.md` 草稿供一键审批转正。

</details>

<details open>
<summary><b>⚡ 3. 生产级工程闭环（Worktree · 行级批注 · Design Mode · 交互式 PTY）</b></summary>

- **生产级 Git Worktree 沙箱**：外部隔离目录防系统盘占满，可通过 `.corda.yaml` / `.corda.json` / `orca.yaml` 配置依赖共享与可选的初始化脚本，支持 `keepWhenUntracked` 防误删清理预检。
- **Diff & 报告行级审阅批注**：在代码 Diff 或全屏最终报告中点击任意行号写下修改意见，一键「打包 N 条批注发回返工」，由子对话精准定向修正。
- **沙箱网页 Design Mode 元素拾取器**：预览生成的 HTML 页面时开启 Design Mode（严格 `sandbox allow-scripts` + `connect-src 'none'` 隔离），点击任意页面元素即提取 CSS 选择器、尺寸与计算样式，一键直传对话定向修改。
- **可重连交互式 POSIX PTY Host**：零原生 C++ ABI 依赖（`pty-helper.py` + `pty-engine.mjs`），64 KB 滚动缓冲热重连、`SIGWINCH` 自适应窗口、自动探测 `[y/N]` 等待确认提示并上报「待你拍板」。

</details>

<details open>
<summary><b>🌍 4. Run Anywhere：SSH 算力集群 · 定时自动化 · 零信任移动远程</b></summary>

- **SSH 算力主机路由**：只读自动发现 `~/.ssh/config` 节点并支持自定义登记 DGX / 超算 / Jetson / VPS 节点，一键非交互 SSH 探测 GPU 显存/温度/负载，新建子对话可直接指定目标计算节点。
- **定时自动化（Automations）**：内置零外部依赖 5 段标准 Cron / 固定间隔 / Webhook 引擎，在 `cordad` 中 7×24 准点触发，自动派发子对话并将报告推送至桌面与手机端。
- **零信任手机 PWA & Android 原生 APK**：支持 Tailscale 零信任私网与自有 VPS 加密通道，一次性 8 位扫码配对、256-bit 设备令牌、独立 Capacitor Android APK 与首页置顶「待你拍板」一键审批。

</details>

<details open>
<summary><b>🎨 5. 黑曜石棱镜光学 UI 与三层安全本地扩展系统</b></summary>

- **四套光学主题 + WebGL2 动效引擎**：晶曜浅色 / 暖雪花石 / 曜黑深色 / 暖炭黑，搭配微字符 2D 波动方程背景、底部地平线棱镜极光、弹簧物理滑轨与窗口失焦 0fps 自动休眠。
- **三层权限隔离扩展（`data` / `sandboxed-ui` / `trusted-worker`）**：
  - `data` 零代码主题包（内置 3 套 + 支持循环视频壁纸与玻璃透明度滑块）；
  - `sandboxed-ui` 严格沙箱 iframe 实时 HUD（内置 **算力遥测仪表** 与 **多智能体脉冲雷达**，`connect-src 'none'`）；
  - `trusted-worker` 强制 SHA-256 内容绑定审批指纹（`ap2-<16hex>`），文件变更即自动失效重审。

</details>

---

## 🧭 核心架构一览

```mermaid
flowchart TB
  subgraph Clients["多端轻量化交互壳（随时关闭 · 0 后台负担）"]
    Desktop["Electron 无边框桌面端<br/>Obsidian Prism WebGL2 + 托盘通知"]
    Mobile["Mobile PWA / Android APK<br/>扫码零信任配对 · 待你拍板横幅"]
    CLI["自驱 CLI (corda) & MCP Server<br/>14 命令 · agent-context JSON"]
  end

  subgraph Daemon["cordad 解耦无头守护引擎 (Node.js 22 · ~70MB · 0 GPU)"]
    API["HTTP + SSE 事件总线<br/>CSRF Token + 远端零信任鉴权"]
    Orch["M:N 无阻塞永续主控编排器<br/>Task DAG · 延迟合并交付 · PreDeliver 质检"]
    Inbox["统一「待你拍板」收件箱<br/>澄清 · PTY · Worktree · 行级批注 · 技能草稿"]
    Auto["Cron / Interval / Webhook 自动化调度"]
    PTY["POSIX PTY Host (64KB 热重连)"]
    Ext["三层安全扩展引擎<br/>data / sandboxed-ui / trusted-worker"]
  end

  subgraph Memory["零外部依赖本地持久化层 (SQLite WAL)"]
    Core["Letta Core Memory & 共享记忆库<br/>中英语义向量 + CJK FTS5 + MEMORY.md"]
    LCM["Lossless-Claw 不可变原文库 + 多层摘要 DAG"]
    Trace["Task Traces · Registered Deliverables · Annotations"]
  end

  subgraph Execution["官方合规执行层 & 隔离环境"]
    Providers["Antigravity (agy) · Codex (codex) · Claude Code (claude) · OpenAI API<br/>遇 429 / Quota 自动 Failover 容灾切换"]
    WT["生产级 Git Worktree 隔离沙箱<br/>.corda.yaml 软链 + keepWhenUntracked 保护"]
    SSH["Run Anywhere SSH 算力主机<br/>Local · DGX · 超算 · Jetson"]
  end

  Desktop <--> API
  Mobile <--> API
  CLI <--> API
  API --> Orch & Inbox & Auto & PTY & Ext
  Orch <--> Core & LCM & Trace
  Orch --> Providers
  Providers --> WT & SSH
```

---

## 🚀 60 秒快速上手

### 环境要求
- **Node.js 22+**（内置原生 `node:sqlite`，零 C++ 编译依赖）
- **Python 3**（用于零 ABI 交互式 POSIX PTY 桥接）
- **Git**（用于并行代码 Worktree 隔离与 Diff 审阅）
- 可选安装并登录官方 CLI：**Google Antigravity (`agy`)**、**OpenAI Codex (`codex`)**、**Claude Code (`claude`)**，或任意 OpenAI 兼容 API（如 Ollama / DeepSeek / vLLM）；零配置下亦可直接使用内置离线演示引擎体验完整流程。

### 1. 克隆与安装构建

```bash
git clone https://github.com/lvreng/corda.git
cd corda

# 安装后端、前端依赖并构建桌面 Web 资源
npm install
npm --prefix web install
npm run build:web
```

### 2. 启动 Corda

```bash
# 方式 A：一键启动无边框 Electron 桌面应用（自动拉起/附着 cordad 无头守护进程）
npm run desktop
# Linux 下也可直接使用启动脚本：
./corda-desktop.sh

# 方式 B：独立管理 cordad 无头后台引擎（关闭界面后 0 GPU 持续运行）
npm run daemon:start
npm run daemon:status
npm run daemon:stop

# 方式 C：仅在前台运行本地 HTTP+SSE 服务（浏览器访问 http://127.0.0.1:4319）
npm start
```

### 3. 使用自驱 CLI 与 MCP 桥接

```bash
# 链接全局 `corda` 命令（或直接用 node bin/corda.mjs）
ln -sf "$(pwd)/bin/corda.mjs" ~/.local/bin/corda

corda status                                     # 查看 cordad 运行态与内存占用
corda agent-context --json                       # 供外部 Agent 读取机器可读命令清单
corda needs-you                                  # 查看跨会话「待你拍板」清单
corda hosts list                                 # 查看本机与 ~/.ssh/config 算力主机
corda worktree cleanup                           # 预检可安全回收的 Worktree
corda deliverable publish ./report.md --title "最终报告"  # 确定性登记最终产出

# 将 Corda 共享记忆与产出工具暴露给外部 CLI Agent（MCP）
agy mcp add corda -- node "$(pwd)/mcp/prismclaw-mcp.mjs"
codex mcp add corda -- node "$(pwd)/mcp/prismclaw-mcp.mjs"
```

### 4. 选择模型和推理强度

在桌面端打开「设置 → 重新检测」，或在移动端的模型面板点击「刷新模型」，即可从本机 `agy models` 更新 Antigravity 目录。每个型号只列一次。选中后，用滑条调整该型号支持的推理档位，也可以使用方向键、Home 和 End。只有一个档位时隐藏滑条。自动编排可根据任务难度选型。

### 5. 查看执行记录和继续任务

打开「执行时间线」，选择任务查看历次结果。符合条件的本地 Antigravity 任务可选择「继续上次会话」，沿用原模型和工作区。需要重新开始时选择「从头重试」。两项操作都需要手动确认，可能消耗模型额度。确认前请先核对已生成的文件和已提交的作业。

「待你拍板」汇总需要处理的任务。标为已阅只会清除提醒，后续任务仍会等待上游交付。已有对话会保留，执行历史从升级后开始记录。

### 6. 本地预览与测试

```bash
# 构建 Web 后运行 26 项端到端测试，数据库位于临时目录
npm run build:web
npm test

# 独立回归测试使用临时 HOME、Git 仓库、SQLite 和本机模拟接口
npm run test:regression
# 追加流式传输量及向量检索基准
npm run bench

# 本地预览或构建宣传网页（源码位于 site/）
npm --prefix site install
npm --prefix site run dev      # 默认 http://127.0.0.1:4320
```

---

## ⌨️ 常用快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Ctrl + K` | 打开全局命令面板（秒跳对话 / 记忆 / 切换主题 / 触发 Sleep-Time 整理） |
| `Ctrl + Shift + Y` | 一键切换 **YOLO 沉浸单窗口主控模式** |
| `Ctrl + B` | 折叠 / 展开左侧分类导航栏 |
| `Ctrl + J` | 折叠 / 展开右侧最终产出与交互式 PTY 舱 |
| `Ctrl + Shift + L` | 快速切换黑曜石浅色（晶曜浅色）与深色（曜黑深色） |
| `Ctrl + Q` / `Ctrl + Shift + Q` | 仅关闭桌面界面（保持 `cordad` 0-GPU 常驻） / 连同后台引擎完全停止 |

---

## 🔒 安全与零信任设计

OpenAI 兼容接口使用设置中保存的端点和专用密钥。新安装默认关闭工作树初始化脚本，默认共享目录不包含 `.env`。已有工作树配置继续生效。

- **本地 API CSRF / Origin 硬防线**：本机 `127.0.0.1` 变更型接口强制校验每会话随机 `X-Corda-Token` 并拦截跨域 `Origin` 与 `Sec-Fetch-Site: cross-site`。
- **远端零信任配对**：远端设备仅允许通过 5 分钟一次性 8 位配对码兑换 256-bit 哈希设备令牌（默认禁用远端 Shell 与 PTY 执行，严禁远端关闭守护进程，支持电脑端一键即时吊销）。
- **沙箱内容隔离**：HTML 交互预览与 `sandboxed-ui` 扩展组件统一强制 `sandbox allow-scripts` + `connect-src 'none'` 响应头；`trusted-worker` 扩展需用户显式核准 SHA-256 目录指纹（`ap2-*`）。
- **隐私零上传**：全部对话、记忆库与技能草稿默认 100% 存储在本地 `data/`（已加入 `.gitignore`），不依赖任何云端中间服务器。

---

## 📂 项目结构

```text
corda/
├── bin/
│   └── corda.mjs                  # Corda 自驱 CLI（14 命令 + agent-context）
├── desktop/
│   ├── main.mjs                   # Electron 无边框主进程（附着 cordad + 托盘/通知）
│   └── preload.cjs                # 安全上下文桥接
├── server/
│   ├── index.mjs                  # HTTP + SSE API 网关、安全中间件与 Design Mode 注入
│   ├── daemon.mjs                 # cordad 无头守护生命周期管理
│   ├── db.mjs                     # Node 22 原生 SQLite WAL 引擎与增量迁移
│   ├── orchestrator.mjs           # M:N 无阻塞永续主控、Task DAG 与延迟合并交付
│   ├── memory-engine.mjs          # Letta Core + 共享记忆 + Lossless-Claw DAG + 混合语义召回
│   ├── providers.mjs              # Antigravity / Codex / Claude Code / OpenAI API + 自动 Failover
│   ├── deliverables-engine.mjs    # 确定性最终产出、行级批注、Needs-You 与 Task Traces
│   ├── worktree-engine.mjs        # 生产级 Git Worktree 沙箱、.corda.yaml 软链与安全清理
│   ├── automations-engine.mjs     # 零依赖 5 段 Cron / Interval / Webhook 定时引擎
│   ├── pty-engine.mjs             # 可重连交互式 POSIX PTY 管理器（64KB 缓冲 + 输入探针）
│   ├── pty-helper.py              # 零原生 ABI 依赖 POSIX PTY 桥接助手
│   ├── hosts-engine.mjs           # ~/.ssh/config 自动发现与远端算力节点 GPU 探测
│   ├── extensions-engine.mjs      # 三层本地扩展（主题包 / 沙箱 HUD / 指纹审批）
│   ├── remote-engine.mjs          # Tailscale / VPS 零信任手机配对与设备管理
│   └── skills-engine.mjs          # 本地多源 SKILL.md 扫描与 Hermes 自动蒸馏
├── web/                           # React 19 + TypeScript + Vite 桌面与移动 PWA/Capacitor 前端
├── site/                          # Corda 在线交互式宣传主页（GitHub Pages 自动部署）
├── mcp/                           # 标准 MCP Server 桥接外部 CLI Agent
└── scripts/
    ├── test-e2e.mjs               # 26 项端到端自动化验收测试套件
    ├── test-regression.mjs        # 运行隔离回归检查及可选基准测试
    └── build-android-apk.sh       # Capacitor Android 签名 APK 一键构建脚本
```

---

## 📄 开源协议与致谢

本项目基于 [MIT License](./LICENSE) 开源。架构设计汲取并融合了 [Letta (MemGPT)](https://github.com/letta-ai/letta)、[Lossless-Claw](https://github.com/Martian-Engineering/lossless-claw)、OpenClaw、Hermes Agent 与 Orca 等前沿多智能体工作台的工程思想。

<div align="center">
  <br />
  <a href="https://lvreng.github.io/corda/"><strong>🌐 立即浏览 Corda 在线交互式宣传主页 →</strong></a>
  <br /><br />
  <sub>如果 Corda 对你的多智能体工作流有所帮助，欢迎点亮右上角的 ⭐ Star 支持！</sub>
</div>
