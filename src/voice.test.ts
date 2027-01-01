import { beforeAll, describe, expect, it, vi } from 'vitest';

let Gate: typeof import('./voice').Gate;
let sentences: typeof import('./voice').sentences;
beforeAll(async () => {
  const query = () => ({ matches: false, addEventListener() {} });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('matchMedia', query);
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('location', { search: '' });
  ({ Gate, sentences } = await import('./voice'));
});

const frame = (v: number) => new Float32Array(480).map((_, i) => v * Math.sin(i));

describe('listening', () => {
  it('hands over one utterance with a little from before it', () => {
    const g = new Gate();
    for (let i = 0; i < 30; i++) expect(g.push(frame(0.003), false)).toBeNull();
    const heard = [];
    for (let i = 0; i < 20; i++) heard.push(g.push(frame(0.2), false));
    expect(heard.filter(Boolean)).toEqual(['started']);
    let out: unknown = null;
    for (let i = 0; i < 40 && !out; i++) out = g.push(frame(0.003), false);
    const n = (out as Float32Array).length / 480;
    expect(n).toBeGreaterThan(20 + 24);
    expect(n).toBeLessThan(20 + 24 + 13);
  });

  it('ignores a click, and quiet echo of its own voice', () => {
    const g = new Gate();
    expect([g.push(frame(0.5), false), g.push(frame(0.5), false), g.push(frame(0), false)]).toEqual([null, null, null]);
    for (let i = 0; i < 40; i++) expect(g.push(frame(0.04), true)).toBeNull();
  });

  it('gives up waiting for silence before 30 seconds', () => {
    const g = new Gate();
    let out: unknown = null;
    let n = 0;
    for (; n < 2000 && !(out instanceof Float32Array); n++) out = g.push(frame(0.3), false);
    expect((n * 480) / 16000).toBeLessThan(30);
  });
});

describe('speaking', () => {
  it('speaks each sentence as soon as it is whole', () => {
    expect(sentences('It is at 9.30. Bring', false)).toEqual([['It is at 9.30.'], 'Bring']);
    expect(sentences('Bring keys', true)).toEqual([['Bring keys'], '']);
    expect(sentences('好的。明天見', false)).toEqual([['好的。'], '明天見']);
    expect(sentences('Yes.', false)).toEqual([[], 'Yes.']);
  });
});
