// Viscous matter: pus, blood and serum.
//  - airborne droplets : instanced 3D blobs (ballistic). Droplets of one jet stay linked to their predecessor
//                        as a stretched ligament until the gap gets too long, so a squirt reads as one stringy
//                        stream that beads up and breaks.
//  - landed matter     : particles splatted into the renderer's window-fitted density texture; the fluid layer
//                        (shaders/matter.js FLUID_SURF_*) turns that into a merged, glossy, displaced surface.
//                        Pus has a yield stress (it holds a mound and slumps slowly), blood beads up and runs
//                        once enough has welled out, serum is thin and clear. Blood carried by pus is a per
//                        particle fraction and shows up as marbled streaks, not as separate red balls.
//  - residue           : a persistent world-space stain map (pus film / blood stain / wetness). Wiping smears
//                        matter into it, recycled old matter is baked into it, fast impacts leave a wet halo.
//                        It fades on its own.
//  - lens drops        : this.lens keeps drops that hit the lens (slide, merge, tap to wipe). It only becomes
//                        visible when a post pass reads it (see LENS_DROPS_GLSL); the 'lens' bus event is still
//                        emitted exactly like before.
//
// Everything is typed arrays + pools: no allocation per frame. Caps: 768 landed, 256 airborne, 10 emitters.
//
// Public API
//   emit({ x, y, z, vx, vy, vz, r, kind: 'pus'|'blood'|'serum', bloodMix, serumMix, viscosity, amt, air, lens, splash })
//   emitJet({ pos|x,y,z, dir, speed, rate, duration, r|radius, kind, bloodMix, serumMix, viscosity, spread, wag,
//             decay, splash }) -> emitter (mutable: x,y,z,dx,dy,dz,speed,rate,left; emitter.stop())
//   emitWell({ x, y, rate, total, r, kind, bloodMix, serumMix, spread }) -> emitter   (wells up in place: beads, then runs)
//   deposit(x, y, r, blood, serum, amt)          landed matter without ballistics (used by melting ropes)
//   stain(x, y, r, pus, blood, wet, angle, stretch)   stamp residue into the stain map
//   wipeAt(x, y, r) / wipeAll() -> pieces touched (progressive: call repeatedly along a stroke)
//   count(), stats(), lens (LensDrops)
//
// Bus events (unchanged names; payloads only gained fields):
//   'splat' { x, y, speed, r, kind, bloodMix }      a droplet hit the skin hard enough to splash
//   'lens'  { x, y, r, kind, bloodMix }             a droplet reached the lens (x, y in 0..1, y up)
import * as THREE from 'three';
import { CONFIG, clamp } from './config.js';
import { STREAM_VERT,
  DROP_VERT, DROP_FRAG, FLUID_SPLAT_VERT, FLUID_SPLAT_FRAG, FLUID_SURF_VERT, FLUID_SURF_FRAG,
  STAIN_VERT, STAIN_FRAG, STAIN_FADE_FRAG,
} from './shaders/matter.js';

export const KINDS = {
  pus:   { w: [1, 0, 0], color: [0.97, 0.91, 0.68], mob: 0.012, gloss: 0.75 },
  blood: { w: [0, 1, 0], color: [0.42, 0.015, 0.02], mob: 0.085, gloss: 1.0 },
  serum: { w: [0, 0, 1], color: [0.95, 0.84, 0.50], mob: 0.11, gloss: 1.0 },
};
const NL = 768, NA = 512, NJ = 10, NSTAMP = 256, NERASE = 48;
const SRING = 900, SSIDE = 10;          // stream tubes: ring budget, sides per ring
const CELL = 0.16, GW = 80, GH = 104, GX0 = -GW * CELL / 2, GY0 = -GH * CELL / 2;
const REST = 0.8;
const STAIN_W = 768, STAIN_H = 1024;
const F32 = (n) => new Float32Array(n);
const SCOS = new Float32Array(SSIDE + 1), SSIN = new Float32Array(SSIDE + 1), CAPS = [0.96, 0.78, 0.45];
for (let i = 0; i <= SSIDE; i++) { SCOS[i] = Math.cos(i / SSIDE * 6.2831853); SSIN[i] = Math.sin(i / SSIDE * 6.2831853); }
const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);
const kindName = (blood, serum) => (blood > 0.5 ? 'blood' : serum > 0.5 ? 'serum' : 'pus');

// ---------------------------------------------------------------------------------------------- lens drops
export class LensDrops {
  constructor(n = 8) {
    this.n = n; this.count = 0;
    this.x = F32(n); this.y = F32(n); this.r = F32(n); this.a = F32(n); this.age = F32(n); this.vy = F32(n); this.hold = F32(n);
    this.tint = F32(n * 3); this.live = new Uint8Array(n);
  }
  add(x, y, r, blood = 0, serum = 0) {
    let i = -1, oldest = -1;
    for (let k = 0; k < this.n; k++) { if (!this.live[k]) { i = k; break; } if (oldest < 0 || this.age[k] > this.age[oldest]) oldest = k; }
    if (i < 0) i = oldest; else this.count++;
    this.live[i] = 1; this.x[i] = clamp(x, 0.05, 0.95); this.y[i] = clamp(y, 0.08, 0.95);
    this.r[i] = clamp(0.012 + r * 0.3 + Math.random() * 0.014, 0.012, 0.04); this.a[i] = 1; this.age[i] = 0; this.vy[i] = 0; this.hold[i] = 0.4 + Math.random();
    const t = this.tint, q = i * 3;
    t[q] = 1.0 + (0.75 - 1.0) * blood; t[q + 1] = 0.90 + (0.08 - 0.90) * blood; t[q + 2] = 0.52 + (0.06 - 0.52) * blood;
    return i;
  }
  update(dt) {
    if (!this.count) return;
    for (let i = 0; i < this.n; i++) {
      if (!this.live[i]) continue;
      this.age[i] += dt;
      // stick-slip slide: big drops creep down the glass, small ones hang on
      this.hold[i] -= dt;
      if (this.hold[i] < 0) this.hold[i] = Math.random() < 0.5 ? 0.3 + Math.random() * 1.2 : -(0.2 + Math.random() * 0.6);
      const go = this.hold[i] < 0 ? 1 : 0.08;
      this.vy[i] += (this.r[i] * this.r[i] * 14 * go - this.vy[i]) * Math.min(1, dt * 3);
      this.y[i] -= this.vy[i] * dt;
      if (this.age[i] > 3.2) this.a[i] -= dt * 1.1;          // gone within ~4 s: a drop that lingers reads as a render glitch
      if (this.a[i] <= 0 || this.y[i] < -0.1) { this.live[i] = 0; this.count--; continue; }
      // drops that touch merge into one
      for (let j = 0; j < i; j++) {
        if (!this.live[j]) continue;
        const d = Math.hypot(this.x[i] - this.x[j], (this.y[i] - this.y[j]));
        if (d < (this.r[i] + this.r[j]) * 0.6) {
          const big = this.r[i] > this.r[j] ? i : j, small = big === i ? j : i;
          this.r[big] = Math.min(0.055, Math.sqrt(this.r[i] * this.r[i] + this.r[j] * this.r[j]));
          this.live[small] = 0; this.count--;
          if (small === i) break;
        }
      }
    }
  }
  /** tap on the lens (u, v in 0..1, v up): wipes the drops under it. Returns how many. */
  wipeAt(u, v, radius = 0.06, aspect = 1) {
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      if (!this.live[i] || this.age[i] > 90) continue;
      if (Math.hypot((this.x[i] - u) * aspect, this.y[i] - v) < this.r[i] + radius) { this.age[i] = 100; this.a[i] = Math.min(this.a[i], 0.5); n++; }
    }
    return n;
  }
  wipeAll() { let n = 0; for (let i = 0; i < this.n; i++) if (this.live[i]) { this.age[i] = 100; this.a[i] = Math.min(this.a[i], 0.5); n++; } return n; }
  /** fill post uniforms: vec4[] (x, y, radius, strength) and vec3[] tint */
  write(drops, tints) {
    for (let i = 0; i < drops.length; i++) {
      if (i < this.n && this.live[i]) {
        drops[i].set(this.x[i], this.y[i], this.r[i] * Math.min(1, 0.3 + this.age[i] * 9), clamp(this.a[i], 0, 1));
        if (tints && tints[i]) tints[i].set(this.tint[i * 3], this.tint[i * 3 + 1], this.tint[i * 3 + 2]);
      } else drops[i].set(0, 0, 0, 0);
    }
  }
}

