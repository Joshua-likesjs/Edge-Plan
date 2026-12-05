'use client';

/**
 * Edge Plan — MathRenderer
 *
 * Renderiza Markdown com LaTeX embutido:
 *   - Inline:  $ ... $    (ex.: a fórmula $E = mc^2$ inline)
 *   - Bloco:   $$ ... $$  (equação em destaque, centralizada)
 *
 * Pipeline seguro:
 *   1. O input é texto puro; nunca usamos dangerouslySetInnerHTML em input cru.
 *   2. Markdown é convertido para HTML por um parser seguro (marked + DOMPurify
 *      quando disponível; fallback: renderização como texto estruturado).
 *   3. O LaTeX é extraído ANTES do Markdown (placeholders protegidos),
 *      renderizado com KaTeX (output:'html', strict) e reinserido depois.
 *
 * Em V1 evitamos dependências extras de sanitização: usamos a estratégia de
 * placeholder + reconstrução manual de elementos simples (bold, itálico,
 * código, listas, títulos), que não produz HTML arbitrário a partir do input.
 */

import { Fragment, type ReactNode, memo, useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

/* ------------------------------------------------------------------ */
/* Tipos                                                               */
/* ------------------------------------------------------------------ */

export interface MathRendererProps {
  /** Conteúdo em Markdown com LaTeX ($...$ inline e $$...$$ em bloco). */
  content: string;
  /** Classes extras para o contêiner (Tailwind). */
  className?: string;
  /** Desabilita quebra automática de linhas do Markdown (default: false). */
  disableGfm?: boolean;
}

/* ------------------------------------------------------------------ */
/* Tipos internos do parse                                             */
/* ------------------------------------------------------------------ */

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'inline_math'; value: string }
  | { kind: 'block_math'; value: string };

interface InlineNode {
  type: 'text' | 'bold' | 'italic' | 'code';
  text: string;
}

/* ------------------------------------------------------------------ */
/* Extração de matemática (placeholders protegidos)                    */
/* ------------------------------------------------------------------ */

/**
 * Separa o conteúdo em segmentos de texto, matemática inline e de bloco.
 * Blocos `$$...$$` são detectados primeiro (podem conter várias linhas e
 * `$` internos); depois `$$ $` inline com casamento simples de delimitadores.
 * `$` escapado como `\$` é preservado literalmente.
 */
