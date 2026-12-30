// "Field" passes: textures fitted to a window of skin around the view, re-rendered only where something changed.
//   A (MRT x2): analytic deformation of the skin by lesions + the pressing implement
//   B: gradient / curvature of the height field
//   C: soft shadows marched through heightfield + fluid + caster slab (+ fluid contact mask)
// Every pass is scissored by the renderer to the dirty rectangle, so all of them must be purely local functions
// of the window coordinate.
import { NOISE, BASE_HEIGHT } from './common.js';
import { BIN_W, BIN_H, BIN_SLOTS } from '../deform.js';

export const DEFORM_FRAG = /* glsl */`
precision highp float;
precision highp sampler2D;
in vec2 vUv;
layout(location = 0) out vec4 o0;   // height, material offset xy, dark plug
layout(location = 1) out vec4 o1;   // redness(+)/blanch(-), pus head, taut, wound
uniform vec4 uWin;                  // x0, y0, w, h in world units
uniform vec2 uPatch;
uniform sampler2D tPrims;           // N x 4 float: per-primitive parameters
uniform sampler2D tBins;            // per-cell lists of primitive indices (+1)
uniform sampler2D tMacro;
uniform vec4 uPad[2];               // x, y, radius, depth
uniform vec2 uDrag[2];              // how far each pad has dragged the skin
uniform vec4 uPadDir;               // unit direction each finger lies along (xy: pad 0, zw: pad 1)
uniform vec4 uPadFx;                // pinch bulge, blanch, flush, fold
uniform int uImpl;                  // 0 = two finger pads, 1 = extractor loop (pad 0 = centre, radius), 2 = needle point
${NOISE}
${BASE_HEIGHT}

void main(){
  vec2 P = uWin.xy + vUv * uWin.zw;

  // ---- pressing implement: lateral drag, dents, displaced tissue, bulge and compressive folds
  vec2 disp = vec2(0.);
  float dent = 0., fold = 0., ridge = 0., pale = 0., tautP = 0., ring = 0., flushS = 0.;
  vec2 pMid = vec2(0.), pAx = vec2(1., 0.); float pRl = 1., pAw = 1., pK = 0.;      // the pinch mound, for per-lesion use
  if (uPad[0].z > 0.0) {
    if (uImpl == 0) {
      vec2 mid = 0.5 * (uPad[0].xy + uPad[1].xy);
      vec2 ax = uPad[1].xy - uPad[0].xy; float sep = max(length(ax), 1e-3); ax /= sep;
      float n = vnoise(P * 3.1) * 2.5 + vnoise(P * 8.7) * 0.9;
      float nE = vnoise(P * 2.3 + 4.0) * 0.6 + vnoise(P * 6.1) * 0.4;      // ragged edge of the bloodless zone
      for (int k = 0; k < 2; k++) {
        vec4 pad = uPad[k];
        vec2 f = k == 0 ? uPadDir.xy : uPadDir.zw;
        vec2 d = P - pad.xy; float dl = max(length(d), 1e-4);
        float u = dot(d, f), v = dot(d, vec2(-f.y, f.x));
        float q = length(vec2(u > 0. ? u / 1.8 : u, v)) / pad.z;         // contact patch is longer where the finger lies
        // drag of the skin under the pad. The falloff widens with the drag so the material map can never fold over
        // itself (a fold showed up as a hard-edged slab between the fingers)
        float dw = max(pad.z * 1.5, 2.1 * length(uDrag[k]));
        disp += uDrag[k] * exp(-dl * dl / (dw * dw));
        float cap = 1.0 - smoothstep(0.30, 1.18, q);
        dent -= pad.w * cap * (0.8 + 0.2 * cap);
        vec2 toMid = (mid - pad.xy) / max(length(mid - pad.xy), 1e-4);
        float inward = smoothstep(-0.25, 0.8, dot(d / dl, toMid));
        // displaced tissue piles up around the pad, mostly on the side being pushed
        dent += pad.w * (0.06 + 0.30 * inward) * exp(-pow((q - 1.45) / 0.40, 2.));
        pale = max(pale, (1.0 - smoothstep(0.9, 2.3 + 0.5 * nE, q)) * (0.45 + 0.55 * inward));
        // compression wrinkles ahead of each pad: FINE and shallow, three or four of them hugging the fingertip,
        // uneven, dying out towards the middle where the tissue bulges up smooth and tight
        float band = smoothstep(0.92, 1.10, q) * exp(-(q - 1.0) * 2.1);
        float fq = (q - 1.0) * pad.z;
        float wv = sin(fq * 50.0 + n * 2.0 + 0.7 * sin(atan(v, u) * 3.0 + n));
        fold += inward * band * (wv * 0.30 - 0.16 * pow(max(-wv, 0.), 3.)) * (0.30 + 0.70 * vnoise(P * 6.3 + 7.0));
        // radial stretch lines pulled towards the pad on its outer side
        float outer = (1.0 - inward) * smoothstep(1.0, 1.3, q) * exp(-(q - 1.0) * 1.5);
        fold += outer * 0.20 * sin(atan(v, u) * 15.0 + n * 1.3);
        tautP = max(tautP, outer * 0.5);
      }
      vec2 r = P - mid;
      float along = dot(r, ax), across = dot(r, vec2(-ax.y, ax.x));
      // tissue squeezed up between the pads: a rounded mound (a long steep loaf threw a hard slab of self-shadow)
      // (fingers far apart raise a lower, rounder swell: the loaf never grows longer than ~1.7 pad radii)
      float rl = min(sep * 0.40, uPad[0].z * 1.7);
      ridge = exp(-pow(along / rl, 2.) - pow(across / (uPad[0].z * 1.35), 2.)) * clamp(1.9 * uPad[0].z / sep, 0.45, 1.0);
      pMid = mid; pAx = ax; pRl = rl; pAw = uPad[0].z * 1.35; pK = clamp(1.9 * uPad[0].z / sep, 0.45, 1.0);
      // everything pinched between the two fingertips is pressed bloodless (a soft-edged capsule from pad to pad),
      // and the blood that was pushed out pools in a blotchy flushed margin around it
      float wC = max(uPad[0].z * 1.25, sep * 0.36);
      float dc = length(r - ax * clamp(along, -0.5 * sep, 0.5 * sep));
      float capsule = (1.0 - smoothstep(wC * (0.35 + 0.25 * nE), wC * (1.10 + 0.45 * nE), dc)) * 0.9;
      // (the whole pinched mound goes pale, round about the middle: blood left on its lee flank sat in the mound's own
      //  shadow and read as a black-red bruise next to the head)
      pale = max(pale, max(smoothstep(0.04, 0.42, ridge), capsule));
      ring = smoothstep(wC * 0.9, wC * 1.5, dc) * (1.0 - smoothstep(wC * 1.7, wC * (2.6 + 0.8 * nE), dc)) * (0.55 + 0.9 * nE);
      fold *= 1.0 - 0.80 * ridge;                                       // the tissue squeezed up between the pads is smooth and tight
      // the flush that follows a squeeze: a soft round halo about the pinched spot plus two faint fingertip marks,
      // blotchy - never the capsule between the pads (that read as a red bar across the screen)
      float fr = min(sep * 0.55, uPad[0].z * 2.3) * (0.80 + 0.45 * nE);
      flushS = exp(-dot(r, r) / (fr * fr));
      for (int k = 0; k < 2; k++) { vec2 dq = P - uPad[k].xy; flushS = max(flushS, 0.45 * exp(-dot(dq, dq) / (uPad[k].z * uPad[k].z * 1.3))); }
      flushS *= 0.55 + 0.9 * vnoise(P * 3.7 + 11.0) * nE;
    } else if (uImpl == 1) {
      vec2 d = P - uPad[0].xy; float dl = length(d), R = uPad[0].z, wire = R * 0.17 + 0.012;
      disp += uDrag[0] * exp(-pow(dl / R, 2.) * 0.45);
      float groove = exp(-pow((dl - R) / wire, 2.));
      dent -= uPad[0].w * groove;
      dent += uPad[0].w * 0.20 * exp(-pow((dl - R - 2.4 * wire) / (wire * 1.3), 2.));
      ridge = 1.0 - smoothstep(0.0, R * 0.92, dl);                      // tissue wells up through the loop
      pale = (1.0 - smoothstep(R * 0.6, R * 2.0, dl)) * (0.55 + 0.45 * groove);
      ring = smoothstep(R * 1.6, R * 2.4, dl) * (1.0 - smoothstep(R * 2.6, R * 4.0, dl));
      flushS = pale;
      float n = vnoise(P * 4.0) * 2.0;
      fold += smoothstep(R + wire, R + 2.0 * wire, dl) * exp(-(dl - R) / (R * 0.8)) * 0.5 * sin(atan(d.y, d.x) * 17.0 + n);
    } else {
      vec2 d = P - uPad[0].xy; float R = max(uPad[0].z, 0.02);
      float g = exp(-dot(d, d) / (R * R));
      dent -= uPad[0].w * g;
      pale = g * 0.6;
    }
  }
  vec2 M = P - disp;                 // material coordinate: skin features travel with the drag

  vec4 mac = texture(tMacro, M / uPatch + 0.5);
  float h = baseHeight(P) + (mac.b - 0.5) * 0.06;
  float red = 0., pus = 0., taut = 0., wound = 0., dark = 0., blanch = 0., stressR = 0., tautC = 0.;
  vec2 stretch = vec2(0.);

  ivec2 cell = ivec2(clamp(vUv, 0.0, 0.99999) * vec2(${BIN_W}.0, ${BIN_H}.0));
  bool done = false;
  for (int s = 0; s < ${BIN_SLOTS / 4}; s++) {
    vec4 ids = texelFetch(tBins, ivec2(cell.x * ${BIN_SLOTS / 4} + s, cell.y), 0) * 255.0;
    for (int c4 = 0; c4 < 4; c4++) {
      int i = int(ids[c4] + 0.5) - 1;
      if (i < 0) { done = true; break; }
      vec4 a = texelFetch(tPrims, ivec2(i, 0), 0);    // x, y, r, height
      vec2 d = M - a.xy; float r = a.z;
      float rr = r * 1.9;
      if (abs(d.x) > rr || abs(d.y) > rr) continue;
      vec4 b = texelFetch(tPrims, ivec2(i, 1), 0);    // profile exponent, redness, pus head, taut
      vec4 c = texelFetch(tPrims, ivec2(i, 2), 0);    // hole radius, hole depth, dark, wound
      vec4 e = texelFetch(tPrims, ivec2(i, 3), 0);    // head radius, wobble x, wobble y, blanch
      // every lesion is an individual: a seed from its position skews the dome, shifts and deforms the head,
      // and makes the inflamed halo lopsided and blotchy
      vec2 sd = hash22(a.xy * 17.13 + 3.7);
      float ang0 = atan(d.y, d.x + 1e-6);
      float lob = 0.13 * sin(ang0 * 2.0 + sd.x * 6.283) + 0.08 * sin(ang0 * 3.0 + sd.y * 6.283) + 0.04 * sin(ang0 * 5.0 + sd.x * 23.0);
      vec2 dw = d - e.yz;
      float dist = length(dw), t = dist / (r * (1.0 + 0.40 * lob));
      // (the exponent rises towards the rim so the dome runs out into the skin instead of ending in a crease)
      // (the exponent ends well above 2 so slope AND curvature run out to zero at the rim: a C1 rim showed, through the
      //  curvature-driven occlusion, as the hard edge of a contact lens lying on the skin)
      float cap = t < 1. ? pow(1. - t*t, b.x + 1.3 * smoothstep(0.45, 1.0, t)) : 0.;
      // pinched between the fingers the dome is pushed UP and stands prouder (it never flattens under pressure)
      h += a.w * cap * (1.0 + 0.16 * min(uPadFx.y, 1.0) * ridge);
      vec2 hd = d - e.yz*1.6 - (sd - 0.5) * e.x * 0.34;
      float ha = atan(hd.y, hd.x + 1e-6);
      float hl = 1.0 + 0.12 * sin(ha * 2.0 + sd.y * 6.283) + 0.06 * sin(ha * 3.0 + sd.x * 12.0) + 0.08 * (vnoise(hd / max(e.x, 1e-3) * 1.6 + sd * 19.0) - 0.5);
      float th = length(hd) / max(e.x * hl, 1e-4);
      // the head is pus pooled under a thin roof: the apex of the dome swells a little, with soft shoulders
      // (never a bead glued on top)
      float th2 = th / 1.6;
      float headCap = th2 < 1. ? (1. - th2*th2) : 0.; headCap *= headCap;
      // (pinched, the pus is driven up under the roof: the head stands prouder and its shoulders steepen)
      h += b.z * e.x * headCap * (0.15 + 0.20 * min(uPadFx.y, 1.0) * ridge);
      pus = max(pus, b.z * (1.0 - smoothstep(0.05, 1.32, th)));
      float tr = length(d) / (r * 1.62 * (1.0 + 0.62 * lob));
      float halo = tr < 1. ? pow(1. - tr*tr, 1.6) : 0.;
      halo *= 0.80 + 0.40 * (0.6 * vnoise(M * 3.1 + sd * 31.0) + 0.4 * vnoise(M * 7.3 + sd * 11.0));
      red += b.y * (0.88 + 0.24 * sd.y) * halo;
      // (cap^0.8, not sqrt: a square root jumps at the rim and drew the dome's outline like the edge of a contact lens)
      taut = max(taut, b.w * pow(cap, 0.8) * smoothstep(0.0, 0.6, cap));
      // pore / hole: never a compass-drawn circle
      float hn = 1.0 + 0.13 * sin(ang0 * 2.0 + sd.y * 9.0) + 0.08 * sin(ang0 * 3.0 + sd.x * 6.283) + 0.05 * sin(ang0 * 7.0 + sd.y * 31.0);
      float thh = length(d) / max(c.x * hn, 1e-4);
      float pit = thh < 1. ? pow(1. - thh*thh, 1.3) : 0.;
      // an OPENED lesion (wound) is a real crater: steeper and deeper than a resting pore, and while it is fresh its
      // edge is puffed up into a swollen collar that sinks back as 'wound' decays (lesions calm it over ~10 s)
      float fresh = smoothstep(0.42, 1.0, c.w), opened = smoothstep(0.02, 0.30, c.w);
      h -= c.y * pit + c.x * (0.22 + 0.30 * fresh) * opened * pit * pit;
      // (a soft, uneven lip: a full even torus read as a plastic grommet)
      float lipN = 0.55 + 0.9 * vnoise(M * 9.0 + a.xy * 3.1);
      float collar = exp(-pow((thh - 1.50) / 0.58, 2.));
      h += (c.y * 0.11 + c.x * (0.10 + 0.34 * fresh) * opened) * lipN * collar;
      // the collar is congested (pink-red, a little shiny) and the flush spreads a short way into the slack skin
      red += opened * (0.20 + 0.55 * fresh) * (0.65 * collar + 0.35 * exp(-pow(thh / 3.4, 2.))) * (0.75 + 0.5 * lipN);
      taut = max(taut, opened * (0.22 + 0.30 * fresh) * collar);
      // an emptied, open lesion: the slack roof sinks in a little and gathers into radial wrinkles round the opening
      if (c.w > 0.02) {
        float wr = sin(ang0 * 9.0 + sd.x * 40.0 + 2.5 * vnoise(M * 6.0 + sd * 9.0));
        float slack = exp(-pow((thh - 2.3) / 1.3, 2.)) * min(c.w, 1.0);
        h += c.x * slack * (0.055 * wr - 0.09 - 0.05 * fresh) * step(thh, 6.0);
      }
      dark = max(dark, c.z * (1.0 - smoothstep(0.64, 1.12, thh)));
      // an oxidised plug sits sunk below a raised, stretched pore rim; its top is rough and slightly domed
      float inPlug = 1.0 - smoothstep(0.55, 1.05, thh);
      h += c.z * c.x * (0.20 * lipN * exp(-pow((thh - 1.42) / 0.42, 2.)) - 0.50 * inPlug + 0.13 * pit
                        + 0.10 * (vnoise(M * 19.0 + sd * 7.0) - 0.5) * inPlug);
      // (the raw area is the crater itself, ragged at the edge; its value falls from the middle so the skin shader
      //  can tell the dark throat from the raw wall)
      wound = max(wound, c.w * (1.0 - smoothstep(0.30, 1.22 + 0.25 * (lipN - 1.0), thh)));
      blanch += e.w * cap * smoothstep(0.0, 0.5, cap);
      // a lesion held in the pinch blanches as ONE thing, dome and halo together: where only the part under the mound
      // went pale, its far flank stayed dusky red and the strained dome read as a two-tone smear
      if (pK > 0.0) {
        vec2 rc = a.xy - pMid;
        float ridgeC = pK * exp(-pow(dot(rc, pAx) / pRl, 2.) - pow(dot(rc, vec2(-pAx.y, pAx.x)) / pAw, 2.));
        float pk2 = smoothstep(0.04, 0.42, ridgeC);
        pale = max(pale, pk2 * (1.0 - smoothstep(0.85, 1.75, t)));
        // (r4) ...but not as one flat putty patch: the crown is stretched thinnest (palest, drum-tight, shiny) and the
        // blood it loses is dammed up in the shoulder, a pink stressed ring that fades outwards. Big domes show it most.
        float bigK = mix(0.35, 1.0, smoothstep(0.42, 0.85, r));
        float rn = 0.75 + 0.5 * vnoise(M * 4.3 + sd * 23.0);
        stressR = max(stressR, pk2 * bigK * rn * exp(-pow((t - 0.98) / 0.34, 2.)));
        tautC = max(tautC, pk2 * bigK * pow(cap, 0.7));
      }
      stretch += dw * (a.w / r) * 0.55 * cap;
    }
    if (done) break;
  }

  h += dent + uPadFx.x * 0.62 * ridge + uPadFx.w * 1.1 * fold;
  // pressure drives the blood out of the pinched tissue (pale centre) and into a soft flushed ring around the fingers
  float bk = min(uPadFx.y, 1.0);
  float paleE = pale * (1.0 - 0.62 * min(stressR, 1.0));
  red = red * (1.0 - 0.92 * bk * paleE) + uPadFx.z * flushS * 0.42 - uPadFx.y * paleE * 1.10 - blanch + bk * ring * 0.30 * (1.0 - pale) + bk * stressR * 0.36;
  taut = max(taut, max(max(tautP, ridge * 0.6), tautC * 0.95) * min(uPadFx.y * 1.2, 1.0));
  o0 = vec4(h, disp + stretch, dark);
  o1 = vec4(red, pus, taut, wound);
}`;

