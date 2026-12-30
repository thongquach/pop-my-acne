import { clamp, damp } from '../config.js';
export class StickSlip {
constructor(rng, o) {
this.rng = rng;
this.total = this.left = o.total;
this.base = o.stick ?? 0.42; this.kinetic = o.kinetic ?? this.base - 0.14;
this.speed = o.speed ?? 1.2; this.visc = o.visc ?? 1; this.lurch = o.lurch || [0.05, 0.16]; this.hold0 = o.hold ?? 0.3;
this.snags = [];
for (let i = 0; i < (o.snags | 0); i++) this.snags.push({ at: o.total * (0.12 + 0.8 * (i + rng()) / o.snags), need: clamp(this.base + rng.range(0.14, 0.32), 0, 0.93), hold: rng.range(0.5, 1.0) });
this.stuck = true; this.need = this.base; this.hold = this.hold0; this.strain = 0; this.v = 0; this.slipT = 0; this.t = rng() * 9;
this.tension = 0; this.event = null; this.snagged = false; this.lurchLen = 0;
}
get out() { return this.total - this.left; }
step(dt, s, soften = 0) {
this.event = null; this.t += dt;
if (this.left <= 0) return 0;
const rng = this.rng, easy = 1 - 0.3 * soften;
if (!this.stuck && this.snags.length && this.out >= this.snags[0].at) {
const sn = this.snags.shift();
this.stuck = true; this.snagged = true; this.need = sn.need; this.need0 = sn.need; this.leanT = 0; this.hold = sn.hold; this.strain = 0; this.v = 0; this.event = 'snag';
}
if (this.stuck) {
const need = this.need * easy;
let lean = 0, weak = false;
if (s > need) this.strain += dt * (0.55 + 1.6 * (s - need) / (1.001 - need)) / this.hold;
else if (s > 0.32 && this.need > this.base) {
this.need = Math.max(this.base, this.need - dt * 0.2); this.leanT = (this.leanT || 0) + dt;
lean = clamp(((this.need0 ?? this.need) - this.need) / Math.max(0.03, (this.need0 ?? this.need) - s), 0, 1);
this.strain = Math.min(0.62, this.strain + dt * 0.42 / this.hold);
} else if (s > 0.32 && s > need * 0.62) {
this.strain = Math.min(1, this.strain + dt * 0.42 * (s / need) / this.hold); weak = true; lean = clamp(this.strain, 0, 1) * 0.6;
} else this.strain = Math.max(0, this.strain - dt * 0.9);
this.leaning = s <= need && s > 0.32 && (this.snagged || weak);
this.tension = Math.max(clamp(this.strain, 0, 1) * (this.snagged ? 1 : 0.55), this.leaning ? 0.34 + 0.5 * lean + 0.05 * Math.sin(this.t * 19) : 0);
if (s > 0.3) this.heldT = (this.heldT || 0) + dt;
if (this.strain < 1) return 0;
const pent = clamp((this.heldT || 0) / 2.2, 0, 1);
const power = this.snagged ? 1 + 0.35 * pent : s <= need ? 0.3 : 0.45 + 0.25 * pent;
this.heldT = 0;
this.stuck = false; this.snagged = false; this.leaning = false; this.leanT = 0; this.strain = 0; this.need = this.base; this.hold = this.hold0;
this.slipT = rng.range(0.18, 0.7) * (0.75 + 0.6 * clamp((s - 0.4) / 0.5, 0, 1)) * (0.8 + 0.5 * pent);
const len = Math.min(this.left, rng.range(this.lurch[0], this.lurch[1]) * (0.6 + 0.8 * power));
this.left -= len; this.v = this.speed * (0.5 + s) / this.visc; this.event = 'lurch'; this.lurchLen = len; this.lurchPower = power;
return len;
}
this.tension = 0;
if (s < this.kinetic * easy) { this.stuck = true; this.strain = 0; this.v = 0; return 0; }
this.slipT -= dt;
if (this.slipT <= 0) { this.stuck = true; this.need = this.base * rng.range(0.8, 1.0); this.strain = rng.range(0.2, 0.6); this.hold = this.hold0 * rng.range(0.6, 1.3); return 0; }
const target = (s - this.kinetic * easy) / (1 - this.kinetic * easy) * this.speed / this.visc * (0.75 + 0.35 * Math.sin(this.t * 9));
this.v = damp(this.v, target, 8, dt);
const len = Math.min(this.left, Math.max(0, this.v) * dt);
this.left -= len;
return len;
}
}
export function plugHandle(lesion, kind, o) {
const h = {
lesion, kind, tension: 0, held: null,
pos() { const st = o.strand(); const t = st && st.nodes && st.nodes[0]; return t && st.attached ? { x: t.x, y: t.y, z: t.z } : o.porePos(); },
pull(tip, dt) {
const p = o.porePos(), st = o.strand();
const dist = Math.hypot(tip.x - p.x, tip.y - p.y, tip.z - p.z);
const out = o.out();
const el = o.elastic ?? 0.35;
const fin = o.done ? o.done() : false;
h.tension = fin ? 0 : clamp((dist - out * 0.96) / el, 0, 2);
lesion.pullS = fin ? 0 : clamp(0.30 + 0.62 * h.tension, 0, 1);
if (st && !st.dead && !st.wiped && st.nodes.length) {
const t = st.nodes[0];
if (h.held && h.held !== t) h.held.kin = false;
h.held = t; t.kin = true; st.cool = 0.4;
const k = st.attached ? Math.min(1, (out + el * 0.8) / Math.max(dist, 1e-3)) : 1;
if (!st.attached) { h.tension = 0; lesion.pullS = 0; }
t.x = p.x + (tip.x - p.x) * k; t.y = p.y + (tip.y - p.y) * k; t.z = p.z + (tip.z - p.z) * k;
t.px = t.x; t.py = t.y; t.pz = t.z;
st.asleep = false; st.sleep = 0;
} else if (h.held) { h.held.kin = false; h.held = null; }
if (!fin && h.tension > (o.snapAt ?? 1.45)) { h.release(); if (o.onSnap) o.onSnap(); return { len: out, tension: h.tension, snapped: true, done: false }; }
return { len: out, tension: h.tension, snapped: false, done: fin };
},
release() { if (h.held) { h.held.kin = false; h.held = null; } lesion.pullS = 0; },
};
return h;
}
