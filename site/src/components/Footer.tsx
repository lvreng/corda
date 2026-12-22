import React from 'react';
import { ArrowUp } from 'lucide-react';
import type { Lang } from '../data/content';
import { CordaEmblem } from './Navbar';

interface FooterProps {
  lang: Lang;
  onOpenSpecDialog: (mode: 'architecture' | 'quickstart') => void;
}

export const Footer: React.FC<FooterProps> = ({ lang, onOpenSpecDialog }) => {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-statement">
            <p className="footer-lead">
              {lang === 'zh' ? (
                <>
                  让所有对话、记忆与子代理，
                  <br />
                  <span>汇聚于一根永不断裂的弦。</span>
                </>
              ) : (
                <>
                  Every thread, memory, and agent —
                  <br />
                  <span>woven along one unbroken chord.</span>
                </>
              )}
            </p>
            <p className="footer-sub">
              {lang === 'zh'
                ? 'Corda（铭弦）v2.1 · 本地优先、解耦无头守护、无损记忆、支持 AGY / Codex / Claude Code 的多智能体桌面与移动工作台。'
                : 'Corda v2.1 · Local-first, decoupled headless daemon, lossless-memory, multi-CLI (AGY / Codex / Claude Code) agent workbench.'}
            </p>
          </div>

          <div className="footer-col">
            <h4>{lang === 'zh' ? '核心能力' : 'Capabilities'}</h4>
            <a href="#highlights">{lang === 'zh' ? '系统机制科研图谱' : 'System Schematics'}</a>
            <a href="#motion-lab">{lang === 'zh' ? '光学交互特效实验室' : 'Optical Motion Lab'}</a>
            <a href="#workflows">{lang === 'zh' ? '典型多代理协作示例' : 'Workflow Examples'}</a>
            <a href="#highlights">{lang === 'zh' ? 'Git Worktree 沙箱' : 'Git Worktree Sandbox'}</a>
          </div>

          <div className="footer-col">
            <h4>{lang === 'zh' ? '引擎与架构' : 'Architecture'}</h4>
            <a href="#architecture">{lang === 'zh' ? 'Letta + LCM 记忆中枢' : 'Letta + LCM Memory HUD'}</a>
            <a href="#runtime">{lang === 'zh' ? '官方 CLI & 纯 API 引擎' : 'Dual-CLI & Direct API'}</a>
            <a href="#ecosystem">{lang === 'zh' ? 'Hermes 技能自演进' : 'Hermes Skill Distillation'}</a>
            <button type="button" className="footer-link-btn" onClick={() => onOpenSpecDialog('architecture')}>
              {lang === 'zh' ? '系统架构白皮书' : 'Architecture Specs'}
            </button>
          </div>

          <div className="footer-col">
            <h4>{lang === 'zh' ? '使用与验收' : 'Start & Verify'}</h4>
            <button type="button" className="footer-link-btn" onClick={() => onOpenSpecDialog('quickstart')}>
              {lang === 'zh' ? '本地快速启动命令' : 'Local Quickstart'}
            </button>
            <a href="https://github.com/lvreng/corda" target="_blank" rel="noopener noreferrer">
              {lang === 'zh' ? 'GitHub 开源仓库' : 'GitHub Repository'}
            </a>
            <a href="https://github.com/lvreng/corda/actions/workflows/ci.yml" target="_blank" rel="noopener noreferrer">
              {lang === 'zh' ? '构建与测试结果' : 'Build and test results'}
            </a>
            <a href="#runtime">{lang === 'zh' ? 'CSRF Token 与沙箱安全' : 'Local Security Guardrails'}</a>
          </div>
        </div>

        <div className="footer-bottom">
          <div className="footer-brand">
            <CordaEmblem size={24} />
            <span>Corda 2.1 · 铭弦永续工作台</span>
          </div>
          <a href="#top" className="back-to-top">
            <span>{lang === 'zh' ? '回到顶部' : 'Back to top'}</span>
            <ArrowUp size={13} />
          </a>
        </div>
      </div>
    </footer>
  );
};
