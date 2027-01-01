import { useEffect, useRef, useState } from 'preact/hooks';
import { fileUrl } from '../core';
import { addFiles } from '../files';
import { act, go, say, size, state, tray, view } from '../store';
import type { Item } from '../types';
import { Button, Icon, Sure, Tabs } from '../ui/bits';

const KINDS: [string, (i: Item) => boolean][] = [
  ['All', () => true],
  ['Pictures', (i) => i.kind === 'pic'],
  ['Documents', (i) => i.kind === 'doc'],
  ['Code and data', (i) => i.kind === 'data'],
  ['Made here', (i) => i.madeBy === 'impel'],
];

export const Face = ({ i }: { i: Item }) => {
  const [broken, set] = useState(false);
  return i.kind === 'pic' && !broken ? (
    <img src={fileUrl(state.value.vaultDir, i.file)} alt="" loading="lazy" onError={() => set(true)} />
  ) : (
    <span class="i-paper" data-k={i.kind === 'data' ? 'grid' : 'text'}><b>{(i.name.match(/\.(\w{1,5})$/)?.[1] ?? 'File').toUpperCase()}</b></span>
  );
};

export function Vault() {
  const s = state.value;
  const v = view.value;
  const [kind, setKind] = useState(0);
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<number | undefined>(v.at === 'vault' ? v.item : undefined);
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (v.at === 'vault' && v.item) { setKind(0); setFind(''); setOpen(v.item); } }, [v]);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) grid.current?.querySelector('[data-span=big]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open]);
  const shown = s.vault.filter((i) => KINDS[kind][1](i) && i.name.toLowerCase().includes(find.trim().toLowerCase()));

  async function add(list: FileList | null) {
    if (!list?.length) return;
    setAdding(true);
    await addFiles([...list]).catch(say);
    setAdding(false);
  }

  return (
    <div class="i-wrap">
      <div class="i-title">
        <div><h2>Vault.</h2><p>Everything you add and everything Beats draws, kept on {s.device}.</p></div>
        <label class="bt-btn bt-btn--primary i-upload"><Icon name="plus" size={22} />{adding ? 'Adding' : 'Add files'}<input type="file" multiple aria-label="Add files to the Vault" onChange={(e) => { void add(e.currentTarget.files); }} /></label>
      </div>
      {s.vault.length > 0 && (
        <div class="i-tl">
          <Tabs label="Filter the Vault" items={KINDS.map((k) => k[0])} at={kind} pick={setKind} />
          <label class="i-find"><Icon name="magnifying-glass" /><input type="search" placeholder="Search the Vault" aria-label="Search the Vault" value={find} onInput={(e) => setFind(e.currentTarget.value)} /></label>
        </div>
      )}
      <div class="i-grid" ref={grid}>
        {shown.map((i) => {
          const on = i.id === open;
          return (
            <article key={i.id} class="i-tile" data-span={on ? 'big' : 'one'}>
              <button type="button" aria-label={i.name} aria-expanded={on} onClick={() => setOpen(on ? undefined : i.id)}><Face i={i} /></button>
              <div class="i-tag i-glass" data-theme="dark">
                <span>{i.name}</span>
                <small>{i.madeBy === 'impel' ? 'Made by Beats' : 'Added by you'}, {size(i.size)}{i.kind !== 'pic' && !i.readable ? '. No words found in it' : ''}</small>
                {on && (
                  <div>
                    <Button small kind="primary" onClick={() => { tray.value = [i.id]; go({ at: 'chat', thread: null, project: i.projectId }); }}>Use in a chat</Button>
                    {i.threadId && <Button small onClick={() => go({ at: 'chat', thread: i.threadId })}>Open its chat</Button>}
                    <Sure label="Delete" ask="Delete for good?" onSure={() => void act('item_drop', { id: i.id })} />
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {!shown.length && <p class="i-none">{s.vault.length ? 'Nothing here matches.' : 'Nothing here yet. Add a file, or ask Beats to draw something.'}</p>}
    </div>
  );
}
