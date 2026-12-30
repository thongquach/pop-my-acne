// Pointer input: routes gestures to the active tool, otherwise pans / zooms the camera.
//   mouse : left = tool or pan, right / middle / space+left = pan, wheel = zoom at cursor
//   touch : one finger = tool or pan, two fingers = pinch a lesion (squeeze) or pinch-zoom + pan
// Pointer records handed to tools: { id, x, y (css px), sx, sy (press origin), world {x,y,z}, touch, force (0 = unknown), moved, t0,
//   press 0..1 (how much the contact patch has GROWN since touchdown: a thumb flattens as it pushes — a free analog
//   depth signal on every touch screen that reports contact size; 0 when the hardware does not) }
// Bookkeeping rules (QA round):
//   * every way a pointer can end — pointerup, pointercancel, lostpointercapture, window blur, tab hidden — goes through
//     up(); a pointer the system took away cancels the tool gesture instead of completing it (no stab from a cancelled
//     lancet hold). A touch that arrives as the PRIMARY pointer while older touch records exist proves those are ghosts
//     (their pointerup was lost): they are cancelled first, so a ghost can never pinch with the next finger.
//   * while a tool is holding something, extra fingers never turn the gesture into a camera zoom: a second finger that
//     the tool does not take is simply ignored (passive), and so is a third. Lifting a passive finger changes nothing.
//   * a zoom is always measured between two fingers that are on the glass NOW; the reference is re-captured whenever
//     the set of fingers changes, so lifting one of three never makes the zoom jump.
// A gesture stays with the tool it started on even if the player switches tools mid-press.
// A pointer the SYSTEM took away (pointercancel, lost capture, window blur, tab hidden) is a cancel, not a lift:
// tools get cancel() instead of up(), so e.g. a long lancet hold is not turned into a stab.
import { clamp, CONFIG } from './config.js';
import { installTools, installDebugHooks } from './tools.js';
import { bus } from './bus.js';

