// A phone does not let an app work while it is closed, so each scheduled task also gets a
// notification at its time. Opening it wakes Impel, which then does what is owed.

import { inApp, mobile } from './core';
import type { Task } from './types';

let last = '';

export async function remind(tasks: Task[], ask: boolean) {
  if (!inApp || !mobile) return;
  const on = tasks.filter((t) => t.enabled);
  const now = JSON.stringify(on.map((t) => [t.id, t.name, t.days, t.time]));
  if (now === last) return;
  const n = await import('@tauri-apps/plugin-notification');
  if (!(await n.isPermissionGranted()) && !(ask && (await n.requestPermission()) === 'granted')) return;
  last = now;
  await n.cancelAll();
  for (const t of on) {
    const [hour, minute] = t.time.split(':').map(Number);
    for (let d = 0; d < 7; d++) {
      if (!((t.days >> d) & 1)) continue;
      // The plugin counts from Sunday as 1; Impel counts from Monday as 0.
      const weekday = ((d + 1) % 7) + 1;
      n.sendNotification({ id: t.id * 7 + d, title: t.name, body: 'It is time. Open Impel to start it.', schedule: n.Schedule.interval({ weekday, hour, minute }, true) });
    }
  }
}
