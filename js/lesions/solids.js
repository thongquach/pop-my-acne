// Rigid / hand-animated solids owned by the game-feel layer: milium pearls, ingrown hairs, tool bodies
// (gloved fingertips, steel loop, lancet, tweezers, cotton, compress, strip, ice globe).
// Self-contained lit material so it does not depend on the look owner's shader chunks.
//
// Exports
//   solidMaterial(renderer, opts)   -> THREE.ShaderMaterial   opts: { color:[r,g,b], gloss, alpha, sss:[r,g,b], metal, fuzz, emissive }
//   Bead                            -> bouncing rigid sphere (milium pearl)
//   debris                          -> list of wipeable loose solids { x, y, r, wipe() }
//   tubeGeometry(points, radius, sides) -> BufferGeometry swept along a polyline (smooth normals)
import * as THREE from 'three';
import { CONFIG, clamp } from '../config.js';

const VERT = /* glsl */`
precision highp float;
varying vec3 vW, vN, vT; varying vec2 vUv2;
attribute vec3 aTan;      // optional: direction of the fibre / brushing (hair tubes, steel blades); (0,0,0) when absent
void main(){
  vec4 wp = vec4(position, 1.); vec3 n = normal;
  vT = mat3(modelMatrix) * aTan;
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp; n = mat3(instanceMatrix) * n;
  #endif
  wp = modelMatrix * wp;
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * n); vUv2 = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */`
precision highp float;
varying vec3 vW, vN, vT; varying vec2 vUv2;
uniform vec3 uLightDir, uLightCol;
uniform vec4 uColor;      // rgb, alpha
uniform vec4 uMat;        // gloss, metal, fuzz, wetRim
uniform vec3 uSss;        // subsurface tint added on the terminator
uniform vec4 uFx;         // x: procedural pattern id, y: pattern amount, z: fade, w: emissive
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
vec3 env(vec3 R, float rough){
  vec3 c = mix(vec3(0.05, 0.04, 0.035), vec3(0.44, 0.42, 0.40), smoothstep(-0.3, 1.0, R.z));
  float k = max(dot(R, uLightDir), 0.);
  c += uLightCol * mix(9.0, 0.9, rough) * smoothstep(mix(0.93, 0.35, rough), 1.0, k);
  c += vec3(0.8, 0.78, 0.76) * mix(1.6, 0.3, rough) * smoothstep(mix(0.95, 0.5, rough), 1.0, max(dot(R, normalize(vec3(0.62, -0.25, 0.74))), 0.));
  return c;
}
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW), L = normalize(uLightDir);
  vec3 alb = uColor.rgb; float alpha = uColor.a * uFx.z;
  float gloss = uMat.x;
  if (uFx.x > 0.5 && uFx.x < 1.5) {
    // 1: cotton / towel fibres
    float f = vn(vW.xy * 46.) * 0.6 + vn(vW.xy * 140.) * 0.4;
    alb *= 0.84 + 0.22 * f; N = normalize(N + vec3(vn(vW.xy * 90.) - .5, vn(vW.yx * 90. + 7.) - .5, 0.) * 0.5 * uFx.y);
  } else if (uFx.x > 1.5 && uFx.x < 2.5) {
    // 2: nitrile glove — fine creases + slightly lighter pad where the latex stretches
    float c = vn(vec2(vUv2.x * 70., vUv2.y * 9.)) - 0.5;
    N = normalize(N + vec3(c, c * 0.4, 0.) * 0.16 * uFx.y);
    alb *= 0.94 + 0.10 * vn(vW.xy * 30.);
  } else if (uFx.x > 3.5 && uFx.x < 4.5) {
    // 4: hair (keratin). vUv2.x runs root -> tip: the root end is paler and a little translucent, the shaft dark
    float root = 1.0 - smoothstep(0.0, 0.07, vUv2.x);
    alb = mix(alb, vec3(0.62, 0.50, 0.38), root * 0.85);
    alb *= 0.85 + 0.3 * vn(vec2(vUv2.x * 90., 0.5));
  } else if (uFx.x > 4.5) {
    // 5: brushed stainless steel (shaded below)
  } else if (uFx.x > 2.5) {
    // 3: pore strip. top = woven fabric; underside = tacky film studded with the plugs it pulled out
    if (gl_FrontFacing) { alb *= 0.92 + 0.07 * sin(vUv2.x * 520.) * sin(vUv2.y * 250.); }
    else {
      vec2 g = vUv2 * vec2(46., 21.); vec2 id = floor(g); vec2 f = fract(g) - 0.5;
      vec2 jit = (vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5) * 0.5;
      float size = mix(0.13, 0.42, pow(h21(id + 11.3), 1.6));
      float d = length(f - jit);
      float has = step(h21(id), uFx.y) * step(vUv2.x, uMat.w);            // fill amount, only on the part already peeled
      float plug = has * smoothstep(size, size * 0.6, d);
      float tip = has * smoothstep(size * 0.55, size * 0.15, d) * step(0.7, h21(id + 5.5));
      alb = mix(alb * vec3(0.60, 0.61, 0.63), vec3(0.98, 0.86, 0.50), plug);
      alb = mix(alb, vec3(0.16, 0.10, 0.06), tip * 0.9);
      alb *= 1.0 - 0.45 * has * smoothstep(size * 1.7, size, d) * (1.0 - plug);  // little shadow ring
      N = normalize(N + vec3((f - jit) * plug * 3.0, 0.));
      gloss = mix(0.78, 0.3, plug);
    }
  }
  float ndl = dot(N, L), ndv = clamp(dot(N, V), 0., 1.);
  float wrap = mix(0.25, 0.6, uMat.z);
  float dif = clamp((ndl + wrap) / (1.0 + wrap), 0., 1.);
  vec3 amb = mix(vec3(0.30, 0.21, 0.18), vec3(0.42, 0.42, 0.45), N.z * 0.5 + 0.5) * 0.55;
  vec3 col = alb * (uLightCol * dif + amb) * (1.0 - uMat.y * 0.85);
  col += uSss * smoothstep(-0.45, 0.25, ndl) * (1.0 - smoothstep(0.25, 0.9, ndl)) * 0.6;       // warm terminator
  col += alb * pow(1.0 - ndv, 3.0) * uMat.z * 0.6;                                             // fuzz / peach sheen
  float fr = mix(0.04, 0.75, uMat.y) + (1.0 - mix(0.04, 0.75, uMat.y)) * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 spec = env(R, 1.0 - gloss) * fr * mix(0.35, 1.25, gloss);
  col += spec * mix(vec3(1.0), alb * 1.6 + 0.15, uMat.y);
  vec3 Tn = vT; float tl = length(Tn);
  if (uFx.x > 3.5 && uFx.x < 4.5 && tl > 0.01) {
    // Kajiya-Kay: two long highlights that run ALONG the fibre (a white one, and a warmer one shifted towards the tip)
    Tn /= tl;
    vec3 H = normalize(L + V);
    float th = dot(Tn, H), th2 = dot(normalize(Tn + N * 0.12), H);
    float s1 = pow(max(0., sqrt(max(0., 1. - th * th))), 90.), s2 = pow(max(0., sqrt(max(0., 1. - th2 * th2))), 26.);
    float lit = smoothstep(-0.3, 0.5, ndl);
    col = alb * (uLightCol * dif * 0.75 + amb) + uLightCol * (vec3(0.42) * s1 + vec3(0.30, 0.19, 0.11) * s2) * lit * gloss;
    col += vec3(0.22, 0.12, 0.07) * pow(1.0 - ndv, 3.0) * 0.35;                       // light through the thin edge
  } else if (uFx.x > 4.5) {
    // brushed steel: reflections smeared across the grain + a tight Ward streak along it; the skin tints the underside
    if (tl > 0.01) Tn = normalize(Tn - N * dot(Tn, N)); else Tn = normalize(cross(N, vec3(0., 0., 1.)) + 1e-4);
    vec3 F0 = vec3(0.66, 0.67, 0.70), F = F0 + (1.0 - F0) * pow(1.0 - ndv, 5.);
    float grain = vn(vec2(dot(vW, cross(N, Tn)) * 900., dot(vW, Tn) * 14.)) - 0.5;
    // (a sprung blade is never optically flat: a slow bend along its length sweeps the reflection through the studio)
    vec3 Ng = normalize(N + cross(N, Tn) * grain * 0.05 + Tn * (vUv2.y - 0.45) * 1.1);
    vec3 Rm = reflect(-V, Ng);
    float rg = 0.20;
    // a studio around the blade: dark floor, bright ceiling, one long softbox — polished steel is all contrast
    vec3 e = vec3(0.);
    for (int i = -1; i <= 1; i++) {
      vec3 Rs = normalize(Rm + Tn * 0.28 * float(i));
      vec3 c = env(Rs, rg) * 0.6 + mix(vec3(0.10, 0.10, 0.11), vec3(1.2, 1.22, 1.27), smoothstep(-0.6, 0.4, Rs.z));
      c += vec3(2.0) * smoothstep(0.80, 0.97, dot(Rs, normalize(vec3(-0.35, 0.45, 0.82))));
      c += vec3(1.5) * smoothstep(0.55, 0.9, dot(Rs, normalize(vec3(0.80, -0.25, 0.30)))) + vec3(1.1) * smoothstep(0.6, 0.92, dot(Rs, normalize(vec3(-0.75, 0.35, 0.25))));
      c *= 0.55 + 0.45 * smoothstep(-0.2, 0.25, sin(dot(Rs, vec3(3.1, 4.7, 2.3))));                       // window bars: breaks up the reflection
      e += c * (i == 0 ? 0.5 : 0.25);
    }
    // satin finish: most of the light is scattered by the brushing (a broad lobe), the mirror part rides on top
    float sat = clamp(dot(Ng, L) * 0.6 + 0.4, 0., 1.);
    col = min(e, vec3(2.6)) * F * 0.6;
    col += vec3(0.58, 0.59, 0.62) * (0.26 + 0.62 * sat * sat) * uLightCol * 0.78 * (0.97 + 0.12 * grain);
    col += vec3(0.60, 0.34, 0.26) * F * smoothstep(0.1, -0.7, Rm.z) * 0.4;
    vec3 H = normalize(L + V);
    float th = dot(H, Tn), nh = max(dot(Ng, H), 1e-3), bt = dot(H, cross(Ng, Tn));
    col += uLightCol * exp(-(th * th / 0.22 + bt * bt / 0.008) / (nh * nh)) * F * 0.5 * clamp(ndl * 2.0, 0., 1.);
    col *= 0.97 + 0.06 * grain;
  }
  col += alb * uFx.w;
  float a = (uFx.x > 2.5 && uFx.x < 3.5) ? alpha : clamp(alpha + (1.0 - alpha) * uMat.w * pow(1.0 - ndv, 2.0), 0., 1.);
  gl_FragColor = vec4(col * a, a);
}`;

const DEF_LIGHT = new THREE.Vector3(-0.52, 0.56, 0.60).normalize();

export function solidMaterial(renderer, o = {}) {
  const sh = (renderer && renderer.shared) || {};
  const c = o.color || [0.9, 0.9, 0.9];
  const alpha = o.alpha ?? 1;
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: alpha < 1 || !!o.transparent, depthWrite: !(alpha < 1) || !!o.depthWrite, side: o.side ?? THREE.FrontSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uLightDir: sh.uLightDir || { value: DEF_LIGHT },
      uLightCol: sh.uLightCol || { value: new THREE.Vector3(2.1, 2.0, 1.85) },
      uColor: { value: new THREE.Vector4(c[0], c[1], c[2], alpha) },
      uMat: { value: new THREE.Vector4(o.gloss ?? 0.5, o.metal ?? 0, o.fuzz ?? 0, o.rim ?? 0) },
      uSss: { value: new THREE.Vector3(...(o.sss || [0, 0, 0])) },
      uFx: { value: new THREE.Vector4(o.pattern ?? 0, o.patternAmt ?? 1, 1, o.emissive ?? 0) },
    },
  });
  return mat;
}
export const setFade = (mat, f) => { mat.uniforms.uFx.value.z = f; };

// ------------------------------------------------------------------ loose debris registry (wipe tool reads it)
export const debris = [];
export function addDebris(d) { debris.push(d); if (debris.length > 40) debris.shift().wipe(); return d; }
export function wipeDebris(x, y, r) {
  let n = 0;
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i];
    if (r === undefined || Math.hypot(d.x - x, d.y - y) < r + (d.r || 0.05)) { d.wipe(); debris.splice(i, 1); n++; }
  }
  return n;
}

// ------------------------------------------------------------------ swept tube along a polyline
const _t = new THREE.Vector3(), _n = new THREE.Vector3(), _b = new THREE.Vector3(), _p = new THREE.Vector3();
export function tubeGeometry(pts, radius, sides = 6, geo = null) {
  const n = pts.length, vcount = n * sides;
  let pos, nor;
  if (geo && geo.attributes.position.count === vcount) { pos = geo.attributes.position.array; nor = geo.attributes.normal.array; }
  else {
    if (geo) geo.dispose();
    geo = new THREE.BufferGeometry();
    pos = new Float32Array(vcount * 3); nor = new Float32Array(vcount * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vcount * 2), 2));
    geo.setAttribute('aTan', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));
    { const uv = geo.attributes.uv.array; for (let i = 0; i < n; i++) for (let k = 0; k < sides; k++) { uv[(i * sides + k) * 2] = i / (n - 1); uv[(i * sides + k) * 2 + 1] = k / sides; } }
    const idx = [];
    for (let j = 0; j < n - 1; j++) for (let s = 0; s < sides; s++) {
      const a = j * sides + s, b = j * sides + (s + 1) % sides, c = a + sides, d = b + sides;
      idx.push(a, b, c, b, d, c);
    }
    geo.setIndex(idx);
  }
  const tan = geo.attributes.aTan ? geo.attributes.aTan.array : null;
  _n.set(0, 0, 1);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], c = pts[Math.min(n - 1, i + 1)], p = pts[i];
    _t.set(c.x - a.x, c.y - a.y, c.z - a.z); if (_t.lengthSq() < 1e-12) _t.set(0, 0, 1); _t.normalize();
    _n.addScaledVector(_t, -_n.dot(_t)); if (_n.lengthSq() < 1e-8) _n.set(1, 0, 0).addScaledVector(_t, -_t.x); _n.normalize();
    _b.crossVectors(_t, _n);
    const r = typeof radius === 'function' ? radius(i / (n - 1)) : radius;
    for (let s = 0; s < sides; s++) {
      const ang = s / sides * 6.2832, cs = Math.cos(ang), sn = Math.sin(ang);
      _p.set(_n.x * cs + _b.x * sn, _n.y * cs + _b.y * sn, _n.z * cs + _b.z * sn);
      const q = (i * sides + s) * 3;
      pos[q] = p.x + _p.x * r; pos[q + 1] = p.y + _p.y * r; pos[q + 2] = p.z + _p.z * r;
      nor[q] = _p.x; nor[q + 1] = _p.y; nor[q + 2] = _p.z;
      if (tan) { tan[q] = _t.x; tan[q + 1] = _t.y; tan[q + 2] = _t.z; }
    }
  }
  geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true; if (tan) geo.attributes.aTan.needsUpdate = true;
  return geo;
}

// ------------------------------------------------------------------ bouncing bead (milium pearl)
let beadGeo = null;
export class Bead {
  constructor(ctx, o) {
    this.ctx = ctx;
    this.x = o.x; this.y = o.y; this.z = o.z; this.vx = o.vx; this.vy = o.vy; this.vz = o.vz;
    this.r = o.r; this.rest = 0; this.asleep = false; this.dead = false; this.bounces = 0; this.fade = 1; this.wiped = false;
    this.spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); this.ang = 0;
    beadGeo = beadGeo || new THREE.SphereGeometry(1, 20, 14);
    this.mat = solidMaterial(ctx.renderer, { color: o.color || [0.97, 0.95, 0.88], gloss: 0.72, sss: [0.5, 0.36, 0.22], rim: 0.0 });
    this.mesh = new THREE.Mesh(beadGeo, this.mat);
    this.mesh.layers.enable(1);
    this.squash = 0;
    ctx.renderer.scene.add(this.mesh);
    addDebris(this);
    this.sync();
  }
  wipe() { this.wiped = true; this.asleep = false; }
  update(dt) {
    if (this.dead) return;
    if (this.wiped) {
      this.fade -= dt * 5;
      if (this.fade <= 0) { this.dead = true; this.ctx.renderer.scene.remove(this.mesh); this.mat.dispose(); return; }
      this.sync(); return;
    }
    if (this.asleep) return;
    const g = CONFIG.gravity, D = this.ctx.deform;
    this.vx += g[0] * dt; this.vy += g[1] * dt; this.vz += g[2] * dt;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    this.squash = Math.max(0, this.squash - dt * 9);
    const floor = D.heightAt(this.x, this.y) + this.r * 0.92;
    if (this.z < floor) {
      this.z = floor;
      if (this.vz < 0) {
        const sp = -this.vz;
        // bounce off the local slope
        const e = 0.03, gx = (D.heightAt(this.x + e, this.y) - D.heightAt(this.x - e, this.y)) / (2 * e), gy = (D.heightAt(this.x, this.y + e) - D.heightAt(this.x, this.y - e)) / (2 * e);
        if (sp > 0.55) {
          this.vz = sp * 0.52; this.vx = this.vx * 0.72 - gx * sp * 0.5; this.vy = this.vy * 0.72 - gy * sp * 0.5;
          this.bounces++; this.squash = Math.min(0.35, sp * 0.06);
          this.ctx.bus.emit('bounce', { x: this.x, y: this.y, speed: sp, r: this.r, n: this.bounces, kind: 'bead' });
        } else {
          this.vz = 0;
          this.vx += g[2] * gx * dt * 0.6; this.vy += g[2] * gy * dt * 0.6;      // roll down the slope
          const f = Math.exp(-3.2 * dt); this.vx *= f; this.vy *= f;
        }
      }
    }
    const sp = Math.hypot(this.vx, this.vy, this.vz);
    this.ang += sp * dt / this.r;
    if (sp < 0.03 && this.z <= floor + 1e-3) { this.rest += dt; if (this.rest > 0.5) this.asleep = true; } else this.rest = 0;
    const P = CONFIG.patch; this.x = clamp(this.x, -P.w / 2, P.w / 2); this.y = clamp(this.y, -P.h / 2, P.h / 2);
    this.sync();
  }
  sync() {
    const m = this.mesh, s = this.r * this.fade;
    m.position.set(this.x, this.y, this.z - this.r * this.squash * 0.5);
    m.scale.set(s * (1 + this.squash * 0.5), s * (1 + this.squash * 0.5), s * (1 - this.squash));
    m.quaternion.setFromAxisAngle(this.spin, this.ang);
  }
  get active() { return !this.dead && (!this.asleep || this.wiped); }
}
