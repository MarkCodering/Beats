import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { grille } from '../art/ticks';
import { clamp } from '../art/surface';
import { addFiles } from '../files';
import { act, ask, form, go, hasEngine, live, say, size, state, tray } from '../store';
import type { FileRef } from '../types';
import { Icon, IconButton, useInstrument } from './bits';
import { Install } from './Install';
import { FileChip } from './Thread';
import type { IconName } from './icons';

interface Option { key: string; about: string; icon: IconName; note?: string; net?: boolean }

const COMMANDS: Option[] = [
  { key: 'summarise', about: 'Shorten what is attached, or this chat', icon: 'text-align-left' },
  { key: 'rewrite', about: 'Same meaning, better sentence', icon: 'pencil-simple' },
  { key: 'compare', about: 'Set two files side by side', icon: 'columns' },
  { key: 'plan', about: 'Turn a goal into steps', icon: 'list-checks' },
  { key: 'translate', about: 'Into another language', icon: 'translate' },
  { key: 'remember', about: 'Keep this for later', icon: 'bookmark-simple' },
];

const LOOK: Record<string, IconName> = { contract: 'file-text', review: 'code', plain: 'text-align-left', notes: 'list-checks', vault: 'hard-drives', calculator: 'calculator', schedule: 'clock-countdown', web: 'globe-simple' };
export const iconOf = (e: { key: string; kind: string }): IconName => LOOK[e.key] ?? (e.kind === 'mcp' ? 'plugs' : 'puzzle-piece');
export const isOnline = (e: { key: string; body: string }) => e.key === 'web' || e.body.startsWith('https://');

function extensions(): Option[] {
  return state.value.extensions
    .filter((e) => e.enabled)
    .map((e) => ({ key: e.name, about: { skill: 'Skill', mcp: 'MCP server', plugin: 'Plugin' }[e.kind], icon: iconOf(e), note: isOnline(e) ? 'Goes online' : 'On device', net: isOnline(e) }));
}

/** The `/` or `@` word being typed at the end of the text, if there is one. */
export function typing(text: string): { mark: '/' | '@'; word: string } | null {
  const m = text.match(/(?:^|\s)([/@])([^\s/@][^/@\n]{0,20})?$/);
  return m ? { mark: m[1] as '/' | '@', word: (m[2] ?? '').toLowerCase() } : null;
}

