// Tools are pluggable objects in a registry. Interface:
//   { id, label, hint, down(pt) -> captured?, second(pt), bracket(ptA, ptB), up(pt), tap(pt), update(dt), cancel(), busy }
// 'down' returns true when the tool captures the gesture (otherwise the input layer pans the camera).
//
//   registerTool(cls) / toolCatalog() -> [{ id, label, hint, order }] / createTools(game) -> { id: tool }
//   installTools(game)   adds any registered tool main.js did not create itself (safe to call repeatedly)
//
// Tools: squeeze (fingers) · extractor (steel loop) · lancet · tweezers · wipe (cotton) · compress (warm towel)
//        strip (pore strip) · gel (cold globe / soothing gel)
//
// BUS EVENTS emitted here
//   tool     { tool, action, lesion?, pressure 0..1, flowRate, kind, volume, quality, x, y, ... }   every frame a tool is doing something
//            actions: squeeze | press | aim | prick | pull | grab | miss | snap | wipe | warm | soothe | lay | set | peel | reveal
//   grab     { lesion, pt, tool }      pinch { lesion, ptA, ptB }      release { lesion, value, tool }   (existing; pinch gained the two pointers)
//   A pinch is judged in SCREEN space against where the lesion was when the fingers landed, so the camera is
//   free to zoom / reframe during it without changing the pressure. Lifting one pinch finger drops back to a
//   one-finger hold on the other (pressure kept); putting it back resumes the pinch.
//   wipe     { x, y, speed, removed }                                                              (existing)
//   compress { x, y, heat, lesions }   steam / lens fog driver
//   strip    { phase: 'lay'|'set'|'peel'|'done'|'gone', progress, count, quality, x, y }
//   soothe   { x, y, amount, lesion }  redness calmed this frame (bonus)
import * as THREE from 'three';
import { CONFIG, clamp, damp, smooth, lerp } from './config.js';
//
// SQUEEZE-FEEL ROUND — the one-finger squeeze is as analog as the pinch. Pressure of a lone thumb =
//     hold        a plateau that builds in under a second and then leans in a little further
//   + press       how much the contact patch has grown since touchdown (pt.press: a thumb flattens as it pushes)
//   + pump        pushing towards the lesion / rhythmic re-presses
//   + knead       small circles or a wiggle on the spot (turning of the finger's path)
//   + force       real pressure hardware where there is any
//   `tool` events gain { knead, press }; lesion.pump carries pump + knead into the burst (a worked pop is a bigger pop).
//   While one finger holds a lesion, a second finger anywhere near joins as a pinch (never a camera zoom); a finger that
//   was lifted for a beat resumes the same pinch. After a lesion is cleared the grip eases by itself and stays eased
//   until the player lets go (no pain on the reward moment).
//   hint { id, text, tool }   (through lesions/base.js hint) when a tool is used on something it cannot do
import { solidMaterial, setFade, wipeDebris } from './lesions/solids.js';
import { hint } from './lesions/base.js';

const REG = new Map();
export function registerTool(cls) { REG.set(cls.id, cls); }
export function toolCatalog() { return [...REG.values()].map(c => ({ id: c.id, label: c.label, hint: c.hint, order: c.order })).sort((a, b) => a.order - b.order); }
function hookReset(game, list) {
  if (game._toolReset) { game._toolReset.push(...list); return; }
  game._toolReset = [...list];
  const reset = () => { for (const t of game._toolReset) { try { t.cancel && t.cancel(); t.reset && t.reset(); } catch (_) { /* optional */ } } try { wipeDebris(); } catch (_) { /* none */ } const P = game.deform.pads; P._owner = null; P.visual = undefined; };
  game.bus.on('level:start', reset);
}
export function createTools(game) { const t = {}; for (const [id, cls] of REG) t[id] = new cls(game); hookReset(game, Object.values(t)); return t; }
export function installTools(game) {
  if (!game.tools) game.tools = {};
  // (the game shell may already have created them under its own ids, e.g. squeeze -> fingers)
  const have = new Set(); for (const k in game.tools) { have.add(k); if (game.tools[k] && game.tools[k].id) have.add(game.tools[k].id); }
  const made = [];
  for (const [id, cls] of REG) if (!have.has(id)) made.push(game.tools[id] = new cls(game));
  if (made.length) hookReset(game, made);
  return game.tools;
}

function findLesion(game, w, slack = 1.45, extra = 0.12) {
  let best = null, bd = 1e9;
  for (const l of game.lesions) {
    const d = Math.hypot(l.x - w.x, l.y - w.y);
    if (d < l.r * slack + extra && d < bd) { best = l; bd = d; }
  }
  return best;
}
/** where a pointer-following tool works: a little above a touching finger so the tip stays visible */
function aim(game, pt) {
  if (!pt.touch) return pt.world;
  const R = game.renderer;
  if (pt.anchor) {
    // a touch that landed ON the blemish (see pick): while the camera glides in for the grab, the tip stays where it
    // took hold and only moves with the finger's TRAVEL — the reframing cannot drag it off. When the camera has
    // settled, the tip is simply a fixed distance from the finger again (whatever that distance has become).
    const k = 1 / R.pxPerUnit(), d = game.director;
    _aim.x = pt.anchor.x + (pt.x - pt.sx) * k; _aim.y = pt.anchor.y - (pt.y - pt.sy) * k / Math.cos(CONFIG.camTilt);
    if (d && d.goal && d.held) return _aim;
    try { R.updateCamera(); } catch (_) { /* matrices are fresh enough */ }
    const sc = R.worldToScreen(_aim.x, _aim.y);
    pt.aimOff = { x: sc.x - pt.x, y: sc.y - pt.y }; pt.anchor = null;
  }
  const o = pt.aimOff;
  return R.screenToWorld(pt.x + (o ? o.x : 0), pt.y + (o ? o.y : -54));
}
const _aim = { x: 0, y: 0, z: 0 };
/** which lesion a pointer tool lands on: the one under the tip (a little above a touching finger) or, failing that /
 *  when it is the better hit, the one under the finger itself — at the zoom a client starts in a blemish is only ~35 px
 *  wide and 54 px is most of a world unit. Hit radius never drops below ~20 px on a touch screen.
 *  Returns { lesion, w } (w = world point the tip starts at; a hit under the finger snaps to the lesion's head). */
function pick(game, pt, slack, extra) {
  const w = aim(game, pt);
  if (!pt.touch) { const l = findLesion(game, w, slack, extra); return l ? { lesion: l, w } : null; }
  const ex = Math.max(extra, 20 / game.renderer.pxPerUnit());
  const a = findLesion(game, w, slack, ex), b = findLesion(game, pt.world, slack, ex);
  if (!a && !b) return null;
  const da = a ? Math.hypot(a.x - w.x, a.y - w.y) / a.r : 1e9, db = b ? Math.hypot(b.x - pt.world.x, b.y - pt.world.y) / b.r : 1e9;
  if (a && (a === b || da <= db)) return { lesion: a, w: { x: w.x, y: w.y } };
  pt.anchor = { x: b.ox ?? b.x, y: b.oy ?? b.y }; pt.sx = pt.x; pt.sy = pt.y;
  return { lesion: b, w: { x: pt.anchor.x, y: pt.anchor.y } };
}
const lanceRange = (l) => (l.t && l.t.lance) || l.lanceRange || null;
const METAL = { color: [0.78, 0.80, 0.84], metal: 1, gloss: 0.86 };
const _va = { x: 0, y: 0 }, _vb = { x: 0, y: 0 };
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
function orient(obj, dir) { _a.set(dir.x, dir.y, dir.z).normalize(); obj.quaternion.setFromUnitVectors(_up, _a); }

class Tool {
  static id = 'tool'; static label = ''; static hint = ''; static order = 99;
  constructor(game) { this.game = game; this.id = this.constructor.id; this.label = this.constructor.label; this.hint = this.constructor.hint; this.pt = null; }
  down() { return false; } second() { return false; } up(pt) { if (pt === this.pt) { this.pt = null; this.disown(); } } tap() { return false; } update() {} cancel() { this.pt = null; this.disown(); }
  get busy() { return false; }
  get active() { return this.game.tool === this; }
  own(visual = 'none') { const P = this.game.deform.pads; if (P._owner && P._owner !== this) return null; P._owner = this; P.active = true; P.visual = visual; return P; }
  disown() { const P = this.game.deform.pads; if (P._owner === this) { P._owner = null; P.active = false; } }
  /** true when the renderer draws fingers / loop / needle itself from deform.pads (+ pads.visual) */
  get native() { return typeof this.game.renderer.setImplement === 'function'; }
  add(mesh, shadow = true) { mesh.visible = false; mesh.frustumCulled = false; if (shadow && mesh.isMesh) mesh.layers.enable(1); this.game.renderer.scene.add(mesh); return mesh; }
  emit(action, data) { this.game.bus.emit('tool', Object.assign({ tool: this.id, action, pressure: 0, flowRate: 0, kind: null, volume: 0, quality: 1 }, data)); }
  report(action, l, pressure, quality = 1, extra) { this.emit(action, Object.assign({ lesion: l, pressure, flowRate: l ? l.flow : 0, kind: l ? l.flowKind : null, volume: l ? l.vol : 0, quality, x: l ? l.x : 0, y: l ? l.y : 0 }, extra)); }
}

// shared driver for the two "pads" the renderer dents the skin with
function pads(game) { return game.deform.pads; }
function pressPads(P, s, l, dt, k = 1) {
  P.depth = damp(P.depth, (0.035 + 0.10 * s) * k, 18, dt);
  P.bulge = damp(P.bulge, 0.10 * s * (l.r / 0.5) * k, 14, dt);
  P.blanch = damp(P.blanch, 0.25 + 0.65 * s, 12, dt);
  P.fold = damp(P.fold, 0.016 * s, 12, dt);
  P.flush = damp(P.flush, 0, 6, dt);
}
function relaxPads(P, dt) {
  P.depth = damp(P.depth, 0, 16, dt); P.bulge = damp(P.bulge, 0, 12, dt); P.blanch = damp(P.blanch, 0, 9, dt);
  P.fold = damp(P.fold, 0, 12, dt); P.flush = damp(P.flush, 0, 0.9, dt);
  if (P.depth < 0.0005) P.depth = 0;
  // drags relax back so the skin springs to its rest position
  P.a.lerp(P.a0, 1 - Math.exp(-14 * dt)); P.b.lerp(P.b0, 1 - Math.exp(-14 * dt));
}

