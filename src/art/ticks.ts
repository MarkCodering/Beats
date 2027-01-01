import { calm, clamp, mix, surface, type Theme } from './surface';

export type Grille = ReturnType<typeof grille>;

/** The ticks along the top of the prompt. They ripple as you type and flow while it thinks. */
export function grille(cv: HTMLCanvasElement, theme: Theme) {
  let e: number[] = [], flow = 0, flowTo = 0, col = theme;
  let sf = surface(cv, function (ctx, W, H, dt, t) {
    let gap = 6, n = Math.floor(W / gap) + 1, off = (W - (n - 1) * gap) / 2; flow = mix(flow, flowTo, 1 - Math.exp(-dt * 6));
    let ink = col === 'light' ? '1,2,5' : '250,251,255', nx: number[] = [];
    for (let i = 0; i < n; i++) {
      let v = e[i] || 0, l = e[i - 1] || 0, r = e[i + 1] || 0; nx[i] = clamp((v + ((l + r) / 2 - v) * .28) * Math.exp(-dt * 3.4), 0, 1.3);
      let w = flow * Math.pow(.5 + .5 * Math.sin(i * .16 - t * 5.2), 5), a = Math.max(v, w), hh = 3 + a * (H - 3);
      ctx.fillStyle = 'rgba(' + ink + ',' + (.26 + .74 * clamp(a, 0, 1)) + ')'; ctx.fillRect(off + i * gap - .5, 0, 1, hh);
    }
    e = nx;
  });
  return {
    hit: function (x: number, amt: number) { if (calm()) return; let W = cv.clientWidth, i = Math.round(x * W / 6); for (let j = -5; j <= 5; j++) if (i + j >= 0) e[i + j] = Math.max(e[i + j] || 0, amt * Math.exp(-j * j / 7)); sf.wake(1700); },
    flow: function (v: boolean) { flowTo = v && !calm() ? 1 : 0; sf.run(v); sf.wake(1400); }, theme: function (v: Theme) { col = v; sf.wake(60); }, stop: sf.stop
  };
}

export type Spine = ReturnType<typeof spine>;

/** The scale down the side of the sidebar. A long tick marks where you are. */
export function spine(cv: HTMLCanvasElement, theme: Theme) {
  let rows: number[] = [], act = -1, hy: number | null = null, heat = 0, L: number[] = [], col = theme;
  let sf = surface(cv, function (ctx, W, H, dt) {
    let gap = 6, n = Math.floor(H / gap) + 1; heat = mix(heat, hy == null ? 0 : 1, calm() ? 1 : 1 - Math.exp(-dt * 10));
    let ink = col === 'light' ? '1,2,5' : '250,251,255';
    for (let i = 0; i < n; i++) {
      let y = i * gap, base = 7, on = 0, al = .24;
      rows.forEach(function (r, k) { if (Math.abs(r - y) <= gap / 2 + .01 && !on) { base = 14; al = .6; on = 1; if (k === act) { base = 26; al = 1; on = 2; } } });
      let d = hy == null ? 0 : y - hy, g = Math.exp(-(d * d) / 620) * heat, goal = base + g * 14;
      L[i] = L[i] == null ? goal : mix(L[i], goal, calm() ? 1 : 1 - Math.exp(-dt * 16));
      ctx.fillStyle = 'rgba(' + ink + ',' + Math.min(1, al + g * .5) + ')'; ctx.fillRect(0, Math.round(y), Math.min(W, L[i]), on === 2 ? 2 : 1)
    }
  });
  return { rows: function (r: number[], a: number) { rows = r; act = a; sf.wake(700); }, hover: function (y: number | null) { hy = y; sf.wake(900); }, theme: function (v: Theme) { col = v; sf.wake(60); }, stop: sf.stop };
}
