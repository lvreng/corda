import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Cpu, Layers, Play, Sparkles, Terminal } from 'lucide-react';
import type { Lang } from '../data/content';
import { prefersReducedMotion } from '../utils/hooks';
import { ScientificDiagram, type DiagramId } from './ScientificDiagram';

interface HeroGalleryProps {
  lang: Lang;
  onOpenSpecDialog: (mode: 'architecture' | 'quickstart') => void;
}

const FRAME_GALLERY: Array<{ diagramId: DiagramId; fig: string; labelZh: string; labelEn: string }> = [
  { diagramId: 'non-blocking-main', fig: 'FIG. 02', labelZh: '无阻塞并发', labelEn: 'Non-Blocking' },
  { diagramId: 'task-dag', fig: 'FIG. 03', labelZh: '依赖 DAG', labelEn: 'Task DAG' },
  { diagramId: 'git-worktree', fig: 'FIG. 04', labelZh: 'Worktree', labelEn: 'Worktree' },
  { diagramId: 'lossless-lcm', fig: 'FIG. 07', labelZh: '无损金字塔', labelEn: 'Lossless DAG' },
];

export const HeroGallery: React.FC<HeroGalleryProps> = ({ lang, onOpenSpecDialog }) => {
  const heroRef = useRef<HTMLElement | null>(null);
  const frameRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const centerRef = useRef<HTMLButtonElement | null>(null);
  const [offset, setOffset] = useState(0);
  const [pokeCount, setPokeCount] = useState(0);

  // Scroll-linked parallax via single CSS variable --gallery-scroll (0.0000 -> 1.0000)
  useEffect(() => {
    const el = heroRef.current;
    if (!el) return;
    if (prefersReducedMotion()) {
      el.style.setProperty('--gallery-scroll', '0');
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const rect = el.getBoundingClientRect();
      const progress = Math.min(1, Math.max(0, -rect.top / Math.max(1, rect.height)));
      el.style.setProperty('--gallery-scroll', progress.toFixed(4));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const triggerPendulumShuffle = (clickedIdx?: number) => {
    setOffset((o) => (o + 1) % FRAME_GALLERY.length);
    setPokeCount((n) => n + 1);
    if (prefersReducedMotion()) return;

    // Damped physical WAAPI pendulum impulse on hanging scientific plates
    frameRefs.current.forEach((node, idx) => {
      if (!node) return;
      const dir = idx % 2 === 0 ? 1 : -1;
      const amp = clickedIdx === idx ? 3.2 : 2.1;
      node.animate(
        [
          { transform: 'rotate(0deg)' },
          { transform: `rotate(${dir * amp}deg)` },
          { transform: `rotate(${-dir * amp * 0.66}deg)` },
          { transform: `rotate(${dir * amp * 0.36}deg)` },
          { transform: `rotate(${-dir * amp * 0.14}deg)` },
          { transform: 'rotate(0deg)' },
        ],
        { duration: 1500, easing: 'ease-out' }
      );
    });

    centerRef.current?.animate(
      [
        { transform: 'scale(1) translate3d(0, 0, 0)' },
        { transform: 'scale(1.024) translate3d(0, -4px, 0)' },
        { transform: 'scale(0.994) translate3d(0, 2px, 0)' },
        { transform: 'scale(1) translate3d(0, 0, 0)' },
      ],
      { duration: 760, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  };

  return (
    <section id="top" ref={heroRef} className="hero-stage" aria-label="Corda Hero">
      <div className="hero-wash" aria-hidden="true" />

      <div className="wrap hero-inner">
        {/* Scientific Drafting Gallery: 4 Hanging Vector Schematic Plates + Orthographic Centerpiece */}
        <div
          className="hero-gallery"
          aria-label={lang === 'zh' ? '点击核心图或图版轮换系统原理图' : 'Click centerpiece or plates to shuffle schematics'}
        >
          <span className="hero-spark is-s1" aria-hidden="true">+</span>
          <span className="hero-spark is-s2" aria-hidden="true">✦</span>
          <span className="hero-spark is-s3" aria-hidden="true">+</span>

          {[0, 1, 2, 3].map((slotIdx) => {
            const item = FRAME_GALLERY[(slotIdx + offset) % FRAME_GALLERY.length];
            return (
              <div key={slotIdx} className={`hero-hang-slot slot-${slotIdx + 1}`}>
                <span className="hero-cord" aria-hidden="true" />
                <button
                  ref={(el) => {
                    frameRefs.current[slotIdx] = el;
                  }}
                  type="button"
                  className="hero-hang-frame"
                  onClick={() => triggerPendulumShuffle(slotIdx)}
                  title={lang === 'zh' ? `点击摆动并轮换原理图 · ${item.labelZh}` : `Click to swing & shuffle · ${item.labelEn}`}
                >
                  <span className="hero-frame-mat is-paper-mat">
                    <ScientificDiagram id={item.diagramId} lang={lang} variant="paper" compact />
                    <span className="hero-frame-caption is-paper-cap">
                      <em>{item.fig}</em>
                      <span>{lang === 'zh' ? item.labelZh : item.labelEn}</span>
                    </span>
                  </span>
                </button>
              </div>
            );
          })}

          {/* Original Prism Crystal Centerpiece Sculpture (LCP Hero Image — fetchPriority="high") */}
          <button
            ref={centerRef}
            type="button"
            className="hero-centerpiece"
            onClick={() => triggerPendulumShuffle()}
            aria-label={lang === 'zh' ? '点击棱镜晶核切换视觉视角' : 'Click prism centerpiece to shuffle gallery plates'}
          >
            <img
              src="./art/hero-centerpiece.jpg"
              alt={lang === 'zh' ? 'Corda 黑曜石棱镜晶核主视觉雕塑' : 'Corda Obsidian Prism centerpiece sculpture'}
              fetchPriority="high"
              decoding="async"
            />
            {pokeCount > 0 && (
              <span className="hero-poke-hint" aria-live="polite">
                {lang === 'zh' ? `已切换视觉视角 #${(offset % FRAME_GALLERY.length) + 1}` : `Visual View #${(offset % FRAME_GALLERY.length) + 1}`}
              </span>
            )}
          </button>
        </div>

        {/* Display Brand Wordmark + Tilted Metallic Gold Version Badge */}
        <div className="hero-copy">
          <h1 className="hero-wordmark">
            <span className="hero-logo-ink">Corda</span>
            <span className="badge-gold">2.1</span>
          </h1>

          <p className="hero-tagline">
            {lang === 'zh'
              ? '在同一条时间线上跟踪多个智能体，从上次停下的阶段继续。'
              : 'Track every agent on one timeline and pick up where a task left off.'}
          </p>

          <p className="hero-bullets">
            {lang === 'zh' ? (
              <>
                <span>桌面与手机同步查看</span>
                <span className="b-dot" aria-hidden="true">·</span>
                <span>按版本交接成果</span>
                <span className="b-dot" aria-hidden="true">·</span>
                <span>独立 Git 工作树</span>
                <span className="b-dot" aria-hidden="true">·</span>
                <span>
                  模型选择与<strong>推理滑条</strong>
                </span>
              </>
            ) : (
              <>
                <span>Desktop and mobile</span>
                <span className="b-dot" aria-hidden="true">·</span>
                <span>Versioned handoffs</span>
                <span className="b-dot" aria-hidden="true">·</span>
                <span>Isolated Git worktrees</span>
                <span className="b-dot" aria-hidden="true">·</span>
                <span>
                  Model picker and <strong>effort slider</strong>
                </span>
              </>
            )}
          </p>

          {/* 4 Frosted Resource Pills (2x2 on mobile <=540px) + Luminous Deep-Navy Primary CTA */}
          <div className="hero-actions">
            <div className="hero-pills-grid">
              <button
                type="button"
                className="hero-pill"
                onClick={() => onOpenSpecDialog('architecture')}
              >
                <BookOpen size={14} />
                <span>{lang === 'zh' ? '架构白皮书' : 'Architecture'}</span>
              </button>
              <a href="#motion-lab" className="hero-pill">
                <Sparkles size={14} />
                <span>{lang === 'zh' ? '光学 UI 特效' : 'Motion Lab'}</span>
              </a>
              <a href="#architecture" className="hero-pill">
                <Layers size={14} />
                <span>{lang === 'zh' ? '记忆中枢 HUD' : 'Memory HUD'}</span>
              </a>
              <button
                type="button"
                className="hero-pill"
                onClick={() => onOpenSpecDialog('quickstart')}
              >
                <Terminal size={14} />
                <span>{lang === 'zh' ? '本地快速启动' : 'Quickstart'}</span>
              </button>
            </div>

            <a href="#highlights" className="hero-cta-primary">
              <Play size={13} fill="currentColor" />
              <span>{lang === 'zh' ? '检阅系统架构图谱' : 'Inspect Schematics'}</span>
            </a>
          </div>
        </div>
      </div>
    </section>
  );
};