export const GRAD_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tA0;
uniform vec2 uTexel;
uniform vec4 uWin;
void main(){
  float h  = texture2D(tA0, vUv).r;
  float hl = texture2D(tA0, vUv - vec2(uTexel.x, 0.)).r, hr = texture2D(tA0, vUv + vec2(uTexel.x, 0.)).r;
  float hd = texture2D(tA0, vUv - vec2(0., uTexel.y)).r, hu = texture2D(tA0, vUv + vec2(0., uTexel.y)).r;
  vec2 dw = uTexel * uWin.zw;                         // texel size in world units
  vec2 g = vec2(hr - hl, hu - hd) / (2.0 * dw);
  // wider-footprint laplacian for cavity/convexity (in 1/world units)
  vec2 o = uTexel * 3.0; vec2 ow = o * uWin.zw;
  float l = (texture2D(tA0, vUv - vec2(o.x,0.)).r + texture2D(tA0, vUv + vec2(o.x,0.)).r - 2.*h) / (ow.x*ow.x)
          + (texture2D(tA0, vUv - vec2(0.,o.y)).r + texture2D(tA0, vUv + vec2(0.,o.y)).r - 2.*h) / (ow.y*ow.y);
  gl_FragColor = vec4(g, l, 1.);
}`;

export const FLUID_HEIGHT = /* glsl */`
const float FLUID_T = 0.25;
uniform float uFluidH;
// optical depth of the liquid (how much colour it has): independent of how flat the bead sits
float fluidDepth(float phi){ float x = max(phi - FLUID_T, 0.); return uFluidH * x / sqrt(x + 0.12); }
// thin films stay low: a lone droplet is a flat sessile lens (soft shoulder, low crown), only a real pool piles up
float fluidHeight(float phi){ float x = max(phi - FLUID_T, 0.); return uFluidH * x / sqrt(x + 0.12) * (0.42 + 0.58 * smoothstep(0.15, 1.5, x)); }
`;

export const SHADOW_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tA0;       // skin height
uniform sampler2D tFluid;    // fluid density
uniform sampler2D tCaster;   // R = 10 + top z of floating matter, G = 10 - bottom z (0 = empty)
uniform vec4 uWin;
uniform vec3 uLightDir;
${FLUID_HEIGHT}
#ifndef SH_STEPS
#define SH_STEPS 14
#endif
float surf(vec2 uv){ return texture2D(tA0, uv).r + fluidHeight(texture2D(tFluid, uv).r); }
void main(){
  float phi = texture2D(tFluid, vUv).r;
  float z0 = texture2D(tA0, vUv).r + fluidHeight(phi) + 0.004;
  vec2 dirW = normalize(uLightDir.xy);
  float tanL = uLightDir.z / length(uLightDir.xy);
  float lightSize = 0.50;                    // angular softness of the key (a big soft box: no hard self-shadow slabs)
  float vis = 1.0;
  float ao = 0.0;
  for (int i = 1; i <= SH_STEPS; i++) {
    float f = float(i) / float(SH_STEPS);
    float s = 0.012 + 1.5 * f * f;           // world distance along the light direction
    vec2 uv = vUv + dirW * s / uWin.zw;
    float top = surf(uv);
    float e = (top - z0) / s;                // elevation (tan) of the occluder horizon
    float v = clamp((tanL - e) / lightSize * 0.5 + 0.5, 0., 1.);
    // the nearest samples only re-measure the local slope (N.L already shades that, and flesh scatters light across a
    // terminator): let occluders fade in with distance, so a mound's lee side darkens gradually instead of as a slab
    v = mix(1.0, v, smoothstep(0.0, 0.22, s) * 0.85);
    vec2 cst = texture2D(tCaster, uv).rg;
    if (cst.r > 0.5) {
      float et = (cst.r - 10.0 - z0) / s, eb = (10.0 - cst.g - z0) / s;
      float vt = clamp((tanL - et) / lightSize * 0.5 + 0.5, 0., 1.);
      float vb = clamp((eb - tanL) / lightSize * 0.5 + 0.5, 0., 1.);
      v = min(v, max(vt, vb));
    }
    vis = min(vis, v);
  }
  // contact occlusion from matter hovering right above this texel
  vec2 c0 = texture2D(tCaster, vUv).rg;
  if (c0.r > 0.5) ao = clamp(1.0 - (10.0 - c0.g - z0) / 0.12, 0., 1.) * 0.6;
  // B = how much fluid lies here (the skin shader darkens / de-glosses the contact line with it)
  gl_FragColor = vec4(vis, ao, smoothstep(FLUID_T * 0.25, FLUID_T * 1.1, phi), 1.);
}`;