// ---------------------------------------------------------------------------------------------- fluid
export class Fluid {
  constructor(renderer, deform, bus) {
    this.r = renderer; this.deform = deform; this.bus = bus;
    renderer.matter = renderer.matter || {};
    renderer.matter.fluid = this;
    const sh = renderer.shared || {};
    const defines = Object.assign({}, renderer.matterDefines);
    this.active = false; this.clock = 0; this.simMs = 0;
    this.lens = new LensDrops(8);

    // ---- landed particles (SoA)
    this.nL = 0; this._seq = 1;
    this.lx = F32(NL); this.ly = F32(NL); this.lvx = F32(NL); this.lvy = F32(NL); this.lr = F32(NL); this.lr0 = F32(NL);
    this.lamt = F32(NL); this.lage = F32(NL); this.lrest = F32(NL); this.lbl = F32(NL); this.lse = F32(NL); this.lvis = F32(NL);
    this.lsx = F32(NL); this.lsy = F32(NL); this.ltr = F32(NL); this.lseq = new Uint32Array(NL); this.lwipe = new Uint8Array(NL);
    this.cellStart = new Uint16Array(GW * GH + 1); this.cellIdx = new Uint16Array(NL); this.pcell = new Uint16Array(NL);
    this._lDirty = true; this._awakeL = 0;
    this.box = new THREE.Vector4(0, 0, 0, 0);
    this._sb = [1e9, 1e9, -1e9, -1e9];          // stain bounds

    // ---- airborne droplets
    this.nA = 0; this._aid = 1;
    this.ax = F32(NA); this.ay = F32(NA); this.az = F32(NA); this.avx = F32(NA); this.avy = F32(NA); this.avz = F32(NA);
    this.ar = F32(NA); this.aage = F32(NA); this.abl = F32(NA); this.ase = F32(NA); this.avis = F32(NA); this.aseed = F32(NA);
    this.abrk = F32(NA);                         // age at which the ligament to the previous droplet pinches off (0 = only when overstretched)
    this.aflag = new Uint8Array(NA);            // 1 = heading for the lens, 2 = may splash
    this.aid = new Uint16Array(NA); this.alink = new Uint16Array(NA);     // own id / id of the previous droplet of the jet (0 = none)
    this.slotOf = new Int16Array(1024).fill(-1);

    // ---- emitters (jets + wells)
    this.jets = [];
    for (let i = 0; i < NJ; i++) {
      const j = { live: false, well: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, speed: 0, rate: 0, left: 0, dur: 1, t: 0, r: 0.03, blood: 0, serum: 0, visc: 1, spread: 0, wag: 0, phase: 0, acc: 0, last: 0, decay: 0, splash: true, total: 0, bloodRamp: 0 };
      j.stop = () => { j.live = false; };
      this.jets.push(j);
    }

    // ---- density splats (rendered by the renderer into its fluid target)
    const quad = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(quad, 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const inst = (geo, name, n, size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a; };
    this.iPos = inst(g, 'iPos', NL, 4); this.iMix = inst(g, 'iMix', NL, 4); this.iStr = inst(g, 'iStr', NL, 2);
    g.instanceCount = 0;
    this.splatGeo = g;
    const uWin = sh.uWin || { value: new THREE.Vector4(-6, -8, 12, 16) };
    const add = { depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor };
    const splatMat = new THREE.ShaderMaterial({ vertexShader: FLUID_SPLAT_VERT, fragmentShader: FLUID_SPLAT_FRAG, uniforms: { uWin }, ...add });
    this.splatMesh = new THREE.Mesh(g, splatMat); this.splatMesh.frustumCulled = false;
    if (renderer.splatScene) renderer.splatScene.add(this.splatMesh);

    // ---- stain map
    const patch = sh.uPatch || { value: new THREE.Vector2(CONFIG.patch.w, CONFIG.patch.h) };
    this.stainRT = new THREE.WebGLRenderTarget(STAIN_W, STAIN_H, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.stainActive = false; this.stainT = -1e9; this._fadeT = 0; this._recent = new Float32Array(48).fill(-1e9); this._recentI = 0; this._stampT = 0; this._fadeN = 0; this._stainInit = false;
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mkStamp = (n, sub) => {
      const sg = new THREE.InstancedBufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(quad, 3)); sg.setIndex([0, 1, 2, 0, 2, 3]);
      const o = { geo: sg, pos: inst(sg, 'iPos', n, 4), col: inst(sg, 'iCol', n, 4), n: 0, cap: n, scene: new THREE.Scene() };
      sg.instanceCount = 0;
      const m = new THREE.ShaderMaterial({ vertexShader: STAIN_VERT, fragmentShader: STAIN_FRAG, uniforms: { uPatch: patch }, ...add });
      if (sub) { m.blendEquation = THREE.ReverseSubtractEquation; m.blendEquationAlpha = THREE.ReverseSubtractEquation; }
      const mesh = new THREE.Mesh(sg, m); mesh.frustumCulled = false; o.scene.add(mesh);
      return o;
    };
    this.stamps = mkStamp(NSTAMP, false); this.erases = mkStamp(NERASE, true);
    this.fadeMat = new THREE.ShaderMaterial({
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: STAIN_FADE_FRAG, uniforms: { uFade: { value: new THREE.Vector3() } },
      ...add, blendEquation: THREE.ReverseSubtractEquation, blendEquationAlpha: THREE.ReverseSubtractEquation,
    });
    this.fadeScene = new THREE.Scene();
    const fm = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.fadeMat); fm.frustumCulled = false; this.fadeScene.add(fm);

    // ---- the fluid layer: takes over the renderer's fluid mesh (same grid as the skin)
    const U = (k, d) => sh[k] || { value: d };
    this.surfU = {
      tA0: U('tA0', null), tFluid: U('tFluid', null), tB: U('tB', null), tC: U('tC', null), tDetail: U('tDetail', null),
      tStain: { value: this.stainRT.texture }, uHasStain: { value: 0 },
      uWin, uBox: { value: this.box }, uPatch: patch, uTile: U('uTile', CONFIG.detailTile),
      uFluidTexel: U('uFluidTexel', new THREE.Vector2(1 / 512, 1 / 512)), uFluidH: U('uFluidH', 0.085),
      uLightDir: sh.uLightDir, uLightCol: sh.uLightCol, uUV: sh.uUV || { value: 0 },
      uAmbK: sh.uMatAmbK || sh.uAmbK || { value: new THREE.Vector4(1, 1, 1, 1) }, uSpecK: sh.uSpecK || { value: 1 },
    };
    this.surfMat = new THREE.ShaderMaterial({
      vertexShader: FLUID_SURF_VERT, fragmentShader: FLUID_SURF_FRAG, uniforms: this.surfU, defines, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    if (renderer.fluidMesh) { this.surfMesh = renderer.fluidMesh; this.surfMesh.material = this.surfMat; }
    else if (renderer.skinMesh) {
      this.surfMesh = new THREE.Mesh(renderer.skinMesh.geometry, this.surfMat);
      this.surfMesh.frustumCulled = false; this.surfMesh.renderOrder = 2; renderer.scene.add(this.surfMesh);
    }
    if (this.surfMesh) this.surfMesh.visible = false;

    // ---- airborne droplets
    const sphere = new THREE.SphereGeometry(1, 12, 8); sphere.rotateX(Math.PI / 2);      // poles along z (the stretch axis)
    this.aMix = new THREE.InstancedBufferAttribute(new Float32Array(NA * 4), 4).setUsage(THREE.DynamicDrawUsage);
    sphere.setAttribute('iMix', this.aMix);
    this.airMat = new THREE.ShaderMaterial({
      vertexShader: DROP_VERT, fragmentShader: DROP_FRAG, defines, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { tC: sh.tC || { value: null }, uHasField: { value: sh.tC ? 1 : 0 }, uWin, uLightDir: sh.uLightDir, uLightCol: sh.uLightCol, uUV: sh.uUV || { value: 0 }, uAmbK: this.surfU.uAmbK, uSpecK: this.surfU.uSpecK },
    });
    this.airMesh = new THREE.InstancedMesh(sphere, this.airMat, NA);
    this.airMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.airMesh.count = 0; this.airMesh.frustumCulled = false; this.airMesh.renderOrder = 3;
    this.airMesh.layers.enable(1);
    renderer.scene.add(this.airMesh);

    // ---- squirts in flight: the droplets of one jet are the control points of ONE swept tube (no bead chains)
    const SV = SRING * (SSIDE + 1);
    const sg = new THREE.BufferGeometry();
    const dyn = (name, size) => { const a = new THREE.BufferAttribute(new Float32Array(SV * size), size).setUsage(THREE.DynamicDrawUsage); sg.setAttribute(name, a); return a; };
    this.sPos = dyn('position', 3); this.sNrm = dyn('normal', 3); this.sMix = dyn('aMix', 4); this.sL = dyn('aL', 3);
    this.sIdx = new THREE.BufferAttribute(new Uint16Array(SRING * SSIDE * 6), 1).setUsage(THREE.DynamicDrawUsage);
    sg.setIndex(this.sIdx); sg.setDrawRange(0, 0);
    this.streamMat = new THREE.ShaderMaterial({ vertexShader: STREAM_VERT, fragmentShader: DROP_FRAG, defines, uniforms: this.airMat.uniforms, side: THREE.DoubleSide });
    this.streamMesh = new THREE.Mesh(sg, this.streamMat);
    this.streamMesh.frustumCulled = false; this.streamMesh.renderOrder = 3; this.streamMesh.layers.enable(1); this.streamMesh.visible = false;
    renderer.scene.add(this.streamMesh);
    this._nx = new Int16Array(NA); this._inChain = new Uint8Array(NA); this._anchor = new Int8Array(NA);
    this._cp = F32((NA + 4) * 6);          // chain control points: x, y, z, r, blood, serum
    this._rg = F32(SRING * 8);             // rings: x, y, z, r, blood, serum, arc, cap(-1 start, +1 end, 0 body)
    this._sRings = 0; this._sVerts = 0; this._sTris = 0; this._nv = 0; this._ux = 1; this._uy = 0; this._uz = 0;
    this._cr = F32(NA + 4); this._cs = F32(NA + 4); this._cn = F32(NA + 4);
    this._peakWet = 0;
  }

  // ================================================================================== emission
  /** opts: x,y,z, vx,vy,vz, r, kind, bloodMix, serumMix, viscosity, amt, air(bool), lens(bool), splash(bool) */
  emit(o) {
    const kind = o.kind || 'pus';
    let blood = kind === 'blood' ? 1 : 0, serum = kind === 'serum' ? 1 : 0;
    if (o.bloodMix !== undefined) blood = clamp(o.bloodMix, 0, 1);
    if (o.serumMix !== undefined) serum = clamp(o.serumMix, 0, 1 - blood);
    const visc = o.viscosity !== undefined ? o.viscosity : clamp(1 - 0.8 * blood - 0.92 * serum, 0.05, 1);
    const r = o.r || o.radius || 0.05;
    if (o.air) return this._air(o.x, o.y, o.z ?? 0, o.vx || 0, o.vy || 0, o.vz || 0, r, blood, serum, visc, (o.lens ? 1 : 0) | (o.splash !== false ? 2 : 0), 0);
    return this._land(o.x, o.y, o.vx || 0, o.vy || 0, r, o.amt ?? 1, blood, serum, visc, 0, 0);
  }
  deposit(x, y, r, blood = 0, serum = 0, amt = 1) {
    return this._land(x, y, 0, 0, r, amt, blood, serum, clamp(1 - 0.8 * blood - 0.92 * serum, 0.05, 1), 0, 0);
  }
  _emitter(o, well) {
    let j = null;
    for (let i = 0; i < NJ; i++) if (!this.jets[i].live) { j = this.jets[i]; break; }
    if (!j) { j = this.jets[0]; for (let i = 1; i < NJ; i++) if (this.jets[i].left < j.left) j = this.jets[i]; }
    const p = o.pos || o, kind = o.kind || (well ? 'blood' : 'pus');
    j.live = true; j.well = well; j.t = 0; j.acc = 0.999; j.last = 0;
    j.x = p.x || 0; j.y = p.y || 0; j.z = p.z !== undefined ? p.z : this.deform.heightAt(j.x, j.y) + 0.02;
    const d = o.dir; let dx = 0, dy = 0, dz = 1;
    if (d) { const l = Math.hypot(d.x, d.y, d.z) || 1; dx = d.x / l; dy = d.y / l; dz = d.z / l; }
    j.dx = dx; j.dy = dy; j.dz = dz;
    j.blood = o.bloodMix !== undefined ? clamp(o.bloodMix, 0, 1) : kind === 'blood' ? 1 : 0;
    j.serum = o.serumMix !== undefined ? clamp(o.serumMix, 0, 1 - j.blood) : kind === 'serum' ? 1 : 0;
    j.visc = o.viscosity !== undefined ? o.viscosity : clamp(1 - 0.8 * j.blood - 0.92 * j.serum, 0.05, 1);
    j.r = o.r || o.radius || (well ? 0.035 : 0.026);
    j.spread = o.spread !== undefined ? o.spread : well ? 0.02 : 0.03;
    j.splash = o.splash !== false; j.phase = Math.random() * 6.283; j.jx = j.jy = 0;
    j.bloodRamp = o.bloodRamp || 0;
    return j;
  }
  /** a continuous squirt. Returns the (pooled) emitter: move/aim it while it runs, call .stop() to cut it. */
  emitJet(o = {}) {
    const j = this._emitter(o, false);
    j.speed = o.speed !== undefined ? o.speed : 5; j.rate = o.rate || 110;
    j.dur = j.left = o.duration !== undefined ? o.duration : 0.25;
    j.wag = o.wag !== undefined ? o.wag : 0.09; j.decay = o.decay !== undefined ? o.decay : 0.6;
    // (a half-wide fast squirt next to the main one drew a second linked rope: the "Y fork". It is spray.)
    if (j.spread >= 0.15 && j.spread <= 0.3 && j.speed > 2.5) j.spread = 0.31;
    const a0 = this.nA;
    if (j.spread <= 0.3 && j.speed > 2.5) { if (o.aim !== false) this._aimJet(j); if (o.mist !== false) this._mist(j); }
    j._pw0 = a0;
    // prewarm: the jet has already been running for this long when it is created (the burst frame — which the hit-stop
    // freezes — then shows matter in the air instead of an empty pore). Too short for anything to land.
    if (o.prewarm > 0) this._prewarm(j, Math.min(o.prewarm, 0.12, j.left * 0.6));
    return j;
  }
  _prewarm(j, T) {
    const g = CONFIG.gravity, n = Math.max(1, Math.ceil(T / 0.008)), h = T / n;
    for (let s = 0; s < n; s++) {
      const i0 = this.nA;
      const dr = Math.exp(-0.8 * h);
      // fly what this jet has emitted so far (its droplets are the last ones in the pool)...
      for (let i = j._pw0; i < i0; i++) {
        const vx = (this.avx[i] + g[0] * h) * dr, vy = (this.avy[i] + g[1] * h) * dr, vz = (this.avz[i] + g[2] * h) * dr;
        this.avx[i] = vx; this.avy[i] = vy; this.avz[i] = vz; this.ax[i] += vx * h; this.ay[i] += vy * h; this.az[i] += vz * h; this.aage[i] += h;
      }
      // ...and emit the next slice
      if (j.live) this._stepJet(j, h);
    }
  }
  // A coherent squirt must land where the player can see it: predict the ballistic landing point and, if it would
  // fall outside the frame (or further than ~a third of the screen from the pore), turn the jet towards the screen's
  // centre line and take speed off it.
  _aimJet(j) {
    const R = this.r, cam = R && R.cam; if (!cam || !R.viewHeight || !R.camera) return;
    const vh = R.viewHeight(), vw = vh * (R.camera.aspect || 0.5), g = CONFIG.gravity, gz = Math.abs(g[2]) || 11;
    const maxD = 0.54 * vh, hx = 0.40 * vw, y0 = cam.y - 0.34 * vh, y1 = cam.y + 0.40 * vh;
    const land = () => { const T = 2 * Math.max(j.dz, 0.2) * j.speed / gz * 0.9; return [j.x + j.dx * j.speed * T, j.y + j.dy * j.speed * T + 0.5 * g[1] * T * T]; };
    // 1) off the side / off the top: mirror the jet back into the picture (it keeps all of its power)
    let L = land();
    if (Math.abs(L[0] - cam.x) > hx) { j.dx = -j.dx; L = land(); }
    if (L[1] > y1 || L[1] < y0) { j.dy = -j.dy; L = land(); }
    // 2) still out of frame, or further than ~half a screen from the pore: steepen it, then take speed off
    for (let it = 0; it < 14; it++) {
      const offX = Math.abs(L[0] - cam.x) > hx, offY = L[1] > y1 || L[1] < y0, far = Math.hypot(L[0] - j.x, L[1] - j.y) > maxD;
      if (!offX && !offY && !far) break;
      if (offX) j.dx *= 0.72;
      if (offY) j.dy *= 0.78;
      if (far && it < 9) { j.dx *= 0.80; j.dy *= 0.80; }      // steeper first (it climbs towards the lens and falls close by)...
      if (it > 6) j.speed *= 0.93;                            // ...and only then weaker
      const l = Math.hypot(j.dx, j.dy, j.dz) || 1; j.dx /= l; j.dy /= l; j.dz /= l;
      L = land();
    }
  }
  // the first instant of a burst: a puff of fine clear serum ahead of the pus
  _mist(j) {
    const n = 14;
    for (let i = 0; i < n && this.nA < NA - 40; i++) {
      const a = Math.random() * 6.283, c = 0.25 + 0.65 * Math.random(), s = j.speed * (0.35 + 0.75 * Math.random());
      this._air(j.x, j.y, j.z, (j.dx + Math.cos(a) * c) * s, (j.dy + Math.sin(a) * c) * s, j.dz * s * (0.7 + 0.5 * Math.random()),
        0.005 + 0.008 * Math.random() * Math.random(), j.blood * 0.5, 0.85, 0.1, 0, 0);
    }
  }
  /** liquid welling up in place (a growing bead that eventually runs). total = number of blobs. */
  emitWell(o = {}) {
    const j = this._emitter(o, true);
    j.speed = 0; j.rate = o.rate || 6; j.total = o.total || 10;
    j.dur = j.left = j.total / j.rate + 0.1; j.wag = 0; j.decay = 0;
    return j;
  }
  _air(x, y, z, vx, vy, vz, r, blood, serum, visc, flag, link) {
    if (this.nA >= NA) return 0;
    const i = this.nA++;
    this.ax[i] = x; this.ay[i] = y; this.az[i] = z; this.avx[i] = vx; this.avy[i] = vy; this.avz[i] = vz;
    this.ar[i] = r; this.aage[i] = 0; this.abl[i] = blood; this.ase[i] = serum; this.avis[i] = visc; this.aseed[i] = Math.random();
    this.aflag[i] = flag; this.abrk[i] = 0;
    let id = this._aid; this._aid = id >= 1023 ? 1 : id + 1;
    if (this.slotOf[id] >= 0) this.aid[this.slotOf[id]] = 0;       // id wrapped onto a survivor: unlink it
    this.aid[i] = id; this.slotOf[id] = i; this.alink[i] = link;
    return id;
  }
  _removeAir(i) {
    const id = this.aid[i]; if (id) this.slotOf[id] = -1;
    const l = --this.nA;
    if (i !== l) {
      this.ax[i] = this.ax[l]; this.ay[i] = this.ay[l]; this.az[i] = this.az[l]; this.avx[i] = this.avx[l]; this.avy[i] = this.avy[l]; this.avz[i] = this.avz[l];
      this.ar[i] = this.ar[l]; this.aage[i] = this.aage[l]; this.abl[i] = this.abl[l]; this.ase[i] = this.ase[l]; this.avis[i] = this.avis[l]; this.aseed[i] = this.aseed[l];
      this.aflag[i] = this.aflag[l]; this.abrk[i] = this.abrk[l]; this.aid[i] = this.aid[l]; this.alink[i] = this.alink[l];
      if (this.aid[i]) this.slotOf[this.aid[i]] = i;
    }
  }
  _land(x, y, vx, vy, r, amt, blood, serum, visc, sx, sy) {
    if (this.nL >= NL) this._recycle();
    const i = this.nL++;
    this.lx[i] = x; this.ly[i] = y; this.lvx[i] = vx; this.lvy[i] = vy; this.lr[i] = r; this.lr0[i] = r; this.lamt[i] = amt;
    this.lage[i] = 0; this.lrest[i] = 0; this.lbl[i] = blood; this.lse[i] = serum; this.lvis[i] = visc; this.lsx[i] = sx; this.lsy[i] = sy;
    this.ltr[i] = 0; this.lseq[i] = this._seq++; this.lwipe[i] = 0;
    this._lDirty = true;
    return i;
  }
  _removeLanded(i) {
    const l = --this.nL;
    if (i !== l) {
      this.lx[i] = this.lx[l]; this.ly[i] = this.ly[l]; this.lvx[i] = this.lvx[l]; this.lvy[i] = this.lvy[l]; this.lr[i] = this.lr[l]; this.lr0[i] = this.lr0[l];
      this.lamt[i] = this.lamt[l]; this.lage[i] = this.lage[l]; this.lrest[i] = this.lrest[l]; this.lbl[i] = this.lbl[l]; this.lse[i] = this.lse[l]; this.lvis[i] = this.lvis[l];
      this.lsx[i] = this.lsx[l]; this.lsy[i] = this.lsy[l]; this.ltr[i] = this.ltr[l]; this.lseq[i] = this.lseq[l]; this.lwipe[i] = this.lwipe[l];
    }
    this._lDirty = true;
  }
  // the pool is full: the oldest settled blob dries into a stain instead of popping out of existence
  _recycle() {
    let best = -1, seq = 0xffffffff, bestAny = 0, seqAny = 0xffffffff;
    for (let i = 0; i < this.nL; i++) {
      const s = this.lseq[i];
      if (s < seqAny) { seqAny = s; bestAny = i; }
      if (this.lrest[i] > REST && s < seq) { seq = s; best = i; }
    }
    if (best < 0) best = bestAny;
    const b = this.lbl[best], se = this.lse[best], a = this.lamt[best];
    this.stain(this.lx[best], this.ly[best], this.lr[best] * 1.5, (1 - b) * (1 - se) * 0.55 * a, b * 0.6 * a, 0.12, 0, 0);
    this._removeLanded(best);
  }

  // ================================================================================== residue
  /** stamp residue: pus (yellow film), blood (red-brown stain), wet (shine) amounts 0..1 */
  stain(x, y, r, pus, blood, wet, ang = 0, stretch = 0) {
    const s = this.stamps; if (s.n >= s.cap) return;
    const q = s.n++ * 4, P = s.pos.array, C = s.col.array;
    P[q] = x; P[q + 1] = y; P[q + 2] = r; P[q + 3] = ang;
    C[q] = pus; C[q + 1] = blood; C[q + 2] = wet; C[q + 3] = stretch;
    const e = r * 2.4 * (1 + stretch), b = this._sb;
    if (x - e < b[0]) b[0] = x - e; if (y - e < b[1]) b[1] = y - e; if (x + e > b[2]) b[2] = x + e; if (y + e > b[3]) b[3] = y + e;
  }
  _erase(x, y, r, k) {
    const s = this.erases; if (s.n >= s.cap || !this.stainActive) return;
    const q = s.n++ * 4, P = s.pos.array, C = s.col.array;
    P[q] = x; P[q + 1] = y; P[q + 2] = r; P[q + 3] = 0;
    C[q] = k; C[q + 1] = k; C[q + 2] = 0; C[q + 3] = 0;
  }
  _stainPass(scene) {
    const gl = this.r.gl; if (!gl) return;
    const rt = gl.getRenderTarget(), ac = gl.autoClear;
    gl.setRenderTarget(this.stainRT);
    if (!this._stainInit) { gl.clear(); this._stainInit = true; }
    gl.autoClear = false;
    if (scene) gl.render(scene, this.fsCam);
    gl.autoClear = ac;
    gl.setRenderTarget(rt);
  }
  _updateStain(dt) {
    const s = this.stamps, e = this.erases;
    // stamps are batched: one tiny pass every few frames at most
    this._stampT += dt;
    if ((s.n || e.n) && this._stampT < 0.07 && s.n < s.cap * 0.6 && e.n < e.cap * 0.6) return this._fadeStain(dt);
    this._stampT = 0;
    if (e.n) { e.geo.instanceCount = e.n; e.pos.needsUpdate = e.col.needsUpdate = true; this._stainPass(e.scene); e.n = 0; }
    if (s.n) {
      s.geo.instanceCount = s.n; s.pos.needsUpdate = s.col.needsUpdate = true;
      this._stainPass(s.scene); s.n = 0;
      this.stainActive = true; this.stainT = this.clock; this._lDirty = true;
    }
    this._fadeStain(dt);
  }
  _fadeStain(dt) {
    if (!this.stainActive) return;
    this._fadeT += dt;
    if (this._fadeT >= 0.25) {
      this._fadeT = 0; this._fadeN++;
      // 8-bit map: subtract whole steps. Wetness dries in seconds, pus film in ~20 s, blood stains linger.
      this.fadeMat.uniforms.uFade.value.set(4.01 / 255, 1.01 / 255, 9.01 / 255);      // (was twice as slow: wiped skin kept a slick too long)
      this._stainPass(this.fadeScene);
      if (this.clock - this.stainT > 70) {
        this.stainActive = false; this._stainInit = false; this._stainPass(null); this._lDirty = true;
        const b = this._sb; b[0] = b[1] = 1e9; b[2] = b[3] = -1e9;
      }
    }
  }

  // ================================================================================== simulation
  update(dt) {
    const t0 = now();
    this.clock += dt;
    let active = false;
    // ---- emitters
    for (let k = 0; k < NJ; k++) { const j = this.jets[k]; if (j.live) { this._stepJet(j, dt); active = true; } }
    if (this.nA) { this._stepAir(dt); active = true; }
    if (this._stepLanded(dt)) active = true;
    this._updateStain(dt);
    this.lens.update(dt);
    if (active || this._lDirty) this._uploadLanded();
    this._uploadAir();
    if (this.surfMesh) this.surfMesh.visible = this.nL > 0 || this.stainActive;
    this.surfU.uHasStain.value = this.stainActive ? 1 : 0;
    this.active = active || this._prevActive;     // one extra dirty frame after everything settles
    this._prevActive = active;
    this.simMs += (now() - t0 - this.simMs) * 0.05;
  }

  _stepJet(j, dt) {
    j.t += dt; j.left -= dt;
    const k = clamp(j.t / j.dur, 0, 1);
    if (j.well) {
      j.acc += j.rate * dt;
      while (j.acc >= 1 && j.total > 0) {
        j.acc -= 1; j.total--;
        const a = Math.random() * 6.283, d = Math.random() * j.spread;
        this._land(j.x + Math.cos(a) * d, j.y + Math.sin(a) * d, 0, 0, j.r * (0.85 + 0.3 * Math.random()), 1, j.blood, j.serum, j.visc, 0, 0);
      }
      if (j.total <= 0 || j.left <= 0) j.live = false;
      return;
    }
    const sp = j.speed * (1 - j.decay * k), g = CONFIG.gravity;
    j.acc += j.rate * dt;
    // a slowly wagging nozzle: the stream snakes instead of drawing a ruler line
    while (j.acc >= 1) {
      j.acc -= 1;
      const tau = j.acc / j.rate, te = j.t - tau;       // how long ago this droplet left the pore
      const wx = j.wag * Math.sin(j.phase + te * 19), wy = j.wag * 0.75 * Math.cos(j.phase * 1.7 + te * 14);
      const e = j.spread, s = sp * (e > 0.3 ? 0.55 + 0.6 * Math.random() : 0.97 + 0.06 * Math.random());
      // the spray cone is a correlated wander (neighbouring droplets leave in nearly the same direction, so the
      // stream reads as one curving rope) plus a little independent scatter
      if (e > 0.3) { j.jx = (Math.random() - 0.5) * e * 1.1; j.jy = (Math.random() - 0.5) * e * 1.1; }       // a spray: every droplet its own way (a correlated row read as a string of beads)
      else { j.jx = j.jx * 0.86 + (Math.random() - 0.5) * e * 0.5; j.jy = j.jy * 0.86 + (Math.random() - 0.5) * e * 0.5; }
      let vx = (j.dx + wx + j.jx + (Math.random() - 0.5) * e * 0.12) * s, vy = (j.dy + wy + j.jy + (Math.random() - 0.5) * e * 0.12) * s, vz = j.dz * s;
      const blood = clamp(j.blood + j.bloodRamp * k, 0, 1);
      // a wide cone is a spray of separate fine droplets; only a coherent squirt is one connected stream
      // (linking a spray gave a fan of sausages branching out of the pore)
      const spray = e > 0.3;
      if (spray) {
        // a fine cone: three or four small droplets (long-tailed sizes) for each one asked for, some of them clear serum
        const nS = 3 + (Math.random() < 0.5 ? 1 : 0);
        for (let q = 0; q < nS; q++) {
          const u = Math.random(), rr = j.r * (0.12 + 0.30 * u * u * u + 0.10 * Math.random()), s2 = 0.75 + 0.5 * Math.random();
          const ox = (Math.random() - 0.5) * e * 0.9, oy = (Math.random() - 0.5) * e * 0.9, clear = Math.random() < 0.3;
          this._air(j.x + vx * tau, j.y + vy * tau, j.z + vz * tau, (vx + ox * s) * s2, (vy + oy * s) * s2, vz * s2 + g[2] * tau, rr,
            clear ? blood * 0.3 : blood, clear ? 0.8 : j.serum, clear ? 0.15 : j.visc, 0, 0);
        }
      } else {
        const id = this._air(j.x + vx * tau, j.y + vy * tau, j.z + vz * tau + 0.5 * g[2] * tau * tau, vx, vy, vz + g[2] * tau,
          j.r * (0.96 + 0.08 * Math.random()) * (1 - 0.3 * k), blood, j.serum, j.visc, j.splash ? 2 : 0, j.last);
        // Rayleigh break-up: every few droplets the ligament necks down and pinches off a little after leaving the pore
        if (id) { const sl = this.slotOf[id]; j.run = (j.run || 0) + 1; if (sl >= 0 && j.run >= 6 && Math.random() < 0.035 * (j.run - 4)) { this.abrk[sl] = 0.11 + 0.20 * Math.random(); j.run = 0; } }
        j.last = id;
      }
    }
    if (j.left <= 0) j.live = false;
  }

  _stepAir(dt) {
    const g = CONFIG.gravity, D = this.deform, cam = this.r.camera ? this.r.camera.position : null;
    const drag = Math.exp(-0.8 * dt);
    for (let i = this.nA - 1; i >= 0; i--) {
      this.aage[i] += dt;
      if (this.aflag[i] & 1) {
        // heading for the lens: no gravity, grows as it approaches
        this.ax[i] += this.avx[i] * dt; this.ay[i] += this.avy[i] * dt; this.az[i] += this.avz[i] * dt;
        const d = cam ? Math.hypot(cam.x - this.ax[i], cam.y - this.ay[i], cam.z - this.az[i]) : 0;
        if (!cam || d < this.r.cam.dist * 0.45 || this.aage[i] > 1.2) {
          const s = this.r.worldToScreen(this.ax[i], this.ay[i], this.az[i]);
          const u = s.x / this.r.cssW, v = 1 - s.y / this.r.cssH, r = this.ar[i], b = this.abl[i], se = this.ase[i];
          this._removeAir(i);
          this.lens.add(u, v, r, b, se);
          this.bus.emit('lens', { x: u, y: v, r, kind: kindName(b, se), bloodMix: b });
        }
        continue;
      }
      let vx = this.avx[i] + g[0] * dt, vy = this.avy[i] + g[1] * dt, vz = this.avz[i] + g[2] * dt;
      vx *= drag; vy *= drag; vz *= drag;
      const x = this.ax[i] + vx * dt, y = this.ay[i] + vy * dt, z = this.az[i] + vz * dt;
      this.avx[i] = vx; this.avy[i] = vy; this.avz[i] = vz; this.ax[i] = x; this.ay[i] = y; this.az[i] = z;
      if (vz >= 0) continue;
      const r = this.ar[i], floor = D.heightAt(x, y) + r * 0.4;
      if (z >= floor) continue;
      // ---- impact
      const sp = Math.hypot(vx, vy, vz), hs = Math.hypot(vx, vy), b = this.abl[i], se = this.ase[i], vis = this.avis[i], fl = this.aflag[i];
      this._removeAir(i);
      if ((fl & 2) && sp > 3.2 && r > 0.03) {
        const n = Math.random() < 0.45 ? 1 : 0;
        for (let k = 0; k < n; k++) {
          const a = Math.random() * 6.283, s = sp * (0.15 + Math.random() * 0.2);
          this._air(x, y, floor + 0.02, vx * 0.25 + Math.cos(a) * s, vy * 0.25 + Math.sin(a) * s, 1.2 + Math.random() * 1.2, r * (0.18 + Math.random() * 0.22), b, se, vis, 0, 0);
        }
        this.bus.emit('splat', { x, y, speed: sp, r, kind: kindName(b, se), bloodMix: b });
      }
      // flattens and smears along its direction of travel, wets the skin around the impact
      const st = Math.min((fl & 2) ? 1.9 : 0.3, hs * 0.16), ih = hs > 1e-4 ? 1 / hs : 0;
      if (sp > 2.2) this.stain(x, y, r * (1.6 + 0.12 * sp), (1 - b) * (1 - se) * 0.10, b * 0.16, 0.30, Math.atan2(vy, vx), st * 0.6);
      // fine spray does not sit on the skin as a field of round pearls: most of it only wets the skin (a speck of sheen),
      // the rest lands as thin flat lenses, half of them clear serum
      if (!(fl & 2) && r < 0.022) {
        if (Math.random() < 0.68) { this.stain(x, y, Math.max(r * 2.2, 0.02), (1 - b) * (1 - se) * 0.16, b * 0.30, 0.45, 0, 0); continue; }
        const clear = Math.random() < 0.5;
        this._land(x, y, vx * 0.1, vy * 0.1, Math.max(r * 1.25, 0.012), 0.62, clear ? b * 0.4 : b, clear ? Math.max(se, 0.7) : se, vis, vx * ih * st, vy * ih * st);
        continue;
      }
      // a stream that lands as a row of hits joins up into one streak: bridge to the nearest fresh landing
      // (only between droplets of a coherent squirt: bridging to stray splashes drew stick figures)
      const rl = this._recent; let bj = -1, bd = 36 * r * r;
      if (fl & 2) for (let k = 0; k < 48; k += 3) {
        if (this.clock - rl[k + 2] > 0.22) continue;
        const ex = rl[k] - x, ey = rl[k + 1] - y, d2 = ex * ex + ey * ey;
        if (d2 < bd) { bd = d2; bj = k; }
      }
      if (fl & 2) { const rk = this._recentI; this._recentI = (rk + 3) % 48; rl[rk] = x; rl[rk + 1] = y; rl[rk + 2] = this.clock; }
      if (bj >= 0 && bd > 1.2 * r * r && !(sp > 3.2 && hs < 1.5)) {
        const d = Math.sqrt(bd), sl = Math.min(2.2, d / (2 * r) - 0.3), ex = (rl[bj] - x) / d, ey = (rl[bj + 1] - y) / d;
        this._land(x + ex * d * 0.5, y + ey * d * 0.5, vx * 0.1, vy * 0.1, r * 1.1, 1, b, se, vis, ex * sl, ey * sl);
      } else
        this._land(x + vx * ih * r * st * 0.5, y + vy * ih * r * st * 0.5, vx * 0.18, vy * 0.18, r * (1.0 + Math.min(0.12, sp * 0.01)), 1, b, se, vis, vx * ih * st, vy * ih * st);
    }
  }

  _stepLanded(dt) {
    let n = this.nL; if (!n) { this._awakeL = 0; return false; }
    const lx = this.lx, ly = this.ly, lr = this.lr, lrest = this.lrest, lwipe = this.lwipe;
    let awake = 0;
    for (let i = 0; i < n; i++) if (lrest[i] <= REST || lwipe[i]) awake++;
    this._awakeL = awake;
    if (!awake) return false;
    const D = this.deform, g = CONFIG.gravity;
    // ---- spatial hash of everything on the skin
    const cs = this.cellStart, ci = this.cellIdx, pc = this.pcell;
    cs.fill(0);
    for (let i = 0; i < n; i++) {
      let cx = (lx[i] - GX0) / CELL | 0, cy = (ly[i] - GY0) / CELL | 0;
      cx = cx < 0 ? 0 : cx >= GW ? GW - 1 : cx; cy = cy < 0 ? 0 : cy >= GH ? GH - 1 : cy;
      const c = cy * GW + cx; pc[i] = c; cs[c]++;
    }
    for (let c = 1, m = GW * GH; c < m; c++) cs[c] += cs[c - 1];
    cs[GW * GH] = n;
    for (let i = n - 1; i >= 0; i--) ci[--cs[pc[i]]] = i;      // cs[c] is now the start of cell c (and cs[c+1] its end)
    const lvx = this.lvx, lvy = this.lvy, lr0 = this.lr0, lamt = this.lamt, lage = this.lage, lbl = this.lbl, lse = this.lse, lvis = this.lvis, lsx = this.lsx, lsy = this.lsy, ltr = this.ltr;
    const dr = Math.exp(-9 * dt), e = 0.03;
    for (let i = n - 1; i >= 0; i--) {
      if (lwipe[i]) {
        lamt[i] -= dt * (lwipe[i] === 2 ? 2.6 : 5.5);
        lx[i] += lvx[i] * dt; ly[i] += lvy[i] * dt; lvx[i] *= dr; lvy[i] *= dr;
        if (lamt[i] <= 0.03) { this._removeLanded(i); n = this.nL; }
        continue;
      }
      lage[i] += dt;
      if (lrest[i] > REST) continue;
      const x = lx[i], y = ly[i], age = lage[i], vis = lvis[i], blood = lbl[i], serum = lse[i], r = lr[i];
      // ---- neighbours push apart so a fed blob grows into a mound; the mound slumps as it ages
      const slump = 1 - Math.exp(-age / (0.5 + 4.5 * vis));
      const kk = 0.33 + 0.15 * slump;                 // packing: pus piles up into a mound instead of spreading into a wide thin sheet
      let crowd = 0, px = 0, py = 0;
      const c = pc[i], cx = c % GW, cy = (c / GW) | 0;
      for (let gy = cy > 0 ? cy - 1 : 0, gy1 = cy < GH - 1 ? cy + 1 : cy; gy <= gy1; gy++) {
        for (let gx = cx > 0 ? cx - 1 : 0, gx1 = cx < GW - 1 ? cx + 1 : cx; gx <= gx1; gx++) {
          const cc = gy * GW + gx;
          for (let q = cs[cc], q1 = cs[cc + 1]; q < q1; q++) {
            const j = ci[q]; if (j === i || j >= n) continue;
            const dx = x - lx[j], dy = y - ly[j], rr = r + lr[j], d2 = dx * dx + dy * dy;
            if (d2 > rr * rr) continue;
            const d = Math.sqrt(d2) + 1e-5;
            crowd += lamt[j] * (1 - d / rr);
            const min = rr * kk;
            if (d < min) {
              const f = (min - d) / d * 6 * dt;
              px += dx * f; py += dy * f;
              if (lrest[j] > REST && d < min * 0.6) lrest[j] = 0.5;
            }
          }
        }
      }
      // ---- gravity along the local slope, against a yield stress: pus stays put, blood runs once enough of it has pooled
      const gx = (D.heightAt(x + e, y) - D.heightAt(x - e, y)) / (2 * e), gy = (D.heightAt(x, y + e) - D.heightAt(x, y - e)) / (2 * e);
      const fx = g[0] + g[2] * gx, fy = g[1] + g[2] * gy;
      const drive = Math.hypot(fx, fy) * (0.45 + 0.4 * crowd);
      const yieldS = 0.9 + 6.0 * vis;
      let vx = lvx[i], vy = lvy[i];
      if (drive > yieldS) {
        const mob = (0.012 + 0.075 * blood + 0.10 * serum) * Math.exp(-age / 6) * (0.5 + r * 8) * Math.min(2.5, drive / yieldS - 0.6);
        vx += fx * mob * dt * 4; vy += fy * mob * dt * 4;
      }
      vx *= dr; vy *= dr;
      const mx = vx * dt + px, my = vy * dt + py;
      lx[i] = x + mx; ly[i] = y + my; lvx[i] = vx; lvy[i] = vy;
      lr[i] = lr0[i] * (1 + 0.10 * (1 - Math.exp(-age * 1.6)) + 0.05 * slump);
      // a streak relaxes into a round bead, slowly
      const rel = Math.exp(-dt * (0.15 + 0.9 * (1 - vis)));
      lsx[i] *= rel; lsy[i] *= rel;
      // a run leaves a trail
      const sp = Math.abs(vx) + Math.abs(vy);
      if (sp > 0.03) {
        ltr[i] += Math.hypot(mx, my);
        if (ltr[i] > r * 0.8) {
          ltr[i] = 0;
          this.stain(x, y, r * 0.8, (1 - blood) * (1 - serum) * 0.22, blood * 0.42, 0.35, 0, 0);
          if (lamt[i] > 0.55) lamt[i] *= 0.985;
        }
      }
      if (sp < 0.004 && px * px + py * py < 1e-9 && age > 1.2 + 3.5 * vis) lrest[i] += dt; else lrest[i] = 0;
    }
    return true;
  }

  _uploadLanded() {
    const n = this.nL, a = this.iPos.array, b = this.iMix.array, c = this.iStr.array;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < n; i++) {
      const o = i * 4, x = this.lx[i], y = this.ly[i], r = this.lr[i], age = this.lage[i], sx = this.lsx[i], sy = this.lsy[i];
      a[o] = x; a[o + 1] = y; a[o + 2] = r; a[o + 3] = this.lamt[i] * Math.min(1, age * 8 + 0.35);
      b[o] = this.lbl[i]; b[o + 1] = this.lse[i]; b[o + 2] = Math.min(1, age / 30); b[o + 3] = 0;
      c[i * 2] = sx; c[i * 2 + 1] = sy;
      const ext = r * 3.2 * (1 + Math.abs(sx) + Math.abs(sy));
      if (x - ext < x0) x0 = x - ext; if (y - ext < y0) y0 = y - ext; if (x + ext > x1) x1 = x + ext; if (y + ext > y1) y1 = y + ext;
    }
    this.iPos.needsUpdate = this.iMix.needsUpdate = this.iStr.needsUpdate = true;
    this.splatGeo.instanceCount = n;
    this._lDirty = false;
    // everything wet lives inside this box: the fluid layer draws nothing outside it
    const s = this._sb;
    if (this.stainActive || this.stamps.n) { if (s[0] < x0) x0 = s[0]; if (s[1] < y0) y0 = s[1]; if (s[2] > x1) x1 = s[2]; if (s[3] > y1) y1 = s[3]; }
    if (x1 < x0) this.box.set(0, 0, 0, 0); else this.box.set(x0, y0, x1, y1);
  }

  _uploadAir() {
    const am = this.airMesh, n = this.nA;
    am.count = n;
    if (!n) { if (this.streamMesh.visible) { this.streamMesh.visible = false; this.streamMesh.geometry.setDrawRange(0, 0); } return; }
    this._buildStreams();
    const M = am.instanceMatrix.array, X = this.aMix.array, inC = this._inChain;
    for (let i = 0; i < n; i++) {
      const o = i * 16, m = i * 4;
      if (inC[i]) {                 // drawn as part of a stream tube
        for (let k = 0; k < 16; k++) M[o + k] = 0;
        M[o + 15] = 1; X[m] = X[m + 1] = X[m + 2] = 0; X[m + 3] = 1;
        continue;
      }
      const x = this.ax[i], y = this.ay[i], z = this.az[i], vx = this.avx[i], vy = this.avy[i], vz = this.avz[i];
      let r = this.ar[i], ax, ay, az, hl, stretch = 1;
      const sp = Math.hypot(vx, vy, vz);
      if (sp > 1e-4) { ax = vx / sp; ay = vy / sp; az = vz / sp; } else { ax = 0; ay = 0; az = 1; }
      const grow = (this.aflag[i] & 1) ? 1 + this.aage[i] * 2.0 : 1;
      if ((this.aflag[i] & 2) && this.aid[i]) r *= 0.72;      // a piece that came off a stream is a small drop, not a ball the width of the jet
      // (a drop coming straight down is nearly round: drawn 2.5x long it stood in the pool as an upright thorn)
      stretch = 1 + Math.min(az < 0 ? 1.5 + 1.25 * az : 1.5, sp * 0.27);
      const q = 1 / Math.sqrt(stretch);
      hl = r * grow * stretch; r = r * grow * q;
      // orthonormal basis around the axis
      let ux, uy, uz;
      const h = Math.hypot(ax, ay);
      if (h > 1e-3) { ux = ay / h; uy = -ax / h; uz = 0; } else { ux = 1; uy = 0; uz = 0; }
      const wx = ay * uz - az * uy, wy = az * ux - ax * uz, wz = ax * uy - ay * ux;
      M[o] = ux * r; M[o + 1] = uy * r; M[o + 2] = uz * r; M[o + 3] = 0;
      M[o + 4] = wx * r; M[o + 5] = wy * r; M[o + 6] = wz * r; M[o + 7] = 0;
      M[o + 8] = ax * hl; M[o + 9] = ay * hl; M[o + 10] = az * hl; M[o + 11] = 0;
      M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1;
      X[m] = this.abl[i]; X[m + 1] = this.ase[i]; X[m + 2] = this.aseed[i]; X[m + 3] = stretch;
    }
    am.instanceMatrix.needsUpdate = true; this.aMix.needsUpdate = true;
  }

  /** Droplets of one squirt -> one swept tube: Catmull-Rom through the droplets, radius smoothed over 5 nodes,
   *  necking where the ligament is stretched, round caps, and the tail tied to the pore while the jet runs. */
  _buildStreams() {
    const n = this.nA, nx = this._nx, inC = this._inChain, anc = this._anchor;
    for (let i = 0; i < n; i++) { nx[i] = -1; inC[i] = 0; anc[i] = -1; }
    let any = false;
    for (let i = 0; i < n; i++) {
      const lk = this.alink[i]; if (!lk) continue;
      const j = this.slotOf[lk];
      if (j < 0 || this.aid[j] !== lk || j >= n || nx[j] >= 0) { this.alink[i] = 0; continue; }
      const d = Math.hypot(this.ax[j] - this.ax[i], this.ay[j] - this.ay[i], this.az[j] - this.az[i]);
      if (d > this.ar[i] * (5 + 22 * this.avis[i])) { this.alink[i] = 0; continue; }       // snapped for good
      if (this.abrk[i] > 0 && this.aage[i] > this.abrk[i]) { this.alink[i] = 0; continue; }  // necked down and pinched off
      nx[j] = i; inC[i] = 2; any = true;                                                    // 2 = has a parent
    }
    // the newest droplet of a running jet stays joined to the pore
    for (let k = 0; k < NJ; k++) {
      const j = this.jets[k]; if (!j.live || j.well || !j.last) continue;
      const sl = this.slotOf[j.last];
      if (sl >= 0 && sl < n && this.aid[sl] === j.last && !(this.aflag[sl] & 1)) { anc[sl] = k; any = true; }
    }
    // ---- render-only bridging: a jet is many short chains (a link is missing every 8-13 droplets); drawn one by
    //      one, each got its own tapered ends and caps = a row of pearls. Where the tail of one chain sits right
    //      next to the head of another, draw them as ONE tube. alink is not touched: the simulation is unchanged.
    if (any) {
      const ch = this._ch || (this._ch = new Int16Array(nx.length));
      for (let i = 0; i < n; i++) ch[i] = -1;
      for (let h = 0; h < n; h++) { if (inC[h] === 2) continue; let k = h, g = 0; while (k >= 0 && g++ < n) { ch[k] = h; k = nx[k]; } }
      for (let i = 0; i < n; i++) {
        if (inC[i] === 2 || (this.aflag[i] & 1)) continue;          // i: head (oldest droplet) of a chain, or a lone droplet
        const iChain = nx[i] >= 0 || anc[i] >= 0;
        let best = -1, bd = 1e9;
        for (let j = 0; j < n; j++) {
          if (j === i || nx[j] >= 0 || anc[j] >= 0 || ch[j] === ch[i] || (this.aflag[j] & 1)) continue;   // j: a free tail
          if (!iChain && !(inC[j] === 2)) continue;                 // never join two lone droplets (spray)
          const d = Math.hypot(this.ax[j] - this.ax[i], this.ay[j] - this.ay[i], this.az[j] - this.az[i]);
          if (d < bd && d < 2.0 * (this.ar[i] + this.ar[j])) { bd = d; best = j; }
        }
        if (best < 0) continue;
        nx[best] = i; inC[i] = 2;
        const id = ch[best]; let k = i, g = 0; while (k >= 0 && g++ < n) { ch[k] = id; k = nx[k]; }
      }
    }
    const sm = this.streamMesh, geo = sm.geometry;
    if (!any) { if (sm.visible) { sm.visible = false; geo.setDrawRange(0, 0); } return; }
    const cp = this._cp, rg = this._rg;
    let nr = 0, ni = 0;
    this._nv = 0;
    const I = this.sIdx.array;
    const S1 = SSIDE + 1;
    for (let h = 0; h < n; h++) {
      if (inC[h] === 2) continue;                       // not a head
      if (nx[h] < 0 && anc[h] < 0) continue;            // a lone droplet
      // ---- collect the chain, oldest (leading tip) first
      let m = 0, k = h, last = h;
      while (k >= 0 && m < NA) {
        const o = m * 6;
        cp[o] = this.ax[k]; cp[o + 1] = this.ay[k]; cp[o + 2] = this.az[k]; cp[o + 3] = this.ar[k]; cp[o + 4] = this.abl[k]; cp[o + 5] = this.ase[k];
        // material noise (travels with the droplet) and how far the ligament behind this droplet has necked down
        this._cs[m] = this.aseed[k];
        this._cn[m] = this.abrk[k] > 0 && this.alink[k] ? Math.min(1, this.aage[k] / this.abrk[k]) : 0;
        inC[k] = inC[k] || 1; m++; last = k; k = nx[k];
      }
      if (anc[last] >= 0) {
        const j = this.jets[anc[last]], o = m * 6, q = o - 6;
        const d = Math.hypot(j.x - cp[q], j.y - cp[q + 1], j.z - cp[q + 2]);
        this._cs[m] = 0.5; this._cn[m] = 0;
        if (d > cp[q + 3] * 0.35) { cp[o] = j.x; cp[o + 1] = j.y; cp[o + 2] = j.z - 0.03; cp[o + 3] = cp[q + 3] * 0.92; cp[o + 4] = cp[q + 4]; cp[o + 5] = cp[q + 5]; m++; }
      }
      if (m < 2) { inC[h] = 0; continue; }              // nothing to join to: draw it as a droplet
      const vis = this.avis[h], seed = this.aseed[h], cr = this._cr;
      // ---- centreline: one relaxation pass (independent scatter of the droplets read as kinks / beads)
      if (m > 3) for (let pass = 0; pass < 3; pass++) {
        let px = cp[0], py = cp[1], pz = cp[2];
        for (let q = 1; q < m - 1; q++) {
          const o = q * 6, x = cp[o], y = cp[o + 1], z = cp[o + 2];
          cp[o] = 0.25 * px + 0.5 * x + 0.25 * cp[o + 6]; cp[o + 1] = 0.25 * py + 0.5 * y + 0.25 * cp[o + 7]; cp[o + 2] = 0.25 * pz + 0.5 * z + 0.25 * cp[o + 8];
          px = x; py = y; pz = z;
        }
      }
      // ---- radius: wide mean of the droplets, thinned where the ligament is stretched (volume is conserved,
      //      roughly). Both the mean and the stretch are taken over several droplets: per-droplet values = beads.
      for (let q = 0; q < m; q++) {
        let acc = 0, w = 0;
        for (let t = -3; t <= 3; t++) { const u = q + t; if (u < 0 || u >= m) continue; const ww = 4 - (t < 0 ? -t : t); acc += cp[u * 6 + 3] * ww; w += ww; }
        const r0 = acc / w;
        const i0 = q - 2 < 0 ? 0 : q - 2, i1 = q + 2 > m - 1 ? m - 1 : q + 2;
        let span = 0;
        for (let u = i0; u < i1; u++) { const o = u * 6; span += Math.hypot(cp[o + 6] - cp[o], cp[o + 7] - cp[o + 1], cp[o + 8] - cp[o + 2]); }
        span /= Math.max(1, i1 - i0);
        const maxL = r0 * (5 + 22 * vis);
        cr[q] = r0 * Math.max(0.30, Math.min(1.08, 1.12 / Math.sqrt(1 + 0.55 * span / r0)) * (1 - 0.40 * Math.min(1, span / maxL)));
      }
      // a real squirt is never a caulk bead: its width wanders (material noise), it necks where it is about to pinch
      // off, the leading end is a drawn-out point and a free tail thins to a string
      {
        const cs = this._cs, cn = this._cn, anchored = anc[last] >= 0;
        for (let q = 0; q < m; q++) {
          // (long wavelengths only: width changing from one droplet to the next read as bamboo / a string of beads)
          let a = 0, w = 0;
          for (let t = -4; t <= 4; t++) { const u = q + t; if (u < 0 || u >= m) continue; const ww = 5 - (t < 0 ? -t : t); a += cs[u] * ww; w += ww; }
          let f = 0.62 + 0.95 * (a / w - 0.5) * 1.6 + 0.38;
          f = f < 0.45 ? 0.45 : f > 1.3 ? 1.3 : f;
          const nk = Math.max(cn[q], q < m - 1 ? cn[q + 1] : 0);
          f *= 1 - 0.80 * nk * nk;
          let t = q / 2.4; if (t < 1) f *= 0.42 + 0.58 * t * t * (3 - 2 * t);
          if (!anchored) { t = (m - 1 - q) / 3.5; if (t < 1) f *= 0.20 + 0.80 * t * t * (3 - 2 * t); }
          cr[q] *= f;
        }
      }
      if (m > 2) for (let pass = 0; pass < 3; pass++) { let pr = cr[0]; for (let q = 1; q < m - 1; q++) { const r = cr[q]; cr[q] = 0.25 * pr + 0.5 * r + 0.25 * cr[q + 1]; pr = r; } }
      const rings0 = nr;
      // ---- body rings
      let arc = 0;
      for (let s = 0; s < m - 1 && nr < SRING - 10; s++) {
        const a = Math.max(s - 1, 0) * 6, b = s * 6, c = (s + 1) * 6, d = Math.min(s + 2, m - 1) * 6;
        const len = Math.hypot(cp[c] - cp[b], cp[c + 1] - cp[b + 1], cp[c + 2] - cp[b + 2]);
        const rb = cr[s], rc = cr[s + 1];
        const sub = len > 2.4 * rb ? 3 : len > 1.0 * rb ? 2 : 1;
        for (let t = 0; t < sub + (s === m - 2 ? 1 : 0) && nr < SRING - 6; t++) {
          const u = t / sub, u2 = u * u, u3 = u2 * u;
          const w0 = -0.5 * u3 + u2 - 0.5 * u, w1 = 1.5 * u3 - 2.5 * u2 + 1, w2 = -1.5 * u3 + 2 * u2 + 0.5 * u, w3 = 0.5 * u3 - 0.5 * u2;
          const o = nr * 8;
          rg[o] = w0 * cp[a] + w1 * cp[b] + w2 * cp[c] + w3 * cp[d];
          rg[o + 1] = w0 * cp[a + 1] + w1 * cp[b + 1] + w2 * cp[c + 1] + w3 * cp[d + 1];
          rg[o + 2] = w0 * cp[a + 2] + w1 * cp[b + 2] + w2 * cp[c + 2] + w3 * cp[d + 2];
          rg[o + 3] = rb + (rc - rb) * u; rg[o + 4] = cp[b + 4] + (cp[c + 4] - cp[b + 4]) * u; rg[o + 5] = cp[b + 5] + (cp[c + 5] - cp[b + 5]) * u;
          rg[o + 6] = arc + len * u; rg[o + 7] = 0;
          nr++;
        }
        arc += len;
      }
      const cnt = nr - rings0;
      if (cnt < 2) { nr = rings0; continue; }
      // the leading tip is a slightly fatter, rounded head (the front of a squirt piles up)

      // ---- vertices: parallel-transported frame, hemispherical caps at both ends
      let first = true;
      const v0 = this._nv;
      let rowCount = 0;
      for (let q = 0; q < cnt; q++) {
        const o = (rings0 + q) * 8, oa = (rings0 + Math.max(q - 1, 0)) * 8, ob = (rings0 + Math.min(q + 1, cnt - 1)) * 8;
        let tx = rg[ob] - rg[oa], ty = rg[ob + 1] - rg[oa + 1], tz = rg[ob + 2] - rg[oa + 2];
        const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
        if (first) {
          if (Math.abs(tz) < 0.9) { this._ux = ty; this._uy = -tx; this._uz = 0; } else { this._ux = 1; this._uy = 0; this._uz = 0; }
          first = false;
        }
        const dt_ = this._ux * tx + this._uy * ty + this._uz * tz; this._ux -= tx * dt_; this._uy -= ty * dt_; this._uz -= tz * dt_;
        const ul = Math.hypot(this._ux, this._uy, this._uz) || 1; this._ux /= ul; this._uy /= ul; this._uz /= ul;
        const rad = rg[o + 3];
        if (q === 0) for (let c = 0; c < 3; c++) { const a = CAPS[c]; this._sRing(rg[o] - tx * rad * a, rg[o + 1] - ty * rad * a, rg[o + 2] - tz * rad * a, rad * Math.sqrt(1 - a * a), tx, ty, tz, 1, o, seed); rowCount++; }
        this._sRing(rg[o], rg[o + 1], rg[o + 2], rad, tx, ty, tz, 0, o, seed); rowCount++;
        if (q === cnt - 1) for (let c = 2; c >= 0; c--) { const a = CAPS[c]; this._sRing(rg[o] + tx * rad * a, rg[o + 1] + ty * rad * a, rg[o + 2] + tz * rad * a, rad * Math.sqrt(1 - a * a), tx, ty, tz, 1, o, seed); rowCount++; }
      }
      for (let rI = 0; rI < rowCount - 1; rI++) {
        const a = v0 + rI * S1, b = a + S1;
        for (let sdi = 0; sdi < SSIDE; sdi++) {
          I[ni++] = a + sdi; I[ni++] = b + sdi; I[ni++] = a + sdi + 1;
          I[ni++] = a + sdi + 1; I[ni++] = b + sdi; I[ni++] = b + sdi + 1;
        }
      }
      nr += 6;       // budget for the cap rows
    }
    const nv = this._nv;
    if (!ni) { if (sm.visible) { sm.visible = false; geo.setDrawRange(0, 0); } return; }
    this._sRange(this.sPos, nv * 3); this._sRange(this.sNrm, nv * 3); this._sRange(this.sMix, nv * 4); this._sRange(this.sL, nv * 3); this._sRange(this.sIdx, ni);
    geo.setDrawRange(0, ni); sm.visible = true;
    this._sVerts = nv; this._sTris = ni / 3;
  }
  // one ring of stream vertices around (cx, cy, cz); capK != 0: the ring belongs to the cap centred on ring 'o'
  _sRing(cx, cy, cz, rad, tx, ty, tz, capK, o, seed) {
    const rg = this._rg, P = this.sPos.array, N = this.sNrm.array, MX = this.sMix.array, LL = this.sL.array;
    const ux = this._ux, uy = this._uy, uz = this._uz;
    const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
    const ccx = rg[o], ccy = rg[o + 1], ccz = rg[o + 2];
    let nv = this._nv;
    for (let sdi = 0; sdi <= SSIDE; sdi++) {
      const ca = SCOS[sdi], sa = SSIN[sdi];
      const dx = ux * ca + wx * sa, dy = uy * ca + wy * sa, dz = uz * ca + wz * sa;
      const p = nv * 3, q = nv * 4;
      const X = cx + dx * rad, Y = cy + dy * rad, Z = cz + dz * rad;
      P[p] = X; P[p + 1] = Y; P[p + 2] = Z;
      if (capK) { const lx = X - ccx, ly = Y - ccy, lz = Z - ccz, ll = Math.hypot(lx, ly, lz) || 1; N[p] = lx / ll; N[p + 1] = ly / ll; N[p + 2] = lz / ll; }
      else { N[p] = dx; N[p + 1] = dy; N[p + 2] = dz; }
      MX[q] = rg[o + 4]; MX[q + 1] = rg[o + 5]; MX[q + 2] = seed; MX[q + 3] = -1;
      LL[p] = ca * 0.5; LL[p + 1] = sa * 0.5; LL[p + 2] = rg[o + 6] * 1.4;
      nv++;
    }
    this._nv = nv;
  }
  // upload only what was written (one persistent range object per attribute: nothing is allocated per frame)
  _sRange(a, cnt) {
    const ro = a._ro || (a._ro = { start: 0, count: 0 });
    ro.start = 0; ro.count = cnt;
    if (a.updateRanges) { if (a.updateRanges.length === 0) a.updateRanges.push(ro); }
    else if (a.updateRange) { a.updateRange.offset = 0; a.updateRange.count = cnt; }
    a.needsUpdate = true;
  }

  // ================================================================================== wiping
  /** One dab of the wipe pad at (x, y). Call it along the stroke: every pass picks up part of what is there,
   *  drags the rest along and leaves a thin film that dries by itself. Returns the number of blobs touched. */
  wipeAt(x, y, r) {
    let dx = 0, dy = 0, moved = 0;
    if (this._wt !== undefined && this.clock - this._wt < 0.25) { dx = x - this._wx; dy = y - this._wy; moved = Math.hypot(dx, dy); if (moved > 1e-4) { dx /= moved; dy /= moved; } }
    this._wx = x; this._wy = y; this._wt = this.clock;
    const ang = Math.atan2(dy, dx), drag = Math.min(moved, r) * 0.22;
    // every pass of the pad picks up roughly 60 %: how much depends on how far it travelled over the blob
    // (one real pass of the pad takes about 80 % of a blob; what is left is a film, and a blob that has been crossed is gone)
    const keep = Math.exp(-1.5 * Math.min(moved, r) / r) * (moved > 1e-4 ? 1 : 0.9);
    if (this.lens.count && moved > 1e-4) this.lens.wipeAll();
    this._erase(x, y, r * 0.8, 0.25 * (1 - keep) + 0.02);
    let n = 0, film = 0;
    for (let i = 0; i < this.nL; i++) {
      if (this.lwipe[i] === 1) continue;
      const ex = this.lx[i] - x, ey = this.ly[i] - y, rr = r + this.lr[i];
      if (ex * ex + ey * ey > rr * rr) continue;
      n++;
      const b = this.lbl[i], se = this.lse[i], a = this.lamt[i], lost = a * (1 - keep);
      // what the pad leaves behind
      if ((film++ % 3) === 0 && lost > 0.004) this.stain(this.lx[i] + dx * drag, this.ly[i] + dy * drag, this.lr[i] * 1.6, (1 - b) * (1 - se) * 0.9 * lost, b * 1.6 * lost, 0.10 + 1.6 * lost, ang, 1.2);
      this.lamt[i] = a * keep;
      this.lx[i] += dx * drag; this.ly[i] += dy * drag;
      this.lvx[i] = dx * 0.4; this.lvy[i] = dy * 0.4;
      const st = Math.min(1.6, Math.hypot(this.lsx[i], this.lsy[i]) + moved / r * 0.5);
      this.lsx[i] = dx * st; this.lsy[i] = dy * st;
      // satellites and anything already thinned go with the pad at once
      this.lrest[i] = 0; this.lwipe[i] = (this.lamt[i] < 0.5 || this.lr[i] < 0.024) ? 1 : 0;
      this.lage[i] = Math.max(this.lage[i], 1);
    }
    if (n) this._lDirty = true;
    else if (moved > 1e-4) this.stain(x, y, r * 0.5, 0, 0, 0.06, ang, 0);       // a damp pad leaves a faint sheen even on clean skin
    return n;
  }
  wipeAll() {
    let n = 0;
    for (let i = 0; i < this.nL; i++) {
      if (this.lwipe[i]) continue;
      const b = this.lbl[i], se = this.lse[i];
      if ((i & 1) === 0) this.stain(this.lx[i], this.ly[i], this.lr[i] * 1.8, (1 - b) * (1 - se) * 0.06, b * 0.12, 0.34, 0, 0);
      this.lwipe[i] = 2; this.lrest[i] = 0; n++;
    }
    for (let i = this.nA - 1; i >= 0; i--) if (!(this.aflag[i] & 1)) this._removeAir(i);
    for (let k = 0; k < NJ; k++) this.jets[k].live = false;
    if (n) this._lDirty = true;
    return n;
  }
  /** new client: drop everything at once (landed + airborne matter, emitters, lens drops and the stain map) */
  clear() {
    this.nL = 0; this.nA = 0;
    for (let k = 0; k < NJ; k++) this.jets[k].live = false;
    this.stamps.n = 0; this.erases.n = 0;
    { const L = this.lens; L.live.fill(0); L.a.fill(0); L.count = 0; }
    if (this.stainActive || this._stainInit) { this.stainActive = false; this._stainInit = false; this._stainPass(null); }
    const b = this._sb; b[0] = b[1] = 1e9; b[2] = b[3] = -1e9;
    this._peakWet = 0;
    this._wt = undefined; this._lDirty = true; this._aDirty = true; this._prevActive = true; this.active = true;
  }
  /** how much wipeable matter is lying on the skin, 0..1. Relative to the most this session ever had lying around
   *  (a big eruption used to pin this at 1 until ~90 % was gone, so the progress ring never moved while wiping). */
  residue() {
    let wet = 0;
    for (let i = 0; i < this.nL; i++) if (!this.lwipe[i]) wet += Math.min(1, this.lamt[i] * (this.lr[i] / 0.035));
    if (wet > this._peakWet) this._peakWet = wet;
    return Math.min(1, wet / Math.max(14, Math.min(this._peakWet, 70) * 0.25 + this._peakWet * 0.75));
  }
  count() { return this.nL + this.nA; }
  stats() {
    let jets = 0; for (let k = 0; k < NJ; k++) if (this.jets[k].live) jets++;
    return {
      landed: this.nL, landedAwake: this._awakeL, landedCap: NL, air: this.nA, airCap: NA, emitters: jets, lensDrops: this.lens.count,
      stain: this.stainActive, drawCalls: (this.nL > 0 || this.stainActive ? 1 : 0) + (this.nA > 0 ? 1 : 0), fieldSplats: this.nL, simMs: +this.simMs.toFixed(3),
    };
  }
}
