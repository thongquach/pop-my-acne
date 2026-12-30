// Lesion registry + seeded level generation.
//
//   generateLesions(rng, spec)        -> plain descriptors [{ type, x, y, size, opts }]   (no side effects)
//   spawnLesions(ctx, descriptors, rng, idBase?) -> Lesion[]                             (creates prims etc.)
//   generateLayout(ctx, rng, spec?)   -> Lesion[]   = generate + spawn + decorative blemishes (what main.js calls)
//   clearLesions(ctx, lesions)        -> removes their primitives / meshes (level change)
//   levelSpec(level)                  -> a reasonable spec for level n (the meta-game may build its own)
//   lesionCatalog()                   -> [{ type, label, blurb, tools, tier, sound, footprint }]
//
// spec (all optional):
//   { difficulty: 0..1, count: total lesions, types: { whitehead: 3, blackhead: 2, ... } explicit counts,
//     allow: ['whitehead', ...] restrict the random mix, boss: true adds a boil, hero: 'whitehead' type placed
//     mid-screen, bounds: [x0, x1, y0, y1], sizeScale: 1, ripe: 0..1 (share of papules among inflamed), decor: 8 }
import './whitehead.js';
import './blackhead.js';
import './filaments.js';
import './milium.js';
import './ingrown.js';
import { createLesion, lesionTypes, lesionCatalog, lesionClass } from './base.js';
import { Prim } from '../deform.js';
import { clamp, damp, smooth } from '../config.js';

export { createLesion, lesionTypes, lesionCatalog, lesionClass };

// ------------------------------------------------------------------ cyst / boil: the sac is the prize
// (whitehead.js is owned by the squeeze-feel work; this rides on top of it without touching the file. If that class
//  ever does this itself it sets `static sacV2 = true` and this steps aside.)
//   * the MOUND stays up while the contents drain and while the sac is still inside (it used to go flat the moment the
//     pus was out, so the sac slid out of a pancake); it collapses in one go when the sac lets go
//   * the SAC is a pale, glistening membrane bag: rounded leading end, plump belly, thin stalk; the part in the pore
//     necks down while it is stuck (stretch), and the whole bag hops free when the stalk finally snaps
const SAC_PALE = [0.975, 0.93, 0.87], SAC_ROSE = [0.96, 0.74, 0.70];
const bagProfile = (u) => u < 0.1 ? 0.8 + 0.65 * smooth(0, 0.1, u) : u < 0.62 ? 1.45 + 0.3 * Math.sin(Math.PI * (u - 0.1) / 0.52) : 1.45 - 1.0 * smooth(0.62, 1, u);
function sacExtras(l, dt, hadSac) {
  const t = l.t, p = l.prim;
  if (!t || !t.sac || !p || typeof l.H !== 'number') return;
  const s = clamp(l.squeeze ?? l.s ?? 0, 0, 1), st = l.sacStrand, sl = l.sacSlip;
  const open = (l.wall ?? 1) <= 0.02 || l.state === 'sac' || l.state === 'draining';
  if (!l.gotSac && !l.cleared && open && l.state !== 'idle' || (!l.gotSac && !l.cleared && l._mh > 0)) {
    // what holds the dome up now is the sac wall itself: it sags a little as it empties, bulges when leaned on
    const left = sl ? clamp(sl.left / sl.total, 0, 1) : 1, vol = clamp(l.vol ?? 0, 0, 1);
    const tgt = l.H * ((sl ? 0.34 + 0.24 * left : 0.58 + 0.3 * vol) + 0.22 * s + 0.18 * clamp(l.tension || 0, 0, 1));
    l._mh = damp(l._mh > 0 ? l._mh : p.h, tgt, 5, dt);
    if (p.h < l._mh) p.h = l._mh;
  }
  if (st && st.nodes && !st.dead) {
    const tot = Math.max(6, Math.round((t.sacLen || 1.2) / (st.o.segLen || 0.1))), ns = st.nodes, n = ns.length;
    const ten = st.attached && sl ? clamp(sl.tension || 0, 0, 1) : 0;
    for (let i = 0; i < n; i++) {
      const a = ns[i], u = clamp((a.k ?? i) / tot, 0, 1);
      const neck = st.attached && i >= n - 3 ? 1 - (0.25 + 0.3 * ten) * (1 - (n - 1 - i) / 3) : 1;          // stretched thin where it is still held
      a.rs = bagProfile(u) * neck;
      const h = Math.sin((a.k ?? i) * 12.9898) * 43758.5453, m = 0 * h, k = smooth(0.55, 1, u);
      a.cr = SAC_PALE[0] + (SAC_ROSE[0] - SAC_PALE[0]) * k + m; a.cg = SAC_PALE[1] + (SAC_ROSE[1] - SAC_PALE[1]) * k + m; a.cb = SAC_PALE[2] + (SAC_ROSE[2] - SAC_PALE[2]) * k + m;
      a.ca = 1.0;                                                                                          // wet membrane: tight highlights
    }
  }
  if (l.gotSac && !hadSac) {
    l._mh = 0;
    // snap: the bag springs clear of the pore (verlet: moving the previous position is an impulse)
    if (st && st.nodes) { const dx = (st.nodes[0].x - l.ox) || 0.01, dy = (st.nodes[0].y - l.oy) || 0.01, dl = Math.hypot(dx, dy) || 1; for (const a of st.nodes) { a.pz -= 0.022; a.px -= dx / dl * 0.012; a.py -= dy / dl * 0.012; } st.asleep = false; st.sleep = 0; }
  }
}
function upgradeSac() {
  const C = lesionClass('cyst'); if (!C) return;
  let proto = C.prototype;
  while (proto && !Object.prototype.hasOwnProperty.call(proto, 'sacPhase')) proto = Object.getPrototypeOf(proto);
  if (!proto || proto.constructor.sacV2 || proto._sacPatched || typeof proto.update !== 'function') return;
  proto._sacPatched = true;
  const update0 = proto.update;
  proto.update = function (dt) {
    const had = !!this.gotSac;
    update0.call(this, dt);
    try { sacExtras(this, dt, had); } catch (_) { /* cosmetic only */ }
  };
}
upgradeSac();

