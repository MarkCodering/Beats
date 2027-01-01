import { useEffect, useState } from 'preact/hooks';
import { TAU } from '../art/surface';
import { act, state } from '../store';
import type { Memory as Fact } from '../types';
import { Button, Icon, Switch, Tabs, useImpeller } from '../ui/bits';

const GROUPS = ['All', 'You', 'Home', 'Work', 'People', 'Taste'];

export function Memory() {
  const { memories: all, settings, projects } = state.value;
  const [group, setGroup] = useState(0);
  const [on, setOn] = useState<number | null>(null);
  const [text, setText] = useState('');
  const most = Math.max(1, ...all.map((m) => m.uses));
  const shows = (m: Fact) => !group || m.group === GROUPS[group];
  const [canvas, art] = useImpeller({ still: true, k: 4, from: { s: 0.3, roll: -1 }, pose: { s: 0.39, tilt: 0.2, yaw: -0.16, n: Math.max(3, all.length), spin: 0, shroud: 1, pitch: 0.98, sweep: 0.62 } });

  useEffect(() => {
    const picked = all.findIndex((m) => m.id === on);
    art.current?.set({ n: Math.max(3, all.length) });
    art.current?.blades(all.length ? all.map((m) => (shows(m) ? 0.55 + (m.uses / most) * 0.45 : 0.22)) : [0.16, 0.16, 0.16], picked >= 0 ? { [picked]: 1 } : {});
  }, [all, on, group]);

  function tap(e: MouseEvent) {
    if (!all.length) return;
    const r = canvas.current!.getBoundingClientRect();
    const a = Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) - 0.3 - art.current!.spinNow();
    const m = all[((Math.round((a / TAU) * all.length) % all.length) + all.length) % all.length];
    setOn(m.id);
    if (!shows(m)) setGroup(0);
    requestAnimationFrame(() => document.getElementById(`m${m.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  async function add(e: Event) {
    e.preventDefault();
    const id = await act<number>('memory_add', { group: GROUPS[group || 1], text, source: 'Added by you' });
    if (id) {
      setText('');
      setOn(id);
    }
  }

  return (
    <div class="i-wrap">
      <div class="i-title">
        <div><h2>Memory.</h2><p>One blade for each thing Impel knows. The longer the blade, the more often it helps.</p></div>
        <Switch label="Learn from chats" on={settings.learn} set={(learn) => void act('settings', { learn })} />
      </div>
      <div class="i-mem">
        <div class="i-ring"><canvas ref={canvas} aria-hidden="true" onClick={tap} /></div>
        <div class="i-facts">
          <Tabs label="Filter memories" items={GROUPS} at={group} pick={setGroup} />
          <form class="i-keep" onSubmit={(e) => void add(e)}>
            <input class="i-edit" type="text" placeholder="Tell it something to keep" aria-label="Add a memory" value={text} maxLength={200} onInput={(e) => setText(e.currentTarget.value)} />
            <Button small submit disabled={!text.trim()}>Keep</Button>
          </form>
          <ul>{all.filter(shows).map((m) => <Row key={m.id} m={m} on={m.id === on} project={projects.find((p) => p.id === m.projectId)?.name} pick={() => setOn(m.id === on ? null : m.id)} />)}</ul>
          {!all.some(shows) && <p class="i-none">{all.length ? 'Nothing in this group.' : 'It knows nothing about you yet.'}</p>}
        </div>
      </div>
    </div>
  );
}

function Row({ m, on, project, pick }: { m: Fact; on: boolean; project?: string; pick: () => void }) {
  const [edit, set] = useState<string | null>(null);
  const save = () => {
    if (edit !== null && edit.trim() && edit !== m.text) void act('memory_save', { id: m.id, text: edit });
    set(null);
  };
  return (
    <li class="i-mrow" id={`m${m.id}`} data-on={on}>
      {edit === null ? (
        <button type="button" class="i-m" aria-expanded={on} onClick={pick}><span>{m.text}</span>{on && <small>Learned from: {m.source}. {m.uses ? `Used ${m.uses} ${m.uses === 1 ? 'time' : 'times'}` : 'Not used yet'}{project ? `. Only in ${project}` : ''}</small>}</button>
      ) : (
        <input class="i-edit" type="text" aria-label="Edit this memory" value={edit} maxLength={200} ref={(el) => el?.focus()} onInput={(e) => set(e.currentTarget.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) save(); if (e.key === 'Escape') set(null); }} />
      )}
      {on && edit === null && (
        <div class="i-acts">
          <button type="button" class="i-act" onClick={() => set(m.text)}><Icon name="pencil-simple" size={18} />Edit</button>
          <button type="button" class="i-act" onClick={() => void act('memory_drop', { id: m.id })}><Icon name="trash" size={18} />Forget</button>
        </div>
      )}
    </li>
  );
}