// ------------------------------------------------------------------ two gloved fingertips
const GLOVES = { blue: [0.24, 0.42, 0.74], lilac: [0.50, 0.40, 0.72], black: [0.05, 0.05, 0.06], white: [0.90, 0.90, 0.86], skin: [0.86, 0.62, 0.50] };
function fingerGeometry() {
  const pts = [];
  for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI / 2; pts.push(new THREE.Vector2(Math.sin(a) * (1 - 0.06 * Math.cos(a)), 1 - Math.cos(a))); }
  pts.push(new THREE.Vector2(1.03, 1.7), new THREE.Vector2(1.0, 2.6), new THREE.Vector2(1.06, 3.3), new THREE.Vector2(1.04, 5), new THREE.Vector2(1.1, 14));
  return new THREE.LatheGeometry(pts, 26);
}
export class SqueezeTool extends Tool {
  static id = 'squeeze'; static label = 'Nặn tay'; static order = 1;
  static hint = 'Giữ lên nốt mụn để bóp. Nhấn nhịp, lắc nhẹ hoặc kéo về phía nốt mụn để bóp mạnh hơn — hoặc dùng hai ngón kẹp lại.';
  constructor(game) {
    super(game);
    this.lesion = null; this.mode = null; this.hold = 0; this.s = 0; this.pump = 0; this.quality = 1;
    this.ptA = null; this.ptB = null; this.memo = null; this.knead = 0; this.kAng = null; this.press = 0;
    this.meshes = [];
    if (!this.native) {       // fallback fingertips (the renderer normally draws gloved fingers from the pad state)
      this.padMat = solidMaterial(game.renderer, { color: GLOVES.blue, gloss: 0.55, sss: [0.05, 0.08, 0.16], fuzz: 0.25, pattern: 2, transparent: true, depthWrite: true });
      const geo = fingerGeometry();
      this.meshes = [new THREE.Mesh(geo, this.padMat), new THREE.Mesh(geo, this.padMat)];
      for (const m of this.meshes) { m.matrixAutoUpdate = false; this.add(m); }
    }
    this.alpha = 0;
  }
  setGlove(id, rgb) {
    const R = this.game.renderer;
    if (typeof R.setGlove === 'function') { R.setGlove(id, rgb); return; }
    const c = rgb || GLOVES[id] || (id === 'bare' ? GLOVES.skin : GLOVES.blue);
    if (this.padMat) this.padMat.uniforms.uColor.value.set(c[0], c[1], c[2], 1);
  }
  /** true while the fingers are on a lesion (the input layer then never turns extra fingers into a zoom) */
  get holding() { return !!this.lesion && this.mode !== 'script'; }
  down(pt) {
    const l = findLesion(this.game, pt.world);
    if (!l) return false;
    this.begin(l, pt);
    return true;
  }
  begin(l, pt, quiet) {
    const g = this.game, P = pads(g);
    this.lesion = l; this.mode = pt ? 'single' : 'script'; this.hold = 0; this.ptA = pt; this.ptB = null; this.pump = 0; this.s = 0; this.kick = 0; this.knead = 0; this.kAng = null; this.press = 0;
    P.r = clamp(l.r * 0.8, 0.26, 0.55); P._owner = this; P.visual = 'fingers';
    // pads straddle the lesion on a near-horizontal axis (jets arc up-screen between them); the pad on the
    // pointer's side is "the thumb"
    let ang = (Math.random() - 0.5) * 0.7;
    if (pt) {
      const dx = pt.world.x - l.x, dy = pt.world.y - l.y, d = Math.hypot(dx, dy);
      if (d > l.r * 0.35) { ang = clamp(Math.atan2(dy, Math.abs(dx)), -0.85, 0.85); if (dx < 0) ang = Math.PI - ang; }
      this.px = pt.x; this.py = pt.y;
    }
    this.ax = Math.cos(ang); this.ay = Math.sin(ang);
    this.sep = l.r * 1.02 + P.r * 0.72;
    P.a0.set(l.x - this.ax * this.sep, l.y - this.ay * this.sep); P.b0.set(l.x + this.ax * this.sep, l.y + this.ay * this.sep);
    P.a.copy(P.a0); P.b.copy(P.b0);
    P.active = true;
    // a quick re-press keeps part of the pressure and adds a kick: rhythmic pressing pumps
    const m = this.memo;
    if (pt && m && m.lesion === l && g.time - m.t < 0.85) { this.s = m.s * 0.6; this.pump = Math.min(0.5, m.pump * 0.7 + 0.2); this.hold = 1.0; this.knead = (m.knead || 0) * 0.6; }
    this.pinchMemo = m && m.lesion === l && g.time - m.t < 0.85 ? m.pinch : null;
    if (!quiet) g.bus.emit('grab', { lesion: l, pt, tool: this.id });
  }
  /** scripted squeeze (tests / attract mode): shows the fingers and holds `pressure` for `seconds` */
  script(l, pressure, seconds) {
    if (this.lesion) this.release();
    l.script(pressure, seconds);
    this.begin(l, null, true);
  }
  // a second finger landed: real two-finger pinch if it brackets the lesion
  second(pt) {
    const l = this.lesion; if (!l || this.mode !== 'single') return false;
    const a = this.ptA.world, b = pt.world;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    // (a finger that was only lifted for a beat comes back as the same pinch wherever it lands nearby; a fresh second
    //  finger must roughly bracket the lesion — measured generously, the camera may have slid the lesion away from the thumb)
    const back = this.pinchMemo && this.game.time - this.pinchMemo.t < 1.2;
    if (Math.hypot(mx - l.x, my - l.y) > (back ? l.r * 3 + 1.2 : l.r * 2.2 + 0.6)) return false;
    // freeze the frame of reference: screen px relative to where the lesion is on screen right now
    const R = this.game.renderer, sc = R.worldToScreen(l.x, l.y), A = this.ptA;
    // ... and on the glass it must land near the lesion: a palm or the other thumb grazing a far corner is not a pinch
    // (close-up, the world-space test above lets through a finger hundreds of pixels away)
    if (isFinite(pt.x) && isFinite(sc.x) && Math.hypot(pt.x - sc.x, pt.y - sc.y) > Math.max(150, l.r * R.pxPerUnit() * 1.6 + 70)) return false;
    this.mode = 'pinch'; this.ptB = pt;
    const pm = this.pinchMemo, t = this.game.time;
    const dpx = Math.hypot(A.x - pt.x, A.y - pt.y);
    // (mx, my: where the midpoint of the two fingers sat relative to the lesion when they landed; after that only the
    //  fingers' motion relative to EACH OTHER counts — moving the whole hand, e.g. chasing the lesion as the camera
    //  reframes it, neither squeezes nor lets go)
    this.pin = { mx: (A.x + pt.x) / 2 - sc.x, my: (A.y + pt.y) / 2 - sc.y, ppu: R.pxPerUnit(), d0: Math.max(dpx, 40) };
    // a finger that was only lifted for a beat resumes the same pinch (rhythmic pumping), it does not start a slack one
    if (pm && t - pm.t < 0.9 && pm.d0 > this.pin.d0) this.pin.d0 = pm.d0;
    this.pinchMemo = null;
    const P = pads(this.game), va = this.virt(A, pt, _va), vb = this.virt(pt, A, _vb);
    P.a0.set(va.x, va.y); P.b0.set(vb.x, vb.y); P.a.copy(P.a0); P.b.copy(P.b0);
    this.d0 = Math.max(0.2, this.pin.d0 / this.pin.ppu);
    this.holdBase = this.s; this.hold = 0;
    this.game.bus.emit('pinch', { lesion: l, ptA: A, ptB: pt });
    return true;
  }
  /** a pinch finger in lesion-relative world units (frozen pinch frame, independent of the camera) */
  virt(pt, other, out) {
    const l = this.lesion, p = this.pin, k = 1 / (p.ppu * Math.cos(CONFIG.camTilt));
    out.x = l.x + ((pt.x - other.x) / 2 + p.mx) / p.ppu; out.y = l.y - ((pt.y - other.y) / 2 + p.my) * k;
    return out;
  }
  // two fingers landed either side of a lesion without touching it
  bracket(ptA, ptB) {
    const a = ptA.world, b = ptB.world;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const l = findLesion(this.game, mid, 1.0);
    if (!l) return false;
    const sep = Math.hypot(a.x - b.x, a.y - b.y);
    const px = l.r * 2 * this.game.renderer.pxPerUnit();
    if (sep > l.r * 5.5 + 1.0 || px < 20) return false;       // too wide or lesion too tiny on screen: that is a zoom
    if (this.lesion) this.release();
    this.begin(l, ptA, true);
    this.game.bus.emit('grab', { lesion: l, tool: this.id });
    return this.second(ptB);
  }
  up(pt) {
    if (pt !== this.ptA && pt !== this.ptB) return;             // a stray finger: not ours
    if (this.mode === 'pinch' && (pt === this.ptA || pt === this.ptB)) {
      // one pinch finger lifted: the other keeps holding (pressure kept); putting the finger back resumes the pinch
      const keep = pt === this.ptA ? this.ptB : this.ptA, P = pads(this.game), l = this.lesion;
      this.pinchMemo = { d0: this.pin.d0, t: this.game.time };
      this.mode = 'single'; this.ptA = keep; this.ptB = null; this.px = keep.x; this.py = keep.y; keep.sx = keep.x; keep.sy = keep.y; this.kAng = null;
      this.hold = Math.max(0.8, -0.8 * Math.log(Math.max(0.05, 1 - Math.min(this.s, 0.5) / 0.55)));       // the hold plateau picks up where the pinch was
      let ex = P.b.x - P.a.x, ey = P.b.y - P.a.y; const el = Math.hypot(ex, ey) || 1;
      this.ax = ex / el; this.ay = ey / el; this.sep = l.r * 1.02 + P.r * 0.72;
      P.a0.set(l.x - this.ax * this.sep, l.y - this.ay * this.sep); P.b0.set(l.x + this.ax * this.sep, l.y + this.ay * this.sep);
      this.pump = Math.max(this.pump, clamp(this.s - 0.5, 0, 0.4));
      return;
    }
    if (pt === this.ptA) this.release();
  }
  cancel() { this.release(); }
  release() {
    if (!this.lesion) return;
    const g = this.game, P = pads(g);
    P.flush = Math.max(P.flush, this.s);
    this.memo = { lesion: this.lesion, s: this.s, pump: this.pump, knead: this.knead, t: g.time, pinch: this.mode === 'pinch' && this.pin ? { d0: this.pin.d0, t: g.time } : this.pinchMemo };
    this.lesion.pump = 0;
    g.bus.emit('release', { lesion: this.lesion, value: this.s, tool: this.id });
    this.lesion = null; this.mode = null; this.s = 0; P.active = false; P._owner = null;
  }
  update(dt) {
    const g = this.game, P = pads(g), l = this.lesion, R = g.renderer;
    if (l) {
      this.hold += dt;
      let target = 0, quality = 1, kx = 0, ky = 0;
      if (this.mode === 'pinch') {
        const a = this.virt(this.ptA, this.ptB, _va), b = this.virt(this.ptB, this.ptA, _vb);
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        // closure: how far the fingers have come together since they touched down — in screen pixels, so the camera
        // may zoom in on the lesion while it is being pinched without touching the pressure
        const dpx = Math.hypot(this.ptA.x - this.ptB.x, this.ptA.y - this.ptB.y), d0 = this.pin.d0;
        const closure = clamp((d0 - dpx) / Math.max(d0 - Math.max(d0 * 0.45, 44), 24), 0, 1);
        // the drawn pads follow the fingers but never ride up onto the dome
        const half = Math.max(d * 0.5, (l.r * 1.02 + P.r * 0.72) * (1 - 0.40 * closure)), dd = d || 1;
        const cx0 = (a.x + b.x) / 2, cy0 = (a.y + b.y) / 2, ux = (b.x - a.x) / dd, uy = (b.y - a.y) / dd;
        P.a.set(cx0 - ux * half, cy0 - uy * half); P.b.set(cx0 + ux * half, cy0 + uy * half);
        // straddle: the lesion sits between the pads, and they push from opposite sides
        const mx = (a.x + b.x) / 2 - l.x, my = (a.y + b.y) / 2 - l.y;
        // (straddling the visible head counts as much as straddling the centre: a boil's chambers open off-centre)
        const offHead = isFinite(l.ox) && isFinite(l.oy) ? Math.hypot((a.x + b.x) / 2 - l.ox, (a.y + b.y) / 2 - l.oy) : 1e9;
        const centred = 1 - smooth(0.35, 1.3, Math.min(Math.hypot(mx, my), offHead) / (l.r * 1.2 + 0.1));
        // "opposite sides" is judged about the point of the dome the pinch is aimed at (anywhere within its inner 60 %),
        // not only about the exact centre: a big boil can be milked from any side of its heads
        const ml = Math.hypot(mx, my), mk = ml > 1e-6 ? Math.min(1, l.r * 0.6 / ml) : 0;
        const cx = l.x + mx * mk, cy = l.y + my * mk;
        const la = Math.hypot(a.x - cx, a.y - cy) || 1, lb = Math.hypot(b.x - cx, b.y - cy) || 1;
        const opp = smooth(0.1, 0.8, -((a.x - cx) * (b.x - cx) + (a.y - cy) * (b.y - cy)) / (la * lb));
        quality = centred * opp;
        target = clamp(this.holdBase * Math.max(0.3, 1 - this.hold * 1.4) * Math.exp(-this.hold * 0.8) + closure * (0.2 + 0.8 * quality), 0, 1);
        kx = mx; ky = my;
      } else if (this.mode === 'script') {
        target = l.auto > 0 ? l.autoP : 0;
        if (l.auto <= 0 && this.s < 0.05) { this.release(); return this.update(dt); }
      } else if (!this.ptA) { this.release(); return this.update(dt); }
      else {
        // one finger / mouse. Holding builds to a plateau; the PLAYER works it higher: push towards the lesion, press
        // harder (the thumb flattens), knead in small circles, wiggle, or press rhythmically. Ease off and it decays.
        const pt = this.ptA, mx = pt.x - this.px, my = pt.y - this.py; this.px = pt.x; this.py = pt.y;
        const sc = R.worldToScreen(l.x, l.y);
        let rx = sc.x - pt.x, ry = sc.y - pt.y; const rd = Math.hypot(rx, ry);
        const unit = clamp(R.pxPerUnit() * l.r, 30, 90);              // px of travel that count as one firm push
        const mv = Math.hypot(mx, my), any = mv / unit;
        let inward = 0;
        if (rd > 14) { rx /= rd; ry /= rd; inward = (mx * rx + my * ry) / unit; }
        const gain = (inward > 0 ? inward * 0.6 : inward * 0.4) + Math.min(any, 0.5) * 0.15;
        this.pump = clamp(this.pump + gain, 0, 0.5);
        this.pump = Math.max(0, this.pump * Math.exp(-dt * 0.55) - dt * 0.16);
        // kneading: the path of the finger keeps TURNING (circles, figure-eights, a wiggle) without going anywhere
        if (mv > 1.2) {
          const a = Math.atan2(my, mx);
          if (this.kAng !== null) { let da = a - this.kAng; da = Math.atan2(Math.sin(da), Math.cos(da)); this.knead = clamp(this.knead + Math.min(Math.abs(da), 1.3) * 0.04 * Math.min(1, mv / 3.5), 0, 0.21); }
          this.kAng = a;
        }
        this.knead = Math.max(0, this.knead * Math.exp(-dt * 0.8) - dt * 0.06);
        // press depth from the contact patch (smoothed: radius reports are steppy)
        this.press = damp(this.press, pt.press || 0, 9, dt);
        const force = pt.force > 0 ? clamp((pt.force - 0.25) * 0.8, 0, 0.45) : 0;   // pressure-sensitive screens / pens
        // (a mouse has no second finger to pinch with: its steady hold is a little firmer than a lone thumb's.
        //  A hold that is kept up leans in a little more over the next seconds, so nothing is out of reach of patience.)
        const lean = 0.07 * smooth(1.8, 6, this.hold);
        const work = Math.max(this.pump, this.knead) + 0.5 * Math.min(this.pump, this.knead);      // (pumping and kneading overlap: they do not simply add up)
        target = clamp((pt.touch ? 0.53 : 0.64) * (1 - Math.exp(-this.hold / 0.8)) + lean + work + 0.3 * this.press + force, 0, 1);
        // the thumb kneads: pads follow the pointer
        kx = clamp((pt.x - pt.sx) / unit, -1, 1) * 0.2 * l.r; ky = -clamp((pt.y - pt.sy) / unit, -1, 1) * 0.2 * l.r;
      }
      if (l.inGrace) target *= 0.3;                               // it is out: the grip eases by itself (for as long as this hold lasts), nothing to crush
      const s = this.s = damp(this.s, target, target > this.s ? 10 : 5.5, dt);
      this.quality = quality; l.pump = this.mode === 'single' ? Math.min(0.6, this.pump + 0.6 * this.knead) : 0;
      if (this.mode !== 'pinch') {
        const travel = this.sep * 0.40 * smooth(0, 1, s);
        P.a.set(l.x - this.ax * (this.sep - travel) + kx, l.y - this.ay * (this.sep - travel) + ky);
        P.b.set(l.x + this.ax * (this.sep - travel) + kx, l.y + this.ay * (this.sep - travel) + ky);
      }
      l.squeeze = Math.max(l.squeeze, s);
      l.axis = Math.atan2(P.b.y - P.a.y, P.b.x - P.a.x);
      // matter leans away from the stronger (nearer) pad
      const bl = Math.hypot(kx, ky), bk = Math.min(1, bl / (l.r * 0.3 + 0.02));
      l.bias.x = damp(l.bias.x, bl > 1e-4 ? kx / bl * bk : 0, 8, dt); l.bias.y = damp(l.bias.y, bl > 1e-4 ? ky / bl * bk : 0, 8, dt);
      const T = l.tension || 0, shake = s * T * 0.006;          // trembling fingers near the limit
      P.a.x += (Math.random() - 0.5) * shake; P.b.x += (Math.random() - 0.5) * shake;
      pressPads(P, s, l, dt);
      this.alpha = damp(this.alpha, 1, 16, dt);
      this.report('squeeze', l, s, quality, { mode: this.mode, pump: this.pump, knead: this.knead, press: this.press });
    } else {
      if (!P._owner) relaxPads(P, dt);
      this.alpha = damp(this.alpha, 0, 12, dt);
    }
    this.drawFingers(P, dt);
  }
  drawFingers(P) {
    if (!this.meshes.length) return;
    const D = this.game.deform, vis = this.alpha > 0.02;
    for (const m of this.meshes) m.visible = vis;
    if (!vis) return;
    setFade(this.padMat, clamp(this.alpha * 1.4, 0, 1));
    let ex = P.b.x - P.a.x, ey = P.b.y - P.a.y; const el = Math.hypot(ex, ey) || 1; ex /= el; ey /= el;
    const w = P.r * 0.98, thick = P.r * 0.72, along = P.r * 0.98, lift = (1 - this.alpha) * 0.55;
    [P.a, P.b].forEach((q, i) => {
      const sgn = i ? 1 : -1, m = this.meshes[i];
      // the finger comes in from outside, raised off the skin, leaning towards the player
      const f = _a.set(ex * sgn * 0.74, ey * sgn * 0.74 - 0.22, 0.60).normalize();
      const n = _b.set(0, 0, 1).addScaledVector(f, -f.z).normalize();
      const side = _c.crossVectors(f, n);
      const cz = D.heightAt(q.x, q.y) - P.depth * 0.7;
      // contact patch is on the underside, about one radius back from the tip
      const ox = q.x - f.x * along * 0.95 + n.x * (thick * 0.93 + lift) - ex * sgn * P.r * 0.1, oy = q.y - f.y * along * 0.95 + n.y * (thick * 0.93 + lift) - ey * sgn * P.r * 0.1, oz = cz - f.z * along * 0.95 + n.z * (thick * 0.93 + lift);
      m.matrix.set(
        side.x * w, f.x * along, n.x * thick, ox,
        side.y * w, f.y * along, n.y * thick, oy,
        side.z * w, f.z * along, n.z * thick, oz,
        0, 0, 0, 1);
      m.matrixWorldNeedsUpdate = true;
    });
  }
  get busy() { const P = pads(this.game); return !!this.lesion || (!P._owner && (P.depth > 0 || P.flush > 0.004)) || (this.meshes.length > 0 && this.alpha > 0.02); }
}
registerTool(SqueezeTool);