const BOUNDS = [-4.4, 4.4, -6.2, 6.2];
// relative frequency at difficulty 0 and 1
const MIX = {
  whitehead: [5, 2.5], blackhead: [4, 3], pustule: [1, 2.5], papule: [0.6, 2.2], milium: [0.5, 2],
  filaments: [0.5, 1], ingrown: [0, 1.6], winer: [0, 1.1], cyst: [0, 1.8],
};
const MAX_PER = { filaments: 2, winer: 2, cyst: 3, boil: 1, ingrown: 3 };

export function levelSpec(level = 1) {
  const d = clamp((level - 1) / 14, 0, 1);
  const spec = { level, difficulty: d, count: Math.round(5 + 7 * d + (level % 3)), boss: level > 1 && level % 5 === 0, hero: level < 3 ? 'whitehead' : undefined };
  if (level === 1) spec.types = { whitehead: 3, blackhead: 2 };
  else if (level === 2) spec.types = { whitehead: 2, blackhead: 2, pustule: 1, milium: 1 };
  else if (level === 3) spec.types = { whitehead: 2, blackhead: 2, filaments: 1, papule: 1, pustule: 1 };
  return spec;
}

/** the everything-on-one-face mix used when no spec is given (free play / showcase) */
export const SHOWCASE = { difficulty: 0.6, hero: 'whitehead', boss: true, types: { whitehead: 3, pustule: 1, blackhead: 3, winer: 1, filaments: 1, milium: 2, ingrown: 1, papule: 2, cyst: 1 } };

