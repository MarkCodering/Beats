import { useEffect, useState } from 'preact/hooks';
import { remind } from '../reminders';
import { act, form, go, state } from '../store';
import type { Task } from '../types';
import { Button, Icon, Sure, Switch } from '../ui/bits';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SETS: [string, number][] = [['day', 127], ['weekday', 31], ['weekend', 96], ...DAYS.map((d, i): [string, number] => [d, 1 << i])];

export function when(t: Pick<Task, 'days' | 'time'>): string {
  const on = DAYS.filter((_, i) => (t.days >> i) & 1);
  const days = t.days === 127 ? 'Every day' : t.days === 31 ? 'Weekdays' : t.days === 96 ? 'Weekends' : on.join(', ');
  return `${days} at ${t.time}`;
}
const across = (time: string) => { const [h, m] = time.split(':').map(Number); return `${((h + m / 60) / 24) * 100}%`; };

export function Schedule() {
  const s = state.value;
  const [days, setDays] = useState(31);
  const [time, setTime] = useState('09:00');
  const [ask, setAsk] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  const today = (now.getDay() + 6) % 7;

  async function add(e: Event) {
    e.preventDefault();
    const id = await act<number>('task_add', { days, time, ask });
    if (!id) return;
    setAsk('');
    setOpen(id);
    // The best moment to ask for notifications is when the reason for them is on screen.
    void remind([...state.value.tasks, { id, name: ask, ask, days, time, enabled: true, threadId: null }], true);
  }
  async function run(t: Task) {
    const thread = await act<number>('task_run', { id: t.id });
    if (thread) go({ at: 'chat', thread });
  }

  return (
    <div class="i-wrap">
      <div class="i-title"><div><h2>Schedule.</h2><p>Ask once. Beats does it on time, on {s.device}.<sup>1</sup></p></div></div>
      <form class="i-sentence" onSubmit={(e) => void add(e)}>
        <span>Every</span>
        <select aria-label="Which days" value={days} onChange={(e) => setDays(+e.currentTarget.value)}>{SETS.map(([n, v]) => <option key={v} value={v}>{n}</option>)}</select>
        <span>at</span>
        <input type="time" required aria-label="What time" value={time} onInput={(e) => setTime(e.currentTarget.value)} />
        <input type="text" aria-label="What to do" placeholder="suggest one thing to cook" value={ask} onInput={(e) => setAsk(e.currentTarget.value)} />
        <Button kind="primary" submit disabled={!ask.trim() || !time}>Add</Button>
      </form>
      {s.tasks.length > 0 && (
        <div class="i-week" tabIndex={0} role="region" aria-label="This week">
          <div>
            {DAYS.map((d, i) => (
              <div key={d} class="i-day" data-on={i === today}>
                <span>{form.value === 'phone' ? d.slice(0, 3) : d}</span>
                <div class="i-rule">
                  {s.tasks.filter((t) => (t.days >> i) & 1).map((t) => (
                    <button key={t.id} type="button" class="i-mark" style={{ left: across(t.time) }} data-off={t.enabled ? 'no' : 'yes'} aria-pressed={t.id === open} aria-label={`${t.name}, ${d} at ${t.time}`} title={t.name} onClick={() => setOpen(t.id)} />
                  ))}
                  {i === today && <i class="i-now" style={{ left: across(`${now.getHours()}:${now.getMinutes()}`) }} />}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <ul class="i-rows is-keep">
        {s.tasks.map((t) => (
          <li key={t.id}>
            <button type="button" class="i-pick" aria-expanded={t.id === open} onClick={() => setOpen(t.id === open ? null : t.id)}><h3>{t.name}</h3>{t.name !== t.ask && <span>{t.ask}</span>}<p>{when(t)}</p></button>
            <Switch hide label={`${t.name}, on`} on={t.enabled} set={(on) => void act('task_enable', { id: t.id, on })} />
            {t.id === open && (
              <div class="i-end">
                <Button small disabled={s.busy !== null} onClick={() => void run(t)}>Run now</Button>
                {t.threadId && <Button small onClick={() => go({ at: 'chat', thread: t.threadId })}>See its answers</Button>}
                <Sure label="Delete" ask="Delete for good?" onSure={() => void act('task_drop', { id: t.id })} />
              </div>
            )}
          </li>
        ))}
      </ul>
      {!s.tasks.length && <p class="i-none"><Icon name="clock-countdown" /> Nothing is scheduled yet.</p>}
      <p class="i-fn">1 {s.phone ? 'A phone only lets Beats work while it is open. You get a notification on time, and opening it starts the task.' : 'Runs while Beats is open and this computer is awake. A missed task starts when it next wakes.'}</p>
    </div>
  );
}
