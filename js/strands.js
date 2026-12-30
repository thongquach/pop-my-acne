// Extruded solids: sebum "worms", pus ropes and sebaceous threads.
//
//  - Strand      : a verlet chain fed from a pore (stiff + brittle for wax, limp + sticky for pus). All strands
//                  are swept into ONE shared vertex buffer (smooth round tubes with hemispherical caps, seam-free
//                  procedural ridges) => a single draw call. Sleeping strands cost no CPU and no upload.
//  - Threads     : hair-thin sebaceous filaments. One instanced draw call; the curve is analytic in the vertex
//                  shader, the CPU only animates a couple of scalars per thread.
//
// Public API (everything the prototype had still works):
//   strands.create(pore, dir, opts) -> Strand        opts: radius, segLen, bend, damping, maxNodes, sides, gravity,
//        friction, lump, colorAt(k) -> [r,g,b,gloss], waxy   + new: kind ('sebum' | 'pus'), tipDark (0..1), curl (0..1),
//        brittle (0 = never snaps), breakLen (unsupported length that snaps the piece off, 0 = never), melt (seconds
//        a resting wet rope keeps its shape before it slumps into the fluid layer, 0 = never), bloodMix (0..1),
//        taper, gloss
//        smooth (0..n: draw-only relaxation passes of the centreline; default 2 for wet ropes, 0 for wax)
//   strand.feed(len) / release() / wipe() / tip() / nearest(x, y); strand.nodes, .pore, .dir, .attached, .dead, .length
//   strands.spawnWorm({ x, y, z, dir, radius, length, tipDark, curl, stiffness, kind, speed, bloodMix }) -> Strand
//        (self-feeding: extrudes 'length' at 'speed' and lets go; omit speed to feed it yourself)
//   strands.spawnThread({ x, y, z, dir, radius, length, speed, curl, tipDark, delay, auto }) -> handle
//        handle.feed(len) / release() / attached / length
//   strands.spawnThreads({ x, y, count, spread, radius:[a,b], length:[a,b], speed:[a,b], curl, tipDark, stagger }) -> handle[]
//   strands.wipeAt(x, y, r) / wipeAll() -> number of pieces touched;  strands.stats()
//
// New bus events: none (strands are silent; lesions report what they extrude).
import * as THREE from 'three';
import { CONFIG, clamp } from './config.js';
import { TUBE_VERT, TUBE_FRAG, THREAD_VERT, THREAD_FRAG } from './shaders/matter.js';

const VCAP = 65536;         // vertices shared by all tubes (uint16 indices)
const CAP = 4;              // rings per hemispherical end cap
const MAX_RESTING = 30;     // loose pieces lying around before the oldest is cleaned away
const NODE_BUDGET = 380;     // total strand nodes before the oldest loose pieces are recycled
const MAX_RINGS = 400;
const MAX_THREADS = 384;
const THREAD_SEG = 14, THREAD_SIDES = 6;

const SEB_TIP = [0.070, 0.045, 0.028, 0.28], SEB_MID = [0.50, 0.34, 0.15, 0.30], SEB_BODY = [0.90, 0.82, 0.52, 0.38], SEB_DEEP = [0.96, 0.91, 0.70, 0.46];
const PUS = [1.0, 0.925, 0.68, 0.85], BLOODY = [0.50, 0.045, 0.03, 0.95];
const _c4 = [0, 0, 0, 0];
const mix4 = (a, b, t) => { _c4[0] = a[0] + (b[0] - a[0]) * t; _c4[1] = a[1] + (b[1] - a[1]) * t; _c4[2] = a[2] + (b[2] - a[2]) * t; _c4[3] = a[3] + (b[3] - a[3]) * t; return _c4; };
const smooth01 = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

const ringTables = new Map();
function ringTable(S) {
  let t = ringTables.get(S);
  if (!t) {
    t = { cos: new Float32Array(S + 1), sin: new Float32Array(S + 1) };
    for (let k = 0; k <= S; k++) { const a = (k % S) / S * Math.PI * 2; t.cos[k] = Math.cos(a); t.sin[k] = Math.sin(a); }
    ringTables.set(S, t);
  }
  return t;
}
// scratch for one strand's centreline (x,y,z, tx,ty,tz, r, slope, u) + colours
const RC = new Float32Array(MAX_RINGS * 9), RCOL = new Float32Array(MAX_RINGS * 4), RBL = new Float32Array(MAX_RINGS);
const _n3 = new THREE.Vector3();
const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);

