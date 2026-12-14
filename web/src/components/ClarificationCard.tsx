import React, { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Compass,
  FolderPlus,
  GitBranch,
  MessageSquare,
  Send,
  Sparkles,
} from 'lucide-react';
import type {
  ClarificationOption,
  ClarificationPayload,
  ResolveClarificationInput,
} from '../types';
import { StatusLoadingSpinner } from './PrismIcons';

interface ClarificationCardProps {
  messageId: string;
  clarification: ClarificationPayload;
  variant?: 'full' | 'compact' | 'rail';
  disabled?: boolean;
  onResolve: (payload: ResolveClarificationInput) => Promise<void> | void;
  onSelectThread?: (threadId: string) => void;
}

function kindMeta(kind: ClarificationOption['kind']) {
  if (kind === 'continue_subthread') {
    return { label: '继续子对话', icon: <GitBranch size={11} /> };
  }
  if (kind === 'new_subthread') {
    return { label: '新建子对话', icon: <FolderPlus size={11} /> };
  }
  return { label: '主对话直答', icon: <MessageSquare size={11} /> };
}

export const ClarificationCard: React.FC<ClarificationCardProps> = ({
  messageId,
  clarification,
  variant = 'full',
  disabled = false,
  onResolve,
  onSelectThread,
}) => {
  const [customText, setCustomText] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [showCustomInput, setShowCustomInput] = useState(variant !== 'compact');

  const resolved = clarification.resolved || null;
  const isBusy = disabled || submittingId !== null;

  const handleChoose = async (opt: ClarificationOption) => {
    if (resolved || isBusy) return;
    setSubmittingId(opt.id);
    try {
      await onResolve({
        message_id: messageId,
        option_id: opt.id,
        kind: opt.kind,
        thread_id: opt.thread_id,
        label: opt.label,
        followup_prompt: opt.followup_prompt,
        custom_text: customText.trim() || undefined,
      });
    } finally {
      setSubmittingId(null);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customText.trim();
    if (!trimmed || resolved || isBusy) return;
    setSubmittingId('custom');
    try {
      await onResolve({
        message_id: messageId,
        option_id: 'custom',
        kind: 'custom',
        label: `精准指定：${trimmed.slice(0, 42)}`,
        custom_text: trimmed,
      });
      setCustomText('');
    } finally {
      setSubmittingId(null);
    }
  };

  // Resolved compact frosted confirmation pill
  if (resolved) {
    return (
      <div className={`clarify-card is-resolved is-variant-${variant}`} role="status">
        <div className="clarify-resolved-row">
          <span className="clarify-resolved-badge">
            <CheckCircle2 size={13} />
            已确认目标
          </span>
          <span className="clarify-resolved-label">{resolved.label}</span>
          {resolved.custom_text && (
            <span className="clarify-resolved-note" title={resolved.custom_text}>
              · {resolved.custom_text}
            </span>
          )}
          {resolved.thread_id && onSelectThread && (
            <button
              type="button"
              className="clarify-jump-btn"
              onClick={() => onSelectThread(resolved.thread_id!)}
            >
              进入子对话 <ArrowUpRight size={11.5} />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <section
      className={`clarify-card is-pending is-variant-${variant}`}
      aria-label="任务目标消歧确认选项"
    >
      <div className="clarify-card-sweep" aria-hidden="true" />
      <div className="clarify-head">
        <div className="clarify-head-left">
          <span className="clarify-badge">
            <Compass size={12} />
            目标确认
          </span>
          <span className="clarify-question">{clarification.question}</span>
        </div>
        <span className="clarify-count-chip">
          {clarification.options.length} 个选项
        </span>
      </div>

      {clarification.reason && (
        <div className="clarify-reason">{clarification.reason}</div>
      )}

      <div className={`clarify-options-list prism-scroll ${variant === 'compact' ? 'is-compact' : ''}`}>
        {clarification.options.map((opt, idx) => {
          const meta = kindMeta(opt.kind);
          const isThisSubmitting = submittingId === opt.id;
          return (
            <div
              key={opt.id || idx}
              className={`clarify-opt-row ${opt.recommended ? 'is-recommended' : ''} ${isThisSubmitting ? 'is-submitting' : ''}`}
            >
              <button
                type="button"
                className="clarify-opt-btn"
                disabled={isBusy}
                onClick={() => handleChoose(opt)}
              >
                <span className="clarify-opt-key">{idx + 1}</span>
                <div className="clarify-opt-body">
                  <div className="clarify-opt-top">
                    <span className="clarify-opt-label">{opt.label}</span>
                    {opt.recommended && (
                      <span className="clarify-rec-pill">
                        <Sparkles size={9.5} /> 推荐
                      </span>
                    )}
                  </div>
                  <div className="clarify-opt-meta">
                    <span className="clarify-kind-tag">
                      {meta.icon}
                      {meta.label}
                    </span>
                    {opt.category_name && (
                      <span className="clarify-cat-tag">
                        <span
                          className="cat-dot"
                          style={{ background: opt.category_color || 'var(--primary)' }}
                        />
                        {opt.category_name}
                      </span>
                    )}
                    {typeof opt.message_count === 'number' && opt.kind === 'continue_subthread' && (
                      <span className="clarify-stat-tag mono">{opt.message_count} 条记录</span>
                    )}
                    {opt.match_reason && variant !== 'compact' && (
                      <span className="clarify-match-tag">{opt.match_reason}</span>
                    )}
                  </div>
                  {opt.description && (
                    <div className="clarify-opt-desc">{opt.description}</div>
                  )}
                </div>
                <span className="clarify-opt-arrow" aria-hidden="true">
                  {isThisSubmitting ? <StatusLoadingSpinner size={12} /> : <ArrowRight size={13.5} />}
                </span>
              </button>

              {opt.kind === 'continue_subthread' && opt.thread_id && onSelectThread && (
                <button
                  type="button"
                  className="clarify-peek-btn"
                  title={`先打开「${opt.thread_title || opt.label}」查看历史上下文`}
                  aria-label="查看该子对话上下文"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectThread(opt.thread_id!);
                  }}
                >
                  <ArrowUpRight size={12.5} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {clarification.allow_custom !== false && (
        <div className="clarify-custom-area">
          {variant === 'compact' && !showCustomInput ? (
            <button
              type="button"
              className="clarify-custom-toggle"
              onClick={() => setShowCustomInput(true)}
            >
              + 都不是？输入补充说明或指定精确目标…
            </button>
          ) : (
            <form className="clarify-custom-form" onSubmit={handleCustomSubmit}>
              <input
                type="text"
                className="clarify-custom-input"
                value={customText}
                disabled={isBusy}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="补充精确要求（点上方选项可附带此说明，或直接回车按自定义目标执行）…"
              />
              <button
                type="submit"
                className="clarify-custom-send"
                disabled={isBusy || !customText.trim()}
                title="按自定义说明确认执行"
              >
                {submittingId === 'custom' ? <StatusLoadingSpinner size={11} /> : <Send size={11.5} />}
                <span>确认</span>
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  );
};
