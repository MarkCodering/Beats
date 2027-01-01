import type { View } from './store';
import type { State } from './types';

export interface Destination {
  name: string;
  group: 'Chat' | 'Project' | 'Vault' | 'Page';
  view: View;
}

const pages: Destination[] = [
  { name: 'New chat', group: 'Page', view: { at: 'chat', thread: null } },
  { name: 'Vault', group: 'Page', view: { at: 'vault' } },
  { name: 'Schedule', group: 'Page', view: { at: 'schedule' } },
  { name: 'Extensions', group: 'Page', view: { at: 'extensions' } },
  { name: 'Memory', group: 'Page', view: { at: 'memory' } },
  { name: 'Customise', group: 'Page', view: { at: 'customise' } },
];

export function destinations(s: Pick<State, 'threads' | 'projects' | 'vault'>, query: string) {
  const term = query.trim().toLowerCase();
  const matches: Destination[] = [];
  const add = (name: string, group: Destination['group'], view: View) => {
    if (name.toLowerCase().includes(term)) matches.push({ name, group, view });
  };
  for (const t of s.threads) add(t.title, 'Chat', { at: 'chat', thread: t.id });
  for (const p of s.projects) add(p.name, 'Project', { at: 'project', id: p.id });
  for (const i of s.vault) add(i.name, 'Vault', { at: 'vault', item: i.id });
  for (const p of pages) add(p.name, p.group, p.view);
  return matches;
}