export class Strand {
  constructor(system, pore, dir, opts) {
    this.sys = system;
    const waxy = !!(opts && opts.waxy) || (opts && opts.kind === 'sebum');
    const o = this.o = Object.assign({
      radius: 0.05, segLen: 0, bend: 0.6, damping: 0.92, maxNodes: 80, sides: 0, gravity: 1, friction: 0.6, lump: 0.12,
      colorAt: null, waxy, kind: waxy ? 'sebum' : 'pus', tipDark: 1, curl: 0, curlFreq: 2.4, taper: -1,
      brittle: waxy ? 1 : 0, breakLen: -1, melt: -1, bloodMix: 0, gloss: -1, vary: -1, puddle: -1, slump: -1, smooth: -1,
    }, opts);
    o.waxy = waxy;
    if (o.curl === 0 && waxy && !(opts && opts.curl === 0 && opts.straight)) o.curl = 0.12 + 0.4 * Math.random();     // real plugs never come out ruler-straight
    // a rope of pus is laid down like soft-serve: the exit direction precesses slowly, so it folds into coils around the pore
    if (!waxy && !(opts && opts.curl !== undefined) && o.radius >= 0.025) { o.curl = 0.22 + 0.3 * Math.random(); o.curlFreq = (1.6 + 1.6 * Math.random()) * (Math.random() < 0.5 ? -1 : 1); }
    if (!(o.segLen > 0)) o.segLen = o.radius * 1.3;
    o.maxNodes = Math.max(3, Math.min(o.maxNodes | 0, 120));
    if (o.breakLen < 0) o.breakLen = waxy && o.radius > 0.03 ? o.radius * (17 + 14 * Math.random()) : 0;
    if (o.melt < 0) o.melt = waxy ? 0 : (o.radius < 0.03 ? 1.4 : 7.0);
    if (o.taper < 0) o.taper = waxy ? 0.78 : 0.66;
    // a rope of wet matter is never a caulk bead: its thickness wanders slowly along its length (vary), it leaves a fat
    // puddle where its head first lands (puddle) and it sags and widens where it lies (slump)
    const rope = !waxy && o.radius >= 0.025;
    if (o.vary < 0) o.vary = rope ? 0.24 : 0;
    if (o.puddle < 0) o.puddle = rope ? 1 : 0;
    if (o.slump < 0) o.slump = rope ? 0.24 : 0;
    this._vp1 = Math.random() * 6.283; this._vp2 = Math.random() * 6.283; this._vf = 0.22 + 0.2 * Math.random(); this.landT = -1;
    this.pore = { x: pore.x, y: pore.y, z: pore.z };
    this.dir = { x: dir.x, y: dir.y, z: dir.z };
    this.nodes = [];          // [0] = tip (oldest) ... [n-1] = node currently emerging from the pore
    this._pool = [];
    this.feedLen = 0; this.emitted = 0; this.length = 0;
    this.attached = true;
    this.sleep = 0; this.asleep = false;
    this.fade = 1; this.dead = false; this.wiped = false; this.melting = false; this.flat = 1; this.slumpT = 0; this._dep = 0; this._flow = 0; this._pulse = 1;
    this.restT = 0; this.air = 0; this.born = system.clock;
    this.autoSpeed = 0; this.autoLeft = 0;
    // tube tessellation
    const auto = o.radius >= 0.055 ? 16 : o.radius >= 0.03 ? 12 : o.radius >= 0.014 ? 10 : 8;
    this.sides = Math.max(auto, Math.min(o.sides | 0, 20));
    this.sub = o.segLen > o.radius * 1.5 ? 3 : 2;
    this.tab = ringTable(this.sides);
    // fixed reference for the tube frame so the surface texture does not swim
    let fx = -dir.y, fy = dir.x, fz = 0;
    if (Math.abs(dir.z) > 0.9) { fx = 1; fy = 0; fz = 0; }
    this.fx = fx; this.fy = fy; this.fz = fz;
    this.builtRings = 0; this.slot = null;
    this._alloc(o.maxNodes);
    this._spawn();
  }
  _ringsFor(nodes) { return Math.min(MAX_RINGS, nodes * this.sub + 1 + 2 * CAP); }
  _alloc(nodes) {
    const rings = this._ringsFor(nodes);
    this.maxRings = rings;
    this.slot = this.sys._allocSlot(rings, this.sides, this);
    this.builtRings = 0;
  }
  _node() {
    return this._pool.pop() || { x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, cr: 1, cg: 1, cb: 1, ca: 0.5, bl: 0, rs: 1, kin: false, k: 0, touch: false };
  }
  _color(k) {
    const o = this.o;
    if (o.colorAt) return o.colorAt(k);
    if (o.waxy) {
      const s = k * o.segLen / o.radius;       // distance from the tip in radii
      const c = s < 1.3 ? SEB_TIP : s < 3.6 ? mix4(SEB_TIP, SEB_MID, (s - 1.3) / 2.3) : s < 9 ? mix4(SEB_MID, SEB_BODY, (s - 3.6) / 5.4) : mix4(SEB_BODY, SEB_DEEP, clamp((s - 9) / 30, 0, 1));
      if (o.tipDark >= 1) return c;
      const t = clamp(o.tipDark, 0, 1), d = s < 9 ? SEB_BODY : c;
      _c4[0] = d[0] + (c[0] - d[0]) * t; _c4[1] = d[1] + (c[1] - d[1]) * t; _c4[2] = d[2] + (c[2] - d[2]) * t; _c4[3] = d[3] + (c[3] - d[3]) * t;
      return _c4;
    }
    return PUS;
  }
  _spawn() {
    const p = this.pore, k = this.emitted++, c = this._color(k), a = this._node();
    a.x = a.px = p.x; a.y = a.py = p.y; a.z = a.pz = p.z;
    a.cr = c[0]; a.cg = c[1]; a.cb = c[2]; a.ca = this.o.gloss >= 0 ? this.o.gloss : c[3];
    a.bl = 0;
    if (!this.o.waxy) {
      // blood rides along a rope of pus as streaks, it does not dye it pink
      this._blW = clamp((this._blW === undefined ? 0.5 : this._blW) + (Math.random() - 0.5) * 0.5, 0, 1);
      let b = this.o.bloodMix * (0.35 + 1.5 * this._blW);
      const red = clamp((c[0] - c[1] * 1.6) * 2.2, 0, 1);
      if (red > 0.12) { b = Math.max(b, red * (0.5 + this._blW)); a.cr = PUS[0]; a.cg = PUS[1]; a.cb = PUS[2]; }
      a.bl = clamp(b, 0, 1);
    }
    a.rs = (1 + (Math.random() - 0.5) * 2 * this.o.lump) * (this.o.waxy ? 1 : this._pulse); a.kin = true;
    if (this.o.vary > 0) { const w = 0.62 * Math.sin(k * this._vf + this._vp1) + 0.38 * Math.sin(k * this._vf * 2.7 + this._vp2); a.rs *= 1 + this.o.vary * (w + 0.35 * w * w); } a.k = k; a.touch = false;
    this.nodes.push(a);
  }
  // direction the material leaves the pore in (the caller's dir + a slow corkscrew when curl > 0)
  _exit(out) {
    const d = this.dir, o = this.o;
    if (!(o.curl > 0)) { out.x = d.x; out.y = d.y; out.z = d.z; return out; }
    // (wet ropes meander: the precession speeds up, stalls and turns back, so the rope is laid in open S-bends and folds —
    //  a steady precession drew a closed ring / "C" around the pore every time)
    const L = this.length / (o.radius * 12);
    const ph = o.waxy ? L * o.curlFreq : L * o.curlFreq * 0.45 + 2.3 * Math.sin(L * 0.83 + this._vp1) + 1.1 * Math.sin(L * 2.1 + this._vp2), a = o.curl * (o.waxy ? 0.55 : 0.55 + 0.25 * Math.sin(L * 1.37 + this._vp2));
    // two vectors perpendicular to dir
    const ux = this.fx, uy = this.fy, uz = this.fz;
    const wx = d.y * uz - d.z * uy, wy = d.z * ux - d.x * uz, wz = d.x * uy - d.y * ux;
    const cs = Math.cos(ph) * a, sn = Math.sin(ph) * a;
    let x = d.x + ux * cs + wx * sn, y = d.y + uy * cs + wy * sn, z = d.z + uz * cs + wz * sn;
    const l = 1 / Math.hypot(x, y, z);
    out.x = x * l; out.y = y * l; out.z = z * l;
    return out;
  }
  /** push 'len' world units of material out of the pore */
  feed(len) {
    if (!this.attached || this.dead || !(len > 0)) return;
    this.asleep = false; this.sleep = 0;
    this.feedLen += len; this.length += len;
    const o = this.o, e = this._exit(this.sys._e);
    // thickness pulses with the flow: a surge comes out fatter, a trickle thinner (slow EMA = the average rate)
    if (!o.waxy) {
      this._flow += (len - this._flow) * (this._flow > 0 ? 0.04 : 1);
      const q = len / Math.max(this._flow, 1e-6);
      this._pulse += (clamp(0.80 + 0.22 * q, 0.80, 1.20) - this._pulse) * 0.35;
    }
    while (this.feedLen >= o.segLen) {
      const last = this.nodes[this.nodes.length - 1];
      // the emerging node becomes free, carrying the extrusion velocity; it is placed one integration step
      // "behind" so that the verlet step in update() lands it exactly at feedLen
      last.kin = false;
      const f = this.feedLen - len * 0.9, v = len * 0.9;
      last.x = this.pore.x + e.x * f; last.y = this.pore.y + e.y * f; last.z = this.pore.z + e.z * f;
      last.px = last.x - e.x * v; last.py = last.y - e.y * v; last.pz = last.z - e.z * v;
      this.feedLen -= o.segLen;
      if (this.nodes.length >= o.maxNodes) { this.release(); return; }
      this._spawn();
    }
  }
  release() {
    if (!this.attached) return;
    this.attached = false;
    const last = this.nodes[this.nodes.length - 1];
    if (last) last.kin = false;
    this.asleep = false; this.sleep = 0; this.autoSpeed = 0;
    // hand back the part of the vertex budget this piece will never need
    if (this.slot && this._ringsFor(this.nodes.length + 1) * (this.sides + 1) < this.slot.size * 0.7) {
      this.sys._freeSlot(this.slot); this._alloc(this.nodes.length + 1);
    }
  }
  /** start wiping this piece away (dx, dy: direction of the wipe, optional) */
  wipe(dx = 0, dy = 0) {
    if (this.wiped) return;
    this.wiped = true; this.asleep = false; this.wdx = dx; this.wdy = dy;
    const f = this.sys.fluid;
    if (f && f.stain) {
      const ns = this.nodes, o = this.o, step = Math.max(1, Math.round(o.radius * 3 / o.segLen)), ang = Math.atan2(dy, dx);
      for (let i = 0; i < ns.length; i += step) {
        const a = ns[i], lum = (a.cr + a.cg + a.cb) / 3;
        f.stain(a.x, a.y, o.radius * 2.2, (o.waxy ? 0.16 : 0.34) * lum, a.cr > a.cg * 2.2 ? 0.25 : 0, o.waxy ? 0.22 : 0.5, ang, dx || dy ? 0.8 : 0);
      }
    }
  }

