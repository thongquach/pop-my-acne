const params = new URLSearchParams(location.search);
export const CONFIG = {
seed: parseInt(params.get('seed') || '7', 10) || 7,
manual: params.get('manual') === '1',
fixedScale: params.get('res') ? parseFloat(params.get('res')) : 0,
quality: params.get('q') || 'auto',
patch: { w: 12, h: 16 },
detailTile: 1.25,
gravity: [0, -2.6, -11],
light: [-0.52, 0.56, 0.60],
camTilt: 0.44,
fov: 30,
startLevel: parseInt(params.get('level') || '0', 10) || 0,
startMode: params.get('mode') || '',
fresh: params.get('fresh') === '1',
noTitle: params.get('notitle') === '1',
mmPerUnit: 4,
saveKey: 'nanda.save.v1',
sessionKey: 'nanda.session.v1',
showFps: params.get('fps') === '1',
asmr: params.get('asmr') === '1',
quickStart: params.get('quick') === '1' || (params.get('quick') !== '0' && params.get('manual') !== '1'),
};
export const GORE = { level: 0.5, mode: 'normal', blood: 1, saturation: 1, lens: true };
CONFIG.gore = GORE;
export function setGoreLevel(level) {
const v = Math.min(1, Math.max(0, typeof level === 'number' && isFinite(level) ? level : 0.5));
GORE.level = v; GORE.mode = v < 0.25 ? 'mild' : v > 0.75 ? 'max' : 'normal';
GORE.blood = v < 0.12 ? 0 : v <= 0.5 ? 0.35 + 0.65 * (v - 0.12) / 0.38 : 1 + (v - 0.5);
GORE.saturation = 0.72 + 0.56 * Math.min(v, 0.5) + 0.3 * Math.max(0, v - 0.5);
GORE.lens = v >= 0.25;
return GORE;
}
export function makeRng(seed) {
let s = (seed >>> 0) || 1;
const rnd = () => {
s |= 0; s = (s + 0x6D2B79F5) | 0;
let t = Math.imul(s ^ (s >>> 15), 1 | s);
t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
rnd.range = (a, b) => a + (b - a) * rnd();
rnd.pick = (arr) => arr[Math.floor(rnd() * arr.length)];
return rnd;
}
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
