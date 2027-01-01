import { useState } from 'preact/hooks';
import { act, state } from '../store';
import type { Extension } from '../types';
import { Button, Icon, Sure, Switch, Tabs } from '../ui/bits';
import { iconOf, isOnline } from '../ui/Prompt';

const TABS = [
  { kind: 'skill', name: 'Skills', lead: 'A skill is a way of working. Type @ in a chat to use one.' },
  { kind: 'mcp', name: 'MCP servers', lead: 'Connect tools that speak the Model Context Protocol. Add one with @, and Beats asks before each use.' },
  { kind: 'plugin', name: 'Plugins', lead: 'What Beats can do besides write.' },
] as const;

export function Extensions() {
  const s = state.value;
  const [at, setAt] = useState(0);
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const tab = TABS[at];
  const list = s.extensions.filter((e) => e.kind === tab.kind);
  const mcp = tab.kind === 'mcp';

  async function add(e: Event) {
    e.preventDefault();
    if (await act('extension_add', { kind: tab.kind, name, body })) {
      setName('');
      setBody('');
    }
  }

  return (
    <div class="i-wrap">
      <div class="i-title"><div><h2>Extensions.</h2><p>{tab.lead}</p></div></div>
      <Tabs label="Kind of extension" items={TABS.map((t) => t.name)} at={at} pick={(i) => { setAt(i); setName(''); setBody(''); }} />
      {list.length > 0 && <ul class="i-rows is-keep">{list.map((e) => <Row key={e.id} e={e} />)}</ul>}
      {mcp && !list.length && <p class="i-none">No servers yet.{s.phone ? ' A phone can reach servers with an https address.' : ''}</p>}
      {tab.kind !== 'plugin' && (
        <form class="i-sentence is-form" onSubmit={(e) => void add(e)}>
          <h3>{mcp ? 'Connect a server' : 'Write a skill'}</h3>
          <input type="text" aria-label="Name" placeholder={mcp ? 'Issue tracker' : 'Weekly letter'} value={name} maxLength={32} onInput={(e) => setName(e.currentTarget.value.replace(/[/@]/g, ''))} />
          {mcp
            ? <input type="text" aria-label={s.phone ? 'Address' : 'Address or command'} placeholder={s.phone ? 'https://' : 'https://, or npx my-server'} autocapitalize="off" autocorrect="off" spellcheck={false} value={body} onInput={(e) => setBody(e.currentTarget.value)} />
            : <textarea class="i-area" aria-label="What it should do" placeholder="Turn my notes into a short letter to my parents. Keep it cheerful, and end with a question for them." value={body} onInput={(e) => setBody(e.currentTarget.value)} />}
          <Button kind="primary" submit disabled={!name.trim() || !body.trim()}>{mcp ? 'Connect' : 'Create'}</Button>
        </form>
      )}
    </div>
  );
}

function Row({ e }: { e: Extension }) {
  const [tools, set] = useState<string[] | 'asking' | null>(null);
  async function test() {
    set('asking');
    set((await act<string[]>('extension_tools', { id: e.id })) ?? null);
  }
  return (
    <li>
      <div class="i-ext">
        <div class="i-ico"><Icon name={iconOf(e)} size={24} /></div>
        <div>
          <h3>{e.name}{isOnline(e) && <span class="bt-tag bt-tag--warning is-compact"><Icon name="globe-simple" size={16} />Goes online</span>}</h3>
          <span class="i-break">{e.about}</span>
          {tools && <p aria-live="polite">{tools === 'asking' ? 'Connecting' : tools.length ? `Can use: ${tools.join(', ')}` : 'Connected, but it offers no tools.'}</p>}
          {!e.builtin && (
            <div class="i-acts">
              {e.kind === 'mcp' && <button type="button" class="i-act" onClick={() => void test()}><Icon name="plugs" size={18} />Test</button>}
              <Sure plain icon="trash" label="Remove" ask="Remove for good?" onSure={() => void act('extension_drop', { id: e.id })} />
            </div>
          )}
        </div>
      </div>
      <Switch hide label={e.name} on={e.enabled} set={(on) => void act('extension_enable', { id: e.id, on })} />
    </li>
  );
}