  update(dt, deform) {
    if (this.dead) return;
    const o = this.o, ns = this.nodes;
    if (this.wiped) {
      // smeared along the stroke while it thins out
      this.fade -= dt * 3.6;
      if (this.fade <= 0) { this.dispose(); return; }
      const k = dt * 1.6;
      for (let i = 0; i < ns.length; i++) { const a = ns[i]; a.x += this.wdx * k; a.y += this.wdy * k; a.z = Math.min(a.z, deform.heightAt(a.x, a.y) + o.radius * this.fade); }
      this.build(); return;
    }
    if (this.melting) {
      // slump: the coils sag and widen under their own weight while the matter soaks, piece by piece, into the
      // pool underneath; only when the pool has taken over does the last of the rope shape dissolve
      const dur = o.radius < 0.03 ? 1.3 : 3.4;
      const t = this.slumpT = Math.min(1, this.slumpT + dt / dur), n = ns.length;
      this.flat = (this._flat0 || 1) * (1 - 0.45 * smooth01(t / 0.7));
      this.fade = 1 - 0.96 * smooth01((t - 0.55) / 0.45);
      // (deposits are laid closer than one radius apart and lighter: a blob every two radii set into a scalloped worm)
      const f = this.sys.fluid, step = 1, upto = Math.min(n, Math.ceil(n * Math.min(1, t / 0.6)));
      while (this._dep < upto) {
        const a = ns[this._dep];
        f.deposit(a.x, a.y, o.radius * (o.radius < 0.03 ? 1.5 : 1.18) * a.rs, a.bl > 0.3 ? a.bl * 0.7 : clamp((a.cr - a.cg * 1.6) * 2.2, 0, 1), 0, 0.72 * Math.min(1, o.segLen / (o.radius * 1.9)));
        this._dep += step;
      }
      const sink = dt * o.radius * 0.5;
      for (let i = 0; i < n; i++) { const a = ns[i], fl = deform.heightAt(a.x, a.y) + o.radius * 0.82 * this.flat * this.fade; if (a.z > fl) a.z = Math.max(fl, a.z - sink); }
      if (t >= 1) { this.dispose(); return; }
      this.build(); return;
    }
    if (this.autoSpeed > 0 && this.attached) {
      const len = Math.min(this.autoLeft, this.autoSpeed * dt);
      this.feed(len); this.autoLeft -= len;
      if (this.autoLeft <= 1e-5 && this.attached) this.release();
    }
    if (!this.attached && o.melt > 0) {
      this.restT += dt;
      if (this.restT > o.melt && (this.asleep || this.sleep > 0.25 || this.restT > o.melt * 1.6)) { this._melt(); return; }
    }
    if (this.asleep) return;
    const n = ns.length, g = CONFIG.gravity, sys = this.sys;
    const e = this._exit(sys._e), P = this.pore;
    const kinNode = this.attached ? ns[n - 1] : null;
    if (kinNode) {
      kinNode.x = P.x + e.x * this.feedLen; kinNode.y = P.y + e.y * this.feedLen; kinNode.z = P.z + e.z * this.feedLen;
      kinNode.px = kinNode.x; kinNode.py = kinNode.y; kinNode.pz = kinNode.z;
    }
    const dt2 = dt * dt * o.gravity, damp = o.damping;
    for (let i = 0; i < n; i++) {
      const a = ns[i]; if (a.kin) continue;
      const vx = (a.x - a.px) * damp, vy = (a.y - a.py) * damp, vz = (a.z - a.pz) * damp;
      a.px = a.x; a.py = a.y; a.pz = a.z;
      a.x += vx + g[0] * dt2; a.y += vy + g[1] * dt2; a.z += vz + g[2] * dt2;
    }
    const rad = o.radius, seg = o.segLen, bend = o.bend;
    // a curly strand prefers to be bent: second neighbours sit a little closer than a straight line allows
    const rest2 = seg * 2 * (o.curl > 0 ? 1 - 0.07 * o.curl : 0.985), bendBoth = o.curl > 0;
    const selfMin = rad * 1.75, selfMin2 = selfMin * selfMin;
    const stick = (o.waxy ? 0.0016 : 0.0028) * dt * 60, stick2 = stick * stick;
    for (let it = 0; it < 4; it++) {
      for (let i = n - 2; i >= 0; i--) this._dist(ns[i], ns[i + 1], seg, 1, false);
      if (bend > 0) for (let i = 0; i < n - 2; i++) this._dist(ns[i], ns[i + 2], rest2, bendBoth ? bend * 0.6 : bend, !bendBoth);
      // stiff material leaves the pore straight
      if (kinNode && n >= 2 && bend > 0) {
        const b = ns[n - 2], L = this.feedLen + seg, k = 0.5 * bend;
        b.x += (P.x + e.x * L - b.x) * k; b.y += (P.y + e.y * L - b.y) * k; b.z += (P.z + e.z * L - b.z) * k;
      }
      // self collision (lets ropes coil and fold into a pile)
      if ((it & 1) === 0) for (let i = 0; i < n; i++) {
        const a = ns[i];
        for (let j = i + 3; j < n; j++) {
          const b = ns[j];
          const dx = b.x - a.x; if (dx > selfMin || dx < -selfMin) continue;
          const dy = b.y - a.y; if (dy > selfMin || dy < -selfMin) continue;
          const dz = b.z - a.z, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < selfMin2 && d2 > 1e-8) {
            const d = Math.sqrt(d2), f = (selfMin - d) / d * 0.5;
            if (!a.kin) { a.x -= dx * f; a.y -= dy * f; a.z -= dz * f; }
            if (!b.kin) { b.x += dx * f; b.y += dy * f; b.z += dz * f; }
          }
        }
      }
      // skin collision with sticky friction: the strand drapes over whatever the skin is doing
      if (it !== 1) for (let i = 0; i < n; i++) {
        const a = ns[i]; if (a.kin) continue;
        // material that has only just left the pore must not snag on its rim
        if (this.attached && i > n - 4) { const qx = a.x - P.x, qy = a.y - P.y, lim = rad * 3 + 0.04; if (qx * qx + qy * qy < lim * lim) { a.touch = false; continue; } }
        const floor = deform.heightAt(a.x, a.y) + rad * 0.82 * a.rs * this.flat;
        if (a.z < floor) {
          a.z = floor; a.touch = true;
          if (this.landT < 0 && i < 4) this._landed(a);
          const sx = a.x - a.px, sy = a.y - a.py;
          if (sx * sx + sy * sy < stick2) { a.x = a.px; a.y = a.py; }          // static friction: it stays where it lies
          else { a.px += sx * o.friction; a.py += sy * o.friction; }
          a.pz = a.z;
        } else if (it === 0) a.touch = false;
      }
    }
    let moved = 0;
    for (let i = 0; i < n; i++) { const a = ns[i], m = Math.abs(a.x - a.px) + Math.abs(a.y - a.py) + Math.abs(a.z - a.pz); if (m > moved) moved = m; }
    // what lies on the skin sags and spreads a little under its own weight
    let slumping = false;
    if (o.slump > 0 && this.landT >= 0) { this.landT += dt; const sl = smooth01(this.landT / 3.2); this.flat = 1 - o.slump * sl; slumping = sl < 1; }
    if (moved < 0.0006) { this.sleep += dt; if (this.sleep > 0.6 && !this.attached && !slumping) this.asleep = true; } else this.sleep = 0;

