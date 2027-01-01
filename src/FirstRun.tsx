// The first run: the impeller comes apart, is fitted as the engine installs, and shrinks into
// the corner where the live agent stays.

import { useEffect, useRef, useState } from 'preact/hooks';
import { grille } from './art/ticks';
import { act, form, hasEngine, live, size, state, theme } from './store';
import type { Turn } from './types';
import { Button, Choice, Icon, useImpeller, useInstrument } from './ui/bits';
import { Answer } from './ui/Answer';
import { Bar } from './ui/Install';
import { usePulse } from './ui/Voice';
import { before, begin, end, line, phase } from './voice';
import { mobile, platform } from './core';

const LAST = 6;

function pose(step: number, blades: number, fitted: boolean, phone: boolean) {
  const wide = [
    { x: 0.67, y: 0.47, s: 0.45, tilt: 0.42, yaw: -0.5, n: 44, spin: 0.22, flow: 1, shroud: 1, explode: 0, pitch: 0.72 },
    { x: 0.69, y: 0.45, s: 0.26, tilt: 0.16, yaw: -1, n: blades, spin: fitted ? 1.1 : 0.3, flow: fitted ? 0.7 : 0, shroud: 1, explode: fitted ? 0 : 1, pitch: 0.72 },
    { x: 0.165, y: 0.3, s: 0.17, tilt: 0.36, yaw: 0.42, n: blades, spin: 0.5, flow: 0.5, shroud: 1, explode: 0, pitch: 0.72 },
    { x: 0.69, y: 0.93, s: 0.35, tilt: -1.16, yaw: 0, n: blades, spin: 0.9, flow: 0.5, shroud: 1, explode: 0, pitch: 0.8 },
    { x: 0.17, y: 0.33, s: 0.185, tilt: 0.24, yaw: 0.2, n: 12, spin: 0.05, flow: 0, shroud: 1, explode: 0, pitch: 0.98 },
    { x: 0.69, y: 0.345, s: 0.255, tilt: 0.24, yaw: -0.18, n: 34, spin: 0.5, flow: 0.5, shroud: 0, explode: 0, pitch: 0.8 },
    { x: 0.957, y: 0.062, s: 0.026, tilt: 0.12, yaw: -0.1, n: 15, spin: 0.6, flow: 0, shroud: 0, explode: 0, pitch: 1 },
  ][step];
  const narrow = [
    { x: 0.5, y: 0.53, s: 0.37 }, { x: 0.5, y: 0.27, s: 0.3 }, { x: 0.5, y: 0.1, s: 0.13, flow: 0 }, { x: 0.5, y: 0.6, s: 0.44 },
    { x: 0.5, y: 0.17, s: 0.155 }, { x: 0.5, y: 0.235, s: 0.31 }, { x: 0.91, y: 0.085, s: 0.052 },
  ][step];
  return { ...wide, ...(phone ? narrow : {}), alpha: 1, grow: 1, light: step === LAST ? 1.9 : 1 };
}

const EXAMPLE = `**January, at 310 kWh.** May is the lowest, at less than half of that.

\`\`\`chart
{"title":"Electricity used, kWh per month","labels":["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],"values":[310,295,240,180,150,165,230,245,170,175,250,300]}
\`\`\``;
const STARTERS = ['What can you do without a connection?', 'Plan a slow Saturday', 'Explain tides in three lines'];
const WEEK = [['Work', 'Work'], ['Study', 'Work'], ['Family', 'People'], ['Cooking', 'Taste'], ['Music', 'Taste'], ['Building things', 'Taste']];

