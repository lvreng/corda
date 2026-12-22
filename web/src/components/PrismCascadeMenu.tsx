// Obsidian Prism 1:1 Multi-Level (L1 -> L2 -> L3) Cascading Menu
// - Origin-aware ag-cs-lens-in (200ms spring / 130ms context menu)
// - Row stagger (16ms * i for L1, 12ms * i for L2/L3)
// - Directional L2 & L3 cascading flyouts with inherited direction (never overlaps L1)
// - Unified tree-wide hover tracking (moving L1 <-> L2 <-> L3 NEVER flickers or fades ancestors)
// - Live item lookup by ID so keepOpenOnSelect checkmarks update instantaneously
// - Zero-backdrop-filter opaque porcelain/obsidian surfaces for razor-sharp readability & 120fps

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';

export interface CascadeMenuItem {
  id: string;
  type?: 'item' | 'separator' | 'header';
  label?: string;
  sublabel?: string;
  badge?: string;
  badgeTone?: 'default' | 'primary' | 'emerald' | 'amber' | 'violet';
  kbd?: string;
  icon?: React.ReactNode;
  swatch?: string;
  selected?: boolean;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  keepOpenOnSelect?: boolean;
  onSelect?: () => void;
  children?: CascadeMenuItem[];
  header?: React.ReactNode;
  footer?: React.ReactNode;
  submenuWidth?: number;
  submenuMaxWidth?: number;
}

export interface AnchorRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface PrismCascadeMenuProps {
  open: boolean;
  onClose: () => void;
  items: CascadeMenuItem[];
  anchorEl?: HTMLElement | null;
  anchorPoint?: { x: number; y: number } | null;
  preferredPlacement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';
  variant?: 'dropdown' | 'context';
  header?: React.ReactNode;
  footer?: React.ReactNode;
  minWidth?: number;
  maxWidth?: number;
  ariaLabel?: string;
}

interface OpenSubRefState {
  itemId: string;
  anchorRect: AnchorRectLike;
}

const VIEWPORT_PAD = 10;
const SUBMENU_GAP = 8;
const HOVER_OPEN_MS = 34;
const HOVER_SWITCH_CLOSE_MS = 180;

function estimatePanelHeight(items: CascadeMenuItem[], hasHeader: boolean, hasFooter: boolean): number {
  let h = 12;
  if (hasHeader) h += 30;
  if (hasFooter) h += 68;
  for (const it of items) {
    if (it.type === 'separator') h += 9;
    else if (it.type === 'header') h += 24;
    else h += it.sublabel ? 44 : 33;
  }
  return Math.min(Math.max(64, h), Math.min(460, window.innerHeight - 60));
}

