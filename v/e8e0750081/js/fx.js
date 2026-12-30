import { CONFIG, clamp, damp } from './config.js';
import { frameLesions } from './game/levels.js';
const STORE = 'nanda.fx';
const css = 'position:fixed;inset:0;pointer-events:none;z-index:1;opacity:0;will-change:opacity;';
export class Director {
constructor(game) {
this.game = game;
this.timeScale = 1; this.slow = 0; this.stop = 0; this.slowTo = 0.18; this.slowDelay = 0;
this.trauma = 0; this.flash = 0; this.t = 0;
this.drops = [];
this.goal = null;
this.home = null;
this.homeT = 0; this.held = null;
this.lastVibe = 0; this.vibeUntil = 0;
this.pressure = 0; this.tension = 0; this.pain = 0; this.fog = 0; this.fogT = 0; this.flowP = 0;
this.pStep = 0; this.tickT = 0; this.oozeT = 0; this.beat = 0;
this.bcam = null; this.heldPt = null; this.heldPts = null; this.goalRate = 3.2; this.pops = 0; this.lastThump = 0; this.frame = null;
let reduce = false;
try { reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { }
this.options = { reduceMotion: reduce, haptics: true, slowmo: true, shake: true, edge: true };
try { Object.assign(this.options, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch (_) { }
this.buildOverlay();
const bus = game.bus;
bus.on('burst', (e) => this.onBurst(e));
bus.on('spurt', (e) => { this.shake(0.12 + 0.12 * e.power); this.punch(0.35); this.vibrate([35, 25, 20]); if (e.power > 0.4) this.slowMo(0.06, 0.45); });
bus.on('lurch', (e) => { if (e.glug) { this.shake(0.03); this.punch(0.12); this.vibrate([Math.round(16 + 16 * (e.power || 0.4))], 60, false); return; } this.shake(0.06 + 0.1 * (e.power || 0.5)); this.vibrate([Math.round(18 + 22 * (e.power || 0.5))]); });
bus.on('snag', (e) => { if (e && (e.futile || e.creak)) this.vibrate([Math.round(15 + 16 * (e.strength || 0.3))], 110, false); else this.vibrate([30]); });
bus.on('surprise', (e) => {
if (!e) return;
this.vibrate([20, 40, 20, 40, 60]); this.punch(0.45); if (e.kind === 'twin') this.hitStop(0.05);
try { const h = this.game.hud, l = e.lesion; if (h && typeof h.floater === 'function' && l && e.text) { if (e.kind === 'twin') h.floater(e.x ?? l.x, e.y ?? l.y, e.text, 'burst'); else h.floater(e.x ?? l.x, e.y ?? l.y, '', 'surprise', '', e.text); } } catch (_) { }
});
bus.on('snap', () => { this.shake(0.3); this.vibrate([40, 30, 20]); });
bus.on('sac', () => { this.slowMo(0.45, 0.25); this.shake(0.5); this.punch(0.9); this.vibrate([30, 40, 40, 40, 140]); });
bus.on('bead', () => { this.hitStop(0.05); this.punch(0.5); this.vibrate([28]); });
bus.on('bounce', (e) => { if (e.n < 4) this.vibrate([15], 80, false); });
bus.on('chamber', () => this.vibrate([20, 60, 20]));
bus.on('cue', (e) => { if (e.id === 'dry') this.vibrate([20, 70, 20]); else if (e.id === 'stuck') this.vibrate([30]); else if (e.id !== 'done') this.vibrate([30, 50, 30]); });
bus.on('level:start', () => { this.pops = 0; this.bcam = null; this.frame = null; this._lastHeld = null; this.home = null; this._home0 = null; this.lostCheck = false; });
bus.on('penalty', (e) => { this.pain = 1; this.shake(0.3); this.vibrate([70, 50, 70]); });
bus.on('pain', (e) => { this.pain = Math.max(this.pain, e.value * 0.8); });
bus.on('lens', (e) => this.addDrop(e));
bus.on('pressure', (e) => { this.pressure = Math.max(this.pressure, e.value); this.tension = Math.max(this.tension, e.tension || 0); });
bus.on('extrude', (e) => { if (e.pop) this.vibrate([15], 70, false); else this.flowP = Math.max(this.flowP, e.flow || 0); });
bus.on('leak', () => this.vibrate([15], 110, false));
bus.on('lance', (e) => { this.shake(e.deep ? 0.4 : 0.2); this.vibrate(e.deep ? [40, 30, 50] : [22]); });
bus.on('hair', (e) => { if (e.done) { this.hitStop(0.05); this.punch(0.6); this.vibrate([25, 30, 50]); } else if (e.tension > 0.8) this.vibrate([15], 110, false); });
bus.on('strip', (e) => {
if (e.phase === 'peel') this.vibrate([Math.round(15 + 10 * clamp(e.speed || 0, 0, 1.5))], 80, false);
else if (e.phase === 'done') { this.slowMo(0.3, 0.3); this.vibrate([20, 30, 20, 30, 90]); }
else if (e.phase === 'set') this.vibrate([10, 40, 10]);
});
bus.on('compress', (e) => { this.fogT = Math.max(this.fogT, e.heat); });
bus.on('soothe', () => this.vibrate([15], 180, false));
bus.on('grab', (e) => this.onGrab(e));
bus.on('pinch', (e) => {
const a = e && e.ptA, b = e && e.ptB;
if (!e || !e.lesion || !a || !b) return;
this.held = e.lesion; this.heldPt = null; this.heldPts = [a, b];
if (!this.bcam) this.assist(e.lesion, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, touch: true }, 'squeeze', true);
});
bus.on('release', (e) => { if (!this.bcam) this.goal = null; this.held = null; this.heldPt = null; this.heldPts = null; this.frame = null; this.homeT = 1.4; this.lostCheck = true; });
bus.on('cleared', () => { this.homeT = Math.max(this.homeT, 2.2); });
bus.on('strip', (e) => {
if (!e || e.phase !== 'set' || !isFinite(e.x)) return;
const R = this.game.renderer, need = clamp((3.3 / Math.max(0.3, R.camera.aspect)) / (2 * Math.tan(CONFIG.fov * Math.PI / 360)), R.minDist, R.maxDist);
if (R.cam.dist < need * 0.97) { this.goal = { x: e.x, y: e.y, dist: need }; this.home = null; }
});
}
setOption(key, value) {
this.options[key] = value;
try { localStorage.setItem(STORE, JSON.stringify(this.options)); } catch (_) { }
if (key === 'haptics' && !value) { try { if (navigator.vibrate) navigator.vibrate(0); } catch (_) { } }
this.game.bus.emit('option', { key, value });
}
get calm() { return !!this.options.reduceMotion; }
setReduceMotion(on) { if (!!on !== !!this.options.reduceMotion) this.setOption('reduceMotion', !!on); if (on) { this.slow = 0; this.stop = 0; this.trauma = 0; this.flash = 0; } }
setHaptics(on) { if (!!on !== !!this.options.haptics) this.setOption('haptics', !!on); }
get lens() { const l = this.game.fluid && this.game.fluid.lens; return l && typeof l.write === 'function' ? l : null; }
tapLens(x, y) {
const R = this.game.renderer, l = this.lens;
if (l && l.wipeAt) { try { return l.wipeAt(x / R.cssW, 1 - y / R.cssH, 0.07, R.cssW / R.cssH) || 0; } catch (_) { return 0; } }
let n = 0;
for (const d of this.drops) if (Math.hypot(d.x - x / R.cssW, (d.y - (1 - y / R.cssH)) * R.cssH / R.cssW) < d.r + 0.05) { d.age = Math.max(d.age, 100); n++; }
return n;
}
vibrate(pattern, throttle = 0, thump = true) {
if (!this.options.haptics) return;
const now = performance.now();
if (throttle && now - this.lastVibe < throttle) return;
if (pattern.length === 1 && now < this.vibeUntil) return;
for (let i = 0; i < pattern.length; i += 2) if (pattern[i] < 15) pattern[i] = 15;
this.lastVibe = now;
const total = pattern.reduce((a, v) => a + v, 0);
if (pattern.length > 1) this.vibeUntil = now + total;
let ok = false;
try { if (typeof navigator.vibrate === 'function') { navigator.vibrate(pattern); ok = true; } } catch (_) { }
if (!ok && thump && now - this.lastThump > 90) { this.lastThump = now; try { this.game.audio?.play?.('thump', { power: clamp(total / 220, 0.12, 1) }); } catch (_) { } }
}
shake(amount) { if (this.options.shake && !this.calm) this.trauma = Math.min(1, this.trauma + amount); }
punch(amount) { if (!this.calm) { const c = this.game.renderer.cam; c.punch = clamp(Math.abs(c.punch) > Math.abs(amount) ? c.punch : amount, -1.8, 1.4); } }
hitStop(seconds) { if (this.calm) return; this.stop = Math.max(this.stop, seconds); this.game.bus.emit('fx', { kind: 'hitstop', seconds }); }
slowMo(seconds, to = 0.18, delay = 0) {
if (this.calm || !this.options.slowmo) return;
this.slow = Math.max(this.slow, seconds); this.slowTo = to; this.slowDelay = delay;
this.game.bus.emit('fx', { kind: 'slowmo', seconds, power: 1 - to });
}
onBurst(e) {
const p = e.power || 0.5;
if (e.soft) { this.vibrate([25]); this.shake(0.1); return; }
if (e.plop) { this.shake(0.2 + 0.15 * p); this.punch(0.4 + 0.3 * p); this.hitStop(0.04); this.vibrate([30, 25, 45]); return; }
const first = this.pops === 0 && !e.climax; if (!e.climax) this.pops++;
this.burstCam(e);
this.shake(0.3 + 0.3 * p);
const k = e.k || 0, viol = e.viol ?? clamp((k - 0.62) / 0.75, 0, 1);
this.punch(e.climax ? Math.min(1.2, 0.4 + 0.4 * p) : -(0.55 + 0.55 * viol + (p >= 1.8 ? 0.5 : 0)));
if (!this.calm) this.flash = Math.min(1, 0.22 * p);
this.hitStop(0.03 + 0.012 * Math.min(p, 3) + 0.015 * viol);
if (e.strong || p >= (first ? 0.86 : 1.08)) this.slowMo(0.14 + 0.09 * p + 0.14 * Math.max(0, k - 0.95), p >= 2 ? 0.2 : k >= 1.2 ? 0.22 : 0.26, e.climax ? 0 : 0.055 + 0.03 * viol);
this.vibrate(p >= 2 ? [110, 40, 150, 40, 80, 40, 40] : p >= 1.08 ? [80, 30, 100] : [65, 25, 45]);
this.pStep = 0;
}
addDrop(e) {
this.shake(0.15); this.vibrate([20]);
this.game.bus.emit('lensHit', e);
if (this.lens) return;
if (this.drops.length >= 8) this.drops.shift();
const tint = e.kind === 'blood' ? [0.75, 0.08, 0.06] : [1.0, 0.90, 0.52];
this.drops.push({ x: clamp(e.x, 0.05, 0.95), y: clamp(e.y, 0.08, 0.95), r: clamp(0.018 + e.r * 0.5 + Math.random() * 0.022, 0.018, 0.06), a: 1, age: 0, vy: 0, tint });
}
wipeLens() { for (const d of this.drops) d.age = Math.max(d.age, 100); this.fogT = 0; this.fog *= 0.3; const l = this.lens; if (l && l.wipeAll) { try { l.wipeAll(); } catch (_) { } } }
userPan(dx, dy) { const c = this.game.renderer.cam; c.x += dx; c.y += dy; this.goal = null; this.home = null; this._home0 = null; this.lostCheck = false; this.bcam = null; this.frame = null; this.game.renderer.clampCam(); }
userZoom(dist, sx, sy) {
const R = this.game.renderer, c = R.cam;
const before = R.screenToWorld(sx, sy);
c.dist = clamp(dist, R.minDist, R.maxDist);
R.updateCamera();
const after = R.screenToWorld(sx, sy);
c.x += before.x - after.x; c.y += before.y - after.y;
this.goal = null; this.home = null; this._home0 = null; this.lostCheck = false; this.bcam = null; this.frame = null;
R.clampCam();
}
distFor(lesion, fill) {
const R = this.game.renderer, minDim = Math.min(R.cssW, R.cssH);
const viewH = (lesion.r * 2 / fill) * (R.cssH / minDim);
return clamp(viewH / (2 * Math.tan(CONFIG.fov * Math.PI / 360)), R.minDist, R.maxDist);
}
focus(lesion, instant = false, fill = 0.36) {
const R = this.game.renderer;
this.goal = { x: lesion.x, y: lesion.y, dist: this.distFor(lesion, fill) };
if (instant) { Object.assign(R.cam, this.goal); this.goal = null; this.home = null; R.clampCam(); }
}
onGrab(e) {
const l = e.lesion; if (!l) return;
this.held = l; this.pStep = 0; this.heldPt = e.pt || null; this.heldPts = null;
if (!this.home) {
const c = this.game.renderer.cam, g = this.goal;
if (g && g.isHome) this.home = { x: g.x, y: g.y, dist: g.dist };
else if (!g) this.home = { x: c.x, y: c.y, dist: c.dist };
else if (this._home0 && this._home0.dist > c.dist * 1.04) this.home = { ...this._home0 };
}
this._home0 = this.home ? { ...this.home } : this._home0;
this.homeT = 0; this.lostCheck = false;
if (!this.bcam) this.assist(l, e.pt, e.tool);
}
findWork() {
const g = this.game, R = g.renderer;
if (!g.playing || g.asmr || (g.input && g.input.points.size)) return;
const left = g.lesions.filter(l => !l.cleared && !(g.scorer && g.scorer.leave && g.scorer.leave(l)));
if (!left.length) return;
const W = R.cssW, H = R.cssH;
for (const l of left) { const s = R.worldToScreen(l.x, l.y); if (s.x > 24 && s.x < W - 24 && s.y > 120 && s.y < H - 150) return; }
const cam = frameLesions(R, left);
cam.dist = Math.max(cam.dist, Math.min(g.overviewDist || cam.dist, R.cam.dist));
this.goal = cam; this.goalRate = 2.6;
}
goalFor(lesion, tx, ty, dist) {
const R = this.game.renderer, ppu = R.cssH / (dist * 2 * Math.tan(CONFIG.fov * Math.PI / 360));
return { x: lesion.x - (tx - R.cssW / 2) / ppu, y: lesion.y + (ty - R.cssH / 2) / ppu / Math.cos(CONFIG.camTilt), dist };
}
assist(lesion, pt, tool, pinch = false) {
const R = this.game.renderer;
if (!pinch && this.game.input && this.game.input.points.size >= 2) return;
this.goalRate = 3.2;
const W = R.cssW, H = R.cssH, minDim = Math.min(W, H), portrait = H > W * 1.15;
const fingers = !tool || tool === 'squeeze', touch = !!(pt && (pt.touch || pinch));
const px = lesion.r * 2 * R.pxPerUnit();
let dist = R.cam.dist, moved = false;
const big = clamp((lesion.r - 0.6) * 0.16, 0, 0.12);
const fill0 = fingers ? (portrait ? 0.47 - big * 0.5 : 0.38) : 0.36 + clamp((lesion.r - 0.6) * 0.14, 0, 0.1);
const fill1 = fingers ? (portrait ? 0.63 - big : 0.41) : fill0;
if (px < minDim * (fill0 - 0.06)) { dist = Math.min(dist, this.distFor(lesion, fill0)); moved = true; }
else if (px > minDim * 0.9) { dist = Math.max(dist, this.distFor(lesion, 0.7)); moved = true; }
const tanH = 2 * Math.tan(CONFIG.fov * Math.PI / 360);
const padR = clamp(lesion.r * 0.8, 0.26, 0.55), extW = fingers ? lesion.r * 1.02 + padR * 1.72 : lesion.r + 0.3;
if (!fingers && moved) { const need = H * extW / ((W / 2 - 8) * tanH); if (dist < need) dist = clamp(need, R.minDist, R.maxDist); }
const d1 = fingers ? Math.min(dist, this.distFor(lesion, fill1)) : dist;
const ppu = H / (dist * tanH), ppu1 = H / (d1 * tanH), ext = Math.min(extW * ppu + 6, W * 0.42);
let tx, ty;
if (touch && fingers) {
const r1 = lesion.r * ppu1, dome = r1 * 0.55;
const top = Math.min(150 + dome * 0.6, H * 0.4);
if (pinch) {
tx = clamp(pt.x, W * 0.3, W * 0.7);
const lo = portrait ? Math.max(top, H * 0.42) : top;
ty = clamp(pt.y - clamp(dome * 0.5, 20, 44), lo, Math.max(lo, H * 0.56));
} else {
const lift = clamp(dome + 64, 92, H * 0.26);
tx = clamp(pt.x + (W / 2 - pt.x) * 0.65, W * 0.3, W * 0.7);
ty = Math.min(H * 0.43, pt.y - lift);
if (portrait) ty = Math.max(ty, Math.min(H * 0.44, pt.y - 52));
const hi = H * 0.33;
if (ty < hi) {
const side = pt.x > W * 0.56 ? -1 : pt.x < W * 0.44 ? 1 : -1, gap = dome + 78;
tx = clamp(pt.x + side * gap, W * 0.24, W * 0.76);
ty = clamp(pt.y - 26, Math.max(top, H * 0.34), H * 0.43);
}
}
moved = true;
} else {
const s = R.worldToScreen(lesion.x, lesion.y), m = Math.max(ext, lesion.r * ppu + 70);
tx = clamp(s.x, Math.min(W * 0.5, Math.max(W * 0.25, m)), Math.max(W * 0.5, Math.min(W * 0.75, W - m)));
ty = clamp(s.y, H * 0.3, H * (portrait ? 0.5 : 0.62));
if (touch && !fingers && pt && isFinite(pt.y) && Math.hypot(pt.x - s.x, pt.y - s.y) < 44) ty = Math.min(ty, Math.max(H * 0.3, pt.y - 64));
if (!moved && Math.abs(tx - s.x) <= 24 && Math.abs(ty - s.y) <= 24 && d1 >= dist * 0.98) { this.frame = null; return; }
}
this.goal = this.goalFor(lesion, tx, ty, dist);
this.frame = fingers ? { lesion, tx, ty, d0: dist, d1, k: this.frame && this.frame.lesion === lesion ? this.frame.k : 0 } : null;
}
holdFrame(dtReal) {
const f = this.frame, l = f.lesion, st = l.state;
const open = st !== 'idle' && st !== 'pressing' && st !== 'straining' && st !== 'healed';
const want = l.cleared ? f.k : open ? 1 : clamp((Math.max(this.tension, l.tension || 0) - 0.18) / 0.6, 0, 1);
if (want > f.k) f.k = Math.min(want, f.k + dtReal * 1.1);
const k = f.k * f.k * (3 - 2 * f.k);
const R = this.game.renderer, c = R.cam, g0 = this.goal;
if (!open && g0 && Math.abs(g0.dist - c.dist) < 0.06 * c.dist && Math.hypot(g0.x - c.x, g0.y - c.y) < 0.08 * c.dist) {
const s = R.worldToScreen(l.ox ?? l.x, l.oy ?? l.y), lim = R.cssH * 0.05;
if (isFinite(s.y)) f.cy = clamp((f.cy || 0) + (f.ty - s.y) * Math.min(1, dtReal * 1.4), -lim, lim);
}
this.goal = this.goalFor(l, f.tx, f.ty + (f.cy || 0), f.d0 + (f.d1 - f.d0) * k);
}
burstCam(e) {
const l = e.lesion; if (!l || this.calm || !e.dir) return;
const v = e.speed || 5 * Math.min(1.4, e.power || 1), d = e.dir, g = CONFIG.gravity;
const tf = clamp(2 * v * d.z / Math.max(1, -g[2]), 0.15, 1.2) * 0.85;
const ox = l.ox ?? l.x, oy = l.oy ?? l.y;
const land = e.land && isFinite(e.land.x) && isFinite(e.land.y) ? { x: e.land.x, y: e.land.y, known: true } : { x: ox + v * d.x * tf * 0.8, y: oy + v * d.y * tf * 0.8 + 0.5 * g[1] * tf * tf };
const c = this.game.renderer.cam;
this.bcam = { lesion: l, land, t: 0, min: 0.7 + 0.25 * Math.min(2, e.power || 1), back: { x: c.x, y: c.y, dist: c.dist }, moved: false };
this.frameBurst(0);
}
frameBurst() {
const b = this.bcam, R = this.game.renderer, l = b.lesion, F = this.game.fluid;
const lr = l.r * 1.05, ox = l.ox ?? l.x, oy = l.oy ?? l.y;
let x0 = ox - lr, x1 = ox + lr, y0 = oy - lr, y1 = oy + lr, n = 0, tipX = ox, tipY = oy, tipD = 0;
const add = (x, y, m) => { x0 = Math.min(x0, x - m); x1 = Math.max(x1, x + m); y0 = Math.min(y0, y - m); y1 = Math.max(y1, y + m); const d = Math.hypot(x - ox, y - oy); if (d > tipD) { tipD = d; tipX = x; tipY = y; } };
if (F && F.nA > 0 && F.ax && F.ay) {
for (let i = 0; i < F.nA; i++) {
if (F.aflag && (F.aflag[i] & 1)) continue;
const x = F.ax[i], y = F.ay[i];
if (Math.abs(x - l.x) > 4 || Math.abs(y - l.y) > 4) continue;
const lead = 0.14, vx = F.avx ? F.avx[i] : 0, vy = F.avy ? F.avy[i] : 0, vz = F.avz ? F.avz[i] : 0;
add(x + vx * lead, y + vy * lead + (F.az ? Math.max(0, F.az[i] + vz * lead) * 0.45 : 0), 0.14); n++;
}
}
if (b.land.known && b.t < 0.7) { const q = 0.82; add(ox + (b.land.x - ox) * q, oy + (b.land.y - oy) * q, 0.12); }
b.air = n;
if (!n && b.t < 0.12 && !b.land.known) return;
const W = R.cssW, H = R.cssH, cosT = Math.cos(CONFIG.camTilt), tanH = 2 * Math.tan(CONFIG.fov * Math.PI / 360);
const top = 150, bot = 170, sw = W - 36, sh = Math.max(120, H - top - bot);
if (!b.moved) {
const s0 = R.worldToScreen(x0, y0), s1 = R.worldToScreen(x1, y1);
const fits = Math.min(s0.x, s1.x) >= 10 && Math.max(s0.x, s1.x) <= W - 10 && Math.min(s0.y, s1.y) >= top - 14 && Math.max(s0.y, s1.y) <= H - bot + 40;
if (fits) return;
b.moved = true;
}
const fit = Math.min(sw / Math.max(0.1, x1 - x0), sh / Math.max(0.1, (y1 - y0) * cosT));
const cur = b.goalDist || b.back.dist;
const dist = clamp(Math.max(b.back.dist, Math.min(H / (fit * tanH), b.back.dist * 1.42), cur * (b.t > 0.2 ? 1 : 0)), R.minDist, R.maxDist);
const p2 = H / (dist * tanH), hw = sw / 2 / p2, hh = sh / 2 / p2 / cosT;
const fitsX = x1 - x0 <= hw * 2, fitsY = y1 - y0 <= hh * 2;
let gx = fitsX ? (x0 + x1) / 2 : clamp(tipX, ox + lr - hw, ox - lr + hw);
let gy = fitsY ? (y0 + y1) / 2 : clamp(tipY, oy + lr - hh, oy - lr + hh);
if (ox - lr < gx - hw) gx = ox - lr + hw; else if (ox + lr > gx + hw) gx = ox + lr - hw;
if (oy - lr < gy - hh) gy = oy - lr + hh; else if (oy + lr > gy + hh) gy = oy + lr - hh;
gx = clamp(gx, ox - hw * 0.22, ox + hw * 0.22); gy = clamp(gy, oy - hh * 0.3, oy + hh * 0.3);
gy += ((top - bot) / 2) / p2 / cosT;
gx = clamp(gx, ox - 0.15 * W / p2, ox + 0.15 * W / p2);
gy = clamp(gy, oy - 0.06 * H / p2 / cosT, oy + 0.10 * H / p2 / cosT);
b.goalDist = dist;
this.goal = { x: gx, y: gy, dist }; this.goalRate = b.t < 0.25 ? 3.5 : 5.5;
}
endBurstCam() {
const b = this.bcam; this.bcam = null; this.goalRate = 3.2;
if (!b || !b.moved) return;
const l = b.lesion, pts = this.heldPts;
if (this.held === l && this.frame && this.frame.lesion === l) { this.goalRate = 4.5; return; }
if (this.held === l && pts) this.assist(l, { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2, touch: true }, 'squeeze', true);
else if (this.held === l) { this.goal = null; const n = this.game.input ? this.game.input.points.size : 0; if (n < 2) this.assist(l, this.heldPt, 'squeeze'); if (!this.goal) this.goal = { x: b.back.x, y: b.back.y, dist: b.back.dist }; }
else { this.goal = { x: b.back.x, y: b.back.y, dist: b.back.dist }; this.homeT = Math.max(this.homeT, 1.2); }
}
buildOverlay() {
this.el = {};
try {
const mk = (bg) => { const d = document.createElement('div'); d.setAttribute('aria-hidden', 'true'); d.style.cssText = css + 'background:' + bg; document.body.appendChild(d); return d; };
this.el.edge = mk('radial-gradient(ellipse at 50% 50%, rgba(255,170,90,0) 52%, rgba(255,150,70,.55) 100%)');
this.el.pain = mk('radial-gradient(ellipse at 50% 50%, rgba(255,0,0,0) 40%, rgba(200,10,20,.7) 100%)');
this.el.fog = mk('radial-gradient(ellipse at 50% 46%, rgba(255,255,255,.10) 0%, rgba(245,248,250,.42) 60%, rgba(240,246,250,.78) 100%)');
this.shown = { edge: 0, pain: 0, fog: 0 };
} catch (_) { this.el = {}; }
}
setOverlay(key, v) {
const el = this.el[key]; if (!el) return;
v = clamp(v, 0, 1);
if (Math.abs(v - this.shown[key]) < 0.012 && !(v === 0 && this.shown[key] !== 0)) return;
this.shown[key] = v; el.style.opacity = v.toFixed(3);
}
update(dtReal) {
const R = this.game.renderer, c = R.cam;
this.t += dtReal;
if (this.stop > 0) { this.stop -= dtReal; this.timeScale = 0.02; }
else if (this.slowDelay > 0) { this.slowDelay -= dtReal; this.timeScale = 1; }
else if (this.slow > 0) { this.slow -= dtReal; this.timeScale = damp(this.timeScale, this.slowTo, 30, dtReal); }
else this.timeScale = damp(this.timeScale, 1, 5, dtReal);
if (!this.held) {
if (this.homeT > 0) this.homeT -= dtReal;
if (this.homeT <= 0 && !this.goal && !this.bcam) {
const gm = this.game, noneLeft = gm.playing && gm.lesions.length && !gm.lesions.some(l => !l.cleared);
if (this.home && noneLeft && gm.act && gm.act.overview) {
gm.act.overview('quiet'); this.home = null;
}
else if (this.home) {
if (this.home.dist > c.dist * 1.04) {
this.goal = { x: c.x, y: c.y, dist: this.home.dist, isHome: true };
try { const g = this.game, left = g.playing ? g.lesions.filter(l => !l.cleared) : []; if (left.length) { const f = frameLesions(R, left); if (this.home.dist >= f.dist * 0.9) { this.goal.x = f.x; this.goal.y = f.y; } } } catch (_) { }
}
this.home = null;
}
else if (this.lostCheck) { this.lostCheck = false; this._home0 = null; this.findWork(); }
}
}
if (this.bcam) {
const b = this.bcam; b.t += dtReal;
if (b.t > 1.25 || (b.t > b.min && !b.air)) this.endBurstCam(); else this.frameBurst();
}
if (!this.bcam && this.frame) { if (this.held === this.frame.lesion) this.holdFrame(dtReal); else this.frame = null; }
{
const fl = this.held || (this.bcam && this.bcam.lesion) || (this.frame && this.frame.lesion) || (this.homeT > 0 ? this._lastHeld : null);
if (this.held) this._lastHeld = this.held;
if (fl) { const fa = this._focus || (this._focus = { x: 0, y: 0 }); fa.x = fl.ox ?? fl.x; fa.y = fl.oy ?? fl.y; R.focusAt = fa; } else R.focusAt = null;
}
if (this.goal) {
const g = this.goal, k = 1 - Math.exp(-(this.goalRate || 3.2) * dtReal);
c.x += (g.x - c.x) * k; c.y += (g.y - c.y) * k; c.dist += (g.dist - c.dist) * k;
if (Math.abs(g.dist - c.dist) < 0.01 && Math.hypot(g.x - c.x, g.y - c.y) < 0.005) this.goal = null;
}
this.trauma = Math.max(0, this.trauma - dtReal * 1.9);
const amp = this.trauma * this.trauma * R.viewHeight() * 0.014;
c.shakeX = (Math.sin(this.t * 71) + Math.sin(this.t * 113 + 1.3)) * 0.5 * amp;
c.shakeY = (Math.sin(this.t * 83 + 0.7) + Math.sin(this.t * 127)) * 0.5 * amp;
if (!this.calm && this.tension > 0.5) { const tr = (this.tension - 0.5) * R.viewHeight() * 0.0012; c.shakeX += Math.sin(this.t * 53) * tr; c.shakeY += Math.cos(this.t * 47) * tr; }
c.punch = damp(c.punch, 0, 7, dtReal);
this.flash = damp(this.flash, 0, 9, dtReal);
const p = this.pressure, T = this.tension;
const step = Math.floor(p / 0.085);
if (step > this.pStep) this.vibrate([Math.round(15 + 8 * T)], 90, false);
this.pStep = step;
if (T > 0.5 && p > 0.3) { this.tickT -= dtReal; if (this.tickT <= 0) { this.tickT = 0.24 - 0.14 * (T - 0.5) / 0.5; this.vibrate([Math.round(15 + 10 * T)], 0, false); } }
if (this.flowP > 0.08) { this.oozeT -= dtReal; if (this.oozeT <= 0) { this.oozeT = 0.18 - 0.08 * Math.min(1, this.flowP); this.vibrate([Math.round(15 + 12 * Math.min(1, this.flowP))], 0, false); } }
this.beat += dtReal * (4 + 9 * T) * 6.283 * 0.25;
const pulse = this.calm ? 0.85 : 0.72 + 0.28 * Math.sin(this.beat);
this.setOverlay('edge', this.options.edge ? (p * p * 0.5 + T * 0.4) * pulse : 0);
this.setOverlay('pain', this.pain * 0.75);
this.fog = damp(this.fog, this.fogT, this.fogT > this.fog ? 1.2 : 0.45, dtReal);
const U = R.postMat && R.postMat.uniforms;
if (U && U.uFog) { U.uFog.value = this.fog; this.setOverlay('fog', 0); } else this.setOverlay('fog', this.fog * 0.62);
const dec = Math.exp(-dtReal * 9);
this.pressure *= dec; this.tension *= dec; this.flowP *= dec; this.pain *= Math.exp(-dtReal * 3.5); this.fogT *= Math.exp(-dtReal * 2);
for (const d of this.drops) {
d.age += dtReal;
d.vy = damp(d.vy, d.r * 0.25, 1.5, dtReal);
d.y -= d.vy * dtReal * (d.age < 2.5 ? 1 : 0.3);
if (d.age > 5) d.a -= dtReal * 0.7;
}
this.drops = this.drops.filter(d => d.a > 0);
const lens = this.lens;
if (lens && U && U.uDrops) { try { lens.write(U.uDrops.value, U.uDropTint ? U.uDropTint.value : null); } catch (_) { } }
else if (U && U.uDrops) {
const n = U.uDrops.value.length;
for (let i = 0; i < n; i++) {
const d = this.drops[i];
if (d) { U.uDrops.value[i].set(d.x, d.y, d.r * Math.min(1, 0.3 + d.age * 9), clamp(d.a, 0, 1)); if (U.uDropTint) U.uDropTint.value[i].set(...d.tint); }
else U.uDrops.value[i].set(0, 0, 0, 0);
}
}
if (U && U.uFlash) U.uFlash.value = this.flash;
}
get busy() { return !!this.goal || !!this.bcam || (this.lens && this.lens.count > 0) || this.trauma > 0 || Math.abs(this.game.renderer.cam.punch) > 0.002 || this.drops.length > 0 || this.flash > 0.002; }
}
