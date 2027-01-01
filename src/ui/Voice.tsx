import { useEffect } from 'preact/hooks';
import { act, state } from '../store';
import { before, begin, end, line, loud, mute, muted, panel, phase, seconds, type Phase } from '../voice';
import { Button, Icon, IconButton, useImpeller } from './bits';
import { Bar } from './Install';
import { size } from '../store';

const NAMES: Record<Phase, string> = { idle: 'Talk', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };
const name = () => (phase.value !== 'idle' && muted.value ? 'Muted' : NAMES[phase.value]);
const time = () => `${Math.floor(seconds.value / 60)}:${String(seconds.value % 60).padStart(2, '0')}`;

/** Lets an impeller move with the sound. */
export function usePulse(level: (v: number) => void, on: boolean) {
  useEffect(() => {
    if (!on) return level(0);
    const t = setInterval(() => level(muted.value ? 0 : loud.now), 60);
    return () => clearInterval(t);
  }, [on]);
}

/** The live agent's place in the top right corner of every screen. */
export function VoiceButton() {
  const on = phase.value !== 'idle';
  const [canvas, art] = useImpeller({ mini: true, pose: { s: 0.4, tilt: 0.12, yaw: -0.1, n: 13, light: 2.1, pitch: 1, sweep: 0.9, spin: 0.35 } });
  useEffect(() => art.current?.set({ spin: on ? 2.4 : 0.35 }), [on]);
  usePulse((v) => art.current?.level(v * 0.5), on);
  return (
    <button type="button" class="i-voice i-glass" aria-label={on ? `Live voice agent, ${name()}` : 'Start the live voice agent'} aria-expanded={panel.value} onClick={() => (state.value.ears.installed && !on ? void begin() : (panel.value = !panel.value))}>
      <b>{on ? <><span class="i-dot" />{name()} {time()}</> : 'Talk'}</b>
      <canvas ref={canvas} aria-hidden="true" />
    </button>
  );
}

export function VoicePanel() {
  const on = phase.value !== 'idle';
  const ears = state.value.ears;
  const [canvas, art] = useImpeller({ k: 4, from: { s: 0.05, grow: 0.2 }, pose: { s: 0.36, tilt: 0.32, yaw: -0.22, n: 34, spin: 0.5, shroud: 0, pitch: 0.8 } });
  usePulse((v) => art.current?.level(v), on);
  useEffect(() => art.current?.set({ spin: phase.value === 'thinking' ? 2.2 : 0.5 }), [phase.value]);

  return (
    <section class="i-live i-glass" aria-label="Live voice agent">
      <div class="i-live__top">
        <span class={`bt-tag is-compact ${on ? 'bt-tag--success' : 'bt-tag--secondary'}`}>{on && <span class="i-dot" />}{on ? name() : 'Live voice'}</span>
        {on && <time>{time()}</time>}
        <IconButton icon={on ? 'minus' : 'x'} size={18} label={on ? 'Keep talking in the background' : 'Close'} onClick={() => (panel.value = false)} />
      </div>
      <canvas ref={canvas} aria-hidden="true" />
      {on ? (
        <>
          <div class="i-say" aria-live="polite"><p>{before.value}</p><p>{line.value}</p></div>
          <div class="i-live__end">
            <button type="button" class="bt-btn bt-btn--secondary" aria-pressed={muted.value} onClick={mute}><Icon name={muted.value ? 'microphone-slash' : 'microphone'} size={22} />{muted.value ? 'Unmute' : 'Mute'}</button>
            <Button kind="primary" onClick={end}>End</Button>
          </div>
        </>
      ) : (
        <>
          <div class="i-say"><p>{ears.installed ? 'Interrupt it. Change your mind.' : `One more download, ${size(ears.bytes)}. After that, what you say is understood on ${state.value.device}.`}</p><p>Say it out loud.</p></div>
          {ears.got !== null && <Bar m={ears} />}
          <div class="i-live__end is-one">
            {ears.installed ? <Button kind="primary" onClick={() => void begin()}>Start talking</Button>
              : ears.got === null ? <Button kind="primary" onClick={() => void act('install', { id: 'ears' })}>Install hearing</Button>
              : <Button onClick={() => void act('cancel', { id: 'ears' })}>Pause, {Math.round((ears.got / ears.bytes) * 100)}%</Button>}
          </div>
        </>
      )}
    </section>
  );
}