function clampPanelPos(
  rect: { width: number; height: number },
  anchor: AnchorRectLike,
  level: number,
  placement: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end',
  isPoint: boolean,
  preferredCascadeDir: 'right' | 'left' = 'right'
): { left: number; top: number; dir: 'right' | 'left' | 'down' | 'up'; originX: number; originY: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.max(170, rect.width || 224);
  const h = Math.max(52, rect.height || 180);

  if (level > 1) {
    let dir: 'right' | 'left' = preferredCascadeDir;
    let left: number;
    if (preferredCascadeDir === 'left') {
      const leftPos = anchor.left - SUBMENU_GAP - w;
      if (leftPos >= VIEWPORT_PAD) {
        left = leftPos;
        dir = 'left';
      } else if (anchor.right + SUBMENU_GAP + w <= vw - VIEWPORT_PAD) {
        left = anchor.right + SUBMENU_GAP;
        dir = 'right';
      } else {
        left = Math.max(VIEWPORT_PAD, leftPos);
        dir = 'left';
      }
    } else {
      const rightPos = anchor.right + SUBMENU_GAP;
      if (rightPos + w <= vw - VIEWPORT_PAD) {
        left = rightPos;
        dir = 'right';
      } else if (anchor.left - SUBMENU_GAP - w >= VIEWPORT_PAD) {
        left = anchor.left - SUBMENU_GAP - w;
        dir = 'left';
      } else {
        left = Math.max(VIEWPORT_PAD, Math.min(vw - VIEWPORT_PAD - w, rightPos));
        dir = 'right';
      }
    }
    let top = anchor.top - 5;
    if (top + h > vh - VIEWPORT_PAD) {
      top = Math.max(VIEWPORT_PAD, vh - VIEWPORT_PAD - h);
    }
    top = Math.max(VIEWPORT_PAD, top);
    const originX = dir === 'right' ? 0 : w;
    const originY = Math.max(10, Math.min(h - 10, anchor.top + anchor.height / 2 - top));
    return { left, top, dir, originX, originY };
  }

  let left = anchor.left;
  let top = anchor.bottom + 6;
  let dir: 'down' | 'up' = 'down';

  if (isPoint) {
    left = anchor.left;
    top = anchor.top;
    if (left + w > vw - VIEWPORT_PAD) left = Math.max(VIEWPORT_PAD, anchor.left - w);
    if (top + h > vh - VIEWPORT_PAD) {
      top = Math.max(VIEWPORT_PAD, anchor.top - h);
      dir = 'up';
    }
  } else {
    if (placement.endsWith('end')) {
      left = anchor.right - w;
    }
    if (placement.startsWith('top')) {
      top = anchor.top - h - 6;
      dir = 'up';
      if (top < VIEWPORT_PAD && anchor.bottom + 6 + h <= vh - VIEWPORT_PAD) {
        top = anchor.bottom + 6;
        dir = 'down';
      }
    } else if (top + h > vh - VIEWPORT_PAD && anchor.top - 6 - h >= VIEWPORT_PAD) {
      top = anchor.top - h - 6;
      dir = 'up';
    }
  }

  left = Math.max(VIEWPORT_PAD, Math.min(vw - VIEWPORT_PAD - w, left));
  top = Math.max(VIEWPORT_PAD, Math.min(vh - VIEWPORT_PAD - h, top));

  const cx = anchor.left + anchor.width / 2;
  const cy = isPoint ? anchor.top : dir === 'down' ? anchor.bottom : anchor.top;
  const originX = Math.max(0, Math.min(w, Math.round(cx - left)));
  const originY = Math.max(0, Math.min(h, Math.round(cy - top)));
  return { left, top, dir, originX, originY };
}

interface MenuPanelProps {
  level: number;
  items: CascadeMenuItem[];
  anchorRect: AnchorRectLike;
  placement: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';
  preferredCascadeDir?: 'right' | 'left';
  isPoint: boolean;
  variant: 'dropdown' | 'context';
  header?: React.ReactNode;
  footer?: React.ReactNode;
  minWidth?: number;
  maxWidth?: number;
  closing: boolean;
  ariaLabel?: string;
  onCloseAll: () => void;
  hoveredLevelsRef: React.MutableRefObject<Set<number>>;
  onCancelAncestorClose?: () => void;
  registerPanelEl: (el: HTMLDivElement | null) => void;
}

