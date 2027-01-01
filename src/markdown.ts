// Turns what the engine writes into things the app can draw. Nothing here makes HTML, so nothing
// the engine writes can become part of the page.

export type Run = { t: 'text' | 'strong' | 'em' | 'code'; x: string } | { t: 'link'; x: string; href: string };
export type CodeLine = { x: string; mark: '+' | '-' | ' ' };
export type Step = { at: string; x: Run[]; done: boolean };

export type Block =
  | { t: 'p' | 'quote'; runs: Run[] }
  | { t: 'heading'; runs: Run[] }
  | { t: 'list'; ordered: boolean; start: number; items: { depth: number; runs: Run[] }[] }
  | { t: 'table'; head: Run[][]; rows: Run[][][] }
  | { t: 'steps'; items: Step[] }
  | { t: 'code'; name: string; diff: boolean; lines: CodeLine[]; text: string }
  | { t: 'chart'; title: string; labels: string[]; values: number[] }
  | { t: 'draft'; to: string; subject: string; body: string }
  | { t: 'picture'; svg: string }
  | { t: 'making'; what: string };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/;
const TASK = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/;
const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

export function parse(text: string): Block[] {
  // Private reasoning, if an engine writes any, is not part of the answer.
  const lines = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/\r/g, '').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || RULE.test(line)) {
      i++;
      continue;
    }
    const fence = line.match(FENCE);
    if (fence) {
      const [, mark, info] = fence;
      const body: string[] = [];
      let closed = false;
      for (i++; i < lines.length; i++) {
        if (lines[i].trim().startsWith(mark) && !lines[i].trim().slice(mark.length).trim()) {
          closed = true;
          i++;
          break;
        }
        body.push(lines[i]);
      }
      const b = fenced(info.trim(), body, closed);
      if (b) out.push(b);
      continue;
    }
    const heading = line.match(/^ {0,3}#{1,6}\s+(.*?)\s*#*$/);
    if (heading) {
      out.push({ t: 'heading', runs: inline(heading[1]) });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && DIVIDER.test(lines[i + 1])) {
      const head = cells(line);
      const rows: Run[][][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) {
        const c = cells(lines[i]);
        rows.push(head.map((_, n) => c[n] ?? []));
      }
      out.push({ t: 'table', head, rows });
      continue;
    }
    if (TASK.test(line)) {
      const items: Step[] = [];
      for (let m; i < lines.length && (m = lines[i].match(TASK)); i++) {
        const [at, ...rest] = m[2].split(/\s+\|\s+/);
        const timed = rest.length > 0 && at.length <= 16;
        items.push({ at: timed ? at.replace(/\*\*/g, '') : '', x: inline(timed ? rest.join(' | ') : m[2]), done: m[1] !== ' ' });
      }
      out.push({ t: 'steps', items });
      continue;
    }
    const first = line.match(ITEM);
    if (first) {
      const items: { depth: number; runs: Run[] }[] = [];
      const base = first[1].length;
      for (; i < lines.length; i++) {
        const m = lines[i].match(ITEM);
        if (m && !TASK.test(lines[i])) {
          // A list of the other kind at the same level is a new list.
          if (m[1].length <= base && !!m[2] !== !!first[2]) break;
          items.push({ depth: Math.min(3, Math.max(0, Math.round((m[1].length - base) / 2))), runs: inline(m[3]) });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && !FENCE.test(lines[i])) {
          items[items.length - 1].runs.push(...inline(' ' + lines[i].trim()));
        } else if (!lines[i].trim() && ITEM.test(lines[i + 1] ?? '') && !TASK.test(lines[i + 1])) {
          continue;
        } else break;
      }
      out.push({ t: 'list', ordered: !!first[2], start: Number(first[2] ?? 1), items });
      continue;
    }
    const quote = /^ {0,3}>\s?/.test(line);
    const para: string[] = [];
    for (; i < lines.length && lines[i].trim(); i++) {
      const l = lines[i];
      if (para.length && (FENCE.test(l) || ITEM.test(l) || /^ {0,3}#{1,6}\s/.test(l) || /^ {0,3}>/.test(l) !== quote)) break;
      para.push(l.replace(/^ {0,3}>\s?/, '').trim());
    }
    const runs = inline(para.join(' '));
    if (runs.length) out.push({ t: quote ? 'quote' : 'p', runs });
  }
  return out;
}

function fenced(info: string, body: string[], closed: boolean): Block | null {
  const [lang = '', ...rest] = info.split(/\s+/);
  const text = body.join('\n');
  switch (lang.toLowerCase()) {
    case 'tool':
      return null;
    case 'chart':
      return closed ? (chart(text) ?? code(lang, rest, body)) : { t: 'making', what: 'Drawing a chart' };
    case 'svg':
      return closed ? (/^\s*<svg[\s\S]*<\/svg>\s*$/i.test(text) ? { t: 'picture', svg: text.trim() } : code(lang, rest, body)) : { t: 'making', what: 'Drawing' };
    case 'draft': {
      const m = text.match(/^\s*to:\s*(.*)\n\s*subject:\s*(.*)\n?([\s\S]*)$/i);
      return m ? { t: 'draft', to: m[1].trim(), subject: m[2].trim(), body: m[3].trim() } : closed ? { t: 'draft', to: '', subject: '', body: text.trim() } : { t: 'making', what: 'Drafting' };
    }
    default:
      return code(lang, rest, body);
  }
}

function code(lang: string, rest: string[], body: string[]): Block {
  const diff = lang === 'diff';
  const lines = body.map((x): CodeLine => (diff && /^[+-](?![+-]{2})/.test(x) ? { x: x.slice(1), mark: x[0] as '+' | '-' } : { x: diff ? x.replace(/^ /, '') : x, mark: ' ' }));
  return { t: 'code', name: rest.join(' ') || (diff ? 'Change' : lang) || 'Text', diff, lines, text: lines.filter((l) => l.mark !== '-').map((l) => l.x).join('\n') };
}

function chart(text: string): Block | null {
  try {
    const c = JSON.parse(text);
    const values = (c.values as unknown[]).map(Number);
    const labels = (c.labels as unknown[]).map(String);
    if (!values.length || values.length !== labels.length || values.length > 36 || values.some((v) => !Number.isFinite(v))) return null;
    // Bars from a zero line cannot show a fall below it without misleading, so show the numbers.
    if (values.some((v) => v < 0)) return { t: 'table', head: [inline(String(c.title ?? '')), inline('Value')], rows: labels.map((l, i) => [inline(l), inline(String(values[i]))]) };
    return { t: 'chart', title: String(c.title ?? ''), labels, values };
  } catch {
    return null;
  }
}

function cells(row: string): Run[][] {
  const r = row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return r.split(/(?<!\\)\|/).map((c) => inline(c.trim().replace(/\\\|/g, '|')));
}

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__|(?<![\w*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\w*])|(?<!\w)_(?=[^\s_])([^_]*[^\s_])_(?!\w)|\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)|(https:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

export function inline(text: string): Run[] {
  const out: Run[] = [];
  const plain = (x: string) => {
    if (x) out.push({ t: 'text', x: x.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1') });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    plain(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[2] !== undefined) out.push({ t: 'code', x: m[2].trim() });
    else if (m[3] ?? m[4]) out.push({ t: 'strong', x: m[3] ?? m[4] });
    else if (m[5] ?? m[6]) out.push({ t: 'em', x: m[5] ?? m[6] });
    else if (m[7]) out.push({ t: 'link', x: m[7], href: m[8] });
    else out.push({ t: 'link', x: m[9], href: m[9] });
  }
  plain(text.slice(at));
  return out;
}
