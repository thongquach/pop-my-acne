// Renderer: owns three.js, the camera, the window-fitted "field" textures, the pressing implements and the post pass.
//
// Everything that deforms (skin height, fluid, shadows) lives in textures fitted to a window of skin around the
// view, so texel density follows the zoom. The window has hysteresis (it is only re-fitted when the view leaves it
// or the zoom changes a lot) and the field passes are re-rendered only inside the rectangle where something
// actually changed (primitives, pads, fluid splats, shadow casters are diffed every frame), so an idle or panning
// frame costs one scene pass + one composite.
//
// Public API added by this module (everything that existed before still works):
//   renderer.setQuality('low' | 'medium' | 'high' | 'auto')   quality tier; 'auto' picks a tier for the device and
//                                                              steps down if the measured frame time stays too high
//   renderer.quality / renderer.tier / renderer.scale          requested mode, active tier name, current render scale
//   renderer.setSkin(preset [, overrides])                     'fair' | 'medium' | 'tan' | 'deep' (tone) and/or
//                                                              'nose' | 'cheek' | 'forehead' | 'back' (zone); combine with
//                                                              '+', e.g. 'tan+nose'; or pass a parameter object
//   renderer.skinPresets()                                     list of preset names
//   renderer.setImplement(kind [, params])                     'fingers' (nitrile gloves) | 'bare' | 'extractor' | 'lancet'
//                                                              | 'none'; params: { color:[r,g,b], dir:[x,y] }.
//                                                              deform.pads.visual (if a tool sets it) overrides the kind.
//   renderer.pokeLancet(x, y [, seconds])                      one-shot needle prick animation at a world position
//   renderer.invalidate([x0, y0, x1, y1])                      force a field refresh (whole window without arguments)
//   renderer.perf                                               { ms, fps, scale, tier, fieldPx } rolling measurements
// Bus events consumed (all optional): 'burst' {x, y, lesion} -> leaves a persistent red mark; 'lance' / 'prick'
// {lesion} -> needle animation (unless a tool drives the lancet itself through setImplement / pokeLancet).
import * as THREE from 'three';
import { CONFIG, clamp } from './config.js';
import { bus } from './bus.js';
import { FS_VERT } from './shaders/common.js';
import { DETAIL_HEIGHT_FRAG, DETAIL_PACK_FRAG, MACRO_FRAG, HIST_FRAG } from './shaders/bake.js';
import { DEFORM_FRAG, GRAD_FRAG, SHADOW_FRAG, CASTER_VERT, CASTER_FRAG } from './shaders/field.js';
import { SKIN_VERT, SKIN_FRAG, FLUID_VERT, FLUID_FRAG, HAIR_VERT, HAIR_FRAG, IMPL_VERT, IMPL_FRAG } from './shaders/skin.js';
import { POST_FRAG, DOWN_FRAG } from './shaders/post.js';
import { baseHeight } from './deform.js';

const V3 = THREE.Vector3;

const TIERS = {
  low:    { q: 0, field: 190000, grid: 15000, hair: 0.30, detail: 512,  macro: 512,  dpr: 1.5, maxScale: 0.80, minScale: 0.50, shadow: 7,  aniso: 1 },
  medium: { q: 1, field: 400000, grid: 28000, hair: 0.60, detail: 1024, macro: 768,  dpr: 1.75, maxScale: 0.90, minScale: 0.50, shadow: 8, aniso: 2 },
  high:   { q: 2, field: 760000, grid: 52000, hair: 1.00, detail: 1024, macro: 1024, dpr: 2.0, maxScale: 1.00, minScale: 0.60, shadow: 14, aniso: 8 },
};
const TIER_ORDER = ['low', 'medium', 'high'];
// look of each light preset: key exposure, key tint, skin specular level, ambient/fill tint (rgb) + strength
const LIGHT_LOOK = {
  day:    { key: 1.00, spec: 1.00, amb: [1.00, 1.00, 1.00, 1.00] },
  ring:   { key: 0.68, spec: 0.60, amb: [1.00, 1.00, 1.03, 0.80] },
  warm:   { key: 0.92, tint: [1.0, 1.06, 1.22], spec: 0.90, amb: [1.04, 0.95, 0.84, 0.85] },
  candle: { key: 0.78, tint: [1.0, 1.10, 1.38], spec: 0.42, amb: [1.00, 0.78, 0.58, 0.60] },
  neon:   { key: 0.64, tint: [1.0, 0.90, 0.95], spec: 0.85, amb: [0.30, 1.00, 1.45, 2.60] },     // teal fill against the pink key
  uv:     { key: 0.26, tint: [0.75, 0.70, 1.0], spec: 0.22, amb: [0.26, 0.18, 0.72, 0.55] },      // dark violet skin; sebum glows
};

// Skin presets are plain parameter sets. Tone presets set colour; zone presets set relief / oil / hair.
const SKIN_DEFAULT = {
  tone: [0.80, 0.57, 0.47], melanin: 0.85, redness: 1.0, freckles: 1.0, moles: 1.0,
  pore: 1.0, poreDensity: 0.55, poreTint: 1.0, furrow: 1.0, micro: 1.0, relief: 1.0,
  oil: 0.85, oilBias: 0.0, hair: 0.7, hairLen: 1.0, hairColor: [0.92, 0.80, 0.66],
};
export const SKIN_PRESETS = {
  // five clearly separated tones (fair -> deep): each step is roughly 0.7x the luminance of the previous one, and
  // redness / freckles / oil move with the tone so no two presets read as the same skin
  fair:     { tone: [0.85, 0.625, 0.54], melanin: 0.65, redness: 1.15, freckles: 1.25, oil: 0.75, hairColor: [0.94, 0.84, 0.70] },
  light:    { tone: [0.78, 0.545, 0.43], melanin: 0.90, redness: 0.95, freckles: 0.85, oil: 0.85, hairColor: [0.80, 0.66, 0.52] },
  medium:   { tone: [0.69, 0.46, 0.34], melanin: 1.0, redness: 0.9, freckles: 0.7, hairColor: [0.62, 0.48, 0.36] },
  tan:      { tone: [0.60, 0.385, 0.265], melanin: 1.05, redness: 0.78, freckles: 0.55, oil: 0.95, hairColor: [0.40, 0.29, 0.21] },
  brown:    { tone: [0.37, 0.215, 0.14], melanin: 1.10, redness: 0.62, freckles: 0.35, oil: 1.0, hairColor: [0.20, 0.145, 0.11] },
  deep:     { tone: [0.20, 0.108, 0.072], melanin: 1.0, redness: 0.5, freckles: 0.25, moles: 0.6, hairColor: [0.10, 0.075, 0.06], oil: 1.05 },
  nose:     { pore: 1.55, poreDensity: 0.80, poreTint: 0.95, furrow: 0.5, micro: 0.6, oil: 1.3, oilBias: 0.25, hair: 0.2, hairLen: 0.6, zoneRed: 1.3 },
  cheek:    { pore: 0.95, poreDensity: 0.6, furrow: 0.9, micro: 1.0, oil: 0.8, hair: 1.0, hairLen: 1.1, zoneRed: 1.2 },
  forehead: { pore: 1.2, poreDensity: 0.7, furrow: 1.3, micro: 1.2, oil: 1.15, oilBias: 0.12, hair: 0.45, hairLen: 0.8, zoneRed: 0.95 },
  chin:     { pore: 1.3, poreDensity: 0.75, furrow: 0.85, micro: 0.9, oil: 1.1, oilBias: 0.08, hair: 0.8, hairLen: 1.2, zoneRed: 1.15 },
  back:     { pore: 1.35, poreDensity: 0.38, furrow: 1.35, micro: 1.3, oil: 0.65, oilBias: -0.1, hair: 0.9, hairLen: 1.5, freckleMul: 1.8, moles: 2.0, zoneRed: 0.85 },
};

const emptyRect = () => ({ x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 });
const isEmpty = (r) => r.x1 <= r.x0 || r.y1 <= r.y0;
const growRect = (r, x0, y0, x1, y1) => { if (x0 < r.x0) r.x0 = x0; if (y0 < r.y0) r.y0 = y0; if (x1 > r.x1) r.x1 = x1; if (y1 > r.y1) r.y1 = y1; };
const unionRect = (r, o) => { if (!isEmpty(o)) growRect(r, o.x0, o.y0, o.x1, o.y1); };

