import { useEffect, useRef } from 'preact/hooks';
import { act, go, state } from '../store';
import type { Project as P } from '../types';
import { Icon, Sure, Switch, useDraft } from '../ui/bits';
import { Face } from './Vault';

export function Project({ p }: { p: P }) {
  const s = state.value;
  const now = useRef(p);
  now.current = p;
  const save = (patch: Partial<P>) => void act('project_save', { ...now.current, ...patch });
  const name = useDraft(p.name, (v) => save({ name: v }));
  const words = useDraft(p.instructions, (v) => save({ instructions: v }));
  const field = useRef<HTMLInputElement>(null);
  const chats = s.threads.filter((t) => t.projectId === p.id);
  const files = s.vault.filter((i) => i.projectId === p.id);
  useEffect(() => { if (p.name === 'New project') field.current?.select(); }, []);

  return (
    <div class="i-wrap">
      <div class="i-title">
        <div class="i-grow"><input ref={field} class="i-pname" type="text" aria-label="Project name" maxLength={60} {...name} /></div>
        <button type="button" class="bt-btn bt-btn--primary" onClick={() => go({ at: 'chat', thread: null, project: p.id })}><Icon name="plus" size={22} />New chat here</button>
      </div>
      <div class="i-two">
        <div>
          <ul class="i-rows">
            {chats.map((t) => <li key={t.id}><button type="button" class="i-pick" onClick={() => go({ at: 'chat', thread: t.id })}><h3>{t.title}</h3><span>{t.last}</span><p>{t.turns} {t.turns === 1 ? 'question' : 'questions'}</p></button></li>)}
          </ul>
          {!chats.length && <p class="i-none">No chats yet. Start one here, or move one in from its menu.</p>}
        </div>
        <div class="i-secs">
          <section class="i-sec">
            <label><span class="i-h">What every chat here should know</span><textarea class="i-area" placeholder="The flat I rent. Amounts in pounds." {...words} /></label>
            <Switch stretch label="Keep its memory separate" on={p.ownMemory} set={(ownMemory) => save({ ownMemory })} />
          </section>
          {files.length > 0 && (
            <section class="i-sec">
              <h3 class="i-h">Files</h3>
              <div class="i-grid is-two">
                {files.slice(0, 6).map((i) => <article key={i.id} class="i-tile"><button type="button" aria-label={i.name} onClick={() => go({ at: 'vault', item: i.id })}><Face i={i} /></button><div class="i-tag i-glass" data-theme="dark"><span>{i.name}</span></div></article>)}
              </div>
            </section>
          )}
          <div><Sure label="Delete project" ask="Delete it? Its chats stay." onSure={() => void act('project_drop', { id: p.id }).then(() => go({ at: 'chat', thread: null }))} /></div>
        </div>
      </div>
    </div>
  );
}
