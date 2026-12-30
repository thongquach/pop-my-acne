import * as THREE from 'three';
import { Lesion, registerLesion } from './base.js';
import { solidMaterial, tubeGeometry, addDebris, setFade } from './solids.js';
import { clamp, damp } from '../config.js';
const N = 150, NC = 72, NR = 5, SWEET = [0.3, 0.68];
const _dir = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
export class Ingrown extends Lesion {
static type = 'ingrown';
static label = 'Lông mọc ngược';
static blurb = 'Sợi lông cuộn dưới da. Chích mở, rồi dùng nhíp kéo từ từ.';
static footprint = 0.7;
static tools = ['lancet', 'tweezers'];
static sound = { burst: 'plop', flow: 'none', pitch: 1.4 };
static tier = 2;
constructor(ctx, id, x, y, rng, opts) {
super(ctx, id, x, y, rng, opts);
const sz = this.size;
this.R = rng.range(0.36, 0.44) * sz; this.H = rng.range(0.13, 0.17) * sz;
this.r = this.R; this.depth = 0.35; this.inflam = 1.2; this.visc = 2;
const p = this.prim = this.addPrim(x, y, this.R);
p.h = this.H; p.sharp = 1.6; p.red = this.inflam; p.taut = 0.6; p.pus = 0.12; p.headR = this.R * 0.2;
this.hairLen = rng.range(1.3, 2.0) * sz; this.hairOut = 0; this.hairFree = false; this.tipPos = null; this.hTension = 0; this.snaps = 0;
this.phase0 = rng() * 6.283; this.turn = rng() < 0.5 ? -1 : 1; this.lanceRange = [0.14, 0.62];
const R = ctx.renderer;
this.hairMat = solidMaterial(R, { color: [0.075, 0.05, 0.04], gloss: 0.8, pattern: 4 });
this.coilMat = solidMaterial(R, { color: [0.25, 0.12, 0.10], gloss: 0, alpha: 0.17 });
this.haloMat = solidMaterial(R, { color: [0.30, 0.13, 0.11], gloss: 0, alpha: 0.075 });
this.bulbMat = solidMaterial(R, { color: [0.88, 0.80, 0.66], gloss: 0.55, sss: [0.35, 0.22, 0.12] });
this.sheathMat = solidMaterial(R, { color: [0.95, 0.90, 0.80], gloss: 0.9, alpha: 0.32, rim: 0.7 });
this.pts = Array.from({ length: N }, () => ({ x: 0, y: 0, z: 0 }));
this.cpts = Array.from({ length: NC }, () => ({ x: 0, y: 0, z: 0 }));
this.hair = new THREE.Mesh(tubeGeometry(this.pts, 0.009, 8), this.hairMat); this.hair.frustumCulled = false; this.hair.visible = false; this.hair.layers.enable(1);
this.coil = new THREE.Mesh(tubeGeometry(this.cpts, 0.006, 8), this.coilMat); this.coil.frustumCulled = false; this.coil.renderOrder = 3;
this.halo = [0, 1].map((k) => { const m = new THREE.Mesh(tubeGeometry(this.cpts, 0.02, 8), this.haloMat); m.frustumCulled = false; m.renderOrder = 2; return m; });
const sg = new THREE.SphereGeometry(1, 14, 10);
this.bulb = new THREE.Mesh(sg, this.bulbMat); this.sheath = new THREE.Mesh(sg, this.sheathMat); this.sheath.renderOrder = 4;
for (const m of [this.bulb, this.sheath]) { m.frustumCulled = false; m.visible = false; }
R.scene.add(this.hair); R.scene.add(this.coil); for (const m of this.halo) R.scene.add(m); R.scene.add(this.bulb); R.scene.add(this.sheath);
this.loop = { a: rng.range(0.10, 0.22), pa: rng() * 6.283, b: rng.range(0.05, 0.12), pb: rng() * 6.283, sq: rng.range(0.72, 0.9), rot: rng() * 3.14, curl: rng.range(5.6, 7.0) };
this.rest = null; this.fade = 1; this._dirty = true; this.dropT = 0;
this.ridge = [];
for (let i = 0; i < NR; i++) { const q = this.addPrim(x, y, this.R * 0.3); q.h = 0; q.sharp = 0.9; q.red = 0; q.taut = 0; this.ridge.push(q); }
this.pullQ = { t: 0, taut: 0, spike: 0, stall: 0, grabs: 0, v1: 0, v2: 0, last: 0 };
this.buildCoil();
}
dispose() { super.dispose(); const sc = this.ctx.renderer.scene; for (const m of [this.hair, this.coil, ...this.halo, this.bulb, this.sheath]) sc.remove(m); this.hair.geometry.dispose(); this.coil.geometry.dispose(); for (const m of this.halo) m.geometry.dispose(); }
get sweet() { return this._sweet; }
porePos() { return { x: this.x, y: this.y, z: this.ctx.deform.heightAt(this.x, this.y) }; }
update(dt) {
super.update(dt);
const s = this.input(dt), p = this.prim, { bus, rng } = this.ctx;
if (this.wiped) { this.fade -= dt * 5; const f = Math.max(0, this.fade); setFade(this.hairMat, f); setFade(this.bulbMat, f); setFade(this.sheathMat, f); if (this.fade <= 0) { this.hair.visible = false; this.bulb.visible = this.sheath.visible = false; this.wiped = false; } }
if (this.drained) {
if (s > 0.35 && this.state !== 'healed') this.hurt(dt, s, 'oversqueeze');
if (s < 0.1) this.heal += dt * (1 + 2 * this.cooled);
const k = Math.exp(-this.heal / 8);
p.h = damp(p.h, this.H * (0.15 + 0.2 * k), 4, dt); p.red = this.inflam * (0.3 + 0.7 * k) + this.bruise * 0.5; p.wound = 0.5 * k; p.taut = 0.15; p.blanch = 0.3 * s; p.holeD = damp(p.holeD, 0.02, 2, dt);
if (s > 0.05) bus.emit('pressure', { lesion: this, value: s, tension: 0, pain: this.pain });
this.setState(this.heal > 14 ? 'healed' : 'spent');
if (this.dropT > 0 || this.tipPos) { this.dropT -= dt; this.buildHair(); }
return;
}
if (!this.opened) {
this.hurt(dt, s, 'sealed', 0.7);
this.setState(s > 0.02 ? 'pressing' : 'idle');
} else {
if (s > 0.45 && this.hairOut < this.hairLen * 0.14) { this.hairOut += dt * 0.08 * s; this._dirty = true; if (rng() < dt * 3) this.bead(rng() < 0.6 ? 'pus' : 'serum', 0.018, 0.02); }
if (s > 0.3 && !this.tipPos) this.say('tweeze', 'tweezers');
this.setState(this.tipPos ? (this.hTension > 0.75 ? 'straining' : 'extruding') : s > 0.02 ? 'pressing' : 'idle');
}
this.tension = damp(this.tension, this.tipPos ? clamp(this.hTension, 0, 1) : this.futileT, 10, dt);
this._sweet = this.tipPos && !this.hairFree ? SWEET : null;
p.h = damp(p.h, this.H * (1 + 0.3 * s + 0.25 * this.tension) * (1 - 0.3 * this.hairOut / this.hairLen), 12, dt);
p.blanch = 0.7 * s; p.red = this.inflam + this.bruise * 0.5; p.wx = Math.sin(this.time * 36) * 0.006 * this.tension; p.wy = 0;
if (s > 0.02 || this.tipPos) bus.emit('pressure', { lesion: this, value: Math.max(s, this.tipPos ? 0.2 + 0.5 * this.tension : 0), tension: this.tension, pain: this.pain });
if (this._dirty || this.tipPos || s > 0.02) { this.buildHair(); this.buildCoil(); this._dirty = false; }
}
buildCoil() {
const D = this.ctx.deform, frac = 1 - this.hairOut / this.hairLen, c = this.cpts, n = c.length, lp = this.loop;
const vis = frac > 0.03 && !this.hairFree;
this.coil.visible = vis; for (const m of this.halo) m.visible = vis;
if (!vis) { for (const q of this.ridge) q.h = 0; return; }
const turns = 1.3 * Math.min(1, frac * 1.15), r0 = this.R * 0.36, cr = Math.cos(lp.rot), sr = Math.sin(lp.rot);
for (let i = 0; i < n; i++) {
const u = i / (n - 1), a = this.phase0 + this.turn * u * turns * 6.283;
const out = u < 0.2 ? (u / 0.2) * (u / 0.2) * (3 - 2 * u / 0.2) : 1;
const r = r0 * out * (0.82 + 0.18 * u) * (1 + lp.a * Math.sin(2 * a + lp.pa) + lp.b * Math.sin(3 * a + lp.pb)) * (0.55 + 0.45 * frac);
const ex = Math.cos(a) * r, ey = Math.sin(a) * r * lp.sq;
const x = this.x + ex * cr - ey * sr, y = this.y + ex * sr + ey * cr;
c[i].x = x; c[i].y = y; c[i].z = D.heightAt(x, y) + 0.004;
}
for (let k = 0; k < NR; k++) {
const q = this.ridge[k], u = 0.3 + 0.62 * k / (NR - 1), a = c[Math.round(u * (n - 1))];
q.x = a.x; q.y = a.y; q.r = this.R * 0.3;
q.h = this.H * 0.085 * Math.min(1, frac * 1.6) * (this.opened ? 0.75 : 1) * (1 - 0.3 * u);
}
const taper = (u) => Math.min(1, u * 9 + 0.35) * (1 - 0.75 * Math.pow(u, 3));
tubeGeometry(c, (u) => 0.0075 * taper(u), 8, this.coil.geometry);
tubeGeometry(c, (u) => 0.014 * taper(u), 8, this.halo[0].geometry);
tubeGeometry(c, (u) => 0.024 * taper(u), 8, this.halo[1].geometry);
}
curl(x0, y0, h0, zf) {
const D = this.ctx.deform, pts = this.pts, ds = this.hairLen / (N - 1), lp = this.loop;
let x = x0, y = y0;
for (let i = 0; i < N; i++) {
const u = i / (N - 1);
const h = h0 + this.turn * (lp.curl * u - 0.40 * lp.curl * u * u) + 0.16 * Math.sin(u * 5.3 + lp.pa);
pts[i].x = x; pts[i].y = y; pts[i].z = D.heightAt(x, y) + zf(u);
x += Math.cos(h) * ds; y += Math.sin(h) * ds;
}
}
buildHair() {
const D = this.ctx.deform, pts = this.pts, P = this.porePos();
const out = this.hairOut;
this.hair.visible = out > 0.01 && this.fade > 0;
this.bulb.visible = this.sheath.visible = this.hair.visible && this.hairFree;
if (!this.hair.visible) return;
const lam = 0.42, om = 6.283 / lam;
if (this.tipPos && !this.hairFree) {
const T = this.tipPos, ax = T.x - P.x, ay = T.y - P.y, az = T.z - P.z, L = Math.hypot(ax, ay, az) || 1e-3;
const tx = ax / L, ty = ay / L, tz = az / L;
let e1x = -ty, e1y = tx, e1z = 0; const l1 = Math.hypot(e1x, e1y) || 1; e1x /= l1; e1y /= l1;
const e2x = ty * e1z - tz * e1y, e2y = tz * e1x - tx * e1z, e2z = tx * e1y - ty * e1x;
const slack = clamp((out - L) / Math.max(out, 0.05), 0, 0.8), ten = clamp(this.hTension, 0, 1);
for (let i = 0; i < N; i++) {
const u = i / (N - 1), env = Math.sqrt(Math.sin(Math.PI * u));
const rho = (0.034 * (1 - 0.9 * ten) * (0.3 + 0.7 * (1 - u)) + 0.04 * slack) * env;
const ph = this.phase0 + this.turn * u * out * om * (1 - 0.45 * ten);
const cs = Math.cos(ph) * rho, sn = Math.sin(ph) * rho * 0.55, sag = slack * 0.22 * L * Math.sin(Math.PI * u);
pts[i].x = P.x + ax * u + e1x * cs + e2x * sn; pts[i].y = P.y + ay * u + e1y * cs + e2y * sn - sag * 0.5; pts[i].z = P.z + az * u + e1z * cs + e2z * sn - sag;
}
} else if (this.hairFree) {
const T = this.tipPos, c = this.rest;
if (T && !c) {
const h0 = Math.atan2(P.y - T.y, P.x - T.x), hz = Math.max(0.02, T.z - D.heightAt(T.x, T.y));
this.curl(0, 0, 0, () => 0);
const ex = pts[N - 1].x, ey = pts[N - 1].y, rot = h0 + Math.PI - Math.atan2(ey, ex), cr = Math.cos(rot), sr = Math.sin(rot);
for (let i = 0; i < N; i++) {
const u = i / (N - 1), dx = pts[i].x - ex, dy = pts[i].y - ey;
const x = T.x + dx * cr - dy * sr, y = T.y + dx * sr + dy * cr;
pts[i].x = x; pts[i].y = y; pts[i].z = D.heightAt(x, y) + 0.014 + hz * u * u;
}
} else {
const r = c || P, fall = clamp(1 - this.dropT / 0.45, 0, 1), z0 = r.z0 || 0;
this.curl(0, 0, r.h ?? this.phase0, () => 0);
let mx = 0, my = 0; for (let i = 0; i < N; i++) { mx += pts[i].x; my += pts[i].y; } mx /= N; my /= N;
for (let i = 0; i < N; i++) { const u = i / (N - 1), x = r.x + pts[i].x - mx, y = r.y + pts[i].y - my; pts[i].x = x; pts[i].y = y; pts[i].z = D.heightAt(x, y) + 0.011 + (1 - fall) * (1 - fall) * z0 * (0.4 + 0.6 * u); }
}
} else {
const len = out, ds = len / (N - 1);
let x = P.x, y = P.y, z = P.z, h = this.phase0;
for (let i = 0; i < N; i++) {
const u = i / (N - 1);
pts[i].x = x; pts[i].y = y; pts[i].z = Math.max(z, D.heightAt(x, y) + 0.008);
h += this.turn * ds * (5.5 + 3 * u); const up = Math.cos(u * 2.4) * 0.75;
x += Math.cos(h) * ds * (1 - 0.5 * Math.max(0, up)); y += Math.sin(h) * ds * (1 - 0.5 * Math.max(0, up)); z += up * ds;
}
}
tubeGeometry(pts, (u) => (0.0045 + 0.0065 * Math.pow(1 - u, 0.6)) * Math.min(1, 0.6 + u * 8) * this.fade, 8, this.hair.geometry);
if (this.bulb.visible) {
const a = pts[0], b = pts[3], dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, dl = Math.hypot(dx, dy, dz) || 1;
_dir.set(dx / dl, dy / dl, dz / dl);
for (const [m, w, l, off] of [[this.bulb, 0.016, 0.03, 0.004], [this.sheath, 0.021, 0.075, 0.05]]) {
m.position.set(a.x + _dir.x * off, a.y + _dir.y * off, a.z + _dir.z * off + 0.004);
m.quaternion.setFromUnitVectors(_up, _dir); m.scale.set(w * this.fade, l * this.fade, w * this.fade);
}
}
}
lance(depth = 0.3) {
const { bus } = this.ctx, p = this.prim;
if (this.opened || this.drained) { bus.emit('prick', { lesion: this, reason: 'open' }); return { ok: false, reason: 'open' }; }
const [lo, hi] = this.lanceRange;
if (depth < lo) { bus.emit('prick', { lesion: this, reason: 'shallow' }); return { ok: false, reason: 'shallow' }; }
const deep = depth > hi;
this.opened = true; p.holeR = 0.028; p.holeD = 0.02; p.wound = 0.8;
this.hairOut = this.hairLen * 0.06; this._dirty = true; this._settle = 1;
this.bead(deep ? 'blood' : 'pus', 0.022, 0.02);
if (deep) { this.pain = 1; this.penalize('deep', 3); }
const quality = deep ? 0.3 : 1;
bus.emit('lance', { lesion: this, depth, quality, deep });
return { ok: true, quality, deep };
}
grab(w) {
if (!this.opened || this.hairFree) return null;
if (Math.hypot(w.x - this.x, w.y - this.y) > Math.max(0.3, 22 / (this.ctx.renderer.pxPerUnit?.() || 80))) return null;
const self = this, bus = this.ctx.bus;
this.pullQ.grabs++;
const h = {
lesion: this, kind: 'hair', tension: 0,
pos() { return self.porePos(); },
pull(tip, dt) {
if (self.hairFree) { self.tipPos = { x: tip.x, y: tip.y, z: tip.z }; return { len: self.hairLen, tension: 0, snapped: false, done: true }; }
const P = self.porePos(), dist = Math.hypot(tip.x - P.x, tip.y - P.y, tip.z - P.z);
const rooted = self.hairOut < self.hairLen * 0.32;
const want = Math.max(0, dist - self.hairOut);
const rate = (rooted ? 0.42 : 1.5) * (1 + 0.5 * self.warmth);
const adv = Math.min(want, rate * dt);
self.hairOut = Math.min(self.hairLen, self.hairOut + adv);
h.tension = self.hTension = clamp((dist - self.hairOut) / (rooted ? 0.34 : 0.5), 0, 2);
{
const Q = self.pullQ, ten = h.tension, va = (Q.vs = damp(Q.vs || 0, adv / dt, 14, dt)), v = va / rate;
Q.t += dt; if (ten > 0.2 && ten < 1.0) Q.taut += dt;
if (ten > 1.0) Q.spike += dt * (ten - 1.0) * 4;
if (va < 0.05 && Q.t > 0.5) Q.stall += dt;
Q.v1 += v * dt; Q.v2 += v * v * dt; Q.a1 = (Q.a1 || 0) + va * dt; Q.a2 = (Q.a2 || 0) + va * va * dt;
if (rooted && self.hairOut - Q.last > 0.05) { Q.last = self.hairOut; bus.emit('snag', { lesion: self, need: 0.4, strength: 0.25 + 0.4 * clamp(ten, 0, 1), creak: true, hair: true }); }
}
self.tipPos = { x: tip.x, y: tip.y, z: tip.z };
self.flow = clamp(rate * 0.4, 0, 1); self.flowKind = 'hair'; self.vol = 1 - self.hairOut / self.hairLen;
bus.emit('hair', { lesion: self, out: self.hairOut, len: self.hairLen, tension: h.tension });
if (h.tension > 1.5) {
self.snaps++; self.pain = 1; self.tipPos = null; self.hTension = 0; self._dirty = true;
bus.emit('snap', { lesion: self, kind: 'hair' });
self.penalize('snap', 1);
return { len: self.hairOut, tension: h.tension, snapped: true, done: false };
}
if (self.hairOut >= self.hairLen) { self.freeHair(); return { len: self.hairOut, tension: 0, snapped: false, done: true }; }
return { len: self.hairOut, tension: h.tension, snapped: false, done: false };
},
release() {
if (self.hairFree) self.dropHair(); else { self.tipPos = null; self.hTension = 0; self._dirty = true; self._settle = 0.5; }
},
};
return h;
}
freeHair() {
const { bus, rng } = this.ctx, p = this.prim;
this.hairFree = true; this.hTension = 0; this.vol = 0; this.heal = 0;
p.holeR = 0.035; p.holeD = 0.035;
this.bead('pus', 0.035, 0.02); this.bead('blood', 0.026, 0.03); this.bead('serum', 0.03, 0.03);
bus.emit('hair', { lesion: this, out: this.hairLen, len: this.hairLen, tension: 0, done: true });
bus.emit('burst', { lesion: this, power: 0.55, x: this.x, y: this.y, plop: true, hair: true, sound: this.constructor.sound });
bus.emit('drain', { lesion: this });
this.setState('spent');
{ const time = this.grabT >= 0 ? this.time - this.grabT : 0, whole = this.snaps === 0, sp = clamp(1.5 - time / 12, 0, 1), rs = clamp(1 - 0.4 * this.snaps - this.painMax * 0.4, 0, 1);
const Q = this.pullQ, T = Math.max(Q.t, 0.2), cvOf = (m1, m2) => { const mean = m1 / T; return mean > 1e-3 ? Math.sqrt(Math.max(0, m2 / T - mean * mean)) / mean : 1; }, cv = Math.min(cvOf(Q.v1, Q.v2), cvOf(Q.a1 || 0, Q.a2 || 0));
const taut = clamp(Q.taut / T, 0, 1), even = clamp(1.25 - cv, 0, 1);
const scripted = Q.t < 0.05;
const smooth = scripted ? 1 : clamp((0.25 + 0.45 * clamp(taut / 0.6, 0, 1) + 0.3 * even) - 0.5 * Q.spike - 0.22 * Math.max(0, Q.stall - 0.3) - 0.22 * Math.max(0, Q.grabs - 1), 0, 1);
this.smooth = smooth; this.pullStats = { taut, even, spike: Q.spike, stall: Q.stall, grabs: Q.grabs, cv };
const style = [], labels = [];
if (whole && smooth >= 0.78) { style.push('smooth'); labels.push('Kéo một hơi, mượt như lụa!'); }
else if (whole) { style.push('whole'); labels.push(Q.stall > 1 || Q.grabs > 1 ? 'Nhổ tận gốc (hơi giật cục)' : taut < 0.3 ? 'Nhổ tận gốc. Kéo căng tay hơn sẽ đã hơn!' : 'Nhổ tận gốc, không đứt!'); }
this.markCleared({ whole, facts: { power: clamp(this.hairLen / 2, 0, 1), speed: sp * smooth, restraint: rs, whole, length: this.hairLen * 4, style, labels, smooth,
finesse: clamp((whole ? 0.1 : 0) + 0.7 * smooth + 0.1 * rs + 0.1 * sp * smooth, 0, 1) } }); }
this.coil.visible = false;
}
dropHair() {
const t = this.tipPos || this.porePos(), D = this.ctx.deform;
const dx = t.x - this.x, dy = t.y - this.y, dl = Math.hypot(dx, dy) || 1, far = Math.max(this.R + 0.35, Math.min(dl, 1.6) * 0.55);
this.rest = { x: clamp(this.x + dx / dl * far, -5.2, 5.2), y: clamp(this.y + dy / dl * far, -7.2, 7.2), z0: Math.max(0, t.z - D.heightAt(t.x, t.y)) * 0.6, h: Math.atan2(dy, dx) + this.turn * 0.5 };
this.tipPos = null; this.dropT = 0.45; this._settle = 1;
this.buildHair();
for (const i of [0, N >> 2, N >> 1, (3 * N) >> 2, N - 1]) addDebris({ x: this.pts[i].x, y: this.pts[i].y, r: 0.16, wipe: () => { this.wiped = true; this._settle = 0.5; } });
this.buildHair();
}
forcePop() { if (!this.opened) this.lance(0.3); if (!this.hairFree) { this.hairOut = this.hairLen; this.tipPos = { x: this.x + 0.5, y: this.y + 0.4, z: this.porePos().z + 0.5 }; this.freeHair(); this.dropHair(); } }
get busy() { return super.busy || !!this.tipPos || this.dropT > 0 || this.wiped; }
}
registerLesion(Ingrown);
