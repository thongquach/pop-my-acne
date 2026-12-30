// Lesion base class + type registry.
//
// A lesion is DATA (a static `def` of tuning numbers, look params and sound hints) plus a small physical
// model that turns the analog squeeze input it receives every frame into deformation primitives,
// strands, fluid and bus events.
//
// INTERNAL MODEL (every lesion has these, 0..1 unless noted)
//   vol        contents left                wall       wall / roof integrity (1 intact, 0 open)
//   P          internal pressure            visc       viscosity (1 = toothpaste, <1 runny, >1 waxy)
//   depth      how deep it sits             ripeness   <0.6 = not ready (squeezing only hurts)
//   inflam     redness / inflammation       pain       what the patient feels right now
//   trauma     accumulated over-squeeze damage (every whole unit = a bleed + 'penalty' event)
//   flow       current output rate (0..~1.2) and flowKind ('pus'|'sebum'|'blood'|'serum'|'filament'|'hair'|'sac')
//
// STATE CHAIN (lesion.state, also announced through the 'phase' event)
//   idle -> pressing -> straining -> burst -> draining -> [sac] -> blood -> serum -> spent -> healed
//   (solid plugs use: idle -> pressing -> straining -> extruding -> spent -> healed)
//   `lesion.drained` is true from the moment the real contents are out (old 'drained' state).
//
// BUS EVENTS emitted by lesions (existing ones keep their payload, new fields are additive)
//   pressure { lesion, value, tension, pain }            every frame while squeezed
//   leak     { lesion, tension }                         micro-leak bead while straining
//   burst    { lesion, power, x, y, pressure, dir, soft?, plop?, bead?, chamber?, sound }
//   extrude  { lesion, flow, kind, speed, volume, viscosity, pop?, index?, total? }   every frame while matter comes out
//   drain    { lesion }                                  contents fully out
//   cleared  { lesion, type, quality, penalties, clean, whole?, calmed? }
//   lance    { lesion, depth, quality, deep }            a lancet opened it        prick { lesion, reason }  lancet did nothing
// NEW
//   phase    { lesion, from, to }
//   spurt    { lesion, power, x, y }                     secondary squirt on a pressure spike while draining
//   snag     { lesion, need }                            a solid plug / clog caught       lurch { lesion, len, power }  it let go
//   sac      { lesion, quality, x, y }                   the cyst sac / core plug slid out whole
//   chamber  { lesion, index, total }                    boss: next chamber is up
//   pain     { lesion, value, reason }                   patient hurts ('unripe'|'sealed'|'oversqueeze'|'deep'|'snap')
//   penalty  { lesion, reason, severity, x, y }          over-squeeze / unripe squeeze / deep lance / snapped hair
//   ripen    { lesion }                                  a warm compress matured it
//   bead     { lesion, x, y }  +  bounce { x, y, speed, r, n, kind }       milium pearl
//   hair     { lesion, out, len, tension, done? }        ingrown hair being pulled       snap { lesion, kind }
// NEW (review round 2, all additive)
//   cue      { lesion, id, tool? }                       a coaching cue switched on for this lesion. ids:
//                                                          'dry'    grip is empty: let go and squeeze again
//                                                          'stuck'  a clog / snag is being leaned on: wiggle or pinch harder
//                                                          'sealed' no way out yet (tool: 'lancet')     'deep' (tool: 'compress')
//                                                          'unripe' not ready (tool: 'compress')        'tweeze' (tool: 'tweezers')
//                                                          'done'   it is empty, ease off (positive)
//            The current cue is also readable every frame as lesion.cue / lesion.cueTool (null when none).
//   burst    gains { over?: true (pressure above the sweet band: sprays and bleeds), speed?: jet speed, strokes? }
//   cleared  gains { strokes?, over?, passive?, time? } for the grader
//   lesion.sweet -> [lo, hi] | null   the real sweet band of the pressure ring (null = no band right now)
//   lesion.inGrace -> true for a moment after it is cleared while the player is still holding (no pain / no red ring)
// NEW (squeeze-feel round, all additive)
//   hint     { lesion, id, tool?, text }                 a contextual how-to line, fired the moment the wrong thing is tried
//                                                          (also sent straight to hud.toast(text, 'tip') when the HUD has one)
//   snag     gains { futile: true, reason } for the creaks of a lesion that cannot give yet (sealed / unripe)
//   burst    gains { k: violence 0.45..1.6 relative to this lesion, strong: true when it deserves slow motion,
//                    spike?: it was popped by a sudden push, twin?: second chamber of a double whitehead }
//   lurch    gains { glug: true } for the pockets that break loose by themselves on a steady hold
//   surprise { lesion, kind: 'twin'|'chain'|'hair', from?, text }   something unexpected happened (floater + haptics in fx.js)
//   cleared  gains descriptor { ripeness, power, completeness, whole, clean, restraint, speed, strokes, spurts, time,
//                               style: ['one-squeeze'|'rhythm'|'gusher'|'double-jet'|'twin'|'long-worm'|'whole'|'hair'|
//                                       'gentle'|'lightning'|'chain'|...], labels: [vi strings, best first], finesse 0..1 }
//            and `quality` now folds that finesse in (1 - 0.22 * penalties - 0.2 * (1 - finesse)), so two penalty-free
//            clears no longer rate the same.
//   lesion.inGrace stays true for as long as the squeeze that cleared it is held (no time limit): pain / red ring
//   need a NEW squeeze on an empty lesion.
import { Prim } from '../deform.js';
import { clamp, damp, makeRng } from '../config.js';
import * as THREE from 'three';

