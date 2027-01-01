import { useEffect, useRef, useState } from 'preact/hooks';
import { spine } from '../art/ticks';
import { act, drawer, form, go, slim, state, view, type View } from '../store';
import type { Thread } from '../types';
import { Icon, useInstrument } from './bits';

const PAGES = [['Vault', 'vault'], ['Schedule', 'schedule'], ['Extensions', 'extensions'], ['Memory', 'memory']] as const;

const Row = (p: { name: string; on: boolean; kind?: 'is-nav' | 'is-sub'; tap: () => void }) => (
  <button type="button" class={`i-row ${p.kind ?? ''}`} data-row="1" aria-current={p.on} title={p.name} onClick={p.tap}><span>{p.name}</span></button>
);

export function Sidebar() {
  const [canvas, scale] = useInstrument(spine);
  const side = useRef<HTMLElement>(null);
  const [shut, setShut] = useState<Record<number, boolean>>({});
  const s = state.value;
  const v = view.value;
  const phone = form.value === 'phone';

  /** Lines the long ticks up with the rows, wherever the list has been scrolled to. */
  const measure = () => {
    if (!canvas.current || !side.current) return;
    const top = canvas.current.getBoundingClientRect().top;
    const rows: number[] = [];
    let on = -1;
    side.current.querySelectorAll('[data-row]').forEach((e, i) => {
      const r = e.getBoundingClientRect();
      rows.push(Math.round((r.top + r.height / 2 - top) / 6) * 6);
      if (e.getAttribute('aria-current') === 'true') on = i;
    });
    scale.current?.rows(rows, on);
  };
  useEffect(measure);
  useEffect(() => {
    addEventListener('resize', measure);
    void document.fonts.ready.then(measure);
    return () => removeEventListener('resize', measure);
  }, []);

  const at = (w: View['at']) => v.at === w;
  const chat = (t: Thread) => <li key={t.id}><Row name={t.title} kind="is-sub" on={v.at === 'chat' && v.thread === t.id} tap={() => go({ at: 'chat', thread: t.id })} /></li>;
  const loose = s.threads.filter((t) => t.projectId === null);

  async function addProject() {
    const id = await act<number>('project_add', { name: 'New project' });
    if (id) go({ at: 'project', id });
  }

  return (
    <aside
      ref={side}
      class="i-side i-glass"
      data-min={!phone && slim.value ? 'yes' : 'no'}
      data-open={drawer.value}
      inert={phone && !drawer.value}
      aria-label="Sidebar"
      onMouseMove={(e) => scale.current?.hover(e.clientY - canvas.current!.getBoundingClientRect().top)}
      onMouseLeave={() => scale.current?.hover(null)}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <nav aria-label="Main">
        <Row name="New chat" kind="is-nav" on={v.at === 'chat' && v.thread === null} tap={() => go({ at: 'chat', thread: null })} />
        {PAGES.map(([name, to]) => <Row key={to} name={name} kind="is-nav" on={at(to)} tap={() => go({ at: to })} />)}
      </nav>
      <div class="i-gap" />
      <div class="i-tree" onScroll={measure}>
        {s.projects.map((p) => {
          const own = s.threads.filter((t) => t.projectId === p.id);
          return (
            <div key={p.id}>
              <div class="i-folder">
                <Row name={p.name} on={v.at === 'project' && v.id === p.id} tap={() => go({ at: 'project', id: p.id })} />
                {own.length > 0 && (
                  <button type="button" class="i-ib" aria-expanded={!shut[p.id]} aria-label={`Chats in ${p.name}`} onClick={() => setShut({ ...shut, [p.id]: !shut[p.id] })}><Icon name="caret-down" size={14} /></button>
                )}
              </div>
              {!shut[p.id] && <ul>{own.map(chat)}</ul>}
            </div>
          );
        })}
        <ul>{loose.map(chat)}</ul>
        {s.threads.length > 0 && <div class="i-gap" />}
        <Row name="New project" on={false} tap={() => void addProject()} />
      </div>
      <Row name="Customise" kind="is-nav" on={at('customise')} tap={() => go({ at: 'customise' })} />
    </aside>
  );
}
