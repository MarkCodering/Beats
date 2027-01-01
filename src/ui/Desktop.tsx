import { useEffect, useRef, useState } from 'preact/hooks';
import { platform } from '../core';
import { destinations } from '../search';
import { drawer, form, go, slim, state, type View } from '../store';
import { panel } from '../voice';
import { Icon, IconButton } from './bits';

function jump(to: View) {
  panel.value = false;
  go(to);
  if (to.at === 'chat') requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.i-prompt textarea')?.focus());
}

export function Desktop() {
  const [open, setOpen] = useState(false);
  const mac = platform === 'macos';
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.repeat) return;
      if (e.key === 'Escape' && !open && !document.querySelector('.i-menu')) {
        if (panel.value) panel.value = false;
        else drawer.value = false;
        return;
      }
      if (!(mac ? e.metaKey : e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'k' && !e.shiftKey) setOpen(!open);
      else if (open) return;
      else if (k === 'o' && e.shiftKey) jump({ at: 'chat', thread: null });
      else if (k === ',' && !e.shiftKey) jump({ at: 'customise' });
      else if (k === 's' && e.shiftKey) {
        if (form.value === 'phone') drawer.value = !drawer.value;
        else slim.value = !slim.value;
      } else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, mac]);

  return (
    <>
      <button type="button" class="i-search" aria-haspopup="dialog" aria-label="Search Beats" onClick={() => setOpen(true)}>
        <Icon name="magnifying-glass" size={18} /><span>Search</span><kbd>{mac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      {open && <Search close={() => setOpen(false)} />}
    </>
  );
}

function Search({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const results = destinations(state.value, query);
  const selected = Math.min(index, results.length - 1);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, query]);
  const choose = (to: View) => {
    dialog.current?.close();
    jump(to);
  };
  return (
    <dialog class="i-switcher" ref={dialog} aria-label="Search Beats" onClose={close}
      onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
      <div>
        <header>
          <Icon name="magnifying-glass" />
          <input role="combobox" aria-label="Search chats, projects, files and pages" placeholder="Search chats, projects, files and pages"
            aria-expanded="true" aria-controls="results" aria-activedescendant={selected >= 0 ? 'dest-' + selected : undefined}
            value={query} onInput={(e) => { setQuery(e.currentTarget.value); setIndex(0); }}
            onKeyDown={(e) => {
              if (e.isComposing || !results.length) return;
              if (e.key === 'Enter') choose(results[selected].view);
              else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((selected + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
              }
            }} />
          <IconButton icon="x" label="Close search" onClick={() => dialog.current?.close()} />
        </header>
        <ul role="listbox" id="results" aria-label="Results">
          {results.map((r, i) => (
            <li role="option" id={'dest-' + i} key={i} aria-selected={selected === i} onClick={() => choose(r.view)}>
              <span>{r.name}</span><small>{r.group}</small>
            </li>
          ))}
        </ul>
        {!results.length && <p role="status">No matches found.</p>}
      </div>
    </dialog>
  );
}
