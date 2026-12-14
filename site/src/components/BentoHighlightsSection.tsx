import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { Flip } from 'gsap/Flip';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { BENTO_FEATURES, type BentoFeatureItem, type Lang } from '../data/content';
import {
  prefersReducedMotion,
  useDocumentVisible,
  useInView,
  useMediaQuery,
  useReveal,
} from '../utils/hooks';
import { ScientificDiagram } from './ScientificDiagram';

gsap.registerPlugin(Flip);

interface BentoHighlightsSectionProps {
  lang: Lang;
  modalOpen: boolean;
  onInspectFeature: (item: BentoFeatureItem) => void;
}

export const BentoHighlightsSection: React.FC<BentoHighlightsSectionProps> = ({
  lang,
  modalOpen,
  onInspectFeature,
}) => {
  const [revealRef, revealed] = useReveal(0.12);
  const [inViewRef, inView] = useInView(0.25);
  const docVisible = useDocumentVisible();
  const isMobile = useMediaQuery('(max-width: 600px)');

  const [order, setOrder] = useState<Array<BentoFeatureItem['id']>>(() => BENTO_FEATURES.map((f) => f.id));
  const [userFrozen, setUserFrozen] = useState(false);

  const gridRef = useRef<HTMLDivElement | null>(null);
  const flipStateRef = useRef<Flip.FlipState | null>(null);

  const setSectionRef = useCallback(
    (node: HTMLElement | null) => {
      revealRef.current = node;
      inViewRef.current = node;
    },
    [revealRef, inViewRef]
  );

  const promoteTile = useCallback((id: BentoFeatureItem['id']) => {
    setOrder((prev) => {
      if (prev[0] === id) return prev;
      if (gridRef.current && !prefersReducedMotion()) {
        flipStateRef.current = Flip.getState(gridRef.current.querySelectorAll('.bento-tile'));
      }
      const next = [...prev];
      const idx = next.indexOf(id);
      if (idx <= 0) return prev;
      const oldZero = next[0];
      next[0] = id;
      next[idx] = oldZero;
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const state = flipStateRef.current;
    if (!state) return;
    flipStateRef.current = null;
    Flip.from(state, {
      duration: 0.9,
      ease: 'power3.inOut',
      absolute: true,
      scale: true,
      zIndex: 3,
      prune: true,
    });
  }, [order]);

  useEffect(() => {
    if (isMobile || !inView || !docVisible || modalOpen || userFrozen || prefersReducedMotion()) {
      return;
    }
    const timer = window.setInterval(() => {
      setOrder((prev) => {
        if (gridRef.current && !prefersReducedMotion()) {
          flipStateRef.current = Flip.getState(gridRef.current.querySelectorAll('.bento-tile'));
        }
        const [first, ...rest] = prev;
        return [...rest, first];
      });
    }, 8000);
    return () => window.clearInterval(timer);
  }, [isMobile, inView, docVisible, modalOpen, userFrozen]);

  const featureMap = new Map(BENTO_FEATURES.map((f) => [f.id, f]));
  const orderedItems = order
    .map((id) => featureMap.get(id))
    .filter((x): x is BentoFeatureItem => Boolean(x));

  return (
    <section
      id="highlights"
      ref={setSectionRef}
      className={`sec ${revealed ? 'is-in' : ''}`}
      aria-labelledby="highlights-heading"
    >
      <div className="wrap">
        <div className="sec-head">
          <p className="kicker rv" style={{ '--i': 0 } as React.CSSProperties}>
            <i aria-hidden="true" />
            {lang === 'zh' ? 'SYSTEM SCHEMATICS · 核心机制科研图谱' : 'SYSTEM SCHEMATICS'}
          </p>
          <h2 id="highlights-heading" className="rv" style={{ '--i': 1 } as React.CSSProperties}>
            {lang === 'zh' ? (
              <>
                一条永续主线，
                <br />
                <span className="muted">九大机制严谨协同。</span>
              </>
            ) : (
              <>
                One perpetual thread.
                <br />
                <span className="muted">Nine rigorously engineered mechanisms.</span>
              </>
            )}
          </h2>
          <p className="sec-lede rv" style={{ '--i': 2 } as React.CSSProperties}>
            {lang === 'zh'
              ? '每张卡片均配有完整系统原理图（FIG. 01–09），涵盖并发控制、拓扑依赖 DAG、Git Worktree 隔离、RRF 混合召回与质检闭环。点击任意图卡即可平滑变形置顶详览。'
              : 'Each tile pairs a crisp systems schematic (FIG. 01–09) with formal guarantees — covering concurrency, topological DAG handoff, Worktree isolation, hybrid RRF recall, and PreDeliver verification. Click any tile to morph it into focus.'}
          </p>
        </div>

        {/* Desktop 4x3 GSAP FLIP Bento Grid / Mobile Horizontal Snap Carousel */}
        <div
          ref={gridRef}
          className="bento-grid rv"
          style={{ '--i': 3 } as React.CSSProperties}
          onPointerDownCapture={() => setUserFrozen(true)}
          onFocusCapture={() => setUserFrozen(true)}
        >
          {orderedItems.map((item, idx) => {
            const isFeatured = idx === 0 && !isMobile;
            return (
              <article
                key={item.id}
                data-flip-id={item.id}
                className={`bento-tile is-schematic ${isFeatured ? 'is-featured' : ''}`}
                style={{ '--tile-accent': item.accent } as React.CSSProperties}
                onClick={() => {
                  if (isMobile) {
                    onInspectFeature(item);
                  } else if (!isFeatured) {
                    promoteTile(item.id);
                  }
                }}
              >
                <div className="bento-media is-diagram-layer">
                  <ScientificDiagram
                    id={item.id}
                    lang={lang}
                    variant={isFeatured ? 'dark' : 'dark'}
                    compact={!isFeatured}
                  />
                  <div className="bento-scrim is-diagram-scrim" aria-hidden="true" />
                </div>

                <div className="bento-content">
                  <div className="bento-top-row">
                    <span className="bento-tag mono">
                      {item.figLabel} · {item.tag[lang]}
                    </span>
                    <span className="bento-badge">{item.badge[lang]}</span>
                  </div>

                  <div className="bento-bottom">
                    <h3 className="bento-title">{item.title[lang]}</h3>
                    {(isFeatured || isMobile) && (
                      <p className="bento-sub">{item.subtitle[lang]}</p>
                    )}

                    {isFeatured && (
                      <>
                        <div className="bento-metrics">
                          {item.metrics.map((m) => (
                            <div key={m.label.en} className="bento-metric-chip">
                              <span className="bento-metric-val tabular">{m.value[lang]}</span>
                              <span className="bento-metric-lbl">{m.label[lang]}</span>
                            </div>
                          ))}
                        </div>
                        <div className="bento-actions">
                          <button
                            type="button"
                            className="bento-inspect-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectFeature(item);
                            }}
                          >
                            <Sparkles size={13} />
                            <span>{lang === 'zh' ? '放大检阅原理图与细节' : 'Inspect Full Schematic'}</span>
                            <ArrowUpRight size={13} />
                          </button>
                          <span className="bento-code-ref">{item.codeRef}</span>
                        </div>
                      </>
                    )}

                    {!isFeatured && !isMobile && (
                      <span className="bento-pin-hint">
                        {lang === 'zh' ? '点击置顶展开原理图 →' : 'Click to feature schematic →'}
                      </span>
                    )}

                    {isMobile && (
                      <button
                        type="button"
                        className="bento-inspect-btn is-mobile-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectFeature(item);
                        }}
                      >
                        <span>{lang === 'zh' ? '查看原理图' : 'Inspect Figure'}</span>
                        <ArrowUpRight size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
};
