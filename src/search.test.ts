import { expect, test } from 'vitest';
import { destinations } from './search';
import type { State } from './types';

const items: Pick<State, 'threads' | 'projects' | 'vault'> = {
  projects: [{ id: 4, name: 'Trip', instructions: '', ownMemory: true }],
  threads: [{ id: 7, projectId: 4, title: 'Trip plans', updated: 0, turns: 1, last: 'Private text' }],
  vault: [{ id: 2, projectId: 4, threadId: null, name: 'Trip.pdf', file: '2.pdf', mime: 'application/pdf',
    size: 1, kind: 'doc', madeBy: 'you', readable: true }],
};

test('matches names without case or outer whitespace, preserving each target', () => {
  expect(destinations(items, ' TRIP ').map((d) => d.view)).toEqual([
    { at: 'chat', thread: 7 }, { at: 'project', id: 4 }, { at: 'vault', item: 2 },
  ]);
});

test('offers page shortcuts without matching private chat bodies', () => {
  expect(destinations(items, 'scheD')).toEqual([{ name: 'Schedule', group: 'Page', view: { at: 'schedule' } }]);
  expect(destinations(items, 'Private text')).toEqual([]);
  expect(destinations(items, '')).toHaveLength(9);
});