    // ---- brittle wax snaps: at a sharp kink, or when too much of it hangs unsupported from the pore
    if (this.cool > 0) this.cool -= dt;
    if (o.brittle > 0 && n >= 6 && !(this.cool > 0)) {
      let cut = -1;
      const cosBreak = Math.cos(Math.min(1.55, 1.35 / o.brittle));
      if (n >= 14) for (let i = 5; i < n - 6; i++) {
        const a = ns[i - 1], b = ns[i], c = ns[i + 1];
        const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - b.x, vy = c.y - b.y, vz = c.z - b.z;
        const dot = ux * vx + uy * vy + uz * vz;
        if (dot < cosBreak * Math.sqrt((ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz))) { cut = i; break; }
      }
      if (cut < 0 && this.attached && o.breakLen > 0) {
        let free = 0;
        for (let i = n - 2; i >= 0 && !ns[i].touch; i--) free++;
        if (free * seg > o.breakLen && free === n - 1 || free * seg > o.breakLen * 1.6) { cut = n - 3; o.breakLen *= 0.75 + 0.6 * Math.random(); }
      }
      if (cut >= 2) { sys._split(this, cut); this.cool = 0.35; }
    }
    this.build();
  }
  _dist(a, b, rest, k, onlyPush) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    if (onlyPush && d >= rest) return;
    const wa = a.kin ? 0 : 1, wb = b.kin ? 0 : 1; if (wa + wb === 0) return;
    const f = (d - rest) / d * k / (wa + wb);
    a.x += dx * f * wa; a.y += dy * f * wa; a.z += dz * f * wa;
    b.x -= dx * f * wb; b.y -= dy * f * wb; b.z -= dz * f * wb;
  }
  // the head of the rope hits the skin: it piles up into a fat wet puddle that the rest of the rope runs out of
  _landed(a) {
    this.landT = 0;
    const f = this.sys.fluid, o = this.o;
    if (!f || !f.deposit || !(o.puddle > 0)) return;
    const R = o.radius * o.puddle, bl = a.bl > 0.3 ? a.bl * 0.6 : 0, ang = Math.random() * 6.283;
    f.deposit(a.x, a.y, R * 1.9, bl, 0, 1);
    for (let q = 0; q < 3; q++) { const t = ang + q * 2.1 + Math.random() * 0.8, d = R * (0.9 + 0.9 * Math.random()); f.deposit(a.x + Math.cos(t) * d, a.y + Math.sin(t) * d, R * (1.0 + 0.6 * Math.random()), bl, q === 2 ? 0.25 : 0, 0.9); }
    if (f.stain) f.stain(a.x, a.y, R * 4.2, 0.10, 0, 0.5, 0, 0);
  }
  // a resting rope of pus slowly gives up its shape and joins the puddle
  _melt() {
    const f = this.sys.fluid;
    if (!f || !f.deposit) { this.o.melt = 0; return; }
    this.melting = true; this.asleep = false; this.slumpT = 0; this._dep = 0; this._flat0 = this.flat;
  }

  // ---------------------------------------------------------------- geometry
  build() {
    const slot = this.slot; if (!slot) return;
    const sys = this.sys, o = this.o, ns = this.nodes, n = ns.length;
    if (n < 1) return;
    const S = this.sides, SV = S + 1, SUB = this.sub, r0 = o.radius * this.fade, P = sys._pts;
    // ---- control points, root -> tip: x, y, z, r, u, r, g, b, gloss
    let m = 0;
    const lastN = ns[n - 1], invR = 1 / o.radius, tipS = o.taper, taperN = o.waxy ? 5 : 3;
    if (this.attached) {
      const e = this._exit(sys._e), q = m * 10, sink = o.radius * 1.5;
      P[q] = this.pore.x - e.x * sink; P[q + 1] = this.pore.y - e.y * sink; P[q + 2] = this.pore.z - e.z * sink; P[q + 3] = r0 * 0.96;
      P[q + 4] = (lastN.k * o.segLen + this.feedLen + sink) * invR;
      P[q + 5] = lastN.cr; P[q + 6] = lastN.cg; P[q + 7] = lastN.cb; P[q + 8] = lastN.ca; P[q + 9] = lastN.bl; m++;
    }
    for (let i = n - 1; i >= 0; i--) {
      const a = ns[i], q = m * 10;
      // viscous necking: a stretched segment gets thinner
      // (stretch is averaged over the neighbouring segments: a per-segment neck made the rope look like a chain of bones)
      let neck = 1;
      if (!o.waxy && n > 1) {
        let d = 0, w = 0;
        for (let j = i - 2; j <= i + 1; j++) {
          if (j < 0 || j + 1 >= n) continue;
          const p = ns[j], b = ns[j + 1], wj = (j === i - 1 || j === i) ? 2 : 1;
          d += wj * Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z); w += wj;
        }
        d = w ? d / (w * o.segLen) : 1;
        if (d > 1.05) neck = Math.max(0.62, 1 / Math.sqrt(d));
      }
      const tf = tipS + (1 - tipS) * smooth01(i / taperN);
      const tailF = this.attached ? 1 : o.waxy ? 0.86 + 0.14 * smooth01((n - 1 - i) / 2) : 0.22 + 0.78 * smooth01((n - 1 - i) / 7);      // wet matter strings out where it let go
      P[q] = a.x; P[q + 1] = a.y; P[q + 2] = a.z; P[q + 3] = r0 * a.rs * tf * tailF * neck;
      P[q + 4] = a.k * o.segLen * invR; P[q + 5] = a.cr; P[q + 6] = a.cg; P[q + 7] = a.cb; P[q + 8] = a.ca; P[q + 9] = a.bl; m++;
    }
    // ---- centreline relaxed for drawing only (wet ropes, the sac): a chain pushed from the pore buckles node-to-node, and
    // a fat tube swept through that zigzag folds into transverse creases = "a chain of beads" / "a ribbed grub".
    // A 1-2-1 pass removes exactly that period-2 wobble and leaves the coils alone. Ends stay put.
    const smoothN = o.smooth >= 0 ? o.smooth | 0 : (o.waxy ? 0 : o.radius >= 0.025 ? 2 : 0);
    if (smoothN > 0 && m >= 4) {
      const s0 = this.attached ? 2 : 1, s1 = m - 1;
      for (let pass = 0; pass < smoothN; pass++) {
        let ax = P[(s0 - 1) * 10], ay = P[(s0 - 1) * 10 + 1], az = P[(s0 - 1) * 10 + 2];
        for (let i = s0; i < s1; i++) {
          const q = i * 10, cx = P[q], cy = P[q + 1], cz = P[q + 2];
          P[q] = 0.25 * ax + 0.5 * cx + 0.25 * P[q + 10]; P[q + 1] = 0.25 * ay + 0.5 * cy + 0.25 * P[q + 11]; P[q + 2] = 0.25 * az + 0.5 * cz + 0.25 * P[q + 12];
          ax = cx; ay = cy; az = cz;
        }
      }
    }
    // ---- radius smoothed along the rope (7 nodes for wet ropes, 3 for wax): per-node lumps read as a string of beads
    if (m >= 3) {
      const T = sys._rtmp || (sys._rtmp = new Float32Array(1024)), wide = smoothN > 0 ? 3 : o.waxy ? 1 : 2, i0 = this.attached ? 1 : 0;
      const mm = Math.min(m, 1024);
      for (let i = 0; i < mm; i++) T[i] = P[i * 10 + 3];
      for (let i = i0; i < mm; i++) {
        let acc = 0, w = 0;
        for (let t = -wide; t <= wide; t++) { const j = i + t; if (j < i0 || j >= mm) continue; const ww = wide + 1 - Math.abs(t); acc += T[j] * ww; w += ww; }
        // (keep the tip taper: never fatter than 1.25x the node's own radius near the free end)
        const sm = acc / w, own = T[i], nearTip = mm - 1 - i < 3;
        P[i * 10 + 3] = nearTip ? Math.min(sm, own * 1.25) : sm;
      }
    }
    if (m < 2) {
      // a lone free node: wax crumbs stay visible as a grain; a lone node of wet matter is not drawn at all
      // (in the first instants of a burst these read as loose beads sitting on the pore)
      const q = 10; for (let k = 0; k < 10; k++) P[q + k] = P[k];
      P[q + 2] += r0 * 0.05; m = 2;
      if (!o.waxy) { P[3] = 0; P[q + 3] = 0; }
    }
    // ---- centreline rings (Catmull-Rom)
    let R = 0;
    const maxBody = this.maxRings - 2 * CAP;
    for (let i = 0; i < m - 1 && R < maxBody; i++) {
      const i0 = (i > 0 ? i - 1 : 0) * 10, i1 = i * 10, i2 = (i + 1) * 10, i3 = (i + 2 < m ? i + 2 : m - 1) * 10;
      const steps = (i === m - 2) ? SUB + 1 : SUB;
      const segL = Math.hypot(P[i2] - P[i1], P[i2 + 1] - P[i1 + 1], P[i2 + 2] - P[i1 + 2]) || 1e-5;
      for (let s = 0; s < steps && R < maxBody; s++) {
        const t = s / SUB, t2 = t * t, t3 = t2 * t;
        const c0 = -0.5 * t3 + t2 - 0.5 * t, c1 = 1.5 * t3 - 2.5 * t2 + 1, c2 = -1.5 * t3 + 2 * t2 + 0.5 * t, c3 = 0.5 * t3 - 0.5 * t2;
        const d0 = -1.5 * t2 + 2 * t - 0.5, d1 = 4.5 * t2 - 5 * t, d2 = -4.5 * t2 + 4 * t + 0.5, d3 = 1.5 * t2 - t;
        const q = R * 9;
        RC[q] = P[i0] * c0 + P[i1] * c1 + P[i2] * c2 + P[i3] * c3;
        RC[q + 1] = P[i0 + 1] * c0 + P[i1 + 1] * c1 + P[i2 + 1] * c2 + P[i3 + 1] * c3;
        RC[q + 2] = P[i0 + 2] * c0 + P[i1 + 2] * c1 + P[i2 + 2] * c2 + P[i3 + 2] * c3;
        let gx = P[i0] * d0 + P[i1] * d1 + P[i2] * d2 + P[i3] * d3, gy = P[i0 + 1] * d0 + P[i1 + 1] * d1 + P[i2 + 1] * d2 + P[i3 + 1] * d3, gz = P[i0 + 2] * d0 + P[i1 + 2] * d1 + P[i2 + 2] * d2 + P[i3 + 2] * d3;
        let gl = Math.hypot(gx, gy, gz);
        if (gl < 1e-7) { gx = P[i2] - P[i1]; gy = P[i2 + 1] - P[i1 + 1]; gz = P[i2 + 2] - P[i1 + 2]; gl = Math.hypot(gx, gy, gz); if (gl < 1e-7) { gx = 0; gy = 0; gz = 1; gl = 1; } }
        RC[q + 3] = gx / gl; RC[q + 4] = gy / gl; RC[q + 5] = gz / gl;
        // (radius: linear between nodes, slope blended between the nodes' central differences. A smoothstep here went
        //  flat at every node and steep in between, so any tapering stretch — the sac — was shaded as a stack of rings)
        RC[q + 6] = P[i1 + 3] + (P[i2 + 3] - P[i1 + 3]) * t;
        const sl1 = (P[i2 + 3] - P[i0 + 3]) * 0.5, sl2 = (P[i3 + 3] - P[i1 + 3]) * 0.5;
        RC[q + 7] = (sl1 + (sl2 - sl1) * t) / segL;                              // d(radius)/d(arc)
        RC[q + 8] = P[i1 + 4] + (P[i2 + 4] - P[i1 + 4]) * t;
        const cq = R * 4;
        RCOL[cq] = P[i1 + 5] + (P[i2 + 5] - P[i1 + 5]) * t; RCOL[cq + 1] = P[i1 + 6] + (P[i2 + 6] - P[i1 + 6]) * t;
        RCOL[cq + 2] = P[i1 + 7] + (P[i2 + 7] - P[i1 + 7]) * t; RCOL[cq + 3] = P[i1 + 8] + (P[i2 + 8] - P[i1 + 8]) * t;
        RBL[R] = P[i1 + 9] + (P[i2 + 9] - P[i1 + 9]) * t;
        R++;
      }
    }
    // ---- sweep: [tail cap] body [tip cap], frame transported from the root
    const pos = sys.pos, nor = sys.nor, col = sys.col, tub = sys.tub, cosT = this.tab.cos, sinT = this.tab.sin;
    const waxy = o.waxy ? 1 : 0, base = slot.start;
    const flat = this.flat, wide = flat < 1 ? Math.min(1.35, 1 / Math.sqrt(flat)) : 1, iflat = 1 / flat, iwide = 1 / wide;
    let ring = 0, nx = this.fx, ny = this.fy, nz = this.fz;
    for (let j = -(this.attached ? 0 : CAP); j < R + CAP; j++) {
      const src = j < 0 ? 0 : j >= R ? R - 1 : j, q = src * 9;
      const tx = RC[q + 3], ty = RC[q + 4], tz = RC[q + 5];
      // keep the frame perpendicular to the new tangent
      const dp = nx * tx + ny * ty + nz * tz; nx -= tx * dp; ny -= ty * dp; nz -= tz * dp;
      let nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-5) { if (Math.abs(tz) < 0.9) { nx = -ty; ny = tx; nz = 0; } else { nx = 1; ny = 0; nz = 0; } nl = Math.hypot(nx, ny, nz); }
      nx /= nl; ny /= nl; nz /= nl;
      if (j === 0 || (j === -CAP)) { this.fx = nx; this.fy = ny; this.fz = nz; }
      const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
      let cx = RC[q], cy = RC[q + 1], cz = RC[q + 2], r = RC[q + 6], tilt = -RC[q + 7], u = RC[q + 8];
      if (j < 0 || j >= R) {
        // hemispherical end: phi runs from the equator (0) to the pole
        const phi = (j < 0 ? -j : j - R + 1) / CAP * 1.5708, sgn = j < 0 ? -1 : 1, sp = Math.sin(phi), cp = Math.cos(phi);
        const off = r * sp * (j < 0 ? 0.8 : 0.9) * sgn;
        cx += tx * off; cy += ty * off; cz += tz * off; u += off * invR;
        tilt = sgn * sp / Math.max(cp, 0.02); r *= cp;
      }
      const nl2 = 1 / Math.sqrt(1 + tilt * tilt), nt = tilt * nl2;
      const cq = src * 4, cr = RCOL[cq], cg = RCOL[cq + 1], cb = RCOL[cq + 2], ca = RCOL[cq + 3];
      const bl = RBL[src], bph = u * 0.21 + this.born * 13.7, bcs = Math.cos(bph), bsn = Math.sin(bph), bph2 = u * 0.57 + 1.9, bcs2 = Math.cos(bph2), bsn2 = Math.sin(bph2);
      let v = (base + ring * SV), p3 = v * 3, p4 = v * 4;
      for (let k = 0; k <= S; k++) {
        const cs = cosT[k], sn = sinT[k];
        const ox = nx * cs + bx * sn, oy = ny * cs + by * sn, oz = nz * cs + bz * sn;
        pos[p3] = cx + ox * r * wide; pos[p3 + 1] = cy + oy * r * wide; pos[p3 + 2] = cz + oz * r * flat;
        if (flat < 1) {
          const ax = (ox * nl2 + tx * nt) * iwide, ay = (oy * nl2 + ty * nt) * iwide, az = (oz * nl2 + tz * nt) * iflat, al = 1 / (Math.sqrt(ax * ax + ay * ay + az * az) || 1);
          nor[p3] = ax * al; nor[p3 + 1] = ay * al; nor[p3 + 2] = az * al;
        } else { nor[p3] = ox * nl2 + tx * nt; nor[p3 + 1] = oy * nl2 + ty * nt; nor[p3 + 2] = oz * nl2 + tz * nt; }
        if (bl > 0.02) {
          // one broad wandering streak + a thinner one on the other side
          const band = Math.max(cs * bcs + sn * bsn, 0.8 * (cs * bcs2 + sn * bsn2) - 0.1);
          let w = (bl * (0.45 + 0.85 * band) - 0.42) * 5.0; w = w < 0 ? 0 : w > 1 ? 1 : w; w = w * w * (3 - 2 * w);
          col[p4] = cr + (BLOODY[0] - cr) * w; col[p4 + 1] = cg + (BLOODY[1] - cg) * w; col[p4 + 2] = cb + (BLOODY[2] - cb) * w; col[p4 + 3] = ca;
        } else { col[p4] = cr; col[p4 + 1] = cg; col[p4 + 2] = cb; col[p4 + 3] = ca; }
        tub[p4] = u; tub[p4 + 1] = k / S; tub[p4 + 2] = waxy; tub[p4 + 3] = o.radius;
        p3 += 3; p4 += 4;
      }
      ring++;
      if (ring >= this.maxRings) break;
    }
    // rings left over from a longer build collapse onto the last one
    if (ring < this.builtRings) {
      const lv = (base + (ring - 1) * SV + S) * 3, x = pos[lv], y = pos[lv + 1], z = pos[lv + 2];
      for (let v = (base + ring * SV) * 3, end = (base + this.builtRings * SV) * 3; v < end; v += 3) { pos[v] = x; pos[v + 1] = y; pos[v + 2] = z; }
    }
    const dirty = Math.max(ring, this.builtRings) * SV;
    this.builtRings = ring;
    sys._dirty(base, dirty);
  }

  tip() { return this.nodes[0]; }
  nearest(x, y) {
    let best = 1e9;
    const ns = this.nodes;
    for (let i = 0; i < ns.length; i++) { const a = ns[i], d = Math.hypot(a.x - x, a.y - y); if (d < best) best = d; }
    return best;
  }
  dispose() {
    if (this.dead) return;
    this.dead = true;
    if (this.slot) { this.sys._freeSlot(this.slot); this.slot = null; }
  }
}

