import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { fileUrl } from '../core';
import { act, askAgain, go, live, question, size, state, turns } from '../store';
import type { FileRef, Thread as Chat, Turn } from '../types';
import { Answer, CopyButton } from './Answer';
import { Button, Icon } from './bits';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function FileChip({ f, off }: { f: FileRef; off?: () => void }) {
  const it = state.value.vault.find((v) => v.id === f.id);
  return (
    <li class="i-file">
      {f.kind === 'pic' && it ? <img src={fileUrl(state.value.vaultDir, it.file)} alt="" /> : <i class="i-mini" aria-hidden="true" />}
      <span>{f.name} <small>{size(f.size)}</small></span>
      {off && <button type="button" class="i-ib" aria-label={`Remove ${f.name}`} onClick={off}><Icon name="x" size={14} /></button>}
    </li>
  );
}

export function Thread({ chat }: { chat: Chat }) {
  const box = useRef<HTMLDivElement>(null);
  const end = useRef(true);
  const list = turns.value;
  const text = live.value?.text;
  const asked = question.value?.id;

  // Follow the answer down the page, unless the person has scrolled up to read something.
  const count = useRef(0);
  useLayoutEffect(() => {
    const b = box.current!;
    // A new question always comes into view, wherever the page was.
    if (list.length > count.current) end.current = true;
    count.current = list.length;
    if (end.current) b.scrollTop = b.scrollHeight;
  }, [text, list, asked]);
  useEffect(() => {
    end.current = true;
    const b = box.current!;
    const resized = new ResizeObserver(() => end.current && (b.scrollTop = b.scrollHeight));
    // The answer grows, and the space for it shrinks when the prompt does.
    resized.observe(b);
    resized.observe(b.firstElementChild!);
    return () => resized.disconnect();
  }, [chat.id]);

  return (
    <div class="i-scroll" ref={box} onScroll={(e) => { const b = e.currentTarget; end.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }}>
      <div class="i-col">
        {list.map((t, i) => <One key={t.id} t={t} chat={chat} last={i === list.length - 1} />)}
      </div>
    </div>
  );
}

export function One({ t, chat, last }: { t: Turn; chat: Chat; last: boolean }) {
  const [open, set] = useState(false);
  const now = live.value?.turn === t.id ? live.value : null;
  const writing = t.status === 'writing';
  const text = writing || (now && !t.answer) ? (now?.text ?? '') : t.answer;
  const { trace: r } = t;
  const used = [
    r.memories.length && plural(r.memories.length, 'memory', 'memories'),
    r.sources.length && plural(r.sources.length, 'source', 'sources'),
    ...r.tools,
  ].filter(Boolean) as string[];
  const how = `${t.status === 'stopped' ? 'Stopped after' : 'Took'} ${Math.max(1, Math.round(r.ms / 1000))} s${used.length ? `, used ${used.join(', ')}` : ''}`;
  const more = r.memories.length + r.sources.length > 0;
  const q = question.value;

  return (
    <article class="i-turn">
      {t.ask && <h2 class="i-ask" data-long={t.ask.length > 180}>{t.ask}</h2>}
      {t.files.length > 0 && <ul class="i-tray">{t.files.map((f) => <FileChip key={f.id} f={f} />)}</ul>}
      {t.chips.length > 0 && <ul class="i-tray">{t.chips.map((c) => <li key={c} class="i-chip is-flat">{c}</li>)}</ul>}
      {writing ? (
        (!text || now?.using) && <p class="i-how" role="status">{now?.using ? `Using ${now.using}` : `Thinking on ${state.value.device}`}</p>
      ) : r.ms > 0 && (
        <button type="button" class="i-how" aria-expanded={open} disabled={!more} onClick={() => set(!open)}>
          {how}
          {more && <Icon name="caret-down" size={14} />}
        </button>
      )}
      {open && more && (
        <ul class="i-trace i-in">
          {r.memories.map((m) => <li key={m}><Icon name="bookmark-simple" size={18} />{m}</li>)}
          {r.sources.map((s) => <li key={s}><Icon name={s.startsWith('http') ? 'globe-simple' : 'file-text'} size={18} />{s}</li>)}
        </ul>
      )}
      {r.notes.map((n) => <p key={n} class="i-note" role={t.status === 'failed' ? 'alert' : undefined}><Icon name="warning" size={18} />{n}</p>)}
      <Answer text={text} id={t.id} writing={writing && !!text} />
      {q?.turnId === t.id && (
        <section class="i-box i-yes i-in" role="alertdialog" aria-label={q.title}>
          <h3>{q.title}{q.net && <span class="bt-tag bt-tag--warning is-compact"><Icon name="globe-simple" size={16} />Goes online</span>}</h3>
          <pre>{q.detail}</pre>
          <div>
            <Button small onClick={() => void act('approve', { id: q.id, yes: false })}>No</Button>
            <Button small kind="primary" onClick={() => void act('approve', { id: q.id, yes: true })}>Allow once</Button>
          </div>
        </section>
      )}
      {!writing && (
        <div class="i-acts">
          {t.answer && <CopyButton text={() => t.answer} />}
          {last && !t.chips.includes('/remember') && (
            <button type="button" class="i-act" disabled={state.value.busy !== null} onClick={() => void askAgain(t.id, chat.id)}><Icon name="arrow-clockwise" size={18} />Try again</button>
          )}
        </div>
      )}
      {r.learned && state.value.memories.some((m) => m.id === r.learned!.id) && (
        <p class="i-learn">
          <Icon name="bookmark-simple" size={18} />
          <span>Remembered: {r.learned.text}</span>
          <button type="button" onClick={() => void act('memory_drop', { id: r.learned!.id })}>Undo</button>
          <button type="button" onClick={() => go({ at: 'memory' })}>See all</button>
        </p>
      )}
    </article>
  );
}
