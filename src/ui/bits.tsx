// The Beats components these screens use, and the hooks that put a canvas instrument on the page.

import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { impeller, type Impeller, type ImpellerOptions } from '../art/impeller';
import type { Theme } from '../art/surface';
import { theme } from '../store';
import { icons, type IconName } from './icons';

export const Icon = ({ name, size = 20 }: { name: IconName; size?: number }) => (
  <svg viewBox="0 0 256 256" width={size} height={size} fill="currentColor" aria-hidden="true">
    <path d={icons[name]} />
  </svg>
);

/** A round button with a picture on it, so it always needs a name. */
export const IconButton = (p: { icon: IconName; label: string; size?: number; class?: string; onClick: () => void; expanded?: boolean }) => (
  <button type="button" class={`i-ib ${p.class ?? ''}`} aria-label={p.label} aria-expanded={p.expanded} onClick={p.onClick}>
    <Icon name={p.icon} size={p.size ?? 20} />
  </button>
);

export const Button = (p: { kind?: 'primary' | 'secondary'; small?: boolean; submit?: boolean; disabled?: boolean; onClick?: () => void; children: ComponentChildren }) => (
  <button type={p.submit ? 'submit' : 'button'} class={`bt-btn bt-btn--${p.kind ?? 'secondary'} ${p.small ? 'is-compact' : ''}`} disabled={p.disabled} onClick={p.onClick}>
    {p.children}
  </button>
);

/** For what cannot be undone: the first tap asks, the second does it. */
export function Sure(p: { label: string; ask: string; icon?: IconName; plain?: boolean; onSure: () => void }) {
  const [armed, arm] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => arm(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" class={p.plain ? 'i-act' : 'bt-btn bt-btn--secondary is-compact'} data-armed={armed} onClick={() => (armed ? p.onSure() : arm(true))}>
      {p.icon && <Icon name={p.icon} size={18} />}
      <span aria-live="polite">{armed ? p.ask : p.label}</span>
    </button>
  );
}

export function Switch(p: { label: string; on: boolean; hide?: boolean; stretch?: boolean; set: (on: boolean) => void }) {
  return (
    <div class={`bt-switch ${p.stretch ? 'is-stretch' : ''}`}>
      <button type="button" role="switch" aria-checked={p.on} aria-label={p.label} onClick={() => p.set(!p.on)}>
        <span />
      </button>
      {!p.hide && <span aria-hidden="true">{p.label}</span>}
    </div>
  );
}

export function Tabs(p: { label: string; items: string[]; at: number; pick: (i: number) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    const to = (p.at + by + p.items.length) % p.items.length;
    p.pick(to);
    (row.current?.children[to] as HTMLElement).focus();
  };
  return (
    <div class="bt-tabs">
      <div class="bt-tabs__rail is-compact" role="tablist" aria-label={p.label} ref={row} onKeyDown={move}>
        {p.items.map((t, i) => (
          <button key={t} type="button" role="tab" class="bt-tabs__tab" aria-selected={i === p.at} tabIndex={i === p.at ? 0 : -1} onClick={() => p.pick(i)}>
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

let groups = 0;
export function Choice<T extends string>(p: { label: string; hide?: boolean; options: { value: T; label: string; note?: string }[]; value: T | ''; set: (v: T) => void }) {
  const [name] = useState(() => `choice-${++groups}`);
  return (
    <fieldset class="bt-seg">
      <legend class={p.hide ? 'bt-sr' : 'bt-label'}>{p.label}</legend>
      <div class="bt-seg__grid" style={{ gridTemplateColumns: `repeat(${p.options.length}, minmax(0, 1fr))` }}>
        {p.options.map((o) => (
          <label key={o.value} class={`bt-seg__item ${o.value === p.value ? 'is-on' : ''}`}>
            <input class="bt-sr" type="radio" name={name} checked={o.value === p.value} onChange={() => p.set(o.value)} />
            <span>{o.label}</span>
            {o.note && <span class="bt-seg__cap">{o.note}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type Instrument = { theme: (t: Theme) => void; stop: () => void };

/** Gives a canvas its instrument for as long as it is on the page, and keeps its colours right. */
export function useInstrument<I extends Instrument>(make: (cv: HTMLCanvasElement, t: Theme) => I): [RefObject<HTMLCanvasElement | null>, RefObject<I | null>] {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tool = useRef<I | null>(null);
  useEffect(() => {
    tool.current = make(canvas.current!, theme.value);
    const off = theme.subscribe((t) => tool.current?.theme(t));
    return () => {
      off();
      tool.current?.stop();
      tool.current = null;
    };
  }, []);
  return [canvas, tool];
}

export function useImpeller(o: Omit<ImpellerOptions, 'theme'>): [RefObject<HTMLCanvasElement | null>, RefObject<Impeller | null>] {
  return useInstrument((cv, theme) => impeller(cv, { ...o, theme }));
}

/** Text that is saved when you stop typing or leave, not at every letter. */
export function useDraft(value: string, save: (v: string) => void) {
  const [text, set] = useState(value);
  const saved = useRef(value);
  const timer = useRef(0);
  const now = useRef(text);
  now.current = text;
  const flush = () => {
    clearTimeout(timer.current);
    if (now.current !== saved.current) {
      saved.current = now.current;
      save(now.current);
    }
  };
  useEffect(() => flush, []);
  return {
    value: text,
    onInput: (e: Event) => {
      now.current = (e.currentTarget as HTMLInputElement | HTMLTextAreaElement).value;
      set(now.current);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 600);
    },
    onBlur: flush,
  };
}