export function generateLesions(rng, spec = SHOWCASE) {
  const d = clamp(spec.difficulty ?? 0.4, 0, 1), b = spec.bounds || BOUNDS, scale = spec.sizeScale ?? 1;
  // ---- how many of what
  const counts = {};
  if (spec.types) Object.assign(counts, spec.types);
  else {
    const total = spec.count ?? Math.round(6 + 6 * d);
    const allow = (spec.allow || Object.keys(MIX)).filter(t => lesionClass(t));
    const w = allow.map(t => { const m = MIX[t] || [1, 1]; return m[0] + (m[1] - m[0]) * d; });
    const sum = w.reduce((a, v) => a + v, 0) || 1;
    for (let i = 0; i < total; i++) {
      let r = rng() * sum, k = 0;
      while (k < allow.length - 1 && (r -= w[k]) > 0) k++;
      let t = allow[k];
      if ((counts[t] || 0) >= (MAX_PER[t] || 99)) t = allow[0];
      counts[t] = (counts[t] || 0) + 1;
    }
  }
  if (spec.boss && !counts.boil) counts.boil = 1;
  // ---- placement: hero in the middle, then biggest first
  const out = [], taken = [];
  const place = (type, bounds, opts) => {
    const cls = lesionClass(type); if (!cls) return null;
    const size = clamp(scale * (opts && opts.size || rng.range(0.9, 1.12)), 0.6, 1.5);
    const f = cls.footprint * Math.max(1, size);
    for (let tries = 0; tries < 500; tries++) {
      const pad = tries > 300 ? 0.12 : 0.35;
      const x = rng.range(bounds[0] + f * 0.4, bounds[1] - f * 0.4), y = rng.range(bounds[2] + f * 0.4, bounds[3] - f * 0.4);
      if (taken.some(t => Math.hypot(t.x - x, t.y - y) < t.f + f + pad)) continue;
      taken.push({ x, y, f });
      const des = { type, x, y, size, opts: Object.assign({ size }, opts) };
      out.push(des);
      return des;
    }
    return null;
  };
  const hero = spec.hero && counts[spec.hero] ? spec.hero : null;
  if (hero) { counts[hero]--; place(hero, [-0.9, 0.9, -1.0, 1.0]); }
  const order = Object.keys(counts).sort((a, c) => (lesionClass(c) ? lesionClass(c).footprint : 0) - (lesionClass(a) ? lesionClass(a).footprint : 0));
  for (const t of order) for (let i = 0; i < counts[t]; i++) place(t, t === 'filaments' && i === 0 && !spec.bounds ? [-2.5, 2.5, -5.8, -2.6] : b);
  return out;
}

export function spawnLesions(ctx, descriptors, rng, idBase = 0) {
  const lesions = [];
  for (const d of descriptors) lesions.push(createLesion(d.type, ctx, idBase + lesions.length + 1, d.x, d.y, rng, d.opts));
  return lesions;
}

export function clearLesions(ctx, lesions) {
  for (const l of lesions) l.dispose();
  if (ctx._decor) { const all = ctx.deform.prims; for (const p of ctx._decor) { const i = all.indexOf(p); if (i >= 0) all.splice(i, 1); } ctx._decor = null; }
}

export function generateLayout(ctx, rng, spec) {
  const des = generateLesions(rng, spec || SHOWCASE);
  const lesions = spawnLesions(ctx, des, rng);
  // decorative: old marks and tiny closed comedones. They share the primitive budget, so only a few.
  const decor = ctx._decor = [];
  const n = (spec && spec.decor) ?? 7;
  for (let i = 0; i < n; i++) {
    const x = rng.range(-5.6, 5.6), y = rng.range(-7.6, 7.6);
    if (des.some(t => Math.hypot(t.x - x, t.y - y) < (lesionClass(t.type).footprint) * t.size + 0.4)) continue;
    const p = ctx.deform.add(new Prim(x, y, rng.range(0.16, 0.30)));
    const kind = rng();
    if (kind < 0.4) { p.h = rng.range(0.02, 0.04); p.red = rng.range(0.3, 0.6); p.sharp = 1.8; p.taut = 0.2; }
    else if (kind < 0.6) { p.h = rng.range(0.02, 0.035); p.red = 0.12; p.pus = 0.15; p.headR = p.r * 0.3; p.taut = 0.2; }
    else { p.h = 0.0; p.red = rng.range(0.35, 0.6); p.r *= 1.5; }       // fading post-inflammatory mark
    decor.push(p);
  }
  return lesions;
}