// ====================================================================================================== threads
class ThreadHandle {
  constructor(sys, i) { this.sys = sys; this.i = i; this.live = false; this.attached = false; this.length = 0; }
  feed(len) { if (this.live && this.attached) this.sys._feed(this.i, len); }
  release() { if (this.live && this.attached) this.sys._release(this.i); }
  get dead() { return !this.live; }
}
class Threads {
  constructor(system, renderer) {
    this.sys = system;
    const sh = renderer.shared || {};
    const N = MAX_THREADS;
    const g = new THREE.InstancedBufferGeometry();
    const rings = THREAD_SEG + 1, pos = new Float32Array(rings * THREAD_SIDES * 3), idx = [];
    for (let j = 0; j < rings; j++) for (let k = 0; k < THREAD_SIDES; k++) {
      const a = k / THREAD_SIDES * Math.PI * 2, t = j / THREAD_SEG;
      pos.set([Math.cos(a), Math.sin(a), Math.pow(t, 1.5)], (j * THREAD_SIDES + k) * 3);     // rings bunch up near the root bend
      if (j < rings - 1) { const p = j * THREAD_SIDES + k, q = j * THREAD_SIDES + (k + 1) % THREAD_SIDES; idx.push(p, q, p + THREAD_SIDES, q, q + THREAD_SIDES, p + THREAD_SIDES); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    const mk = (name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.aRoot = mk('iRoot'); this.aDir = mk('iDir'); this.aShape = mk('iShape'); this.aLook = mk('iLook');
    g.instanceCount = 0;
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: THREAD_VERT, fragmentShader: THREAD_FRAG, defines: Object.assign({}, renderer.matterDefines),
      uniforms: { tC: sh.tC || { value: null }, uWin: sh.uWin || { value: new THREE.Vector4(-6, -8, 12, 16) }, uHasField: { value: sh.tC ? 1 : 0 }, uPx: sh.uPx || { value: 100 }, uShadow: { value: 0 }, uLightDir: sh.uLightDir, uUV: sh.uUV || { value: 0 }, uLightCol: sh.uLightCol, uAmbK: sh.uMatAmbK || sh.uAmbK || { value: new THREE.Vector4(1, 1, 1, 1) }, uSpecK: sh.uSpecK || { value: 1 } },
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    // second pass of the same instances, flattened onto the skin: contact shadows without a caster pass
    this.shadowMat = new THREE.ShaderMaterial({
      vertexShader: THREAD_VERT, fragmentShader: THREAD_FRAG, defines: Object.assign({}, renderer.matterDefines), transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: Object.assign({}, this.mat.uniforms, { uShadow: { value: 1 } }),
    });
    this.shadow = new THREE.Mesh(g, this.shadowMat);
    this.shadow.frustumCulled = false; this.shadow.renderOrder = 1;
    renderer.scene.add(this.shadow, this.mesh);
    // cpu state: 0 free, 1 waiting, 2 growing, 3 settling, 4 resting, 5 wiped
    this.state = new Uint8Array(N); this.target = new Float32Array(N); this.speed = new Float32Array(N);
    this.leanV = new Float32Array(N); this.timer = new Float32Array(N); this.seq = new Uint32Array(N); this.auto = new Uint8Array(N);
    this.wx = new Float32Array(N); this.wy = new Float32Array(N);
    this.handles = []; for (let i = 0; i < N; i++) this.handles.push(new ThreadHandle(this, i));
    this.high = 0; this.count = 0; this.active = false; this._seq = 1; this._dirtyAll = false;
  }
  spawn(o, deform) {
    // find a free slot (or recycle the oldest resting thread)
    let i = -1;
    for (let k = 0; k < MAX_THREADS; k++) if (this.state[k] === 0) { i = k; break; }
    if (i < 0) { let best = 0xffffffff; for (let k = 0; k < MAX_THREADS; k++) if (this.state[k] === 4 && this.seq[k] < best) { best = this.seq[k]; i = k; } if (i < 0) i = 0; this.handles[i].live = false; this.count--; }
    const x = o.x, y = o.y, r = o.radius || 0.012;
    let z = o.z, ux = 0, uy = 0;
    if (deform) { if (z === undefined) z = deform.heightAt(x, y); deform.normalAt(x, y, _n3); ux = _n3.x; uy = _n3.y; }
    if (z === undefined) z = 0;
    // exit direction -> fall direction + initial angle off the normal
    const d = o.dir, a = Math.random() * 6.283;
    let ex = Math.cos(a), ey = Math.sin(a), th0 = 0.12 + Math.random() * 0.35;
    if (d) { const h = Math.hypot(d.x - ux, d.y - uy); if (h > 0.02) { ex = (d.x - ux) / h; ey = (d.y - uy) / h; th0 = Math.min(1.2, Math.atan2(h, Math.max(d.z, 0.05))); } }
    const curl = o.curl === undefined ? 0.5 : o.curl, q = i * 4;
    const R = this.aRoot.array, D = this.aDir.array, S = this.aShape.array, L = this.aLook.array;
    R[q] = x; R[q + 1] = y; R[q + 2] = z - r * 0.5; R[q + 3] = r;
    D[q] = ex; D[q + 1] = ey; D[q + 2] = th0; D[q + 3] = 0;
    S[q] = curl * r * (1.2 + 2.6 * Math.random()); S[q + 1] = (1.5 + 4 * Math.random()) / Math.max(r * 22, 0.12); S[q + 2] = Math.random() * 6.283; S[q + 3] = 0;
    L[q] = o.tipDark === undefined ? 0.8 : o.tipDark; L[q + 1] = 1; L[q + 2] = ux; L[q + 3] = uy;
    this.target[i] = o.length || 0.35; this.speed[i] = o.speed || 1.2; this.leanV[i] = 0; this.auto[i] = o.auto === false ? 0 : 1;
    this.timer[i] = o.delay || 0; this.state[i] = o.delay > 0 ? 1 : 2; this.seq[i] = this._seq++;
    if (i >= this.high) this.high = i + 1;
    this.count++; this.active = true;
    const h = this.handles[i]; h.live = true; h.attached = true; h.length = 0;
    return h;
  }
  _feed(i, len) {
    const D = this.aDir.array, q = i * 4;
    D[q + 3] += len; this.handles[i].length = D[q + 3];
    if (this.state[i] > 2) this.state[i] = 2;
    this.active = true;
  }
  _release(i) { this.handles[i].attached = false; if (this.state[i] <= 2) { this.state[i] = 3; this.timer[i] = 0; } this.active = true; }
  update(dt) {
    if (!this.active) return;
    const D = this.aDir.array, S = this.aShape.array, L = this.aLook.array, R = this.aRoot.array;
    let any = false, lo = MAX_THREADS, hi = -1;
    for (let i = 0; i < this.high; i++) {
      const st = this.state[i]; if (st === 0 || st === 4) continue;
      const q = i * 4; any = true; if (i < lo) lo = i; if (i > hi) hi = i;
      if (st === 1) { this.timer[i] -= dt; if (this.timer[i] <= 0) this.state[i] = 2; continue; }
      if (st === 5) {
        L[q + 1] -= dt * 4; R[q] += this.wx[i] * dt * 1.5; R[q + 1] += this.wy[i] * dt * 1.5;
        if (L[q + 1] <= 0) { L[q + 1] = 0; D[q + 3] = 0; this.state[i] = 0; this.handles[i].live = false; this.count--; }
        continue;
      }
      const r = R[q + 3];
      let target;
      if (st === 2) {
        if (this.auto[i]) {
          // comes out in little jerks
          const jerk = 0.55 + 0.45 * Math.sin(this.seq[i] * 1.7 + D[q + 3] * 60);
          D[q + 3] = Math.min(this.target[i], D[q + 3] + this.speed[i] * jerk * dt);
          this.handles[i].length = D[q + 3];
          if (D[q + 3] >= this.target[i]) this._release(i);
        }
        const w = D[q + 3] / (r * 38);
        target = Math.min(0.55, w * w);                      // droops more the longer it gets
      } else { target = 1; this.timer[i] += dt; }
      // lean is a damped spring: threads flop over with a little bounce
      this.leanV[i] += ((target - S[q + 3]) * 90 - this.leanV[i] * 9) * dt;
      S[q + 3] = clamp(S[q + 3] + this.leanV[i] * dt, 0, 1.06);
      if (st === 3 && this.timer[i] > 0.5 && Math.abs(this.leanV[i]) < 0.02 && Math.abs(1 - S[q + 3]) < 0.01) { S[q + 3] = 1; this.state[i] = 4; }
    }
    this.active = any;
    if (hi >= lo || this._dirtyAll) {
      if (this._dirtyAll) { lo = 0; hi = this.high - 1; this._dirtyAll = false; }
      const s = lo * 4, c = (hi - lo + 1) * 4;
      this.sys._range(this.aDir, s, c); this.sys._range(this.aShape, s, c); this.sys._range(this.aLook, s, c); this.sys._range(this.aRoot, s, c);
    }
    this.geo.instanceCount = this.high;
    this.mesh.visible = this.shadow.visible = this.count > 0;
  }
  wipeAt(x, y, r, dx, dy) {
    let n = 0;
    const R = this.aRoot.array, D = this.aDir.array;
    for (let i = 0; i < this.high; i++) {
      const st = this.state[i]; if (st < 3 || st === 5) continue;
      const q = i * 4, len = D[q + 3];
      // lies from the root along the fall direction
      const mx = R[q] + D[q] * len * 0.5, my = R[q + 1] + D[q + 1] * len * 0.5;
      if (Math.hypot(mx - x, my - y) < r + len * 0.5) { this.state[i] = 5; this.wx[i] = dx; this.wy[i] = dy; n++; }
    }
    if (n) this.active = true;
    return n;
  }
}

// ====================================================================================================== system
export class StrandSystem {
  constructor(renderer) {
    this.r = renderer;
    this.scene = renderer.scene;
    const sh = renderer.shared || {};
    renderer.matter = renderer.matter || {};
    renderer.matter.strands = this;
    this.clock = 0;
    this._e = { x: 0, y: 0, z: 1 };
    this._pts = new Float32Array((120 + 3) * 10);
    // ---- shared tube buffers
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(VCAP * 3); this.nor = new Float32Array(VCAP * 3);
    this.col = new Float32Array(VCAP * 4); this.tub = new Float32Array(VCAP * 4);
    this.idx = new Uint16Array(VCAP * 6);
    const dyn = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    this.aPos = dyn(this.pos, 3); this.aNor = dyn(this.nor, 3); this.aCol = dyn(this.col, 4); this.aTub = dyn(this.tub, 4);
    this.aIdx = dyn(this.idx, 1);
    g.setAttribute('position', this.aPos); g.setAttribute('normal', this.aNor); g.setAttribute('aCol', this.aCol); g.setAttribute('aTube', this.aTub);
    g.setIndex(this.aIdx);
    g.setDrawRange(0, 0);
    this.geo = g;
    const hasField = sh.tC && sh.tA0 ? 1 : 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: TUBE_VERT, fragmentShader: TUBE_FRAG, defines: Object.assign({}, renderer.matterDefines),
      uniforms: {
        tC: sh.tC || { value: null }, tA0: sh.tA0 || { value: null }, uHasField: { value: hasField },
        uWin: sh.uWin || { value: new THREE.Vector4(-6, -8, 12, 16) }, uLightDir: sh.uLightDir, uLightCol: sh.uLightCol, uUV: sh.uUV || { value: 0 },
        uAmbK: sh.uMatAmbK || sh.uAmbK || { value: new THREE.Vector4(1, 1, 1, 1) }, uSpecK: sh.uSpecK || { value: 1 },
      },
    });
    this.matWet = this.matWaxy = this.mat;      // legacy names
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.layers.enable(1);                  // shadow caster slab
    this.mesh.visible = false;
    this.scene.add(this.mesh);
    this.free = [{ start: 0, size: VCAP }];
    this.high = 0;                               // highest vertex in use
    this._dMin = VCAP; this._dMax = 0; this._iMin = VCAP * 6; this._iMax = 0;

    this.threads = new Threads(this, renderer);
    this.list = [];
    this.active = false;
    this.deform = null;
    this.simMs = 0; this._awake = 0;
  }
  get fluid() { return this.r.matter && this.r.matter.fluid; }

  // ---- vertex budget
  _allocSlot(rings, sides, owner) {
    const size = rings * (sides + 1);
    let slot = this._take(size);
    for (let guard = 0; !slot && guard < 40; guard++) {
      // out of room: clean away the oldest loose piece and try again
      let old = null;
      for (let i = 0; i < this.list.length; i++) { const s = this.list[i]; if (s !== owner && !s.attached && !s.dead && s.slot && (!old || s.born < old.born)) old = s; }
      if (!old) break;
      this._bake(old); old.dispose();
      slot = this._take(size);
    }
    if (!slot) return null;
    // topology
    const idx = this.idx, SV = sides + 1, base = slot.start;
    let k = base * 6;
    for (let j = 0; j < rings - 1; j++) for (let s = 0; s < sides; s++) {
      const a = base + j * SV + s, b = a + 1, c = a + SV, d = c + 1;
      idx[k++] = a; idx[k++] = b; idx[k++] = c; idx[k++] = b; idx[k++] = d; idx[k++] = c;
    }
    const end = (base + size) * 6;
    idx.fill(0, k, end);
    // park the vertices somewhere harmless until the first build
    this.pos.fill(0, base * 3, (base + size) * 3);
    this._dirty(base, size);
    this._iMin = Math.min(this._iMin, base * 6); this._iMax = Math.max(this._iMax, end);
    if (base + size > this.high) this.high = base + size;
    return slot;
  }
  _take(size) {
    const fr = this.free;
    for (let i = 0; i < fr.length; i++) {
      const f = fr[i];
      if (f.size >= size) {
        const slot = { start: f.start, size };
        f.start += size; f.size -= size;
        if (f.size === 0) fr.splice(i, 1);
        return slot;
      }
    }
    return null;
  }
  _freeSlot(slot) {
    const a = slot.start * 6, b = (slot.start + slot.size) * 6;
    this.idx.fill(0, a, b);
    this._iMin = Math.min(this._iMin, a); this._iMax = Math.max(this._iMax, b);
    const fr = this.free;
    let i = 0; while (i < fr.length && fr[i].start < slot.start) i++;
    fr.splice(i, 0, { start: slot.start, size: slot.size });
    // merge neighbours
    for (let k = fr.length - 2; k >= 0; k--) if (fr[k].start + fr[k].size === fr[k + 1].start) { fr[k].size += fr[k + 1].size; fr.splice(k + 1, 1); }
    const last = fr[fr.length - 1];
    this.high = last && last.start + last.size === VCAP ? last.start : VCAP;
  }
  _dirty(start, count) { if (start < this._dMin) this._dMin = start; if (start + count > this._dMax) this._dMax = start + count; }
  // Mark [start, start+count) of an attribute for upload. One persistent range object per attribute: it grows
  // until three.js has uploaded it (three empties attr.updateRanges after bufferSubData), so several sim steps
  // without a render in between never lose data, and nothing is allocated per frame.
  _range(attr, start, count) {
    const ro = attr._ro || (attr._ro = { start: 0, count: 0 });
    if (attr.updateRanges.length === 0) { ro.start = start; ro.count = count; attr.updateRanges.push(ro); }
    else { const a = Math.min(ro.start, start), b = Math.max(ro.start + ro.count, start + count); ro.start = a; ro.count = b - a; }
    attr.needsUpdate = true;
  }
  _flush() {
    if (this._dMax > this._dMin) {
      const s = this._dMin, c = this._dMax - this._dMin;
      this._range(this.aPos, s * 3, c * 3); this._range(this.aNor, s * 3, c * 3); this._range(this.aCol, s * 4, c * 4); this._range(this.aTub, s * 4, c * 4);
      this._dMin = VCAP; this._dMax = 0;
    }
    if (this._iMax > this._iMin) {
      this._range(this.aIdx, this._iMin, this._iMax - this._iMin);
      this._iMin = VCAP * 6; this._iMax = 0;
    }
    this.geo.setDrawRange(0, this.high * 6);
    this.mesh.visible = this.high > 0;
  }
  // a piece that is about to be recycled leaves a greasy mark instead of just vanishing
  _bake(s) {
    const f = this.fluid; if (!f || !f.stain) return;
    const ns = s.nodes, o = s.o, step = Math.max(1, Math.round(o.radius * 2.5 / o.segLen));
    for (let i = 0; i < ns.length; i += step) { const a = ns[i]; f.stain(a.x, a.y, o.radius * 1.8, o.waxy ? 0.22 : 0.4, 0, 0.15, 0, 0); }
  }
  // the tip side of 'src' (nodes 0..cut) breaks off as a new free strand
  _split(src, cut) {
    const part = src.nodes.splice(0, cut + 1);
    const o = Object.assign({}, src.o, { maxNodes: Math.max(3, part.length + 1), breakLen: 0 });
    const s = new Strand(this, src.pore, src.dir, o);
    s._pool.push(s.nodes.pop());
    for (let i = 0; i < part.length; i++) s.nodes.push(part[i]);
    s.attached = false; s.emitted = part.length; s.length = part.length * o.segLen;
    s.fx = src.fx; s.fy = src.fy; s.fz = src.fz; s.cool = 0.8; s._blW = src._blW;
    // the two fracture faces fly apart a little
    const a = part[part.length - 1];
    a.px -= (Math.random() - 0.5) * 0.01; a.py -= (Math.random() - 0.5) * 0.01; a.pz -= 0.006;
    src.asleep = false; src.sleep = 0;
    this.list.push(s);
    s.build();
    return s;
  }

  // ---- public
  create(pore, dir, opts) { const s = new Strand(this, pore, dir, opts); this.list.push(s); return s; }
  /** self-contained worm / rope: see the header for the options */
  spawnWorm(o = {}) {
    const D = this.deform, x = o.x ?? (o.pos ? o.pos.x : 0), y = o.y ?? (o.pos ? o.pos.y : 0);
    const z = o.z ?? (o.pos && o.pos.z !== undefined ? o.pos.z : D ? D.heightAt(x, y) : 0);
    let dir = o.dir;
    if (!dir) { dir = { x: 0, y: 0, z: 1 }; if (D) { D.normalAt(x, y, _n3); const a = Math.random() * 6.283, t = 0.2; dir = { x: _n3.x + Math.cos(a) * t, y: _n3.y + Math.sin(a) * t, z: _n3.z }; const l = Math.hypot(dir.x, dir.y, dir.z); dir.x /= l; dir.y /= l; dir.z /= l; } }
    const kind = o.kind || 'sebum', waxy = kind === 'sebum', radius = o.radius || (waxy ? 0.06 : 0.04);
    const stiff = o.stiffness === undefined ? (waxy ? 0.92 : 0.22) : o.stiffness;
    const segLen = radius * (waxy ? 1.35 : 1.25), length = o.length || 1.5;
    const opts = Object.assign({
      radius, segLen, bend: stiff, damping: waxy ? 0.86 : 0.90, maxNodes: Math.min(120, Math.ceil(length / segLen) + 3),
      friction: waxy ? 0.55 : 0.75, lump: waxy ? 0.10 : 0.16, waxy, kind, tipDark: o.tipDark ?? (waxy ? 1 : 0), curl: o.curl || 0, bloodMix: o.bloodMix || 0,
    }, o.opts);
    for (const k of ['brittle', 'breakLen', 'melt', 'gloss', 'colorAt', 'taper', 'gravity']) if (o[k] !== undefined) opts[k] = o[k];
    const s = this.create({ x, y, z }, dir, opts);
    if (o.speed > 0) { s.autoSpeed = o.speed; s.autoLeft = length; }
    return s;
  }
  spawnThread(o) { return this.threads.spawn(o, this.deform); }
  spawnThreads(o = {}) {
    const out = [], n = o.count || 12, spread = o.spread ?? 0.4;
    const rg = (v, d) => (Array.isArray(v) ? v[0] + (v[1] - v[0]) * Math.random() : v === undefined ? d : v);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * spread;
      out.push(this.threads.spawn({
        x: (o.x || 0) + Math.cos(a) * d, y: (o.y || 0) + Math.sin(a) * d, dir: o.dir,
        radius: rg(o.radius, 0.0055 + Math.random() * 0.0065), length: rg(o.length, 0.12 + Math.random() * 0.3), speed: rg(o.speed, 0.8 + Math.random() * 1.2),
        curl: rg(o.curl, 0.3 + Math.random() * 0.6), tipDark: rg(o.tipDark, 0.4 + Math.random() * 0.6), delay: Math.random() * (o.stagger ?? 0.5), auto: o.auto,
      }, this.deform));
    }
    return out;
  }

