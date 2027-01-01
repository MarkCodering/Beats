import { useEffect, useRef, useState } from 'preact/hooks';
import { mobile, onBack, platform } from './core';
import { FirstRun } from './FirstRun';
import { Customise } from './pages/Customise';
import { Extensions } from './pages/Extensions';
import { Memory } from './pages/Memory';
import { Project } from './pages/Project';
import { Schedule } from './pages/Schedule';
import { Vault } from './pages/Vault';
import { remind } from './reminders';
import { act, drawer, dropped, form, go, hasEngine, problem, slim, state, theme, thread, view } from './store';
import { panel } from './voice';
import { Icon, IconButton, Sure, useImpeller } from './ui/bits';
import { Desktop } from './ui/Desktop';
import { Prompt } from './ui/Prompt';
import { Sidebar } from './ui/Sidebar';
import { Thread } from './ui/Thread';
import { VoiceButton, VoicePanel } from './ui/Voice';

const ASKS = ['Plan a calm Saturday', 'Draft a kind no to an invitation', 'Explain compound interest with a chart'];

export function App() {
  const s = state.value;
  useEffect(() => void remind(s.tasks, false), [s.tasks]);
  useEffect(() => {
    void onBack(() => {
      const v = view.value;
      if (panel.value) panel.value = false;
      else if (drawer.value) drawer.value = false;
      else if (v.at !== 'chat' || v.thread !== null) go({ at: 'chat', thread: null });
      else return false;
      return true;
    });
  }, []);
  return s.settings.onboarded ? <Home /> : <><FirstRun /><Problem /></>;
}

const Problem = () => (problem.value ? <div class="i-oops bt-note bt-note--error" data-theme={theme.value} role="alert"><Icon name="warning" size={22} /><p>{problem.value}</p><IconButton icon="x" size={16} label="Dismiss" onClick={() => (problem.value = '')} /></div> : null);

function Home() {
  const s = state.value;
  const v = view.value;
  const root = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const chat = thread.value;
  const project = s.projects.find((p) => p.id === (v.at === 'project' ? v.id : v.at === 'chat' ? (chat ? chat.projectId : v.project) : null));
  const title = v.at === 'chat' ? (chat?.title ?? 'New chat') : v.at === 'project' ? (project?.name ?? '') : v.at[0].toUpperCase() + v.at.slice(1);
  const fresh = v.at === 'chat' && !chat;
  useSwipe(root);

  // A chat or project that was deleted leaves nothing to show.
  useEffect(() => {
    if ((v.at === 'chat' && v.thread !== null && !chat) || (v.at === 'project' && !project)) go({ at: 'chat', thread: null });
  }, [v, chat, project]);

  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  return (
    <div
      class="i-root"
      ref={root}
      data-theme={theme.value}
      data-form={form.value}
      data-plat={platform}
      data-touch={mobile}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.relatedTarget) setOver(false); }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        const files = [...e.dataTransfer!.files];
        if (!files.length) return;
        if (v.at !== 'chat') go({ at: 'chat', thread: null, project: project?.id });
        dropped.value = [...dropped.value, ...files];
      }}
    >
      <button type="button" class="i-veil" data-open={form.value === 'phone' && drawer.value} tabIndex={-1} aria-label="Close sidebar" onClick={() => (drawer.value = false)} />
      <Sidebar />
      <main class="i-main" data-live={panel.value ? 'yes' : 'no'} inert={form.value === 'phone' && (drawer.value || panel.value)}>
        <header class="i-head" data-tauri-drag-region>
          {form.value === 'phone' ? <IconButton icon="list" size={24} label="Open sidebar" onClick={() => (drawer.value = true)} />
            : <IconButton icon="sidebar-simple" label={slim.value ? 'Show sidebar' : 'Hide sidebar'} onClick={() => (slim.value = !slim.value)} />}
          {v.at === 'chat' && project && <><button type="button" class="i-crumb" onClick={() => go({ at: 'project', id: project.id })}>{project.name}</button><span class="i-crumb is-slash" aria-hidden="true">/</span></>}
          <h1>{title}</h1>
          {chat && <ChatMenu key={chat.id} />}
          {!mobile && <Desktop />}
          <VoiceButton />
        </header>
        {chat && <Thread key={chat.id} chat={chat} />}
        {fresh && <div class="i-grow"><Hero key={form.value} /></div>}
        {v.at !== 'chat' && (
          <section class="i-page" key={v.at === 'project' ? `p${v.id}` : v.at}>
            {v.at === 'vault' && <Vault />}
            {v.at === 'schedule' && <Schedule />}
            {v.at === 'extensions' && <Extensions />}
            {v.at === 'customise' && <Customise />}
            {v.at === 'memory' && <Memory />}
            {v.at === 'project' && project && <Project p={project} />}
          </section>
        )}
        {v.at === 'chat' && (
          <div class="i-dock">
            {fresh && <h2 class="i-greet">What is on your mind{s.settings.name ? `, ${s.settings.name}` : ''}?</h2>}
            <Prompt asks={fresh ? ASKS : undefined} />
          </div>
        )}
      </main>
      {panel.value && <VoicePanel />}
      {over && <div class="i-drop i-glass">Let go to add it.</div>}
      <Problem />
    </div>
  );
}

