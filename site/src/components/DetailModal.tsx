import React, { useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, Terminal, X } from 'lucide-react';
import type { BentoFeatureItem, Lang } from '../data/content';
import { useModalDialog } from '../utils/hooks';
import { ScientificDiagram } from './ScientificDiagram';

export type ModalPayload =
  | { kind: 'feature'; item: BentoFeatureItem }
  | { kind: 'spec'; mode: 'architecture' | 'quickstart' }
  | null;

interface DetailModalProps {
  payload: ModalPayload;
  lang: Lang;
  onClose: () => void;
}

const QUICKSTART_CMD = `git clone https://github.com/lvreng/corda.git
cd corda && npm install && npm --prefix web install
npm run build:web
npm run daemon:start  # 启动 0-GPU 解耦后台守护引擎 cordad
npm run desktop       # 启动无边框桌面端 (自动附着 cordad)
npm test              # 端到端测试
npm run test:regression  # 隔离回归测试`;

export const DetailModal: React.FC<DetailModalProps> = ({ payload, lang, onClose }) => {
  const dlgRef = useRef<HTMLDialogElement | null>(null);
  const [copied, setCopied] = useState(false);

  useModalDialog(dlgRef, Boolean(payload), onClose);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(QUICKSTART_CMD);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <dialog
      ref={dlgRef}
      className="lumine-dialog"
      aria-labelledby="corda-modal-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {payload && (
        <div className="modal-shell">
          <div className="modal-bar">
            <div className="modal-bar-left">
              <span className="modal-dot" aria-hidden="true" />
              <h2 id="corda-modal-title" className="modal-title">
                {payload.kind === 'feature'
                  ? `${payload.item.figLabel} · ${payload.item.title[lang]}`
                  : payload.mode === 'architecture'
                    ? lang === 'zh'
                      ? 'Corda 2.1 系统架构白皮书'
                      : 'Corda 2.1 Architecture Whitepaper'
                    : lang === 'zh'
                      ? '本地快速启动与 E2E 验收指南'
                      : 'Local Quickstart & E2E Verification'}
              </h2>
            </div>
            <button
              type="button"
              className="modal-close-btn"
              onClick={onClose}
              aria-label={lang === 'zh' ? '关闭弹窗' : 'Close dialog'}
            >
              <X size={16} />
            </button>
          </div>

          <div className="modal-card">
            {payload.kind === 'feature' && (
              <>
                <div className="modal-hero-art is-paper-art">
                  <ScientificDiagram id={payload.item.id} lang={lang} variant="paper" />
                  <div className="modal-hero-badges">
                    <span className="modal-paper-tag">
                      {payload.item.figLabel} · {payload.item.tag[lang]}
                    </span>
                    <span className="modal-paper-badge">{payload.item.badge[lang]}</span>
                  </div>
                </div>
                <div className="modal-body">
                  <p className="modal-lead">{payload.item.description[lang]}</p>

                  <div className="modal-metrics-row">
                    {payload.item.metrics.map((m) => (
                      <div key={m.label.en} className="modal-metric-box">
                        <strong className="tabular">{m.value[lang]}</strong>
                        <span>{m.label[lang]}</span>
                      </div>
                    ))}
                  </div>

                  <ul className="modal-check-list">
                    {payload.item.highlights[lang].map((line) => (
                      <li key={line}>
                        <CheckCircle2 size={15} color="#2a9d8f" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="modal-code-foot">
                    <span>{lang === 'zh' ? '核心实现模块' : 'Core Implementation'}</span>
                    <code>{payload.item.codeRef}</code>
                  </div>
                </div>
              </>
            )}

            {payload.kind === 'spec' && payload.mode === 'architecture' && (
              <div className="modal-body">
                <p className="modal-lead">
                  {lang === 'zh'
                    ? 'Corda（铭弦）采用「外层轻量编排引擎 + 内层订阅制执行 Agent」双层协同架构，运行于零外部数据库依赖的原生 Node.js 22 + SQLite WAL 引擎之上。'
                    : 'Corda combines a lightweight local orchestration & lossless memory core (Node.js 22 + SQLite WAL) with authenticated official CLI agents (Antigravity / Codex) and direct OpenAI-compatible APIs.'}
                </p>
                <div className="modal-spec-grid">
                  <div className="modal-spec-item">
                    <h4>{lang === 'zh' ? '1. 永续主线 + 方案 D 并发' : '1. Perpetual Main + Concurrency'}</h4>
                    <p>
                      {lang === 'zh'
                        ? '每路主控请求拥有独立 runId 与 AbortController，支持 2–8 路并发及运行中追加延迟合并交付。'
                        : 'Independent runId streams & per-run abort (2–8 concurrent) with deferred coalesced delivery.'}
                    </p>
                  </div>
                  <div className="modal-spec-item">
                    <h4>{lang === 'zh' ? '2. Letta + LCM + 双语向量' : '2. Letta + LCM + Bilingual Vectors'}</h4>
                    <p>
                      {lang === 'zh'
                        ? '100% 原始消息不可变存储，256 维概念向量与 CJK FTS5 融合排序，支持跨分类与跨同义词无损召回。'
                        : 'Immutable SQLite WAL store with 256d concept vectors + CJK FTS5 RRF fusion and verbatim expand.'}
                    </p>
                  </div>
                  <div className="modal-spec-item">
                    <h4>{lang === 'zh' ? '3. Worktree + DAG + 质检门禁' : '3. Worktree + DAG + Quality Gate'}</h4>
                    <p>
                      {lang === 'zh'
                        ? '并行改码自动独立分支沙箱，任务阶段依赖自动唤醒下游，交付前 6 维门禁核验并可自动 1 轮自愈。'
                        : 'Automatic corda/* worktrees, stage-dependency handoff, and 6-point PreDeliver verification.'}
                    </p>
                  </div>
                  <div className="modal-spec-item">
                    <h4>{lang === 'zh' ? '4. 安全防线与 Hermes 演进' : '4. Security & Hermes Skills'}</h4>
                    <p>
                      {lang === 'zh'
                        ? '会话级 X-Corda-Token 防跨站执行、CSP sandbox HTML 预览网关，及待审 SKILL.md 自演进闭环。'
                        : 'Session X-Corda-Token CSRF guard, CSP-sandboxed HTML preview, and reviewable SKILL.md drafts.'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {payload.kind === 'spec' && payload.mode === 'quickstart' && (
              <div className="modal-body">
                <p className="modal-lead">
                  {lang === 'zh'
                    ? 'Corda 完全本地运行，零外部云数据库依赖。只需 Node.js 22+ 与已登录的官方 agy / codex CLI（或本地 Ollama），几步即可启动桌面工作台：'
                    : 'Corda runs 100% locally with zero external databases. Requires Node.js 22+ and authenticated agy / codex CLI (or any OpenAI-compatible endpoint):'}
                </p>

                <div className="modal-term-box">
                  <div className="modal-term-head">
                    <span>
                      <Terminal size={13} />
                      bash
                    </span>
                    <button type="button" className="modal-copy-btn" onClick={handleCopy}>
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copied ? (lang === 'zh' ? '已复制' : 'Copied') : lang === 'zh' ? '复制命令' : 'Copy'}</span>
                    </button>
                  </div>
                  <pre className="modal-term-pre">{QUICKSTART_CMD}</pre>
                </div>

                <ul className="modal-check-list">
                  <li>
                    <CheckCircle2 size={15} color="#2a9d8f" />
                    <span>
                      {lang === 'zh'
                        ? '本地工作台默认监听 http://127.0.0.1:4319，仅限本机回环访问并受会话 Token 保护'
                        : 'Binds exclusively to 127.0.0.1:4319 with per-session X-Corda-Token CSRF protection'}
                    </span>
                  </li>
                  <li>
                    <CheckCircle2 size={15} color="#2a9d8f" />
                    <span>
                      {lang === 'zh'
                        ? '关闭 Electron 窗口默认最小化至系统托盘，后台子代理持续运行并在完成后弹出系统通知'
                        : 'Closing the Electron window minimizes to System Tray while background agents finish and notify you'}
                    </span>
                  </li>
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
};