// Fluid particles splatted as gaussians (additive). R = total, G = blood, B = serum, A = age/dryness
export const SPLAT_VERT = /* glsl */`
precision highp float;
attribute vec4 iPos;     // x, y, radius, amount
attribute vec4 iKind;    // pus, blood, serum, spare
uniform vec4 uWin;
varying vec2 vQ; varying vec4 vKind; varying float vAmt;
void main(){
  vQ = position.xy * 2.6;
  vKind = iKind; vAmt = iPos.w;
  vec2 P = iPos.xy + position.xy * iPos.z * 2.6;
  vec2 ndc = (P - uWin.xy) / uWin.zw * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0., 1.);
}`;
export const SPLAT_FRAG = /* glsl */`
precision highp float;
varying vec2 vQ; varying vec4 vKind; varying float vAmt;
void main(){
  float g = exp(-dot(vQ, vQ)) * vAmt;
  gl_FragColor = vec4(g, g * vKind.y, g * vKind.z, g * vKind.w);
}`;

// Top-down slab of floating matter (worms, airborne drops) for the shadow march.
export const CASTER_VERT = /* glsl */`
varying float vZ;
void main(){
  vec4 wp = vec4(position, 1.);
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
  #endif
  wp = modelMatrix * wp;
  vZ = wp.z;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
export const CASTER_FRAG = /* glsl */`
precision highp float;
varying float vZ;
void main(){ gl_FragColor = vec4(vZ + 10.0, 10.0 - vZ, 0., 1.); }`;
