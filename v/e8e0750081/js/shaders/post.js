export const DOWN_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uSpread;
void main(){
vec2 o = uTexel * uSpread;
vec3 c = texture2D(tSrc, vUv + vec2(-o.x, -o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x, -o.y)).rgb
+ texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x, o.y)).rgb;
gl_FragColor = vec4(min(c * 0.25, vec3(24.0)), 1.);
}`;
export const POST_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene, tBlur1, tBlur2, tBlur3;
uniform vec2 uRes;
uniform vec2 uSceneTexel;
uniform float uTime, uDof, uFlash, uCA;
uniform float uSat;
uniform float uFocusY;
uniform float uFocusW;
uniform float uEdgeAA;
uniform int uDropN;
uniform vec4 uDrops[14];
uniform vec3 uDropTint[14];
#ifndef QUALITY
#define QUALITY 2
#endif
vec3 aces(vec3 x){ return clamp((x*(2.51*x + 0.03)) / (x*(2.43*x + 0.59) + 0.14), 0., 1.); }
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float luma(vec3 c){ return dot(min(c, vec3(4.0)), vec3(0.299, 0.587, 0.114)); }
vec3 sharp(vec2 uv){
vec3 c = texture2D(tScene, uv).rgb;
#if QUALITY >= 2
vec2 t = uSceneTexel;
if (uEdgeAA < 0.5) return c;
float lm = luma(c);
float lnw = luma(texture2D(tScene, uv + vec2(-t.x, t.y) * 0.5).rgb), lne = luma(texture2D(tScene, uv + vec2(t.x, t.y) * 0.5).rgb);
float lsw = luma(texture2D(tScene, uv + vec2(-t.x, -t.y) * 0.5).rgb), lse = luma(texture2D(tScene, uv + vec2(t.x, -t.y) * 0.5).rgb);
float lmin = min(lm, min(min(lnw, lne), min(lsw, lse))), lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
if (lmax - lmin > max(0.05, lmax * 0.14)) {
vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), (lnw + lsw) - (lne + lse));
float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + max((lnw + lne + lsw + lse) * 0.03, 0.008));
dir = clamp(dir * rcp, -3.0, 3.0) * t;
vec3 e = 0.5 * (texture2D(tScene, uv + dir * 0.33).rgb + texture2D(tScene, uv - dir * 0.33).rgb);
float le = luma(e);
if (le >= lmin && le <= lmax) c = e;
}
#endif
return c;
}
void main(){
vec2 uv = vUv;
float aspect = uRes.x / uRes.y;
vec3 tint = vec3(0.); float tintA = 0., hl = 0., lensBlur = 0., rimD = 0.;
float F = 0., FW = 0., body = 0.; vec3 gooC = vec3(0.), gooN = vec3(0., 0., 1.); vec2 D = vec2(0.);
for (int i = 0; i < 14; i++) {
if (i >= uDropN) break;
vec4 d = uDrops[i];
if (d.w <= 0.001) continue;
vec2 q = (vUv - d.xy) * vec2(aspect, 1.) / d.z;
q.y *= 0.82 + 0.36 * step(0., -q.y);
float an = atan(q.y, q.x), sd = float(i) * 1.7;
float big = smoothstep(0.022, 0.050, d.z);
q.x *= 1.0 + 0.30 * big * clamp(q.y, -0.6, 1.0);
float fing = pow(0.5 + 0.5 * sin(an * 4.0 + sd * 2.1 + 1.3 * sin(an * 2.0 + sd)), 3.0);
float r = length(q) / (1.0 - 0.20 * big + 0.05 * sin(an * 2.0 + sd) + big * (0.34 * fing + 0.07 * sin(an * 7.0 + sd * 2.3) + 0.04 * sin(an * 13.0 - sd)));
if (r < 1.0) {
float f = 1.0 - r * r; f *= f;
F += f; FW += f * d.w; D += q * d.z * f; tint += uDropTint[i] * f;
hl += f * d.w * (1.0 - smoothstep(0.0, 0.26, length(q - vec2(-0.30, 0.34)))) * 0.25;
}
}
if (F > 0.002) {
float w = FW / F, lensN = clamp(F, 0., 1.);
float m = smoothstep(0.03, 0.55, F) * w;
uv -= D / F * (0.55 - 0.35 * lensN) * 1.3 * m / vec2(aspect, 1.);
tint = tint / F * m; tintA = m * (0.15 + 0.10 * (1.0 - lensN));
hl += w * smoothstep(0.05, 0.13, F) * (1.0 - smoothstep(0.13, 0.30, F)) * 0.10 * step(D.y, 0.0);
lensBlur = m * 1.6;
body = smoothstep(0.10, 0.42, F) * w;
gooC = tint / max(m, 1e-3);
vec2 lp = vUv * vec2(aspect, 1.) * 95.0;
vec2 lump = vec2(sin(lp.x + 1.7 * sin(lp.y * 0.8)), cos(lp.y * 1.1 + 1.5 * sin(lp.x * 0.9))) * 0.20 + vec2(sin(lp.y * 2.3 + lp.x), cos(lp.x * 2.1 - lp.y)) * 0.09;
gooN = normalize(vec3(D / F * 30.0 * (1.0 - 0.45 * lensN) + lump * body, 0.34 + 0.75 * lensN));
rimD = w * smoothstep(0.02, 0.25, F) * (1.0 - smoothstep(0.25, 0.60, F));
}
vec3 col; float radPx = 0.0;
#if QUALITY >= 1
float off = abs(vUv.y - uFocusY) * 2.0;
float fw = uFocusW > 0.0 ? uFocusW : 0.10;
off = max(off - fw, 0.0) / (1.0 - fw);
float rad = (uDof * pow(off, 2.2) * 0.012 + lensBlur * 0.014) * uRes.y;
radPx = rad;
if (rad < 0.5) {
col = sharp(uv);
} else {
vec3 b1 = texture2D(tBlur1, uv).rgb, b2 = texture2D(tBlur2, uv).rgb, b3 = texture2D(tBlur3, uv).rgb;
col = mix(texture2D(tScene, uv).rgb, b1, clamp((rad - 0.5) / 2.0, 0., 1.));
col = mix(col, b2, clamp((rad - 2.5) / 4.0, 0., 1.));
col = mix(col, b3, clamp((rad - 6.5) / 9.0, 0., 1.));
}
#else
col = texture2D(tScene, uv).rgb;
#endif
vec2 c = vUv - 0.5; float cr = dot(c, c);
#if QUALITY >= 1
vec2 cd = c * (0.0025 * smoothstep(0.03, 0.40, cr) + 0.012 * uCA);
float ck = (smoothstep(0.04, 0.34, cr) * 0.25 + min(uCA, 1.0) * 0.25) * (1.0 - smoothstep(1.0, 2.0, radPx) * (1.0 - min(uCA, 1.0)));
col.r = mix(col.r, texture2D(tBlur1, uv + cd).r, ck);
col.b = mix(col.b, texture2D(tBlur1, uv - cd).b, ck);
vec3 glow = max(texture2D(tBlur3, uv).rgb - 1.5, 0.0);
col += glow * vec3(0.16, 0.10, 0.07);
#endif
col = mix(col, col * mix(vec3(0.92), tint / max(tintA, 1e-3) * 0.50, 0.55) + tint * 0.035, clamp(tintA, 0., 1.));
col *= 1.0 - 0.08 * rimD;
col += hl * vec3(1.2, 1.15, 1.0);
if (body > 0.002) {
vec3 L = normalize(vec3(-0.45, 0.62, 0.64));
float dif = 0.5 + 0.5 * dot(gooN, L), sp = pow(max(dot(gooN, normalize(L + vec3(0., 0., 1.))), 0.), 60.0);
vec3 goo = gooC * (0.72 + 1.45 * dif * dif) * mix(vec3(1.06, 0.80, 0.66), vec3(1.0, 0.98, 0.94), smoothstep(0.25, 0.85, dif)) + vec3(1.0, 0.98, 0.94) * sp * 3.0;
col = mix(col, goo, body * 0.94);
}
col *= 1.0 + uFlash * 0.6;
float vg = 1.0 / (1.0 + cr * 1.15); vg *= vg;
col *= mix(vg, 1.0, 0.10) * (1.0 - 0.25 * smoothstep(0.30, 0.62, cr));
col = aces(col * 0.50);
float lum = dot(col, vec3(0.299, 0.587, 0.114));
col = mix(vec3(lum), col, (1.05 - 0.22 * smoothstep(0.70, 1.0, lum)) * uSat);
col = pow(col, vec3(1.0 / 2.2));
vec2 gp = vUv * uRes;
float g = hash(gp + fract(uTime) * 91.7) - 0.5;
#if QUALITY >= 1
g = g * 0.75 + (hash(floor(gp * 0.5) + fract(uTime * 1.31) * 57.3) - 0.5) * 0.45;
#endif
float gl = dot(col, vec3(0.333));
col += g * mix(0.036, 0.014, smoothstep(0.15, 0.95, gl));
gl_FragColor = vec4(col, 1.);
}`;
