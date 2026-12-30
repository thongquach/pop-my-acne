import { clamp, CONFIG } from './config.js';
import { installTools, installDebugHooks } from './tools.js';
import { bus } from './bus.js';
export class Input {
constructor(game, canvas) {
this.game = game; this.canvas = canvas;
this.points = new Map();
this.mode = null;
this.tool = null;
this.space = false;
this.onFirstGesture = null;
this.enabled = true;
try { installTools(game); } catch (err) { console.warn('tools: install failed', err); }
setTimeout(() => { if (!this._hooked && window.__game) { this._hooked = true; try { installDebugHooks(game, window.__game); } catch (_) { } } }, 0);
canvas.addEventListener('pointerdown', (e) => this.down(e));
canvas.addEventListener('pointermove', (e) => this.move(e));
canvas.addEventListener('pointerup', (e) => this.up(e, false));
const cancel = (e) => this.up(e, true);
canvas.addEventListener('pointercancel', cancel); canvas.addEventListener('lostpointercapture', cancel);
canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('keydown', (e) => { if (e.code === 'Space') this.space = true; });
window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.space = false; });
window.addEventListener('blur', () => this.cancelAll());
document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancelAll(); });
bus.on('toolChange', () => { if (this.lost) this.lost.clear(); });
}
cancelAll() { for (const p of [...this.points.values()]) { if (p.touch && !p.passive) (this.lost || (this.lost = new Set())).add(p.id); this.up({ pointerId: p.id }, true); } this.mode = null; this.tool = null; this.primary = null; this.z0 = null; }
size(e) { const w = Math.max(e.width || 0, e.height || 0); return e.pointerType === 'touch' && w > 2 ? w : 0; }
zoomRef() {
const [a, b] = [...this.points.values()].filter(p => !p.passive);
this.z0 = a && b ? { a: a.id, b: b.id, d: Math.hypot(a.x - b.x, a.y - b.y), dist: this.game.renderer.cam.dist } : null;
}
local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
force(e) {
const p = e.pressure;
return e.pointerType === 'pen' || (e.pointerType === 'touch' && p > 0 && p < 1 && p !== 0.5) ? p : 0;
}
down(e) {
if (this.onFirstGesture) { this.onFirstGesture(); this.onFirstGesture = null; }
e.preventDefault();
if (!this.enabled) return;
if (this.lost) this.lost.delete(e.pointerId);
if (this.points.has(e.pointerId)) this.up({ pointerId: e.pointerId }, true);
if (e.isPrimary && this.points.size) this.cancelAll();
else if (this.points.size) { const first = this.points.values().next().value; if (first.touch !== (e.pointerType === 'touch')) { if (first.touch) return; this.cancelAll(); } }
try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { }
const { x, y } = this.local(e), g = this.game, sz = this.size(e);
const pt = { id: e.pointerId, x, y, sx: x, sy: y, t0: performance.now(), moved: 0, world: g.renderer.screenToWorld(x, y), touch: e.pointerType === 'touch', force: this.force(e), size0: sz, size: sz, press: 0, passive: false };
let live = 0, other = null; for (const p of this.points.values()) if (!p.passive) { live++; other = p; }
this.points.set(pt.id, pt);
if (live === 0) {
const tool = this.tool = g.tool;
const panBtn = e.button === 1 || e.button === 2 || this.space;
if (!panBtn && tool.down(pt)) this.mode = 'tool'; else this.mode = 'pan';
this.primary = pt;
} else if (this.mode === 'tool') {
const tool = this.tool || g.tool;
if (live === 1) this.primary = other;
if (tool.second(pt)) { }
else if (tool.holding || live > 1) pt.passive = true;
else { if (tool.cancel) tool.cancel(); else tool.up(other); this.mode = 'zoom'; this.zoomRef(); }
} else if (live === 1) {
const tool = this.tool || g.tool;
this.primary = other;
if (this.mode === 'pan' && tool.bracket && tool.bracket(other, pt)) { this.mode = 'tool'; this.tool = tool; }
else { this.mode = 'zoom'; this.zoomRef(); }
} else if (this.mode === 'zoom') this.zoomRef();
}
move(e) {
let pt = this.points.get(e.pointerId);
if (!pt) {
const g = this.game;
if (!(this.lost && this.lost.has(e.pointerId)) || e.pointerType !== 'touch' || !this.enabled || !g.playing || g.paused || this.points.size) return;
this.lost.delete(e.pointerId);
this.down(e); pt = this.points.get(e.pointerId); if (!pt) return;
}
const { x, y } = this.local(e), g = this.game, R = g.renderer;
const dx = x - pt.x, dy = y - pt.y;
pt.x = x; pt.y = y; pt.moved += Math.abs(dx) + Math.abs(dy);
const f = this.force(e); if (f) pt.force = f;
const sz = this.size(e);
if (sz && pt.size0) { pt.size = sz; if (sz < pt.size0) pt.size0 += (sz - pt.size0) * 0.25; pt.press = clamp((sz / pt.size0 - 1) / 0.55, 0, 1); }
else if (sz && !pt.size0) pt.size0 = pt.size = sz;
if (pt.passive) return;
if (this.mode === 'pan' && (this.points.size === 1 || this.primary === pt)) {
const k = 1 / R.pxPerUnit();
g.director.userPan(-dx * k, dy * k / Math.cos(CONFIG.camTilt));
} else if (this.mode === 'zoom' && this.points.size >= 2) {
let a = this.z0 && this.points.get(this.z0.a), b = this.z0 && this.points.get(this.z0.b);
if (!a || !b) { this.zoomRef(); if (!this.z0) return; a = this.points.get(this.z0.a); b = this.points.get(this.z0.b); }
const k = 1 / R.pxPerUnit();
if (pt === a || pt === b) {
const d = Math.hypot(a.x - b.x, a.y - b.y);
g.director.userPan(-dx * k * 0.5, dy * k * 0.5 / Math.cos(CONFIG.camTilt));
if (this.z0.d > 10) g.director.userZoom(this.z0.dist * this.z0.d / Math.max(d, 10), (a.x + b.x) / 2, (a.y + b.y) / 2);
}
}
}
up(e, cancelled = false) {
const pt = this.points.get(e.pointerId);
if (e.target && this.lost) this.lost.delete(e.pointerId);
if (!pt) return;
this.points.delete(pt.id);
try { if (e.target && this.canvas.hasPointerCapture && this.canvas.hasPointerCapture(pt.id)) this.canvas.releasePointerCapture(pt.id); } catch (_) { }
const g = this.game, tool = this.tool || g.tool;
if (this.mode === 'tool' && !pt.passive) {
const others = [...this.points.values()].some(p => !p.passive);
if (cancelled && tool.cancel && !(others && tool.holding)) tool.cancel(); else tool.up(pt, cancelled);
}
const tap = !cancelled && !pt.passive && pt.moved < 8 && performance.now() - pt.t0 < 350;
if (tap && this.mode === 'pan') { if (!(g.director.tapLens && g.director.tapLens(pt.x, pt.y)) && tool.tap) tool.tap(pt); }
let live = 0; for (const p of this.points.values()) if (!p.passive) live++;
if (this.points.size === 0) { this.mode = null; this.tool = null; this.primary = null; this.z0 = null; }
else if (live === 0) { this.mode = null; this.tool = null; this.primary = null; this.z0 = null; }
else {
if (this.primary === pt || !this.primary || !this.points.has(this.primary.id)) { this.primary = null; for (const p of this.points.values()) if (!p.passive && !this.primary) this.primary = p; }
if (this.mode === 'zoom') { if (live === 1) { this.mode = 'pan'; this.z0 = null; } else this.zoomRef(); }
}
}
wheel(e) {
e.preventDefault();
const { x, y } = this.local(e), g = this.game;
g.director.userZoom(g.renderer.cam.dist * Math.exp(clamp(e.deltaY, -300, 300) * 0.0016), x, y);
}
update() {
const g = this.game;
for (const p of this.points.values()) p.world = g.renderer.screenToWorld(p.x, p.y);
if (!this._hooked && window.__game) { this._hooked = true; try { installDebugHooks(g, window.__game); } catch (_) { } }
}
}