const CascadeMenuLevel: React.FC<MenuPanelProps> = ({
  level,
  items,
  anchorRect,
  placement,
  preferredCascadeDir = 'right',
  isPoint,
  variant,
  header,
  footer,
  minWidth = 220,
  maxWidth = 324,
  closing,
  ariaLabel,
  onCloseAll,
  hoveredLevelsRef,
  onCancelAncestorClose,
  registerPanelEl,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(() =>
    clampPanelPos(
      { width: minWidth, height: estimatePanelHeight(items, Boolean(header), Boolean(footer)) },
      anchorRect,
      level,
      placement,
      isPoint,
      preferredCascadeDir
    )
  );

  const [openSub, setOpenSub] = useState<OpenSubRefState | null>(null);
  const openTimerRef = useRef<number>(0);
  const closeTimerRef = useRef<number>(0);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = 0;
    }
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = 0;
    }
  }, []);

  useEffect(() => {
    const hoveredSet = hoveredLevelsRef.current;
    return () => {
      clearTimers();
      hoveredSet.delete(level);
    };
  }, [clearTimers, hoveredLevelsRef, level]);

  useLayoutEffect(() => {
    const el = panelRef.current;
    registerPanelEl(el);
    if (!el) return;
    // Adding a second effort slider changes the height without changing row count.
    const place = () => {
      // Use unscaled layout box (offsetWidth/offsetHeight) so entrance scale animation never skews clamping or L1<->L2 gap!
      const w = el.offsetWidth || el.getBoundingClientRect().width;
      const h = el.offsetHeight || el.getBoundingClientRect().height;
      const next = clampPanelPos(
        { width: w, height: h },
        anchorRect,
        level,
        placement,
        isPoint,
        preferredCascadeDir
      );
      setPos((prev) => {
        if (
          Math.abs(prev.left - next.left) < 1 &&
          Math.abs(prev.top - next.top) < 1 &&
          prev.dir === next.dir
        ) {
          return prev;
        }
        return next;
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => {
      observer.disconnect();
      registerPanelEl(null);
    };
  }, [anchorRect, level, placement, preferredCascadeDir, isPoint, items.length, registerPanelEl]);

  // Live lookup of open submenu item so dynamic checkmarks/badges stay fresh without closing!
  const openSubItem = useMemo(() => {
    if (!openSub) return null;
    return items.find((it) => it.id === openSub.itemId) || null;
  }, [items, openSub]);

  const cancelCloseSub = useCallback(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = 0;
    }
    onCancelAncestorClose?.();
  }, [onCancelAncestorClose]);

  const openSubNow = useCallback(
    (item: CascadeMenuItem, rowEl: HTMLElement) => {
      cancelCloseSub();
      if (openTimerRef.current) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = 0;
      }
      const r = rowEl.getBoundingClientRect();
      const pr = panelRef.current?.getBoundingClientRect();
      setOpenSub({
        itemId: item.id,
        anchorRect: {
          left: pr ? pr.left : r.left,
          top: r.top,
          right: pr ? pr.right : r.right,
          bottom: r.bottom,
          width: pr ? pr.width : r.width,
          height: r.height,
        },
      });
    },
    [cancelCloseSub]
  );

  // Only schedule closing submenu when the user hovers a DIFFERENT (non-submenu) row in THIS panel
  // AND only actually close if the pointer hasn't entered a deeper child panel!
  const scheduleCloseSubOnSiblingHover = useCallback(() => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = 0;
    }
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = 0;
      for (const lv of hoveredLevelsRef.current) {
        if (lv > level) return; // Pointer moved into child submenu — keep it crisp & open!
      }
      setOpenSub(null);
    }, HOVER_SWITCH_CLOSE_MS);
  }, [hoveredLevelsRef, level]);

  const nextCascadeDir: 'right' | 'left' = useMemo(() => {
    if (pos.dir === 'left' || pos.dir === 'right') return pos.dir;
    if (placement.endsWith('end')) return 'left';
    // Also check if opening rightward from L1 would run out of space
    const panelRight = pos.left + minWidth;
    if (panelRight + SUBMENU_GAP + 220 > window.innerWidth - VIEWPORT_PAD) return 'left';
    return 'right';
  }, [pos.dir, pos.left, minWidth, placement]);

  let staggerIndex = 0;

  return (
    <>
      <div
        ref={panelRef}
        role="menu"
        aria-label={ariaLabel || `菜单层级 ${level}`}
        className={`prism-cascade-menu ${variant === 'context' && level === 1 ? 'is-ctx' : ''}`}
        data-menu-level={String(level)}
        data-cascade-dir={pos.dir}
        data-ending-style={closing ? '1' : undefined}
        data-ag-cs-model-submenu={level >= 2 ? '1' : undefined}
        data-ag-cs-orch-l2={level === 2 ? '1' : undefined}
        data-ag-cs-orch-l3={level >= 3 ? '1' : undefined}
        style={
          {
            left: `${Math.round(pos.left)}px`,
            top: `${Math.round(pos.top)}px`,
            minWidth: `${minWidth}px`,
            maxWidth: `${maxWidth}px`,
            zIndex: 6000 + level * 20,
            '--ag-origin-x': `${pos.originX}px`,
            '--ag-origin-y': `${pos.originY}px`,
          } as React.CSSProperties
        }
        onPointerEnter={() => {
          hoveredLevelsRef.current.add(level);
          cancelCloseSub();
        }}
        onPointerLeave={() => {
          hoveredLevelsRef.current.delete(level);
          // Do NOT blindly collapse submenus when mouse leaves panel into empty space!
          // Submenus cleanly switch when hovering a sibling row or close on click-outside / Esc.
          if (openTimerRef.current) {
            window.clearTimeout(openTimerRef.current);
            openTimerRef.current = 0;
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {header && <div className="prism-cascade-header">{header}</div>}

        <div className="prism-cascade-list prism-scroll">
          {items.map((item) => {
            if (item.type === 'separator') {
              return <div key={item.id} role="separator" className="prism-cascade-sep" />;
            }
            if (item.type === 'header') {
              return (
                <div key={item.id} className="prism-cascade-section-lbl">
                  {item.label}
                </div>
              );
            }

            const hasChildren = Boolean(item.children && item.children.length > 0);
            const isSubOpen = openSubItem?.id === item.id;
            const rowIdx = staggerIndex++;

            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                aria-haspopup={hasChildren ? 'menu' : undefined}
                aria-expanded={hasChildren ? isSubOpen : undefined}
                className={`prism-menu-item ${item.selected ? 'is-selected' : ''} ${
                  item.danger ? 'is-danger' : ''
                } ${isSubOpen ? 'is-sub-open' : ''}`}
                data-selected={item.selected ? 'true' : undefined}
                data-submenu-open={isSubOpen ? '1' : undefined}
                data-ag-row-stagger="1"
                style={{ '--ag-row-i': Math.min(11, rowIdx) } as React.CSSProperties}
                onPointerEnter={(e) => {
                  hoveredLevelsRef.current.add(level);
                  cancelCloseSub();
                  if (item.disabled) return;
                  if (hasChildren) {
                    const rowEl = e.currentTarget;
                    if (openSub?.itemId === item.id) return;
                    if (openTimerRef.current) window.clearTimeout(openTimerRef.current);
                    openTimerRef.current = window.setTimeout(() => {
                      openTimerRef.current = 0;
                      openSubNow(item, rowEl);
                    }, HOVER_OPEN_MS);
                  } else if (openSub) {
                    scheduleCloseSubOnSiblingHover();
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (item.disabled) return;
                  if (hasChildren) {
                    openSubNow(item, e.currentTarget);
                    item.onSelect?.();
                    return;
                  }
                  item.onSelect?.();
                  if (!item.keepOpenOnSelect) {
                    onCloseAll();
                  }
                }}
                onKeyDown={(e) => {
                  if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && hasChildren) {
                    e.preventDefault();
                    e.stopPropagation();
                    openSubNow(item, e.currentTarget);
                  }
                }}
              >
                {item.swatch && (
                  <span className="prism-menu-swatch" style={{ background: item.swatch }} aria-hidden="true" />
                )}
                {item.icon && <span className="prism-menu-icon">{item.icon}</span>}
                <span className="prism-menu-texts">
                  <span className="prism-menu-label">{item.label}</span>
                  {item.sublabel && <span className="prism-menu-sublabel">{item.sublabel}</span>}
                </span>
                {item.badge && (
                  <span className={`prism-menu-badge ${item.badgeTone && item.badgeTone !== 'default' ? `is-${item.badgeTone}` : ''}`}>
                    {item.badge}
                  </span>
                )}
                {item.kbd && <kbd className="prism-menu-kbd">{item.kbd}</kbd>}
                {(item.checked || (item.selected && !hasChildren)) && (
                  <span className="prism-menu-check" aria-hidden="true">
                    <Check size={13.5} />
                  </span>
                )}
                {hasChildren && (
                  <span className="prism-menu-chev" aria-hidden="true">
                    <ChevronRight size={13.5} />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {footer && <div className="prism-cascade-footer">{footer}</div>}
      </div>

      {/* Recursive Next Level (L2 -> L3 -> ...) */}
      {openSub && openSubItem && openSubItem.children && openSubItem.children.length > 0 && (
        <CascadeMenuLevel
          key={openSubItem.id}
          level={level + 1}
          items={openSubItem.children}
          anchorRect={openSub.anchorRect}
          placement={placement}
          preferredCascadeDir={nextCascadeDir}
          isPoint={false}
          variant={variant}
          header={openSubItem.header}
          footer={openSubItem.footer}
          minWidth={openSubItem.submenuWidth || 216}
          maxWidth={openSubItem.submenuMaxWidth || 344}
          closing={closing}
          ariaLabel={openSubItem.label}
          onCloseAll={onCloseAll}
          hoveredLevelsRef={hoveredLevelsRef}
          onCancelAncestorClose={cancelCloseSub}
          registerPanelEl={registerPanelEl}
        />
      )}
    </>
  );
};

export const PrismCascadeMenu: React.FC<PrismCascadeMenuProps> = ({
  open,
  onClose,
  items,
  anchorEl,
  anchorPoint,
  preferredPlacement = 'bottom-start',
  variant = 'dropdown',
  header,
  footer,
  minWidth = 228,
  maxWidth = 328,
  ariaLabel,
}) => {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const [anchorRect, setAnchorRect] = useState<AnchorRectLike | null>(null);
  const panelElsRef = useRef<Set<HTMLDivElement>>(new Set());
  const hoveredLevelsRef = useRef<Set<number>>(new Set());

  const registerPanelEl = useCallback((el: HTMLDivElement | null) => {
    if (el) panelElsRef.current.add(el);
    else {
      for (const node of [...panelElsRef.current]) {
        if (!node.isConnected) panelElsRef.current.delete(node);
      }
    }
  }, []);

  useEffect(() => {
    if (open) {
      hoveredLevelsRef.current.clear();
      if (anchorPoint) {
        setAnchorRect({
          left: anchorPoint.x,
          top: anchorPoint.y,
          right: anchorPoint.x,
          bottom: anchorPoint.y,
          width: 0,
          height: 0,
        });
      } else if (anchorEl) {
        const r = anchorEl.getBoundingClientRect();
        setAnchorRect({
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      }
      setClosing(false);
      setMounted(true);
      return;
    }

    if (mounted) {
      setClosing(true);
      const t = window.setTimeout(() => {
        setMounted(false);
        setClosing(false);
        hoveredLevelsRef.current.clear();
      }, 125);
      return () => window.clearTimeout(t);
    }
  }, [open, anchorEl, anchorPoint, mounted]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (anchorEl && anchorEl.contains(target)) return;
      for (const panel of panelElsRef.current) {
        if (panel.contains(target)) return;
      }
      onClose();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    const onResize = () => onClose();

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, anchorEl, onClose]);

  if (!mounted || !anchorRect) return null;

  return createPortal(
    <CascadeMenuLevel
      level={1}
      items={items}
      anchorRect={anchorRect}
      placement={preferredPlacement}
      isPoint={Boolean(anchorPoint)}
      variant={variant}
      header={header}
      footer={footer}
      minWidth={minWidth}
      maxWidth={maxWidth}
      closing={closing}
      ariaLabel={ariaLabel}
      onCloseAll={onClose}
      hoveredLevelsRef={hoveredLevelsRef}
      registerPanelEl={registerPanelEl}
    />,
    document.body
  );
};