const registry = new Map();
export function registerLesion(cls) { registry.set(cls.type, cls); }
export function lesionClass(type) { return registry.get(type); }
export function createLesion(type, ctx, id, x, y, rng, opts) {
  const cls = registry.get(type);
  if (!cls) throw new Error('unknown lesion type ' + type);
  return new cls(ctx, id, x, y, rng, opts || {});
}
export function lesionTypes() { return [...registry.keys()]; }
/** data for menus / codex / level design */
export function lesionCatalog() {
  return [...registry.values()].map(c => ({ type: c.type, label: c.label, footprint: c.footprint, tools: c.tools || ['squeeze'], sound: c.sound || {}, tier: c.tier || 1, blurb: c.blurb || '' }));
}

export const pick = (rng, v, size = 1) => Array.isArray(v) ? (v[0] + (v[1] - v[0]) * rng()) * size : v * size;
export const mix4 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
export const COL = {
  PUS: [0.97, 0.92, 0.70, 0.85], PUS_OLD: [0.92, 0.82, 0.50, 0.75], PUS_YELLOW: [0.95, 0.84, 0.42, 0.9], PUS_GREEN: [0.86, 0.86, 0.50, 0.85],
  BLOODY: [0.62, 0.18, 0.11, 0.95], SAC: [0.96, 0.86, 0.84, 0.75], SAC_VEIN: [0.84, 0.42, 0.40, 0.75],
  KERATIN: [0.96, 0.94, 0.86, 0.4],
};

const _n = new THREE.Vector3();