export function FirstRun() {
  const s = state.value;
  const [step, setStep] = useState(0);
  const [pick, setPick] = useState(s.engines.find((e) => e.installed)?.id ?? s.best);
  const [name, setName] = useState(s.settings.name);
  const [tone, setTone] = useState<'short' | 'full' | ''>('');
  const [week, setWeek] = useState<string[]>([]);
  const m = s.engines.find((e) => e.id === pick) ?? s.engines[0];
  const phone = form.value === 'phone';
  const fitted = m.installed;
  const busy = m.got !== null;
  const [canvas, art] = useImpeller({ k: 2.4, from: { ...pose(0, 44, false, phone), grow: 0, s: 0.3, tilt: 1.25, yaw: 0.3, light: 0, flow: 0 }, pose: pose(0, 44, false, phone) });
  const known = (name.trim() ? 1 : 0) + (tone ? 1 : 0) + week.length;
  const talking = phase.value !== 'idle';

  useEffect(() => {
    const p = pose(step, m.blades, fitted, phone);
    // While it installs, the parts close up in step with the download.
    if (step === 1 && busy) Object.assign(p, { explode: 1 - m.got! / m.bytes, spin: 1.6, flow: 0.8 });
    art.current?.set(p, step === LAST ? 2 : 2.4);
  }, [step, m.blades, fitted, busy, phone, m.got]);
  useEffect(() => {
    if (step === 4) art.current?.blades(Array.from({ length: 12 }, (_, i) => (i < known ? 1 : 0.16)), Object.fromEntries(Array.from({ length: known }, (_, i) => [i, 1])));
    else art.current?.blades(null, {});
  }, [step, known]);
  usePulse((v) => art.current?.level(v), step === 5 && talking);

  async function go(to: number) {
    if (step === 5 && talking) end();
    if (step === 4 && to > 4) await keep();
    setStep(Math.max(0, Math.min(LAST, to)));
  }
  async function keep() {
    await act('settings', { name: name.trim(), ...(tone ? { length: tone === 'short' ? 20 : 80 } : {}) });
    for (const w of week) {
      const text = `${w} fills much of the week`;
      if (!state.value.memories.some((x) => x.text === text)) await act('memory_add', { group: WEEK.find((x) => x[0] === w)![1], text, source: 'First run' });
    }
  }
  const finish = () => void act('settings', { onboarded: true });

  const copy = [
    ['Intelligence that stays home.', `Beats is an assistant that lives on ${s.device}. It needs no account, no subscription and, after one download, no connection.`],
    ['Fit the engine.', 'One download, then it is yours. Choose how much room to give it. You can change this later.'],
    ['Ask. It thinks here.', 'Answers arrive finished: tables, charts, code and drafts you can use as they are.'],
    ['One line does it all.', 'Drop in files and photos. Type / for a command, or @ for a skill or plugin.'],
    ['It learns. You decide.', 'Each thing it learns becomes a blade. Read them, change them, or take them out.'],
    ['Say it out loud.', 'The live agent waits in the top right corner of every screen. Interrupt it. Change your mind.'],
    ['Ready.', `Everything you just set up is on ${s.device}, and nowhere else.`],
  ][step];

  return (
    <div class="i-root o-root" data-theme={theme.value} data-form={form.value} data-plat={platform} data-touch={mobile} data-at={`k${step}`} data-move="yes">
      <canvas class="o-stage" ref={canvas} aria-hidden="true" />
      <header class="o-top"><p>Beats</p>{step < LAST && <Button small onClick={() => void go(LAST)}>Skip</Button>}</header>
      {step === 2 && <Demo key="demo" />}
      {step === 3 && <Line />}
      {step === 4 && (
        <div class="o-demo o-in">
          <div class="o-card i-glass">
            <label><span class="bt-label">What should it call you?</span><input class="i-edit" type="text" autocomplete="given-name" placeholder="Your name" value={name} maxLength={40} onInput={(e) => setName(e.currentTarget.value)} /></label>
            <Choice label="How should answers sound?" value={tone} set={setTone} options={[{ value: 'short', label: 'Short' }, { value: 'full', label: 'In full' }]} />
            <div role="group" aria-label="What fills your week?"><p>What fills your week?</p><div class="o-chips is-week">{WEEK.map(([w]) => <button key={w} type="button" aria-pressed={week.includes(w)} onClick={() => setWeek(week.includes(w) ? week.filter((x) => x !== w) : [...week, w])}>{w}</button>)}</div></div>
          </div>
        </div>
      )}
      {step === 5 && (
        <div class="o-demo o-in">
          <div class="o-talk">
            {talking && <div class="i-say" aria-live="polite"><p>{before.value}</p><p>{line.value}</p></div>}
            {s.ears.got !== null && <Bar m={s.ears} />}
            {talking ? <Button onClick={end}>Stop</Button>
              : s.ears.installed && hasEngine.value ? <Button onClick={() => void begin()}><Icon name="microphone" size={22} />Start talking</Button>
              : s.ears.installed ? <p>Hearing is ready. It can answer once the engine is in.</p>
              : s.ears.got === null ? <Button onClick={() => void act('install', { id: 'ears' })}><Icon name="microphone" size={22} />Install hearing, {size(s.ears.bytes)}</Button>
              : <Button onClick={() => void act('cancel', { id: 'ears' })}>Pause, {Math.round((s.ears.got / s.ears.bytes) * 100)}%</Button>}
          </div>
        </div>
      )}
      <div class="o-copy" key={step}>
        <h1 class="o-in">{copy[0]}</h1>
        <p class="o-in">{copy[1]}</p>
        {step === 1 && (
          <div class="o-in o-fit">
            {!busy && !fitted && <Choice label="Engine size" hide value={pick} set={setPick} options={s.engines.map((e) => ({ value: e.id, label: e.name, note: size(e.bytes) }))} />}
            <p aria-live="polite">{fitted ? `${m.name} is fitted.` : busy ? `${size(m.got!)} of ${size(m.bytes)}. It carries on while you look around.` : `${m.about}.${pick === s.best ? ` The best fit for ${s.device}.` : ''}`}</p>
            {busy && <Bar m={m} />}
            {fitted || busy ? <Button kind="primary" onClick={() => void go(2)}>Continue</Button> : <Button kind="primary" onClick={() => void act('install', { id: m.id })}>Install {m.name}</Button>}
          </div>
        )}
        {step !== 1 && <Button kind="primary" onClick={() => (step === LAST ? finish() : void go(step + 1))}>{step === 0 ? 'Begin' : step === LAST ? 'Open Beats' : 'Continue'}</Button>}
      </div>
      <nav class="o-ticks" aria-label="Steps">
        {Array.from({ length: LAST + 1 }, (_, i) => <button key={i} type="button" aria-label={`Step ${i + 1} of ${LAST + 1}`} aria-current={i === step} data-past={i < step ? 'yes' : 'no'} onClick={() => void go(i)}><i /></button>)}
      </nav>
    </div>
  );
}

