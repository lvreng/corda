import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink } from 'lucide-react';

function resolveSafeHref(rawUrl: string): string {
  const cleaned = String(rawUrl || '').trim().replace(/^<|>$/g, '');
  if (!cleaned) return '#';
  if (/^javascript:/i.test(cleaned)) return '#';
  if (cleaned.startsWith('/api/local-media')) return cleaned;
  if (/^https?:\/\//i.test(cleaned) || /^data:image\//i.test(cleaned)) return cleaned;
  if (/^file:\/\//i.test(cleaned)) {
    const localPath = decodeURIComponent(cleaned.replace(/^file:\/\//i, ''));
    return `/api/local-media?path=${encodeURIComponent(localPath)}`;
  }
  if (cleaned.startsWith('/')) {
    return `/api/local-media?path=${encodeURIComponent(cleaned)}`;
  }
  return cleaned;
}

function renderInline(
  text: string,
  onPreviewImage?: (src: string, alt: string) => void
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index));
    }
    const token = match[0];
    if (token.startsWith('![')) {
      const m = token.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (m) {
        const alt = m[1] || '图片产物';
        const src = resolveSafeHref(m[2]);
        parts.push(
          <img
            key={idx++}
            src={src}
            alt={alt}
            loading="lazy"
            className="md-inline-img"
            onClick={() => (onPreviewImage ? onPreviewImage(src, alt) : window.open(src, '_blank', 'noopener,noreferrer'))}
          />
        );
      } else {
        parts.push(token);
      }
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        const label = m[1];
        const href = resolveSafeHref(m[2]);
        parts.push(
          <a
            key={idx++}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="md-link"
          >
            {label}
            <ExternalLink size={10} style={{ display: 'inline', marginLeft: 3, verticalAlign: '-1px', opacity: 0.7 }} />
          </a>
        );
      } else {
        parts.push(token);
      }
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={idx++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(<code key={idx++}>{token.slice(1, -1)}</code>);
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

const CodeFrame: React.FC<{ raw: string }> = ({ raw }) => {
  const inner = raw.slice(3, -3);
  const firstNl = inner.indexOf('\n');
  const lang = firstNl > 0 ? inner.slice(0, firstNl).trim() : '';
  const code = firstNl > 0 ? inner.slice(firstNl + 1) : inner;
  const lineCount = code.split('\n').length;
  const [copied, setCopied] = useState(false);
  const [folded, setFolded] = useState(false);

  return (
    <div className="code-frame">
      <div className="code-frame-head">
        <span className="mono">{lang || 'code'} · {lineCount} 行</span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {lineCount > 16 && (
            <button
              type="button"
              className="prism-btn is-ghost"
              style={{ height: 22, padding: '0 6px', fontSize: 11 }}
              onClick={() => setFolded((f) => !f)}
            >
              {folded ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              {folded ? '展开' : '折叠'}
            </button>
          )}
          <button
            type="button"
            className="prism-btn is-ghost"
            style={{ height: 22, padding: '0 6px', fontSize: 11 }}
            onClick={() => {
              navigator.clipboard?.writeText(code).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check size={12} color="var(--prism-emerald)" /> : <Copy size={12} />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      </div>
      {!folded && (
        <pre className="prism-scroll">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
};

export const MarkdownView: React.FC<{
  content: string;
  onPreviewImage?: (src: string, alt: string) => void;
}> = ({ content, onPreviewImage }) => {
  const blocks = String(content || '').split(/(```[\s\S]*?```)/g);

  return (
    <div className="msg-prose">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          return <CodeFrame key={bIdx} raw={block} />;
        }
        const lines = block.split('\n');
        const nodes: React.ReactNode[] = [];
        let listItems: string[] = [];

        const flushList = () => {
          if (listItems.length > 0) {
            nodes.push(
              <ul key={`ul-${bIdx}-${nodes.length}`} style={{ margin: '4px 0 8px', paddingLeft: 20 }}>
                {listItems.map((li, liIdx) => (
                  <li key={liIdx} style={{ marginBottom: 3 }}>
                    {renderInline(li, onPreviewImage)}
                  </li>
                ))}
              </ul>
            );
            listItems = [];
          }
        };

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trimEnd();
          const trimmed = line.trim();

          // Markdown Table detection: header row + separator row
          if (
            trimmed.includes('|') &&
            i + 1 < lines.length &&
            isTableSeparator(lines[i + 1])
          ) {
            flushList();
            const headers = splitTableRow(trimmed);
            const bodyRows: string[][] = [];
            i += 2; // skip header & separator
            while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
              bodyRows.push(splitTableRow(lines[i]));
              i++;
            }
            i--; // adjust for outer loop increment
            nodes.push(
              <div key={`tbl-${bIdx}-${i}`} className="md-table-wrap prism-scroll">
                <table className="md-table">
                  <thead>
                    <tr>
                      {headers.map((h, hIdx) => (
                        <th key={hIdx}>{renderInline(h, onPreviewImage)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {bodyRows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {headers.map((_, cIdx) => (
                          <td key={cIdx}>{renderInline(row[cIdx] || '', onPreviewImage)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            continue;
          }

          if (/^\s*[-*•]\s+/.test(line)) {
            listItems.push(line.replace(/^\s*[-*•]\s+/, ''));
            continue;
          }
          if (/^\s*\d+\.\s+/.test(line)) {
            listItems.push(line.replace(/^\s*\d+\.\s+/, ''));
            continue;
          }
          flushList();
          if (!trimmed) continue;

          if (/^[-*_]{3,}$/.test(trimmed)) {
            nodes.push(<hr key={`hr-${bIdx}-${i}`} className="md-hr" />);
            continue;
          }

          // Standalone Markdown image block
          const soloImg = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
          if (soloImg) {
            const alt = soloImg[1] || '可视化产物';
            const src = resolveSafeHref(soloImg[2]);
            nodes.push(
              <figure key={`fig-${bIdx}-${i}`} className="md-figure">
                <img
                  src={src}
                  alt={alt}
                  loading="lazy"
                  onClick={() => (onPreviewImage ? onPreviewImage(src, alt) : window.open(src, '_blank', 'noopener,noreferrer'))}
                />
                {alt && <figcaption>{alt}</figcaption>}
              </figure>
            );
            continue;
          }

          if (trimmed.startsWith('> ')) {
            nodes.push(<blockquote key={`q-${bIdx}-${i}`}>{renderInline(trimmed.slice(2), onPreviewImage)}</blockquote>);
          } else if (trimmed.startsWith('#### ')) {
            nodes.push(
              <h5 key={`h-${bIdx}-${i}`} style={{ margin: '9px 0 4px', fontSize: 12.8, fontWeight: 650 }}>
                {renderInline(trimmed.slice(5), onPreviewImage)}
              </h5>
            );
          } else if (trimmed.startsWith('### ')) {
            nodes.push(
              <h4 key={`h-${bIdx}-${i}`} style={{ margin: '10px 0 5px', fontSize: 13.5, fontWeight: 650 }}>
                {renderInline(trimmed.slice(4), onPreviewImage)}
              </h4>
            );
          } else if (trimmed.startsWith('## ')) {
            nodes.push(
              <h3 key={`h-${bIdx}-${i}`} style={{ margin: '12px 0 6px', fontSize: 14.5, fontWeight: 680 }}>
                {renderInline(trimmed.slice(3), onPreviewImage)}
              </h3>
            );
          } else if (trimmed.startsWith('# ')) {
            nodes.push(
              <h2 key={`h-${bIdx}-${i}`} style={{ margin: '12px 0 7px', fontSize: 15.5, fontWeight: 700 }}>
                {renderInline(trimmed.slice(2), onPreviewImage)}
              </h2>
            );
          } else {
            nodes.push(<p key={`p-${bIdx}-${i}`}>{renderInline(line, onPreviewImage)}</p>);
          }
        }
        flushList();
        return <React.Fragment key={bIdx}>{nodes}</React.Fragment>;
      })}
    </div>
  );
};
