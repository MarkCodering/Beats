// The live agent: listen, understand, answer, speak, and stop at once when interrupted.

import { signal } from '@preact/signals';
import { call, phoneVoice, platform } from './core';
import { hearing } from './files';
import { act, ask, follow, say, state } from './store';

export type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

export const phase = signal<Phase>('idle');
export const panel = signal(false);
export const muted = signal(false);
export const seconds = signal(0);
/** What was said before, and what is being said now. */
export const before = signal('');
export const line = signal('');

/** How loud things are, 0 to 1. Read by the canvases many times a second, so it is not a signal. */
export const loud = { now: 0 };

const RATE = 16000;
const FRAME = 480; // 30 ms
const QUIET_FRAMES = 24;
const MOST = 28 * RATE;

/** Decides when somebody starts and stops talking, from loudness alone. */
export class Gate {
  private floor = 0.006;
  private run = 0;
  private hush = 0;
  private open = false;
  private kept: Float32Array[] = [];
  private size = 0;

  /** Takes 30 ms of sound. Says when speech starts, and hands over all of it when it ends. */
  push(frame: Float32Array, strict: boolean): 'started' | Float32Array | null {
    let sum = 0;
    for (const x of frame) sum += x * x;
    const rms = Math.sqrt(sum / frame.length);
    // While it is speaking itself, some of its own voice comes back through the microphone.
    const bar = Math.max(strict ? 0.045 : 0.012, this.floor * (strict ? 6 : 3));
    const voice = rms > (this.open ? bar * 0.6 : bar);
    if (!voice && !this.open) this.floor = this.floor * 0.97 + rms * 0.03;
    this.kept.push(frame);
    this.size += frame.length;
    if (!this.open) {
      // Keep a little from before the first loud moment, or the first consonant is lost.
      while (this.kept.length > 12) this.size -= this.kept.shift()!.length;
      this.run = voice ? this.run + 1 : 0;
      if (this.run < (strict ? 8 : 4)) return null;
      this.open = true;
      this.hush = 0;
      return 'started';
    }
    this.hush = voice ? 0 : this.hush + 1;
    if (this.hush < QUIET_FRAMES && this.size < MOST) return null;
    const all = new Float32Array(this.size);
    let at = 0;
    for (const k of this.kept) {
      all.set(k, at);
      at += k.length;
    }
    this.reset();
    return all;
  }

  reset() {
    this.kept = [];
    this.size = this.run = this.hush = 0;
    this.open = false;
  }
}