  update(dt, deform) {
    const t0 = now();
    this.deform = deform; this.clock += dt;
    const L = this.list;
    let active = false, awake = 0, resting = 0, oldest = null, nodes = 0;
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      if (!s.asleep && !s.dead) { active = true; awake++; }
      s.update(dt, deform);
      if (!s.wiped && !s.dead) nodes += s.nodes.length;
      if (!s.attached && !s.wiped && !s.melting && !s.dead) { resting++; if (!oldest || s.born < oldest.born) oldest = s; }
    }
    // cap the amount of debris lying around: the oldest piece is smeared away
    // (also when the node budget is blown: the simulation cost is per node)
    if ((resting > MAX_RESTING || nodes > NODE_BUDGET) && oldest) { this._bake(oldest); oldest.wipe(0, 0); }
    for (let i = L.length - 1; i >= 0; i--) if (L[i].dead) { L[i] = L[L.length - 1]; L.pop(); active = true; }
    this.threads.update(dt);
    this._flush();
    this.active = active || this.threads.active;
    this._awake = awake;
    this.simMs += (now() - t0 - this.simMs) * 0.05;
  }
  wipeAt(x, y, r) {
    // wipe direction from the previous call of the same stroke
    let dx = 0, dy = 0;
    if (this._wt !== undefined && this.clock - this._wt < 0.25) { dx = x - this._wx; dy = y - this._wy; const l = Math.hypot(dx, dy); if (l > 1e-4) { dx /= l; dy /= l; } }
    this._wx = x; this._wy = y; this._wt = this.clock;
    let n = 0;
    const L = this.list;
    for (let i = 0; i < L.length; i++) { const s = L[i]; if (!s.attached && !s.wiped && !s.dead && s.nearest(x, y) < r + s.o.radius) { s.wipe(dx, dy); n++; } }
    n += this.threads.wipeAt(x, y, r, dx, dy);
    return n;
  }
  wipeAll() {
    let n = 0;
    const L = this.list;
    for (let i = 0; i < L.length; i++) { const s = L[i]; if (!s.attached && !s.wiped && !s.dead) { s.wipe(0, 0); n++; } }
    n += this.threads.wipeAt(0, 0, 1e6, 0, 0);
    return n;
  }
  /** new client: drop every strand and thread at once (no smear, no stain) */
  clear() {
    for (const s of this.list.slice()) s.dispose();
    this.list.length = 0;
    const T = this.threads;
    for (let i = 0; i < MAX_THREADS; i++) { T.state[i] = 0; T.handles[i].live = false; T.handles[i].attached = false; }
    T.high = 0; T.count = 0; T.geo.instanceCount = 0; T.mesh.visible = T.shadow.visible = false; T.active = false;
    this._wt = undefined; this.active = true;
  }
  stats() {
    let nodes = 0;
    for (let i = 0; i < this.list.length; i++) nodes += this.list[i].nodes.length;
    return { strands: this.list.length, awake: this._awake, nodes, verts: this.high, vertCap: VCAP, threads: this.threads.count, threadCap: MAX_THREADS, drawCalls: (this.high > 0 ? 1 : 0) + (this.threads.count > 0 ? 1 : 0), simMs: +this.simMs.toFixed(3) };
  }
}
