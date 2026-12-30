// One-off GPU bakes of the procedural skin textures (run at startup, on setSkin() and after context restore).
import { NOISE } from './common.js';

// Pass 1: tileable micro-relief height. R = height (~ -1.6..0.4), G = pore mask, B = furrow mask, A = pore funnel.
// Real skin relief ("glyphic pattern") is a net of shallow creases that run in a few preferred directions which
// drift across the surface, with follicle openings scattered through it. It is built here from three families
// of warped, intermittently fading parallel creases (integer wave vectors keep the tile seamless), two much finer
// families of micro lines, and a sparse jittered set of funnel-shaped pores of very different sizes.
export const DETAIL_HEIGHT_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uSeed;
uniform vec4 uSkinA;    // pore size scale, pore density 0..1, furrow depth scale, micro-line strength
${NOISE}
float gauss(float d, float w){ float q = d/w; return exp(-q*q); }
float family(vec2 uv, vec2 k, float sd, float warp, float wid){
  float ph = dot(uv, k)
    + (tnoise(uv*2. + sd, 2.) - .5) * 2.8 * warp
    + (tnoise(uv*5. + sd*3.1, 5.) - .5) * 1.25 * warp
    + (tnoise(uv*11. + sd*5.3, 11.) - .5) * 0.5 * warp;
  float f = abs(fract(ph) - .5) * 2.;                       // 0 on the crease line
  float w = wid * (0.55 + 1.0 * tnoise(uv*7. + sd*2.3, 7.));
  // creases fade in and out along their length and across the tile
  float on = smoothstep(0.36, 0.72, tnoise(uv*4. + sd*7.7, 4.) * 0.7 + tnoise(uv*13. + sd*1.9, 13.) * 0.3);
  return exp(-f*f/(w*w)) * on;
}
void main(){
  vec2 uv = vUv;
  float sd = uSeed;
  vec2 w = vec2(tnoise(uv*3. + sd, 3.), tnoise(uv*3. + 3.3 + sd, 3.)) - .5;
  vec2 q = uv + w * 0.035;
  float g1 = family(q, vec2(11., 3.), 1.3 + sd, 0.85, 0.21);
  float g2 = family(q, vec2(-4., 10.), 4.1 + sd, 0.85, 0.20) * 0.85;
  float g3 = family(q, vec2(7., -9.), 7.9 + sd, 0.95, 0.17) * 0.6;
  float fur = 1.0 - (1.0 - g1) * (1.0 - g2) * (1.0 - g3);
  float m1 = family(q, vec2(27., -8.), 11.7 + sd, 0.8, 0.30);
  float m2 = family(q, vec2(10., 29.), 15.2 + sd, 0.8, 0.30);
  float micro = max(m1, m2);

  // pores: sparse jittered sites, most of them tiny, a few wide open
  const float N = 11.0;
  vec2 p = (uv + w * 0.02) * N; vec2 ip = floor(p);
  float pore = 0.0, funnel = 0.0, rim = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = ip + vec2(i, j); vec2 cm = mod(c, N);
    vec2 h2 = hash22(cm + 3.7 + sd);
    float r1 = hash12(cm + 17.1 + sd), r2 = hash12(cm + 41.3 + sd);
    // follicles come in loose drifts, not an even sprinkle
    float drift = tnoise((cm + 0.5) / N * 4.0 + sd, 4.0);
    if (r1 > uSkinA.y * (0.25 + 1.6 * drift * drift) * 1.35) continue;
    vec2 s = c + 0.5 + (h2 - 0.5) * 1.0;
    float big = pow(r2, 2.8);                      // a spread of sizes (pow 5 left only pinpricks and a few craters)
    float pr = mix(0.034, 0.15, big) * uSkinA.x;
    vec2 d = p - s; float an = h2.x * 6.283;
    d = mat2(cos(an), -sin(an), sin(an), cos(an)) * d; d.y *= 1.0 + 0.5 * h2.y;
    float pd = length(d);
    pore = max(pore, gauss(pd, pr) * mix(0.55, 1.0, big));
    funnel = max(funnel, gauss(pd, pr * 2.7) * mix(0.25, 1.0, big));
    rim = max(rim, gauss(pd - pr * 2.0, pr * 0.9) * mix(0.2, 1.0, big));
  }
  float grain = tnoise(uv*150., 150.) * .55 + tnoise(uv*310., 310.) * .45;
  float lump = tnoise(uv*5. + w * 0.35, 5.) * .5 + tnoise(uv*13. + w.yx * 0.6, 13.) * .5;
  float h = 0.0;
  h -= 0.40 * uSkinA.z * fur;                               // (deep wavy creases read as scales; pores should carry the relief)
  h += 0.10 * (1.0 - fur) * tnoise(uv*23., 23.);            // plateaus are gently domed and uneven
  h -= 0.13 * uSkinA.w * micro * (1.0 - 0.7 * fur);
  h -= 1.05 * pore + 0.26 * funnel;                         // true pits
  h += 0.09 * rim * (1.0 - pore);
  h += 0.07 * (grain - .5);
  h += 0.26 * (lump - .5);
  gl_FragColor = vec4(h, pore, fur, funnel);
}`;

// Pass 2: RG = height gradient (scaled), B = height remapped 0..1 (cavity), A = pore mask.
export const DETAIL_PACK_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tH;
uniform vec2 uTexel;
void main(){
  float hl = texture2D(tH, vUv - vec2(uTexel.x, 0.)).r, hr = texture2D(tH, vUv + vec2(uTexel.x, 0.)).r;
  float hd = texture2D(tH, vUv - vec2(0., uTexel.y)).r, hu = texture2D(tH, vUv + vec2(0., uTexel.y)).r;
  vec4 c = texture2D(tH, vUv);
  vec2 g = vec2(hr - hl, hu - hd) / (2.0 * uTexel.x);    // d(height)/d(uv)
  gl_FragColor = vec4(clamp(g / 160.0, -1., 1.) * .5 + .5, clamp(c.r * 0.6 + 0.85, 0., 1.), max(c.g, c.a * 0.35));
}`;

