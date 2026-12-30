// Extruded matter shaders: sebum worms / pus ropes (swept tubes), sebaceous threads (instanced, analytic),
// airborne droplets (instanced), the merged pus/blood/serum layer that lies on the skin, the residue film,
// and the density / stain splats that feed them.
//
// Conventions
//  - every shader here writes LINEAR HDR radiance (the post pass tone-maps). If the scene target ever becomes
//    LDR, define MATTER_ENCODE on the materials (renderer.matterDefines = { MATTER_ENCODE: 1 }) and all of
//    them tone-map + gamma-encode themselves with the same curve as shaders/post.js.
//  - fluid density texture (window fitted, written by FLUID_SPLAT_*): R = total density, G = blood * density,
//    B = serum * density, A = dryness * density. The surface exists where R > FLUID_T. Same contract as the
//    prototype, so the skin shader's contact occlusion and the shadow march keep working unchanged.
//  - stain texture (world space, covers the whole patch): R = pus/sebum residue, G = blood residue, B = wetness.
import { LIGHTING, NOISE } from './common.js';

// MUST match FLUID_HEIGHT in shaders/field.js (the skin + shadow passes use that copy).
const FLUID_H = /* glsl */`
const float FLUID_T = 0.25;
uniform float uFluidH;
// optical depth of the liquid (how much colour it has): independent of how flat the bead sits
float fluidDepth(float phi){ float x = max(phi - FLUID_T, 0.); return uFluidH * x / sqrt(x + 0.12); }
// thin films stay low: a lone droplet is a flat sessile lens (soft shoulder, low crown), only a real pool piles up
float fluidHeight(float phi){ float x = max(phi - FLUID_T, 0.); return uFluidH * x / sqrt(x + 0.12) * (0.42 + 0.58 * smoothstep(0.15, 1.5, x)); }
`;

const ENCODE = /* glsl */`
vec3 matterEncode(vec3 c){
  #ifdef MATTER_ENCODE
    c *= 0.50; c = clamp((c*(2.51*c + 0.03)) / (c*(2.43*c + 0.59) + 0.14), 0., 1.); c = pow(c, vec3(1.0/2.2));
  #endif
  return c;
}
`;

// Shared look of everything that came out of a pore.
const MATTER_LIB = /* glsl */`
${LIGHTING}
${NOISE}
${ENCODE}
uniform float uUV;          // 1 under the UV lamp: sebum and pus fluoresce
uniform vec4 uAmbK;         // light preset: ambient / fill tint (rgb) + strength (a). All zero when a material does not supply it.
uniform float uSpecK;       // light preset: specular level of the scene (0 = not supplied)
// (the renderer hands matter its own, already tamed ambient: renderer.shared.uMatAmbK, set per light preset)
vec4 ambK(){ return uAmbK.a > 0.0 ? uAmbK : vec4(1.0); }
float specK(){ return uSpecK > 0.0 ? mix(1.0, uSpecK, 0.45) : 1.0; }
// Pus is a wet custard. Its albedo is kept well below white on purpose: the tone-mapper needs headroom so that
// the sharp wet highlights (the cue that separates "liquid" from "modelling clay") stay brighter than the body.
// Thin smears are a saturated straw yellow (blue is absorbed first: Beer-Lambert), thick piles go opaque cream;
// curds are whiter, the whey between them is slightly green.
vec3 pusAlbedo(float tk, float curd, float hue){
  vec3 c = vec3(0.93, 0.835, 0.625) * exp(-vec3(0.01, 0.10, 0.60) * (1.0 - tk));        // (R clearly above G: R ~ G reads khaki / olive on screen)
  c *= mix(vec3(0.96, 0.895, 0.78), vec3(1.05, 1.03, 1.01), smoothstep(0.25, 0.75, curd));
  return c;
}
// colours handed in by the lesions are bright display creams: bring them into the same range
vec3 pusTone(vec3 c){
  float bloody = smoothstep(0.10, 0.45, c.r - c.g * 1.5);
  vec3 p = vec3(c.r * 0.93, pow(c.g, 1.25) * 0.915, pow(c.b, 1.35) * 0.95);
  return mix(p, c, bloody);
}
vec3 bloodAlbedo(float tk){ return mix(vec3(0.70, 0.050, 0.030), vec3(0.17, 0.004, 0.006), tk); }
// the studio as the wet surface mirrors it: the two soft boxes of LIGHTING, with the room / fill tinted by the preset
vec3 matterEnv(vec3 R, float rough){
  vec4 k = ambK();
  float blur = 0.03 + rough * 0.75;
  vec3 c = mix(vec3(0.05, 0.04, 0.035), vec3(0.44, 0.42, 0.40), smoothstep(-0.3, 1.0, R.z)) * k.rgb * k.a;
  c += uLightCol * 13.0 * softRect(R, uLightDir, vec2(0.52, 0.38), blur) / (1.0 + rough * 5.0);
  c += vec3(0.80, 0.78, 0.76) * k.rgb * k.a * 1.7 * softRect(R, FILL_DIR, vec2(0.22, 0.55), blur) / (1.0 + rough * 5.0);
  return c;
}
// translucent wet matter: wrapped diffuse + light leaking to the shadow side + warm rims
vec3 matterDiffuse(vec3 alb, vec3 N, vec3 V, float sh, float ao, vec3 wrap, vec3 scat){
  vec4 k = ambK();
  float ndl = dot(N, uLightDir);
  vec3 dif = clamp((ndl + wrap) / (1.0 + wrap), 0., 1.);
  vec3 amb = mix(vec3(0.52, 0.31, 0.22), vec3(0.54, 0.47, 0.42), N.z * 0.5 + 0.5) * 0.58;      // skin bounce below, room above
  amb += vec3(0.13, 0.125, 0.12) * clamp(dot(N, FILL_DIR) * 0.6 + 0.4, 0., 1.);
  amb *= k.rgb * k.a;
  // the shaded side of a pale yellow paste must not go olive: what reaches it has travelled through the matter (warmer)
  vec3 col = alb * (uLightCol * dif * sh + amb * ao * mix(vec3(1.18, 0.92, 0.70), vec3(1.0), clamp(ndl * 0.5 + 0.5, 0., 1.) * sh));
  float ndv = clamp(dot(N, V), 0., 1.);
  // subsurface: light that entered elsewhere leaks out at grazing rims and on the shadow side, tinted by the matter
  col += alb * scat * (uLightCol + amb * 0.6) * 0.9 * (pow(1.0 - ndv, 2.5) * 0.34 + clamp(0.35 - ndl, 0., 1.) * 0.34) * mix(0.45, 1.0, sh) * ao;
  return col;
}
// wet surface, two lobes: mirror of the soft boxes (broad sheen) + a tight hot lobe of the key + fresnel rim,
// plus the pin-sharp glint of the macro lamp that sits next to the lens (every wet thing catches it somewhere)
vec3 matterSpec(vec3 N, vec3 V, float rough, float f0, float sh){
  float ndv = clamp(dot(N, V), 0., 1.);
  vec3 s = min(matterEnv(reflect(-V, N), rough), vec3(30.0)) * fresnel(ndv, f0);
  vec3 H = normalize(uLightDir + V);
  float ndh = clamp(dot(N, H), 0., 1.);
  float a = max(rough * rough * 2.0, 0.004);
  s += uLightCol * min(ggx(ndh, a), 900.0) * 0.010 * fresnel(dot(V, H), f0) / 0.045 * clamp(dot(N, uLightDir) * 3.0, 0., 1.);
  vec3 Lc = normalize(V + vec3(-0.30, 0.38, 0.22));
  float nhc = clamp(dot(N, normalize(Lc + V)), 0., 1.);
  float ac = max(a * 1.6, 0.022);
  s += (uLightCol * 0.30 + ambK().rgb * 0.22) * min(ggx(nhc, ac), 700.0) * 0.0042 * (f0 / 0.045) * step(rough, 0.2);
  return s * sh * specK();
}
// Wood's lamp response: 'seb' = how much sebum / pus this surface is (blood and steel stay dark)
// (porphyrins of C. acnes glow coral-orange, pus a paler yellow-orange; the glow is emitted, so it ignores shadow)
vec3 matterUV(vec3 col, vec3 glow, float seb){
  return uUV > 0.0 ? mix(col, col * 0.50 + glow * seb * (0.62 + 0.30 * dot(col, vec3(0.33))), uUV) : col;
}
// perturb N by a procedural height h (world units) using screen-space derivatives
vec3 bumpN(vec3 N, vec3 P, float h){
  vec3 dpx = dFdx(P), dpy = dFdy(P);
  float hx = dFdx(h), hy = dFdy(h);
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 g = (hx * r1 + hy * r2) * sign(det) / max(abs(det), 1e-10);
  return normalize(N - clamp(g, -1.5, 1.5));
}
`;