/** private random stream of one lesion (never touches the level rng, so layouts stay what they were) */
export function ownRng(id, x, y, salt = 0) { return makeRng(((Math.imul(id | 0, 2654435761) ^ Math.round((x + 16) * 7919) ^ Math.round((y + 16) * 104729)) + salt * 977) >>> 0); }
/** a contextual how-to line: bus 'hint' + a tip toast when the HUD has one. Rate-limited per key. */
export function hint(game, key, text, lesion = null, tool = null, every = 9) {
  if (!game || !text) return false;
  const now = game.time || 0, seen = game._hints || (game._hints = new Map()), last = seen.get(key);
  if (last && now >= last.t && now - last.t < every) return false;
  if (last && last.n >= 3 && now >= last.t) return false;                       // said three times: the player has heard it
  seen.set(key, { t: now, n: last && now >= last.t ? last.n + 1 : 1 });
  try { game.bus.emit('hint', { lesion, id: key, tool, text }); } catch (_) { /* listeners must not break the sim */ }
  try { if (game.playing !== false && game.hud && typeof game.hud.toast === 'function' && !(game.tutorial && game.tutorial.active)) game.hud.toast(text, 'tip', 3400); } catch (_) { /* optional */ }
  return true;
}
const HINTS = {
  sealed: 'Chưa có đường ra — lấy Kim chích mở nắp trước, rồi mới bóp nhé.',
  deep: 'Nang còn sâu và cứng — chườm khăn ấm cho mềm, rồi chích mở.',
  unripe: 'Nốt này chưa chín, bóp chỉ đau thôi — chườm ấm cho chín hoặc lăn đá lạnh cho xẹp.',
};

