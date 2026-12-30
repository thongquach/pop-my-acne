import * as THREE from 'three';
export const MAX_PRIMS = 255;
export const BIN_W = 32, BIN_H = 32, BIN_SLOTS = 16;
export function baseHeight(x, y) {
return -0.016 * x * x - 0.006 * y * y
+ 0.10 * Math.sin(x * 0.55 + 1.3) * Math.cos(y * 0.42 - 0.4)
+ 0.045 * Math.sin(x * 1.3 - y * 0.9 + 2.0);
}
export class Prim {
constructor(x, y, r) {
this.x = x; this.y = y; this.r = r;
this.h = 0;
this.sharp = 1.6;
this.red = 0;
this.pus = 0;
this.taut = 0;
this.holeR = 0.001; this.holeD = 0; this.dark = 0; this.wound = 0;
this.headR = 0.001; this.wx = 0; this.wy = 0; this.blanch = 0;
}
heightAt(x, y) {
const dx = x - this.x - this.wx, dy = y - this.y - this.wy;
const t2 = (dx * dx + dy * dy) / (this.r * this.r);
let h = t2 < 1 ? this.h * Math.pow(1 - t2, this.sharp) : 0;
const ex = x - this.x, ey = y - this.y;
const th2 = (ex * ex + ey * ey) / (this.holeR * this.holeR);
if (th2 < 1) h -= this.holeD * Math.pow(1 - th2, 1.3);
return h;
}
}
const FIELDS = 16;
export class DeformField {
constructor() {
this.prims = [];
this.data = new Float32Array(MAX_PRIMS * 4 * 4);
this.texture = new THREE.DataTexture(this.data, MAX_PRIMS, 4, THREE.RGBAFormat, THREE.FloatType);
this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
this.texture.needsUpdate = true;
this.binData = new Uint8Array(BIN_W * BIN_H * BIN_SLOTS);
this.binTexture = new THREE.DataTexture(this.binData, BIN_W * BIN_SLOTS / 4, BIN_H, THREE.RGBAFormat, THREE.UnsignedByteType);
this.binTexture.minFilter = this.binTexture.magFilter = THREE.NearestFilter;
this.binTexture.needsUpdate = true;
this.count = 0;
this.overflow = 0;
this._snap = new Map();
this._order = [];
this.pads = {
active: false,
a: new THREE.Vector2(), b: new THREE.Vector2(),
a0: new THREE.Vector2(), b0: new THREE.Vector2(),
r: 0.5, depth: 0, bulge: 0, blanch: 0, flush: 0, fold: 0,
visual: null,
};
}
add(prim) { this.prims.push(prim); return prim; }
remove(prim) { const i = this.prims.indexOf(prim); if (i >= 0) this.prims.splice(i, 1); }
heightAt(x, y) {
let h = baseHeight(x, y);
const ps = this.prims;
for (let i = 0; i < ps.length; i++) {
const p = ps[i];
const dx = x - p.x, dy = y - p.y;
if (dx > p.r || dx < -p.r || dy > p.r || dy < -p.r) continue;
h += p.heightAt(x, y);
}
return h;
}
normalAt(x, y, out) {
const e = 0.02;
const gx = (this.heightAt(x + e, y) - this.heightAt(x - e, y)) / (2 * e);
const gy = (this.heightAt(x, y + e) - this.heightAt(x, y - e)) / (2 * e);
const l = 1 / Math.hypot(gx, gy, 1);
return out.set(-gx * l, -gy * l, l);
}
static reach(p) { return p.r * 1.9 + Math.abs(p.wx) + Math.abs(p.wy) + 0.02; }
collectDirty(rect) {
let any = false;
const snap = this._snap, ps = this.prims;
const grow = (x, y, rr) => {
if (x - rr < rect.x0) rect.x0 = x - rr; if (y - rr < rect.y0) rect.y0 = y - rr;
if (x + rr > rect.x1) rect.x1 = x + rr; if (y + rr > rect.y1) rect.y1 = y + rr;
};
for (let i = 0; i < ps.length; i++) {
const p = ps[i];
let s = snap.get(p);
if (!s) { s = new Float64Array(FIELDS + 1); s[FIELDS] = -1; snap.set(p, s); }
const rr = DeformField.reach(p);
if (s[0] !== p.x || s[1] !== p.y || s[2] !== p.r || s[3] !== p.h || s[4] !== p.sharp || s[5] !== p.red || s[6] !== p.pus || s[7] !== p.taut
|| s[8] !== p.holeR || s[9] !== p.holeD || s[10] !== p.dark || s[11] !== p.wound || s[12] !== p.headR || s[13] !== p.wx || s[14] !== p.wy || s[15] !== p.blanch) {
const was = s[FIELDS];
if (was >= 0) grow(s[0], s[1], was);
s[0] = p.x; s[1] = p.y; s[2] = p.r; s[3] = p.h; s[4] = p.sharp; s[5] = p.red; s[6] = p.pus; s[7] = p.taut;
s[8] = p.holeR; s[9] = p.holeD; s[10] = p.dark; s[11] = p.wound; s[12] = p.headR; s[13] = p.wx; s[14] = p.wy; s[15] = p.blanch;
s[FIELDS] = rr;
grow(p.x, p.y, rr);
any = true;
}
}
if (snap.size > ps.length) {
const alive = new Set(ps);
for (const [p, s] of snap) if (!alive.has(p)) { if (s[FIELDS] >= 0) grow(s[0], s[1], s[FIELDS]); snap.delete(p); any = true; }
}
return any;
}
upload(win, slack = 0) {
const d = this.data, W = MAX_PRIMS;
const list = this._order; list.length = 0;
for (const p of this.prims) {
const rr = DeformField.reach(p) + slack;
if (p.x + rr < win.x || p.x - rr > win.x + win.z || p.y + rr < win.y || p.y - rr > win.y + win.w) continue;
list.push(p);
}
list.sort((a, b) => b.r - a.r);
if (list.length > W) list.length = W;
const bins = this.binData; bins.fill(0);
const cw = win.z / BIN_W, ch = win.w / BIN_H;
let overflow = 0;
for (let n = 0; n < list.length; n++) {
const p = list[n];
let o = n * 4;
d[o] = p.x; d[o + 1] = p.y; d[o + 2] = p.r; d[o + 3] = p.h;
o += W * 4; d[o] = p.sharp; d[o + 1] = p.red; d[o + 2] = p.pus; d[o + 3] = p.taut;
o += W * 4; d[o] = p.holeR; d[o + 1] = p.holeD; d[o + 2] = p.dark; d[o + 3] = p.wound;
o += W * 4; d[o] = p.headR; d[o + 1] = p.wx; d[o + 2] = p.wy; d[o + 3] = p.blanch;
const rr = DeformField.reach(p) + slack;
const i0 = Math.max(0, Math.floor((p.x - rr - win.x) / cw)), i1 = Math.min(BIN_W - 1, Math.floor((p.x + rr - win.x) / cw));
const j0 = Math.max(0, Math.floor((p.y - rr - win.y) / ch)), j1 = Math.min(BIN_H - 1, Math.floor((p.y + rr - win.y) / ch));
for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
const base = (j * BIN_W + i) * BIN_SLOTS;
let s = 0;
while (s < BIN_SLOTS && bins[base + s] !== 0) s++;
if (s < BIN_SLOTS) bins[base + s] = n + 1; else overflow++;
}
}
this.count = list.length;
this.overflow = overflow;
this.texture.needsUpdate = true;
this.binTexture.needsUpdate = true;
}
}
