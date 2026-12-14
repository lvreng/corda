import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageSquarePlus, Send, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { ReviewAnnotationItem } from '../types';

interface AnnotatableReviewViewProps {
  threadId: string;
  deliverableId?: string;
  targetType: 'diff' | 'markdown';
  content: string;
  filePath?: string;
  maxHeight?: number;
  onDispatched?: (count: number) => void;
}

export const AnnotatableReviewView: React.FC<AnnotatableReviewViewProps> = ({
  threadId,
  deliverableId = '',
  targetType,
  content,
  filePath = '',
  maxHeight = 320,
  onDispatched,
}) => {
  const [annotations, setAnnotations] = useState<ReviewAnnotationItem[]>([]);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [draftComment, setDraftComment] = useState('');
  const [extraNote, setExtraNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [dispatching, setDispatching] = useState(false);

  const lines = useMemo(() => String(content || '').split('\n'), [content]);

  const loadAnnotations = useCallback(async () => {
    try {
      const res = await api.listAnnotations({
        threadId,
        deliverableId: deliverableId || undefined,
        status: 'open',
      });
      setAnnotations(
        (res.annotations || []).filter((a) => a.target_type === targetType)
      );
    } catch {
      // ignore
    }
  }, [threadId, deliverableId, targetType]);

  useEffect(() => {
    loadAnnotations();
  }, [loadAnnotations]);

  const annsByLine = useMemo(() => {
    const map = new Map<number, ReviewAnnotationItem[]>();
    for (const a of annotations) {
      const list = map.get(a.line_number) || [];
      list.push(a);
      map.set(a.line_number, list);
    }
    return map;
  }, [annotations]);

  const inferFileAtLine = (lineIdx: number): string => {
    if (filePath) return filePath;
    if (targetType !== 'diff') return 'deliverable.md';
    for (let i = lineIdx; i >= 0; i--) {
      const m = lines[i]?.match(/^\+\+\+\s+b\/(.+)$/);
      if (m) return m[1];
      const dm = lines[i]?.match(/^diff --git a\/.+ b\/(.+)$/);
      if (dm) return dm[1];
    }
    return 'diff';
  };

  const handleAddAnnotation = async (lineNumber: number, lineText: string) => {
    const text = draftComment.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    try {
      await api.createAnnotation({
        thread_id: threadId,
        deliverable_id: deliverableId,
        target_type: targetType,
        file_path: inferFileAtLine(lineNumber - 1),
        line_number: lineNumber,
        line_text: lineText.slice(0, 260),
        comment: text,
      });
      setDraftComment('');
      setActiveLine(null);
      await loadAnnotations();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    await api.deleteAnnotation(id);
    await loadAnnotations();
  };

  const handleDispatch = async () => {
    if (annotations.length === 0 || dispatching) return;
    setDispatching(true);
    try {
      const res = await api.dispatchAnnotations({
        thread_id: threadId,
        deliverable_id: deliverableId || undefined,
        extra_note: extraNote.trim(),
      });
      setExtraNote('');
      await loadAnnotations();
      onDispatched?.(res.dispatched_count || annotations.length);
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        border: '1px solid var(--border-2)',
        borderRadius: 11,
        background: 'var(--tonal-1)',
        padding: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--fg-secondary)' }}>
          <MessageSquarePlus size={13} color="var(--primary)" />
          <span>点击任意行号添加行级批注（当前待发回：{annotations.length} 条）</span>
        </div>

        {annotations.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="prism-input"
              style={{ height: 26, fontSize: 11.5, width: 170 }}
              placeholder="可选：补充总体返工要求"
              value={extraNote}
              onChange={(e) => setExtraNote(e.target.value)}
            />
            <button
              type="button"
              className="prism-btn is-primary"
              style={{ height: 26, fontSize: 11.5, padding: '0 9px' }}
              disabled={dispatching}
              onClick={handleDispatch}
            >
              <Send size={11.5} />
              {dispatching ? '派发中…' : `打包 ${annotations.length} 条批注发回返工`}
            </button>
          </div>
        )}
      </div>

      <div
        className="prism-scroll"
        style={{
          maxHeight,
          overflowY: 'auto',
          borderRadius: 8,
          border: '1px solid var(--border-1)',
          background: 'var(--bg-elevated, var(--card))',
          fontFamily: 'var(--font-mono, ui-monospace, monospace)',
          fontSize: 11.5,
          lineHeight: 1.5,
        }}
      >
        {lines.map((line, idx) => {
          const ln = idx + 1;
          const lineAnns = annsByLine.get(ln) || [];
          const isEditing = activeLine === ln;
          const lineClass =
            targetType === 'diff'
              ? line.startsWith('+') && !line.startsWith('+++')
                ? 'diff-line-add'
                : line.startsWith('-') && !line.startsWith('---')
                  ? 'diff-line-del'
                  : line.startsWith('@@')
                    ? 'diff-line-hunk'
                    : 'diff-line-ctx'
              : '';
          return (
            <div key={ln} style={{ borderBottom: '1px solid color-mix(in srgb, var(--border-1) 40%, transparent)' }}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setActiveLine(isEditing ? null : ln);
                  setDraftComment('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveLine(isEditing ? null : ln);
                  }
                }}
                className={lineClass}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '2px 8px',
                  cursor: 'pointer',
                  background: isEditing
                    ? 'color-mix(in srgb, var(--primary) 16%, transparent)'
                    : lineAnns.length > 0
                      ? 'color-mix(in srgb, var(--prism-amber) 11%, transparent)'
                      : undefined,
                }}
                title="点击在此行添加审阅批注"
              >
                <span
                  style={{
                    minWidth: 32,
                    textAlign: 'right',
                    color: lineAnns.length > 0 ? 'var(--prism-amber)' : 'var(--fg-muted)',
                    userSelect: 'none',
                    flexShrink: 0,
                  }}
                >
                  {ln}
                </span>
                <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', flex: 1 }}>
                  {line || ' '}
                </span>
              </div>

              {lineAnns.map((ann) => (
                <div
                  key={ann.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '5px 10px 5px 46px',
                    background: 'color-mix(in srgb, var(--prism-amber) 12%, var(--tonal-1))',
                    borderTop: '1px dashed color-mix(in srgb, var(--prism-amber) 40%, transparent)',
                    fontFamily: 'var(--font-sans, system-ui, sans-serif)',
                    fontSize: 12,
                  }}
                >
                  <span>
                    <strong style={{ color: 'var(--prism-amber)', marginRight: 6 }}>L{ann.line_number} 批注</strong>
                    {ann.comment}
                  </span>
                  <button
                    type="button"
                    className="prism-btn is-icon is-ghost"
                    style={{ width: 22, height: 22 }}
                    onClick={() => handleDelete(ann.id)}
                    title="删除批注"
                  >
                    <Trash2 size={11.5} />
                  </button>
                </div>
              ))}

              {isEditing && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 10px 6px 46px',
                    background: 'color-mix(in srgb, var(--primary) 9%, var(--tonal-1))',
                    fontFamily: 'var(--font-sans, system-ui, sans-serif)',
                  }}
                >
                  <input
                    type="text"
                    autoFocus
                    className="prism-input"
                    style={{ flex: 1, height: 28, fontSize: 12 }}
                    placeholder={`针对第 ${ln} 行输入修改意见…`}
                    value={draftComment}
                    onChange={(e) => setDraftComment(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddAnnotation(ln, line);
                      } else if (e.key === 'Escape') {
                        setActiveLine(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="prism-btn is-primary"
                    style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                    disabled={submitting || !draftComment.trim()}
                    onClick={() => handleAddAnnotation(ln, line)}
                  >
                    添加批注
                  </button>
                  <button
                    type="button"
                    className="prism-btn is-icon is-ghost"
                    style={{ width: 26, height: 26 }}
                    onClick={() => setActiveLine(null)}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