// Patch-wide tonal map. R = haemoglobin (blotchy flush, mottling, faint capillaries, tiny red dots),
// G = melanin (broad tan variation, freckles, a few moles), B = mid-frequency lumpiness (height),
// A = oiliness / pore prominence (T-zone style variation).
export const MACRO_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uSeed;
uniform vec2 uPatch;
uniform vec4 uSkinB;    // freckles, redness, moles, oil bias
${NOISE}
float spots(vec2 p, float cell, float prob, float rmin, float rmax, float seed){
  vec2 g = p / cell; vec2 ip = floor(g); float s = 0.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 c = ip + vec2(i,j);
    vec2 h = hash22(c + seed);
    if (h.x > prob) continue;
    vec2 o = c + hash22(c + seed + 5.5);
    float r = mix(rmin, rmax, h.y*h.y) / cell;
    vec2 d = g - o; d.x *= 1.0 + 0.5*(h.y - .5);
    float e = vnoise(g*11. + seed) * 0.5;                // ragged edge
    s = max(s, (1.0 - smoothstep(r*0.35, r*(1.2 + e), length(d))) * (0.35 + 0.65*fract(h.y*7.3)));
  }
  return s;
}
void main(){
  vec2 p = vUv * uPatch + uSeed * 3.17;
  float blotch = smoothstep(0.38, 0.80, fbm(p*0.36));
  float mott = fbm(p*2.3 + 4.);
  // capillaries: thin, broken, branching ridges that only show inside flushed areas
  vec2 wp = p + (vec2(fbm(p*0.9), fbm(p*0.9 + 9.)) - .5) * 1.8;
  float ridge = 1.0 - abs(2.0*vnoise(wp*1.25) - 1.0);
  float cap = smoothstep(0.93, 0.995, ridge) * smoothstep(0.48, 0.70, fbm(p*0.33 + 30.)) * smoothstep(0.3, 0.6, vnoise(p*2.1 + 12.));
  float dots = spots(p, 0.8, 0.22, 0.012, 0.03, 9.0);
  float red = (blotch*0.50 + (mott - 0.45)*0.42 + cap*0.42 + dots*0.5) * uSkinB.y;
  float mel = fbm(p*0.45 + 50.)*0.26 + (fbm(p*3.4 + 60.) - 0.5)*0.14;
  float fz = smoothstep(0.35, 0.65, fbm(p*0.22 + 77.));              // freckles cluster
  mel += uSkinB.x * 0.42 * spots(p, 0.55, 0.50, 0.018, 0.060, 1.0) * (0.35 + 0.65*fz);
  mel += uSkinB.x * 0.24 * spots(p, 0.27, 0.35, 0.010, 0.026, 2.0) * fz;
  mel += uSkinB.z * 1.00 * spots(p, 5.5, 0.22, 0.05, 0.11, 3.0);     // moles
  float bump = fbm(p*1.6 + 80.)*0.6 + vnoise(p*4.7 + 90.)*0.4;
  float oil = smoothstep(0.22, 0.78, fbm(p*0.25 + 120.) + uSkinB.w);
  gl_FragColor = vec4(clamp(red, 0., 1.), clamp(mel, 0., 1.), bump, oil);
}`;

// Persistent "history" of what happened to the skin, in patch space (ping-pong, ticked a few times a second).
//   R = reactive erythema (rises after pressure is released, fades over ~20 s)
//   G = post-extraction mark (angry red at first, calms down to a faint pink mark)
//   B = pressure memory (blood squeezed out of the tissue; feeds R when it flows back)
export const HIST_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tPrev;
uniform vec2 uPatch;
uniform float uDt, uPress;
uniform vec4 uPad[2];          // x, y, radius, on
uniform vec4 uMark[8];         // x, y, radius, strength
float hh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec4 h = texture2D(tPrev, vUv);
  vec2 P = (vUv - 0.5) * uPatch;
  float press = 0.0;
  if (uPress > 0.0) {
    // finger-shaped imprints, plus a weaker band where the tissue between them was compressed
    vec2 a = uPad[0].xy, b = uPad[1].xy; vec2 ab = b - a; float r = max(uPad[0].z, 1e-3);
    float t = clamp(dot(P - a, ab) / max(dot(ab, ab), 1e-5), 0., 1.);
    // (soft, lopsided and blotchy: the flush that follows a squeeze never has the outline of the fingers)
    vec2 q = P * 2.1; vec2 qi = floor(q), qf = fract(q); qf = qf * qf * (3. - 2. * qf);
    float n = mix(mix(hh(qi), hh(qi + vec2(1, 0)), qf.x), mix(hh(qi + vec2(0, 1)), hh(qi + vec2(1, 1)), qf.x), qf.y);
    float rr = r * (0.85 + 0.5 * n);
    // two soft pad-shaped discs + one over the pinched spot between them (gaussian: nothing here has an outline, and
    // there is no band from pad to pad any more - that printed a pink rectangle across the screen)
    vec2 mid = 0.5 * (a + b); float rm = min(0.5 * length(ab), rr * 1.6);
    vec2 da = P - a, db = P - b, dm = P - mid;
    float pa = exp(-dot(da, da) / (rr * rr * 1.45)), pb = exp(-dot(db, db) / (rr * rr * 1.45));
    float pm = exp(-dot(dm, dm) / max(rm * rm * 1.2, 1e-4));
    press = uPress * max(max(pa, pb) * 0.75, pm) * (0.55 + 0.85 * n);
  }
  float mem = max(h.b * exp(-uDt / 1.1), press);
  float back = max(h.b - mem, 0.0);                           // blood rushing back in
  float ery = h.r * exp(-uDt / 6.5) + back * 1.0 + press * uDt * 0.05;
  float mark = h.g > 0.30 ? 0.30 + (h.g - 0.30) * exp(-uDt / 14.0) : h.g * exp(-uDt / 140.0);
  for (int i = 0; i < 8; i++) {
    vec4 m = uMark[i];
    if (m.w <= 0.0) continue;
    float d = length(P - m.xy) / m.z;
    mark = max(mark, m.w * (1.0 - smoothstep(0.35, 1.0, d)));
  }
  gl_FragColor = vec4(min(ery, 1.2), min(mark, 1.0), mem, 1.0);
}`;
