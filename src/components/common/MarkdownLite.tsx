import React from 'react';
import { desktopBridge } from '../../services/bridge';

function isSafeHttpLink(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Renders inline Markdown spans safely without dangerouslySetInnerHTML:
 * supports `code`, **bold**, *italic* / _italic_, and [label](https://...) links.
 */
function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const tokenRe = /(`[^`]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\([^)\s]+\))/g;
  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}_${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="px-1 py-0.5 rounded bg-white/10 border border-white/10 font-mono text-[11px] text-cyan-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={k} className="font-semibold text-white">
          {renderInlineMarkdown(token.slice(2, -2), `${k}_b`)}
        </strong>
      );
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      nodes.push(
        <em key={k} className="italic text-slate-200">
          {renderInlineMarkdown(token.slice(1, -1), `${k}_i`)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (m && isSafeHttpLink(m[2])) {
        const href = m[2].trim();
        nodes.push(
          <button
            key={k}
            type="button"
            onClick={() => void desktopBridge.openExternal(href)}
            title={href}
            className="underline decoration-indigo-400/60 hover:decoration-indigo-300 text-indigo-300 hover:text-indigo-200 font-medium inline"
          >
            {m[1]}
          </button>
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }
    lastIdx = tokenRe.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

export interface MarkdownLiteProps {
  text: string;
  compact?: boolean;
  className?: string;
}

/**
 * Lightweight, theme-aware Markdown viewer for GitHub release notes.
 * Supports #, ##, ### headings, > blockquotes, --- dividers, bullet/numbered lists,
 * **bold**, *italic*, `code`, and external links.
 */
export const MarkdownLite: React.FC<MarkdownLiteProps> = ({
  text,
  compact = false,
  className = '',
}) => {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      if (!compact) {
        blocks.push(<hr key={`hr_${i}`} className="border-white/10 my-2.5" />);
      }
      i += 1;
      continue;
    }

    // Headings (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInlineMarkdown(headingMatch[2], `hd_${i}`);
      if (compact) {
        blocks.push(
          <div key={`h_${i}`} className="font-semibold text-white truncate">
            {content}
          </div>
        );
      } else if (level === 1) {
        blocks.push(
          <h3 key={`h_${i}`} className="text-sm font-bold text-white tracking-tight pt-1">
            {content}
          </h3>
        );
      } else if (level === 2) {
        blocks.push(
          <h4 key={`h_${i}`} className="text-xs font-bold text-indigo-200 pt-1.5">
            {content}
          </h4>
        );
      } else {
        blocks.push(
          <h5 key={`h_${i}`} className="text-[11px] font-semibold uppercase tracking-wide text-cyan-200 pt-1">
            {content}
          </h5>
        );
      }
      i += 1;
      continue;
    }

    // Blockquote (> ...)
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq_${startIdx}`}
          className="border-l-2 border-indigo-400/60 bg-indigo-500/10 rounded-r-lg px-3 py-1.5 text-slate-200 leading-relaxed"
        >
          {renderInlineMarkdown(quoteLines.join(' '), `bq_${startIdx}`)}
        </blockquote>
      );
      continue;
    }

    // Unordered list (* or -)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul_${startIdx}`} className="list-disc pl-4 space-y-1 text-slate-300">
          {items.map((itemText, idx) => (
            <li key={`li_${startIdx}_${idx}`} className="leading-relaxed">
              {renderInlineMarkdown(itemText, `ul_${startIdx}_${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. ...)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol_${startIdx}`} className="list-decimal pl-4 space-y-1 text-slate-300">
          {items.map((itemText, idx) => (
            <li key={`oli_${startIdx}_${idx}`} className="leading-relaxed">
              {renderInlineMarkdown(itemText, `ol_${startIdx}_${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (gather contiguous plain lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(?:---+|\*\*\*+|___+|#{1,3}\s|>\s?|[-*+]\s+|\d+\.\s+)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p_${startIdx}`} className="text-slate-300 leading-relaxed">
        {renderInlineMarkdown(paraLines.join(' '), `p_${startIdx}`)}
      </p>
    );
  }

  return (
    <div className={`${compact ? 'space-y-1 text-[11px]' : 'space-y-2 text-xs'} ${className}`}>
      {blocks}
    </div>
  );
};
