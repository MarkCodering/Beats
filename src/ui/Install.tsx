import { act, size, state } from '../store';
import type { Model } from '../types';
import { Button, Icon } from './bits';

export const share = (m: Model) => (m.installed ? 1 : m.got === null ? 0 : m.got / m.bytes);

/** Shown above the prompt until there is an engine to answer with. */
export function Install() {
  const s = state.value;
  const m = s.engines.find((e) => e.got !== null) ?? s.engines.find((e) => e.id === s.settings.engine) ?? s.engines.find((e) => e.id === s.best) ?? s.engines[0];
  return (
    <section class="i-box i-get">
      <div>
        <h3>{m.got === null ? 'One download, then it works offline.' : `Installing ${m.name}`}</h3>
        <p>{m.got === null ? `${m.name}, ${size(m.bytes)}. ${m.about}.` : `${size(m.got)} of ${size(m.bytes)}. Keep Beats open; it picks up where it left off if it stops.`}</p>
      </div>
      {m.got === null ? (
        <Button small kind="primary" onClick={() => void act('install', { id: m.id })}><Icon name="download-simple" size={18} />Install</Button>
      ) : (
        <Button small onClick={() => void act('cancel', { id: m.id })}>Pause</Button>
      )}
      {m.got !== null && <Bar m={m} />}
    </section>
  );
}

export const Bar = ({ m }: { m: Model }) => (
  <div class="o-load" role="progressbar" aria-label={`Installing ${m.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share(m) * 100)}>
    <i style={{ width: `${share(m) * 100}%` }} />
  </div>
);