// ------------------------------------------------------------------ comedone extractor (steel loop)
export class ExtractorTool extends Tool {
  static id = 'extractor'; static label = 'Cây nặn mụn'; static order = 2;
  static hint = 'Đặt vòng thép lên lỗ chân lông, ấn và miết qua. Chính xác, lực mạnh — hợp với mụn nhỏ.';
  constructor(game) {
    super(game);
    this.rr = 0.17; this.lesion = null; this.s = 0; this.boost = 0; this.alpha = 0; this.hold = 0;
    this.dir = new THREE.Vector2(1, 0); this.pos = new THREE.Vector3(); this.last = null;
    if (this.native) return;
    const mat = this.mat = solidMaterial(game.renderer, Object.assign({ transparent: true, depthWrite: true }, METAL));
    const grp = this.mesh = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(this.rr, this.rr * 0.17, 10, 36), mat);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.5, 8), mat);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 5, 12), mat);
    const hd = this.hd = new THREE.Vector3(0.62, -0.42, 0.66).normalize();
    orient(neck, hd); neck.position.copy(hd).multiplyScalar(0.25).add(new THREE.Vector3(hd.x, hd.y, 0).normalize().multiplyScalar(this.rr));
    orient(handle, hd); handle.position.copy(hd).multiplyScalar(0.5 + 2.5).add(new THREE.Vector3(hd.x, hd.y, 0).normalize().multiplyScalar(this.rr));
    grp.add(ring, neck, handle);
    this.add(grp);
  }
  down(pt) {
    const hit = pick(this.game, pt, 1.5, 0.25);
    if (!hit) return false;
    const w = hit.w, l = hit.lesion;
    this.pt = pt; this.lesion = l; this.hold = 0; this.s = 0; this.boost = 0; this.last = { x: w.x, y: w.y };
    const P = pads(this.game); P._owner = this; P.active = true; P.visual = 'extractor'; P.r = this.rr * 1.25;
    P.a0.set(w.x - this.rr, w.y); P.b0.set(w.x + this.rr, w.y); P.a.copy(P.a0); P.b.copy(P.b0);
    this.game.bus.emit('grab', { lesion: l, pt, tool: this.id });
    return true;
  }
  up(pt) { if (pt === this.pt) this.release(); }
  cancel() { this.release(); }
  release() {
    if (!this.pt) return;
    const P = pads(this.game);
    if (this.lesion) this.game.bus.emit('release', { lesion: this.lesion, value: this.s, tool: this.id });
    this.pt = null; this.lesion = null; this.s = 0;
    if (P._owner === this) { P._owner = null; P.active = false; P.a0.copy(P.a); P.b0.copy(P.b); }
  }
  update(dt) {
    const g = this.game, D = g.deform;
    if (this.pt) {
      const w = aim(g, this.pt), P = pads(g);
      this.hold += dt;
      // retarget when the loop is dragged onto another pore
      const near = findLesion(g, w, 1.2, 0.2);
      if (near && near !== this.lesion) this.lesion = near;
      const l = this.lesion;
      const mvx = w.x - this.last.x, mvy = w.y - this.last.y, mv = Math.hypot(mvx, mvy);
      this.last.x = w.x; this.last.y = w.y;
      if (mv > 0.002) { const k = 1 - Math.exp(-dt * 14); this.dir.x += (mvx / mv - this.dir.x) * k; this.dir.y += (mvy / mv - this.dir.y) * k; this.dir.normalize(); }
      const d = Math.hypot(w.x - l.x, w.y - l.y);
      const cover = clamp(1.15 - d / (l.r * 0.85 + this.rr), 0, 1);
      // pressing in ramps quickly; dragging the loop across the pore adds the real force
      this.boost = clamp(this.boost + Math.min(mv, 0.08) * 2.6, 0, 0.55);
      this.boost = Math.max(0, this.boost - dt * 0.5);
      const fit = clamp(0.5 / l.r, 0.4, 1.1);                 // made for small things
      if (fit < 0.72 && this.hold > 0.5 && !l.cleared) hint(g, 'loop-big:' + l.type, 'Vòng thép chỉ hợp mụn nhỏ — nốt to thế này dùng tay nặn mới đủ lực.', l, 'squeeze');
      const force = this.pt.force > 0 ? clamp((this.pt.force - 0.25) * 0.6, 0, 0.3) : 0;
      const target = clamp(Math.pow(cover, 0.7) * (0.52 * (1 - Math.exp(-this.hold / 0.35)) + this.boost + force) * fit, 0, 1);
      const s = this.s = damp(this.s, target, 12, dt);
      l.squeeze = Math.max(l.squeeze, s);
      l.focus = { x: w.x, y: w.y, r: this.rr * 2.4 };
      l.bias.x = damp(l.bias.x, this.dir.x * Math.min(1, this.boost * 3), 8, dt); l.bias.y = damp(l.bias.y, this.dir.y * Math.min(1, this.boost * 3), 8, dt);
      P.r = this.rr * 1.25;
      P.a.set(w.x - this.dir.x * this.rr * 1.15, w.y - this.dir.y * this.rr * 1.15); P.b.set(w.x + this.dir.x * this.rr * 1.15, w.y + this.dir.y * this.rr * 1.15);
      P.a0.lerp(P.a, 1 - Math.exp(-dt * 6)); P.b0.lerp(P.b, 1 - Math.exp(-dt * 6));
      pressPads(P, s, l, dt, 0.8);
      this.pos.set(w.x, w.y, D.heightAt(w.x, w.y) + 0.035 - 0.03 * s);
      this.report('press', l, s, cover, { x: w.x, y: w.y });
    }
    const m = this.mesh; if (!m) return;
    this.alpha = damp(this.alpha, this.pt ? 1 : 0, 14, dt);
    m.visible = this.alpha > 0.02;
    if (m.visible) { setFade(this.mat, clamp(this.alpha * 1.3, 0, 1)); m.position.copy(this.pos); m.position.z += (1 - this.alpha) * 0.4; }
  }
  get busy() { return !!this.pt || this.alpha > 0.02; }
}
registerTool(ExtractorTool);

