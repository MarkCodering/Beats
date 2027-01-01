import { describe, expect, it } from 'vitest';
import { inline, parse, type Block } from './markdown';

const kinds = (s: string) => parse(s).map((b) => b.t);
const only = <T extends Block['t']>(s: string, t: T) => {
  const [b] = parse(s);
  expect(b.t).toBe(t);
  return b as Extract<Block, { t: T }>;
};

describe('answers', () => {
  it('reads a mixed answer in order', () => {
    expect(kinds('Hello **you**.\n\n# Title\n- a\n- b\n\n1. one\n2. two\n\n> said\n\n---\n| a | b |\n|---|---|\n| 1 | 2 |')).toEqual(['p', 'heading', 'list', 'list', 'quote', 'table']);
  });

  it('keeps list numbers, nesting and wrapped lines', () => {
    const l = only('3. three\n   goes on\n   - inside\n4. four', 'list');
    expect([l.ordered, l.start, l.items.length, l.items[1].depth]).toEqual([true, 3, 3, 2]);
    expect(l.items[0].runs.map((r) => r.x).join('')).toBe('three goes on');
  });

  it('turns a task list into steps, with times where given', () => {
    const s = only('- [ ] 08:00 | Mix\n- [x] Rest', 'steps');
    expect(s.items.map((i) => [i.at, i.done])).toEqual([['08:00', false], ['', true]]);
  });

  it('reads a change and copies only what stays', () => {
    const c = only('```diff a.ts\n keep\n-old\n+new\n```', 'code');
    expect([c.name, c.lines.map((l) => l.mark).join(''), c.text]).toEqual(['a.ts', ' -+', 'keep\nnew']);
  });

  it('draws a chart only from sound numbers', () => {
    const f = (v: string) => kinds(`\`\`\`chart\n${v}\n\`\`\``);
    expect(f('{"title":"kWh","labels":["a","b"],"values":[1,2]}')).toEqual(['chart']);
    expect(f('{"labels":["a"],"values":[1,2]}')).toEqual(['code']);
    expect(f('not json')).toEqual(['code']);
    expect(f('{"title":"x","labels":["a"],"values":[-4]}')).toEqual(['table']);
  });

  it('never shows a half-written special block', () => {
    expect(kinds('```chart\n{"tit')).toEqual(['making']);
    expect(kinds('```svg\n<svg viewBox')).toEqual(['making']);
    expect(kinds('Hold on.\n```tool\n{"tool":"x"}\n```')).toEqual(['p']);
    expect(kinds('<think>hmm\n\nwell')).toEqual([]);
    expect(only('```js\nlet a', 'code').text).toBe('let a');
  });

  it('reads a draft', () => {
    const d = only('```draft\nTo: Mr Okafor\nSubject: The lease\n\nDear Mr Okafor,\n\nHello.\n```', 'draft');
    expect([d.to, d.subject, d.body]).toEqual(['Mr Okafor', 'The lease', 'Dear Mr Okafor,\n\nHello.']);
  });
});

describe('text', () => {
  it('finds emphasis without tripping over arithmetic or names', () => {
    expect(inline('a **b** *c* `d*e*` 2 * 3 * 4 snake_case_name').map((r) => r.t)).toEqual(['text', 'strong', 'text', 'em', 'text', 'code', 'text']);
  });

  it('links only to the web and mail', () => {
    expect(inline('[x](https://a.b) https://c.d/e. [y](javascript:alert(1))').filter((r) => r.t === 'link').map((r) => r.x)).toEqual(['x', 'https://c.d/e']);
  });
});
