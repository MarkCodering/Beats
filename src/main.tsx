import '@preact/signals';
import { render } from 'preact';
import './style/tokens.css';
import './style/beats.css';
import './style/app.css';
import './style/first-run.css';
import './style/extra.css';
import './style/desktop.css';
import { App } from './App';
import { mobile, start } from './core';
import { open, theme } from './store';

const root = document.getElementById('app')!;

/** Keeps the app exactly as tall as what the keyboard leaves free. */
function fit() {
  const v = visualViewport;
  if (!v || !mobile) return;
  const h = document.documentElement;
  h.style.setProperty('--tall', `${v.height}px`);
  h.dataset.keys = String(innerHeight - v.height > 120 || screen.height - v.height > 300 && document.activeElement?.matches('textarea,input') === true);
  scrollTo(0, 0);
}

try {
  await start();
  await open();
  theme.subscribe((t) => {
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#010205' : '#ffffff');
  });
  visualViewport?.addEventListener('resize', fit);
  visualViewport?.addEventListener('scroll', fit);
  fit();
  render(<App />, root);
} catch (e) {
  root.textContent = `Beats could not open. ${e instanceof Error ? e.message : e}`;
  root.className = 'i-fatal';
}