// ------------------------------------------------------------------ lancet
export class LancetTool extends Tool {
  static id = 'lancet'; static label = 'Kim chích'; static order = 3;
  static hint = 'Chạm nhanh để chích nông. Giữ lâu hơn để chích sâu (cho nang sâu) — sâu quá là chảy máu.';
  constructor(game) {
    super(game);
    this.lesion = null; this.hold = 0; this.depth = 0; this.alpha = 0; this.out = 0; this.tip = new THREE.Vector3();
    if (this.native) return;
    const mat = this.mat = solidMaterial(game.renderer, Object.assign({ transparent: true, depthWrite: true }, METAL));
    const grp = this.mesh = new THREE.Group();
    const needle = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.7, 10), mat); needle.rotation.x = Math.PI; needle.position.y = 0.35;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.026, 0.25, 10), mat); hub.position.y = 0.82;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 4.5, 12), solidMaterial(game.renderer, { color: [0.20, 0.52, 0.50], gloss: 0.6, transparent: true, depthWrite: true })); body.position.y = 0.95 + 2.25;
    this.bodyMat = body.material;
    grp.add(needle, hub, body);
    this.axis = new THREE.Vector3(0.5, -0.38, 0.78).normalize();
    orient(grp, this.axis);
    this.add(grp);
  }
  down(pt) {
    const hit = pick(this.game, pt, 1.1, 0.15);
    if (!hit) return false;
    const l = hit.lesion;
    this.pt = pt; this.lesion = l; this.hold = 0; this.depth = 0.3; this.out = 0;
    if (this.native) {
      const P = this.own('lancet');
      if (P) { P.r = 0.05; P.a0.set(l.ox, l.oy); P.b0.set(l.ox + 0.001, l.oy); P.a.copy(P.a0); P.b.copy(P.b0); P.bulge = 0; P.fold = 0; P.flush = 0; }
    }
    this.game.bus.emit('grab', { lesion: l, pt, tool: this.id });
    return true;
  }
  tap() { return false; }
  up(pt) {
    if (pt !== this.pt) return;
    const l = this.lesion, g = this.game;
    this.pt = null;
    if (!l) return;
    // a quick tap is a neat shallow prick; holding goes deeper
    const depth = this.depth;
    const res = l.lance(depth) || { ok: false };
    if (res.reason === 'no-need' && !l.cleared) hint(g, 'lance-no:' + l.type, l.type === 'papule' ? 'Nốt này chưa chín — đừng chích, chườm ấm hoặc lăn đá lạnh.' : 'Nốt này có sẵn đường ra rồi, không cần chích — cứ nặn thôi.', l, l.type === 'papule' ? 'compress' : 'squeeze');
    this.out = 0.35;
    const P = pads(g); if (P._owner === this) P.depth = Math.max(P.depth, 0.03 + 0.05 * depth);       // the stab
    this.report('prick', l, depth, res.quality ?? 0, { depth, ok: !!res.ok, deep: !!res.deep, reason: res.reason });
    g.bus.emit('release', { lesion: l, value: 0, tool: this.id });
  }
  cancel() { this.pt = null; this.lesion = null; this.disown(); }
  update(dt) {
    const g = this.game, l = this.lesion, P = pads(g);
    if (P._owner === this) {
      if (this.pt) { P.depth = damp(P.depth, 0.008 + 0.045 * this.depth, 14, dt); P.blanch = damp(P.blanch, 0.2 + 0.4 * this.depth, 10, dt); }
      else { P.depth = damp(P.depth, 0.0, 9, dt); if (this.out <= 0) this.disown(); }
    }
    if (this.pt && l) {
      this.hold += dt;
      this.depth = clamp(0.3 + (this.hold - 0.18) / 1.2 * 0.7, 0.3, 1);
      const r = lanceRange(l);
      // depth gauge rides on the pressure channel: 'tension' flags the danger zone
      g.bus.emit('pressure', { lesion: l, value: this.depth, tension: r && this.depth > r[1] ? 1 : 0, lance: true, range: r });
      this.report('aim', l, this.depth, 1, { depth: this.depth, range: r });
    }
    if (this.out > 0) { this.out -= dt; if (this.out <= 0) this.lesion = null; }
    const show = (this.pt && l) || this.out > 0;
    const m = this.mesh; if (!m) return;
    this.alpha = damp(this.alpha, show ? 1 : 0, 16, dt);
    m.visible = this.alpha > 0.02;
    if (m.visible && l) {
      const z = g.deform.heightAt(l.ox, l.oy);
      const gap = this.pt ? 0.22 * (1 - smooth(0, 0.25, this.hold)) - 0.10 * this.depth : 0.3 * (1 - this.out / 0.35) - 0.05;
      this.tip.set(l.ox, l.oy, z).addScaledVector(this.axis, gap + (1 - this.alpha) * 0.5);
      m.position.copy(this.tip);
      setFade(this.mat, clamp(this.alpha * 1.3, 0, 1)); setFade(this.bodyMat, clamp(this.alpha * 1.3, 0, 1));
    }
  }
  get busy() { return !!this.pt || this.out > 0 || this.alpha > 0.02; }
}
registerTool(LancetTool);

