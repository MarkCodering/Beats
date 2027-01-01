export type Theme = 'light' | 'dark';

export const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

const quiet = matchMedia('(prefers-reduced-motion: reduce)');
/** Whether the person has asked their device for less movement. */
export const calm = () => quiet.matches;

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, dt: number, t: number) => void;

/** A canvas that fits its box, and runs only while something is moving and it can be seen. */
export function surface(cv: HTMLCanvasElement, draw: Draw) {
  const ctx = cv.getContext('2d')!;
  let w = 0, h = 0, raf = 0, last = 0, until = 0, seen = true, dead = false, always = false;
  function fit() {
    let r = Math.min(2, window.devicePixelRatio || 1);
    let nw = cv.clientWidth, nh = cv.clientHeight;
    if (!nw || !nh) return false;
    if (nw !== w || nh !== h || cv.width !== Math.round(nw * r)) {
      w = nw; h = nh; cv.width = Math.round(w * r); cv.height = Math.round(h * r);
    }
    ctx.setTransform(r, 0, 0, r, 0, 0);
    return true;
  }
  function frame(now: number) {
    raf = 0; if (dead) return;
    let dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    if (fit()) { ctx.clearRect(0, 0, w, h); draw(ctx, w, h, dt, now / 1000); }
    if ((always && seen && !calm()) || now < until) ask(); else last = 0;
  }
  function ask() { if (!raf && !dead) raf = requestAnimationFrame(frame); }
  let ro = new ResizeObserver(function () { wake(120); }); ro.observe(cv);
  let io = new IntersectionObserver(function (e) { seen = e[e.length - 1].isIntersecting; if (seen) wake(60); }); io.observe(cv);
  function wake(ms: number) { until = Math.max(until, performance.now() + ms); ask(); }
  wake(200);
  return { wake: wake, run: function (v: boolean) { always = v; if (v) ask(); }, stop: function () { dead = true; ro.disconnect(); io.disconnect(); if (raf) cancelAnimationFrame(raf); } };
}
