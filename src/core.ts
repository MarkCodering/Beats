// The way to the Rust core: Tauri's own bridge in the app, a local server during development.

import type { News } from './types';

const inApp = '__TAURI_INTERNALS__' in window;
const DEV = `http://127.0.0.1:${Number(import.meta.env.VITE_CORE_PORT) || 4517}`;

/** Asks the core to do something. A refusal comes back as an Error whose message can be shown as it is. */
export async function call<T = void>(cmd: string, args: object = {}): Promise<T> {
  if (inApp) {
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      return await invoke<T>('call', { cmd, args });
    } catch (e) {
      throw new Error(String(e));
    }
  }
  const r = await fetch(`${DEV}/call/${cmd}`, { method: 'POST', body: JSON.stringify(args) });
  const body = await r.json();
  if (!r.ok) throw new Error(body);
  return body;
}

export async function onNews(tell: (n: News) => void) {
  if (inApp) {
    const { listen } = await import('@tauri-apps/api/event');
    await listen<News>('news', (e) => tell(e.payload));
  } else {
    await new Promise<void>((ready) => {
      const s = new EventSource(`${DEV}/news`);
      s.onopen = () => ready();
      s.onmessage = (e) => tell(JSON.parse(e.data));
    });
  }
}

let toUrl = (path: string) => `${DEV}/vault/${path.split(/[\\/]/).pop()}`;
/** Must finish before anything from the Vault is shown. */
export async function start() {
  if (inApp) toUrl = (await import('@tauri-apps/api/core')).convertFileSrc;
}

/** An address the page can show a Vault file from. */
export const fileUrl = (dir: string, file: string) => toUrl(`${dir}/${file}`);

/** Opens a link in the browser or mail app. The app itself never leaves its own page. */
export async function openLink(url: string) {
  if (!/^(https:\/\/|mailto:)/i.test(url)) return;
  if (inApp) await (await import('@tauri-apps/plugin-opener')).openUrl(url);
  else window.open(url, '_blank', 'noopener');
}

/** The commands in src-tauri/src/voice.rs. */
export async function phoneVoice<T = void>(cmd: 'warm_up' | 'speak' | 'hush' | 'speaking', args: object = {}): Promise<T | undefined> {
  if (!inApp) return undefined;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, { ...args });
}

/** Android's back gesture. */
export async function onBack(back: () => boolean) {
  if (!inApp || platform !== 'android') return;
  const { onBackButtonPress, exit } = await import('@tauri-apps/api/app');
  await onBackButtonPress(() => {
    if (!back()) void exit(0);
  });
}

export async function matchWindow(theme: 'light' | 'dark' | null) {
  if (!inApp || platform === 'ios' || platform === 'android') return;
  await (await import('@tauri-apps/api/window')).getCurrentWindow().setTheme(theme);
}

export type Platform = 'ios' | 'android' | 'macos' | 'windows' | 'linux';

function detect(): Platform {
  const asked = import.meta.env.DEV && new URLSearchParams(location.search).get('plat');
  if (asked) return asked as Platform;
  const ua = navigator.userAgent;
  if (/Android/.test(ua)) return 'android';
  // An iPad calls itself a Mac, but a Mac has no touch screen.
  if (/iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return /Mac/.test(ua) ? 'macos' : /Windows/.test(ua) ? 'windows' : 'linux';
}
export const platform = detect();
export const mobile = platform === 'ios' || platform === 'android';
export { inApp };