export class Lesion {
  static type = 'base';
  static label = 'Mụn';
  static footprint = 0.5;            // spacing radius used by the layout
  static tools = ['squeeze'];
  static sound = { burst: 'pop', flow: 'wet' };
  constructor(ctx, id, x, y, rng, opts = {}) {
    this.ctx = ctx; this.id = id; this.type = this.constructor.type;
    this.label = this.constructor.label;
    this.x = x; this.y = y; this.rng = rng; this.opts = opts;
    this.size = opts.size ?? 1;
    this.r = 0.5;                    // interaction radius
    this.state = 'idle';
    this.squeeze = 0;                // analog input 0..1, refreshed every frame by the active tool
    this.axis = 0;                   // pinch axis angle
    this.bias = { x: 0, y: 0 };      // set by the tool: points AWAY from the stronger pad (where the jet will lean)
    this.focus = null;               // set by precise tools: { x, y, r } area actually being pressed
    this.tension = 0;
    this.auto = 0; this.autoP = 0.85;  // scripted squeeze (forcePop / __game.squeeze)
    this.time = rng() * 10;
    this.cleared = false; this.drained = false;
    // ---- internal model
    this.vol = 1; this.wall = 1; this.P = 0; this.visc = 1; this.depth = 0.2; this.ripeness = 1;
    this.inflam = 0.5; this.pain = 0; this.trauma = 0; this.bruise = 0;
    this.flow = 0; this.flowKind = 'pus'; this.warmth = 0; this.cooled = 0;
    this.opened = false; this.penalties = 0; this.heal = 0;
    this.s = 0; this.ds = 0; this._ps = 0;
    this.prims = []; this._settle = 0.3; this.pullS = 0;
    this.cue = null; this.cueTool = null; this._cue = null; this._cueSaid = null; this._warnT = 0; this._warnAt = -9;
    this.strokes = 0; this.pump = 0; this._clearT = -1; this._relAfter = false; this.grabT = -1;
    this.own = ownRng(id, x, y);                                     // private randomness (toughness, surprises)
    this.futileT = 0; this._futTick = 0; this._warnN = 0; this.painMax = 0; this.finesse = 1; this.squeezeT = 0; this.spurts = 0;
  }
  /** switch a coaching cue on for this frame (the HUD reads lesion.cue; the bus event fires once per change) */
  say(id, tool = null) { this._cue = id; this._cueTool = tool; }
  /** just cleared and the player has not let go yet: the reward moment must not read as a mistake */
  get inGrace() { return this.cleared && !this._relAfter && this._clearT >= 0; }
  get sweet() { return undefined; }
  addPrim(x, y, r) { const p = this.ctx.deform.add(new Prim(x, y, r)); this.prims.push(p); return p; }
  /** remove everything this lesion put into the world (level change) */
  dispose() {
    const all = this.ctx.deform.prims;
    for (const p of this.prims) { const i = all.indexOf(p); if (i >= 0) all.splice(i, 1); }
    this.prims.length = 0;
  }
  setState(to) {
    if (to === this.state) return;
    const from = this.state; this.state = to;
    this.ctx.bus.emit('phase', { lesion: this, from, to });
  }
  /** opening position (ox, oy default to the centre) */
  get ox() { return this._ox ?? this.x; } set ox(v) { this._ox = v; }
  get oy() { return this._oy ?? this.y; } set oy(v) { this._oy = v; }
  /** world position + outward direction of the opening; leans away from the stronger pad */
  pore(tilt = 0.25, x = this.ox, y = this.oy) {
    const D = this.ctx.deform;
    D.normalAt(x, y, _n);
    const a = this.rng() * 6.283, b = this.bias, f = this.freeSpace(x, y);
    // (biased up-screen / sideways: the camera looks from the -y side, so that is where arcs read best — and towards the
    //  part of the screen that is actually free: away from the nearer edge, less "up" when the lesion sits high)
    // (portrait phone: the fingertips come in from both sides, so the free space is UP — sideways arcs land on a finger)
    const kx = f.portrait ? 0.5 : 1, ky = f.portrait ? 1.7 : 1;
    const d = { x: _n.x + (Math.cos(a) * tilt * 0.8 * (1 - 0.5 * Math.abs(f.x)) + f.x * tilt * 0.9) * kx + b.x * tilt * 2.2, y: _n.y + (Math.abs(Math.sin(a)) * tilt * 0.5 + tilt * 0.4) * f.y * ky + b.y * tilt * 2.2, z: _n.z };
    const l = Math.hypot(d.x, d.y, d.z); d.x /= l; d.y /= l; d.z /= l;
    return { pos: { x, y, z: D.heightAt(x, y) }, dir: d };
  }
  /** where on screen there is room for a jet from (x, y): x -1..1 (left / right), y 0.25..1.3 (how much "up" is free) */
  freeSpace(x, y) {
    const out = { x: 0, y: 1 };
    try {
      const R = this.ctx.renderer, s = R.worldToScreen(x, y), W = R.cssW, H = R.cssH;
      if (!(W > 0 && H > 0) || !isFinite(s.x) || !isFinite(s.y)) return out;
      out.x = clamp((W / 2 - s.x) / (W * 0.32), -1, 1);
      out.y = clamp((s.y - 150) / (H * 0.3), 0.25, 1.3);
      out.portrait = H > W * 1.25;
    } catch (_) { /* no camera yet */ }
    return out;
  }
  /** reads the analog input; call once per update */
  input(dt) {
    if (this.auto > 0) { this.auto -= dt; this.squeeze = Math.max(this.squeeze, this.autoP); }
    const s = clamp(this.squeeze, 0, 1);
    this.ds = damp(this.ds, (s - this._ps) / Math.max(dt, 1e-4), 18, dt);
    this._ps = s; this.s = s; this.P = s;
    this.warmth = Math.max(0, this.warmth - dt * 0.035);
    this.cooled = Math.max(0, this.cooled - dt * 0.05);
    this.pain = damp(this.pain, 0, 2.2, dt);
    this.bruise = Math.max(0, this.bruise - dt * 0.01);
    this.flow = 0;
    if (s > 0.02) this._settle = 0.6; else this._settle -= dt;
    if (s > 0.05 && this.grabT < 0) this.grabT = this.time;
    if (s > 0.12) this.squeezeT += dt;
    if (this.cleared && s < 0.1) this._relAfter = true;
    if (!this.cleared && this.pain > this.painMax) this.painMax = this.pain;
    this.futileT = Math.max(0, this.futileT - dt * 2.5);
    // cues are re-asserted every frame by whoever needs them
    const c = this._cue; this._cue = null;
    if (c !== this.cue) { this.cue = c; this.cueTool = c ? this._cueTool : null; if (c && (c !== this._cueSaid || this.time - (this._cueAt || -9) > 2.5)) { this._cueSaid = c; this._cueAt = this.time; this.ctx.bus.emit('cue', { lesion: this, id: c, tool: this.cueTool }); } }
    if (!c && this._cueSaid && this.time - (this._cueAt || 0) > 4) this._cueSaid = null;
    return s;
  }
  update(dt) { this.time += dt; }

