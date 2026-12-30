import * as THREE from 'three';
import { clamp, damp } from './config.js';
import { solidMaterial, setFade, wipeDebris } from './lesions/solids.js';
import { hint } from './lesions/base.js';
import { Tool, registerTool, pick, aim, findLesion, CompressTool } from './tools.js';
const cyl = (r0, r1, h, open) => { const g = new THREE.CylinderGeometry(r1, r0, h, 28, 1, !!open); g.rotateX(Math.PI / 2); return g; };
const suck = (g, x, y, r) => g.fluid.wipeAt(x, y, r) + g.strands.wipeAt(x, y, r) + wipeDebris(x, y, r);
const F = { x: 0, y: 0, r: 0.5 };
function seek(l, x, y, r) {
F.x = x; F.y = y; F.r = r; if (!l.dots) return F;
let best = 9, b = null; for (const d of l.dots) if (!d.popped) { const q = Math.hypot(d.x - x, d.y - y); if (q < best) { best = q; b = d; } }
if (b && best > r * 0.6) { const k = Math.min(1, 1.6 / best); F.x += (b.x - x) * k; F.y += (b.y - y) * k; }
return F;
}
export class VacuumTool extends Tool {
static id = 'vacuum'; static label = 'Máy hút mụn'; static order = 9;
static hint = 'Áp đầu hút lên mụn và giữ. Máy tự hút từng nhịp, rê qua chỗ bẩn là sạch.';
constructor(game) {
super(game);
this.lesion = null; this.t = 0; this.s = 0; this.alpha = 0; this.pull = 0; this.rr = 0.5; this.pos = new THREE.Vector3(); this.off = 0;
const R = game.renderer;
this.glass = solidMaterial(R, { color: [0.80, 0.95, 0.98], gloss: 0.95, alpha: 0.2, rim: 0.9 });
this.body = solidMaterial(R, { color: [0.93, 0.95, 0.96], gloss: 0.8, transparent: true, depthWrite: true });
this.ring = solidMaterial(R, { color: [0.35, 0.80, 0.68], gloss: 0.7, transparent: true, depthWrite: true });
this.goo = solidMaterial(R, { color: [0.95, 0.88, 0.62], gloss: 0.8, transparent: true, depthWrite: true });
const cup = this.cup = new THREE.Mesh(cyl(1, 0.72, 0.8, true), this.glass); cup.position.z = 0.4; cup.renderOrder = 7; this.glass.side = THREE.DoubleSide;
const lip = new THREE.Mesh(new THREE.TorusGeometry(1, 0.055, 8, 36), this.glass);
const arm = new THREE.Group(); arm.position.set(0, 0, 0.78); arm.rotation.set(1.36, 0.3, 0);
const collar = new THREE.Mesh(cyl(0.46, 0.5, 0.5), this.ring); collar.position.z = 0.75;
const top = new THREE.Mesh(cyl(0.72, 0.5, 0.16), this.ring); top.position.z = 0.84; const neck = new THREE.Mesh(cyl(0.3, 0.44, 0.9), this.body); neck.position.z = 0.3;
const hull = new THREE.Mesh(cyl(0.5, 1.0, 22), this.body); hull.position.z = 12;
arm.add(collar, hull, neck);
this.blobs = [0, 1, 2, 3].map((i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), this.goo); m.userData.t = i / 4; return m; });
const grp = this.mesh = new THREE.Group(); top.frustumCulled = neck.frustumCulled = false; grp.add(cup, lip, top, arm, ...this.blobs); this.add(grp);
for (const m of [cup, lip, ...this.blobs]) m.frustumCulled = false;
collar.frustumCulled = hull.frustumCulled = false;
}
down(pt) {
const hit = pick(this.game, pt, 1.2, 0.25);
this.pt = pt; this.t = 0; this.s = 0; this.lesion = null; this.take(hit ? hit.lesion : null);
return true;
}
take(l) {
if (l === this.lesion) return;
const g = this.game;
if (this.lesion) g.bus.emit('release', { lesion: this.lesion, value: this.s, tool: this.id });
this.lesion = l; this.t = 0; this.s = 0;
if (l) g.bus.emit('grab', { lesion: l, pt: this.pt, tool: this.id });
}
up(pt) { if (pt === this.pt) this.release(); }
cancel() { this.release(); }
release() { if (!this.pt) return; this.take(null); this.pt = null; this.s = 0; this.disown(); }
update(dt) {
const g = this.game;
if (this.pt) {
const w = aim(g, this.pt), near = findLesion(g, w, 1, 0.1);
if (near !== this.lesion && (!this.lesion || near || Math.hypot(this.lesion.x - w.x, this.lesion.y - w.y) > this.lesion.r + 0.3)) this.take(near);
const l = this.lesion; this.t += dt;
let x = w.x, y = w.y, target = 0;
if (l && !l.cleared) {
const d = Math.hypot(w.x - l.x, w.y - l.y), cover = clamp(1.3 - d / (l.r + 0.25), 0, 1), k = 0.55 * cover;
x += (l.ox - x) * k; y += (l.oy - y) * k;
const ph = this.t % 1.45, sw = l.sweet, deep = clamp(1.25 / l.r, 0.62, 1);
target = ph < 1.12 ? Math.pow(cover, 0.6) * deep * (sw ? Math.min(0.86, sw[0] + 0.55 * (sw[1] - sw[0])) : 0.74) : 0;
if (deep < 0.8 && this.t > 2 && !l.opened) hint(g, 'vac-big:' + l.type, 'Nốt này sâu quá, máy hút không xuể. Dùng tay nặn nhé.', l, 'squeeze');
l.focus = seek(l, x, y, Math.max(this.rr * 1.4, 0.5));
}
this.s = damp(this.s, target, target > this.s ? 9 : 22, dt);
if (l && !l.cleared) { l.squeeze = Math.max(l.squeeze, this.s); this.report('press', l, this.s, 1, { x: w.x, y: w.y }); }
this.rr = damp(this.rr, l ? clamp(l.r * 0.8, 0.38, 0.85) : 0.42, 8, dt);
let n = 0; if (!l || l.cleared) n = suck(g, x, y, this.rr * 1.05);
if (n) g.bus.emit('wipe', { x, y, speed: 5, removed: n });
g.bus.emit('steam', { value: 0.10 + 0.16 * this.s });
this.pull = damp(this.pull, n || (l && l.flow > 0.05) ? 1 : 0, n ? 14 : 5, dt);
this.pos.set(x, y, g.deform.heightAt(x, y) + 0.02);
const P = this.own('none');
if (P) { P.a0.set(x - this.rr, y); P.b0.set(x + this.rr, y); P.a.copy(P.a0); P.b.copy(P.b0); P.r = 0.2; P.depth = damp(P.depth, 0.03 + 0.03 * this.s, 12, dt); P.bulge = damp(P.bulge, 0.12 * this.s, 12, dt); P.blanch = 0; P.fold = 0; P.flush = Math.max(P.flush, 0.35 * this.s); }
} else this.pull = damp(this.pull, 0, 5, dt);
this.alpha = damp(this.alpha, this.pt ? 1 : 0, 13, dt); this.off += dt;
const m = this.mesh; m.visible = this.alpha > 0.02; if (!m.visible) return;
const f = clamp(this.alpha * 1.3, 0, 1); for (const q of [this.glass, this.body, this.ring, this.goo]) setFade(q, f);
m.position.copy(this.pos); m.position.z += (1 - this.alpha) * 0.6; m.scale.setScalar(this.rr * (1 + 0.02 * this.s * Math.sin(this.off * 55)));
for (const b of this.blobs) { const u = (b.userData.t + this.off * 1.6) % 1; b.visible = this.pull > 0.15; b.position.set(0.3 * (1 - u) * Math.sin(b.userData.t * 20 + u * 5), 0.3 * (1 - u) * Math.cos(b.userData.t * 20 + u * 5), 0.1 + 0.75 * u); b.scale.set(this.pull * (1 - 0.4 * u), this.pull * (1 - 0.4 * u), this.pull * 1.5); }
}
get busy() { return !!this.pt || this.alpha > 0.02; }
}
registerTool(VacuumTool);
const SONIC = { filaments: 1, cam: 1, blackhead: 1, whitehead: 0.95, amber: 0.85 };
export class SonicTool extends Tool {
static id = 'sonic'; static label = 'Máy sủi siêu âm'; static order = 10;
static hint = 'Rê lưỡi rung qua lại trên đám li ti: rung tới đâu nhân trồi tới đó.';
constructor(game) {
super(game);
this.lesion = null; this.s = 0; this.work = 0; this.alpha = 0; this.pos = new THREE.Vector3(); this.last = null; this.off = 0; this.held = 0;
const R = game.renderer;
this.steel = solidMaterial(R, { color: [0.80, 0.82, 0.86], metal: 1, gloss: 0.9, transparent: true, depthWrite: true });
this.body = solidMaterial(R, { color: [0.95, 0.80, 0.84], gloss: 0.75, transparent: true, depthWrite: true });
const grp = this.mesh = new THREE.Group(), arm = new THREE.Group(); arm.rotation.set(1.32, 0.32, 0);
const blade = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 1.9), this.steel); blade.position.z = 0.95;
const hull = new THREE.Mesh(cyl(0.36, 0.62, 18), this.body); hull.scale.set(1.05, 0.6, 1); hull.position.z = 10.6;
for (const m of [blade, hull]) m.frustumCulled = false;
arm.add(blade, hull); grp.add(arm); this.add(grp);
}
down(pt) { this.pt = pt; const w = aim(this.game, pt); this.last = { x: w.x, y: w.y }; this.work = 0; this.held = 0; this.take(findLesion(this.game, w, 1.1, 0.25)); return true; }
take(l) {
if (l === this.lesion) return; const g = this.game;
if (this.lesion) g.bus.emit('release', { lesion: this.lesion, value: this.s, tool: this.id });
this.lesion = l; this.held = 0; if (l) g.bus.emit('grab', { lesion: l, pt: this.pt, tool: this.id });
}
up(pt) { if (pt === this.pt) this.release(); }
cancel() { this.release(); }
release() { if (!this.pt) return; this.take(null); this.pt = null; this.s = 0; this.work = 0; this.disown(); }
update(dt) {
const g = this.game; this.off += dt;
if (this.pt) {
const w = aim(g, this.pt), mv = Math.hypot(w.x - this.last.x, w.y - this.last.y); this.last.x = w.x; this.last.y = w.y;
this.work = clamp(this.work + Math.min(mv, 0.12) * 1.5 - dt * 0.55, 0, 1);
const near = findLesion(g, w, 1.1, 0.25); if (near && near !== this.lesion) this.take(near);
const l = this.lesion; this.held += dt;
if (l && !l.cleared && Math.hypot(w.x - l.x, w.y - l.y) < l.r + 0.7) {
const k = SONIC[l.type] || 0, sw = l.sweet;
if (!k) hint(g, 'sonic-no:' + l.type, 'Máy sủi chỉ hợp với đám li ti và đầu đen. Nốt này dùng tay nặn nhé.', l, 'squeeze');
else if (this.held > 1.2 && this.work < 0.12) hint(g, 'sonic-move', 'Rê qua rê lại, đứng yên là máy không ăn.', l);
let top = 0.35 + 0.6 * this.work; if (sw) top = Math.min(top, sw[0] + 0.6 * (sw[1] - sw[0]));
this.s = damp(this.s, k * top, 12, dt);
l.squeeze = Math.max(l.squeeze, this.s); l.focus = seek(l, w.x, w.y, 0.8);
this.report('press', l, this.s, 1, { x: w.x, y: w.y });
} else this.s = damp(this.s, 0, 12, dt);
g.bus.emit('steam', { value: 0.06 + 0.12 * this.work });
this.pos.set(w.x, w.y, g.deform.heightAt(w.x, w.y) + 0.03);
const P = this.own('none');
if (P) { P.a0.set(w.x - 0.25, w.y); P.b0.set(w.x + 0.25, w.y); P.a.copy(P.a0); P.b.copy(P.b0); P.r = 0.16; P.depth = damp(P.depth, 0.03 + 0.02 * this.s, 12, dt); P.bulge = 0.02 * this.s; P.blanch = 0.3; P.fold = 0; P.flush = 0; }
}
this.alpha = damp(this.alpha, this.pt ? 1 : 0, 13, dt);
const m = this.mesh; m.visible = this.alpha > 0.02; if (!m.visible) return;
const f = clamp(this.alpha * 1.3, 0, 1); setFade(this.steel, f); setFade(this.body, f);
m.position.copy(this.pos); m.position.z += (1 - this.alpha) * 0.5; m.position.x += 0.012 * this.work * Math.sin(this.off * 90);
}
get busy() { return !!this.pt || this.alpha > 0.02; }
}
registerTool(SonicTool);
export class SteamerTool extends CompressTool {
static id = 'steamer'; static label = 'Máy xông hơi'; static order = 7;
static hint = 'Giữ trên da: hơi ấm toả rộng, mềm nhân cả vùng.';
constructor(game) {
super(game);
this.radius = 2.9; this.mesh.parent.remove(this.mesh); this.mesh.geometry.dispose();
this.mat = solidMaterial(game.renderer, { color: [0.93, 0.95, 0.96], gloss: 0.8, transparent: true, depthWrite: true });
const grp = this.mesh = new THREE.Group(), arm = new THREE.Group(); arm.rotation.set(1.34, 0.34, 0); arm.position.set(0.25, -0.75, 1.1);
const horn = new THREE.Mesh(cyl(0.5, 0.3, 0.7), this.mat), neck = new THREE.Mesh(cyl(0.3, 0.7, 20), this.mat); neck.position.z = 10.3;
horn.frustumCulled = neck.frustumCulled = false; arm.add(horn, neck); grp.add(arm); this.add(grp);
}
shape(m) { m.scale.setScalar(0.9); }
}
registerTool(SteamerTool);