function extractSegments(input: string): Segment[] {
  const segments: Segment[] = [];
  let buffer = '';
  let i = 0;

  const pushText = () => {
    if (buffer) {
      segments.push({ kind: 'text', value: buffer });
      buffer = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // Escape \$ preserva o cifrão literal.
    if (ch === '\\' && input[i + 1] === '$') {
      buffer += '$';
      i += 2;
      continue;
    }

    // Bloco $$ ... $$
    if (ch === '$' && input[i + 1] === '$') {
      const end = input.indexOf('$$', i + 2);
      if (end !== -1) {
        pushText();
        segments.push({ kind: 'block_math', value: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Inline $ ... $ (não vazio, fecha antes de fim de linha)
    if (ch === '$') {
      const rest = input.slice(i + 1);
      const m = /^([^$\n]+)\$/.exec(rest);
      if (m) {
        pushText();
        segments.push({ kind: 'inline_math', value: m[1] });
        i += 1 + m[1].length + 1;
        continue;
      }
    }

    buffer += ch;
    i += 1;
  }

  pushText();
  return segments;
}

/* ------------------------------------------------------------------ */
/* Renderização de matemática (KaTeX)                                  */
/* ------------------------------------------------------------------ */

function renderKatex(tex: string, displayMode: boolean): ReactNode {
  try {
    const html = katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      output: 'html',
      trust: false, // nunca permite \href, \includegraphics etc.
    });
    return <span dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    // KaTeX com throwOnError:false praticamente não falha, mas garantimos
    // fallback: exibe o TeX cru em código.
    return (
      <code className="rounded bg-slate-100 px-1 py-0.5 text-sm text-slate-700">
        {displayMode ? `$$${tex}$$` : `$${tex}$`}
      </code>
    );
  }
}

/**
 * Nota de segurança: `dangerouslySetInnerHTML` só recebe o output do KaTeX
 * (`output:'html'`, `trust:false`), que é gerado a partir do TeX sanitizado
 * pelo próprio KaTeX — nunca HTML do usuário.
 */

/* ------------------------------------------------------------------ */
/* Markdown minimalista (sem HTML arbitrário)                          */
/* ------------------------------------------------------------------ */

/** Divide uma linha em nós inline: **bold**, *italic*, `code`. */
function parseInline(line: string, keyPrefix: string): ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = pattern.exec(line)) !== null) {
    if (m.index > last) nodes.push(line.slice(last, m.index));
    const token = m[0];
    const key = `${keyPrefix}-i${idx++}`;
    if (token.startsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="rounded bg-slate-100 px-1 py-0.5 text-[0.9em] text-slate-700">
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    last = m.index + token.length;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return nodes;
}

/**
 * Renderiza um segmento de texto como Markdown minimalista.
 * Suporta: títulos (#..####), listas (-, *), listas numeradas (1.),
 * blockquote (>), separador (---), parágrafos e quebras de linha.
 * Não interpreta HTML cru — tags são exibidas como texto.
 */
function renderMarkdownText(text: string, keyPrefix: string): ReactNode[] {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let listBuffer: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let idx = 0;

  const flushList = () => {
    if (listBuffer.length === 0) return;
    const items = listBuffer.map((item, i) => (
      <li key={`${keyPrefix}-li${i}`} className="ml-5 list-outside">
        {parseInline(item, `${keyPrefix}-li${i}`)}
      </li>
    ));
    if (listType === 'ol') {
      blocks.push(
        <ol key={`${keyPrefix}-b${idx++}`} className="my-1 list-decimal space-y-1 pl-3 text-slate-700">
          {items}
        </ol>,
      );
    } else {
      blocks.push(
        <ul key={`${keyPrefix}-b${idx++}`} className="my-1 list-disc space-y-1 pl-3 text-slate-700">
          {items}
        </ul>,
      );
    }
    listBuffer = [];
    listType = null;
  };

  for (let l = 0; l < lines.length; l++) {
    const raw = lines[l];
    const line = raw.trimEnd();
    const key = `${keyPrefix}-b${idx}`;

    // Linha vazia fecha a lista corrente.
    if (line.trim() === '') {
      flushList();
      continue;
    }

    // Títulos
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      const level = heading[1].length;
      const sizes = [
        'text-xl font-semibold',
        'text-lg font-semibold',
        'text-base font-semibold',
        'text-sm font-semibold',
      ];
      blocks.push(
        <p key={`${keyPrefix}-b${idx++}`} className={`mt-3 mb-1 text-slate-900 ${sizes[level - 1]}`}>
          {parseInline(heading[2], key)}
        </p>,
      );
      continue;
    }

    // Separador
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flushList();
      blocks.push(<hr key={`${keyPrefix}-b${idx++}`} className="my-3 border-slate-200" />);
      continue;
    }

    // Blockquote
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushList();
      blocks.push(
        <blockquote
          key={`${keyPrefix}-b${idx++}`}
          className="my-2 border-l-4 border-slate-200 pl-3 text-slate-600"
        >
          {parseInline(quote[1], key)}
        </blockquote>,
      );
      continue;
    }

    // Lista numerada
    const ol = /^\d+[.)]\s+(.*)$/.exec(line.trim());
    if (ol) {
      if (listType !== 'ol') flushList();
      listType = 'ol';
      listBuffer.push(ol[1]);
      continue;
    }

    // Lista com marcadores
    const ul = /^[-*+]\s+(.*)$/.exec(line.trim());
    if (ul) {
      if (listType !== 'ul') flushList();
      listType = 'ul';
      listBuffer.push(ul[1]);
      continue;
    }

    // Parágrafo (linhas consecutivas agrupadas com <br/>)
    flushList();
    const para: string[] = [line];
    while (
      l + 1 < lines.length &&
      lines[l + 1].trim() !== '' &&
      !/^(#{1,4}\s|[-*+]\s|\d+[.)]\s|>\s?|-{3,}$)/.test(lines[l + 1].trim())
    ) {
      l += 1;
      para.push(lines[l].trimEnd());
    }
    blocks.push(
      <p key={`${keyPrefix}-b${idx++}`} className="my-1 leading-relaxed text-slate-700">
        {para.map((p, i) => (
          <Fragment key={`${keyPrefix}-p${i}`}>
            {i > 0 && <br />}
            {parseInline(p, `${keyPrefix}-p${i}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  flushList();
  return blocks;
}

/* ------------------------------------------------------------------ */
/* Componente                                                          */
/* ------------------------------------------------------------------ */

function MathRendererBase({ content, className = '' }: MathRendererProps) {
  const segments = useMemo(() => extractSegments(content), [content]);

  return (
    <div className={`math-renderer text-[15px] text-slate-700 ${className}`}>
      {segments.map((seg, i) => {
        if (seg.kind === 'block_math') {
          return (
            <div
              key={`seg${i}`}
              className="my-3 overflow-x-auto text-center"
              data-testid="math-block"
            >
              {renderKatex(seg.value, true)}
            </div>
          );
        }
        if (seg.kind === 'inline_math') {
          return (
            <span key={`seg${i}`} className="inline" data-testid="math-inline">
              {renderKatex(seg.value, false)}
            </span>
          );
        }
        return <Fragment key={`seg${i}`}>{renderMarkdownText(seg.value, `seg${i}`)}</Fragment>;
      })}
    </div>
  );
}

/**
 * Memoizado: enunciados e soluções são grandes e re-renderizam junto com
 * timers da prova; o parse só precisa rodar quando o conteúdo muda.
 */
export const MathRenderer = memo(MathRendererBase);
export default MathRenderer;