// ------------------------------------------------------------------ tweezers
export class TweezersTool extends Tool {
  static id = 'tweezers'; static label = 'Nhíp'; static order = 4;
  static hint = 'Kẹp đầu nhân mụn / sợi lông rồi kéo ra từ từ. Giật mạnh là đứt!';
  constructor(game) {
    super(game);
    this.h = null; this.alpha = 0; this.grip = 0; this.tip = new THREE.Vector3(); this.done = false; this.miss = 0;
    // brushed stainless steel (solids.js pattern 5: reflections smeared across the grain, a long streak down each blade)
    const mat = this.mat = solidMaterial(game.renderer, Object.assign({ transparent: true, depthWrite: true, pattern: 5 }, METAL));
    const grp = this.mesh = new THREE.Group(), L = 4.2;
    this.arms = [];
    // two slant-tip blades joined at the far end. Each is a tapered, slightly lens-shaped strip: thick sprung body,
    // a waist, then a long flat taper to a fine tip that is cut at a slant; the inner faces meet at the tips.
    const TH = 0.07, W0 = 0.19, W1 = 0.034, SEG = 40;
    for (const sgn of [-1, 1]) {
      const pivot = new THREE.Group(); pivot.position.y = L;
      const geo = new THREE.BoxGeometry(TH, L, 1, 2, SEG, 6); geo.translate(sgn * TH * 0.5, -L / 2, 0);
      const pos = geo.attributes.position, tan = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const k = clamp(-pos.getY(i) / L, 0, 1), zn = pos.getZ(i) * 2;                 // k: 0 at the joint .. 1 at the tip; zn: -1..1 across the blade
        // width: full along the body, pinched a little where the fingers hold it, then tapering to the tip
        const w = lerp(W0, W1, smooth(0.42, 1, k)) * (1 - 0.10 * Math.exp(-Math.pow((k - 0.5) / 0.09, 2)));
        // thickness: bevelled towards both edges, thinning to the tip
        const th = (1 - 0.8 * zn * zn) * lerp(1, 0.4, smooth(0.6, 1, k));
        const inner = sgn * (pos.getX(i) - sgn * TH * 0.5);                             // -TH/2 (inner face) .. +TH/2 (outer)
        // the blades bow apart along the body and come back together at the tips (sprung steel)
        const bow = sgn * 0.085 * Math.sin(Math.PI * Math.pow(k, 0.8)) * (1 - smooth(0.8, 1, k));
        pos.setX(i, sgn * (inner + TH * 0.5) * th + bow);                                 // (inner face flat, outer face bevelled)
        pos.setZ(i, zn * w * 0.5);
        if (k > 0.985) pos.setY(i, pos.getY(i) + (zn + 1) * 0.5 * 0.05);                // slant-cut tip
        tan[i * 3 + 1] = 1;
      }
      geo.setAttribute('aTan', new THREE.BufferAttribute(tan, 3));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.layers.enable(1);   // (casts the contact shadow)
      pivot.add(m); pivot.userData.sgn = sgn;
      grp.add(pivot); this.arms.push(pivot);
    }
    this.axis = new THREE.Vector3(0.5, -0.42, 0.76).normalize();
    // the pair opens ACROSS the view (both prongs read as a V), turned a little so the brushed faces catch the light
    { const Y = this.axis, V = _b.set(0, -Math.sin(CONFIG.camTilt), Math.cos(CONFIG.camTilt)), X = _a.crossVectors(Y, V).normalize(), Z = _c.crossVectors(X, Y).normalize();
      const ca = Math.cos(0.62), sa = -Math.sin(0.62), X2 = new THREE.Vector3().copy(X).multiplyScalar(ca).addScaledVector(Z, sa), Z2 = new THREE.Vector3().crossVectors(X2, Y);
      grp.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X2, Y, Z2)); }
    this.add(grp);
  }
  down(pt) {
    const g = this.game;
    let w = aim(g, pt), best = null, bd = 1e9;
    // the tip (a little above a touching finger) first; then the spot under the finger itself
    for (const c of pt.touch ? [w, pt.world] : [w]) {
      for (const l of g.lesions) {
        const d = Math.hypot(l.x - c.x, l.y - c.y);
        if (d > l.r * 1.6 + 1.2) continue;
        const h = l.grab(c);
        if (h) { const p = h.pos(), dd = Math.hypot(p.x - c.x, p.y - c.y); if (dd < bd) { best = h; bd = dd; } }
      }
      if (best) { if (pt.touch && c !== w) { const p = best.pos(); pt.anchor = { x: p.x, y: p.y }; pt.sx = pt.x; pt.sy = pt.y; } break; }
    }
    let near = findLesion(g, w, 1.2);
    if (!best && !near && pt.touch) { near = findLesion(g, pt.world, 1.2, Math.max(0.12, 20 / g.renderer.pxPerUnit())); if (near) { pt.anchor = { x: pt.world.x, y: pt.world.y }; pt.sx = pt.x; pt.sy = pt.y; } }
    if (!best && !near) return false;
    this.pt = pt; this.h = best; this.done = false;
    if (best) { g.bus.emit('grab', { lesion: best.lesion, pt, tool: this.id }); this.report('grab', best.lesion, 0.2, 1, { kind: best.kind }); }
    else {
      this.miss = 0.3; this.report('miss', near, 0, 0);
      const ty = near && near.type, sealed = near && !near.opened && (ty === 'ingrown' || ty === 'milium' || ty === 'cyst' || ty === 'boil');
      if (near && !near.cleared) hint(g, 'tweeze-miss:' + ty, sealed ? 'Chưa có gì để kẹp — chích mở trước đã.' : ty === 'blackhead' || ty === 'winer' ? 'Kẹp ngay đầu nhân đen rồi kéo từ từ.' : ty === 'cyst' || ty === 'boil' ? 'Nhíp để dành lúc cái bọc lòi ra — giờ cứ nặn bằng tay.' : 'Nốt này không có gì để kẹp — dùng tay nặn nhé.', near, sealed ? 'lancet' : ty === 'blackhead' || ty === 'winer' ? null : 'squeeze');
    }
    return true;
  }
  up(pt) { if (pt === this.pt) this.release(); }
  cancel() { this.release(); }
  release() {
    if (this.h) { this.h.release(); this.game.bus.emit('release', { lesion: this.h.lesion, value: this.h.tension || 0, tool: this.id }); }
    this.h = null; this.pt = null; this.disown();
  }
  update(dt) {
    const g = this.game, D = g.deform;
    if (this.pt) {
      const w = aim(g, this.pt);
      let z = D.heightAt(w.x, w.y) + 0.03;
      if (this.h) {
        // pulling away also lifts: the catch comes up off the skin towards the lens
        const p = this.h.pos && this.h.lesion ? { x: this.h.lesion.ox, y: this.h.lesion.oy } : w;
        z += Math.min(1.6, Math.hypot(w.x - p.x, w.y - p.y) * 0.62);
      }
      this.tip.set(w.x, w.y, z);
      // the tips dimple the skin where they touch it (a small pale dent), not once the catch is lifted clear
      { const near = clamp(1 - (z - D.heightAt(w.x, w.y) - 0.03) / 0.12, 0, 1), P = near > 0.02 ? this.own('none') : null;
        if (P) { P.r = 0.07; P.a0.set(w.x - 0.02, w.y); P.b0.set(w.x + 0.02, w.y); P.a.copy(P.a0); P.b.copy(P.b0); P.depth = damp(P.depth, 0.016 * near, 14, dt); P.blanch = damp(P.blanch, 0.35 * near, 10, dt); P.bulge = 0; P.fold = 0; P.flush = 0; }
        else this.disown(); }
      if (this.h) {
        const res = this.h.pull(this.tip, dt), l = this.h.lesion;
        if (res.snapped) { this.report('snap', l, 1, 0, { kind: this.h.kind }); this.h = null; this.miss = 0.4; }
        else {
          if (res.done && !this.done) { this.done = true; this.report('pull', l, 0, l.quality, { kind: this.h.kind, done: true }); }
          else if (!this.done) this.report('pull', l, clamp(res.tension, 0, 1), 1, { kind: this.h.kind, tension: res.tension, length: res.len });
        }
      }
    }
    if (this.miss > 0) this.miss -= dt;
    this.alpha = damp(this.alpha, this.pt ? 1 : 0, 14, dt);
    this.grip = damp(this.grip, this.pt ? 1 : 0, 22, dt);
    const m = this.mesh; m.visible = this.alpha > 0.02;
    if (m.visible) {
      setFade(this.mat, clamp(this.alpha * 1.3, 0, 1));
      m.position.copy(this.tip).addScaledVector(this.axis, (1 - this.alpha) * 0.5);
      const open = lerp(0.062, this.h ? 0.004 : 0.001, this.grip);       // ~7 degrees between the blades when open
      for (const a of this.arms) a.rotation.z = a.userData.sgn * open;
    }
  }
  get busy() { return !!this.pt || this.alpha > 0.02; }
}
registerTool(TweezersTool);