  // ---- things tools can do to a lesion (all optional; return falsy when it makes no sense)
  /** lancet: depth 0..1. returns { ok, quality, deep, reason } */
  lance(depth = 0.3) { return { ok: false, reason: 'no-need' }; }
  /** warm compress held over it */
  warm(dt, k = 1) { this.warmth = Math.min(1, this.warmth + dt * 0.3 * k); this._settle = 0.6; }
  /** soothing gel / ice. returns the amount of redness removed this frame */
  soothe(dt, k = 1) {
    this.cooled = Math.min(1, this.cooled + dt * 0.6 * k); this._settle = 0.6;
    const before = this.inflam;
    this.inflam = Math.max(0.12, this.inflam - dt * 0.22 * k);
    this.bruise = Math.max(0, this.bruise - dt * 0.2 * k);
    if (this.drained) this.heal += dt * 3 * k;
    return before - this.inflam;
  }
  /** tweezers: returns a handle { lesion, kind, pos(), pull(target, dt) -> { len, tension, snapped, done }, release() } */
  grab(w) { return null; }
  /** pore strip peeled over it; `inside(x, y)` tests the strip footprint. returns number of plugs taken */
  strip(inside, quality) { return 0; }

  /** squeezing something that cannot give yet: it must still ANSWER (creaks, quiver, a throb of tension), never sit there dead */
  futile(dt, s, reason) {
    const { bus } = this.ctx, p = this.prim, t = this.time;
    const w = 0.5 + 0.5 * Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1);
    this.futileT = clamp(0.14 + 0.34 * s + 0.16 * w, 0, 0.56);
    if (p) { const q = 0.011 * s * (0.4 + 0.6 * w); p.wx = Math.sin(t * 34) * q; p.wy = Math.cos(t * 29 + 1) * q; }
    this._futTick -= dt * (0.6 + s);
    if (this._futTick <= 0) {
      this._futTick = 0.45 + 0.5 * this.own();
      bus.emit('snag', { lesion: this, need: 0.25 + 0.3 * s, strength: 0.22 + 0.35 * s, futile: true, reason });
    }
  }
  /** squeezing something that should not be squeezed (unripe / sealed / already empty) */
  hurt(dt, s, reason, rate = 1, tool = null) {
    const now = this.time || 0;
    if (reason === 'sealed' || reason === 'unripe' || reason === 'deep') {
      // say what is wrong straight away, and how to fix it. The FIRST attempt never costs anything; after that the damage
      // only starts once the hint has been up for a while
      if (s < 0.12) return;
      const want = tool || (reason === 'sealed' ? 'lancet' : 'compress');
      this.say(reason, want);
      this.futile(dt, s, reason);
      if (now - this._warnAt > 0.6) { this._warnN++; if (now - this._warnAt > 3) this._warnT = 0; }       // a new attempt
      this._warnAt = now; this._warnT += dt;
      const key = reason === 'sealed' && want === 'compress' ? 'deep' : reason;
      if (s > 0.2) hint(this.ctx.game, key + ':' + this.type, HINTS[key], this, want);
      if (this._warnN <= 1 || this._warnT < 1.3 || s < 0.3) { if (s > 0.3) this.pain = Math.max(this.pain, 0.12); return; }
    }
    if (s < 0.3) return;
    const k = s - 0.25;
    if (reason === 'oversqueeze') {            // only a NEW squeeze on an empty lesion can hurt: the hold that cleared it is the reward moment
      if (this.inGrace) { this.say('done'); return; }
      if (now - (this._hurtAt ?? -9) > 0.4) this._over = 0;
      this._hurtAt = now; this._over = (this._over || 0) + dt;
      if (this._over < 0.9) { this.say('done'); this.pain = Math.max(this.pain, clamp(k * 1.5, 0, 1) * 0.3 * this._over / 0.9); this.ctx.bus.emit('pain', { lesion: this, value: this.pain * 0.5, reason }); return; }
    }
    this.pain = Math.max(this.pain, clamp(k * 1.5, 0, 1));
    this.trauma += k * dt * rate / 1.35;
    this.inflam = Math.min(1.7, this.inflam + k * dt * 0.22);
    this.ctx.bus.emit('pain', { lesion: this, value: this.pain, reason });
    if (this.trauma >= 1) { this.trauma -= 1; this.penalize(reason); }
  }
  penalize(reason, bleed = 3) {
    const { fluid, bus, rng } = this.ctx;
    this.penalties++; this.bruise = Math.min(1, this.bruise + 0.4); this.inflam = Math.min(1.7, this.inflam + 0.25);
    if (bleed > 0) this.well('blood', bleed + 1, 0.032);
    bus.emit('penalty', { lesion: this, reason, severity: this.penalties, x: this.ox, y: this.oy });
  }
  forcePop() { this.auto = 3.0; this.autoP = 0.9; }
  /** scripted squeeze for tests: hold `pressure` for `seconds` */
  script(pressure, seconds) { this.autoP = clamp(pressure, 0, 1); this.auto = seconds; }
  /** true while the lesion needs the deformation field refreshed */
  get busy() { return (this.state !== 'idle' && this.state !== 'healed') || this._settle > 0; }
  get quality() { return clamp(1 - 0.22 * this.penalties - 0.2 * (1 - clamp(this.finesse, 0, 1)), 0, 1); }
  /** rich description of how this clear went (subclasses add their own facts through `d`) */
  describe(d = {}) {
    const time = this.grabT >= 0 ? this.time - this.grabT : 0, c01 = (v) => clamp(v, 0, 1);
    const scripted = !!this.forced || this.auto > 0;
    const out = Object.assign({
      ripeness: c01(this.ripeness), power: 0.6, completeness: 1, whole: null,
      clean: c01(1 - 0.5 * this.penalties - 0.35 * this.bruise), restraint: c01(1 - this.painMax * 0.8 - 0.3 * this.penalties),
      speed: 0.6, strokes: this.strokes, spurts: this.spurts, time, style: [], labels: [],
    }, d);
    const st = out.style, lb = out.labels, tag = (id, text, front) => { if (!st.includes(id)) { if (front) { st.unshift(id); lb.unshift(text); } else { st.push(id); lb.push(text); } } };
    if (this.penalties === 0 && this.painMax < 0.15 && out.restraint > 0.85) tag('gentle', 'Êm như ru, khách không nhăn mặt');
    if (out.speed > 0.85 && this.penalties === 0) tag('lightning', 'Nhanh như chớp!');
    if (this.chained) tag('chain', 'Ăn theo nốt bên cạnh!');
    if (out.finesse === undefined) out.finesse = c01(0.34 * out.power + 0.3 * out.restraint + 0.16 * out.clean + 0.2 * Math.max(out.speed, out.completeness * 0.6));
    if (scripted) out.finesse = 1;
    out.finesse = c01(out.finesse);
    return out;
  }
  markCleared(extra) {
    if (this.cleared) return;
    let d = null;
    try { d = this.describe(extra && extra.facts); this.finesse = d.finesse; } catch (_) { d = null; }
    if (extra && extra.facts) { extra = Object.assign({}, extra); delete extra.facts; }
    this.cleared = true; this.drained = true; this._clearT = this.time; this._relAfter = this.s < 0.1; this.pain = 0;
    this.ctx.bus.emit('cleared', Object.assign({ lesion: this, type: this.type, quality: this.quality, penalties: this.penalties, clean: this.penalties === 0, strokes: this.strokes, time: this.grabT >= 0 ? this.time - this.grabT : 0, descriptor: d, style: d ? d.style : [], styleLabel: d && d.labels[0] || '' }, extra));
  }
  /** plain-data snapshot (debug hook / HUD) */
  info() {
    const f = (v) => Math.round(v * 1000) / 1000;
    return { id: this.id, type: this.type, label: this.label, x: this.x, y: this.y, r: this.r, state: this.state, vol: f(this.vol), wall: f(this.wall), P: f(this.P), visc: f(this.visc), depth: f(this.depth), ripeness: f(this.ripeness), inflam: f(this.inflam), pain: f(this.pain), trauma: f(this.trauma), flow: f(this.flow), opened: this.opened, cleared: this.cleared, penalties: this.penalties };
  }

  // ---- matter helpers (feature-detect richer APIs from the matter owner, fall back to plain emit)
  /** a burst of airborne droplets in a cone (o: count, speed, spread, r, kind, duration?) */
  jet(pos, dir, o) {
    const { fluid, rng } = this.ctx;
    const n = Math.max(1, o.count | 0), kind = o.kind || 'pus', spread = o.spread ?? 0.5, sp0 = o.speed || 5, r0 = o.r || 0.03;
    if (fluid.emitJet) {
      // new fluid: one linked squirt (droplets stay joined by ligaments until they stretch too far)
      try {
        const dur = o.duration ?? 0.09;
        return fluid.emitJet({ pos: { x: pos.x, y: pos.y, z: pos.z + 0.03 }, dir, speed: sp0, rate: n / dur, duration: dur, r: r0, kind, spread: o.rawSpread ?? spread * 0.6, wag: o.wag ?? 0.2, decay: o.decay ?? 0.5, bloodMix: o.bloodMix, serumMix: o.serumMix, prewarm: o.prewarm, mist: o.mist, aim: o.aim });
      } catch (_) { /* fall through */ }
    }
    for (let i = 0; i < n; i++) {
      const sp = sp0 * rng.range(0.35, 1.15), a = rng() * 6.283, c = rng.range(0, spread);
      fluid.emit({ x: pos.x, y: pos.y, z: pos.z + 0.03, vx: (dir.x + Math.cos(a) * c) * sp, vy: (dir.y + Math.sin(a) * c) * sp, vz: dir.z * sp, r: r0 * rng.range(0.5, 1.35), kind, air: true });
    }
    return null;
  }
  /** blood / serum welling up at the opening */
  well(kind, n, r = 0.034) {
    const { fluid, rng } = this.ctx;
    if (fluid.emitWell) { try { return fluid.emitWell({ x: this.ox, y: this.oy, total: n, rate: 7, r, kind, spread: 0.03 }); } catch (_) { /* fall through */ } }
    for (let i = 0; i < n; i++) this.bead(kind, r * rng.range(0.7, 1.2), 0.03);
    return null;
  }
  /** a landed bead near the opening */
  bead(kind, r, spread = 0.03, push = 0) {
    const rng = this.ctx.rng, a = rng() * 6.283, d = spread * rng.range(0.4, 1.3);
    return this.ctx.fluid.emit({ x: this.ox + Math.cos(a) * d, y: this.oy + Math.sin(a) * d - 0.008, vx: Math.cos(a) * push, vy: Math.sin(a) * push - push * 0.5, r, kind });
  }
  /** droplets aimed at the camera lens */
  lensShot(pos, n, r) {
    const { fluid, rng, renderer } = this.ctx, cam = renderer.camera.position;
    for (let i = 0; i < n; i++) {
      // (never in the middle of the picture: the drops land out towards the sides, clear of the lesion and its jet)
      const tx = cam.x + (rng() < 0.5 ? -1 : 1) * rng.range(0.55, 1.05) * 0.28 * cam.z, ty = cam.y + rng.range(-0.5, 1.4) * 0.3 * cam.z, tz = cam.z;
      const l = Math.hypot(tx - pos.x, ty - pos.y, tz - pos.z), sp = rng.range(9, 14);
      fluid.emit({ x: pos.x, y: pos.y, z: pos.z, vx: (tx - pos.x) / l * sp, vy: (ty - pos.y) / l * sp, vz: (tz - pos.z) / l * sp, r: rng.range(0.03, 0.05) * r, kind: 'pus', air: true, lens: true });
    }
  }
}