export function Prompt({ asks }: { asks?: string[] }) {
  const [text, setText] = useState('');
  const [chips, setChips] = useState<Option[]>([]);
  const [files, setFiles] = useState<FileRef[]>([]);
  const [menu, setMenu] = useState<'' | 'mark' | 'plus' | 'engine'>('');
  const [at, setAt] = useState(0);
  const [adding, setAdding] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [canvas, ticks] = useInstrument(grille);
  const s = state.value;
  const busy = s.busy !== null;

  const found = menu === 'mark' ? typing(text) : null;
  const options = found ? (found.mark === '/' ? COMMANDS : extensions()).filter((o) => o.key.toLowerCase().startsWith(found.word) || (found.word.length > 1 && o.key.toLowerCase().includes(found.word))) : [];
  const sel = clamp(at, 0, Math.max(0, options.length - 1));
  const engine = s.engines.find((e) => e.id === s.settings.engine) ?? s.engines.find((e) => e.installed);
  const ready = !!(text.trim() || files.length || chips.length);

  useEffect(() => ticks.current?.flow(busy), [busy]);
  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = 'auto';
    el.style.height = `${Math.min(168, el.scrollHeight)}px`;
  }, [text]);
  useEffect(() => {
    if (!tray.value.length) return;
    const picked = tray.value.flatMap((id) => s.vault.find((v) => v.id === id) ?? []);
    tray.value = [];
    setFiles((f) => [...f, ...picked.filter((p) => !f.some((x) => x.id === p.id))]);
    if (form.value === 'desk') input.current?.focus();
  }, [tray.value]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => !box.current!.contains(e.target as Node) && setMenu('');
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [menu]);
  useEffect(() => {
    const drop = (e: Event) => void add((e as CustomEvent<File[]>).detail);
    addEventListener('impel:files', drop);
    return () => removeEventListener('impel:files', drop);
  }, []);

  async function add(list: Iterable<File>) {
    const all = [...list];
    if (!all.length) return;
    setMenu('');
    setAdding((n) => n + all.length);
    [0.1, 0.3, 0.5, 0.7, 0.9].forEach((x) => ticks.current?.hit(x, 1));
    const got = await addFiles(all);
    setAdding((n) => n - all.length);
    setFiles((f) => [...f, ...got]);
  }

  function type(v: string) {
    setText(v);
    setMenu(typing(v) ? 'mark' : '');
    setAt(0);
    const w = input.current!.clientWidth || 600;
    ticks.current?.hit(((44 + (v.split('\n').pop()!.length * 7.4)) % w) / (w + 40), 1);
  }

  function mark(m: '/' | '@') {
    const base = text.replace(/(^|\s)[/@][^/@\n]*$/, '$1');
    setText(base + (base && !/\s$/.test(base) ? ' ' : '') + m);
    setMenu('mark');
    setAt(0);
    input.current!.focus();
    ticks.current?.hit(0.1, 1);
  }

  function pick(o: Option) {
    const m = found!.mark;
    setText(text.replace(/(^|\s)[/@][^/@\n]*$/, '$1'));
    setChips((c) => (c.some((x) => x.key === m + o.key) ? c : [...c, { ...o, key: m + o.key }]));
    setMenu('');
    input.current!.focus();
  }

  async function send(what = text) {
    if (busy) return void act('stop');
    if (!(what.trim() || files.length || chips.length) || adding) return;
    const was = { text, chips, files };
    setText('');
    setChips([]);
    setFiles([]);
    setMenu('');
    live.value = null;
    // Put the keyboard away on a phone, so that the answer has the screen.
    if (form.value === 'phone') input.current!.blur();
    try {
      await ask({ text: what, files: files.map((f) => f.id), chips: chips.map((c) => c.key) });
    } catch (e) {
      say(e);
      setText(was.text || what);
      setChips(was.chips);
      setFiles(was.files);
    }
  }

  function key(e: KeyboardEvent) {
    // Enter while composing Chinese, Japanese or Korean only finishes the word.
    if (e.isComposing || e.keyCode === 229) return;
    if (options.length) {
      const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (by) {
        e.preventDefault();
        return setAt((sel + by + options.length) % options.length);
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return pick(options[sel]);
      }
    }
    if (e.key === 'Escape') return setMenu('');
    if (e.key === 'Backspace' && !text && chips.length) return setChips(chips.slice(0, -1));
    // On a phone, return starts a new line and the arrow sends.
    if (e.key === 'Enter' && !e.shiftKey && form.value === 'desk') {
      e.preventDefault();
      if (!busy) void send();
    }
  }

  const file = (label: string, icon: IconName, accept?: string, camera?: boolean) => (
    <label class="i-opt">
      <Icon name={icon} size={22} />
      <span>{label}</span>
      <input type="file" multiple={!camera} accept={accept} capture={camera ? 'environment' : undefined} aria-label={label} onChange={(e) => { void add(e.currentTarget.files ?? []); e.currentTarget.value = ''; }} />
    </label>
  );

  return (
    <>
      {!hasEngine.value && <Install />}
      {asks && hasEngine.value && !menu && !chips.length && !files.length && !text && (
        <div class="i-asks">{asks.map((q) => <button key={q} type="button" class="bt-btn bt-btn--secondary is-compact" onClick={() => void send(q)}>{q}</button>)}</div>
      )}
      <div class="i-prompt i-glass" ref={box}>
        <canvas ref={canvas} aria-hidden="true" />
        {options.length > 0 && (
          <div class="i-menu" role="listbox" id="i-menu" aria-label={found!.mark === '/' ? 'Commands' : 'Skills and plugins'}>
            <p>{found!.mark === '/' ? 'Commands' : 'Skills and plugins'}</p>
            {options.map((o, i) => (
              <button key={o.key} id={`i-opt-${i}`} type="button" class="i-opt" role="option" aria-selected={i === sel} onClick={() => pick(o)} onMouseEnter={() => setAt(i)}>
                <Icon name={o.icon} size={22} />
                <span>{found!.mark + o.key}<small>{o.about}</small></span>
                {o.note && <small data-net={o.net}>{o.note}</small>}
              </button>
            ))}
          </div>
        )}
        {menu === 'plus' && (
          <div class="i-menu is-l">
            {file('Files', 'file-text')}
            {file('Photos', 'image', 'image/*')}
            {s.phone && file('Camera', 'camera', 'image/*', true)}
            <button type="button" class="i-opt" onClick={() => go({ at: 'vault' })}><Icon name="hard-drives" size={22} /><span>From the Vault</span></button>
          </div>
        )}
        {menu === 'engine' && (
          <div class="i-menu is-r">
            <p>Engine</p>
            {s.engines.map((m) => (
              <button key={m.id} type="button" class="i-opt" aria-pressed={m.id === engine?.id} onClick={() => { setMenu(''); m.installed ? void act('settings', { engine: m.id }) : go({ at: 'customise' }); }}>
                <span>{m.name}<small>{m.about}</small></span>
                <small>{m.installed ? size(m.bytes) : 'Not installed'}</small>
              </button>
            ))}
          </div>
        )}
        {(chips.length > 0 || files.length > 0 || adding > 0) && (
          <ul class="i-tray">
            {chips.map((c) => (
              <li key={c.key} class="i-chip" data-net={c.net}>
                {c.key}
                <button type="button" class="i-ib" aria-label={`Remove ${c.key}`} onClick={() => setChips(chips.filter((x) => x !== c))}><Icon name="x" size={14} /></button>
              </li>
            ))}
            {files.map((f) => <FileChip key={f.id} f={f} off={() => setFiles(files.filter((x) => x !== f))} />)}
            {adding > 0 && <li class="i-file" role="status"><i class="i-mini" aria-hidden="true" /><span>Adding {adding === 1 ? 'a file' : `${adding} files`}</span></li>}
          </ul>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          placeholder="Ask, or drop something in."
          aria-label="Message Impel"
          aria-controls={options.length ? 'i-menu' : undefined}
          aria-activedescendant={options.length ? `i-opt-${sel}` : undefined}
          enterkeyhint="enter"
          onInput={(e) => type(e.currentTarget.value)}
          onKeyDown={key}
          onPaste={(e) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.length) { e.preventDefault(); void add(f); } }}
        />
        <div class="i-tools">
          <IconButton icon="plus" size={22} label="Attach files or photos" expanded={menu === 'plus'} onClick={() => setMenu(menu === 'plus' ? '' : 'plus')} />
          <button type="button" class="i-ib" aria-label="Commands" onClick={() => mark('/')}>/</button>
          <IconButton icon="at" size={22} label="Skills and plugins" onClick={() => mark('@')} />
          {engine && (
            <button type="button" class="i-model" aria-expanded={menu === 'engine'} aria-label={`Engine: ${engine.name}`} onClick={() => setMenu(menu === 'engine' ? '' : 'engine')}>
              {engine.name}<Icon name="caret-down" size={14} />
            </button>
          )}
          <button type="button" class="i-ib i-send" data-on={busy || (ready && !adding) ? 'yes' : 'no'} aria-label={busy ? 'Stop' : 'Send'} onClick={() => void send()}>
            <Icon name={busy ? 'stop' : 'arrow-up'} size={22} />
          </button>
        </div>
      </div>
    </>
  );
}
