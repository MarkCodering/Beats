// What the screens show, and the few things they can do to it. The core owns the truth; this is a copy.

import { batch, computed, signal } from '@preact/signals';
import { call, matchWindow, onNews, platform } from './core';
import type { News, State, Turn } from './types';

export type View =
  | { at: 'chat'; thread: number | null; project?: number | null }
  | { at: 'project'; id: number }
  | { at: 'vault'; item?: number }
  | { at: 'schedule' | 'extensions' | 'customise' | 'memory' };

export const state = signal<State>(null!);
export const view = signal<View>({ at: 'chat', thread: null });
export const turns = signal<Turn[]>([]);
/** The answer being written, as far as it has got. */
export const live = signal<{ turn: number; text: string; using: string } | null>(null);
export const question = signal<Extract<News, { type: 'approve' }> | null>(null);
export const problem = signal('');
export const drawer = signal(false);
export const dropped = signal<File[]>([]);
export const slim = signal(false);
try {
  slim.value = localStorage.getItem('sidebar') === 'collapsed';
  slim.subscribe((on) => {
    try { localStorage.setItem('sidebar', on ? 'collapsed' : 'open'); } catch { /* Session only */ }
  });
} catch { /* Storage is optional. */ }
/** Files picked in the Vault for the next question. */
export const tray = signal<number[]>([]);

const wide = signal(innerWidth >= 760);
addEventListener('resize', () => (wide.value = innerWidth >= 760));
export const form = computed(() => (wide.value ? 'desk' : 'phone'));

const night = matchMedia('(prefers-color-scheme: dark)');
const dark = signal(night.matches);
night.addEventListener('change', (e) => (dark.value = e.matches));
export const theme = computed<'light' | 'dark'>(() => {
  const t = state.value?.settings.theme ?? 'system';
  return t === 'system' ? (dark.value ? 'dark' : 'light') : t;
});

export const thread = computed(() => {
  const v = view.value;
  return v.at === 'chat' ? state.value.threads.find((t) => t.id === v.thread) : undefined;
});
export const hasEngine = computed(() => state.value.engines.some((e) => e.installed));

let clearing = 0;
export function say(e: unknown) {
  problem.value = e instanceof Error ? e.message : String(e);
  clearTimeout(clearing);
  clearing = window.setTimeout(() => (problem.value = ''), 7000);
}

/** Does something, and shows the reason if it could not be done. */
export async function act<T = void>(cmd: string, args: object = {}): Promise<T | undefined> {
  try {
    return await call<T>(cmd, args);
  } catch (e) {
    say(e);
    return undefined;
  }
}

let asking: Promise<void> | null = null;
let again = false;
/** Fetches everything afresh. Calls that arrive while one is under way share the next. */
export async function refresh(): Promise<void> {
  if (asking) {
    again = true;
    return asking;
  }
  asking = (async () => {
    do {
      again = false;
      const before = state.value?.settings.theme;
      state.value = await call<State>('state');
      const t = state.value.settings.theme;
      if (t !== before) void matchWindow(t === 'system' ? null : t);
    } while (again);
  })();
  try {
    await asking;
  } finally {
    asking = null;
  }
}

async function reload(id: number) {
  const v = view.value;
  if (v.at !== 'chat' || v.thread !== id) return;
  const t = await call<Turn[]>('thread', { id });
  const now = view.value;
  if (now.at === 'chat' && now.thread === id) turns.value = t;
}

export function go(v: View) {
  batch(() => {
    view.value = v;
    drawer.value = false;
    turns.value = [];
  });
  if (v.at === 'chat' && v.thread) void reload(v.thread).catch(say);
}

export interface Question { text: string; files?: number[]; chips?: string[]; spoken?: boolean }

export async function ask(q: Question): Promise<{ threadId: number; turnId: number }> {
  const v = view.value;
  const chat = v.at === 'chat' ? v : { thread: null, project: null };
  const r = await call<{ threadId: number; turnId: number }>('send', { threadId: chat.thread, projectId: chat.project ?? null, ...q });
  await refresh();
  if (chat.thread === r.threadId) await reload(r.threadId);
  else go({ at: 'chat', thread: r.threadId });
  return r;
}

export async function askAgain(turn: number, threadId: number) {
  if (await act('again', { id: turn })) await reload(threadId);
}

type Ear = (n: News) => void;
const ears = new Set<Ear>();
/** Lets something other than the screens follow the news. Returns the way to stop. */
export function follow(e: Ear) {
  ears.add(e);
  return () => void ears.delete(e);
}

function hear(n: News) {
  switch (n.type) {
    case 'changed':
      void refresh().catch(say);
      break;
    case 'token': {
      const l = live.value;
      live.value = { turn: n.turnId, text: (l?.turn === n.turnId ? l.text : '') + n.text, using: '' };
      break;
    }
    case 'answer':
      live.value = { turn: n.turnId, text: n.text, using: '' };
      break;
    case 'using':
      live.value = { turn: n.turnId, text: live.value?.turn === n.turnId ? live.value.text : '', using: n.name };
      break;
    case 'approve':
      question.value = n;
      break;
    case 'approved':
      if (question.value?.id === n.id) question.value = null;
      break;
    case 'done':
      question.value = null;
      // Keep the live text on screen until the saved answer has replaced it.
      void reload(n.threadId)
        .catch(say)
        .finally(() => {
          if (live.value?.turn === n.turnId) live.value = null;
        });
      break;
    case 'learned':
      void reload(n.threadId).catch(say);
      break;
    case 'download': {
      const s = state.value;
      if (!s) break;
      const put = <M extends { id: string; got: number | null }>(m: M) => (m.id === n.id ? { ...m, got: n.got } : m);
      state.value = { ...s, engines: s.engines.map(put), ears: put(s.ears) };
      break;
    }
    case 'downloaded':
      if (n.error) say(n.error);
      break;
  }
  ears.forEach((e) => e(n));
}

export async function open() {
  await onNews(hear);
  await refresh();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void act('wake');
    // iOS ends an app that uses the graphics chip from the background.
    else if (platform === 'ios' && state.value.busy) void act('stop');
  });
  void act('wake');
}

export const size = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}\u00a0GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)}\u00a0MB` : `${Math.max(1, Math.round(bytes / 1e3))}\u00a0KB`;