function Hero() {
  const phone = form.value === 'phone';
  const [canvas] = useImpeller({ k: 2.2, from: { grow: 0, s: 0.22, tilt: 1.2 }, pose: { x: 0.5, y: 0.48, s: phone ? (hasEngine.value ? 0.36 : 0.32) : 0.37, tilt: 0.46, yaw: -0.42, n: 40, spin: 0.16, flow: phone ? 0 : 0.55 } });
  return <canvas class="i-hero" ref={canvas} aria-hidden="true" />;
}

function ChatMenu() {
  const chat = thread.value!;
  const [open, set] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current!.contains(e.target as Node)) set(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away); };
  }, [open]);
  const [name, setName] = useState(chat.title);
  const rename = () => { if (name.trim() && name !== chat.title) void act('thread_rename', { id: chat.id, title: name }); };
  return (
    <div class="i-more" ref={box}>
      <IconButton icon="dots-three" size={24} label="Chat options" expanded={open} onClick={() => set(!open)} />
      {open && (
        <div class="i-menu is-down">
          <label><small>Name</small><input class="i-edit" type="text" value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) { rename(); set(false); } }} /></label>
          <label><small>Project</small><select class="i-edit" value={chat.projectId ?? ''} onChange={(e) => void act('thread_move', { id: chat.id, projectId: e.currentTarget.value ? +e.currentTarget.value : null })}><option value="">None</option>{state.value.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <Sure plain icon="trash" label="Delete chat" ask="Delete it for good?" onSure={() => void act('thread_drop', { id: chat.id })} />
        </div>
      )}
    </div>
  );
}

/** Lets the sidebar follow a finger in from the left edge, and back out again. */
function useSwipe(root: { current: HTMLDivElement | null }) {
  useEffect(() => {
    const el = root.current!;
    let x0 = 0, y0 = 0, t0 = 0, dragging = false, watching = false, was = false;
    const side = () => el.querySelector<HTMLElement>('.i-side')!;
    const veil = () => el.querySelector<HTMLElement>('.i-veil')!;
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      was = drawer.value;
      watching = form.value === 'phone' && e.touches.length === 1 && !panel.value && (was || t.clientX < 28);
      x0 = t.clientX; y0 = t.clientY; t0 = e.timeStamp; dragging = false;
    };
    const move = (e: TouchEvent) => {
      if (!watching) return;
      const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
      if (!dragging) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (watching = false);
        if (Math.abs(dx) < 8) return;
        dragging = true;
      }
      e.preventDefault();
      const w = side().offsetWidth;
      const at = Math.max(-w, Math.min(0, (was ? 0 : -w) + dx));
      side().style.cssText = `transition:none;transform:translateX(${at}px)`;
      veil().style.cssText = `transition:none;visibility:visible;opacity:${1 + at / w}`;
    };
    const up = (e: TouchEvent) => {
      if (!dragging) return;
      const dx = e.changedTouches[0].clientX - x0, speed = dx / Math.max(1, e.timeStamp - t0);
      side().style.cssText = veil().style.cssText = '';
      drawer.value = Math.abs(speed) > 0.35 ? speed > 0 : (was ? 0 : -side().offsetWidth) + dx > -side().offsetWidth / 2;
      dragging = watching = false;
    };
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    return () => { el.removeEventListener('touchstart', down); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', up); el.removeEventListener('touchcancel', up); };
  }, []);
}
