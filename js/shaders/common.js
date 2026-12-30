// Shared GLSL chunks.
export const NOISE = /* glsl */`
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), f.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){ float a = .5, s = 0.; for(int i=0;i<5;i++){ s += a*vnoise(p); p = p*2.03 + 17.1; a *= .5; } return s; }
// value noise that tiles with integer period 'per'
float tnoise(vec2 p, float per){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  float a = hash12(mod(i, per)), b = hash12(mod(i+vec2(1,0), per));
  float c = hash12(mod(i+vec2(0,1), per)), d = hash12(mod(i+vec2(1,1), per));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
`;

// Full-screen pass vertex shader (geometry: a 2-unit quad).
export const FS_VERT = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

// Large-scale shape of the skin patch. MUST stay in sync with baseHeight() in deform.js.
export const BASE_HEIGHT = /* glsl */`
float baseHeight(vec2 p){
  return -0.016*p.x*p.x - 0.006*p.y*p.y
       + 0.10*sin(p.x*0.55 + 1.3)*cos(p.y*0.42 - 0.4)
       + 0.045*sin(p.x*1.3 - p.y*0.9 + 2.0);
}
`;

// Studio lighting: procedural environment (two soft boxes + gradient) and BRDF helpers.
export const LIGHTING = /* glsl */`
uniform vec3 uLightDir;
uniform vec3 uLightCol;
const vec3 FILL_DIR = vec3(0.62, -0.25, 0.74);

float softRect(vec3 R, vec3 D, vec2 halfSize, float blur){
  float k = dot(R, D);
  if (k <= 0.0) return 0.0;
  vec3 X = normalize(cross(vec3(0.,0.,1.), D));
  vec3 Y = cross(D, X);
  vec2 q = vec2(dot(R, X), dot(R, Y)) / k;
  vec2 e = 1.0 - smoothstep(halfSize - blur, halfSize + blur, abs(q));
  return e.x * e.y;
}
// radiance arriving from direction R, pre-blurred by roughness
vec3 envMap(vec3 R, float rough){
  float blur = 0.03 + rough * 0.75;
  vec3 c = mix(vec3(0.05, 0.04, 0.035), vec3(0.44, 0.42, 0.40), smoothstep(-0.3, 1.0, R.z));
  c += uLightCol * 13.0 * softRect(R, uLightDir, vec2(0.52, 0.38), blur) / (1.0 + rough * 5.0);
  c += vec3(0.80, 0.78, 0.76) * 1.7 * softRect(R, FILL_DIR, vec2(0.22, 0.55), blur) / (1.0 + rough * 5.0);
  return c;
}
float ggx(float ndh, float a){ float a2 = a*a; float d = ndh*ndh*(a2 - 1.) + 1.; return a2 / (3.14159 * d * d); }
float fresnel(float c, float f0){ return f0 + (1. - f0) * pow(1. - clamp(c, 0., 1.), 5.); }
`;