// ============================================================================ legacy (tools.js pads use these)
export const MATTER_VERT = /* glsl */`
precision highp float;
#ifdef USE_TUBE
attribute vec4 aCol;      // rgb + gloss
#endif
varying vec3 vW, vN; varying vec4 vCol;
uniform vec4 uTint;
void main(){
  vec4 wp = vec4(position, 1.); vec3 n = normal;
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
    mat3 m = mat3(instanceMatrix);
    n = m * (n / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
  #endif
  wp = modelMatrix * wp;
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * n);
  vCol = uTint;
  #ifdef USE_TUBE
    vCol = aCol;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vCol = vec4(instanceColor, uTint.a);
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const MATTER_FRAG = /* glsl */`
precision highp float;
varying vec3 vW, vN; varying vec4 vCol;
uniform sampler2D tC;
uniform vec4 uWin;
uniform float uWaxy;      // 0 = wet pus, 1 = waxy sebum
${MATTER_LIB}
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  vec2 suv = (vW.xy - uWin.xy) / uWin.zw;
  float sh = mix(texture2D(tC, suv).r, 1.0, clamp(0.45 + vW.z * 1.5, 0.45, 1.0));
  vec3 col = matterDiffuse(vCol.rgb * 0.8, N, V, sh, 1.0, mix(vec3(0.42, 0.33, 0.23), vec3(0.5, 0.38, 0.26), uWaxy), vec3(1.0, 0.7, 0.35));
  col += matterSpec(N, V, mix(0.30, 0.05, vCol.a), 0.05, sh) * mix(0.5, 1.6, vCol.a);
  gl_FragColor = vec4(matterEncode(col), 1.);
}`;

export const PAD_FRAG = /* glsl */`
precision highp float;
varying vec3 vW, vN; varying vec4 vCol;
${LIGHTING}
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float ndv = clamp(dot(N, V), 0., 1.);
  float fr = fresnel(ndv, 0.04);
  vec3 spec = envMap(reflect(-V, N), 0.22) * fr * 1.5;
  float rim = pow(1.0 - ndv, 2.2);
  vec3 tint = vCol.rgb;
  float a = (0.035 + 0.22 * rim * rim) * vCol.a;
  gl_FragColor = vec4(tint * a * 0.7 + spec * 0.35 * vCol.a, a);
}`;

// ============================================================================ swept tubes (worms, ropes)
// One shared, CPU-built vertex buffer for every strand => a single draw call (and the shadow caster pass
// can render it with its override material because 'position' is real world-space geometry).
export const TUBE_VERT = /* glsl */`
precision highp float;
attribute vec4 aCol;      // rgb + gloss
attribute vec4 aTube;     // arc length / radius, angle 0..1, waxy 0..1, radius (world)
varying vec3 vW, vN; varying vec4 vCol, vTube;
void main(){
  vW = position; vN = normal; vCol = aCol; vTube = aTube;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`;

export const TUBE_FRAG = /* glsl */`
precision highp float;
varying vec3 vW, vN; varying vec4 vCol, vTube;
uniform sampler2D tC, tA0;
uniform vec4 uWin;
uniform float uHasField;
${MATTER_LIB}
void main(){
  vec3 Ng = normalize(vN), V = normalize(cameraPosition - vW);
  float waxy = vTube.z, rad = max(vTube.w, 1e-4), gloss = vCol.a;
  float u = vTube.x, a = vTube.y * 6.28318;
  vec2 c = vec2(cos(a), sin(a));
  // noise that is periodic around the tube and travels with the material
  float n1 = vnoise(vec2(u * 0.55, c.x * 1.2 + 3.0)) + vnoise(vec2(u * 0.55 + 11.0, c.y * 1.2));         // 0..2 lumps
  float n2 = vnoise(vec2(u * 2.3, c.x * 2.6 + 1.0)) + vnoise(vec2(u * 2.3 + 5.0, c.y * 2.6));            // 0..2 fine
  // sebum is extruded through the pore like through a die: fine long striations, plus a few transverse stretch marks
  float ridge = 0.5 + 0.5 * sin(a * 5.0 + 2.4 * n1 + u * 0.13);
  float ridge2 = 0.5 + 0.5 * sin(a * 17.0 - 3.0 * n1 + u * 0.05);
  float crack = smoothstep(0.80, 0.97, vnoise(vec2(u * 1.25 + 2.0 * n2, 7.0 + c.x * 0.4)));
  float capK = 1.0 - smoothstep(2.0, 9.0, u);                                   // the oxidised end that sat in the pore mouth
  // (gloss ~1 marks a wet membrane - the cyst sac: smooth and glistening, no die marks, no weathered cap, no cracks)
  float wetM = smoothstep(0.975, 0.995, gloss) * waxy;
  capK *= 1.0 - wetM; crack *= 1.0 - wetM;
  float hW = ((ridge - 0.5) * 0.016 + (ridge2 - 0.5) * 0.012 + (n1 - 1.0) * 0.05 + (n2 - 1.0) * 0.022 - crack * 0.035) * (1.0 + 1.2 * capK)
           + (vnoise(vec2(u * 6.0, c.x * 5.0 + c.y * 3.0)) - 0.5) * 0.05 * capK;
  // pus is a smooth wet paste: only long soft swells, so the highlight stays one unbroken streak
  float hP = (n1 - 1.0) * 0.045;
  float hgtScale = clamp(rad * 60.0, 0.25, 1.0);            // hair-thin strands: keep them clean
  vec3 N = bumpN(Ng, vW, rad * mix(hP, mix(hW, (n1 - 1.0) * 0.03, wetM), waxy) * hgtScale);

  float sh = 1.0, ao = 1.0;
  if (uHasField > 0.5) {
    vec2 suv = (vW.xy - uWin.xy) / uWin.zw;
    float hgt = vW.z - texture2D(tA0, suv).r;                 // height above the skin
    sh = mix(mix(texture2D(tC, suv).r, 1.0, 0.35), 1.0, smoothstep(0.3 * rad, 1.7 * rad, hgt));
    // (wet ropes vary in thickness and slump where they lie: judged against the nominal radius their thin / flattened
    //  stretches went dark and blotchy, so the contact occlusion of pus is shallower and gentler than the wax's)
    ao = mix(mix(0.74, 0.50, waxy), 1.0, smoothstep(-0.2 * rad, mix(1.0, 1.9, waxy) * rad, hgt));
  }
  ao *= mix(0.70, 1.0, N.z * 0.5 + 0.5);
  ao *= mix(1.0, 0.93 + 0.07 * ridge - 0.22 * crack, waxy);

  vec3 col;
  if (waxy > 0.5) {
    vec3 alb = vCol.rgb * vec3(1.05, 0.975, 0.86) * (0.90 + 0.09 * (n2 - 1.0) * (1.0 - wetM)) * (0.82 + 0.05 * mix(ridge2, 0.5, wetM));        // tallow, not putty
    alb *= vec3(1.0) - 0.10 * crack;
    // deeper sebum is paler and more translucent than the weathered end
    alb *= mix(vec3(1.0), vec3(0.80, 0.74, 0.66), capK * 0.5);
    float lum = dot(alb, vec3(0.33));
    vec3 scat = vec3(1.0, 0.66, 0.30) * (0.4 + 0.9 * lum);
    col = matterDiffuse(alb, N, V, sh, ao, vec3(0.50, 0.38, 0.26), scat);
    // wax: a broad soft sheen that breaks up on the striations + a faint smooth clear coat
    col += matterSpec(N, V, mix(0.42, 0.24, gloss), 0.045, sh * ao) * 0.75;
    col += matterSpec(Ng, V, 0.11, 0.03, sh * ao) * 0.40 * gloss;
    col += matterSpec(Ng, V, 0.05, 0.04, sh * ao) * 1.3 * wetM;
    col = matterUV(col, vec3(1.0, 0.50, 0.16), smoothstep(0.10, 0.45, lum));
  } else {
    vec3 base = pusTone(vCol.rgb);
    float bloody = smoothstep(0.10, 0.45, vCol.r - vCol.g * 1.5);
    // thin strings are more translucent and yellower, fat ropes go creamy; soft marbling along the rope
    float tk = clamp(rad * 16.0, 0.25, 1.0);
    // same custard as the pool it will melt into (the lesion's colour only tints it)
    vec3 tintK = clamp(vCol.rgb / vec3(1.0, 0.925, 0.68), 0.55, 1.12);
    vec3 alb = mix(pusAlbedo(0.45 + 0.55 * tk, n1 * 0.5, 0.0) * tintK, base, bloody) * (0.97 + 0.05 * (n2 - 1.0));
    vec3 scat = mix(vec3(1.0, 0.74, 0.34), vec3(0.9, 0.10, 0.05), bloody) * mix(1.5, 0.8, tk);
    col = matterDiffuse(alb, N, V, sh, ao, vec3(0.40, 0.32, 0.22), scat);
    // wet: one tight continuous highlight (smooth geometric normal) over a slightly broader lobe
    float so = sh * mix(0.6, 1.0, ao);
    col += matterSpec(N, V, mix(0.16, 0.05, gloss), 0.05, so) * 1.5;
    col += matterSpec(Ng, V, 0.03, 0.045, so) * 2.1;
    col = matterUV(col, vec3(1.0, 0.74, 0.20), 1.0 - bloody);
  }
  gl_FragColor = vec4(matterEncode(col), 1.);
}`;

// ============================================================================ sebaceous threads
// Hair-thin filaments: one instance per thread, the curve is evaluated analytically in the vertex shader
// (stands up along the pore axis, bends over under its own weight, then lies on the skin).
export const THREAD_VERT = /* glsl */`
precision highp float;
attribute vec4 iRoot;     // x, y, z, radius
attribute vec4 iDir;      // fall direction x, y (unit), initial angle off the skin normal, current length
attribute vec4 iShape;    // curl amplitude, curl frequency, phase, lean 0..1
attribute vec4 iLook;     // tip darkness, fade 0..1, skin normal x, y
uniform float uPx;        // pixels per world unit
uniform float uShadow;
uniform vec3 uLightDir;
varying vec3 vW, vN; varying vec4 vCol; varying float vShade;
vec3 curve(float s, vec3 Uz, vec3 E, vec3 Sx, float r){
  float th0 = iDir.z, len = iDir.w, lean = iShape.w;
  float kap = lean / (3.2 * r + 0.06 * len);
  float thMax = 1.5708 + 0.10;
  float x, z;
  if (kap < 1e-3) { x = sin(th0) * s; z = cos(th0) * s; }
  else {
    float s1 = (thMax - th0) / kap, sa = min(s, s1), th = th0 + kap * sa;
    x = (cos(th0) - cos(th)) / kap + sin(thMax) * (s - sa);
    z = (sin(th) - sin(th0)) / kap + cos(thMax) * (s - sa);
    if (s > s1) z = max(z, r * 0.9);
  }
  float w = smoothstep(0.0, 4.0 * r, s);
  float ph = iShape.z + s * iShape.y;
  vec3 p = iRoot.xyz + E * x + Uz * z;
  p += (Sx * sin(ph) + E * 0.45 * cos(ph * 0.7 + 1.3)) * iShape.x * w;
  p += Uz * (0.5 + 0.5 * sin(ph * 1.31)) * iShape.x * 0.35 * w * lean;
  return p;
}
void main(){
  float r = max(iRoot.w * iLook.y, 0.55 / max(uPx, 1.0));
  float len = iDir.w, t = position.z, s = t * len;
  vec3 Uz = normalize(vec3(iLook.zw, sqrt(max(1.0 - dot(iLook.zw, iLook.zw), 0.05))));
  vec3 E = vec3(iDir.xy, 0.); E = normalize(E - Uz * dot(E, Uz));
  vec3 Sx = cross(Uz, E);
  vec3 p0 = curve(s, Uz, E, Sx, r), p1 = curve(s + max(len * 0.03, 1e-4), Uz, E, Sx, r);
  vec3 T = normalize(p1 - p0 + 1e-6 * Uz);
  vec3 B = cross(T, Uz); float bl = length(B); B = bl > 1e-3 ? B / bl : Sx;
  vec3 Nn = cross(B, T);
  // rounded tip, slight taper
  float prof = (1.0 - 0.55 * t * t) * sqrt(max(1.0 - pow(t, 8.0), 0.0));
  vec3 n = Nn * position.x + B * position.y;
  vW = p0 + n * r * prof;
  vN = normalize(n + T * 0.9 * pow(t, 8.0));
  vShade = 1.0;
  if (uShadow > 0.5) {
    // flattened onto the skin plane along the key light: a soft contact shadow
    float hgt = max(dot(vW - iRoot.xyz, Uz), 0.0);
    vW += n * r * prof * 0.8;
    vW -= (uLightDir - Uz * dot(uLightDir, Uz)) * hgt / max(dot(uLightDir, Uz), 0.25) + Uz * (hgt - 0.004);
    vShade = 1.0 / (1.0 + hgt * 9.0);
  }
  float tip = smoothstep(len - 0.02 - 5.0 * iRoot.w, len - iRoot.w, s) * iLook.x;
  vCol = vec4(mix(vec3(0.97, 0.93, 0.74), vec3(0.20, 0.13, 0.07), tip), 0.35);
  vCol.rgb *= 0.92 + 0.12 * sin(iShape.z * 7.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
  if (len < 1e-4 || iLook.y < 0.01) gl_Position = vec4(2., 2., 2., 1.);
}`;

export const THREAD_FRAG = /* glsl */`
precision highp float;
varying vec3 vW, vN; varying vec4 vCol; varying float vShade;
uniform sampler2D tC;
uniform vec4 uWin;
uniform float uHasField, uShadow;
${MATTER_LIB}
void main(){
  if (uShadow > 0.5) { gl_FragColor = vec4(matterEncode(vec3(0.10, 0.03, 0.02)) * 0.34 * vShade, 0.34 * vShade); return; }
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float sh = 1.0;
  if (uHasField > 0.5) sh = mix(texture2D(tC, (vW.xy - uWin.xy) / uWin.zw).r, 1.0, 0.5);
  float ao = mix(0.6, 1.0, N.z * 0.5 + 0.5);
  vec3 alb = vCol.rgb * 0.82;
  vec3 col = matterDiffuse(alb, N, V, sh, ao, vec3(0.50, 0.38, 0.26), vec3(1.0, 0.66, 0.30));
  col += matterSpec(N, V, 0.26, 0.045, sh * ao) * 0.9;
  col = matterUV(col, vec3(1.0, 0.48, 0.15), smoothstep(0.08, 0.4, dot(alb, vec3(0.33))));
  gl_FragColor = vec4(matterEncode(col), 1.);
}`;

// ============================================================================ airborne droplets
export const DROP_VERT = /* glsl */`
precision highp float;
attribute vec4 iMix;      // blood, serum, seed, stretch (>1 = motion blurred)
varying vec3 vW, vN, vL; varying vec4 vMix;
void main(){
  vec3 lp = position;
  // a ligament between two droplets of the same squirt is a sausage, not an ellipsoid
  if (iMix.w < 0.) { float z2 = lp.z * lp.z; lp.xy *= sqrt(max(1. - z2 * z2, 0.) / max(1. - z2, 1e-3)); }
  // a drop in flight is a teardrop: round nose, tail drawn out behind it (the faster, the longer)
  else { float tl = smoothstep(0.35, -1.0, lp.z) * clamp(iMix.w - 1.0, 0., 1.); lp.xy *= 1.0 - 0.80 * tl; lp.z -= tl * tl * 0.9; }
  vec4 wp = instanceMatrix * vec4(lp, 1.);
  mat3 m = mat3(instanceMatrix);
  vec3 n = m * (normal / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
  vW = wp.xyz; vN = normalize(n); vL = position; vMix = iMix;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const DROP_FRAG = /* glsl */`
precision highp float;
varying vec3 vW, vN, vL; varying vec4 vMix;
uniform sampler2D tC;
uniform vec4 uWin;
uniform float uHasField;
${MATTER_LIB}
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float blood = vMix.x, serum = vMix.y, seed = vMix.z;
  vec2 q = vL.xy * 2.2 + vL.z * 1.7 + seed * 17.0;
  float curd = vnoise(q * 2.0);
  // marbling lives in world space while airborne: neighbouring pieces of one squirt share their streaks
  float streak = vnoise(vW.xy * 9.0 + vW.z * 5.0) * 0.65 + vnoise(vW.yz * 21.0 + 7.0) * 0.35;
  float bm = smoothstep(0.30, 0.74, blood * 1.25 + (streak - 0.5) * 0.9 * (1.0 - abs(2.0 * blood - 1.0)));
  bm = max(bm, blood * 0.45);
  vec3 alb = mix(pusAlbedo(1.0, curd, fract(seed * 3.7)), bloodAlbedo(0.55), bm);     // (the same cream in the air as on the skin)
  alb = mix(alb, vec3(0.80, 0.64, 0.30), serum * (1.0 - bm));
  float sh = 1.0;
  if (uHasField > 0.5) sh = mix(texture2D(tC, (vW.xy - uWin.xy) / uWin.zw).r, 1.0, clamp(0.5 + vW.z * 2.0, 0.5, 1.0));
  vec3 col = matterDiffuse(alb, N, V, sh, mix(0.75, 1.0, N.z * 0.5 + 0.5), vec3(0.42, 0.33, 0.23), vec3(1.0, 0.91, 0.72) * (1.0 - bm) * 1.0);
  // liquid in the air is translucent: blood lets light through (bright red rim, dark core), serum is nearly clear
  float ndvD = clamp(dot(N, V), 0., 1.);
  col = mix(col, bloodAlbedo(0.25) * (uLightCol * 0.55 + 0.25), bm * pow(1.0 - ndvD, 1.5) * 0.8);
  col += matterSpec(N, V, 0.035, 0.05, sh) * mix(vMix.w < 0. ? 6.0 : 3.2, 4.0, max(bm, serum));   // (the swept tube carries one hard wet glint)
  col = matterUV(col, vec3(1.0, 0.86, 0.50), 1.0 - bm);
  float alphaD = 1.0 - 0.25 * bm - 0.55 * serum * (1.0 - bm);
  alphaD = mix(alphaD, 1.0, pow(1.0 - ndvD, 3.0) * 0.6);
  if (vMix.w < 0.) alphaD = 1.0;                  // (the swept stream is drawn opaque)
  // fast drops are smeared by the shutter: let the stretched ends melt away into the background a little
  float blur = clamp((abs(vMix.w) - 1.0) * 0.5, 0., 0.6) * smoothstep(0.35, 1.0, abs(vL.z)) * step(0., vMix.w);
  float aD = (1.0 - blur) * alphaD;
  gl_FragColor = vec4(matterEncode(col) * aD, aD);
}`;

// a squirt in flight: one continuous swept tube through the droplets of the jet (built on the CPU in fluid.js)
export const STREAM_VERT = /* glsl */`
precision highp float;
attribute vec4 aMix;      // blood, serum, seed, -1
attribute vec3 aL;        // noise coordinates that travel with the material
varying vec3 vW, vN, vL; varying vec4 vMix;
void main(){
  vW = position; vN = normal; vL = aL; vMix = aMix;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`;

// ============================================================================ density splats (landed fluid)
export const FLUID_SPLAT_VERT = /* glsl */`
precision highp float;
attribute vec4 iPos;      // x, y, radius, amount
attribute vec4 iMix;      // blood, serum, dryness, spare
attribute vec2 iStr;      // stretch vector (direction * extra length in radii)
uniform vec4 uWin;
varying vec2 vQ; varying vec4 vMix; varying float vAmt;
void main(){
  float sl = length(iStr);
  vec2 ax = sl > 1e-4 ? iStr / sl : vec2(1., 0.);
  vec2 loc = position.xy * 2.6;
  vQ = loc; vMix = iMix; vAmt = iPos.w / (1.0 + 0.14 * sl);      // (a streak keeps its width: thinning it gave a row of knots)
  vec2 off = ax * loc.x * (1.0 + sl) + vec2(-ax.y, ax.x) * loc.y / (1.0 + 0.25 * sl);
  vec2 P = iPos.xy + off * iPos.z;
  gl_Position = vec4((P - uWin.xy) / uWin.zw * 2.0 - 1.0, 0., 1.);
}`;
export const FLUID_SPLAT_FRAG = /* glsl */`
precision highp float;
varying vec2 vQ; varying vec4 vMix; varying float vAmt;
void main(){
  float g = exp(-dot(vQ, vQ)) * vAmt;
  gl_FragColor = vec4(g, g * vMix.x, g * vMix.y, g * vMix.z);
}`;

// ============================================================================ stain stamps (world-space patch map)
export const STAIN_VERT = /* glsl */`
precision highp float;
attribute vec4 iPos;      // x, y, radius, stretch angle
attribute vec4 iCol;      // pus, blood, wetness, stretch amount
uniform vec2 uPatch;
varying vec2 vQ; varying vec3 vCol;
void main(){
  vec2 ax = vec2(cos(iPos.w), sin(iPos.w));
  vQ = position.xy * 2.2; vCol = iCol.rgb;
  vec2 off = ax * vQ.x * (1.0 + iCol.a) + vec2(-ax.y, ax.x) * vQ.y;
  gl_Position = vec4((iPos.xy + off * iPos.z) / (uPatch * 0.5), 0., 1.);
}`;
export const STAIN_FRAG = /* glsl */`
precision highp float;
varying vec2 vQ; varying vec3 vCol;
void main(){ gl_FragColor = vec4(vCol * exp(-dot(vQ, vQ)), 0.); }`;
export const STAIN_FADE_FRAG = /* glsl */`
precision highp float;
uniform vec3 uFade;
void main(){ gl_FragColor = vec4(uFade, 0.); }`;

// ============================================================================ the fluid layer itself
// Drawn on the renderer's window grid (same tessellation as the skin, so it never z-fights), but every
// vertex is clamped into the bounding box of wet matter: outside it the grid collapses to nothing and costs
// no fill.
export const FLUID_SURF_VERT = /* glsl */`
precision highp float;
uniform sampler2D tA0, tFluid;
uniform vec4 uWin, uBox;
varying vec2 vUv; varying vec3 vW;
${FLUID_H}
void main(){
  vec2 P = clamp(uWin.xy + position.xy * uWin.zw, uBox.xy, uBox.zw);
  vUv = (P - uWin.xy) / uWin.zw;
  float fh = fluidHeight(texture2D(tFluid, vUv).r);
  vW = vec3(P, texture2D(tA0, vUv).r + fh + 0.0015);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;

export const FLUID_SURF_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; varying vec3 vW;
uniform sampler2D tFluid, tB, tC, tDetail, tStain;
uniform vec4 uWin;
uniform vec2 uFluidTexel, uPatch;
uniform float uTile, uHasStain;
${MATTER_LIB}
${FLUID_H}
void main(){
  vec4 f = texture2D(tFluid, vUv);
  float phi = f.r;
  // thin liquids (blood, serum) wick along the skin furrows: their outline follows the micro relief, not a circle
  float thinL = clamp((f.g + f.b) / max(phi, 1e-3), 0., 1.);
  float wick = (0.78 - texture2D(tDetail, vW.xy / uTile).b) * 0.30 * thinL * smoothstep(0.08, 0.22, phi) * (1.0 - smoothstep(0.5, 1.1, phi));
  float phiR = phi;
  phi = max(phi + wick, 1e-3);
  float edge = smoothstep(FLUID_T, FLUID_T + 0.06, phi);
  vec3 st = uHasStain > 0.5 ? texture2D(tStain, vW.xy / uPatch + 0.5).rgb : vec3(0.);
  float film = max(st.r, max(st.g, st.b));
  // the wet margin just outside the liquid: contact shadow + a thin clear film that wets the skin (meniscus)
  float halo = smoothstep(0.010, FLUID_T * 0.8, phiR) * (1.0 - edge);
  if (edge < 0.01 && film < 0.02 && halo < 0.01) discard;
  vec2 sg = texture2D(tB, vUv).xy;
  vec3 V = normalize(cameraPosition - vW);
  float shF = texture2D(tC, vUv).r;
  vec4 outc = vec4(0.);

  // ---- thin residue: a tinted, shiny film that follows the skin relief
  if (film >= 0.02 && edge < 0.995) {
    vec4 det = texture2D(tDetail, vW.xy / uTile);
    vec3 Ns = normalize(vec3(-sg - (det.rg - 0.5) * 1.1, 1.));
    float wet = smoothstep(0.02, 0.5, st.b);
    float pusF = smoothstep(0.02, 0.6, st.r), bloodF = smoothstep(0.02, 0.5, st.g);
    // residue gathers in the furrows
    float furrow = 1.0 - det.b;
    vec3 tint = mix(vec3(0.80, 0.66, 0.32), vec3(0.46, 0.035, 0.025), smoothstep(0.02, 0.5, st.g) / max(smoothstep(0.02, 0.5, st.g) + smoothstep(0.02, 0.6, st.r), 1e-3));
    // ...and is never an even coat: it breaks up into thin patches and streaks
    float patchy = vnoise(vW.xy * 4.5) * 0.5 + vnoise(vW.xy * 17.0 + 3.1) * 0.3 + vnoise(vW.xy * 1.7 + 9.0) * 0.2;
    // the edge of a smear is ragged and fades out through the noise (a clean gaussian band read as an artefact)
    // (soft: no thresholded islands. What a wipe leaves is a thin wet smear - mostly sheen, hardly any body colour)
    float soft = 0.6 + 0.4 * patchy;
    pusF *= soft; wet *= soft; bloodF *= mix(soft, 1.0, 0.4);
    float ta = clamp(pusF * (0.05 + 0.10 * furrow) + bloodF * (0.16 + 0.26 * furrow) * (0.6 + 0.6 * patchy), 0., 0.6);
    float sh = mix(0.45, 1.0, shF);
    vec3 lit = tint * (uLightCol * clamp(dot(Ns, uLightDir) * 0.6 + 0.4, 0., 1.) * sh + vec3(0.05));
    float shine = max(wet, 0.30 * max(pusF, bloodF));
    vec3 spec = matterSpec(Ns, V, mix(0.26, 0.12, wet), 0.04, shF) * shine * 0.8;
    outc = vec4(lit * ta + spec, ta);
  }

  if (halo >= 0.01) {
    vec4 det = texture2D(tDetail, vW.xy / uTile);
    vec3 Nh = normalize(vec3(-sg - (det.rg - 0.5) * 0.7, 1.));
    float bl = clamp(f.g / max(phi, 1e-3), 0., 1.);
    float ca = halo * halo * halo * (0.20 + 0.14 * (1.0 - det.b));               // contact shadow only close in; darker in the furrows
    // the pile sits in a thin clear puddle of serum: a glossy film that keeps the skin's relief
    vec3 wetS = matterSpec(Nh, V, 0.06, 0.04, mix(shF, 1.0, 0.3)) * smoothstep(0.0, 0.5, halo) * 1.25;
    vec4 ring = vec4(mix(vec3(0.20, 0.085, 0.05), vec3(0.22, 0.01, 0.01), bl) * ca * 0.35 + wetS, ca);
    outc = vec4(ring.rgb + outc.rgb * (1.0 - ring.a), ring.a + outc.a * (1.0 - ring.a));
  }

  // ---- the body of the liquid
  if (edge >= 0.01) {
    // slope of the surface at two scales: the wide one carries the shape of the mound (a per-blob slope read as
    // kneaded clay), the fine one only keeps the rim crisp
    vec2 e = uFluidTexel * 1.25, e2 = uFluidTexel * 3.6;
    float hC = fluidHeight(phi);
    float hx = fluidHeight(texture2D(tFluid, vUv + vec2(e.x, 0.)).r) - fluidHeight(texture2D(tFluid, vUv - vec2(e.x, 0.)).r);
    float hy = fluidHeight(texture2D(tFluid, vUv + vec2(0., e.y)).r) - fluidHeight(texture2D(tFluid, vUv - vec2(0., e.y)).r);
    float pxa = texture2D(tFluid, vUv + vec2(e2.x, 0.)).r, pxb = texture2D(tFluid, vUv - vec2(e2.x, 0.)).r;
    float pya = texture2D(tFluid, vUv + vec2(0., e2.y)).r, pyb = texture2D(tFluid, vUv - vec2(0., e2.y)).r;
    vec2 fgW = vec2(fluidHeight(pxa) - fluidHeight(pxb), fluidHeight(pya) - fluidHeight(pyb)) / (2.0 * e2 * uWin.zw);
    vec2 fgF = vec2(hx, hy) / (2.0 * e * uWin.zw);
    float hAvg = 0.25 * (fluidHeight(pxa) + fluidHeight(pxb) + fluidHeight(pya) + fluidHeight(pyb));
    float inner = smoothstep(0.010, 0.040, min(hC, hAvg));
    vec2 fg = mix(fgF, fgW, 0.95 * inner);
    fg *= min(1.0, 2.6 / max(length(fg), 1e-4));
    float blood = clamp(f.g / phi, 0., 1.), serum = clamp(f.b / phi, 0., 1.), dry = clamp(f.a / phi, 0., 1.);
    float hO = fluidDepth(phi);
    float tk = clamp(hO / 0.060, 0., 1.);
    // curds
    vec2 q = vW.xy * 19.0;
    float nLow = vnoise(vW.xy * 4.3 + 7.0);
    float curd = vnoise(q + nLow * 3.0) * 0.62 + vnoise(q * 2.9 + 13.0) * 0.38;
    // blood does not dissolve into pus and does not sit in it as a blob: it is drawn out into thin pink-red
    // threads that follow the flow (a domain-warped, strongly stretched noise)
    vec2 w = vW.xy * 6.0 + vec2(nLow * 3.6, -nLow * 2.7);
    float s1 = vnoise(vec2(w.x * 0.45 + w.y * 3.4, w.y * 0.30 - w.x * 0.55) * 2.1);
    float s2 = vnoise(vec2(w.x * 2.9 - w.y * 0.5, w.x * 0.4 + w.y * 0.6) * 2.6 + 5.0);
    float thread = (1.0 - abs(2.0 * s1 - 1.0)) * 0.65 + (1.0 - abs(2.0 * s2 - 1.0)) * 0.35;         // ridged: thin lines
    float bm = smoothstep(0.52, 0.95, blood * 0.95 + thread * (0.25 + 0.75 * blood) * (1.0 - 0.6 * blood) + blood * blood * 0.5);
    bm *= smoothstep(0.02, 0.10, blood);
    float clear = serum * (1.0 - bm);
    float lumpy = (1.0 - clear) * (1.0 - 0.75 * bm);

    // a pile of pus is rope folded over rope: soft creases remain where the coils have fused
    vec2 fq = vW.xy * 5.2 + vec2(nLow * 2.2, -nLow * 1.8) + vec2(vnoise(vW.yx * 2.3 + 4.0), vnoise(vW.xy * 2.3 + 9.0)) * 2.4;
    float fold = abs(2.0 * vnoise(fq) - 1.0);
    float crease = (1.0 - smoothstep(0.0, 0.30, fold)) * lumpy * smoothstep(0.25, 0.8, tk) * (1.0 - dry * 0.5);
    vec3 N = normalize(vec3(-(sg * 0.6 + fg), 1.));
    N = bumpN(N, vW, (curd - 0.5) * 0.0022 * lumpy * (0.35 + 0.65 * tk) - crease * 0.0030);

    vec3 pusC = pusAlbedo(tk, curd, nLow);
    vec3 bloodC = mix(bloodAlbedo(tk * 0.8), vec3(0.16, 0.03, 0.02), dry * 0.6);
    vec3 alb = mix(pusC, mix(bloodC, pusC * vec3(1.0, 0.45, 0.42), 0.35 * (1.0 - blood)), bm);       // threads in pus are pink-red, not maroon
    alb = mix(alb, vec3(0.80, 0.62, 0.26), clear);
    alb *= 1.0 - 0.16 * dry * (1.0 - bm);
    // Beer-Lambert: a thin smear lets the skin show through, a pile is opaque
    float op = mix(1.0 - exp(-hO * 55.0), 1.0 - exp(-hO * 48.0), bm);
    op = mix(op, 0.08 + 0.22 * tk, clear);

    float sh = mix(shF, 1.0, 0.66);       // (pale matter in a hard shadow reads olive: keep some fill)
    // thickness shading: thin rims are darker and warmer, the crest of a mound is the lightest
    float ao = (0.88 + 0.12 * smoothstep(0.25, 0.7, curd)) * mix(0.86, 1.0, smoothstep(0.0, 0.6, tk)) * (1.0 - 0.10 * crease);
    vec3 scat = vec3(1.0, 0.76, 0.36) * (1.0 - bm) * mix(1.5, 0.7, tk);
    vec3 col = matterDiffuse(alb, N, V, sh, ao, mix(vec3(0.42, 0.33, 0.23), vec3(0.35, 0.2, 0.16), bm), scat);
    // wet gloss: the mound's own slope gives one broad moving highlight, the curds break up a second, softer lobe
    float rough = mix(0.035, 0.11, smoothstep(0.45, 0.8, curd) * lumpy) + dry * 0.22;
    vec3 Nsm = normalize(vec3(-(sg * 0.6 + fg), 1.));
    float so = mix(shF, 1.0, 0.25);
    vec3 spec = matterSpec(N, V, rough, 0.05, so) * 1.2 + matterSpec(Nsm, V, 0.02 + dry * 0.2, 0.045, so) * 2.4;
    // meniscus: a bright wet rim where the liquid meets the skin
    spec += matterEnv(reflect(-V, normalize(vec3(-fg * 0.5, 1.))), 0.2) * 0.05 * (1.0 - tk) * so;
    col = matterUV(col, vec3(1.0, 0.74, 0.20), (1.0 - bm) * (1.0 - 0.5 * clear));
    float a = edge * op;
    vec4 body = vec4(col * a + spec * edge, max(a, clamp(dot(spec, vec3(0.33)), 0., 1.) * edge));
    outc = vec4(body.rgb + outc.rgb * (1.0 - body.a), body.a + outc.a * (1.0 - body.a));
  }
  gl_FragColor = vec4(matterEncode(outc.rgb), outc.a);
}`;

// ============================================================================ lens drops (optional post chunk)
// GLSL for a post pass that wants refracting, defocused drops stuck on the lens. Feed it from
// Fluid.lens.write(uniformVec4Array, uniformVec3Array):  uDrops[i] = (x, y, radius, strength) in uv units
// (radius relative to the screen height), uDropTint[i] = rgb.
//   vec2 uv2 = lensDrops(vUv, aspect, tint, tintA, highlight, blur);
export const LENS_DROPS_GLSL = /* glsl */`
#ifndef LENS_DROP_COUNT
#define LENS_DROP_COUNT 8
#endif
uniform vec4 uDrops[LENS_DROP_COUNT];
uniform vec3 uDropTint[LENS_DROP_COUNT];
vec2 lensDrops(vec2 uv0, float aspect, out vec3 tint, out float tintA, out float hl, out float blur){
  vec2 uv = uv0; tint = vec3(0.); tintA = 0.; hl = 0.; blur = 0.;
  for (int i = 0; i < LENS_DROP_COUNT; i++) {
    vec4 d = uDrops[i];
    if (d.w <= 0.001) continue;
    vec2 q = (uv0 - d.xy) * vec2(aspect, 1.) / d.z;
    q.y *= 0.82 + 0.36 * step(0., -q.y);                                   // heavy bottom
    float an = atan(q.y, q.x), sd = float(i) * 1.7;
    float r = length(q) / (1.0 + 0.14 * sin(an * 3.0 + sd) + 0.07 * sin(an * 5.0 + sd * 2.3));
    if (r < 1.0) {
      float m = (1.0 - smoothstep(0.55, 1.0, r)) * d.w;
      float lensN = sqrt(max(1.0 - r * r, 0.0));
      uv -= q * d.z * (0.55 - 0.35 * lensN) * 1.6 * m / vec2(aspect, 1.);  // a drop is a tiny fisheye: it flips what is behind
      tint += uDropTint[i] * m; tintA += m * (0.30 + 0.25 * (1.0 - lensN));
      hl += m * (1.0 - smoothstep(0.0, 0.28, length(q - vec2(-0.32, 0.36)))) * 0.14;
      hl += m * smoothstep(0.80, 0.97, r) * (1.0 - smoothstep(0.97, 1.0, r)) * 0.05 * step(q.y, 0.0);
      blur = max(blur, m);
    }
  }
  return uv;
}`;
