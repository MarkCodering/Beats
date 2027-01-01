import { useEffect, useRef, useState } from 'preact/hooks';
import { act, go, size, state } from '../store';
import type { Model, Settings } from '../types';
import { Button, Choice, Icon, Sure, Switch, useDraft, useImpeller } from '../ui/bits';
import { Bar } from '../ui/Install';

const set = (patch: Partial<Settings>) => act('settings', patch);

const pose = (len: number, warm: number, lead: number) => ({
  x: 0.5, y: 0.5, s: 0.4, tilt: 0.42, yaw: -0.36, shroud: 1,
  n: Math.round(18 + len * 0.46), pitch: 0.5 + (warm / 100) * 0.55, sweep: 1.25 - (warm / 100) * 0.75, spin: 0.08 + (lead / 100) * 1.5,
});

/** An answer written by hand for each setting, to show roughly what a slider does. */
function example(len: number, warm: number, lead: number) {
  const third = (v: number) => (v < 34 ? 0 : v < 67 ? 1 : 2);
  return ['', 'Yes, you can. ', 'Good news, you can. '][third(warm)]
    + ['Give notice by 6 January.', 'Give notice by 6 January, in writing. After that the lease renews for a year.', 'Give notice by 6 January, in writing. After that the lease renews on 1 March and runs for a year, with no break clause this time. Email counts as writing, and your landlord prefers it.'][third(len)]
    + ['', ' Shall I draft it?', ' I have drafted the email. Would you like to read it?'][third(lead)];
}

export function Customise() {
  const { settings: s, engines, ears, device } = state.value;
  const [len, setLen] = useState(s.length);
  const [warm, setWarm] = useState(s.warmth);
  const [lead, setLead] = useState(s.initiative);
  const [canvas, art] = useImpeller({ k: 3, from: { grow: 0.3 }, pose: pose(len, warm, lead) });
  const name = useDraft(s.name, (v) => void set({ name: v }));
  const words = useDraft(s.instructions, (v) => void set({ instructions: v }));
  const first = useRef(true);
  useEffect(() => {
    art.current?.set(pose(len, warm, lead));
    if (first.current) return void (first.current = false);
    const t = setTimeout(() => void set({ length: len, warmth: warm, initiative: lead }), 300);
    return () => clearTimeout(t);
  }, [len, warm, lead]);

  const range = (label: string, lo: string, hi: string, v: number, put: (v: number) => void) => (
    <label class="i-range">
      <span>{label}</span>
      <input type="range" min={0} max={100} value={v} aria-label={`${label}, from ${lo} to ${hi}`} onInput={(e) => put(+e.currentTarget.value)} />
      <div aria-hidden="true"><span>{lo}</span><span>{hi}</span></div>
    </label>
  );

  return (
    <div class="i-wrap">
      <div class="i-title"><div><h2>Customise.</h2><p>Tune how Impel answers. The change applies to the next thing you ask.</p></div></div>
      <div class="i-two">
        <div class="i-secs">
          <section class="i-sec">
            <h3 class="i-h">Manner</h3>
            {range('Length', 'Brief', 'Thorough', len, setLen)}
            {range('Tone', 'Plain', 'Warm', warm, setWarm)}
            {range('Initiative', 'Waits', 'Suggests', lead, setLead)}
          </section>
          <section class="i-sec">
            <h3 class="i-h">You</h3>
            <label><span class="bt-label">What it calls you</span><input class="i-edit" type="text" autocomplete="given-name" {...name} /></label>
            <label><span class="bt-label">Standing instructions</span><textarea class="i-area" placeholder="Ask before you guess. Use British spelling." {...words} /></label>
          </section>
          <section class="i-sec">
            <h3 class="i-h">Engine</h3>
            <ul class="i-rows is-keep">{engines.map((m) => <Engine key={m.id} m={m} on={m.id === s.engine} />)}</ul>
            <Choice label="How much it can read at once" value={s.reach} set={(reach) => void set({ reach })} options={[{ value: 'pages', label: 'A few pages' }, { value: 'report', label: 'A report' }, { value: 'book', label: 'Chapters' }]} />
            <p class="i-fn">Reading more at once takes more memory and a longer first word.</p>
            <Switch stretch label="Keep the engine warm between answers" on={s.keepWarm} set={(keepWarm) => void set({ keepWarm })} />
          </section>
          <section class="i-sec">
            <h3 class="i-h">Voice</h3>
            <ul class="i-rows is-keep"><Engine m={ears} /></ul>
            <Choice label="Pitch of the live agent" value={s.pitch} set={(pitch) => void set({ pitch })} options={[{ value: 'low', label: 'Low' }, { value: 'mid', label: 'Middle' }, { value: 'bright', label: 'Bright' }]} />
          </section>
          <section class="i-sec">
            <h3 class="i-h">Look</h3>
            <Choice label="Theme" hide value={s.theme} set={(theme) => void set({ theme })} options={[{ value: 'system', label: 'Match device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
          </section>
          <section class="i-sec">
            <h3 class="i-h">Start over</h3>
            <p class="i-none">Erases every chat, memory, file, task and setting from {device}. There is no copy anywhere else. Installed engines stay.</p>
            <div><Sure label="Erase everything" ask="Erase it all for good?" onSure={() => void act('erase').then(() => go({ at: 'chat', thread: null }))} /></div>
          </section>
        </div>
        <aside class="i-tune" aria-label="Example"><canvas ref={canvas} aria-hidden="true" /><p>Example: Can I still leave the flat?</p><p aria-live="polite">{example(len, warm, lead)}</p></aside>
      </div>
    </div>
  );
}

function Engine({ m, on }: { m: Model; on?: boolean }) {
  return (
    <li>
      <div class="i-pick is-still"><h3>{m.name}{on && m.installed && <span class="bt-tag bt-tag--success is-compact"><Icon name="check" size={16} />In use</span>}</h3><span>{m.about}</span><p>{m.base}, {size(m.bytes)}{m.id !== 'ears' && `. Wants ${m.needs} GB of memory`}</p></div>
      {m.installed ? (
        <div class="i-end">
          {on === false && <Button small onClick={() => void set({ engine: m.id })}>Use</Button>}
          <Sure label="Remove" ask="Remove it?" onSure={() => void act('remove', { id: m.id })} />
        </div>
      ) : m.got === null ? (
        <Button small kind="primary" onClick={() => void act('install', { id: m.id })}>Install</Button>
      ) : (
        <Button small onClick={() => void act('cancel', { id: m.id })}>Pause, {Math.round((m.got / m.bytes) * 100)}%</Button>
      )}
      {m.got !== null && <Bar m={m} />}
    </li>
  );
}
