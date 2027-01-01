// Draws an answer: words, tables, charts, code, drafts, steps and drawings.

import { useMemo, useState } from 'preact/hooks';
import { openLink } from '../core';
import { copy } from '../files';
import { parse, type Block, type Run } from '../markdown';
import { Icon } from './bits';

export const Words = ({ runs }: { runs: Run[] }) => (
  <>
    {runs.map((r, i) => {
      switch (r.t) {
        case 'strong':
          return <strong key={i}>{r.x}</strong>;
        case 'em':
          return <em key={i}>{r.x}</em>;
        case 'code':
          return <code key={i}>{r.x}</code>;
        case 'link':
          return (
            <a key={i} href={r.href} onClick={(e) => (e.preventDefault(), void openLink(r.href))}>
              {r.x}
            </a>
          );
        default:
          return r.x;
      }
    })}
  </>
);

export function CopyButton({ text }: { text: () => string }) {
  const [state, set] = useState('Copy');
  const go = async () => {
    set((await copy(text())) ? 'Copied' : 'Not allowed');
    setTimeout(() => set('Copy'), 1600);
  };
  return (
    <button type="button" class="i-act" onClick={() => void go()}>
      <Icon name="copy" size={18} />
      <span aria-live="polite">{state}</span>
    </button>
  );
}

export function Answer({ text, id, writing }: { text: string; id: number; writing: boolean }) {
  const blocks = useMemo(() => parse(text), [text]);
  return (
    <div class="i-body">
      {blocks.map((b, i) => (
        <Piece key={i} b={b} id={`${id}.${i}`} />
      ))}
      {writing && <span class="i-caret" aria-hidden="true" />}
    </div>
  );
}

function Piece({ b, id }: { b: Block; id: string }) {
  switch (b.t) {
    case 'p':
      return <p class="i-p"><Words runs={b.runs} /></p>;
    case 'quote':
      return <blockquote class="i-quote"><Words runs={b.runs} /></blockquote>;
    case 'heading':
      return <h3 class="i-sub"><Words runs={b.runs} /></h3>;
    case 'list': {
      const items = b.items.map((it, i) => <li key={i} style={{ marginInlineStart: `${it.depth * 22}px` }}><Words runs={it.runs} /></li>);
      return b.ordered ? <ol class="i-list" start={b.start}>{items}</ol> : <ul class="i-list">{items}</ul>;
    }
    case 'table':
      return (
        <div class="i-wide i-in" tabIndex={0} role="region" aria-label="Table">
          <table class="i-table">
            <thead><tr>{b.head.map((c, i) => <th key={i} scope="col"><Words runs={c} /></th>)}</tr></thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>{r.map((c, j) => (j ? <td key={j}><Words runs={c} /></td> : <th key={j} scope="row"><Words runs={c} /></th>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'steps':
      return <Steps b={b} id={id} />;
    case 'chart':
      return <Chart b={b} />;
    case 'code':
      return (
        <div class="i-box i-in">
          <div class="i-bar"><span>{b.name}</span><CopyButton text={() => b.text} /></div>
          <div class="i-code" tabIndex={0} role="region" aria-label={b.name}>
            {b.lines.map((l, i) => (
              <div key={i} data-mark={l.mark}>
                <i>{i + 1}</i>
                {b.diff && <em>{l.mark === '-' ? '−' : l.mark}</em>}
                <span>{l.x}</span>
              </div>
            ))}
          </div>
        </div>
      );
    case 'draft':
      return (
        <div class="i-box i-in">
          <div class="i-bar">
            <span>Draft</span>
            {b.subject && (
              <button type="button" class="i-act" onClick={() => void openLink(`mailto:?subject=${encodeURIComponent(b.subject)}&body=${encodeURIComponent(b.body)}`)}>
                <Icon name="envelope-simple" size={18} />Mail
              </button>
            )}
            <CopyButton text={() => b.body} />
          </div>
          {(b.to || b.subject) && <p class="i-meta">{b.to && <span>To <b>{b.to}</b></span>}<span>{b.subject}</span></p>}
          <p class="i-draft">{b.body}</p>
        </div>
      );
    case 'picture':
      // As an image, a drawing can neither run scripts nor fetch anything.
      return <figure class="i-pic i-in"><img src={`data:image/svg+xml,${encodeURIComponent(b.svg.includes('xmlns=') ? b.svg : b.svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"'))}`} alt="Drawing made by Impel" /></figure>;
    case 'making':
      return <p class="i-how" role="status">{b.what}</p>;
  }
}

const TICKS = 'impel.ticks';
const ticked = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(TICKS) ?? '{}');
  } catch {
    return {};
  }
};

function Steps({ b, id }: { b: Extract<Block, { t: 'steps' }>; id: string }) {
  const [on, set] = useState(ticked);
  const flip = (k: string, was: boolean) => {
    const next = { ...ticked(), [k]: !was };
    set(next);
    try {
      localStorage.setItem(TICKS, JSON.stringify(next));
    } catch {
      // Without storage a tick lasts until the chat is closed.
    }
  };
  const timed = b.items.some((s) => s.at);
  return (
    <ul class="i-box i-steps i-in" data-timed={timed}>
      {b.items.map((s, i) => {
        const k = `${id}.${i}`;
        const done = on[k] ?? s.done;
        return (
          <li key={i}>
            <button type="button" class="i-step" role="checkbox" aria-checked={done} onClick={() => flip(k, done)}>
              <span class="i-tick">{done && <Icon name="check" size={16} />}</span>
              {timed && <span>{s.at}</span>}
              <span><Words runs={s.x} /></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Chart({ b }: { b: Extract<Block, { t: 'chart' }> }) {
  const top = Math.max(...b.values, 0) || 1;
  const n = b.values.length;
  // Long labels need room of their own; many bars need the labels short.
  const short = n > 6 ? (n > 8 ? 1 : 3) : 12;
  const clash = short === 1 && b.labels.every((l) => !/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)/i.test(l));
  const show = (v: number) => (Math.abs(v) >= 10000 ? new Intl.NumberFormat(undefined, { notation: 'compact' }).format(v) : String(+v.toFixed(2)));
  return (
    <figure class="i-box i-chart i-in">
      {b.title && <figcaption>{b.title}</figcaption>}
      <div class="i-wide" tabIndex={0} role="region" aria-label="Chart">
        <div class="i-bars" role="img" aria-label={`Bar chart. ${b.labels.map((l, i) => `${l}: ${show(b.values[i])}`).join(', ')}.`} style={{ gridTemplateColumns: `repeat(${n}, minmax(${clash ? 56 : n > 8 ? 18 : 34}px, 1fr))` }}>
          {b.values.map((v, i) => (
            <div key={i} title={`${b.labels[i]}: ${show(v)}`}>
              <span>{show(v)}</span>
              <i data-top={v === top} style={{ height: `${Math.round((v / top) * 128)}px`, animationDelay: `${i * 30}ms` }} />
              <span>{clash ? b.labels[i] : b.labels[i].slice(0, short)}</span>
            </div>
          ))}
        </div>
      </div>
    </figure>
  );
}