/** Splits off the sentences that are finished, so that speaking can start before the answer ends. */
export function sentences(text: string, final: boolean): [string[], string] {
  const out: string[] = [];
  let rest = text;
  for (;;) {
    const m = rest.match(/^([\s\S]{2,}?(?:[.!?…]+["'”’)]*(?=\s)|[。！？]+[」』”]*|\n+))\s*/);
    if (!m) break;
    out.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  if (final && rest.trim()) {
    out.push(rest.trim());
    rest = '';
  }
  return [out.filter(Boolean), rest];
}

const PITCH = { low: 0.8, mid: 1, bright: 1.2 };

/** Speaks through the device's own voice. */
const mouth = {
  waiting: 0,
  warm() {
    if (platform === 'android') void phoneVoice('warm_up');
    // iOS lets a page speak only after it has done so in answer to a tap.
    else if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  },
  say(plain: string) {
    const pitch = PITCH[state.value.settings.pitch];
    if (platform === 'android') {
      void phoneVoice('speak', { text: plain, pitch });
      return;
    }
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(plain);
    u.pitch = pitch;
    u.lang = tongue(plain);
    // A voice that is not local would send the words to a server.
    const near = speechSynthesis.getVoices().filter((v) => v.localService);
    const v = near.find((v) => v.lang.replace('_', '-') === u.lang) ?? near.find((v) => v.lang.slice(0, 2) === u.lang.slice(0, 2));
    if (v) u.voice = v;
    this.waiting++;
    u.onend = u.onerror = () => (this.waiting = Math.max(0, this.waiting - 1));
    speechSynthesis.speak(u);
  },
  stop() {
    this.waiting = 0;
    if (platform === 'android') void phoneVoice('hush');
    else if ('speechSynthesis' in window) speechSynthesis.cancel();
  },
  async busy() {
    if (platform === 'android') return !!(await phoneVoice<boolean>('speaking'));
    // Some phones never say that a sentence has ended, so its own word is not enough.
    return this.waiting > 0 && (speechSynthesis.speaking || speechSynthesis.pending);
  },
};

function tongue(text: string): string {
  const own = navigator.languages.find((l) => l.startsWith('zh')) ?? 'zh-TW';
  if (/[\u3040-\u30ff]/.test(text)) return 'ja-JP';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko-KR';
  if (/[\u4e00-\u9fff]/.test(text)) return own.length > 2 ? own : 'zh-TW';
  const home = navigator.language;
  return /^(zh|ja|ko)/.test(home) ? 'en-US' : home;
}

let stream: MediaStream | null = null;
let sound: AudioContext | null = null;
let clock = 0;
let turn = 0;
let unfollow = () => {};
const gate = new Gate();
/** Each conversation has a number. Work left over from an earlier one checks it and gives up. */
let session = 0;

export async function begin() {
  if (phase.value !== 'idle') return;
  const mine = ++session;
  phase.value = 'thinking';
  panel.value = true;
  muted.value = false;
  seconds.value = 0;
  before.value = '';
  line.value = 'One moment.';
  mouth.warm();
  // Made before anything is awaited, because it too must follow directly from the tap.
  const ctx = (sound = new AudioContext());
  try {
    if (!navigator.mediaDevices) throw new Error('This device does not let Beats use the microphone.');
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (mine !== session) {
      s.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = s;
    await ctx.resume();
    await ctx.audioWorklet.addModule('/listen.js');
    if (mine !== session) return;
    const node = new AudioWorkletNode(ctx, 'listen', { numberOfOutputs: 0, processorOptions: { rate: RATE, frame: FRAME } });
    node.port.onmessage = (e: MessageEvent<Float32Array>) => hear(e.data);
    ctx.createMediaStreamSource(s).connect(node);
  } catch (e) {
    end();
    say(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Beats needs the microphone to listen. Allow it in your device’s settings, then tap Talk again.' : e);
    return;
  }
  unfollow = follow((n) => {
    if (n.type === 'token' && n.turnId === turn) speak(n.text, false);
    else if (n.type === 'done' && n.turnId === turn) speak('', true);
  });
  clock = window.setInterval(() => seconds.value++, 1000);
  line.value = 'I am listening.';
  phase.value = 'listening';
}

export function end() {
  if (phase.value === 'idle') return;
  session++;
  if (turn) void act('stop');
  turn = 0;
  unfollow();
  clearInterval(clock);
  mouth.stop();
  stream?.getTracks().forEach((t) => t.stop());
  void sound?.close();
  stream = sound = null;
  gate.reset();
  loud.now = 0;
  phase.value = 'idle';
  panel.value = false;
}

export function mute() {
  muted.value = !muted.value;
  stream?.getAudioTracks().forEach((t) => (t.enabled = !muted.value));
  gate.reset();
}

function hear(frame: Float32Array) {
  if (phase.value === 'speaking') {
    // There is no way to measure the device's own voice, so let it move like speech.
    const t = performance.now() / 1000;
    loud.now = 0.5 + 0.4 * Math.sin(t * 9) * Math.sin(t * 3.3);
  } else {
    let top = 0;
    for (const x of frame) top = Math.max(top, Math.abs(x));
    loud.now += (Math.min(1, top * 2.2) - loud.now) * 0.35;
  }
  if (muted.value) return;
  const out = gate.push(frame, phase.value === 'speaking');
  if (out === 'started') {
    if (phase.value !== 'listening') interrupt();
  } else if (out) void understand(out);
}

function interrupt() {
  mouth.stop();
  if (turn) void act('stop');
  turn = 0;
  rest = '';
  phase.value = 'listening';
}

async function understand(pcm: Float32Array) {
  const mine = session;
  phase.value = 'thinking';
  try {
    const { text } = await call<{ text: string }>('hear', { data: hearing(pcm) });
    if (mine !== session) return;
    if (!text) {
      phase.value = 'listening';
      return;
    }
    before.value = line.value === 'I am listening.' ? '' : line.value;
    line.value = text;
    rest = said = '';
    // An answer that was just interrupted needs a moment to let go of the engine.
    for (let i = 0; i < 20 && state.value.busy !== null; i++) await wait(100);
    if (mine !== session) return;
    early = [];
    turn = -1;
    const off = follow((n) => {
      if (n.type === 'token' || n.type === 'done') early.push(n);
    });
    let r;
    try {
      r = await ask({ text, spoken: true });
    } finally {
      off();
    }
    if (mine !== session) return void act('stop');
    turn = r.turnId;
    // The first words can arrive before the number of the turn they belong to.
    for (const n of early) {
      if (n.turnId === turn) speak(n.type === 'token' ? n.text : '', n.type === 'done');
    }
  } catch (e) {
    if (mine !== session) return;
    turn = 0;
    say(e);
    phase.value = 'listening';
  }
}

let early: ({ type: 'token'; turnId: number; text: string } | { type: 'done'; turnId: number })[] = [];
let rest = '';
let said = '';

function speak(text: string, final: boolean) {
  const [ready, left] = sentences(rest + text, final);
  rest = left;
  for (const raw of ready) {
    // An engine told to speak plainly still slips in the odd mark.
    const s = raw.replace(/[*_`#>|]/g, '').trim();
    if (!s) continue;
    if (phase.value !== 'speaking') {
      before.value = line.value;
      said = '';
      phase.value = 'speaking';
      gate.reset();
    }
    said = said ? `${said} ${s}` : s;
    line.value = said;
    mouth.say(s);
  }
  if (final) {
    turn = 0;
    void settle();
  }
}

/** Waits for the voice to finish, then listens again. */
async function settle() {
  const mine = session;
  if (platform === 'android') await wait(500);
  while (phase.value === 'speaking' && mine === session && !turn) {
    if (!(await mouth.busy())) break;
    await wait(150);
  }
  if (mine === session && !turn && (phase.value === 'speaking' || phase.value === 'thinking')) phase.value = 'listening';
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
