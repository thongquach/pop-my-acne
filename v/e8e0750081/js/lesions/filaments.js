import { Lesion, registerLesion } from './base.js';
import { clamp, damp } from '../config.js';
const TIP = [0.42, 0.34, 0.22, 0.3], BODY = [0.96, 0.92, 0.70, 0.45];
const _nrm = { x: 0, y: 0, z: 1, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
export class Filaments extends Lesion {
static type = 'filaments';
static label = 'Sợi bã nhờn';
static blurb = 'Cả vùng mũi lấm tấm. Nặn ra cả rừng sợi — hoặc dán miếng lột mụn.';
static footprint = 1.25;
static tools = ['strip', 'squeeze', 'extractor'];
static sound = { burst: 'tick', flow: 'waxy', pitch: 1.6 };
static look = { tip: TIP, body: BODY, dark: 0.72, pus: 0, h: 0.006, hole: 1, r: 0.085, gap: 0.15, len: 1, red: 0.1, count: 17 };
constructor(ctx, id, x, y, rng, opts) {
super(ctx, id, x, y, rng, opts);
const sz = this.size, L = this.look = this.constructor.look, big = Math.max(1, sz);
this.r = 0.72 * sz; this.visc = 1.2; this.inflam = 0.28;
const m = this.mound = this.addPrim(x, y, 2.1 * sz);
m.h = 0.30 * sz; m.sharp = 2.4; m.red = 0.28;
this.dots = [];
const N = Math.round(clamp((this.opts.count ?? L.count) * Math.min(1.1, sz), 8, 20));
for (let i = 0; i < N * 6 && this.dots.length < N; i++) {
const a = rng() * 6.283, d = Math.sqrt(rng()) * 0.62 * sz;
const dx = x + Math.cos(a) * d, dy = y + Math.sin(a) * d * 0.85;
if (this.dots.some(o => Math.hypot(o.x - dx, o.y - dy) < L.gap * big)) continue;
const holeR = rng.range(0.017, 0.030) * L.hole * big;
const p = this.addPrim(dx, dy, L.r * big);
p.h = L.h; p.sharp = 2; p.holeR = holeR; p.holeD = 0.004; p.dark = L.dark; p.red = L.red;
if (L.pus) { p.pus = L.pus; p.headR = L.r * big * 0.5; p.taut = 0.6; }
this.dots.push({ x: dx, y: dy, prim: p, holeR, th: rng.range(0.36, 0.95), popped: false, strand: null, left: rng.range(0.22, 0.62) * L.len * big, speed: rng.range(0.9, 1.9), heal: 0, s: 0 });
}
this.dots.sort((a, b) => a.th - b.th);
this.popped = 0; this._feeding = 0;
}
update(dt) {
super.update(dt);
const s = this.input(dt), { bus, strands, deform } = this.ctx, f = this.focus;
this.tension = damp(this.tension, s, 6, dt);
this.mound.blanch = 0.25 * s; this.mound.red = this.inflam + this.bruise * 0.4;
const soft = 1 - 0.25 * this.warmth;
let feeding = 0;
for (const d of this.dots) {
const p = d.prim;
const ds = f ? s * clamp(1.25 - Math.hypot(d.x - f.x, d.y - f.y) / f.r, 0.12, 1) : s;
d.s = ds;
if (!d.popped) {
const near = clamp(1 - Math.abs(ds - d.th * soft) * 4, 0, 1);
p.h = damp(p.h, this.look.h + 0.03 * ds * (0.4 + near), 12, dt); p.blanch = 0.5 * ds;
p.holeR = d.holeR * (1 + 0.3 * this.warmth);
if (ds > 0.2) d.th = Math.max(0.32, d.th - dt * 0.1);
if (ds > d.th * soft) { this.popDot(d, true); this._popT = this.time; }
} else {
if (d.left > 0 && d.strand && d.strand.attached) {
const len = Math.min(d.left, d.speed * (0.4 + ds) * dt);
d.strand.feed(len); d.left -= len; feeding++;
if (d.left <= 0) d.strand.release();
}
d.heal += dt;
p.h = damp(p.h, 0.004, 5, dt); p.dark = 0.25 + 0.3 * Math.exp(-d.heal / 6); p.holeD = damp(p.holeD, 0.018, 3, dt); p.red = 0.35 * Math.exp(-d.heal / 10); p.blanch = 0;
}
}
this._feeding = feeding;
if (s > 0.25 && !this.cleared && this.popped < this.dots.length) {
this._pressT = (this._pressT || 0) + dt;
if (this._pressT > 1.6 && this.time - (this._popT ?? -9) > 1.1) { const gm = this.ctx.game, strip = !!(gm && gm.toolAvailable && gm.toolAvailable('strip') && gm.toolId !== 'strip'); this.say('filament', strip ? 'strip' : null); }
} else if (s < 0.05) this._pressT = 0;
this.focus = null;
this.vol = 1 - this.popped / this.dots.length;
if (feeding) { this.flow = clamp(feeding / 6, 0, 1); this.flowKind = 'filament'; bus.emit('extrude', { lesion: this, flow: this.flow * 0.5, kind: 'sebum', speed: 1, volume: this.vol, viscosity: 1.2, threads: feeding }); }
if (s > 0.02) bus.emit('pressure', { lesion: this, value: s, tension: clamp(this.popped / this.dots.length, 0, 1) * 0.5, pain: this.pain });
if (this.popped === this.dots.length) {
if (feeding === 0 && !this.cleared) { bus.emit('drain', { lesion: this }); this.markCleared({ stripped: !!this.stripped }); this.doneAt = this.time; }
if (this.cleared && s > 0.4) this.hurt(dt, s, 'oversqueeze', 0.6);
this.setState(this.cleared && this.time - this.doneAt > 12 ? 'healed' : this.cleared ? 'spent' : 'extruding');
} else this.setState(this.popped > 0 ? 'extruding' : (s > 0.02 ? 'pressing' : 'idle'));
}
popDot(d, thread) {
const { bus, strands, deform } = this.ctx;
d.popped = true; this.popped++; d.prim.pus = 0;
if (thread) {
const n = deform.normalAt(d.x, d.y, _nrm);
const a = this.rng() * 6.283, tl = 0.3;
const dir = { x: n.x + Math.cos(a) * tl + this.bias.x * 0.3, y: n.y + Math.sin(a) * tl + this.bias.y * 0.3, z: n.z }; const l = Math.hypot(dir.x, dir.y, dir.z); dir.x /= l; dir.y /= l; dir.z /= l;
const R = d.holeR * 0.72;
if (strands.spawnThread) { try { d.strand = strands.spawnThread({ x: d.x, y: d.y, z: deform.heightAt(d.x, d.y), dir, radius: R, length: d.left, speed: d.speed, curl: 0.5, tipDark: this.look.dark ? 0.8 : 0, auto: false }); } catch (_) { d.strand = null; } }
if (!d.strand) d.strand = strands.create({ x: d.x, y: d.y, z: deform.heightAt(d.x, d.y) }, dir, {
radius: R, segLen: R * 1.9, bend: 0.85, damping: 0.88, maxNodes: 22, sides: 5, friction: 0.6, lump: 0.08, waxy: true,
colorAt: (k) => k < 1 ? this.look.tip : this.look.body,
});
bus.emit('extrude', { lesion: this, flow: 0.5, kind: 'filament', pop: true, index: this.popped, total: this.dots.length, x: d.x, y: d.y });
} else d.left = 0;
}
strip(inside, quality = 1) {
let n = 0;
for (const d of this.dots) if (!d.popped && inside(d.x, d.y) && this.rng() < 0.8 + 0.2 * quality) { this.popDot(d, false); n++; }
if (n) { this.stripped = true; this._settle = 1; }
return n;
}
stripEnd() {
const left = this.dots.length - this.popped; let n = 0;
if (!this.stripped || left <= 0 || left > Math.max(4, this.dots.length * 0.3)) return 0;
for (const d of this.dots) if (!d.popped) { this.popDot(d, false); n++; }
this._settle = 1;
return n;
}
forcePop() { this.auto = 2.5; this.autoP = 0.98; }
get busy() {
if (this._feeding > 0 || this._settle > 0) return true;
if (this.state === 'spent') return (this._tick = ((this._tick || 0) + 1) % 10) === 0;
return this.state !== 'idle' && this.state !== 'healed';
}
}
registerLesion(Filaments);