export class Renderer {
  constructor(canvas, deform, rng) {
    this.canvas = canvas;
    this.deform = deform;
    const gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, powerPreference: 'high-performance', stencil: false });
    if (!gl.capabilities.isWebGL2) throw new Error('WebGL2 unavailable');
    if (!gl.extensions.has('EXT_color_buffer_float') && !gl.extensions.has('EXT_color_buffer_half_float')) {
      throw new Error('Float render targets unavailable');
    }
    gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    // PHONE SAFETY: a program that does not build must never leave a silent black screen (see _shaderFailed)
    this._fail = { programs: new Set(), triedLow: false, shown: null, lostTimer: 0 };
    gl.debug.onShaderError = (g, prog, vs, fs) => {
      let log = '';
      try { if (g.isContextLost()) return; log = [g.getProgramInfoLog(prog), g.getShaderInfoLog(vs), g.getShaderInfoLog(fs)].filter(Boolean).join(' | '); } catch (_) { /* no log */ }
      try { console.warn('[renderer] shader failed to build:', log.slice(0, 800)); } catch (_) { /* no console */ }
      this._fail.programs.add(prog);
      setTimeout(() => this._shaderFailed(), 0);
    };
    gl.setClearColor(0x000000, 0);
    this.gl = gl;
    this.manual = !!CONFIG.manual;
    this.fixedScale = CONFIG.fixedScale ? clamp(CONFIG.fixedScale, 0.3, 1) : 0;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CONFIG.fov, 1, 0.3, 120);
    this.camera.up.set(0, 1, 0);
    this.cam = { x: 0, y: 0, dist: 20, shakeX: 0, shakeY: 0, punch: 0 };
    this.win = new THREE.Vector4(-6, -8, 12, 16);
    this.view = new THREE.Vector4(-6, -8, 12, 16);
    this.lastWin = new THREE.Vector4();
    this.scale = 1;
    this.time = 0;
    this.perf = { ms: 16.7, fps: 60, scale: 1, tier: 'high', fieldPx: 0, fieldFull: 0, fieldPartial: 0 };

    const L = new V3(...CONFIG.light).normalize();
    this.shared = {
      uWin: { value: this.win },
      uPatch: { value: new THREE.Vector2(CONFIG.patch.w, CONFIG.patch.h) },
      uLightDir: { value: L },
      uLightCol: { value: new V3(1.0, 0.95, 0.88).multiplyScalar(2.1) },
      uFluidH: { value: 0.085 },
      uTile: { value: CONFIG.detailTile },
      tA0: { value: null }, tA1: { value: null }, tA2: { value: null },
      tB: { value: null }, tC: { value: null }, tFluid: { value: null }, tCaster: { value: null },
      tMacro: { value: null }, tDetail: { value: null }, tHist: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uPx: { value: 100 },
      uFluidTexel: { value: new THREE.Vector2() },
      uFingerA: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uFingerB: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uUV: { value: 0 },                          // 1 under the UV lamp (matter shaders may read it too)
      uSpecK: { value: 1 },                       // light preset: specular scale on skin
      uAmbK: { value: new THREE.Vector4(1, 1, 1, 1) },   // light preset: ambient / fill tint (rgb) and strength (a)
      uMatAmbK: { value: new THREE.Vector4(1, 1, 1, 1) },   // the same for extruded matter (see setLight)
    };

    // full-screen pass helper
    this.fsScene = new THREE.Scene();
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.fsMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.fsMesh.frustumCulled = false;
    this.fsScene.add(this.fsMesh);

    this.splatScene = new THREE.Scene();       // fluid particle splats (fluid.js adds its mesh)
    this.casterCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    this.casterCam.layers.set(1);
    this.casterMat = new THREE.ShaderMaterial({
      vertexShader: CASTER_VERT, fragmentShader: CASTER_FRAG, side: THREE.DoubleSide,
      depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });

    // quality: URL / config request, resolved to a tier
    this.quality = TIERS[CONFIG.quality] ? CONFIG.quality : 'auto';
    this._guessed = this._guessTier();
    this.tier = this.quality === 'auto' ? this._guessed : this.quality;
    this.T = TIERS[this.tier];
    // start below the ceiling and climb: the first seconds (shader warm-up, first squeeze) must never stutter
    this.scale = this.fixedScale || this._startScale();
    this._drs = { buf: new Float32Array(40), n: 0, last: 0, hold: 0, backoff: 4, slow: 0, t: 0, good: 0, budget: 16.7, noGain: false, drop: null, tierT: 0, climbFail: 0, ceil: this.tier, boot: true };

    this.skin = this._resolveSkin('fair');
    this._seed = { value: (CONFIG.seed % 97) * 1.37 };
    this._rng = rng;
    this._dirty = { full: true, extra: emptyRect() };
    this._padState = new Float64Array(20);
    this._fluidSnap = new WeakMap();
    this._casterSnap = new Map();
    this._hist = { t: -1, lastPress: -1e9, lastMark: -1e9, marks: [], cur: 0 };
    this._still = 0; this._camKey = '';
    this.implement = { kind: 'fingers', params: {}, glove: null, alpha: 0, poke: null, lastT: 0, on: false, takeover: true, selfDrawn: false, ext: null, lastKind: null, loopR: 0, autoPoke: false };

    this._sceneFormat = this._pickSceneFormat();
    this._buildBake();
    this._buildFieldMaterials();
    this._buildSkin(rng);
    this._buildImplements();
    this._buildPost();
    this._applySkinUniforms();
    this.resize();
    this.bake();

    this.contextLost = false;
    try { this._loseExt = gl.getContext().getExtension('WEBGL_lose_context'); } catch (_) { this._loseExt = null; }
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); this.contextLost = true;
      // browsers normally hand the context back by themselves within a moment; if this one does not, say so and
      // offer a retry instead of leaving a frozen / black picture
      const F = this._fail; clearTimeout(F.lostTimer);
      const arm = () => { F.lostTimer = setTimeout(() => { if (!this.contextLost) return; if (typeof document !== 'undefined' && document.hidden) { arm(); return; } this._showFail('lost'); }, 2500); };
      arm();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false; this._restore = true; clearTimeout(this._fail.lostTimer);
      if (this._fail.shown === 'lost') this._hideFail();
    });
    bus.on('burst', (e) => { if (e && (e.lesion || e.x !== undefined)) this.addMark(e.x ?? e.lesion.x, e.y ?? e.lesion.y, ((e.lesion && e.lesion.r) || 0.4) * 0.85, e.soft ? 0.55 : 0.9); });
    const prick = (e) => { if (this.implement.autoPoke && e && e.lesion && !this.implement.poke) this.pokeLancet(e.lesion.x, e.lesion.y); };
    bus.on('lance', prick); bus.on('prick', prick);
    // a new level brings new meshes / materials: compile them right away (behind the level's own veil), not at first use
    const rewarm = () => { this._warmed = false; };
    bus.on('level:start', rewarm); bus.on('level:load', rewarm);
    this._initFpsReadout();
  }

  // Optional on-screen readout (?fps=1): frame rate, frame time percentiles, tier, render scale, back-buffer size.
  // It is a plain DOM node above the canvas (no render cost), refreshed twice a second from real frame intervals.
  _initFpsReadout() {
    let on = false;
    try { on = new URLSearchParams(location.search).get('fps') === '1'; } catch (_) { /* no location */ }
    if (!on || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'fpsReadout';
    el.style.cssText = 'position:fixed;left:6px;top:calc(env(safe-area-inset-top, 0px) + 46%);z-index:45;pointer-events:none;font:10px/1.25 ui-monospace,Menlo,Consolas,monospace;color:#dff;background:rgba(0,0,0,.45);padding:3px 5px;border-radius:5px;white-space:pre;opacity:.85';
    el.textContent = 'fps …';
    (document.body || document.documentElement).appendChild(el);
    const F = this._fps = { el, buf: [], last: 0, shown: 0, worst: 0 };
    const tick = (now) => {
      requestAnimationFrame(tick);
      if (F.last) { const ms = now - F.last; if (ms < 1000) { F.buf.push(ms); if (ms > F.worst) F.worst = ms; } }
      F.last = now;
      if (now - F.shown < 500 || !F.buf.length) return;
      F.shown = now;
      const a = F.buf.slice().sort((x, y) => x - y), med = a[a.length >> 1], p95 = a[Math.min(a.length - 1, Math.floor(a.length * 0.95))];
      F.buf.length = 0;
      const rt = this.rtScene, P = this.perf;
      el.textContent = `${(1000 / med).toFixed(0)} fps  ${med.toFixed(1)}ms p95 ${p95.toFixed(0)} max ${F.worst.toFixed(0)}\n${this.tier}${this.quality === 'auto' ? '*' : ''} x${this.scale.toFixed(2)} dpr${this.dpr.toFixed(2)} ${rt ? rt.width + 'x' + rt.height : ''}${P.idle ? ' idle' : ''}`;
      F.worst = 0;
    };
    requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------------ failure handling (never a silent black screen)
  // A shader that does not build: the lighter variants of the low tier usually still do (instruction / sampler limits
  // of weak mobile GPUs), so the first failure above 'low' quietly locks the low tier. If a broken program is still in
  // use after that - or it happened on 'low' already - the player gets a message and a retry.
  _shaderFailed() {
    const F = this._fail;
    if (F.shown === 'shader') return;
    if (this.tier !== 'low' && !F.triedLow && this.skinMat) {
      F.triedLow = true;
      try { this.setQuality('low'); this._warmed = false; this.invalidate(); } catch (_) { this._showFail('shader'); return; }
      clearTimeout(F.checkTimer);
      F.checkTimer = setTimeout(() => {
        let broken = false;
        try { for (const p of this.gl.info.programs || []) if (F.programs.has(p.program)) broken = true; } catch (_) { broken = true; }
        if (broken) this._showFail('shader');
      }, 1500);
      return;
    }
    this._showFail('shader');
  }
  _showFail(kind) {
    const F = this._fail;
    if (typeof document === 'undefined' || F.shown === kind) return;
    F.shown = kind;
    const lost = kind === 'lost';
    const title = lost ? 'Đồ hoạ bị gián đoạn' : 'Máy chưa dựng được đồ hoạ';
    const text = lost
      ? 'Trình duyệt vừa thu hồi bộ nhớ đồ hoạ (máy nóng, hoặc đang mở nhiều ứng dụng). Tiến trình của bạn vẫn được giữ — bấm thử lại để dựng lại làn da nhé.'
      : 'Thiết bị này không biên dịch được hiệu ứng da của trò chơi. Bấm thử lại để chạy ở chất lượng thấp hơn; nếu vẫn không được, bạn mở bằng Chrome hoặc Safari bản mới nhé.';
    let el = document.getElementById('fatal'), own = false;
    if (!el) {
      el = document.createElement('div'); el.id = 'gfxFail'; own = true;
      el.style.cssText = 'position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:32px;text-align:center;background:rgba(12,24,24,.94);color:#fff;font:15px/1.6 system-ui,sans-serif';
      (document.body || document.documentElement).appendChild(el);
    }
    F.el = el; F.own = own; F.prevHTML = own ? '' : el.innerHTML; F.prevHidden = own ? true : el.hidden;
    const btn = 'min-height:46px;padding:0 24px;border-radius:999px;border:0;font:inherit;font-weight:700;cursor:pointer';
    el.innerHTML = `<div role="alert" style="max-width:380px;display:flex;flex-direction:column;gap:12px;align-items:center"><h2>${title}</h2><p>${text}</p><button type="button" data-gfx="retry" style="${btn}">Thử lại</button><p data-gfx="note" style="font-size:13px;opacity:.75" hidden>Đang thử lại…</p></div>`;
    el.hidden = false;
    const b = el.querySelector('[data-gfx=retry]');
    if (b) b.addEventListener('click', () => this._retryFail());
    bus.emit('gfx:fail', { kind });
  }
  _hideFail() {
    const F = this._fail, el = F.el;
    if (!el) { F.shown = null; return; }
    if (F.own) el.remove(); else { el.innerHTML = F.prevHTML || ''; el.hidden = F.prevHidden !== false; }
    F.el = null; F.shown = null;
    this.invalidate();
    bus.emit('gfx:ok', {});
  }
  _retryFail() {
    const F = this._fail, kind = F.shown, el = F.el;
    const note = el && el.querySelector('[data-gfx=note]'); if (note) note.hidden = false;
    const reload = () => { try { location.reload(); } catch (_) { /* sandboxed: the message stays up */ } };
    if (kind === 'lost') {
      // ask for the context back; the 'restored' handler takes the message down. No answer: reload the page.
      try { if (this._loseExt && this.gl.getContext().isContextLost()) this._loseExt.restoreContext(); } catch (_) { /* not ours to restore */ }
      setTimeout(() => { if (this.contextLost) reload(); else if (F.shown === 'lost') this._hideFail(); }, 1800);
      return;
    }
    if (this.tier !== 'low') {
      // drop to the lightest shaders in place and see whether the broken program is still needed
      F.programs.clear();
      try { this.setQuality('low'); this._warmed = false; } catch (_) { reload(); return; }
      this._hideFail();
      return;
    }
    reload();
  }

  /** legacy flag (pre-tier code asked "is this the low path?") */
  get low() { return this.tier === 'low'; }

  // ------------------------------------------------------------------ quality
  _guessTier() {
    const ua = navigator.userAgent || '';
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
    const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4;
    if (!mobile) return cores <= 2 ? 'medium' : 'high';
    // iOS never reports deviceMemory and under-reports cores, yet every iPhone of the last years runs the medium path
    // well: start there (the governor still drops a tier if it does not hold, and climbs if there is headroom)
    if (/iPhone|iPad|iPod/i.test(ua) || /Macintosh/.test(ua)) return 'medium';
    // Android: start on medium as well (dpr capped at 1.75, the render scale starts low and climbs). Only the very
    // weakest devices start on low; in every case the governor moves the tier in both directions afterwards.
    if (cores <= 2 || mem <= 1) return 'low';
    return 'medium';
  }
  _startScale() { return Math.max(this.T.minScale, Math.round(this.T.maxScale * 0.72 * 20) / 20); }
  /** 'low' | 'medium' | 'high' lock a tier (dynamic resolution still works inside it); 'auto' also lets the tier drop. */
  setQuality(q) {
    if (q !== 'auto' && !TIERS[q]) return this.quality;
    this.quality = q;
    this._setTier(q === 'auto' ? this._guessTier() : q);
    return this.quality;
  }
  _setTier(name) {
    if (!TIERS[name] || name === this.tier) return;
    const old = this.T;
    this.tier = name; this.T = TIERS[name]; this.perf.tier = name;
    if (this._drs) this._drs.cap = null;
    this.scale = this.fixedScale || clamp(this.scale, this.T.minScale, this.T.maxScale);
    const q = this.T.q;
    for (const m of [this.skinMat, this.postMat]) { m.defines.QUALITY = q; m.needsUpdate = true; }
    this.matC.defines.SH_STEPS = this.T.shadow; this.matC.needsUpdate = true;
    if (old.detail !== this.T.detail || old.macro !== this.T.macro) { this._buildBake(); this.bake(); }
    this.detail.texture.anisotropy = this.T.aniso;
    this._applySkinUniforms();
    this._gridKey = '';
    this.resize();
  }
  /** kept for callers that manage resolution themselves: only honoured as a hard lock (URL ?res=) */
  setScale(s) {
    if (!this.fixedScale) return;
    s = clamp(s, 0.3, 1);
    if (Math.abs(s - this.scale) > 0.01) { this.scale = this.fixedScale = s; this._allocScene(); }
  }
  _setScaleInternal(s) {
    s = Math.round(clamp(s, this.T.minScale, this.T.maxScale) * 20) / 20;
    if (Math.abs(s - this.scale) > 0.01) { this.scale = s; this._allocScene(); }
  }
  // Dynamic resolution + tier governor, driven by the measured interval between frames.
  //  - decisions use the MEDIAN (and p75) of a window, so one GC pause / shader compile never costs resolution
  //  - if lowering the resolution does not make frames faster (display capped at 30 Hz by a power saver, or the CPU
  //    is the limit), the resolution is given back and the cap becomes the budget instead of spiralling to the floor
  //  - the probe back-off resets after a stable stretch; in 'auto' the tier can climb as well as drop
  //  - render targets are not reallocated while the player is holding a squeeze (unless frames are really bad)
  _measure() {
    const now = performance.now(), d = this._drs;
    const ms = now - d.last; d.last = now;
    if (this.manual || ms > 1500 || ms <= 0) return;                // tab was hidden / first frame
    if (d.skipN > 0) { d.skipN--; return; }                         // frames right after a realloc / tier change
    d.buf[d.n++] = Math.min(ms, 250); d.t += ms;
    const need = d.boot ? 16 : 30;
    if (d.n < need && d.t < 1500 && d.n < 40) return;               // a decision every 30 frames or 1.5 s
    const a = Array.prototype.slice.call(d.buf, 0, d.n).sort((x, y) => x - y);
    const med = a[a.length >> 1], p75 = a[Math.min(a.length - 1, (a.length * 3) >> 2)];
    d.t = 0; d.n = 0;
    const P = this.perf; P.ms = med; P.p75 = p75; P.fps = 1000 / med; P.scale = this.scale; P.tier = this.tier; P.budget = d.budget;
    if (this.fixedScale) return;
    const pads = this.deform && this.deform.pads, held = !!(pads && pads.depth > 0.004);
    const B = d.budget, slow = med > B * 1.17, fast = med < B * 1.045 && p75 < B * 1.25;
    // the cap went away (power saver off): back to the normal budget
    if (d.budget > 20 && med < 20) { d.budget = 16.7; d.noGain = false; }
    // PHONE SAFETY: frames far below the budget (under ~24 fps and not a 30 Hz cadence) are not something the fine
    // resolution dance should spend ten seconds on. Two such windows in a row: straight to the floor of the scale,
    // and if that was already tried, down a tier (even during a squeeze - this is unplayable anyway).
    const bad = med > Math.max(42, B * 1.3) && this.quality === 'auto';
    d.bad = bad ? (d.bad || 0) + 1 : 0;
    if (d.bad >= 2) {
      d.bad = 0; d.good = 0; d.slow = 0; d.drop = null; d.noGain = false; d.boot = false;
      const i = TIER_ORDER.indexOf(this.tier);
      if (this.scale > this.T.minScale + 0.01) { this._capScale(now, this.T.minScale); this._setScaleInternal(this.T.minScale); d.skipN = 4; d.hold = now + 8000; return; }
      if (i > 0) {
        if (d.climbT && now - d.climbT < 30000) { d.climbFail++; d.ceil = TIER_ORDER[i - 1]; }
        this._setTier(TIER_ORDER[i - 1]); d.skipN = 20; d.tierT = now; d.hold = now + 8000;
        return;
      }
    }
    if (slow) {
      d.good = 0;
      const urgent = med > B * 1.55;
      if (held && !urgent) return;
      d.hold = now + d.backoff * 1000;
      if (d.drop && now - d.drop.t < 6000) {
        // did the last cut(s) buy anything?
        if (med > d.drop.ms * 0.93) {
          if (++d.drop.n >= 2) {
            // no: resolution is not the bottleneck. Give it back; if the frames sit on a 30 Hz cadence, that is the budget now
            this._setScaleInternal(d.drop.scale); d.skipN = 4;
            d.noGain = true; d.noGainT = now;
            if (med > 30 && med < 37 && p75 - a[a.length >> 2] < 4) d.budget = 33.4;
            d.drop = null; d.hold = now + 15000;
            return;
          }
        } else d.drop = null;
      }
      if (d.noGain && now - d.noGainT > 30000) d.noGain = false;
      if (!d.noGain && this.scale > this.T.minScale + 0.01) {
        if (!d.drop) d.drop = { ms: med, scale: this.scale, n: 0, t: now }; else d.drop.t = now;
        // a cut right after a probe upwards: that resolution does not hold. Remember it as a ceiling for a while
        // (the while doubles every time), so the scale settles instead of see-sawing around the limit
        if (d.upT && now - d.upT < 9000) this._capScale(now, d.upFrom);
        this._setScaleInternal(this.scale - (urgent ? 0.15 : 0.08)); d.skipN = 4; d.slow = 0;
      } else if (this.quality === 'auto' && ++d.slow >= (d.noGain ? 5 : 3)) {
        const i = TIER_ORDER.indexOf(this.tier);
        if (i > 0 && !held) {
          if (d.climbT && now - d.climbT < 30000) { d.climbFail++; d.ceil = TIER_ORDER[i - 1]; }      // the tier we just climbed to did not hold
          this._setTier(TIER_ORDER[i - 1]); d.slow = 0; d.skipN = 20; d.tierT = now; d.drop = null; d.noGain = false;
        }
      }
      return;
    }
    d.slow = 0; d.drop = null;
    if (!fast) { d.good = 0; return; }
    d.good++;
    if (d.good >= 12) d.backoff = 4;                                // ~15 s of clean frames: probe eagerly again
    if (held) return;
    if (this.scale < this.T.maxScale - 0.01) {
      if (now < d.hold) return;
      // try a step up (bigger steps while there is obvious headroom); if it does not hold, the next probe waits longer
      const head = med < B * 0.80 || d.boot;
      if (d.cap && now < d.cap.until && this.scale + 0.049 > d.cap.scale) { d.boot = false; return; }      // known not to hold
      d.upT = now; d.upFrom = this.scale;
      this._setScaleInternal(Math.min(this.scale + (head ? 0.10 : 0.05), d.cap && now < d.cap.until ? d.cap.scale : 1)); d.skipN = 4;
      if (!head) d.backoff = Math.min(45, d.backoff * 1.6);
      d.hold = now + (head ? 600 : 1500);
      return;
    }
    d.boot = false;
    // at full resolution with time to spare: 'auto' may move up a tier (once per 20 s, and not past a tier that failed twice)
    // (on a vsync-locked display the interval can never be much shorter than the budget, so "headroom" is either a
    // clearly shorter frame on a fast panel or a long, perfectly clean stretch at full scale; a climb that did not
    // hold makes the next attempt wait 4x longer - it never locks the tier for good, and never loops every 20 s)
    const nextI = TIER_ORDER.indexOf(this.tier) + 1;
    const clean = d.good >= 24 && p75 < B * 1.10 && nextI <= TIER_ORDER.indexOf(this._guessed || 'high');   // (recovery up to the device's own tier)
    // (two climbs that did not hold settle it for this session: every tier change recompiles shaders and re-bakes)
    if (this.quality === 'auto' && d.climbFail < 2 && d.good >= 8 && (med < B * 0.9 || clean) && now - d.tierT > 20000 * Math.pow(4, Math.min(d.climbFail, 4))) {
      const i = TIER_ORDER.indexOf(this.tier);
      const busy = this.matter && ((this.matter.fluid && this.matter.fluid.active) || (this.matter.strands && this.matter.strands.active));
      if (i < TIER_ORDER.length - 1 && !busy) {
        const keep = this.scale;
        this._setTier(TIER_ORDER[i + 1]);
        // the new tier renders more pixels: enter it at a matching pixel count and let the scale climb from there
        this._setScaleInternal(Math.max(this.T.minScale, keep * 0.8));
        d.failed = null; d.skipN = 20; d.tierT = d.climbT = now; d.good = 0;
      }
    }
  }

  _capScale(now, scale) {
    const d = this._drs, n = d.cap ? Math.min(d.cap.n + 1, 4) : 0;
    d.cap = { scale: Math.max(this.T.minScale, Math.round(scale * 20) / 20), until: now + 30000 * Math.pow(2, n), n };
  }

  // ------------------------------------------------------------------ skin presets
  skinPresets() { return Object.keys(SKIN_PRESETS); }
  _resolveSkin(preset, overrides) {
    const s = Object.assign({}, SKIN_DEFAULT);
    const parts = typeof preset === 'string' ? preset.split('+') : [preset];
    for (const part of parts) {
      if (typeof part === 'string') { const o = SKIN_PRESETS[part.trim()]; if (o) Object.assign(s, o); continue; }
      if (!part) continue;
      // object form, e.g. from the game shell: { id, tone:[r,g,b], zone, seed, ...any parameter }
      const o = Object.assign({}, part);
      if (o.id && SKIN_PRESETS[o.id]) Object.assign(s, SKIN_PRESETS[o.id]);
      else if (o.tone) {
        // unknown tone: derive the tone-dependent parameters from its brightness
        const L = 0.3 * o.tone[0] + 0.5 * o.tone[1] + 0.2 * o.tone[2], k = clamp((L - 0.25) / 0.42, 0, 1);
        s.redness = 0.5 + 0.5 * k; s.freckles = 0.25 + 0.75 * k;
        s.hairColor = [0.10 + 0.82 * k, 0.075 + 0.725 * k, 0.06 + 0.60 * k];
      }
      if (typeof o.zone === 'string' && SKIN_PRESETS[o.zone]) Object.assign(s, SKIN_PRESETS[o.zone]);
      for (const k in o) if (k !== 'id' && k !== 'zone' && o[k] !== undefined) s[k] = o[k];
      if (typeof o.zone === 'string') s.zone = o.zone;
    }
    if (overrides) Object.assign(s, overrides);
    s.name = typeof preset === 'string' ? preset : (preset && (preset.name || preset.id)) || 'custom';
    return s;
  }
  /** Switch the skin look at runtime (re-bakes the procedural textures; a few ms). */
  setSkin(preset, overrides) {
    this.skin = this._resolveSkin(preset, overrides);
    if (typeof this.skin.seed === 'number' && isFinite(this.skin.seed)) this._seed.value = (Math.abs(this.skin.seed) % 97) * 1.37 + 0.11;
    this._applySkinUniforms();
    this.bake();
    return this.skin;
  }
  /** Key light: setLight(id, { col:[r,g,b], dir:[x,y,z], uv:bool }). UV light makes sebum / pus fluoresce. */
  setLight(id, def) {
    if (!def) return;
    const sh = this.shared;
    if (def.col) sh.uLightCol.value.set(def.col[0], def.col[1], def.col[2]);
    if (def.dir) sh.uLightDir.value.set(def.dir[0], def.dir[1], def.dir[2]).normalize();
    sh.uUV.value = def.uv ? 1 : 0;
    // per-preset look (exposure, specular level, ambient / fill tint): the raw key colours alone gave a clipped hotspot
    // (candle), a washed-out frame (ring), a flat pink cast (neon) and lilac daylight instead of a Wood's lamp (uv)
    const L = LIGHT_LOOK[id] || (def.uv ? LIGHT_LOOK.uv : LIGHT_LOOK.day);
    sh.uLightCol.value.multiplyScalar(L.key);
    if (L.tint) { sh.uLightCol.value.x *= L.tint[0]; sh.uLightCol.value.y *= L.tint[1]; sh.uLightCol.value.z *= L.tint[2]; }
    sh.uSpecK.value = L.spec; sh.uAmbK.value.set(L.amb[0], L.amb[1], L.amb[2], L.amb[3]);
    // extruded matter (pus / sebum / blood: js/shaders/matter.js) gets its own ambient: the skin's tint partly
    // desaturated and its strength kept in a sane range, or a preset's explicit `mamb` (pale wet matter picks up a
    // coloured fill far more visibly than skin does: raw neon turned pus mint green)
    {
      const a = L.amb, g = (a[0] + a[1] + a[2]) / 3, m = L.mamb;
      if (m) sh.uMatAmbK.value.set(m[0], m[1], m[2], m[3]);
      else sh.uMatAmbK.value.set(g + (a[0] - g) * 0.6, g + (a[1] - g) * 0.6, g + (a[2] - g) * 0.6, clamp(a[3], 0.35, 1.5));
    }
    this.light = id;
    this.fieldDirty = true;
  }
  _applySkinUniforms() {
    const s = this.skin, U = this.skinMat.uniforms;
    U.uSkinTone.value.set(s.tone[0], s.tone[1], s.tone[2]);
    U.uSkinC.value.set(s.melanin, 0.42 * s.redness * (s.zoneRed || 1), s.oil, s.poreTint);
    U.uDetailK.value = 1.15 * s.relief;
    const b = this.bakeMats;
    b.h.uniforms.uSkinA.value.set(s.pore, s.poreDensity, s.furrow, s.micro);
    b.macro.uniforms.uSkinB.value.set(s.freckles * (s.freckleMul || 1), 1.0, s.moles, s.oilBias);
    const hc = s.hairColor;
    for (const m of [this.hair.material, this.hairShadow.material]) m.uniforms.uHair.value.set(hc[0], hc[1], hc[2], s.hairLen);
    this.hair.geometry.instanceCount = Math.max(0, Math.round(this.hairMax * this.T.hair * Math.min(s.hair, 1.4) / 1.4));
    this.hair.visible = this.hairShadow.visible = this.hair.geometry.instanceCount > 0;
  }

  // ------------------------------------------------------------------ baked textures
  _buildBake() {
    const S = this.T.detail, MW = this.T.macro, MH = Math.round(MW * CONFIG.patch.h / CONFIG.patch.w / 16) * 16;
    for (const rt of [this.detailH, this.detail, this.macro]) rt && rt.dispose();
    this.detailH = new THREE.WebGLRenderTarget(S, S, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    this.detail = new THREE.WebGLRenderTarget(S, S, {
      depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: this.T.aniso,
    });
    this.macro = new THREE.WebGLRenderTarget(MW, MH, { depthBuffer: false, wrapS: THREE.MirroredRepeatWrapping, wrapT: THREE.MirroredRepeatWrapping });
    if (!this.bakeMats) {
      this.bakeMats = {
        h: new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: DETAIL_HEIGHT_FRAG, uniforms: { uSeed: this._seed, uSkinA: { value: new THREE.Vector4(1, 0.55, 1, 1) } } }),
        pack: new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: DETAIL_PACK_FRAG, uniforms: { tH: { value: null }, uTexel: { value: new THREE.Vector2() } } }),
        macro: new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: MACRO_FRAG, uniforms: { uSeed: this._seed, uPatch: this.shared.uPatch, uSkinB: { value: new THREE.Vector4(1, 1, 1, 0) } } }),
      };
      // history map (patch space, ping-pong)
      const HW = 384, HH = Math.round(HW * CONFIG.patch.h / CONFIG.patch.w / 16) * 16;
      const ho = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
      this.rtHist = [new THREE.WebGLRenderTarget(HW, HH, ho), new THREE.WebGLRenderTarget(HW, HH, ho)];
      this.histMat = new THREE.ShaderMaterial({
        vertexShader: FS_VERT, fragmentShader: HIST_FRAG,
        uniforms: {
          tPrev: { value: null }, uPatch: this.shared.uPatch, uDt: { value: 0 }, uPress: { value: 0 },
          uPad: { value: [new THREE.Vector4(), new THREE.Vector4()] },
          uMark: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
        },
      });
      this.shared.tHist.value = this.rtHist[0].texture;
    }
    this.bakeMats.pack.uniforms.tH.value = this.detailH.texture;
    this.bakeMats.pack.uniforms.uTexel.value.set(1 / S, 1 / S);
    this.shared.tDetail.value = this.detail.texture;
    this.shared.tMacro.value = this.macro.texture;
  }
  bake() {
    this.pass(this.bakeMats.h, this.detailH);
    this.pass(this.bakeMats.pack, this.detail);
    this.pass(this.bakeMats.macro, this.macro);
    this.fieldDirty = true;
  }
  pass(material, target, scissor) {
    if (target) {
      if (scissor) { target.scissor.set(scissor.x, scissor.y, scissor.w, scissor.h); target.scissorTest = true; }
      else target.scissorTest = false;
    }
    this.fsMesh.material = material;
    this.gl.setRenderTarget(target);
    this.gl.render(this.fsScene, this.fsCam);
  }
  _clearTarget(rt) {
    rt.scissorTest = false;
    this.gl.setRenderTarget(rt);
    this.gl.clear(true, false, false);
  }

  // ------------------------------------------------------------------ field passes
  _buildFieldMaterials() {
    const sh = this.shared, d = this.deform;
    this.padU = {
      uPad: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uDrag: { value: [new THREE.Vector2(), new THREE.Vector2()] },
      uPadDir: { value: new THREE.Vector4(-1, 0, 1, 0) },
      uPadFx: { value: new THREE.Vector4() },
      uImpl: { value: 0 },
    };
    this.matA = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: FS_VERT, fragmentShader: DEFORM_FRAG,
      uniforms: { uWin: sh.uWin, uPatch: sh.uPatch, tPrims: { value: d.texture }, tBins: { value: d.binTexture }, tMacro: sh.tMacro, ...this.padU },
    });
    this.matB = new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: GRAD_FRAG,
      uniforms: { tA0: sh.tA0, uTexel: { value: new THREE.Vector2() }, uWin: sh.uWin },
    });
    this.matC = new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: SHADOW_FRAG, defines: { SH_STEPS: this.T.shadow },
      uniforms: { tA0: sh.tA0, tFluid: sh.tFluid, tCaster: sh.tCaster, uWin: sh.uWin, uLightDir: sh.uLightDir, uFluidH: sh.uFluidH },
    });
  }
  _allocField(aspect) {
    const N = this.T.field;
    const w = Math.max(128, Math.round(Math.sqrt(N * aspect) / 16) * 16), h = Math.max(128, Math.round(N / w / 16) * 16);
    if (this.rtA && this.rtA.width === w && this.rtA.height === h) return;
    for (const rt of [this.rtA, this.rtB, this.rtC, this.rtFluid, this.rtCaster]) rt && rt.dispose();
    const opt = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rtA = new THREE.WebGLMultipleRenderTargets(w, h, 2, opt);
    this.rtB = new THREE.WebGLRenderTarget(w, h, opt);
    this.rtC = new THREE.WebGLRenderTarget(w >> 1, h >> 1, opt);
    this.rtFluid = new THREE.WebGLRenderTarget(w, h, opt);
    this.rtCaster = new THREE.WebGLRenderTarget(w >> 1, h >> 1, opt);
    const sh = this.shared;
    sh.tA0.value = this.rtA.texture[0]; sh.tA1.value = this.rtA.texture[1]; sh.tA2.value = this.rtA.texture[1];
    sh.tB.value = this.rtB.texture; sh.tC.value = this.rtC.texture;
    sh.tFluid.value = this.rtFluid.texture; sh.tCaster.value = this.rtCaster.texture;
    sh.uFluidTexel.value.set(1 / w, 1 / h);
    this.matB.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.fieldW = w; this.fieldH = h;
    this.fieldDirty = true;
  }

  // ------------------------------------------------------------------ skin, fluid layer, hair
  _buildSkin(rng) {
    const sh = this.shared;
    this.skinMat = new THREE.ShaderMaterial({
      vertexShader: SKIN_VERT, fragmentShader: SKIN_FRAG, defines: { QUALITY: this.T.q },
      uniforms: {
        tA0: sh.tA0, tA1: sh.tA1, tB: sh.tB, tC: sh.tC, tMacro: sh.tMacro, tDetail: sh.tDetail, tHist: sh.tHist,
        uWin: sh.uWin, uPatch: sh.uPatch, uTile: sh.uTile, uDetailK: { value: 1.15 },
        uSkinTone: { value: new V3(0.80, 0.57, 0.47) }, uSkinC: { value: new THREE.Vector4(0.85, 0.42, 0.85, 1) },
        uLightDir: sh.uLightDir, uLightCol: sh.uLightCol, uFingerA: sh.uFingerA, uFingerB: sh.uFingerB, uUV: sh.uUV,
        uSpecK: sh.uSpecK, uAmbK: sh.uAmbK,
      },
    });
    this.fluidMat = new THREE.ShaderMaterial({
      vertexShader: FLUID_VERT, fragmentShader: FLUID_FRAG, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        tA0: sh.tA0, tFluid: sh.tFluid, tB: sh.tB, tC: sh.tC, tDetail: sh.tDetail, uWin: sh.uWin,
        uFluidTexel: sh.uFluidTexel, uLightDir: sh.uLightDir, uLightCol: sh.uLightCol, uFluidH: sh.uFluidH,
      },
    });
    this.skinMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.skinMat);
    this.fluidMesh = new THREE.Mesh(this.skinMesh.geometry, this.fluidMat);
    this.skinMesh.frustumCulled = this.fluidMesh.frustumCulled = false;
    this.fluidMesh.renderOrder = 2;
    this.fluidMesh.visible = false;
    // the fluid layer only shades pixels inside the screen rectangle that actually holds fluid
    this._fluidScreen = null;
    this.fluidMesh.onBeforeRender = (r) => {
      const s = this._fluidScreen; if (!s) return;
      const g = r.getContext(); g.enable(g.SCISSOR_TEST); g.scissor(s.x, s.y, s.w, s.h);
    };
    this.fluidMesh.onAfterRender = (r) => { if (this._fluidScreen) { const g = r.getContext(); g.disable(g.SCISSOR_TEST); } };
    this.scene.add(this.skinMesh, this.fluidMesh);

    // vellus hair: instanced ribbons that sit on the displaced skin
    const HN = 3400, SEG = 6;
    this.hairMax = HN;
    const base = new Float32Array((SEG + 1) * 2 * 3), idx = [];
    for (let i = 0; i <= SEG; i++) {
      base.set([i / SEG, -1, 0, i / SEG, 1, 0], i * 6);
      if (i < SEG) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const hg = new THREE.InstancedBufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(base, 3));
    hg.setIndex(idx);
    const roots = new Float32Array(HN * 4), dirs = new Float32Array(HN * 4);
    for (let i = 0; i < HN; i++) {
      const x = rng.range(-7.5, 7.5), y = rng.range(-9.5, 9.5);
      const ang = -Math.PI / 2 + Math.sin(x * 0.4) * 0.5 + Math.cos(y * 0.3 + x * 0.2) * 0.4 + rng.range(-0.35, 0.35);
      roots.set([x, y, rng.range(0.16, 0.50), rng.range(0.22, 0.60)], i * 4);
      dirs.set([Math.cos(ang), Math.sin(ang), rng.range(-0.25, 0.25), rng()], i * 4);
    }
    hg.setAttribute('aRoot', new THREE.InstancedBufferAttribute(roots, 4));
    hg.setAttribute('aDir', new THREE.InstancedBufferAttribute(dirs, 4));
    hg.instanceCount = HN;
    const mk = (shadow) => new THREE.ShaderMaterial({
      vertexShader: HAIR_VERT, fragmentShader: HAIR_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { tA0: sh.tA0, uWin: sh.uWin, uRes: sh.uRes, uPx: sh.uPx, uLightDir: sh.uLightDir, uShadow: { value: shadow }, uHair: { value: new THREE.Vector4(0.92, 0.8, 0.66, 1) } },
    });
    this.hairShadow = new THREE.Mesh(hg, mk(1)); this.hairShadow.renderOrder = 1;
    this.hair = new THREE.Mesh(hg, mk(0)); this.hair.renderOrder = 3;
    this.hair.frustumCulled = this.hairShadow.frustumCulled = false;
    this.scene.add(this.hairShadow, this.hair);
  }
  _buildGrid(aspect) {
    const cells = this.T.grid;
    const nx = Math.max(32, Math.round(Math.sqrt(cells * aspect))), ny = Math.max(32, Math.round(cells / nx));
    const key = nx + 'x' + ny;
    if (this._gridKey === key) return;
    this._gridKey = key;
    const pos = new Float32Array((nx + 1) * (ny + 1) * 3);
    let k = 0;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { pos[k++] = i / nx; pos[k++] = j / ny; pos[k++] = 0; }
    const idx = new Uint32Array(nx * ny * 6); k = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx[k++] = a; idx[k++] = b; idx[k++] = c; idx[k++] = b; idx[k++] = d; idx[k++] = c;
    }
    const g = this.skinMesh.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }

  // ------------------------------------------------------------------ implements (fingertips, extractor, lancet)
  _buildImplements() {
    const sh = this.shared;
    const mk = (kind) => new THREE.ShaderMaterial({
      vertexShader: IMPL_VERT, fragmentShader: IMPL_FRAG,
      uniforms: {
        tA0: sh.tA0, uWin: sh.uWin, uLightDir: sh.uLightDir, uLightCol: sh.uLightCol,
        uKind: { value: kind }, uRadius: { value: 0.4 }, uTint: { value: new V3(0.26, 0.42, 0.74) }, uAxis: { value: new V3(1, 0, 0) },
        uMetal: { value: 0 }, uSpecK: sh.uSpecK, uAmbK: sh.uAmbK,
        uGhost: { value: new THREE.Vector4() }, uGhostUp: { value: 0 },
      },
    });
    // ---- fingertip: a swept, slightly flattened tube (unit = half the finger width; x runs from the tip to the hand)
    const RINGS = 64, SIDES = 30, LEN = 26;
    const pos = [], loc = [], idx = [];
    for (let i = 0; i <= RINGS; i++) {
      const u = i / RINGS;
      const x = LEN * (u * u * 0.72 + u * 0.28);                         // rings are denser near the tip
      let rho = x < 1.0 ? Math.pow(Math.max(0, 1 - Math.pow(1 - x / 1.0, 2)), 0.5) : 1;
      // a fingertip tapers: the tip is about 4/5 of the width at the first joint, the finger widens slowly after it
      const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
      rho *= 0.80 + 0.20 * sm(0.4, 3.6, x);
      rho *= 1 + 0.06 * Math.exp(-Math.pow((x - 3.3) / 0.7, 2)) + 0.09 * Math.exp(-Math.pow((x - 7.4) / 1.1, 2)) + 0.010 * Math.max(0, x - 3.3);
      const lift = 0.018 * x * x * (x > 3.3 ? 0.35 : 0.0);                // faint bend past the first joint
      for (let s = 0; s < SIDES; s++) {
        const a = (s / SIDES) * Math.PI * 2 - Math.PI;                    // 0 = nail side (+z)
        const ca = Math.cos(a), sa = Math.sin(a);
        // nail side is flatter (and dips slightly over the nail bed), the pulp underneath is full and round
        const kz = ca > 0 ? 0.78 - 0.08 * Math.exp(-Math.pow((x - 1.0) / 0.8, 2)) : 0.88 + 0.14 * Math.exp(-Math.pow((x - 1.0) / 0.9, 2));
        pos.push(x, rho * sa * (1 - 0.06 * ca * ca), rho * ca * kz + lift);
        loc.push(x, sa, ca);
      }
    }
    for (let i = 0; i < RINGS; i++) for (let s = 0; s < SIDES; s++) {
      const a = i * SIDES + s, b = i * SIDES + (s + 1) % SIDES, c = a + SIDES, d = b + SIDES;
      idx.push(a, c, b, b, c, d);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    fg.setAttribute('aLocal', new THREE.Float32BufferAttribute(loc, 3));
    fg.setIndex(idx);
    fg.computeVertexNormals();
    // weld the seam normals (first / last side share positions only through the modulo, so nothing to do) and
    // point the degenerate tip ring along -x
    const nor = fg.attributes.normal;
    for (let s = 0; s < SIDES; s++) nor.setXYZ(s, -1, 0, 0);
    this.fingerMat = mk(0);
    this.fingerMat.transparent = true; this.fingerMat.depthWrite = true;          // (alpha is only below 1 inside the ghost zone)
    this.fingers = [new THREE.Mesh(fg, this.fingerMat), new THREE.Mesh(fg, this.fingerMat)];
    for (const f of this.fingers) f.renderOrder = 6;

    // ---- steel tools are assembled from simple lathe pieces: [geometry, matrix, knurl]
    const merge = (parts) => {
      const P = [], N = [], Lc = [], I = []; let base = 0;
      const nm = new THREE.Matrix3(), v = new V3();
      for (const [g, m, knurl] of parts) {
        const gp = g.attributes.position, gn = g.attributes.normal; nm.getNormalMatrix(m);
        for (let i = 0; i < gp.count; i++) {
          v.fromBufferAttribute(gp, i).applyMatrix4(m); P.push(v.x, v.y, v.z);
          Lc.push(v.x, knurl || 0, 0);
          v.fromBufferAttribute(gn, i).applyMatrix3(nm).normalize(); N.push(v.x, v.y, v.z);
        }
        const gi = g.index.array; for (let i = 0; i < gi.length; i++) I.push(gi[i] + base);
        base += gp.count; g.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      out.setAttribute('aLocal', new THREE.Float32BufferAttribute(Lc, 3));
      out.setIndex(I);
      return out;
    };
    const M = (px, py, pz, rx, ry, rz, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new V3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz));
    const rod = (r0, r1, len) => new THREE.CylinderGeometry(r1, r0, len, 20, 1, false);      // along +y, centred
    // extractor: unit loop in the xy plane at the origin, neck + handle rising along +x
    const tilt = 0.50;                                                      // handle elevation above the skin
    const hx = Math.cos(tilt), hz = Math.sin(tilt);
    const along = (d0, len, r0, r1, knurl) => [rod(r0, r1, len), M(1.0 + hx * (d0 + len / 2), 0, 0.05 + hz * (d0 + len / 2), 0, 0, 0).multiply(M(0, 0, 0, 0, -tilt, 0)).multiply(M(0, 0, 0, 0, 0, -Math.PI / 2)), knurl];
    this.extractorGeo = merge([
      [new THREE.TorusGeometry(1, 0.085, 12, 56), M(0, 0, 0, 0, 0, 0, 1, 1, 0.8), 0],
      along(-0.06, 2.6, 0.085, 0.13, 0),
      along(2.5, 0.5, 0.13, 0.30, 0),
      along(3.0, 9.0, 0.30, 0.30, 1),
      along(12.0, 0.6, 0.30, 0.20, 0),
      along(12.6, 8.0, 0.20, 0.20, 0),
    ]);
    // lancet: needle along +x from the point at the origin, bevelled tip, hub and barrel
    const alongX = (d0, len, r0, r1, knurl) => [rod(r0, r1, len), M(d0 + len / 2, 0, 0, 0, 0, -Math.PI / 2), knurl];
    this.lancetGeo = merge([
      alongX(0, 0.9, 0.004, 0.07, 0),
      alongX(0.9, 6.0, 0.07, 0.07, 0),
      alongX(6.9, 0.8, 0.07, 0.34, 0),
      alongX(7.7, 5.0, 0.34, 0.34, 1),
      alongX(12.7, 10.0, 0.30, 0.30, 0),
    ]);
    this.steelMat = mk(1);
    this.extractor = new THREE.Mesh(this.extractorGeo, this.steelMat);
    this.lancet = new THREE.Mesh(this.lancetGeo, this.steelMat);
    for (const m of [...this.fingers, this.extractor, this.lancet]) { m.frustumCulled = false; m.visible = false; m.matrixAutoUpdate = false; this.scene.add(m); }
    this.extractor.layers.enable(1); this.lancet.layers.enable(1);        // thin steel casts real shadows through the caster slab
  }
  /**
   * Choose what is drawn pressing on the skin. kind: 'fingers' | 'bare' | 'extractor' | 'lancet' | 'none' (tool ids
   * such as 'squeeze' / 'loop' are accepted too; unknown ids keep the fingers). params: { color | rgb: [r,g,b],
   * id: glove id ('bare' = no glove), dir: [x, y] handle direction }. A tool can also set deform.pads.visual.
   */
  setImplement(kind, params) {
    const map = { fingers: 'fingers', squeeze: 'fingers', finger: 'fingers', bare: 'bare', extractor: 'extractor', loop: 'extractor', comedone: 'extractor', lancet: 'lancet', needle: 'lancet', none: 'none' };
    this.implement.kind = map[kind] || 'fingers';
    this.implement.lastKind = null;
    if (params) {
      const p = this.implement.params = Object.assign({}, this.implement.params, params);
      if (params.rgb && !params.color) p.color = params.rgb;
      if (params.id !== undefined) this.setGlove(params.id, params.rgb || params.color);
    }
    return this.implement.kind;
  }
  /** Glove worn by the fingertips: id 'bare' = bare skin; rgb = glove colour (display colour, 0..1). */
/** overall colour saturation of the final picture (1 = as shot). Done in the post pass: no CSS filter on the canvas */
  setSaturation(k) { const v = clamp(+k || 1, 0.4, 1.4); if (this.postMat) this.postMat.uniforms.uSat.value = v; this.saturation = v; this.invalidate && this.invalidate(); }
    setGlove(id, rgb) {
    this.implement.glove = { id, rgb: rgb ? [rgb[0], rgb[1], rgb[2]] : null };
  }
  pokeLancet(x, y, seconds = 0.6) { this.implement.poke = { x, y, t: 0, dur: seconds }; }
  // What presses on the skin right now. Priority: pads.visual (explicit, per frame) > who owns the pads > setImplement().
  // A tool that owns the pads (pads._owner) and draws its own steel (owner.mesh) keeps doing so: the renderer then
  // only shapes the dent. The squeeze tool's fingertips are always drawn here (implement.takeover hides the tool's
  // own stand-in meshes); set renderer.implement.takeover = false to leave them to the tool instead.
  _implKind() {
    const P = this.deform.pads, I = this.implement, v = P.visual;
    if (v === 'fingers' || v === 'bare' || v === 'extractor' || v === 'lancet' || v === 'none') { I.selfDrawn = false; return v; }
    const o = P._owner;
    if (o && typeof o.id === 'string') {
      const id = o.id;
      I.selfDrawn = !!(o.mesh || o.meshes);
      if (id === 'squeeze' || id === 'fingers' || id === 'finger') {
        if (I.takeover) { I.ext = o.meshes || null; I.selfDrawn = false; return I.kind === 'bare' ? 'bare' : 'fingers'; }
        return I.selfDrawn ? 'none' : 'fingers';
      }
      if (id === 'extractor' || id === 'loop') { I.loopR = o.rr || 0; return 'extractor'; }
      if (id === 'lancet') return 'lancet';
      return 'none';
    }
    if (o) return I.lastKind || 'none';
    return I.lastKind && (P.depth > 0 || I.alpha > 0) && !P.active ? I.lastKind : I.kind;
  }
  // per-frame: resolve pad state into shader uniforms + mesh transforms. Returns the state vector used for diffing.
  _updateImplement(dt) {
    const I = this.implement, p = this.deform.pads, U = this.padU, D = this.deform;
    const kind = this._implKind();
    const self = I.selfDrawn;                    // the owning tool draws its own steel: only shape the dent
    if (p.active) I.lastKind = kind;
    if (I.takeover && I.ext && (kind === 'fingers' || kind === 'bare')) for (const m of I.ext) m.visible = false;
    const on = p.depth > 0.0005 || p.flush > 0.003;
    const pressing = p.depth > 0.0005 && (p.active || p.depth > 0.004);
    I.alpha += ((pressing ? 1 : 0) - I.alpha) * (1 - Math.exp(-(pressing ? 16 : 11) * dt));
    if (I.alpha < 0.004) I.alpha = 0;
    const st = this._padNow || (this._padNow = new Float64Array(20)); st.fill(0);
    const FA = this.shared.uFingerA.value, FB = this.shared.uFingerB.value;
    FB[0].w = FB[1].w = 0;
    for (const m of this.fingers) m.visible = false;
    this.extractor.visible = this.lancet.visible = false;
    let impl = 0;
    // finger directions: outwards from the other pad, leaning towards the viewer (the player's own hands)
    let ax = p.a.x - p.b.x, ay = p.a.y - p.b.y; const al = Math.hypot(ax, ay);
    if (al > 1e-4) { ax /= al; ay /= al; } else { ax = -1; ay = 0; }
    // The fingers come in from the LOWER corners of the view (the player's own hands), each on its side, so the
    // shafts lie below-left / below-right of the lesion and never across the head or the path of the jet. The
    // direction is never allowed to swing more than ~57 degrees away from "straight out from the other pad": even
    // for a vertical pinch the shaft therefore passes beside the lesion, not over it.
    const dirs = [[ax, ay - 0.5], [-ax, -ay - 0.5]];
    for (let k = 0; k < 2; k++) {
      const ox = k ? -ax : ax, oy = k ? -ay : ay;
      const side = Math.abs(ox) > 0.15 ? Math.sign(ox) : (k ? 1 : -1);
      const ao = Math.atan2(oy, ox); let da = Math.atan2(-0.81, side * 0.58) - ao;
      while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      da = clamp(da, -1.0, 1.0);
      dirs[k] = [Math.cos(ao + da), Math.sin(ao + da)];
    }
    if (p.dirA) dirs[0] = [p.dirA.x, p.dirA.y];
    if (p.dirB) dirs[1] = [p.dirB.x, p.dirB.y];
    for (const d of dirs) { const l = Math.hypot(d[0], d[1]) || 1; d[0] /= l; d[1] /= l; }
    U.uPadDir.value.set(dirs[0][0], dirs[0][1], dirs[1][0], dirs[1][1]);
    // What is DRAWN is decoupled from the raw touch points: the fingertips are slimmer than the logical pads and
    // never close over the lesion's head (their inner edges stop short of it; squeezing harder shows as depth,
    // blanching and bulge instead), so the dome, the stretching head and the pop stay visible between them.
    const VP = this._vp || (this._vp = { a: new THREE.Vector2(), b: new THREE.Vector2(), rad: 0.3, dent: 0.3 });
    VP.a.copy(p.a); VP.b.copy(p.b);
    const fingersNow = kind === 'fingers' || kind === 'bare';
    // fingertips are drawn at "instrument" scale, and on a small portrait screen they are capped in PIXELS (about a
    // fifth of the screen width across) so two of them never crowd the lesion out of the picture
    const ppu = this.pxPerUnit();
    VP.rad = Math.min(clamp(p.r * 0.70, 0.17, 0.40), Math.max(0.06, Math.min(0.088 * Math.min(this.cssW, this.cssH), 50) / ppu));
    VP.dent = fingersNow ? clamp(p.r * 0.80, VP.rad * 1.10, VP.rad * 1.55) : p.r;
    this._ghost = null;
    if (fingersNow && (p.active || p.depth > 0.0005)) {
      const les = p._owner && p._owner.lesion;
      let cx = 0, cy = 0, keep = -1;
      if (les && isFinite(les.x)) {
        const pr = les.prim || null;
        const head = pr ? (pr.pus > 0.05 ? pr.headR * 1.15 : Math.max(pr.holeR * 2.2, les.r * 0.30)) : les.r * 0.4;
        cx = isFinite(les.ox) ? (les.ox + les.x) * 0.5 : les.x; cy = isFinite(les.oy) ? (les.oy + les.y) * 0.5 : les.y;
        keep = Math.max(head, les.r * 0.36) + 0.03 + VP.rad * 0.62;
        this._ghost = [cx, cy, head, les.r];
      } else {
        // no owner lesion published: protect the nearest dome between the pads
        const mxx = (p.a.x + p.b.x) / 2, myy = (p.a.y + p.b.y) / 2; let bd = 1e9, bp = null;
        for (const q of D.prims) { const d = Math.hypot(q.x - mxx, q.y - myy); if (d < q.r * 1.5 + 0.2 && d < bd) { bd = d; bp = q; } }
        if (bp) { cx = bp.x; cy = bp.y; const head = bp.pus > 0.05 ? bp.headR * 1.15 : bp.holeR * 2.2; keep = Math.max(head, bp.r * 0.36) + 0.03 + VP.rad * 0.62; this._ghost = [cx, cy, head, bp.r]; }
      }
      if (keep > 0) for (const q of [VP.a, VP.b]) {
        let vx = q.x - cx, vy = q.y - cy; const vl = Math.hypot(vx, vy);
        if (vl < keep) {
          if (vl < 1e-4) { const sgn = q === VP.a ? 1 : -1; vx = ax * sgn; vy = ay * sgn; } else { vx /= vl; vy /= vl; }
          // (soft limit: the last bit of travel is compressed rather than cut, so the motion never stops dead)
          const k = keep * (1 - 0.12 * (1 - vl / keep));
          q.set(cx + vx * k, cy + vy * k);
        }
      }
    }
    // (a smaller fingertip pressing to the same depth would dig a steep pit: the dent keeps its slope instead)
    const dk = fingersNow ? clamp(VP.dent / Math.max(p.r * 0.8, 1e-3), 0.55, 1) : 1;
    U.uPad.value[0].set(VP.a.x, VP.a.y, on ? VP.dent : 0, p.depth * dk);
    U.uPad.value[1].set(VP.b.x, VP.b.y, on ? VP.dent : 0, p.depth * dk);
    U.uDrag.value[0].set(VP.a.x - p.a0.x, VP.a.y - p.a0.y);
    U.uDrag.value[1].set(VP.b.x - p.b0.x, VP.b.y - p.b0.y);
    if (fingersNow) for (const dv of U.uDrag.value) { const dl = dv.length(), lim = p.r * 1.6; if (dl > lim) dv.multiplyScalar(lim / dl); }
    if (fingersNow) {
      // a pad that ends up further from the middle than where it touched down (the tool keeps pads clear of the head)
      // must not stretch the lesion into a slab: only the inward part of the drag moves the skin
      const mx = (VP.a.x + VP.b.x) / 2, my = (VP.a.y + VP.b.y) / 2;
      const pads2 = [VP.a, VP.b];
      for (let k = 0; k < 2; k++) {
        const dv = U.uDrag.value[k]; let ox = pads2[k].x - mx, oy = pads2[k].y - my; const ol = Math.hypot(ox, oy);
        if (ol < 1e-4) continue; ox /= ol; oy /= ol;
        const out = dv.x * ox + dv.y * oy, lim = 0.12 * VP.rad;
        if (out > lim) { dv.x -= ox * (out - lim); dv.y -= oy * (out - lim); }
      }
    }
    U.uPadFx.value.set(p.bulge, p.blanch, p.flush, p.fold);
    const mx = (p.a.x + p.b.x) / 2, my = (p.a.y + p.b.y) / 2;
    const m4 = this._m4 || (this._m4 = new THREE.Matrix4());
    if (kind === 'extractor') {
      impl = 1;
      const R = I.loopR > 0 && p._owner ? I.loopR : clamp(al * 0.5 * 0.78, 0.10, 1.2);
      U.uPad.value[0].set(mx, my, on ? R : 0, p.depth * 1.15);
      U.uDrag.value[0].set(mx - (p.a0.x + p.b0.x) / 2, my - (p.a0.y + p.b0.y) / 2);
      if (I.alpha > 0.02 && !self) {
        const d = I.params.dir || [0.62, -0.78], dl = Math.hypot(d[0], d[1]) || 1, dx = d[0] / dl, dy = d[1] / dl;
        // rest the loop on the highest skin under the wire, pressed in by about half the dent
        let zr = -1e9;
        for (let i = 0; i < 8; i++) { const a = i * 0.7854; zr = Math.max(zr, D.heightAt(mx + Math.cos(a) * R, my + Math.sin(a) * R)); }
        const z = zr - p.depth * 0.45 + R * 0.10 + (1 - I.alpha) * (0.5 + R);
        m4.set(dx * R, -dy * R, 0, mx, dy * R, dx * R, 0, my, 0, 0, R, z, 0, 0, 0, 1);
        this.extractor.matrix.copy(m4); this.extractor.matrixWorld.copy(m4); this.extractor.visible = true;
        this.steelMat.uniforms.uAxis.value.set(dx, dy, 0.4).normalize();
      }
    } else if (kind === 'lancet' && !I.poke) {
      impl = 2;
      U.uPad.value[0].set(p.a.x, p.a.y, on ? 0.05 : 0, p.depth);
      if (I.alpha > 0.02 && !self) this._placeLancet(p.a.x, p.a.y, -p.depth * 0.8 + (1 - I.alpha) * 0.6);
    } else if ((kind === 'fingers' || kind === 'bare') && I.alpha > 0.02) {
      const gv = I.glove;
      const bare = kind === 'bare' || (gv && gv.id === 'bare');
      // glove colours arrive as bright display colours: bring them down to a plausible nitrile albedo
      // (saturation is pushed a little first: 'pink' must read pink, not mauve, once it is lit)
      let gc = null;
      if (gv && gv.rgb && !bare) {
        const lum = 0.3 * gv.rgb[0] + 0.5 * gv.rgb[1] + 0.2 * gv.rgb[2], sat = 1.75;
        gc = [0, 1, 2].map((i) => clamp(lum + (gv.rgb[i] - lum) * sat, 0, 1) * 0.58 + 0.012);
      }
      const metal = !bare && gv && (gv.id === 'gold' || gv.metal) ? 1 : 0;
      if (metal && gc) { gc[0] *= 0.92; gc[1] *= 0.74; gc[2] *= 0.42; }       // foil: deep base colour, the gold is in the reflections
      const mat = this.fingerMat, tint = bare ? (I.params.skin || [0.70, 0.455, 0.36]) : (gc || I.params.color || [0.16, 0.30, 0.52]);
      mat.uniforms.uKind.value = bare ? 2 : 0;
      mat.uniforms.uMetal.value = metal;
      mat.uniforms.uTint.value.set(tint[0], tint[1], tint[2]);
      const rad = VP.rad, elev = 0.36, ce = Math.cos(elev), se = Math.sin(elev);
      mat.uniforms.uRadius.value = rad;
      // whatever part of a finger would still cover the head (or the first stretch of the jet above it) is ghosted
      const GU = mat.uniforms.uGhost.value, gh = this._ghost;
      if (gh) {
        const v = this._v || (this._v = new V3()), W = this.rtScene.width, H = this.rtScene.height, k = ppu * W / this.cssW;
        v.set(gh[0], gh[1], D.heightAt(gh[0], gh[1])).project(this.camera);
        const r0 = (Math.max(gh[2], gh[3] * 0.30) + 0.02) * k;
        GU.set((v.x * 0.5 + 0.5) * W, (v.y * 0.5 + 0.5) * H, r0, r0 + rad * 1.1 * k);
        mat.uniforms.uGhostUp.value = gh[3] * 2.2 * k;
      } else GU.set(0, 0, 0, 0);
      const pads = [VP.a, VP.b];
      for (let k = 0; k < 2; k++) {
        const q = pads[k], dx = dirs[k][0], dy = dirs[k][1];
        const X = [dx * ce, dy * ce, se], Z = [-dx * se, -dy * se, ce];
        const Y = [Z[1] * X[2] - Z[2] * X[1], Z[2] * X[0] - Z[0] * X[2], Z[0] * X[1] - Z[1] * X[0]];
        const away = (1 - I.alpha);
        const cz = D.heightAt(q.x, q.y) - p.depth * dk;
        // axis point above the middle of the contact patch sits ~0.55 radii in from the tip
        const ox = q.x - X[0] * 0.55 * rad + Z[0] * 0.66 * rad + X[0] * away * rad * 3.0 + Z[0] * away * rad * 2.0;
        const oy = q.y - X[1] * 0.55 * rad + Z[1] * 0.66 * rad + X[1] * away * rad * 3.0 + Z[1] * away * rad * 2.0;
        const oz = cz - X[2] * 0.55 * rad + Z[2] * 0.66 * rad + X[2] * away * rad * 3.0 + Z[2] * away * rad * 2.0;
        m4.set(X[0] * rad, Y[0] * rad, Z[0] * rad, ox, X[1] * rad, Y[1] * rad, Z[1] * rad, oy, X[2] * rad, Y[2] * rad, Z[2] * rad, oz, 0, 0, 0, 1);
        const f = this.fingers[k];
        f.matrix.copy(m4); f.matrixWorld.copy(m4); f.visible = true;
        FA[k].set(ox + X[0] * 0.9 * rad, oy + X[1] * 0.9 * rad, oz + X[2] * 0.9 * rad, rad * 0.86);
        FB[k].set(ox + X[0] * 12 * rad, oy + X[1] * 12 * rad, oz + X[2] * 12 * rad, I.alpha);
      }
    }
    // scripted prick (lancet tool taps)
    if (I.poke) {
      const k = I.poke; k.t += dt / k.dur;
      if (k.t >= 1) I.poke = null;
      else {
        const t = k.t;
        const inn = t < 0.38 ? 1 - Math.pow(t / 0.38, 2) : t < 0.52 ? 0 : Math.pow((t - 0.52) / 0.48, 1.5);   // 1 = away, 0 = in
        const stab = t > 0.30 && t < 0.60 ? Math.sin((t - 0.30) / 0.30 * Math.PI) : 0;
        if (impl === 0 && !on) {
          impl = 2;
          U.uPad.value[0].set(k.x, k.y, 0.06, 0.035 * stab);
          U.uPadFx.value.set(0, 0.5 * stab, 0, 0);
          st[18] = stab + 0.001;
        }
        this._placeLancet(k.x, k.y, inn * 1.1 - 0.05 * stab);
      }
    }
    U.uImpl.value = impl;
    // state vector for change detection
    st[0] = VP.a.x; st[1] = VP.a.y; st[2] = VP.b.x; st[3] = VP.b.y; st[4] = p.a0.x; st[5] = p.a0.y; st[6] = p.b0.x; st[7] = p.b0.y;
    st[8] = on ? Math.max(p.r, VP.dent) : 0; st[9] = p.depth; st[10] = p.bulge; st[11] = p.blanch; st[12] = p.flush; st[13] = p.fold; st[14] = impl;
    st[15] = dirs[0][0]; st[16] = dirs[0][1]; st[17] = dirs[1][0];
    if (!on && !st[18]) { st.fill(0); }
    I.on = on;
    return st;
  }
  _placeLancet(x, y, back) {
    // needle axis rises towards the lower right of the view
    const ax = [0.36, -0.52, 0.775], l = Math.hypot(...ax); ax[0] /= l; ax[1] /= l; ax[2] /= l;
    const Zv = [-ax[0] * ax[2], -ax[1] * ax[2], 1 - ax[2] * ax[2]]; const zl = Math.hypot(...Zv); Zv[0] /= zl; Zv[1] /= zl; Zv[2] /= zl;
    const Yv = [Zv[1] * ax[2] - Zv[2] * ax[1], Zv[2] * ax[0] - Zv[0] * ax[2], Zv[0] * ax[1] - Zv[1] * ax[0]];
    const s = 0.11;
    const z = this.deform.heightAt(x, y);
    const m4 = this._m4 || (this._m4 = new THREE.Matrix4());
    m4.set(ax[0] * s, Yv[0] * s, Zv[0] * s, x + ax[0] * back, ax[1] * s, Yv[1] * s, Zv[1] * s, y + ax[1] * back, ax[2] * s, Yv[2] * s, Zv[2] * s, z + ax[2] * back, 0, 0, 0, 1);
    this.lancet.matrix.copy(m4); this.lancet.matrixWorld.copy(m4); this.lancet.visible = true;
    this.steelMat.uniforms.uAxis.value.set(ax[0], ax[1], ax[2]);
  }

  // ------------------------------------------------------------------ post
  _pickSceneFormat() {
    // R11G11B10F: half the bandwidth of RGBA16F, no alpha needed. Probe once, fall back to RGBA16F.
    const g = this.gl.getContext();
    try {
      if (!this.gl.extensions.has('EXT_color_buffer_float')) return null;
      const tex = g.createTexture(); g.bindTexture(g.TEXTURE_2D, tex);
      g.texImage2D(g.TEXTURE_2D, 0, g.R11F_G11F_B10F, 4, 4, 0, g.RGB, g.HALF_FLOAT, null);
      const fb = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, fb);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
      const ok = g.checkFramebufferStatus(g.FRAMEBUFFER) === g.FRAMEBUFFER_COMPLETE && g.getError() === g.NO_ERROR;
      g.bindFramebuffer(g.FRAMEBUFFER, null); g.bindTexture(g.TEXTURE_2D, null);
      g.deleteFramebuffer(fb); g.deleteTexture(tex);
      this.gl.resetState();
      return ok ? 'R11F_G11F_B10F' : null;
    } catch (_) { try { this.gl.resetState(); } catch (_e) { /* ignore */ } return null; }
  }
  _colorTarget(w, h, depth) {
    const opt = { type: THREE.HalfFloatType, depthBuffer: depth, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    // (three r160 has no RGBFormat constant; its format conversion falls back to gl[name], so 'RGB' selects gl.RGB)
    if (this._sceneFormat) { opt.format = THREE.RGBFormat !== undefined ? THREE.RGBFormat : 'RGB'; opt.internalFormat = this._sceneFormat; }
    return new THREE.WebGLRenderTarget(w, h, opt);
  }
  _buildPost() {
    this.postMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: POST_FRAG, depthTest: false, depthWrite: false, defines: { QUALITY: this.T.q },
      uniforms: {
        tScene: { value: null }, tBlur1: { value: null }, tBlur2: { value: null }, tBlur3: { value: null },
        uRes: { value: new THREE.Vector2(1, 1) }, uSceneTexel: { value: new THREE.Vector2() }, uTime: { value: 0 }, uEdgeAA: { value: 1 },
        uDof: { value: 1 }, uFlash: { value: 0 }, uCA: { value: 0 }, uDropN: { value: 0 }, uFocusY: { value: 0.52 }, uFocusW: { value: 0.10 }, uSat: { value: 1 },
        uDrops: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
        uDropTint: { value: Array.from({ length: 8 }, () => new V3(1, 0.9, 0.5)) },
      },
    });
    this.downMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: DOWN_FRAG, depthTest: false, depthWrite: false,
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uSpread: { value: 1 } },
    });
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.T.dpr);
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    this.cssW = w; this.cssH = h; this.dpr = dpr; this._rawDpr = window.devicePixelRatio || 1;
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._allocScene();
    this._allocField(w / h);
    this._buildGrid(w / h);
    this.postMat.uniforms.uRes.value.set(w * dpr, h * dpr);
    const t = Math.tan(THREE.MathUtils.degToRad(CONFIG.fov / 2));
    this.maxDist = Math.min(CONFIG.patch.h / (2 * t), (CONFIG.patch.w * 1.15) / (2 * t * this.camera.aspect));
    this.minDist = 2.6;
    this.fieldDirty = true;
  }
  _allocScene() {
    const w = Math.max(16, Math.round(this.cssW * this.dpr * this.scale)), h = Math.max(16, Math.round(this.cssH * this.dpr * this.scale));
    if (this.rtScene && this.rtScene.width === w && this.rtScene.height === h) return;
    for (const rt of [this.rtScene, ...(this.rtBlur || [])]) rt && rt.dispose();
    this.rtScene = this._colorTarget(w, h, true);
    this.rtBlur = [2, 4, 8].map((d) => this._colorTarget(Math.max(4, Math.ceil(w / d)), Math.max(4, Math.ceil(h / d)), false));
    const U = this.postMat.uniforms;
    U.tScene.value = this.rtScene.texture;
    U.tBlur1.value = this.rtBlur[0].texture; U.tBlur2.value = this.rtBlur[1].texture; U.tBlur3.value = this.rtBlur[2].texture;
    U.uSceneTexel.value.set(1 / w, 1 / h);
    U.uEdgeAA.value = this.dpr * this.scale >= 1.95 ? 0 : 1;      // super-sampled already: skip the 6 extra fetches
    this.shared.uRes.value.set(w, h);
  }

  // ------------------------------------------------------------------ camera
  viewHeight() { return 2 * this.cam.dist * Math.tan(THREE.MathUtils.degToRad(CONFIG.fov / 2)); }
  pxPerUnit() { return this.cssH / this.viewHeight(); }
  clampCam() {
    const c = this.cam;
    c.dist = clamp(c.dist, this.minDist, this.maxDist);
    const vh = this.viewHeight(), vw = vh * this.camera.aspect;
    const lx = Math.max(0, CONFIG.patch.w / 2 - vw * 0.42), ly = Math.max(0, CONFIG.patch.h / 2 - vh * 0.42);
    c.x = clamp(c.x, -lx, lx); c.y = clamp(c.y, -ly, ly);
  }
  updateCamera() {
    const c = this.cam, cam = this.camera;
    const tx = c.x + c.shakeX, ty = c.y + c.shakeY, tz = baseHeight(c.x, c.y);
    const d = c.dist * (1 - 0.07 * c.punch);
    cam.position.set(tx, ty - Math.sin(CONFIG.camTilt) * d, tz + Math.cos(CONFIG.camTilt) * d);
    cam.lookAt(tx, ty, tz);
    cam.updateMatrixWorld();
    this.shared.uPx.value = this.pxPerUnit() * this.dpr * this.scale;
    // visible footprint on the z = tz plane, padded so displaced geometry never shows an edge
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    const v = this._v || (this._v = new V3());
    for (const [nx, ny] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      v.set(nx, ny, 0.5).unproject(cam).sub(cam.position);
      const t = (tz - 0.25 - cam.position.z) / v.z;
      const px = cam.position.x + v.x * t, py = cam.position.y + v.y * t;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    const mx = (x1 - x0) * 0.10 + 0.25, my = (y1 - y0) * 0.10 + 0.25;
    this.view.set(x0 - mx, y0 - my, x1 - x0 + 2 * mx, y1 - y0 + 2 * my);
  }
  // The field window follows the view with hysteresis: loose while the camera moves, tight once it rests.
  _fitWindow() {
    const V = this.view, W = this.win, c = this.cam;
    const key = c.x + ',' + c.y + ',' + c.dist + ',' + c.shakeX + ',' + c.shakeY + ',' + c.punch + ',' + this.cssW + 'x' + this.cssH;
    if (key === this._camKey) this._still++; else { this._still = 0; this._camKey = key; }
    const eps = 1e-4;
    const inside = V.x >= W.x - eps && V.y >= W.y - eps && V.x + V.z <= W.x + W.z + eps && V.y + V.w <= W.y + W.w + eps;
    const ratio = (W.z * W.w) / (V.z * V.w);
    let m = -1;
    if (this.manual) { if (!inside || ratio > 1.02) m = 0; }
    else if (!inside || ratio > 2.4) m = this._still >= 2 ? 0.02 : 0.15;
    // (zoomed well into an old window: the field texels are getting coarse under the lesion being squeezed)
    else if (ratio > 1.8) m = 0.07;
    else if (this._still === 10 && ratio > 1.12 && !this.implement.on) m = 0.02;
    if (m < 0) return false;
    W.set(V.x - V.z * m, V.y - V.w * m, V.z * (1 + 2 * m), V.w * (1 + 2 * m));
    return true;
  }
  // CSS pixel -> world point on the skin
  screenToWorld(cx, cy) {
    const cam = this.camera;
    const v = new V3((cx / this.cssW) * 2 - 1, -(cy / this.cssH) * 2 + 1, 0.5).unproject(cam).sub(cam.position);
    let z = baseHeight(this.cam.x, this.cam.y), x = 0, y = 0;
    for (let i = 0; i < 3; i++) {
      const t = (z - cam.position.z) / v.z;
      x = cam.position.x + v.x * t; y = cam.position.y + v.y * t;
      z = this.deform.heightAt(x, y);
    }
    return { x, y, z };
  }
  worldToScreen(x, y, z) {
    if (z === undefined) z = this.deform.heightAt(x, y);
    const v = new V3(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.cssW, y: (-v.y * 0.5 + 0.5) * this.cssH, z: v.z };
  }

  // ------------------------------------------------------------------ dirty tracking
  /** Force a refresh of the field textures (the whole window without arguments). */
  invalidate(x0, y0, x1, y1) {
    if (x0 === undefined) { this.fieldDirty = true; this._wake = Math.max(this._wake || 0, 2); }
    else if (y0 === undefined) this._wake = Math.max(this._wake || 0, x0);        // invalidate(frames): just redraw
    else growRect(this._dirty.extra, x0, y0, x1, y1);
  }
  /** Leave a persistent red mark (post-extraction) at a world position. */
  addMark(x, y, r = 0.3, strength = 0.9) {
    if (!isFinite(x) || !isFinite(y)) return;
    const m = this._hist.marks; if (m.length >= 8) m.shift();
    m.push([x, y, r, strength]);
    this._hist.lastMark = this.time;
  }
  // fluid splats: diff the instance buffers against last frame's copy (iPos = x, y, radius, amount; optional
  // iStr = stretch vector, iMix / iKind = composition whose first two channels change the look immediately)
  _fluidDirty(rect) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, any = false, aged = false;
    for (const mesh of this.splatScene.children) {
      const g = mesh.geometry, A = g && g.attributes, at = A && A.iPos;
      if (!at) { this._unknownSplat = true; continue; }
      const str = A.iStr, mix = A.iMix || A.iKind;
      const a = at.array, n = Math.min(g.instanceCount === Infinity ? at.count : g.instanceCount, at.count);
      let s = this._fluidSnap.get(mesh);
      if (!s) { s = { a: new Float32Array(a.length), m: new Float32Array(at.count * 4), n: 0, v: -1, box: null }; this._fluidSnap.set(mesh, s); }
      const ver = at.version + (str ? str.version : 0) * 7 + (mix ? mix.version : 0) * 13;
      if (ver !== s.v || n !== s.n) {
        s.v = ver;
        const o = s.a, om = s.m, sa = str && str.array, ma = mix && mix.array, mi = mix ? mix.itemSize : 0, m = Math.max(n, s.n);
        let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
        for (let i = 0; i < m; i++) {
          const k = i * 4, inNew = i < n, inOld = i < s.n;
          let e = 0, sx = 0, sy = 0, m0 = 0, m1 = 0, m2 = 0;
          if (inNew) {
            if (sa) { sx = sa[i * 2]; sy = sa[i * 2 + 1]; }
            e = a[k + 2] * 2.7 * (1 + Math.hypot(sx, sy));
            if (ma) { m0 = ma[i * mi]; m1 = ma[i * mi + 1]; m2 = ma[i * mi + 2]; }
            if (a[k] - e < bx0) bx0 = a[k] - e; if (a[k] + e > bx1) bx1 = a[k] + e; if (a[k + 1] - e < by0) by0 = a[k + 1] - e; if (a[k + 1] + e > by1) by1 = a[k + 1] + e;
          }
          if (inNew && inOld && a[k] === o[k] && a[k + 1] === o[k + 1] && a[k + 3] === o[k + 3] && e === om[k + 3] && m0 === om[k] && m1 === om[k + 1]) {
            if (m2 !== om[k + 2]) aged = true;                        // only the slow dryness channel moved
            continue;
          }
          if (inOld) { const eo = om[k + 3]; growRect(rect, o[k] - eo, o[k + 1] - eo, o[k] + eo, o[k + 1] + eo); }
          if (inNew) { growRect(rect, a[k] - e, a[k + 1] - e, a[k] + e, a[k + 1] + e); o[k] = a[k]; o[k + 1] = a[k + 1]; o[k + 2] = a[k + 2]; o[k + 3] = a[k + 3]; om[k] = m0; om[k + 1] = m1; om[k + 2] = m2; om[k + 3] = e; }
          any = true;
        }
        s.n = n;
        s.box = bx1 > bx0 ? [bx0, by0, bx1, by1] : null;
      }
      if (s.box) { if (s.box[0] < x0) x0 = s.box[0]; if (s.box[1] < y0) y0 = s.box[1]; if (s.box[2] > x1) x1 = s.box[2]; if (s.box[3] > y1) y1 = s.box[3]; }
    }
    this._fluidBounds = x1 > x0 ? { x0, y0, x1, y1 } : null;
    // slow drying only changes the age channel: refresh that about once a second
    if (aged) this._fluidAged = true;
    if (!any && this._fluidAged && this._fluidBounds && this.time - (this._fluidAgeT || 0) > 1.0) {
      unionRect(rect, this._fluidBounds); any = true;
      for (const mesh of this.splatScene.children) { const s = this._fluidSnap.get(mesh), A = mesh.geometry.attributes, mix = A.iMix || A.iKind; if (s && mix) for (let i = 0; i < s.n; i++) s.m[i * 4 + 2] = mix.array[i * mix.itemSize + 2]; }
    }
    if (any) { this._fluidAgeT = this.time; this._fluidAged = false; }
    return any;
  }
  // shadow casters (layer 1): diff buffer versions / matrices, track world bounds. Returns shadow reach.
  _casterDirty(rect) {
    const snap = this._casterSnap, seen = this._seen || (this._seen = new Set());
    seen.clear();
    let reach = 0;
    const kids = this.scene.children;
    for (let i = 0; i < kids.length; i++) {
      const o = kids[i];
      if (!(o.layers.mask & 2) || !o.isMesh) continue;
      let s = snap.get(o);
      if (!s) { s = { key: '', box: null, vis: false }; snap.set(o, s); }
      seen.add(o);
      const g = o.geometry;
      let key, vis = o.visible;
      if (o.isInstancedMesh) { key = o.instanceMatrix.version + ':' + o.count; vis = vis && o.count > 0; }
      else { const e = o.matrixWorld.elements; key = g.attributes.position.version + ':' + g.drawRange.count + ':' + e[12] + ',' + e[13] + ',' + e[14] + ',' + e[0] + ',' + e[5]; if (g.drawRange.count === 0) vis = false; }
      if (key === s.key && vis === s.vis) continue;
      if (s.vis && s.box) { growRect(rect, s.box[0], s.box[1], s.box[2], s.box[3]); reach = Math.max(reach, s.box[4]); }
      s.key = key; s.vis = vis;
      if (vis) {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
        if (o.isInstancedMesh) {
          const a = o.instanceMatrix.array;
          for (let j = 0; j < o.count; j++) {
            const k = j * 16, r = Math.max(Math.hypot(a[k], a[k + 1], a[k + 2]), Math.hypot(a[k + 4], a[k + 5], a[k + 6]), Math.hypot(a[k + 8], a[k + 9], a[k + 10])) * 1.05;
            const x = a[k + 12], y = a[k + 13], z = a[k + 14];
            if (x - r < x0) x0 = x - r; if (x + r > x1) x1 = x + r; if (y - r < y0) y0 = y - r; if (y + r > y1) y1 = y + r; if (z - r < z0) z0 = z - r; if (z + r > z1) z1 = z + r;
          }
        } else {
          const a = g.attributes.position.array, e = o.matrixWorld.elements;
          const ident = e[0] === 1 && e[5] === 1 && e[10] === 1 && e[12] === 0 && e[13] === 0 && e[14] === 0 && e[1] === 0 && e[4] === 0;
          for (let k = 0; k < a.length; k += 3) {
            let x = a[k], y = a[k + 1], z = a[k + 2];
            if (x === 0 && y === 0 && z === 0) continue;               // unused slot of a dynamic buffer
            if (!ident) { const X = e[0] * x + e[4] * y + e[8] * z + e[12], Y = e[1] * x + e[5] * y + e[9] * z + e[13]; z = e[2] * x + e[6] * y + e[10] * z + e[14]; x = X; y = Y; }
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
          }
        }
        if (x1 >= x0) {
          const pad = 0.03;
          const rc = clamp((z1 - z0) + 0.35, 0.3, 1.5);                 // taller things throw longer shadows
          s.box = [x0 - pad, y0 - pad, x1 + pad, y1 + pad, rc];
          growRect(rect, s.box[0], s.box[1], s.box[2], s.box[3]); reach = Math.max(reach, rc);
        } else s.box = null;
      } else s.box = null;
    }
    if (snap.size > seen.size) for (const [o, s] of snap) if (!seen.has(o)) {
      if (s.vis && s.box) { growRect(rect, s.box[0], s.box[1], s.box[2], s.box[3]); reach = Math.max(reach, s.box[4]); }
      snap.delete(o);
    }
    return reach;
  }
  // world rect -> texel rect of a w x h target fitted to the window (null when empty)
  _texRect(r, w, h, pad) {
    const W = this.win;
    const x0 = Math.max(0, Math.floor((r.x0 - W.x) / W.z * w) - pad), x1 = Math.min(w, Math.ceil((r.x1 - W.x) / W.z * w) + pad);
    const y0 = Math.max(0, Math.floor((r.y0 - W.y) / W.w * h) - pad), y1 = Math.min(h, Math.ceil((r.y1 - W.y) / W.w * h) + pad);
    if (x1 <= x0 || y1 <= y0) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  _updateField(dtImpl) {
    const gl = this.gl, d = this.deform;
    const refit = this._fitWindow();
    const rA = emptyRect(), rF = emptyRect(), rK = emptyRect();
    // ---- what changed?
    d.collectDirty(rA);
    const st = this._updateImplement(dtImpl), prev = this._padState;
    let padChanged = false;
    for (let i = 0; i < st.length; i++) if (st[i] !== prev[i]) { padChanged = true; break; }
    let slack = 0;
    const padRect = (s, r) => {
      if (!(s[8] > 0) && !s[18]) return;
      if (s[18] && !(s[8] > 0)) { const U = this.padU.uPad.value[0]; growRect(r, U.x - 0.3, U.y - 0.3, U.x + 0.3, U.y + 0.3); return; }
      const rr = s[8] * 3.0 + 0.05 + Math.max(Math.hypot(s[0] - s[4], s[1] - s[5]), Math.hypot(s[2] - s[6], s[3] - s[7]));
      growRect(r, Math.min(s[0], s[2]) - rr, Math.min(s[1], s[3]) - rr, Math.max(s[0], s[2]) + rr, Math.max(s[1], s[3]) + rr);
    };
    if (padChanged) { padRect(prev, rA); padRect(st, rA); prev.set(st); }
    if (st[8] > 0) slack = Math.max(Math.hypot(st[0] - st[4], st[1] - st[5]), Math.hypot(st[2] - st[6], st[3] - st[7])) + 0.02;
    this._fluidDirty(rF);
    const reachK = this._casterDirty(rK);
    unionRect(rA, this._dirty.extra); this._dirty.extra = emptyRect();
    const full = refit || this.fieldDirty || this._unknownSplat;
    this.fieldDirty = false;
    if (!full && isEmpty(rA) && isEmpty(rF) && isEmpty(rK)) return;

    const fw = this.fieldW, fh = this.fieldH, cw = this.rtC.width, ch = this.rtC.height;
    let sA = null, sB = null, sF = null, sK = null, sC = null;
    if (!full) {
      if (!isEmpty(rA)) { sA = this._texRect(rA, fw, fh, 1); sB = this._texRect(rA, fw, fh, 5); }
      if (!isEmpty(rF)) sF = this._texRect(rF, fw, fh, 1);
      if (!isEmpty(rK)) sK = this._texRect(rK, cw, ch, 1);
      // shadows: everything the dirty occluders can reach, marching against the light
      const L = this.shared.uLightDir.value, ll = Math.hypot(L.x, L.y) || 1, lx = L.x / ll, ly = L.y / ll;
      const rC = emptyRect();
      const ext = (r, reach) => { if (!isEmpty(r)) growRect(rC, r.x0 - Math.max(0, lx * reach) - 0.02, r.y0 - Math.max(0, ly * reach) - 0.02, r.x1 + Math.max(0, -lx * reach) + 0.02, r.y1 + Math.max(0, -ly * reach) + 0.02); };
      ext(rA, 0.45); ext(rF, 0.30); ext(rK, reachK);
      sC = this._texRect(rC, cw, ch, 1);
      this.perf.fieldPartial++;
    } else this.perf.fieldFull++;
    let px = 0;
    // ---- A: deformation (+ B: its gradient)
    if (full || sA) {
      d.upload(this.win, slack);
      this.pass(this.matA, this.rtA, sA);
      px += sA ? sA.w * sA.h : fw * fh;
    }
    // ---- fluid density
    if (full || sF) {
      const rt = this.rtFluid;
      if (sF) { rt.scissor.set(sF.x, sF.y, sF.w, sF.h); rt.scissorTest = true; } else rt.scissorTest = false;
      gl.setRenderTarget(rt);
      gl.render(this.splatScene, this.fsCam);
    }
    // ---- floating matter slab, seen from straight above
    if (full || sK) {
      const w = this.win, cc = this.casterCam, rt = this.rtCaster;
      cc.left = -w.z / 2; cc.right = w.z / 2; cc.top = w.w / 2; cc.bottom = -w.w / 2;
      cc.position.set(w.x + w.z / 2, w.y + w.w / 2, 50); cc.up.set(0, 1, 0); cc.lookAt(w.x + w.z / 2, w.y + w.w / 2, 0);
      cc.updateProjectionMatrix(); cc.updateMatrixWorld();
      if (sK) { rt.scissor.set(sK.x, sK.y, sK.w, sK.h); rt.scissorTest = true; } else rt.scissorTest = false;
      this.scene.overrideMaterial = this.casterMat;
      gl.setRenderTarget(rt);
      gl.render(this.scene, cc);
      this.scene.overrideMaterial = null;
    }
    if (full || sB) this.pass(this.matB, this.rtB, sB);
    if (full || sC) { this.pass(this.matC, this.rtC, sC); px += (sC ? sC.w * sC.h : cw * ch) * 4; }
    this.perf.fieldPx = px;
    this._unknownSplat = false;
  }

  // persistent erythema / marks, ticked a few times a second
  _tickHist() {
    const H = this._hist, p = this.deform.pads, t = this.time;
    const pressing = p.depth > 0.004;
    if (pressing) H.lastPress = t;
    // open wounds published by lesions keep their mark fresh
    if (t - (H.scanT || -1) > 0.5) {
      H.scanT = t;
      const ps = this.deform.prims; let n = 0;
      for (let i = 0; i < ps.length && n < 3; i++) { const q = ps[i]; if (q.wound > 0.25 && H.marks.length < 8) { H.marks.push([q.x, q.y, Math.max(q.holeR * 2.2, q.r * 0.45), 0.55 + 0.4 * Math.min(1, q.wound)]); H.lastMark = t; n++; } }
    }
    const active = t - H.lastPress < 45, marked = t - H.lastMark < 900;
    const step = active || H.marks.length ? 0.12 : marked ? 1.0 : Infinity;
    if (H.t < 0 || H.t > t) { H.t = t; return; }
    const dt = t - H.t;
    if (dt < step) return;
    H.t = t;
    const U = this.histMat.uniforms;
    U.uDt.value = Math.min(dt, 5);
    U.uPress.value = pressing ? clamp(0.25 + p.blanch * 0.85, 0, 1) : 0;
    U.uPad.value[0].set(p.a.x, p.a.y, Math.max(p.r, 0.05), 1);
    U.uPad.value[1].set(p.b.x, p.b.y, Math.max(p.r, 0.05), 1);
    for (let i = 0; i < 8; i++) { const m = H.marks[i]; if (m) U.uMark.value[i].set(m[0], m[1], m[2], m[3]); else U.uMark.value[i].set(0, 0, 1, 0); }
    H.marks.length = 0;
    const src = this.rtHist[H.cur], dst = this.rtHist[1 - H.cur];
    U.tPrev.value = src.texture;
    this.pass(this.histMat, dst);
    H.cur = 1 - H.cur;
    this.shared.tHist.value = dst.texture;
  }
  resetSkin() { this.resetSkinState(); }
  /** Wipe pressure history and marks (new patient / level). */
  resetSkinState() {
    for (const rt of this.rtHist) this._clearTarget(rt);
    this._hist.marks.length = 0; this._hist.lastPress = this._hist.lastMark = -1e9;
  }

  // ------------------------------------------------------------------ warm-up / idle
  /** Compile every shader program before it is first needed (pus tubes, droplets, fluid surface, tools, caster
   *  override, splats) and push one 16x16 frame through them, so the first burst does not hitch on a link. */
  prewarm() {
    const gl = this.gl;
    try {
      const rt = this._warmRT || (this._warmRT = new THREE.WebGLRenderTarget(16, 16, { depthBuffer: true }));
      const saved = [];
      const wake = (root) => root.traverse((o) => {
        if (!o.isMesh && !o.isPoints && !o.isLine) { if (!o.visible) { saved.push([o, 'visible', false]); o.visible = true; } return; }
        const g = o.geometry;
        if (!o.visible) { saved.push([o, 'visible', false]); o.visible = true; }
        if (o.isInstancedMesh && o.count < 1) { saved.push([o, 'count', o.count]); o.count = 1; }
        if (g && g.isInstancedBufferGeometry && !(g.instanceCount >= 1)) { saved.push([g, 'instanceCount', g.instanceCount]); g.instanceCount = 1; }
        if (g && g.drawRange && g.drawRange.count === 0) { saved.push([g.drawRange, 'count', 0]); g.drawRange.count = 3; }
      });
      wake(this.scene);
      if (this.splatScene) wake(this.splatScene);
      if (gl.compile) { gl.compile(this.scene, this.camera); if (this.splatScene) gl.compile(this.splatScene, this.casterCam); }
      const prev = gl.getRenderTarget();
      gl.setRenderTarget(rt);
      gl.render(this.scene, this.camera);
      this.scene.overrideMaterial = this.casterMat; gl.render(this.scene, this.casterCam); this.scene.overrideMaterial = null;
      if (this.splatScene) gl.render(this.splatScene, this.casterCam);
      gl.setRenderTarget(prev);
      for (let i = saved.length - 1; i >= 0; i--) { const e = saved[i]; e[0][e[1]] = e[2]; }
      this.fieldDirty = true;
    } catch (e) { this.scene.overrideMaterial = null; }
  }
  // true when the scenes hold a material that has not been through prewarm() yet
  _newMaterials() {
    const seen = this._matSeen || (this._matSeen = new WeakSet()); let fresh = false;
    const visit = (o) => { const m = o.material; if (!m) return; if (Array.isArray(m)) { for (const k of m) if (!seen.has(k)) { seen.add(k); fresh = true; } } else if (!seen.has(m)) { seen.add(m); fresh = true; } };
    this.scene.traverse(visit); this.splatScene.traverse(visit);
    return fresh;
  }
  // (invalidate(frames) above forces the next frames to be drawn for changes the idle check cannot see)
  // true when this frame would be pixel-identical to the last one (apart from film grain)
  _idle(needField) {
    const I = this._idleS || (this._idleS = { sig: NaN, still: 0, last: 0 });
    if (this.manual || needField || this.fieldDirty || this._wake > 0) { if (this._wake > 0) this._wake--; I.still = 0; I.sig = NaN; return false; }
    const now = performance.now(), c = this.camera, cm = this.cam, p = this.deform.pads, m = this.matter || {};
    if ((p && (p.active || p.depth > 0.002)) || (m.fluid && (m.fluid.active || m.fluid.nA > 0)) || (m.strands && m.strands.active) || this.implement.alpha > 0.003) { I.still = 0; I.sig = NaN; return false; }
    // everything a frame depends on, folded into one number: camera, canvas, light, look, every object in the scene
    // (transform, visibility, geometry versions) and the animated post uniforms
    let h = cm.dist * 3.1 + (cm.x || 0) * 7.3 + (cm.y || 0) * 11.9 + (cm.tilt || 0) * 5.7 + this.cssW * 0.013 + this.cssH * 0.017 + this.scale * 2.3 + this.T.q;
    const e0 = c.matrixWorld.elements; for (let i = 0; i < 16; i++) h = h * 1.0003 + e0[i] * (i + 1.5);
    const sh = this.shared, lc = sh.uLightCol.value, ld = sh.uLightDir.value;
    h += lc.x + lc.y * 2 + lc.z * 3 + ld.x * 5 + ld.y * 7 + sh.uUV.value * 13 + this._seed.value;
    const PU = this.postMat.uniforms;
    h += (PU.uFlash ? PU.uFlash.value : 0) * 17 + (PU.uCA ? PU.uCA.value : 0) * 19;
    h += PU.uSat.value * 23 + PU.uFocusY.value * 29 + PU.uFocusW.value * 41 + (this.focusAt ? this.focusAt.x * 31 + this.focusAt.y * 37 + 1 : 0);
    if (PU.uDrops) for (let i = 0; i < 8; i++) { const d = PU.uDrops.value[i]; h += d.w * (i + 3) + d.x + d.y; }
    let n = 0;
    this.scene.traverseVisible((o) => {
      n++;
      const e = o.matrixWorld.elements; h += (e[12] * 1.7 + e[13] * 2.9 + e[14] * 4.1 + e[0] * 0.7 + e[5] * 1.1 + e[10] * 1.3 + e[1] + e[6]) * (1 + (n & 15));
      const g = o.geometry;
      if (g) {
        const pa = g.attributes.position; if (pa) h += pa.version * 0.37;
        if (o.isInstancedMesh) h += o.count * 0.61 + o.instanceMatrix.version * 0.29;
        if (g.drawRange) h += (g.drawRange.count === Infinity ? 0 : g.drawRange.count) * 1e-3;
      }
      const mt = o.material;
      if (mt && mt.uniforms) { for (const k in mt.uniforms) { const v = mt.uniforms[k].value; if (typeof v === 'number') h += v * 0.83; } h += (mt.opacity || 0) * 3; }
    });
    h += n * 101;
    if (h !== I.sig) { I.sig = h; I.still = 0; return false; }
    if (++I.still < 4) return false;                    // a few identical frames first (lets history / fades settle)
    if (now - I.last > 500) { I.last = now; return false; }      // heartbeat: a missed change can never freeze the picture
    return true;
  }

  // ------------------------------------------------------------------ frame
  render(needField) {
    const gl = this.gl, sh = this.shared;
    if (this.contextLost || gl.getContext().isContextLost()) return;
    if (this._restore) {
      // everything GPU-side is gone: rebuild the bakes and repaint the whole field
      this._restore = false;
      this.bake(); this.fieldDirty = true; this._hist.t = -1;
      this._fluidSnap = new WeakMap(); this._casterSnap.clear();
    }
    if (this.canvas.clientWidth !== this.cssW || this.canvas.clientHeight !== this.cssH || (window.devicePixelRatio || 1) !== this._rawDpr) {
      if (this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0) { this.resize(); this.clampCam(); }
    }
    this.perf.tier = this.tier; this.perf.scale = this.scale;
    // (also re-run when meshes joined the scene since the last warm-up, but never in the middle of a squeeze)
    const nKids = this.scene.children.length + this.splatScene.children.length;
    if (nKids !== this._warmKids && !(this.deform.pads.depth > 0.002)) { this._warmKids = nKids; if (this._newMaterials()) this._warmed = false; }
    if (!this._warmed) { this._warmed = true; this._warmKids = nKids; this._newMaterials(); this.prewarm(); this._drs.last = performance.now(); this._drs.skipN = 3; }
    // nothing on screen changed: keep the frame that is already up (a sharp still costs no GPU and no battery)
    if (this._idle(needField)) { this.perf.idle = true; this._drs.last = 0; return; }
    this.perf.idle = false;
    this._measure();
    const dt = clamp(this.time - this.implement.lastT, 0, 0.25) || (this.manual ? 0 : 0.016);
    this.implement.lastT = this.time;
    this.updateCamera();
    this._updateField(dt);
    this._tickHist();

    // screen rectangle of the fluid layer
    this._fluidScreen = null;
    const fb = this._fluidBounds;
    if (fb && this.fluidMesh.visible && this.fluidMesh.material === this.fluidMat) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      const v = this._v, W = this.rtScene.width, H = this.rtScene.height, zc = baseHeight((fb.x0 + fb.x1) / 2, (fb.y0 + fb.y1) / 2);
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? fb.x1 : fb.x0, i & 2 ? fb.y1 : fb.y0, zc + (i & 4 ? 0.6 : -0.5)).project(this.camera);
        const sx = (v.x * 0.5 + 0.5) * W, sy = (v.y * 0.5 + 0.5) * H;
        if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
      }
      x0 = Math.max(0, Math.floor(x0) - 2); y0 = Math.max(0, Math.floor(y0) - 2); x1 = Math.min(W, Math.ceil(x1) + 2); y1 = Math.min(H, Math.ceil(y1) + 2);
      this._fluidScreen = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
    }

    this.rtScene.scissorTest = false;
    gl.setRenderTarget(this.rtScene);
    gl.render(this.scene, this.camera);

    const U = this.postMat.uniforms;
    if (this.T.q >= 1) {
      // blur pyramid for the depth of field
      const dm = this.downMat.uniforms;
      let src = this.rtScene;
      for (let i = 0; i < 3; i++) {
        dm.tSrc.value = src.texture; dm.uTexel.value.set(1 / src.width, 1 / src.height); dm.uSpread.value = i === 0 ? 1.0 : 1.25;
        this.pass(this.downMat, this.rtBlur[i]);
        src = this.rtBlur[i];
      }
    }
    let dn = 0; for (let i = 0; i < 8; i++) if (U.uDrops.value[i].w > 0.001) dn = i + 1;
    U.uDropN.value = dn;
    U.uTime.value = this.time;
    // macro lenses have thinner focus the closer they get
    U.uDof.value = clamp(9 / this.cam.dist, 0.35, 2.2);
    // ...and the focus is pulled to whatever is being worked on (the pinched lesion), wherever it sits on screen
    {
      const P = this.deform.pads, I = this.implement, fa = this.focusAt; let fy = 0.52;
      if (fa) {
        // the director names the subject (held lesion / burst-cam lesion / just-cleared one): focus stays on it even
        // when the pads have lifted
        const v = this._v || (this._v = new V3()); v.set(fa.x, fa.y, baseHeight(fa.x, fa.y));
        fy = clamp(v.project(this.camera).y * 0.5 + 0.5, 0.2, 0.8);
      } else if (I.on && P.depth > 0.002) {
        const gh = this._ghost, v = this._v || (this._v = new V3());
        if (gh) v.set(gh[0], gh[1], baseHeight(gh[0], gh[1])); else v.set((P.a.x + P.b.x) / 2, (P.a.y + P.b.y) / 2, baseHeight((P.a.x + P.b.x) / 2, (P.a.y + P.b.y) / 2));
        fy = clamp(v.project(this.camera).y * 0.5 + 0.5, 0.2, 0.8);
      }
      // matter in the air or freshly on the skin is part of the subject: the focal line moves towards the middle of
      // subject + landed matter and the sharp band widens, so the pile of pus is never left soft at the edge of frame
      let fwT = 0.10;
      const fl = this.matter && this.matter.fluid, fbn = this._fluidBounds;
      if (fl && (fl.active || fl.nA > 0 || (fbn && fl.nL > 0 && this.time - (this._fluidAgeT || 0) < 6))) {
        fwT = 0.22;
        if (fbn && fl.nL > 0) {
          const v = this._v || (this._v = new V3()); const mx = (fbn.x0 + fbn.x1) / 2, my = (fbn.y0 + fbn.y1) / 2;
          v.set(mx, my, baseHeight(mx, my));
          const py = clamp(v.project(this.camera).y * 0.5 + 0.5, 0.15, 0.85);
          fy = clamp(fy * 0.55 + py * 0.45, 0.2, 0.8);
          fwT = clamp(0.22 + Math.abs(py - fy) * 0.5, 0.22, 0.34);
        }
      }
      { const cw = U.uFocusW.value, kw = this.manual ? 1 : 1 - Math.exp(-4 * Math.max(dt, 0.016)); U.uFocusW.value = Math.abs(fwT - cw) < 0.002 ? fwT : cw + (fwT - cw) * kw; }
      const cur = U.uFocusY.value, k = this.manual ? 1 : 1 - Math.exp(-6 * Math.max(dt, 0.016));
      U.uFocusY.value = Math.abs(fy - cur) < 0.002 ? fy : cur + (fy - cur) * k;
    }
    this.pass(this.postMat, null);
    if (this._idleS) this._idleS.last = performance.now();
  }
}