/** A real answer if the engine is already in, and an example that says so if it is not. */
function Demo() {
  const [turn, setTurn] = useState<Turn | null>(null);
  const thread = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const now = turn && live.value?.turn === turn.id ? live.value.text : '';
  const text = turn ? turn.answer || now : EXAMPLE;
  useEffect(() => { if (turn) box.current!.scrollTop = 1e6; }, [text]);
  useEffect(() => {
    if (turn && state.value.busy !== turn.id && !turn.answer) void act<Turn[]>('thread', { id: thread.current }).then((t) => t?.length && setTurn(t[t.length - 1]));
  }, [state.value.busy]);
  async function ask(text: string) {
    const r = await act<{ threadId: number; turnId: number }>('send', { text });
    if (!r) return;
    thread.current = r.threadId;
    const t = await act<Turn[]>('thread', { id: r.threadId });
    if (t) setTurn(t[t.length - 1]);
  }
  return (
    <div class="o-demo o-in">
      <div class="o-lens i-glass" ref={box}>
        <article class="i-turn">
          <h2 class="i-ask">{turn?.ask ?? 'Which month uses the most power?'}</h2>
          <p class="i-how">{turn ? (text ? `Answered on ${state.value.device}` : `Thinking on ${state.value.device}`) : 'Example'}</p>
          <Answer text={text} id={0} writing={!!turn && !turn.answer && !!text} />
        </article>
      </div>
      {hasEngine.value && <div class="i-asks">{STARTERS.map((q) => <button key={q} type="button" class="bt-btn bt-btn--secondary is-compact" disabled={state.value.busy !== null} onClick={() => void ask(q)}>{q}</button>)}</div>}
    </div>
  );
}

/** The prompt, writing by itself to show what the marks do. */
function Line() {
  const [canvas, ticks] = useInstrument(grille);
  const words = ['', 'Compare these', 'Compare these /', 'Compare these @'];
  const [n, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => { set((x) => (x + 1) % 4); [0.1, 0.3, 0.6].forEach((x) => ticks.current?.hit(x, 1)); }, 1900);
    return () => clearInterval(t);
  }, []);
  const menu = n === 2 ? [['pencil-simple', '/rewrite', 'Same meaning, better sentence'], ['columns', '/compare', 'Set two files side by side'], ['list-checks', '/plan', 'Turn a goal into steps']] as const
    : n === 3 ? [['file-text', '@Contract reader', 'On device'], ['code', '@Code review', 'On device'], ['globe-simple', '@Web page', 'Goes online']] as const : [];
  return (
    <div class="o-demo o-in o-line" aria-hidden="true">
      <div class="o-float">
        <div class="i-prompt i-glass">
          <canvas ref={canvas} />
          {menu.length > 0 && <div class="i-menu" key={n}>{menu.map(([icon, k, d], i) => <div key={k} class="i-opt" aria-selected={i === 1}><Icon name={icon} size={22} /><span>{k}<small>{d}</small></span></div>)}</div>}
          <ul class="i-tray"><li class="i-file"><i class="i-mini" /><span>Lease 2026.pdf</span></li><li class="i-file"><i class="i-mini" /><span>Lease 2027.pdf</span></li></ul>
          <div class="o-typed">{words[n] || <span>Ask, or drop something in.</span>}<b class="i-caret" /></div>
          <div class="i-tools"><span class="i-ib"><Icon name="plus" size={22} /></span><span class="i-ib">/</span><span class="i-ib"><Icon name="at" size={22} /></span><span class="i-ib i-send" data-on="yes"><Icon name="arrow-up" size={22} /></span></div>
        </div>
      </div>
    </div>
  );
}