// ------------------------------------------------------------------ cotton pad
// The pad has its own small material (object-space shading, so the quilting, the fibres and the stains stay put on
// the pad as it tilts and slides): a pressed cotton round with a stitched rim, embossed dimples, loose fibres at the
// edge, and up to 6 soaked blots where it has picked matter up (yellow pus, pink-red where there was blood).
const PAD_VERT = /* glsl */`
precision highp float;
varying vec3 vW, vN, vL;
void main(){
  vL = position;
  vec4 wp = modelMatrix * vec4(position, 1.);
  mat3 m = mat3(modelMatrix); vec3 sc = vec3(length(m[0]), length(m[1]), length(m[2]));      // squashed disc: proper normals
  vW = wp.xyz; vN = normalize(mat3(m[0] / sc.x, m[1] / sc.y, m[2] / sc.z) * (normal / sc));
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const PAD_FRAG = /* glsl */`
precision highp float;
varying vec3 vW, vN, vL;
uniform vec3 uLightDir, uLightCol;
uniform vec4 uFx;            // z: fade (setFade)
uniform vec4 uBlot[6];       // x, y (pad space, -1..1), radius, amount
uniform vec3 uBlotCol[6];
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 q = vL.xy; float r = length(q);
  // fibres: long thin strands lying every which way (two stretched noise layers) + fine fluff
  float f1 = vn(vec2(dot(q, vec2(0.80, 0.60)) * 70., dot(q, vec2(-0.60, 0.80)) * 9.));
  float f2 = vn(vec2(dot(q, vec2(-0.35, 0.94)) * 64., dot(q, vec2(0.94, 0.35)) * 8.) + 9.0);
  float fib = f1 * 0.5 + f2 * 0.5, fluff = vn(q * 46.);
  // quilting: a diagonal grid of pressed dimples, and a stitched groove just inside the rim
  vec2 g = vec2(q.x + q.y, q.x - q.y) * 5.2; vec2 gc = fract(g) - 0.5;
  float dim = smoothstep(0.30, 0.05, length(gc)) * (1.0 - smoothstep(0.70, 0.80, r));
  float stitch = smoothstep(0.045, 0.0, abs(r - 0.845)) * (0.6 + 0.4 * step(0.35, fract(atan(q.y, q.x) * 14.0)));
  vec3 N = normalize(vN);
  vec3 bump = vec3((f1 - 0.5) * 0.55 + gc.x * dim * 1.6, (f2 - 0.5) * 0.55 + gc.y * dim * 1.6, 0.) + vec3(normalize(q + 1e-4) * (r - 0.845) * stitch * 9.0, 0.);
  N = normalize(N + bump * step(0.0, vN.z));
  vec3 V = normalize(cameraPosition - vW), L = normalize(uLightDir);
  vec3 alb = vec3(0.975, 0.96, 0.925) * (0.91 + 0.10 * fib) * (1.0 - 0.10 * dim - 0.16 * stitch);
  // soaked blots: the liquid wicks along the fibres (ragged edge), darker and glossier where it is wettest
  float wetA = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 b = uBlot[i]; if (b.w <= 0.003) continue;
    float d = length(q - b.xy) / max(b.z, 1e-3);
    float m = (1.0 - smoothstep(0.35, 1.0, d + (fib - 0.5) * 0.7 + (fluff - 0.5) * 0.3)) * b.w;
    alb = mix(alb, uBlotCol[i] * (0.80 + 0.25 * fib), clamp(m, 0., 0.92));
    alb *= 1.0 - 0.12 * smoothstep(0.55, 0.95, d) * (1.0 - smoothstep(0.95, 1.25, d)) * b.w;      // tide line
    wetA = max(wetA, m);
  }
  float ndl = dot(N, L), ndv = clamp(dot(N, V), 0., 1.);
  float dif = clamp((ndl + 0.55) / 1.55, 0., 1.);                                    // cotton scatters: soft terminator
  vec3 amb = mix(vec3(0.34, 0.25, 0.22), vec3(0.44, 0.44, 0.47), N.z * 0.5 + 0.5) * 0.55;
  vec3 col = alb * (uLightCol * dif * 1.0 + amb * 1.2);
  col += alb * pow(1.0 - ndv, 2.5) * 0.30;                                           // fluffy edge catches the light
  col += uLightCol * pow(max(dot(N, normalize(L + V)), 0.), 60.) * 0.25 * wetA;       // soaked cotton glistens a little
  // loose fibres: the silhouette is not a clean circle
  float edge = 1.0 - smoothstep(0.93, 1.0, r + (vn(vec2(atan(q.y, q.x) * 38., 3.0)) - 0.5) * 0.09);
  float a = uFx.z * mix(1.0, edge, step(0.0, vN.z) * step(0.5, vL.z + 1.0));
  if (a < 0.01) discard;
  gl_FragColor = vec4(col * a, a);
}`;
function padMaterial(renderer) {
  const sh = (renderer && renderer.shared) || {};
  return new THREE.ShaderMaterial({
    vertexShader: PAD_VERT, fragmentShader: PAD_FRAG, transparent: true, depthWrite: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uLightDir: sh.uLightDir || { value: new THREE.Vector3(-0.52, 0.56, 0.60).normalize() },
      uLightCol: sh.uLightCol || { value: new THREE.Vector3(2.1, 2.0, 1.85) },
      uFx: { value: new THREE.Vector4(0, 0, 1, 0) },
      uBlot: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      uBlotCol: { value: Array.from({ length: 6 }, () => new THREE.Vector3(0.86, 0.78, 0.45)) },
    },
  });
}
export class WipeTool extends Tool {
  static id = 'wipe'; static label = 'Bông lau'; static order = 5;
  static hint = 'Miết để lau sạch mủ, máu và nhân mụn.';
  constructor(game) {
    super(game);
    this.radius = 0.55; this.alpha = 0; this.last = null; this.pos = new THREE.Vector3(); this.tilt = new THREE.Vector2();
    this.mat = padMaterial(game.renderer);
    // a pressed cotton round: flat faces, a soft rolled rim (unit radius, unit thickness; scaled in update)
    const prof = [new THREE.Vector2(0.0001, -0.5), new THREE.Vector2(0.80, -0.5), new THREE.Vector2(0.93, -0.40), new THREE.Vector2(0.99, -0.15),
      new THREE.Vector2(1.0, 0.05), new THREE.Vector2(0.975, 0.30), new THREE.Vector2(0.91, 0.46), new THREE.Vector2(0.84, 0.36), new THREE.Vector2(0.78, 0.44),
      new THREE.Vector2(0.4, 0.50), new THREE.Vector2(0.0001, 0.52)];
    const geo = new THREE.LatheGeometry(prof, 44); geo.rotateX(Math.PI / 2); geo.computeVertexNormals();
    this.mesh = this.add(new THREE.Mesh(geo, this.mat));
    this.blotI = 0; this.idle = 0; this.soak = 0;
  }
  down(pt) { this.pt = pt; this.last = { x: pt.world.x, y: pt.world.y }; if (this.idle > 5) this.fresh(); return true; }
  /** a clean pad (new client, or the pad was put down for a while) */
  fresh() { for (const b of this.mat.uniforms.uBlot.value) b.set(0, 0, 0, 0); this.blotI = 0; this.soak = 0; }
  reset() { this.fresh(); }
  // matter picked up at a world point: it soaks into the pad where the pad touched it
  stain(x, y, n) {
    const U = this.mat.uniforms, B = U.uBlot.value, C = U.uBlotCol.value;
    let lx = clamp((x - this.pos.x) / this.radius, -0.7, 0.7), ly = clamp((y - this.pos.y) / this.radius, -0.7, 0.7);
    // (wiped matter is under the leading half of the pad)
    let best = -1, bd = 0.32;
    for (let i = 0; i < 6; i++) if (B[i].w > 0.003) { const d = Math.hypot(B[i].x - lx, B[i].y - ly); if (d < bd) { bd = d; best = i; } }
    const add = Math.min(0.5, 0.16 + 0.05 * n);
    if (best >= 0) { const b = B[best]; b.z = Math.min(0.62, b.z + 0.035 * Math.min(n, 4)); b.w = Math.min(1, b.w + add * 0.6); return; }
    const i = this.blotI++ % 6, k = (this.blotI * 0.618) % 1;
    B[i].set(lx, ly, 0.20 + 0.10 * k + 0.02 * Math.min(n, 5), Math.min(1, 0.45 + add));
    // mostly creamy pus yellow; now and then a pinker blot (serum / a little blood)
    if (k > 0.72) C[i].set(0.84, 0.50, 0.38); else C[i].set(0.86 - 0.05 * k, 0.74 - 0.08 * k, 0.32 + 0.10 * k);
  }
  update(dt) {
    const g = this.game;
    if (this.pt) {
      this.idle = 0;
      const w = this.pt.world;
      const mx = w.x - this.last.x, my = w.y - this.last.y, moved = Math.hypot(mx, my);
      // sweep along the stroke so fast swipes do not leave gaps
      const steps = Math.max(1, Math.ceil(moved / (this.radius * 0.5)));
      let n = 0;
      for (let i = 1; i <= steps; i++) {
        const x = this.last.x + mx * i / steps, y = this.last.y + my * i / steps;
        n += g.fluid.wipeAt(x, y, this.radius * 0.8) + g.strands.wipeAt(x, y, this.radius * 0.8) + wipeDebris(x, y, this.radius * 0.8);
      }
      const speed = moved / Math.max(dt, 1e-3);
      if (moved > 0.001 || n) { g.bus.emit('wipe', { x: w.x, y: w.y, speed, removed: n }); this.emit('wipe', { x: w.x, y: w.y, pressure: clamp(speed * 0.1, 0, 1), volume: n, removed: n }); }
      this.last.x = w.x; this.last.y = w.y;
      this.tilt.x = damp(this.tilt.x, clamp(mx / Math.max(dt, 1e-3) * 0.04, -0.3, 0.3), 10, dt); this.tilt.y = damp(this.tilt.y, clamp(my / Math.max(dt, 1e-3) * 0.04, -0.3, 0.3), 10, dt);
      this.pos.set(w.x, w.y, g.deform.heightAt(w.x, w.y) + 0.07);
      if (n) { const ml = moved > 1e-4 ? 0.45 * this.radius / moved : 0; this.stain(w.x + mx * ml, w.y + my * ml, n); }
    } else this.idle += dt;
    this.alpha = damp(this.alpha, this.pt ? 1 : 0, 14, dt);
    const m = this.mesh; m.visible = this.alpha > 0.02;
    if (m.visible) {
      setFade(this.mat, clamp(this.alpha * 1.3, 0, 1));
      m.position.copy(this.pos); m.position.z += (1 - this.alpha) * 0.3;
      m.rotation.set(-this.tilt.y, this.tilt.x, 0);
      m.scale.set(this.radius, this.radius, 0.14);
    }
  }
  get busy() { return !!this.pt || this.alpha > 0.02; }
}
registerTool(WipeTool);

// ------------------------------------------------------------------ warm compress / steam
export class CompressTool extends Tool {
  static id = 'compress'; static label = 'Chườm ấm'; static order = 6;
  static hint = 'Giữ khăn ấm lên vùng da: mụn chín nhanh, lỗ chân lông mở, nhân mềm ra.';
  constructor(game) {
    super(game);
    this.radius = 1.25; this.heat = 0; this.alpha = 0; this.pos = new THREE.Vector3(); this.t = 0;
    this.mat = solidMaterial(game.renderer, { color: [0.96, 0.90, 0.80], gloss: 0.08, fuzz: 1, pattern: 1, transparent: true, depthWrite: true });
    const geo = new THREE.SphereGeometry(1, 40, 20);                                            // warm folded cloth: a soft pillow
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), a = Math.atan2(y, x), rr = Math.hypot(x, y);
      const sq = 1 + 0.05 * Math.cos(4 * a) + 0.015 * Math.sin(9 * a + 1);                     // squarish with soft corners
      pos.setXYZ(i, x * sq * 1.12, y * sq * 0.86, z * (0.6 + 0.4 * rr) + 0.05 * Math.sin(x * 5 + 0.6) * Math.cos(y * 4) * (1 - rr * rr));
    }
    geo.computeVertexNormals();
    this.mesh = this.add(new THREE.Mesh(geo, this.mat));
    // steam wisps
    this.steamMat = solidMaterial(game.renderer, { color: [1, 1, 1], gloss: 0, alpha: 0.05, fuzz: 1, emissive: 0.5 });
    this.puffs = [];
    const sg = new THREE.SphereGeometry(1, 10, 8);
    for (let i = 0; i < 7; i++) { const p = this.add(new THREE.Mesh(sg, this.steamMat), false); p.renderOrder = 8; p.userData.t = i / 7; this.puffs.push(p); }
  }
  down(pt) { this.pt = pt; return true; }
  update(dt) {
    const g = this.game; this.t += dt;
    if (this.pt) {
      const w = this.pt.world;
      this.heat = Math.min(1, this.heat + dt / 1.4);
      let n = 0;
      for (const l of g.lesions) {
        const d = Math.hypot(l.x - w.x, l.y - w.y);
        if (d < this.radius + l.r * 0.5) { l.warm(dt, this.heat * clamp(1.3 - d / this.radius, 0.3, 1)); n++; if (!l.cleared) g.bus.emit('warm', { lesion: l, amount: dt * this.heat }); }
      }
      g.bus.emit('compress', { x: w.x, y: w.y, heat: this.heat, lesions: n });
      this.emit('warm', { x: w.x, y: w.y, pressure: this.heat, quality: n ? 1 : 0, lesions: n });
      this.pos.set(w.x, w.y, g.deform.heightAt(w.x, w.y) + 0.09);
      // the skin under the towel flushes
      const P = this.own('none');
      if (P) { P.r = 0.9; P.a0.set(w.x - 0.35, w.y); P.b0.set(w.x + 0.35, w.y); P.a.copy(P.a0); P.b.copy(P.b0); P.depth = damp(P.depth, 0.012, 8, dt); P.bulge = 0; P.fold = 0; P.blanch = 0; P.flush = Math.max(P.flush, this.heat * 0.5); }
    } else this.heat = Math.max(0, this.heat - dt * 0.8);
    this.alpha = damp(this.alpha, this.pt ? 1 : 0, 10, dt);
    const m = this.mesh; m.visible = this.alpha > 0.02;
    if (m.visible) {
      setFade(this.mat, clamp(this.alpha * 1.3, 0, 1));
      m.position.copy(this.pos); m.position.z += (1 - this.alpha) * 0.5;
      m.scale.set(this.radius * 0.8, this.radius * 0.8, 0.13);
    }
    const steam = this.heat * this.alpha;
    for (const p of this.puffs) {
      p.visible = steam > 0.05;
      if (!p.visible) continue;
      const u = (p.userData.t + this.t * 0.35) % 1, a = p.userData.t * 17.3;
      p.position.set(this.pos.x + Math.cos(a) * this.radius * 0.6 + Math.sin(this.t + a) * 0.1, this.pos.y + Math.sin(a) * this.radius * 0.45 + u * 0.5, this.pos.z + 0.15 + u * 1.6);
      const sc = (0.18 + 0.5 * u) * steam; p.scale.set(sc, sc, sc * 1.3);
    }
    setFade(this.steamMat, steam);
  }
  get busy() { return !!this.pt || this.alpha > 0.02 || this.heat > 0.02; }
}
registerTool(CompressTool);

// ------------------------------------------------------------------ soothing gel / cold globe
export class GelTool extends Tool {
  static id = 'gel'; static label = 'Đá lạnh dịu da'; static order = 8;
  static hint = 'Lăn quả cầu lạnh lên chỗ vừa nặn hoặc mụn sưng đỏ để dịu da — có thưởng.';
  constructor(game) {
    super(game);
    this.radius = 0.42; this.alpha = 0; this.pos = new THREE.Vector3(); this.roll = 0; this.last = null; this.total = 0;
    this.mat = solidMaterial(game.renderer, { color: [0.62, 0.86, 0.98], gloss: 0.95, alpha: 0.42, rim: 0.9, sss: [0.1, 0.25, 0.35] });
    this.mesh = this.add(new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), this.mat));
    this.mesh.renderOrder = 6;
  }
  down(pt) { this.pt = pt; this.last = { x: pt.world.x, y: pt.world.y }; return true; }
  update(dt) {
    const g = this.game;
    if (this.pt) {
      const w = aim(g, this.pt);
      const moved = Math.hypot(w.x - this.last.x, w.y - this.last.y); this.last.x = w.x; this.last.y = w.y; this.roll += moved / this.radius;
      let amount = 0, hit = null;
      for (const l of g.lesions) {
        const d = Math.hypot(l.x - w.x, l.y - w.y);
        if (d < this.radius + l.r) { const a = l.soothe(dt, clamp(1.4 - d / (this.radius + l.r), 0.3, 1) * (1 + Math.min(1, moved / Math.max(dt, 1e-3) * 0.2))); if (a > 0) { amount += a; hit = l; } }
      }
      if (amount > 0) { this.total += amount; g.bus.emit('soothe', { x: w.x, y: w.y, amount: dt, redness: amount, lesion: hit, total: this.total }); }
      this.emit('soothe', { x: w.x, y: w.y, lesion: hit, pressure: 0.3, quality: amount > 0 ? 1 : 0, amount });
      if (g.fluid.emitGel && moved > 0.02) { try { g.fluid.emitGel({ x: w.x, y: w.y, r: 0.05 }); } catch (_) { /* optional */ } }
      this.pos.set(w.x, w.y, g.deform.heightAt(w.x, w.y) + this.radius * 0.88);
      const P = this.own();
      if (P) { P.a0.set(w.x - 0.01, w.y); P.b0.set(w.x + 0.01, w.y); P.a.copy(P.a0); P.b.copy(P.b0); P.r = this.radius * 0.8; P.depth = damp(P.depth, 0.03, 10, dt); P.blanch = damp(P.blanch, 0.5, 8, dt); P.bulge = 0; P.fold = 0; P.flush = 0; }
    }
    this.alpha = damp(this.alpha, this.pt ? 1 : 0, 12, dt);
    const m = this.mesh; m.visible = this.alpha > 0.02;
    if (m.visible) {
      setFade(this.mat, clamp(this.alpha * 1.3, 0, 1));
      m.position.copy(this.pos); m.position.z += (1 - this.alpha) * 0.4;
      m.rotation.set(this.roll, this.roll * 0.6, 0);
      m.scale.setScalar(this.radius);
    }
  }
  get busy() { return !!this.pt || this.alpha > 0.02; }
}
registerTool(GelTool);

// ------------------------------------------------------------------ pore strip
// lay it (press), let it set (rub it to speed up), then PEEL by dragging one end across. The underside
// comes up studded with everything it pulled; when it is off it flips to the lens as the reward.
const SW = 44, SH = 12;
export class StripTool extends Tool {
  static id = 'strip'; static label = 'Miếng lột mụn'; static order = 7;
  static hint = 'Dán lên vùng sợi bã nhờn, chờ khô (xoa để nhanh hơn) rồi kéo một đầu để LỘT.';
  constructor(game) {
    super(game);
    this.state = 'none'; this.L = 2.7; this.W = 1.25; this.rho = 0.2;
    this.c = new THREE.Vector2(); this.setT = 0; this.u = 0; this.dir = 1; this.count = 0; this.fill = 0; this.quality = 1; this.rewardT = 0; this.yank = 0; this.alpha = 0;
    this.mat = solidMaterial(game.renderer, { color: [0.93, 0.94, 0.95], gloss: 0.5, pattern: 3, patternAmt: 0, side: THREE.DoubleSide, transparent: true, depthWrite: true });
    const geo = new THREE.PlaneGeometry(1, 1, SW, SH);
    this.mesh = this.add(new THREE.Mesh(geo, this.mat));
    this.flat = new Float32Array((SW + 1) * (SH + 1) * 3);
    this.setTime = 3.2;
  }
  onStrip(w, margin = 0.15) { return Math.abs(w.x - this.c.x) < this.L / 2 + margin && Math.abs(w.y - this.c.y) < this.W / 2 + margin; }
  down(pt) {
    const g = this.game, w = pt.world;
    if (this.state === 'none') {
      this.state = 'laying'; this.pt = pt; this.c.set(w.x, w.y); this.setT = 0; this.u = 0; this.count = 0; this.fill = 0; this.quality = 1; this.yank = 0;
      g.bus.emit('strip', { phase: 'lay', progress: 0, count: 0, quality: 1, x: w.x, y: w.y });
      this.emit('lay', { x: w.x, y: w.y });
      return true;
    }
    if (this.state === 'reward') { this.rewardT = Math.max(this.rewardT, 2.6); return true; }
    if (!this.onStrip(w, 0.3)) return false;
    this.pt = pt;
    if (this.state === 'set' || this.state === 'peeling') {
      // grab an end: the peel runs from that end towards the other
      // the peel runs the way the finger drags: pull the lifted end back over the strip
      if (this.state !== 'peeling') { this.dir = 0; this.state = 'peeling'; }
      this.grabX = w.x; this.exBase = this.u * this.L * 0.85; this.peelV = 0;
    }
    return true;
  }
  up(pt) { if (pt !== this.pt) return; this.pt = null; if (this.state === 'laying') this.state = 'setting'; if (this.state === 'peeling' && this.u > 0.8) this.auto = true; }
  cancel() { this.pt = null; if (this.state === 'laying') this.state = 'setting'; }
  reset() { this.pt = null; this.state = 'none'; this.alpha = 0; this.u = 0; this.setT = 0; this.mesh.visible = false; }
  update(dt) {
    const g = this.game, bus = g.bus;
    const st = this.state;
    if (st === 'laying') { const w = this.pt.world; this.c.set(w.x, w.y); }
    if (st === 'laying' || st === 'setting') {
      // sets on its own; rubbing it down makes it grip faster
      let rate = st === 'setting' ? 1 : 0.3;
      if (this.pt && st === 'setting') { const p = this.pt; rate += clamp((Math.abs(p.x - (this._lx ?? p.x)) + Math.abs(p.y - (this._ly ?? p.y))) * 0.12, 0, 2.5); this._lx = p.x; this._ly = p.y; } else this._lx = undefined;
      this.setT = Math.min(1, this.setT + dt * rate / this.setTime);
      this.emit('set', { x: this.c.x, y: this.c.y, pressure: this.setT, quality: this.setT });
      if (this.setT >= 1 && st === 'setting') { this.state = 'set'; bus.emit('strip', { phase: 'set', progress: 0, count: 0, quality: 1, x: this.c.x, y: this.c.y }); }
    } else if (st === 'peeling') {
      if (this.pt) {
        const w = this.pt.world;
        if (!this.dir) { if (Math.abs(w.x - this.grabX) < 0.06) return this.build(); this.dir = w.x > this.grabX ? 1 : -1; }
        const ex = this.exBase + (w.x - this.grabX) * this.dir;        // how far the lifted end has been carried
        const u = clamp(ex / (this.L * 0.85), this.u, 1.02);
        const v = (u - this.u) / Math.max(dt, 1e-3);
        this.peelV = damp(this.peelV, v, 10, dt);
        if (this.peelV > 1.5) this.yank += (this.peelV - 1.5) * dt;                           // ripped off too fast: plugs stay behind
        if (u > this.u) {
          const q = clamp(this.quality * (1 - Math.min(0.6, this.yank * 1.5)), 0.1, 1);
          const x0 = this.c.x - this.dir * this.L / 2 + this.dir * this.u * this.L, x1 = this.c.x - this.dir * this.L / 2 + this.dir * u * this.L;
          const lo = Math.min(x0, x1), hi = Math.max(x0, x1);
          const inside = (x, y) => x >= lo - 0.08 && x <= hi + 0.08 && Math.abs(y - this.c.y) < this.W / 2 + 0.05;
          let got = 0;
          for (const l of g.lesions) if (Math.abs(l.x - this.c.x) < this.L && Math.abs(l.y - this.c.y) < this.W + l.r) got += l.strip(inside, q) * 14;
          got += (hi - lo) * this.W * 34 * q * (0.6 + 0.8 * Math.random());                     // the everyday gunk in ordinary pores
          this.count += got;
          this.u = u;
          this.fill = clamp(this.count / (this.L * this.W * 70), 0.22, 0.95);
          bus.emit('strip', { phase: 'peel', progress: clamp(u, 0, 1), count: Math.round(this.count), quality: q, speed: this.peelV, x: this.c.x, y: this.c.y });
          this.emit('peel', { x: this.c.x, y: this.c.y, pressure: clamp(this.peelV / 1.5, 0, 1), flowRate: clamp(got / 6, 0, 1), kind: 'sebum', volume: this.count, quality: q });
        }
      }
      if (this.auto && !this.pt) this.u = Math.min(1.02, this.u + dt * 1.6);          // nearly off: it lets go by itself
      if (this.u >= 1) {
        this.auto = false;
        this.state = 'reward'; this.rewardT = 0; this.pt = null;
        this.finalQ = clamp(this.quality * (1 - Math.min(0.6, this.yank * 1.5)), 0.1, 1);
        bus.emit('strip', { phase: 'done', progress: 1, count: Math.round(this.count), threads: Math.round(this.count), quality: this.finalQ, x: this.c.x, y: this.c.y });
        this.emit('reveal', { x: this.c.x, y: this.c.y, volume: Math.round(this.count), quality: this.finalQ, kind: 'sebum' });
      }
    } else if (st === 'reward') {
      this.rewardT += dt;
      if (this.rewardT > 3.4) { this.state = 'none'; bus.emit('strip', { phase: 'gone', progress: 1, count: Math.round(this.count), quality: this.finalQ, x: this.c.x, y: this.c.y }); }
    }
    this.alpha = damp(this.alpha, this.state === 'none' ? 0 : (this.state === 'reward' && this.rewardT > 2.8 ? 0 : 1), 9, dt);
    this.mesh.visible = this.alpha > 0.02;
    if (this.mesh.visible) this.build();
  }
  build() {
    const g = this.game, D = g.deform, R = g.renderer, geo = this.mesh.geometry, pos = geo.attributes.position.array;
    const L = this.L, W = this.W, rho = this.rho, front = this.u * L, dir = this.dir || 1;
    const wet = 1 - this.setT;
    const U = this.mat.uniforms;
    U.uColor.value.set(lerp(0.93, 0.80, wet), lerp(0.94, 0.84, wet), lerp(0.95, 0.88, wet), 1);
    U.uMat.value.x = lerp(0.25, 0.8, wet); U.uMat.value.w = this.state === 'reward' ? 2 : this.u * 1.02;
    U.uFx.value.y = this.fill; setFade(this.mat, clamp(this.alpha * 1.3, 0, 1));
    // reward pose: flat, underside to the lens
    let rk = 0, cam = null, rx = null, ry = null, rc = null, rs = 1;
    if (this.state === 'reward') {
      rk = smooth(0, 0.7, this.rewardT);
      cam = R.camera;
      rx = _a.set(1, 0, 0).applyQuaternion(cam.quaternion); ry = _b.set(0, 1, 0).applyQuaternion(cam.quaternion);
      const fwd = _c.set(0, 0, -1).applyQuaternion(cam.quaternion);
      const dist = R.cam.dist * 0.5;
      rc = fwd.multiplyScalar(dist).add(cam.position);
      const vh = 2 * dist * Math.tan(CONFIG.fov * Math.PI / 360), vw = vh * cam.aspect;
      rs = Math.min(vw * 0.86 / L, vh * 0.5 / W);
      rc.addScaledVector(ry, vh * 0.06 + Math.sin(this.rewardT * 2.2) * vh * 0.006);
    }
    let k = 0;
    for (let j = 0; j <= SH; j++) {
      const v = 0.5 - j / SH;
      for (let i = 0; i <= SW; i++) {
        const uu = i / SW;                                 // geometry u: 0 = start edge of the peel
        const su = uu * L;                                 // distance from the starting edge
        let lx = su, lz = 0;
        const d = front - su;
        if (d > 0) {
          const th = d / rho;
          if (th < Math.PI) { lx = front - rho * Math.sin(th); lz = rho * (1 - Math.cos(th)); }
          else { lx = front + (d - Math.PI * rho); lz = 2 * rho + 0.02 * Math.sin((d - Math.PI * rho) * 5 + g.time * 6) * Math.min(1, d); }
        }
        const wx = this.c.x - dir * L / 2 + dir * lx, wy = this.c.y + v * dir * W;
        let x = wx, y = wy, z = D.heightAt(clamp(wx, -6, 6), wy) * (d > 0 ? Math.max(0, 1 - lz / (2 * rho)) : 1) + (d > 0 ? D.heightAt(this.c.x - dir * L / 2 + dir * Math.min(front, L), wy) * Math.min(1, lz / (2 * rho)) : 0) + 0.03 + lz;
        if (rk > 0) {
          // in the reward pose the peeled (flipped) strip faces the lens with its underside
          const fx = (0.5 - uu) * L * rs * dir, fy = v * dir * W * rs;
          const tx = rc.x + rx.x * fx + ry.x * fy, ty = rc.y + rx.y * fx + ry.y * fy, tz = rc.z + rx.z * fx + ry.z * fy;
          x += (tx - x) * rk; y += (ty - y) * rk; z += (tz - z) * rk;
        }
        pos[k++] = x; pos[k++] = y; pos[k++] = z;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
  }
  get busy() { return this.state === 'laying' || this.state === 'peeling' || this.state === 'reward' || (this.state === 'setting' && this.setT < 1) || (this.alpha > 0.02 && this.alpha < 0.98); }
}
registerTool(StripTool);

// ------------------------------------------------------------------ debug / automation helpers
/** adds squeeze / lesion info / tool helpers to window.__game (main.js may also call this itself) */
export function installDebugHooks(game, hook) {
  if (!hook || hook.squeeze) return;
  const find = (id) => game.lesions.find(l => l.id === id);
  /** hold `pressure` (0..1) on lesion `id` for `seconds` of game time. Advance time yourself in manual mode. */
  hook.squeeze = (id, pressure = 0.9, seconds = 1) => {
    const l = find(id); if (!l) return false;
    const sq = Object.values(game.tools).find(t => t && t.id === 'squeeze');
    if (sq && sq.script) sq.script(l, pressure, seconds); else l.script(pressure, seconds);
    return l.info ? l.info() : true;
  };
  hook.info = (id) => { const l = find(id); return l && l.info ? l.info() : null; };
  hook.lance = (id, depth = 0.3) => { const l = find(id); return l ? l.lance(depth) : null; };
  hook.warm = (id, seconds = 1) => { const l = find(id); if (l) for (let i = 0; i < seconds * 60; i++) l.warm(1 / 60, 1); return l ? l.info() : null; };
  hook.soothe = (id, seconds = 1) => { const l = find(id); if (l) for (let i = 0; i < seconds * 60; i++) l.soothe(1 / 60, 1); return l ? l.info() : null; };
  hook.tools = () => toolCatalog();
}
