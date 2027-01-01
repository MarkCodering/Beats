// The machined impeller that stands for the engine, the voice and the memory.

import { TAU, calm, clamp, ease, mix, surface, type Theme } from './surface';

export interface Pose { x: number; y: number; s: number; tilt: number; yaw: number; roll: number; n: number; spin: number; pitch: number; sweep: number; grow: number; explode: number; flow: number; level: number; shroud: number; light: number; alpha: number; pick: number }

const REST: Pose = { x: .5, y: .5, s: .42, tilt: .5, yaw: -.35, roll: 0, n: 40, spin: .25, pitch: .72, sweep: .85, grow: 1, explode: 0, flow: 0, level: 0, shroud: 1, light: 1, alpha: 1, pick: 0 };
export interface ImpellerOptions {
  pose?: Partial<Pose>;
  /** Where to start from, to move into `pose`. */
  from?: Partial<Pose>;
  theme?: Theme;
  /** Small enough that detail would only be noise. */
  mini?: boolean;
  /** Draws only when something changes, to spare the battery. */
  still?: boolean;
  /** How briskly it moves to a new pose. */
  k?: number;
}

export type Impeller = ReturnType<typeof impeller>;

export function impeller(cv: HTMLCanvasElement, o: ImpellerOptions = {}) {
  const cur: Pose = Object.assign({}, REST, (o.still ? null : o.from) || o.pose || {}), to: Pose = Object.assign({}, REST, o.pose || {});
  type P3 = [number, number, number];
  type Item = { z: number; q?: P3[]; f?: string; e?: string; ea?: number; disc?: P3[] };
  let spin = 0, lens: number[] = [], lensTo: number[] | null = null, green: Record<number, number> = {}, greenTo: Record<number, number> = {}, dark = o.theme !== 'light', k = o.k || 2.6, born = 0;
  let seg = o.mini ? 5 : 11, motes: { a: number; r: number; u: number; v: number }[] = [];
  for (let i = 0; i < 64; i++) motes.push({ a: Math.random() * TAU, r: .25 + Math.random() * .7, u: Math.random(), v: .16 + Math.random() * .2 });
  let sf = surface(cv, function (ctx, W, H, dt, t) {
    if (!born) born = t;
    let f = calm() ? 1 : 1 - Math.exp(-dt * k);
    for (const key of Object.keys(to) as (keyof Pose)[]) cur[key] = mix(cur[key], to[key], key === 'level' ? 1 - Math.exp(-dt * 9) : f);
    if (!calm()) spin += cur.spin * dt;
    let R = cur.s * Math.min(W, H), cx = cur.x * W, cy = cur.y * H, D = 4.6;
    if (R < 1 || cur.alpha < .01) return;
    let ct = Math.cos(cur.tilt), st = Math.sin(cur.tilt), cw = Math.cos(cur.yaw), sw = Math.sin(cur.yaw);
    function rot(x: number, y: number, z: number): P3 { let y1 = y * ct - z * st, z1 = y * st + z * ct; return [x * cw + z1 * sw, y1, -x * sw + z1 * cw]; }
    function P(x: number, y: number, z: number): P3 { let v = rot(x, y, z), q = D / (D - v[2]); return [cx + v[0] * q * R, cy + v[1] * q * R, v[2]]; }
    let la = -2.2 + Math.sin(t * .23) * .35 * (calm() ? 0 : 1);
    let L = [Math.cos(la) * .72, Math.sin(la) * .72, .69], hl = Math.hypot(L[0], L[1], L[2] + 1), HV = [L[0] / hl, L[1] / hl, (L[2] + 1) / hl];
    function lum(nx: number, ny: number, nz: number, wall?: boolean) {
      let v = rot(nx, ny, nz); if (wall) v[2] = Math.max(0, v[2]); else if (v[2] < 0) v = [-v[0], -v[1], -v[2]];
      let d = Math.max(0, v[0] * L[0] + v[1] * L[1] + v[2] * L[2]);
      let s = Math.pow(Math.max(0, v[0] * HV[0] + v[1] * HV[1] + v[2] * HV[2]), 26);
      let r = Math.pow(1 - v[2], 3) * Math.max(0, .25 + v[0] * .8 + v[1] * .3);
      return dark ? (.055 + d * d * .4 + s * .95 + r * .42) * cur.light : .5 + d * .3 + s * .42 - r * .12;
    }
    let lit = cur.pick;
    function tone(l: number, g?: number) {
      l = clamp(l, 0, 1);
      if (g != null && lit > .01) l = mix(l, dark ? (g > .5 ? clamp(l * 1.4 + .46, 0, 1) : l * .8 + .012) : (g > .5 ? l * .16 : clamp(l + .12, 0, .96)), lit * (g > .5 ? g : 1 - g));
      let c = l * 255; return 'rgb(' + (c * .985 | 0) + ',' + (c * .99 | 0) + ',' + (Math.min(255, c * 1.02) | 0) + ')';
    }
    ctx.globalAlpha = cur.alpha;
    /* air */
    if (cur.flow > .02) {
      ctx.lineWidth = 1; ctx.lineCap = 'round';
      motes.forEach(function (m) {
        m.u += dt * m.v * (calm() ? 0 : 1); if (m.u > 1) { m.u -= 1; m.a = Math.random() * TAU; }
        let al = Math.sin(m.u * Math.PI) * .3 * cur.flow; if (al < .02) return;
        ctx.beginPath();
        for (let j = 0; j < 9; j++) {
          let u = m.u - j * .011, q = 1 - u, r = m.r + 1.35 * q * q, a = m.a + 2.5 * u * u;
          let p = P(Math.cos(a) * r, Math.sin(a) * r, 1.5 * q - .1); j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]);
        }
        ctx.strokeStyle = (dark ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + al.toFixed(3) + ')'; ctx.stroke();
      });
    }
    let items: Item[] = [], N = cur.n, count = Math.ceil(N), width = clamp(5.4 / N, .13, .33), ex = cur.explode;
    let lift = 0;
    function quad(a: P3, b: P3, c: P3, d: P3, fill: string, edge?: string, ea?: number) { items.push({ z: (a[2] + b[2] + c[2] + d[2]) / 4 + lift, q: [a, b, c, d], f: fill, e: edge, ea: ea }); }
    function band(r0: number, z0: number, r1: number, z1: number, m: number, face: number, dim?: number) {
      let dz = z1 - z0, dr = r1 - r0, nl = Math.hypot(dz, dr) || 1;
      for (let i = 0; i < m; i++) {
        let a = i / m * TAU, b = (i + 1) / m * TAU, h = (a + b) / 2, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
        let p0 = P(ca * r0, sa * r0, z0), p1 = P(cb * r0, sb * r0, z0), p2 = P(cb * r1, sb * r1, z1), p3 = P(ca * r1, sa * r1, z1);
        if (face) { let cr = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]); if (cr * face <= 0) continue; }
        let g = face === 1 ? 1 : -1, lv = lum(g * Math.cos(h) * dz / nl, g * Math.sin(h) * dz / nl, -g * dr / nl, true), dm = dim == null ? 1 : dim;
        quad(p0, p1, p2, p3, tone(dark ? lv * dm : mix(1, lv, dm)));
      }
    }
    for (let i = 0; i < count; i++) {
      let has = clamp(N - i, 0, 1), goal = lensTo ? (lensTo[i] == null ? .0 : lensTo[i]) : 1;
      lens[i] = lens[i] == null ? (o.still || calm() ? goal : 0) : mix(lens[i], goal, f);
      green[i] = mix(green[i] || 0, greenTo[i] || 0, f);
      let gr = ease(cur.grow * 1.9 - i / N * .9) * has * lens[i]; if (gr < .01) continue;
      lift = lit > .3 && green[i] > .5 ? .35 : 0; let wave = .5 + .5 * Math.sin(i * 1.9 + t * 7.3) * Math.sin(i * .73 - t * 4.7), amp = cur.level * wave;
      let r0 = .3, len = (.72 + amp * .34) * gr, base = i / N * TAU + spin + cur.roll, prev: { a: P3; b: P3; A: number[]; B: number[] } | null = null, pit = mix(.05, cur.pitch, gr) + amp * .2;
      for (let j = 0; j <= seg; j++) {
        let s = j / seg, r = r0 + len * s, a = base + cur.sweep * Math.pow(s, 1.35), ca = Math.cos(a), sa = Math.sin(a), pp = pit - s * .28;
        let wd = width * (1.12 - .42 * s) * (.4 + .6 * gr) * .5, cz = Math.cos(pp) * wd * 1.25, tg = Math.sin(pp) * wd * 1.25, zc = .16 * (1 - s) * (1 - s) + amp * .1;
        let A = [ca * r - sa * tg, sa * r + ca * tg, zc + cz], B = [ca * r + sa * tg, sa * r - ca * tg, zc - cz];
        let row = { a: P(A[0], A[1], A[2]), b: P(B[0], B[1], B[2]), A: A, B: B };
        if (prev) {
          let e1 = [A[0] - prev.B[0], A[1] - prev.B[1], A[2] - prev.B[2]], e2 = [B[0] - prev.A[0], B[1] - prev.A[1], B[2] - prev.A[2]];
          let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0], q = Math.hypot(nx, ny, nz) || 1;
          let lu = lum(nx / q, ny / q, nz / q) * (.78 + .3 * s) + amp * (dark ? .16 : -.1);
          quad(prev.a, row.a, row.b, prev.b, tone(lu, green[i]), tone(dark ? clamp(lu * 1.5 + .16, 0, 1) : lu * .62, green[i]), 1);
        }
        prev = row;
      }
    }
    lift = 0;
    let sh = cur.shroud * ease(cur.grow * 1.4 - .3);
    if (sh > .02 && !o.mini) {
      let sz = -ex * .75;
      let fc = R > 170 ? 240 : 120; band(1.1, sz - .17, 1.1, sz + .1, fc, -1, sh); band(1.1, sz + .1, 1.155, sz + .13, fc, 0, sh); band(1.17, sz - .12, 1.155, sz + .13, fc, 1, sh);
    }
    if (ex > .03) { for (let m = 0; m < 6; m++) { let z = -.95 * ex - m * .085 - .1; band(.44, z - .055, .44, z, 72, 1, ease(ex)); band(.4, z - .085, .4, z - .055, 72, 1, .6 * ease(ex)); } }
    let hz = ex * .85 + .17, hr = o.mini ? .26 : .29;
    if (!o.mini) band(hr, hz - .22, hr, hz, 90, 1, 1);
    let c0 = P(0, 0, hz), cX = P(hr, 0, hz), cY = P(0, hr, hz);
    items.push({ z: c0[2] + (ex > .05 ? .02 : .5), disc: [c0, cX, cY] });
    items.sort(function (a, b) { return a.z - b.z; });
    ctx.lineJoin = 'round';
    items.forEach(function (it) {
      if (it.disc) {
        let d = it.disc; ctx.save(); ctx.transform(d[1][0] - d[0][0], d[1][1] - d[0][1], d[2][0] - d[0][0], d[2][1] - d[0][1], d[0][0], d[0][1]);
        let g = ctx.createConicGradient(la + .6, 0, 0), stp: [string, number][] = dark ? [['0', .1], ['.12', .62], ['.2', .16], ['.42', .07], ['.55', .4], ['.64', .1], ['.86', .06], ['1', .1]] : [['0', .72], ['.12', .99], ['.2', .78], ['.42', .66], ['.55', .95], ['.64', .72], ['.86', .62], ['1', .72]];
        stp.forEach(function (q) { g.addColorStop(+q[0], tone(q[1] * (dark ? cur.light : 1))); });
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
        if (!o.mini) {
          ctx.lineWidth = .008; ctx.strokeStyle = dark ? 'rgba(0,0,0,.55)' : 'rgba(0,0,0,.16)';
          for (let c = 1; c < 11; c++) { ctx.beginPath(); ctx.arc(0, 0, c / 11.5, 0, TAU); ctx.stroke(); }
          ctx.lineWidth = .02; ctx.strokeStyle = dark ? 'rgba(255,255,255,.5)' : 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(0, 0, .985, 0, TAU); ctx.stroke();
        }
        ctx.restore(); return;
      }
      let q = it.q; if (!q || !it.f) return; ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]); ctx.lineTo(q[1][0], q[1][1]); ctx.lineTo(q[2][0], q[2][1]); ctx.lineTo(q[3][0], q[3][1]); ctx.closePath();
      ctx.fillStyle = it.f; ctx.fill(); ctx.lineWidth = .6; ctx.strokeStyle = it.f; ctx.stroke();
      if (it.e && !o.mini) { ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]); ctx.lineTo(q[1][0], q[1][1]); ctx.lineWidth = clamp(R / 330, .5, 1.3); ctx.strokeStyle = it.e; ctx.stroke(); }
    });
    ctx.globalAlpha = 1;
  });
  if (!o.still) sf.run(true); else sf.wake(2600);
  return {
    set: function (p: Partial<Pose>, kk?: number) { Object.assign(to, p); if (kk) k = kk; sf.wake(3000); },
    jump: function (p: Partial<Pose>) { Object.assign(to, p); Object.assign(cur, p); sf.wake(200); },
    level: function (v: number) { to.level = v; sf.wake(400); },
    /** One length for each blade, and which of them are picked out. */
    blades: function (l: number[] | null, g: Record<number, number>) { if (o.still && !lensTo && l) { lens = l.slice(); green = Object.assign({}, g); cur.pick = g && Object.keys(g).length ? 1 : 0; } lensTo = l; greenTo = g || {}; to.pick = g && Object.keys(g).length ? 1 : 0; sf.wake(2600); },
    theme: function (v: Theme) { dark = v !== 'light'; sf.wake(100); },
    run: function (v: boolean) { sf.run(v); sf.wake(1600); },
    spinNow: function () { return spin + cur.roll; },
    stop: sf.stop
  };
}
