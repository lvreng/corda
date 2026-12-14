import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  ExternalLink,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Maximize2,
  Send,
  X,
} from 'lucide-react';
import type { DeliverableMediaItem, DesignPickPayload } from '../types';
import { getRemoteDeviceToken } from '../api';
import { resolveMediaUrl } from '../mobile/nativeRuntime';

interface DeliverableMediaGalleryProps {
  media: DeliverableMediaItem[];
  compact?: boolean;
  maxGridItems?: number;
  threadId?: string;
  onDesignPickToChat?: (prompt: string, threadId?: string) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DeliverableMediaGallery: React.FC<DeliverableMediaGalleryProps> = ({
  media,
  compact = false,
  maxGridItems = 8,
  threadId,
  onDesignPickToChat,
}) => {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [htmlPreviewDoc, setHtmlPreviewDoc] = useState<DeliverableMediaItem | null>(null);
  const [designMode, setDesignMode] = useState(true);
  const [pickedEl, setPickedEl] = useState<DesignPickPayload | null>(null);
  const [designNote, setDesignNote] = useState('');
  const [showAll, setShowAll] = useState(false);
  const dlgRef = useRef<HTMLDialogElement>(null);
  const htmlDlgRef = useRef<HTMLDialogElement>(null);

  const visualItems = media.filter((m) => m.kind === 'gif' || m.kind === 'image' || m.kind === 'svg' || m.kind === 'video');
  const docItems = media.filter((m) => m.kind === 'html' || m.kind === 'pdf');

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (lightboxIdx !== null && !dlg.open) dlg.showModal();
    else if (lightboxIdx === null && dlg.open) dlg.close();
  }, [lightboxIdx]);

  useEffect(() => {
    const dlg = htmlDlgRef.current;
    if (!dlg) return;
    if (htmlPreviewDoc && !dlg.open) dlg.showModal();
    else if (!htmlPreviewDoc && dlg.open) dlg.close();
  }, [htmlPreviewDoc]);

  useEffect(() => {
    if (!htmlPreviewDoc) return;
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'corda-design-pick' && ev.data?.payload) {
        setPickedEl(ev.data.payload as DesignPickPayload);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [htmlPreviewDoc]);

  useEffect(() => {
    if (lightboxIdx === null || visualItems.length <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        setLightboxIdx((i) => (i === null ? null : (i - 1 + visualItems.length) % visualItems.length));
      } else if (e.key === 'ArrowRight') {
        setLightboxIdx((i) => (i === null ? null : (i + 1) % visualItems.length));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, visualItems.length]);

  if (media.length === 0) return null;

  // Promote an overview/preview sheet image as hero when paired with multiple animated GIFs
  const hasHeroSheet =
    visualItems.length > 2 &&
    visualItems[0].kind === 'image' &&
    /(preview|sheet|grid|contact|overview|banner|cover)/i.test(visualItems[0].title || visualItems[0].path);

  const heroItem = hasHeroSheet ? visualItems[0] : null;
  const gridSource = hasHeroSheet ? visualItems.slice(1) : visualItems;
  const visibleGrid = showAll ? gridSource : gridSource.slice(0, maxGridItems);
  const hiddenCount = Math.max(0, gridSource.length - visibleGrid.length);

  const activeLightbox = lightboxIdx !== null ? visualItems[lightboxIdx] || null : null;

  const deviceToken = getRemoteDeviceToken();
  const srcFor = (u: string) => resolveMediaUrl(u, deviceToken);

  return (
    <div className={`yolo-media-gallery ${compact ? 'is-compact' : ''}`} aria-label="可视化产出画廊">
      {/* Hero Sheet Preview (if overview sheet exists alongside animated GIFs) */}
      {heroItem && (
        <button
          type="button"
          className="yolo-media-hero"
          onClick={() => setLightboxIdx(0)}
          title={`点击放大预览：${heroItem.title}`}
        >
          <img src={srcFor(heroItem.url)} alt={heroItem.title} loading="lazy" />
          <span className="yolo-media-badge is-hero">
            <ImageIcon size={10} />
            总览预览
          </span>
          <span className="yolo-media-zoom-hint" aria-hidden="true">
            <Maximize2 size={11} />
          </span>
        </button>
      )}

      {/* Animated GIF / Sticker / Image Grid */}
      {visibleGrid.length > 0 && (
        <div className={`yolo-media-grid ${visibleGrid.length === 1 && !heroItem ? 'is-single' : ''}`}>
          {visibleGrid.map((item, idx) => {
            const fullIdx = hasHeroSheet ? idx + 1 : idx;
            const isGif = item.kind === 'gif';
            const isVideo = item.kind === 'video';
            return (
              <button
                key={item.path}
                type="button"
                className={`yolo-media-tile ${isGif ? 'is-gif' : ''}`}
                onClick={() => setLightboxIdx(fullIdx)}
                title={`${item.title}${item.size_bytes ? ` · ${formatBytes(item.size_bytes)}` : ''}（点击放大）`}
              >
                <div className="yolo-media-stage">
                  {isVideo ? (
                    <video src={srcFor(item.url)} muted loop autoPlay playsInline />
                  ) : (
                    <img src={srcFor(item.url)} alt={item.title} loading="lazy" />
                  )}
                  <span className={`yolo-media-badge ${isGif ? 'is-gif' : ''}`}>
                    {isGif ? 'GIF' : isVideo ? <Film size={9.5} /> : item.kind.toUpperCase()}
                  </span>
                </div>
                <span className="yolo-media-caption" title={item.title}>
                  {item.title}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {hiddenCount > 0 && (
        <button
          type="button"
          className="yolo-media-more-btn"
          onClick={() => setShowAll(true)}
        >
          展开其余 {hiddenCount} 项可视化产物
        </button>
      )}

      {/* Interactive HTML Preview (with Corda 2.0 Design Mode Element Picker) / PDF Action Row */}
      {docItems.length > 0 && (
        <div className="yolo-media-doc-row">
          {docItems.map((doc) =>
            doc.kind === 'html' ? (
              <div key={doc.path} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="yolo-media-doc-pill"
                  title={`内嵌预览并启用 Design Mode 元素拾取：${doc.path}`}
                  onClick={() => {
                    setPickedEl(null);
                    setDesignNote('');
                    setDesignMode(true);
                    setHtmlPreviewDoc(doc);
                  }}
                >
                  <Crosshair size={11.5} />
                  <span>Design Mode 交互预览 · {doc.title}</span>
                </button>
                <a
                  href={srcFor(doc.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="yolo-media-doc-pill"
                  title="新窗口打开"
                  style={{ padding: '4px 7px' }}
                >
                  <ExternalLink size={10.5} />
                </a>
              </div>
            ) : (
              <a
                key={doc.path}
                href={srcFor(doc.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="yolo-media-doc-pill"
                title={doc.path}
              >
                <FileText size={11.5} />
                <span>查看文档 · {doc.title}</span>
                <ExternalLink size={10.5} />
              </a>
            )
          )}
        </div>
      )}

      {/* Fullscreen Media Lightbox (<dialog>) */}
      <dialog
        ref={dlgRef}
        className="prism-dialog yolo-lightbox-dialog"
        aria-label="可视化产物大图预览"
        onClose={() => setLightboxIdx(null)}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        {activeLightbox && (
          <>
            <div className="dialog-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span className={`yolo-media-badge ${activeLightbox.kind === 'gif' ? 'is-gif' : ''}`} style={{ position: 'static' }}>
                  {activeLightbox.kind.toUpperCase()}
                </span>
                <h1 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activeLightbox.title}
                </h1>
                {visualItems.length > 1 && lightboxIdx !== null && (
                  <span className="mini-chip mono" style={{ fontSize: 10.5 }}>
                    {lightboxIdx + 1} / {visualItems.length}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <a
                  href={srcFor(activeLightbox.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="prism-btn"
                  style={{ height: 27, textDecoration: 'none' }}
                >
                  <ExternalLink size={12} /> 新窗口打开
                </a>
                <button
                  type="button"
                  className="prism-btn is-icon is-ghost"
                  onClick={() => setLightboxIdx(null)}
                  aria-label="关闭预览"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="yolo-lightbox-stage">
              {visualItems.length > 1 && (
                <button
                  type="button"
                  className="yolo-lightbox-nav is-prev"
                  onClick={() =>
                    setLightboxIdx((i) => (i === null ? null : (i - 1 + visualItems.length) % visualItems.length))
                  }
                  aria-label="上一张"
                >
                  <ChevronLeft size={18} />
                </button>
              )}
              {activeLightbox.kind === 'video' ? (
                <video src={srcFor(activeLightbox.url)} controls autoPlay loop className="yolo-lightbox-media" />
              ) : (
                <img src={srcFor(activeLightbox.url)} alt={activeLightbox.title} className="yolo-lightbox-media" />
              )}
              {visualItems.length > 1 && (
                <button
                  type="button"
                  className="yolo-lightbox-nav is-next"
                  onClick={() => setLightboxIdx((i) => (i === null ? null : (i + 1) % visualItems.length))}
                  aria-label="下一张"
                >
                  <ChevronRight size={18} />
                </button>
              )}
            </div>
            <div className="yolo-lightbox-foot mono">
              <span title={activeLightbox.path} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {activeLightbox.path}
              </span>
              {activeLightbox.size_bytes ? <span>{formatBytes(activeLightbox.size_bytes)}</span> : null}
            </div>
          </>
        )}
      </dialog>
      {/* Corda 2.0 Sandboxed HTML Interactive Preview + Design Mode Element Picker */}
      <dialog
        ref={htmlDlgRef}
        className="prism-dialog yolo-lightbox-dialog"
        style={{ width: 'min(1080px, calc(100vw - 28px))', maxWidth: '96vw' }}
        aria-label="Design Mode 网页交互预览与元素拾取"
        onClose={() => setHtmlPreviewDoc(null)}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        {htmlPreviewDoc && (
          <>
            <div className="dialog-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <Globe size={14} color="var(--primary)" />
                <h1 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {htmlPreviewDoc.title}
                </h1>
                <button
                  type="button"
                  className={`prism-btn ${designMode ? 'is-primary' : ''}`}
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => {
                    setDesignMode((v) => !v);
                    setPickedEl(null);
                  }}
                >
                  <Crosshair size={12} />
                  {designMode ? 'Design Mode 拾取中（点击任意元素）' : '启用 Design Mode 拾取元素'}
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <a
                  href={srcFor(htmlPreviewDoc.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="prism-btn"
                  style={{ height: 27, textDecoration: 'none' }}
                >
                  <ExternalLink size={12} /> 新窗口
                </a>
                <button
                  type="button"
                  className="prism-btn is-icon is-ghost"
                  onClick={() => setHtmlPreviewDoc(null)}
                  aria-label="关闭预览"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: pickedEl ? '1fr 300px' : '1fr', gap: 10, padding: 12, height: '72vh' }}>
              <iframe
                key={`${htmlPreviewDoc.path}:${designMode ? '1' : '0'}`}
                src={srcFor(
                  `${htmlPreviewDoc.url}${htmlPreviewDoc.url.includes('?') ? '&' : '?'}${designMode ? 'design_mode=1' : 'design_mode=0'}`
                )}
                sandbox="allow-scripts allow-downloads allow-modals"
                title={htmlPreviewDoc.title}
                style={{
                  width: '100%',
                  height: '100%',
                  border: '1px solid var(--border-2)',
                  borderRadius: 10,
                  background: '#ffffff',
                }}
              />
              {pickedEl && (
                <div
                  className="prism-scroll"
                  style={{
                    border: '1px solid var(--border-2)',
                    borderRadius: 10,
                    background: 'var(--tonal-1)',
                    padding: 11,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    overflowY: 'auto',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong style={{ fontSize: 12.5, color: 'var(--primary)' }}>已拾取页面元素</strong>
                    <button
                      type="button"
                      className="prism-btn is-icon is-ghost"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setPickedEl(null)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                  <div className="mono" style={{ fontSize: 11, padding: 7, borderRadius: 7, background: 'var(--card)', wordBreak: 'break-all' }}>
                    {pickedEl.selector}
                  </div>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--fg-muted)' }}>
                    尺寸：{pickedEl.rect.width} × {pickedEl.rect.height}px · 标签：&lt;{pickedEl.tagName}&gt;
                  </div>
                  {pickedEl.textPreview && (
                    <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)' }}>
                      文本：{pickedEl.textPreview.slice(0, 120)}
                    </div>
                  )}
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--fg-muted)', lineHeight: 1.45 }}>
                    color: {pickedEl.styles.color}
                    <br />
                    bg: {pickedEl.styles.backgroundColor}
                    <br />
                    font: {pickedEl.styles.fontSize} · pad: {pickedEl.styles.padding}
                    <br />
                    radius: {pickedEl.styles.borderRadius}
                  </div>
                  <textarea
                    className="prism-textarea"
                    rows={3}
                    placeholder="输入想如何修改这个元素（如：增大字号、改为毛玻璃深色卡片、调整边距）"
                    value={designNote}
                    onChange={(e) => setDesignNote(e.target.value)}
                  />
                  <button
                    type="button"
                    className="prism-btn is-primary"
                    onClick={() => {
                      const prompt = [
                        `【Design Mode 元素定向修改】`,
                        `- 页面文件：\`${htmlPreviewDoc.path}\``,
                        `- 目标选择器：\`${pickedEl.selector}\` (${pickedEl.rect.width}×${pickedEl.rect.height}px)`,
                        pickedEl.textPreview ? `- 元素内容：${pickedEl.textPreview.slice(0, 120)}` : '',
                        `- 当前样式：color=${pickedEl.styles.color}, background=${pickedEl.styles.backgroundColor}, fontSize=${pickedEl.styles.fontSize}, padding=${pickedEl.styles.padding}, borderRadius=${pickedEl.styles.borderRadius}`,
                        `- 修改需求：${designNote.trim() || '请优化该元素的视觉层次、对比度与间距。'}`,
                      ]
                        .filter(Boolean)
                        .join('\n');
                      if (onDesignPickToChat) {
                        onDesignPickToChat(prompt, threadId);
                        setHtmlPreviewDoc(null);
                      } else {
                        navigator.clipboard?.writeText(prompt).catch(() => {});
                      }
                    }}
                  >
                    <Send size={12.5} />
                    {onDesignPickToChat ? '直传对话定向修改' : '复制元素修改指令'}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </dialog>
    </div>
  );
};