export class Input {
  constructor(game, canvas) {
    this.game = game; this.canvas = canvas;
    this.points = new Map();
    this.mode = null;          // 'tool' | 'pan' | 'zoom'
    this.tool = null;          // tool that owns the current gesture
    this.space = false;
    this.onFirstGesture = null;
    this.enabled = true;       // meta-game can switch gameplay input off (menus, results)
    // every registered tool is available even if main.js only created the classic three
    try { installTools(game); } catch (err) { console.warn('tools: install failed', err); }
    setTimeout(() => { if (!this._hooked && window.__game) { this._hooked = true; try { installDebugHooks(game, window.__game); } catch (_) { /* optional */ } } }, 0);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e, false));
    const cancel = (e) => this.up(e, true);       // (lostpointercapture after a normal pointerup finds no record and does nothing)
    canvas.addEventListener('pointercancel', cancel); canvas.addEventListener('lostpointercapture', cancel);
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => { if (e.code === 'Space') this.space = true; });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.space = false; });
    window.addEventListener('blur', () => this.cancelAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancelAll(); });
    // a finger that was already down when the player switched tools stays inert until it lifts: it must never take hold
    // again with the NEW tool (a squeezing thumb that suddenly starts wiping)
    bus.on('toolChange', () => { if (this.lost) this.lost.clear(); });
  }
  cancelAll() { for (const p of [...this.points.values()]) { if (p.touch && !p.passive) (this.lost || (this.lost = new Set())).add(p.id); this.up({ pointerId: p.id }, true); } this.mode = null; this.tool = null; this.primary = null; this.z0 = null; }
  /** contact size in css px (0 = not reported: mice and some browsers say 1) */
  size(e) { const w = Math.max(e.width || 0, e.height || 0); return e.pointerType === 'touch' && w > 2 ? w : 0; }
  /** the two pointers a zoom is measured between (re-captured whenever the set of fingers changes) */
  zoomRef() {
    const [a, b] = [...this.points.values()].filter(p => !p.passive);
    this.z0 = a && b ? { a: a.id, b: b.id, d: Math.hypot(a.x - b.x, a.y - b.y), dist: this.game.renderer.cam.dist } : null;
  }
  local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  force(e) {
    // only trust real pressure hardware (mice report a constant 0.5, many touch screens 0 or 1)
    const p = e.pressure;
    return e.pointerType === 'pen' || (e.pointerType === 'touch' && p > 0 && p < 1 && p !== 0.5) ? p : 0;
  }

  down(e) {
    if (this.onFirstGesture) { this.onFirstGesture(); this.onFirstGesture = null; }
    e.preventDefault();
    if (!this.enabled) return;
    // ---- ghosts: records whose end we never heard about
    if (this.lost) this.lost.delete(e.pointerId);
    if (this.points.has(e.pointerId)) this.up({ pointerId: e.pointerId }, true);                 // the same id cannot go down twice
    if (e.isPrimary && this.points.size) this.cancelAll();                                         // a primary pointer is the ONLY one on the glass
    else if (this.points.size) { const first = this.points.values().next().value; if (first.touch !== (e.pointerType === 'touch')) { if (first.touch) return; this.cancelAll(); } }   // mouse + touch never mix
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthetic events */ }
    const { x, y } = this.local(e), g = this.game, sz = this.size(e);
    const pt = { id: e.pointerId, x, y, sx: x, sy: y, t0: performance.now(), moved: 0, world: g.renderer.screenToWorld(x, y), touch: e.pointerType === 'touch', force: this.force(e), size0: sz, size: sz, press: 0, passive: false };
    let live = 0, other = null; for (const p of this.points.values()) if (!p.passive) { live++; other = p; }   // (the fingers really working, before this one)
    this.points.set(pt.id, pt);
    if (live === 0) {
      const tool = this.tool = g.tool;
      const panBtn = e.button === 1 || e.button === 2 || this.space;
      if (!panBtn && tool.down(pt)) this.mode = 'tool'; else this.mode = 'pan';
      this.primary = pt;
    } else if (this.mode === 'tool') {
      const tool = this.tool || g.tool;
      if (live === 1) this.primary = other;
      if (tool.second(pt)) { /* tool keeps both fingers */ }
      else if (tool.holding || live > 1) pt.passive = true;      // the tool is holding something: stray fingers neither zoom nor squeeze
      else { if (tool.cancel) tool.cancel(); else tool.up(other); this.mode = 'zoom'; this.zoomRef(); }       // (cancel, not up: a lancet must not stab because a second finger landed)
    } else if (live === 1) {
      const tool = this.tool || g.tool;
      // (the other finger is whatever is really on the glass now, never a remembered pointer)
      this.primary = other;
      if (this.mode === 'pan' && tool.bracket && tool.bracket(other, pt)) { this.mode = 'tool'; this.tool = tool; }
      else { this.mode = 'zoom'; this.zoomRef(); }
    } else if (this.mode === 'zoom') this.zoomRef();
  }
  move(e) {
    let pt = this.points.get(e.pointerId);
    if (!pt) {
      // a finger that never left the glass while its grip was cancelled under it (pause, tab switch — NOT a tool change, see the constructor): the
      // moment it moves again in play it simply takes hold again, as if it had just come down there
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
    if (e.target && this.lost) this.lost.delete(e.pointerId);        // (a real lift / cancel: that finger is gone for good)
    if (!pt) return;
    this.points.delete(pt.id);
    try { if (e.target && this.canvas.hasPointerCapture && this.canvas.hasPointerCapture(pt.id)) this.canvas.releasePointerCapture(pt.id); } catch (_) { /* already gone */ }
    const g = this.game, tool = this.tool || g.tool;
    if (this.mode === 'tool' && !pt.passive) {
      // a finger the system took away while ANOTHER finger of the same gesture is still down is just a lift for a tool that
      // can carry on with one finger (the pinch drops back to a hold); a lone cancelled pointer cancels the gesture
      const others = [...this.points.values()].some(p => !p.passive);
      if (cancelled && tool.cancel && !(others && tool.holding)) tool.cancel(); else tool.up(pt, cancelled);
    }
    // a quick tap that did not grab anything
    const tap = !cancelled && !pt.passive && pt.moved < 8 && performance.now() - pt.t0 < 350;
    if (tap && this.mode === 'pan') { if (!(g.director.tapLens && g.director.tapLens(pt.x, pt.y)) && tool.tap) tool.tap(pt); }
    let live = 0; for (const p of this.points.values()) if (!p.passive) live++;
    if (this.points.size === 0) { this.mode = null; this.tool = null; this.primary = null; this.z0 = null; }
    else if (live === 0) { this.mode = null; this.tool = null; this.primary = null; this.z0 = null; }   // only stray fingers are left: inert until they lift
    else {
      // whoever is still down becomes the primary pointer (a stale one must never start a ghost pinch)
      if (this.primary === pt || !this.primary || !this.points.has(this.primary.id)) { this.primary = null; for (const p of this.points.values()) if (!p.passive && !this.primary) this.primary = p; }
      if (this.mode === 'zoom') { if (live === 1) { this.mode = 'pan'; this.z0 = null; } else this.zoomRef(); }
    }
  }
  wheel(e) {
    e.preventDefault();
    const { x, y } = this.local(e), g = this.game;
    g.director.userZoom(g.renderer.cam.dist * Math.exp(clamp(e.deltaY, -300, 300) * 0.0016), x, y);
  }
  // keep world positions of held pointers fresh while the camera moves
  update() {
    const g = this.game;
    for (const p of this.points.values()) p.world = g.renderer.screenToWorld(p.x, p.y);
    if (!this._hooked && window.__game) { this._hooked = true; try { installDebugHooks(g, window.__game); } catch (_) { /* optional */ } }
  }
}
