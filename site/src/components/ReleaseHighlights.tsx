import { ArrowUpRight, ChevronDown, GitBranch, History, ListChecks, SlidersHorizontal, Workflow } from 'lucide-react';
import type { Lang } from '../data/content';
import '../styles/release-highlights.css';

const updates = [
  {
    icon: ListChecks,
    zh: ['桌面与手机同步查看执行时间线', '在桌面端打开「指挥中枢 → 执行时间线」，或在手机上打开「任务 → 执行记录」。展开同一轮任务，就能查看每个阶段的依赖、模型、主机、耗时和历次结果。'],
    en: ['One timeline on desktop and mobile', 'Open Command Center → Execution Timeline on desktop or Tasks → Execution History on mobile. Expand a workflow to see dependencies, models, hosts, durations and the results of each attempt.'],
  },
  {
    icon: Workflow,
    zh: ['按阶段继续，按版本交接成果', '资料核对已完成、数据分析还在复核时，只需处理分析这一步。两项成果就绪后，写作助手会收到本轮对应的版本。本地 Antigravity 任务超时后，符合条件时可手动确认继续原会话。'],
    en: ['Resume a stage and hand off the right version', 'If the sources are checked but the analysis needs review, revisit just the analysis. The writer receives both results from this run when they are ready. After a timeout, you can confirm a continuation for eligible local Antigravity sessions.'],
  },
  {
    icon: GitBranch,
    zh: ['从同一提交创建独立 Git 工作树', '开启自动隔离后，同批新建的本地工作树从同一版代码出发。可以让多个智能体分别实现一个需求，再逐个查看差异、批注和合并。复用工作树时会核对仓库和分支。'],
    en: ['Compare parallel changes from one commit', 'With auto-isolation enabled, new local Git worktrees in a batch start at the same commit. Compare implementations, annotate diffs and merge selected changes. Corda checks the repository and branch before reusing a worktree.'],
  },
  {
    icon: SlidersHorizontal,
    zh: ['模型选择与推理滑条', '从本机刷新 Antigravity 模型目录。同一型号只列一次，可分别为主对话和固定子代理选择模型，再用滑条调整各自支持的推理强度。'],
    en: ['Model picker and effort slider', 'Refresh the Antigravity catalog from the local CLI. Each model appears once. Choose models for the main conversation and fixed sub-agent separately, then adjust the supported reasoning levels with a slider.'],
  },
  {
    icon: History,
    zh: ['导入已有对话，继续长期项目', '在桌面端预览并导入 Antigravity、Codex、Claude Code、Cursor 会话或本地文件。再次同步时跳过重复消息。长回复分批传输，检索时复用已解码的向量，移动端按需加载界面。'],
    en: ['Bring existing conversations into long projects', 'Preview and import Antigravity, Codex, Claude Code and Cursor conversations or local files on desktop. Repeat imports skip duplicate messages. Long replies stream in batches, searches reuse decoded vectors and mobile views load on demand.'],
  },
];

export function ReleaseHighlights({ lang }: { lang: Lang }) {
  const zh = lang === 'zh';
  return (
    <section className="wrap release-highlights" id="corda-2-1" aria-labelledby="release-title">
      <div className="glass-panel release-panel">
        <header>
          <p className="kicker"><i aria-hidden="true" />{zh ? '新增功能' : 'What’s new'}</p>
          <h2 id="release-title">Corda 2.1</h2>
          <p className="sec-lede">
            {zh ? '在同一条时间线上跟踪多个智能体，从上次停下的阶段继续。'
              : 'Track every agent on one timeline and pick up where a task left off.'}
          </p>
          <div className="release-links">
            <a href={zh ? 'https://github.com/lvreng/corda#从-20-到-21' : 'https://github.com/lvreng/corda/blob/main/README.en.md#from-20-to-21'}>
              {zh ? '对比 2.0' : 'Compare with 2.0'} <ArrowUpRight size={15} aria-hidden="true" />
            </a>
            <a href="https://github.com/lvreng/corda/actions/workflows/ci.yml">
              {zh ? '构建与测试结果' : 'Build and test results'} <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </div>
        </header>
        <div>
          {updates.map(({ icon: Icon, ...text }, index) => (
            <details key={text.en[0]} open={index === 0}>
              <summary>
                <Icon size={18} aria-hidden="true" />
                {text[lang][0]}
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <p>{text[lang][1]}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
