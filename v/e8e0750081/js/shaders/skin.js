import { LIGHTING } from './common.js';
import { FLUID_HEIGHT } from './field.js';
export const SKIN_VERT = `
precision highp float;
uniform sampler2D tA0;
uniform vec4 uWin;
varying vec2 vUv; varying vec3 vW;
void main(){
vUv = position.xy;
vec2 P = uWin.xy + vUv * uWin.zw;
vW = vec3(P, texture2D(tA0, vUv).r);
gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;
export const FINGER_SHADOW = `
uniform vec4 uFingerA[2];
uniform vec4 uFingerB[2];
vec2 fingerShadow(vec3 O, vec3 L){
float vis = 1.0, occ = 0.0;
for (int k = 0; k < 2; k++) {
float on = uFingerB[k].w;
if (on <= 0.0) continue;
vec3 A = uFingerA[k].xyz, ab = uFingerB[k].xyz - A, ao = O - A; float r = uFingerA[k].w;
float abab = dot(ab, ab), abL = dot(ab, L), aoL = dot(ao, L), aoab = dot(ao, ab);
float s = clamp((aoab - aoL * abL) / max(abab - abL * abL, 1e-5), 0., 1.);
float t = max(dot(A + ab * s - O, L), 0.);
s = clamp(dot(O + L * t - A, ab) / abab, 0., 1.);
float d = length(O + L * t - A - ab * s);
float pen = r * 0.55 + t * 0.55;
float sh = mix(0.40, 1.0, smoothstep(r * 0.80 - pen, r * 0.80 + pen, d));
sh = mix(sh, 1.0, smoothstep(0.55, 1.0, s));
vis = min(vis, mix(1.0, sh, on));
float s0 = clamp(aoab / abab, 0., 1.);
float d0 = length(ao - ab * s0);
occ = max(occ, on * (1.0 - smoothstep(r * 0.95, r * 1.9, d0)) * (1.0 - smoothstep(0.5, 0.9, s0)));
}
return vec2(vis, occ);
}
`;
export const SKIN_FRAG = `
precision highp float;
varying vec2 vUv; varying vec3 vW;
uniform sampler2D tA0, tA1, tB, tC, tMacro, tDetail, tHist;
uniform vec2 uPatch;
uniform float uTile, uDetailK;
uniform vec3 uSkinTone;
uniform vec4 uSkinC;
uniform float uUV;
uniform float uSpecK;
uniform vec4 uAmbK;
#ifndef QUALITY
#define QUALITY 2
#endif
${LIGHTING}
${FINGER_SHADOW}
float ph12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float pnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
return mix(mix(ph12(i), ph12(i+vec2(1,0)), f.x), mix(ph12(i+vec2(0,1)), ph12(i+vec2(1,1)), f.x), f.y); }
void main(){
vec4 a0 = texture2D(tA0, vUv), a1 = texture2D(tA1, vUv), gb = texture2D(tB, vUv);
vec3 shc = texture2D(tC, vUv).rgb;
vec2 M = vW.xy - a0.yz;
vec2 muv = M / uPatch + 0.5;
vec4 mac = texture2D(tMacro, muv);
vec3 hist = texture2D(tHist, muv).rgb;
vec3 L = uLightDir;
vec2 fsh = fingerShadow(vW, L);
float shRaw = shc.r * fsh.x;
float sh = mix(0.66, 1.0, smoothstep(0.0, 1.0, shRaw)) * (1.0 - 0.30 * fsh.y);
vec2 duv = M / uTile + (mac.bg - 0.5) * 0.35;
vec4 det = texture2D(tDetail, duv);
float taut = a1.z, pus = a1.y, wound = a1.w, dark = a0.w;
float poreAmt = mix(0.45, 1.30, smoothstep(0.25, 0.8, mac.a + (mac.b - 0.5) * 0.5));
vec2 ds = (det.rg - 0.5) * 2.0;
float cav = det.b;
#if QUALITY >= 1
const mat2 ROT = mat2(0.7986, -0.6018, 0.6018, 0.7986);
vec4 det2 = texture2D(tDetail, ROT * duv * 0.53 + 0.37);
const mat2 ROT3 = mat2(-0.7314, -0.6820, 0.6820, -0.7314);
vec4 det3 = texture2D(tDetail, ROT3 * duv * 0.31 + 0.71);
float mk1 = smoothstep(0.25, 0.75, pnoise(M * 0.55 + 3.1)), mk2 = smoothstep(0.30, 0.70, pnoise(M * 0.37 + 17.0));
ds = ds * mix(0.8, 1.1, mac.a) * mix(0.55, 1.0, mk1) + ((det2.rg - 0.5) * ROT) * mix(1.2, 0.5, mk1) * mix(1.0, 0.6, mk2) + ((det3.rg - 0.5) * ROT3) * 1.1 * mk2;
cav = mix(mix(det.b, det2.b, 0.3), det3.b, 0.25 * mk2);
#endif
float bl = clamp(-a1.x, 0., 1.);
float lod = smoothstep(0.004, 0.016, max(fwidth(duv.x), fwidth(duv.y)));
ds *= uDetailK * (1.0 - 0.25 * taut) * (1.0 - 0.7 * max(wound, dark)) * (1.0 - 0.10 * bl);
#if QUALITY >= 1
{
vec2 fM = fwidth(M), fP = max(fwidth(vW.xy), vec2(1e-6));
float sq = max(fM.x / fP.x, fM.y / fP.y), st = min(fM.x / fP.x, fM.y / fP.y);
float lost = max(max(smoothstep(1.25, 2.1, sq), 1.0 - smoothstep(0.45, 0.78, st)), smoothstep(0.06, 0.6, taut));
vec2 g = (texture2D(tDetail, vW.xy / uTile * 1.37 + 0.31).rg - 0.5) * 4.6 * uDetailK * (1.0 - 0.45 * taut) * (1.0 - 0.7 * max(wound, dark));
float lodP = smoothstep(0.004, 0.016, max(fP.x, fP.y) / uTile);
ds = mix(ds, g, lost * 0.85 * (1.0 - lodP));
lod = mix(lod, lodP, lost);
}
#endif
float pore = det.a * poreAmt * (1.0 - 0.20 * bl);
float pn1 = 0.0, pn2 = 0.0;
if (dark > 0.004) {
pn1 = pnoise(M * 34.0); pn2 = pnoise(M * 83.0 + 5.1);
float gk = smoothstep(0.1, 0.6, dark) * (1.0 - lod);
ds += (vec2(pnoise(M * 61.0 + 1.7), pnoise(M * 61.0 + 9.3)) - 0.5) * 1.5 * gk + (vec2(pn2, pnoise(M * 83.0 + 2.9)) - 0.5) * 0.8 * gk;
}
vec3 Nm = normalize(vec3(-gb.xy, 1.));
vec3 N  = normalize(vec3(-gb.xy - ds, 1.));
vec3 V = normalize(cameraPosition - vW);
vec3 mel = exp(-mac.g * uSkinC.x * vec3(0.50, 0.95, 1.40));
vec3 alb = uSkinTone * mel;
float react = (hist.r * 0.60 + hist.g * 0.40) * (0.45 + 1.1 * mac.b) * (1.0 - 0.85 * smoothstep(0.08, 0.5, hist.b));
float inflam = max(a1.x, 0.0);
#if QUALITY >= 1
if (inflam + react > 0.06) {
vec2 wp = M * 2.6 + (vec2(pnoise(M * 1.9 + 3.0), pnoise(M * 1.9 + 12.0)) - 0.5) * 1.9;
float rdg = 1.0 - abs(2.0 * pnoise(wp * 1.9) - 1.0);
float capv = smoothstep(0.90, 0.985, rdg) * smoothstep(0.30, 0.62, pnoise(M * 1.1 + 4.0)) * (1.0 - lod);
inflam += capv * 0.30 * smoothstep(0.35, 0.75, pnoise(M * 3.3 + 8.0)) * smoothstep(0.06, 0.45, inflam + react) * (1.0 - smoothstep(0.9, 1.5, inflam));
}
#endif
float red = mac.r * uSkinC.y + inflam + react;
red *= 1.0 - 0.80 * bl;
alb *= mix(vec3(1.), vec3(1.0, 0.63, 0.61), clamp(red, 0., 1.));
float deep = smoothstep(0.80, 1.65, red) * (1.0 - smoothstep(0.1, 0.5, pus));
alb *= mix(vec3(1.), vec3(0.90, 0.72, 0.74), deep * mix(0.35, 1.0, smoothstep(0.0, 0.25, wound)));
#if QUALITY >= 1
{
float mo = pnoise(M * 0.6 + 21.0) * 0.6 + pnoise(M * 1.7 + 5.0) * 0.4;
alb *= 1.0 + 0.07 * (mo - 0.5) * vec3(1.6, 0.2, -0.6);
vec2 vp = M * 0.42 + (vec2(pnoise(M * 0.5 + 40.0), pnoise(M * 0.5 + 51.0)) - 0.5) * 1.6;
float vein = smoothstep(0.86, 0.99, 1.0 - abs(2.0 * pnoise(vp) - 1.0)) * smoothstep(0.45, 0.75, pnoise(M * 0.23 + 60.0));
alb *= mix(vec3(1.), vec3(0.90, 0.97, 0.99), vein * 0.45 * (1.0 - clamp(red, 0., 1.)));
}
#endif
float tl = dot(uSkinTone, vec3(0.3, 0.5, 0.2));
vec3 paleCol = min(uSkinTone * vec3(1.11, 1.20, 1.19) + tl * tl * vec3(0.02, 0.07, 0.10), vec3(0.975, 0.92, 0.84)) * mix(vec3(1.), mel, 0.8);
float blm = bl * clamp(0.62 + 0.62 * mac.b + 0.25 * (det.b - 0.5), 0.45, 1.0);
float crown = smoothstep(0.0, 0.22, bl) * smoothstep(0.20, 0.72, taut);
alb = mix(alb, max(paleCol * 1.08, alb), min(blm * 0.55 + crown * 0.40, 0.95));
alb *= 1.0 + 0.13 * crown;
float crev = smoothstep(0.30, 0.80, cav);
crev = mix(crev, 1.0, max(lod, 0.35 * bl));
alb *= mix(vec3(0.86, 0.80, 0.78), vec3(1.), crev);
float poreT = clamp(pore * uSkinC.w, 0., 1.) * (1.0 - 0.75 * lod) * (1.0 - 0.3 * bl);
alb *= mix(vec3(1.), vec3(0.88, 0.78, 0.74), poreT * poreT);
alb *= 1.0 - 0.30 * smoothstep(0.62, 1.0, poreT);
float core = 0.0;
if (pus > 0.004) {
float pn = pnoise(M * 8.0) * 0.55 + pnoise(M * 21.0 + 3.7) * 0.45;
float pd = clamp(pus + (pn - 0.5) * 0.20 * (1.0 - pus * pus), 0., 1.);
float body = smoothstep(0.03 + 0.30 * bl, mix(0.74, 0.50, bl), pd);
core = smoothstep(0.52, 1.0, pd);
float warm = pnoise(M * 0.9 + 11.0);
float angry = smoothstep(0.15, 0.9, max(a1.x, 0.0) + bl);
vec3 deepCol = mix(vec3(0.90, 0.83, 0.68), mix(vec3(0.80, 0.61, 0.27), vec3(0.85, 0.72, 0.37), warm), angry);
vec3 coreCol = mix(vec3(0.94, 0.92, 0.85), mix(vec3(0.93, 0.84, 0.56), vec3(0.94, 0.89, 0.69), warm), angry);
vec3 pusCol = mix(deepCol, coreCol, core) * (0.94 + 0.12 * pn);
pusCol = mix(pusCol, pusCol * vec3(0.98, 0.92, 0.70), bl * 0.6);
pusCol = mix(pusCol, vec3(0.97, 0.95, 0.80), core * bl * 0.75);
float cl = 1.0 - abs(2.0 * pnoise(M * 5.5 + vec2(pnoise(M * 2.3) * 2.0, 7.0)) - 1.0);
pusCol = mix(pusCol, vec3(0.80, 0.30, 0.24), smoothstep(0.93, 0.99, cl) * bl * (1.0 - core) * 0.55 * (1.0 - lod));
float film = mix(0.60, 0.07, core) * (1.0 - 0.6 * bl);
vec3 roof = mix(pusCol, alb * vec3(1.08, 1.0, 0.86) + 0.04, film);
alb = mix(alb, roof, body * (0.86 + 0.10 * taut));
alb *= 1.0 - mix(vec3(0.02, 0.10, 0.10), vec3(0.03, 0.17, 0.15), bl) * smoothstep(0.02, 0.22, pd) * (1.0 - body);
}
float throat = smoothstep(0.34, 0.74, wound);
alb = mix(alb, mix(vec3(0.50, 0.075, 0.06), vec3(0.085, 0.012, 0.012), throat), smoothstep(0.02, 0.36, wound) * 0.94);
if (dark > 0.004) {
float dn = pn1 * 0.6 + pn2 * 0.4;
float hue = pnoise(M * 1.7 + 5.0);
float dk = smoothstep(0.28, 0.95, dark + (dn - 0.5) * 0.40);
vec3 wall = mix(vec3(0.44, 0.29, 0.15), vec3(0.33, 0.24, 0.15), hue);
vec3 top = mix(vec3(0.050, 0.032, 0.022), vec3(0.17, 0.10, 0.052), hue * hue);
vec3 plug = mix(wall, top, dk) * (0.74 + 0.52 * dn);
plug += vec3(0.10, 0.075, 0.04) * smoothstep(0.62, 0.9, pn2) * dk;
alb = mix(alb, plug, smoothstep(0.02, 0.42, dark));
}
float aoMacro = clamp(1.0 - gb.z * 0.010, mix(0.64, 0.85, bl), 1.07);
float contact = shc.b;
float ao = aoMacro * mix(0.74, 1.0, crev) * (1.0 - shc.g) * (1.0 - 0.5 * contact) * (1.0 - mix(0.70, 0.40, bl) * fsh.y);
ao *= 1.0 - 0.45 * smoothstep(0.05, 0.6, dark) * (1.0 - smoothstep(0.75, 1.0, dark));
ao *= 1.0 - 0.55 * throat;
sh = mix(sh, max(sh, 0.66), bl);
float ndl = dot(N, L), ndlm = dot(Nm, L);
vec3 wrap = vec3(0.44, 0.33, 0.27) + vec3(0.30, 0.34, 0.34) * bl * (1.0 - 0.6 * taut);
vec3 dif = clamp((vec3(mix(ndl, ndlm, 0.75), mix(ndl, ndlm, 0.3), ndl) + wrap) / (1.0 + wrap), 0., 1.);
vec3 shCol = pow(vec3(sh), mix(vec3(0.82, 1.0, 1.12), vec3(0.90, 1.0, 1.05), bl));
float term = smoothstep(0.0, 0.3, dif.r) * (1.0 - smoothstep(0.15, 0.6, dif.b));
vec3 bleed = vec3(0.85, 0.16, 0.07) * (term * 0.08 + (shCol.r - shCol.b) * 0.06) * (1.0 - 0.6 * bl);
vec3 amb = mix(vec3(0.34, 0.21, 0.18), vec3(0.40, 0.42, 0.47), N.z * 0.5 + 0.5) * 0.40 * uAmbK.rgb * uAmbK.a;
vec3 fill = vec3(0.150, 0.145, 0.14) * clamp(dot(Nm, FILL_DIR) * 0.6 + 0.4, 0., 1.) * uAmbK.rgb * uAmbK.a;
vec3 col = alb * (uLightCol * (dif * shCol + bleed + vec3(0.16, 0.09, 0.06) * bl * (1.0 - 0.75 * taut)) + (amb + fill) * ao);
col += alb * uLightCol * vec3(0.30, 0.235, 0.21) * (1.0 - clamp(dif.g * shCol.g * 1.6, 0., 1.)) * mix(0.75, 1.0, ao) * uAmbK.a;
float thin = clamp(-gb.z * 0.02, 0., 1.);
col += alb * vec3(0.9, 0.2, 0.1) * thin * clamp(0.6 - ndlm, 0., 1.) * 0.12 * sh;
col += alb * uLightCol * vec3(0.62, 0.40, 0.33) * smoothstep(0.1, 0.9, thin + 0.6 * taut) * clamp(0.5 - ndlm, 0., 1.) * mix(0.55, 0.20, bl);
col *= 1.0 + 0.12 * clamp(dot(M / uPatch, normalize(L.xy)) * 1.6, -1., 1.);
vec3 H = normalize(L + V);
float ndh = clamp(dot(N, H), 0., 1.), ndv = clamp(dot(N, V), 0., 1.);
float F = fresnel(dot(V, H), 0.035);
float oil = clamp(mix(0.22, 1.0, mac.a) * uSkinC.z, 0., 1.3);
float toneL = dot(uSkinTone, vec3(0.3, 0.5, 0.2));
float darkK = 1.0 - smoothstep(0.12, 0.55, toneL);
oil *= mix(0.45, 1.25, smoothstep(0.25, 0.75, pnoise(M * 0.8 + 33.0) * 0.6 + pnoise(M * 2.6 + 8.0) * 0.4));
float wet = wound * (1.0 - dark) * (1.0 - 0.85 * throat);
float tight = max(taut, core * 0.85);
float specOcc = mix(0.30, 1.0, crev) * (1.0 - 0.8 * clamp(pore, 0., 1.)) * shRaw * (1.0 - contact) * (1.0 - 0.92 * smoothstep(0.05, 0.5, dark));
specOcc *= uSpecK * (1.0 - 0.45 * lod) * (1.0 + 0.8 * darkK);
vec3 specTint = mix(vec3(1.0), vec3(0.90, 0.97, 1.10), darkK);
float vis = 0.25 / max(0.12, dot(L, H) * dot(L, H));
#if QUALITY >= 1
float r1 = mix(0.58, 0.46, oil) + 0.10 * lod, r2 = mix(0.36, 0.27, max(oil * 0.7, tight)) + 0.14 * lod;
float lobes = ggx(ndh, r1*r1) * 0.50 + ggx(ndh, r2*r2) * (0.14 + 0.55 * oil + 0.75 * tight);
col += specTint * uLightCol * lobes * F * vis * clamp(ndl, 0., 1.) * specOcc * 2.4;
vec3 R = reflect(-V, N);
float Fv = fresnel(ndv, 0.035);
col += specTint * envMap(R, mix(0.5, 0.36, max(oil * 0.5, tight))) * Fv * specOcc * (0.30 + 0.6 * oil + 0.55 * tight) * ao;
col += uLightCol * smoothstep(0.25, 0.8, poreT) * clamp(dot(normalize(vec3(-gb.xy - ds * 2.2, 1.)), L) - ndlm, 0., 1.) * 0.10 * shRaw * (1.0 - lod);
if (taut > 0.02) {
vec3 Nc = normalize(vec3(-gb.xy - ds * 0.25, 1.));
float tk2 = taut * (1.0 - 0.9 * max(wound, dark)) * shRaw * (1.0 - contact) * uSpecK;
float ncl = clamp(dot(Nc, L) * 3.0, 0., 1.), nch = clamp(dot(Nc, H), 0., 1.);
col += uLightCol * min(ggx(nch, 0.06), 60.0) * F * tk2 * (0.085 + 0.10 * bl) * ncl;
col += uLightCol * ggx(nch, 0.22) * F * tk2 * 0.9 * bl * ncl;
col += envMap(reflect(-V, Nc), 0.12) * fresnel(clamp(dot(Nc, V), 0., 1.), 0.035) * tk2 * (0.8 + 0.5 * bl);
}
if (wet > 0.01) {
vec3 Rw = reflect(-V, normalize(mix(Nm, N, 0.35)));
col += envMap(Rw, 0.06) * fresnel(dot(Nm, V), 0.05) * wet * sh * 1.6;
}
#else
float r2 = mix(0.46, 0.32, max(oil * 0.7, tight));
col += uLightCol * ggx(ndh, r2*r2) * (0.45 + 0.5 * oil + 0.75 * tight + 2.0 * wet) * F * vis * clamp(ndl, 0., 1.) * specOcc * 2.4;
col += vec3(0.40) * fresnel(ndv, 0.035) * specOcc * (0.30 + 0.6 * oil + 0.55 * tight + wet) * ao * smoothstep(-0.2, 0.8, reflect(-V, N).z);
#endif
col += uLightCol * vec3(1.0, 0.97, 0.92) * crown * 0.15 * pow(clamp(dot(Nm, H), 0., 1.), 9.0) * shRaw * (1.0 - contact) * (1.0 - max(wound, dark));
if (uUV > 0.0) {
float seb = smoothstep(0.20, 0.7, pore) * smoothstep(0.35, 0.85, mac.a) * (1.0 - lod);
col += vec3(0.42, 0.26, 1.0) * ggx(ndh, 0.12) * F * clamp(ndl, 0., 1.) * 0.9 * shRaw;
col *= 0.75 + 0.5 * clamp(mix(ndl, ndlm, 0.4), 0., 1.) * sh;
vec3 glow = vec3(1.0, 0.36, 0.14) * seb * 0.9
+ vec3(0.70, 1.0, 0.28) * (pus * 1.5 + smoothstep(0.05, 0.6, dark) * 1.3)
+ vec3(0.30, 0.40, 1.0) * 0.05 * (1.0 - crev);
col += glow * uUV * (0.4 + 0.6 * ao);
}
gl_FragColor = vec4(col, 1.);
}`;
export const FLUID_VERT = `
precision highp float;
uniform sampler2D tA0, tFluid;
uniform vec4 uWin;
varying vec2 vUv; varying vec3 vW;
${FLUID_HEIGHT}
void main(){
vUv = position.xy;
vec2 P = uWin.xy + vUv * uWin.zw;
float fh = fluidHeight(texture2D(tFluid, vUv).r);
vW = vec3(P, texture2D(tA0, vUv).r + fh + 0.002);
gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;
export const FLUID_FRAG = `
precision highp float;
varying vec2 vUv; varying vec3 vW;
uniform sampler2D tFluid, tB, tC, tDetail;
uniform vec4 uWin;
uniform vec2 uFluidTexel;
${LIGHTING}
${FLUID_HEIGHT}
void main(){
vec4 f = texture2D(tFluid, vUv);
float phi = f.r;
float edge = smoothstep(FLUID_T, FLUID_T + 0.05, phi);
if (edge < 0.02) discard;
vec2 e = uFluidTexel * 1.25;
float hx = fluidHeight(texture2D(tFluid, vUv + vec2(e.x, 0.)).r) - fluidHeight(texture2D(tFluid, vUv - vec2(e.x, 0.)).r);
float hy = fluidHeight(texture2D(tFluid, vUv + vec2(0., e.y)).r) - fluidHeight(texture2D(tFluid, vUv - vec2(0., e.y)).r);
vec2 fg = vec2(hx, hy) / (2.0 * e * uWin.zw);
fg *= min(1.0, 2.2 / max(length(fg), 1e-4));
vec2 sg = texture2D(tB, vUv).xy;
vec4 det = texture2D(tDetail, vW.xy * 0.9);
float thick = fluidDepth(phi);
float blood = clamp(f.g / phi, 0., 1.), serum = clamp(f.b / phi, 0., 1.), dry = clamp(f.a / phi, 0., 1.);
float lumpy = (1.0 - serum) * (1.0 - blood * 0.7);
vec3 N = normalize(vec3(-(sg * 0.6 + fg) - (det.rg - 0.5) * 0.5 * lumpy, 1.));
vec3 V = normalize(cameraPosition - vW), L = uLightDir;
float sh = texture2D(tC, vUv).r;
sh = mix(sh, 1.0, 0.35);
float tk = clamp(thick / 0.05, 0., 1.);
vec3 pusCol = mix(vec3(0.90, 0.72, 0.36), vec3(0.97, 0.92, 0.72), tk);
pusCol *= 0.93 + 0.14 * det.b;
vec3 bloodCol = mix(vec3(0.62, 0.05, 0.03), vec3(0.20, 0.004, 0.006), tk);
vec3 serumCol = vec3(0.95, 0.80, 0.42);
vec3 alb = mix(pusCol, bloodCol, smoothstep(0.05, 0.7, blood));
alb = mix(alb, serumCol, serum);
float opacity = mix(mix(0.55, 1.0, tk), mix(0.72, 0.97, tk), blood);
opacity = mix(opacity, 0.16 + 0.2 * tk, serum);
float ndl = dot(N, L);
vec3 dif = clamp((ndl + vec3(0.7, 0.55, 0.4)) / (1.0 + vec3(0.7, 0.55, 0.4)), 0., 1.);
vec3 amb = mix(vec3(0.30, 0.22, 0.18), vec3(0.42, 0.43, 0.46), N.z * 0.5 + 0.5) * 0.5;
vec3 col = alb * (uLightCol * dif * sh + amb);
float ndv = clamp(dot(N, V), 0., 1.);
col += alb * vec3(1.0, 0.75, 0.4) * pow(1.0 - ndv, 2.0) * 0.25 * (1.0 - blood);
vec3 R = reflect(-V, N);
float gloss = mix(0.10, 0.03, max(serum, blood)) + dry * 0.2;
float Fr = fresnel(ndv, 0.05);
vec3 spec = envMap(R, gloss) * Fr * 1.6 * sh;
float ndh = clamp(dot(N, normalize(L + V)), 0., 1.);
spec += uLightCol * ggx(ndh, 0.012) * 0.02 * sh;
float a = edge * opacity;
gl_FragColor = vec4(col * a + spec * edge, max(a, clamp(dot(spec, vec3(0.33)), 0., 1.) * edge));
}`;
export const HAIR_VERT = `
precision highp float;
attribute vec4 aRoot;
attribute vec4 aDir;
uniform sampler2D tA0;
uniform vec4 uWin;
uniform vec2 uRes;
uniform float uShadow, uPx;
uniform vec3 uLightDir;
uniform vec4 uHair;
varying float vSide, vT, vRnd;
vec3 hairPoint(vec3 root, float t){
vec2 perp = vec2(-aDir.y, aDir.x);
float len = aRoot.z * uHair.w;
vec2 xy = root.xy + (aDir.xy * t + perp * aDir.z * t * t) * len;
float z = root.z + aRoot.w * len * (t - 0.55 * t * t);
return vec3(xy, z);
}
void main(){
vec2 uv = (aRoot.xy - uWin.xy) / uWin.zw;
vec4 a0 = texture2D(tA0, uv);
vec3 root = vec3(aRoot.xy + a0.yz, a0.r);
float t = position.x;
vec3 p = hairPoint(root, t), p2 = hairPoint(root, t + 0.05);
if (uShadow > 0.5) {
float tl = 1.0 / max(uLightDir.z, 0.2);
p.xy -= uLightDir.xy * tl * (p.z - root.z);   p.z = root.z + 0.003;
p2.xy -= uLightDir.xy * tl * (p2.z - root.z); p2.z = root.z + 0.003;
}
vec4 c0 = projectionMatrix * viewMatrix * vec4(p, 1.);
vec4 c1 = projectionMatrix * viewMatrix * vec4(p2, 1.);
vec2 d = normalize((c1.xy / c1.w - c0.xy / c0.w) * uRes + 1e-5);
vec2 n = vec2(-d.y, d.x);
float wpx = max(uPx * (0.0030 + 0.0030 * aDir.w) * (1.0 - 0.8 * t), 1.5) * (uShadow > 0.5 ? 1.6 : 1.0);
vT = t; vSide = position.y; vRnd = aDir.w;
c0.xy += n * position.y * wpx / uRes * 2.0 * c0.w;
gl_Position = c0;
if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) gl_Position = vec4(2., 2., 2., 1.);
}`;
export const HAIR_FRAG = `
precision highp float;
uniform float uShadow, uPx;
uniform vec4 uHair;
varying float vSide, vT, vRnd;
void main(){
float cover = clamp(uPx * (0.0030 + 0.0030 * vRnd) * (1.0 - 0.8 * vT) / 1.5, 0.06, 1.0);
float a = (1.0 - vSide * vSide) * smoothstep(0.0, 0.08, vT) * (1.0 - smoothstep(0.7, 1.0, vT)) * cover;
if (uShadow > 0.5) { gl_FragColor = vec4(0.10, 0.03, 0.02, a * 0.20); return; }
vec3 c = uHair.rgb * mix(0.75, 1.25, vT) * (0.8 + 0.4 * vRnd);
gl_FragColor = vec4(c, a * 0.55);
}`;
export const IMPL_VERT = `
precision highp float;
attribute vec3 aLocal;
uniform sampler2D tA0;
uniform vec4 uWin;
uniform float uKind;
varying vec3 vW, vN, vL; varying float vSkinD;
void main(){
vec4 wp = modelMatrix * vec4(position, 1.);
vec3 n = normalize(mat3(modelMatrix) * normal);
float skinH = texture2D(tA0, clamp((wp.xy - uWin.xy) / uWin.zw, 0., 1.)).r;
if (uKind != 1.0) {
float pen = skinH + 0.003 - wp.z;
if (pen > 0.0) { wp.z += pen; wp.xy += n.xy * pen * 0.45; n = normalize(vec3(n.xy, n.z + pen * 6.0)); }
}
vSkinD = wp.z - skinH;
vW = wp.xyz; vN = n; vL = aLocal;
gl_Position = projectionMatrix * viewMatrix * wp;
}`;
export const IMPL_FRAG = `
precision highp float;
varying vec3 vW, vN, vL; varying float vSkinD;
uniform float uKind, uRadius;
uniform vec3 uTint;
uniform vec3 uAxis;
uniform float uMetal;
uniform float uSpecK;
uniform vec4 uAmbK;
uniform vec4 uGhost;
uniform float uGhostUp;
${LIGHTING}
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
return mix(mix(h12(i), h12(i+vec2(1,0)), f.x), mix(h12(i+vec2(0,1)), h12(i+vec2(1,1)), f.x), f.y); }
vec3 bump(vec3 N, float h, float k){
vec3 dpx = dFdx(vW), dpy = dFdy(vW);
float hx = dFdx(h), hy = dFdy(h);
vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
float det = dot(dpx, r1);
vec3 g = (hx * r1 + hy * r2) / (abs(det) + 1e-9) * sign(det);
return normalize(N - g * k);
}
void main(){
vec3 N = normalize(vN), V = normalize(cameraPosition - vW), L = uLightDir;
vec3 col;
if (uKind == 1.0) {
float knurl = vL.y;
vec3 T = normalize(uAxis - N * dot(uAxis, N));
float ang = atan(N.y, N.x);
float kn = 0.0, hgt = 0.0, kfade = 0.0;
if (knurl > 0.5) {
float a = vL.x * 22.0, b = ang * 5.0;
float fw = fwidth(a) + fwidth(b);
kfade = 1.0 - smoothstep(0.18, 0.55, fw);
float w = clamp(fw * 1.5, 0.02, 0.5);
kn = (smoothstep(0.5 - w, 0.5 + w, abs(fract(a + b) * 2.0 - 1.0)) + smoothstep(0.5 - w, 0.5 + w, abs(fract(a - b) * 2.0 - 1.0))) * 0.5 * kfade;
hgt = 0.0030 * kn;
}
N = bump(N, hgt, 1.0);
float ndv = clamp(dot(N, V), 0., 1.);
vec3 F0 = vec3(0.64, 0.65, 0.68);
vec3 F = F0 + (1.0 - F0) * pow(1.0 - ndv, 5.);
float rough = knurl > 0.5 ? mix(0.50, 0.40, kfade) : 0.16;
vec3 R = reflect(-V, N);
vec3 env = envMap(R, rough) * 0.5 + envMap(normalize(R + T * 0.22), rough) * 0.25 + envMap(normalize(R - T * 0.22), rough) * 0.25;
col = min(env, vec3(2.6)) * F * 1.25;
col += vec3(0.24, 0.25, 0.27) * (0.5 + 0.5 * N.z) * (knurl > 0.5 ? 0.70 + 0.6 * kn : 1.0);
col += vec3(0.52, 0.31, 0.24) * F * smoothstep(0.2, -0.7, R.z) * 0.60;
vec3 H = normalize(L + V);
float th = dot(H, T), nh = max(dot(N, H), 1e-3);
float bt = dot(H, cross(N, T));
float aniso = exp(-(th * th / 0.20 + bt * bt / 0.006) / (nh * nh));
col += uLightCol * aniso * F * 0.55 * clamp(dot(N, L) * 2.0, 0., 1.) * (knurl > 0.5 ? 0.35 : 1.0);
col *= mix(0.45, 1.0, smoothstep(0.0, 0.08, vSkinD));
} else {
float x = vL.x, ang = atan(vL.y, vL.z);
float dors = smoothstep(0.15, 0.75, cos(ang));
float joint = exp(-pow((x - 3.3) / 0.55, 2.)) + 0.8 * exp(-pow((x - 7.4) / 0.7, 2.));
float rho = (x < 1.0 ? sqrt(max(1.0 - (1.0 - x) * (1.0 - x), 0.0)) : 1.0) * (0.80 + 0.20 * smoothstep(0.4, 3.6, x));
float w = vL.y * rho;
vec2 nq = abs(vec2(x - 1.18, w)) - vec2(0.88, 0.50) + 0.40;
float sdn = length(max(nq, 0.0)) + min(max(nq.x, nq.y), 0.0) - 0.40;
float top = smoothstep(0.08, 0.24, cos(ang));
float nail = (1.0 - smoothstep(-0.035, 0.025, sdn)) * top;
float prox = smoothstep(0.42, 0.85, x);
float nfold = smoothstep(-0.03, 0.03, sdn) * (1.0 - smoothstep(0.05, 0.20, sdn)) * prox * top;
float freeEdge = nail * (1.0 - smoothstep(0.38, 0.46, x + 0.30 * w * w));
float lun = nail * smoothstep(1.56, 1.70, x - 0.55 * w * w) * (1.0 - smoothstep(0.14, 0.24, abs(w)));
float cz = 0.0;
for (int i = 0; i < 6; i++) {
float fi = float(i);
float xi = i < 3 ? 3.02 + 0.30 * fi : 7.05 + 0.36 * (fi - 3.0);
float d = x - xi - 0.07 * sin(ang * 2.3 + xi * 5.0) - 0.03 * sin(ang * 7.0 + fi);
cz += exp(-d * d / 0.0030) * (i == 1 || i == 4 ? 1.0 : 0.6) * (0.15 + 0.85 * dors);
}
float dp = x - 3.15 - 0.05 * sin(ang * 3.0);
cz += exp(-dp * dp / 0.0040) * (1.0 - dors) * 0.9;
cz = min(cz, 1.2);
float hgt = 0.0, gloss, f0;
vec3 alb;
if (uKind == 0.0) {
float cr = vn(vec2(x * 7.0, ang * 5.0)) * 0.6 + vn(vec2(x * 19.0 + 3.0, ang * 13.0)) * 0.4;
float tipw = sin(ang * 9.0 + vn(vec2(ang * 3.0, x * 2.0)) * 5.0) * smoothstep(1.5, 0.35, x) * smoothstep(0.0, 0.3, x);
float longw = sin(ang * 17.0 + vn(vec2(x * 1.7, ang * 2.0)) * 6.0) * smoothstep(3.6, 6.0, x) * 0.35;
hgt = (cr - 0.5) * 0.010 + tipw * 0.010 - cz * 0.016 + longw * 0.010 + nail * 0.005 - nfold * 0.003;
hgt *= uRadius;
float stretch = clamp(smoothstep(1.6, 0.2, x) * 0.55 + nail * 0.25 + (0.5 - cr) * 0.25 - cz * 0.3, 0., 1.);
vec3 flesh = vec3(0.86, 0.58, 0.50);
alb = mix(uTint, uTint * 0.66 + flesh * 0.30, stretch * 0.5);
alb *= (0.90 + 0.2 * cr) * (1.0 - 0.22 * cz);
gloss = mix(0.42, 0.60, stretch); f0 = 0.05;
if (uMetal > 0.0) { gloss = mix(gloss, 0.78, uMetal); }
} else {
float cr = vn(vec2(x * 9.0, ang * 7.0)) * 0.6 + vn(vec2(x * 23.0, ang * 19.0)) * 0.4;
float fineA = abs(fract(x * 6.5 + ang * 2.2 + 0.6 * vn(vec2(x * 3.0, ang * 2.0))) - 0.5);
float fineB = abs(fract(x * 5.2 - ang * 2.9 + 0.6 * vn(vec2(x * 2.5 + 7.0, ang * 2.0))) - 0.5);
float lines = (1.0 - smoothstep(0.0, 0.16, min(fineA, fineB))) * dors * (1.0 - nail);
float whorl = sin((length(vec2(x - 1.1, ang * 0.8)) * 34.0) + 2.0 * vn(vec2(x * 2.0, ang * 2.0))) * (1.0 - dors) * smoothstep(3.0, 1.6, x);
float ridges = sin(w * 58.0 + 1.5 * vn(vec2(x * 1.5, w * 6.0))) * nail * (1.0 - freeEdge);
hgt = ((cr - 0.5) * 0.008 * (1.0 - nail) - cz * 0.030 + nail * 0.014 - nfold * 0.022 - lines * 0.006 + whorl * 0.0022
+ smoothstep(0.16, 0.30, sdn) * (1.0 - smoothstep(0.30, 0.62, sdn)) * prox * top * 0.010 + ridges * 0.0010 + freeEdge * 0.008) * uRadius;
float mott = vn(vec2(x * 1.3 + 3.0, ang * 1.1)) * 0.6 + vn(vec2(x * 3.7, ang * 2.9 + 5.0)) * 0.4;
float flush = clamp(joint * 0.55 + smoothstep(1.5, 0.0, x) * 0.6 + nfold * 0.7 + (mott - 0.5) * 0.5, 0., 1.);
vec3 skin = uTint * (0.92 + 0.16 * cr) * mix(vec3(1.04, 1.02, 0.98), vec3(1.02, 0.78, 0.74), flush);
skin *= 1.0 - 0.34 * cz - 0.30 * nfold - 0.10 * lines;
vec3 bed = mix(uTint, vec3(0.80, 0.47, 0.45), 0.62) * (0.96 + 0.08 * vn(vec2(x * 2.0, w * 3.0)));
bed *= mix(vec3(1.0), vec3(1.04, 0.90, 0.90), smoothstep(1.3, 0.5, x));
vec3 plate = mix(bed, vec3(0.90, 0.78, 0.74), lun * 0.35);
plate *= 0.97 + 0.04 * ridges;
plate = mix(plate, vec3(0.88, 0.84, 0.76), freeEdge);
plate *= 1.0 - 0.24 * smoothstep(-0.16, 0.0, sdn);
float pm = smoothstep(0.25, 0.75, nail);
alb = mix(skin, plate, pm);
gloss = mix(0.20, 0.62, pm); f0 = mix(0.035, 0.045, pm);
}
N = bump(N, hgt, 1.0);
float ndl = dot(N, L), ndv = clamp(dot(N, V), 0., 1.);
vec3 wrap = uKind == 0.0 ? vec3(0.30, 0.30, 0.32) : vec3(0.46, 0.30, 0.22);
vec3 dif = clamp((ndl + wrap) / (1.0 + wrap), 0., 1.);
dif += vec3(0.30, 0.285, 0.27) * clamp(dot(N, FILL_DIR) * 0.6 + 0.4, 0., 1.);
dif += vec3(0.26, 0.15, 0.11) * clamp(0.45 - N.z, 0., 1.);
float lift = smoothstep(0.0, 0.55 * uRadius, vSkinD);
float occ = mix(0.42, 1.0, lift);
vec3 amb = mix(vec3(0.50, 0.34, 0.28), vec3(0.46, 0.44, 0.44), N.z * 0.5 + 0.5) * 0.66 * uAmbK.rgb * uAmbK.a;
col = alb * (uLightCol * dif * mix(0.62, 1.0, lift) + amb * occ);
if (uKind != 0.0) col += alb * uLightCol * vec3(0.30, 0.07, 0.04) * clamp(0.35 - ndl, 0., 1.);
vec3 H = normalize(L + V);
float ndh = clamp(dot(N, H), 0., 1.);
float rough = mix(0.55, 0.18, gloss);
float F = fresnel(dot(V, H), f0);
vec3 specTint = mix(vec3(1.0), alb * 2.4, uKind == 0.0 ? uMetal : 0.0);
float specK = (uKind == 0.0 ? 1.0 + 2.2 * uMetal : 1.0) * uSpecK;
col += specTint * uLightCol * ggx(ndh, rough * rough) * F * 0.25 / max(0.12, dot(L, H) * dot(L, H)) * clamp(ndl, 0., 1.) * 2.2 * occ * specK;
col += specTint * min(envMap(reflect(-V, N), rough), vec3(uKind == 0.0 ? 6.0 : 3.0)) * (fresnel(ndv, f0) + 0.35 * (uKind == 0.0 ? uMetal : 0.0)) * (0.5 + (uKind == 0.0 ? 1.2 : 0.7) * gloss) * occ * specK;
if (uKind == 2.0) {
vec3 Ncl = normalize(mix(normalize(vN), N, 0.3));
float pmc = smoothstep(0.25, 0.75, nail);
col += min(envMap(reflect(-V, Ncl), 0.08), vec3(4.0)) * fresnel(clamp(dot(Ncl, V), 0., 1.), 0.05) * pmc * 0.55 * occ * uSpecK;
}
if (uKind == 0.0) col += alb * pow(1.0 - ndv, 3.0) * 0.20 * (1.0 - uMetal);
else col = col * (1.0 - 0.16 * pow(1.0 - ndv, 2.0)) + alb * vec3(0.9, 0.25, 0.12) * pow(1.0 - ndv, 3.0) * 0.14;
}
float alpha = smoothstep(0.015, uKind == 0.0 ? 0.10 : 0.17, abs(dot(normalize(vN), V)));
if (uGhost.z > 0.0) {
vec2 gp = gl_FragCoord.xy - uGhost.xy;
gp.y -= clamp(gp.y, 0.0, uGhostUp);
alpha *= mix(0.14, 1.0, smoothstep(uGhost.z, uGhost.w, length(gp)));
}
gl_FragColor = vec4(col, alpha);
}`;
