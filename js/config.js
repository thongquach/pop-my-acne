// Global constants + URL params + seeded RNG.
// URL params (all optional):  seed, manual=1 (time only advances through __game.advance), res=<0.3..1> (lock render
// scale), q=low|medium|high|auto, level=<n> (jump straight into campaign client n), mode=zen|daily, fresh=1 (ignore
// the stored save for this page load; nothing is written either), notitle=1 (skip the start screen), fps=1 (small
// frame-rate readout from renderer.perf), asmr=1 (start in ASMR mode: no HUD, wetter mix, slow camera drift).
const params = new URLSearchParams(location.search);

export const CONFIG = {
  seed: parseInt(params.get('seed') || '7', 10) || 7,
  manual: params.get('manual') === '1',          // test mode: time only advances through __game.advance()
  fixedScale: params.get('res') ? parseFloat(params.get('res')) : 0, // lock render scale (disables dynamic res)
  quality: params.get('q') || 'auto',             // low | medium | high | auto (URL override; the settings sheet wins once touched)
  patch: { w: 12, h: 16 },                        // world units (1 unit ~ 4 mm of skin)
  detailTile: 1.25,                                // world size of one micro-relief tile
  gravity: [0, -2.6, -11],                        // patient is lying down: gravity mostly into the skin
  light: [-0.52, 0.56, 0.60],                     // key light direction (towards light)
  camTilt: 0.44,                                  // radians off the skin normal
  fov: 30,
  // ---- game shell
  startLevel: parseInt(params.get('level') || '0', 10) || 0,
  startMode: params.get('mode') || '',
  fresh: params.get('fresh') === '1',
  noTitle: params.get('notitle') === '1',
  mmPerUnit: 4,                                   // world unit -> millimetres of skin (collection book records)
  saveKey: 'nanda.save.v1',
  sessionKey: 'nanda.session.v1',
  showFps: params.get('fps') === '1',
  asmr: params.get('asmr') === '1',
  // very first client starts without the briefing sheet (Bắt đầu -> skin). ?quick=0 turns it off, ?quick=1 forces it;
  // the stepped test harness (?manual=1, tools/playthrough.js expects a briefing sheet for every client) leaves it off.
  quickStart: params.get('quick') === '1' || (params.get('quick') !== '0' && params.get('manual') !== '1'),
};

// "Mức độ ghê" (settings slider, 0 = squeamish .. 1 = all the way). A LIVE object: read it whenever you spawn blood or
// tint matter; it changes when the player moves the slider (the shell also emits 'settings' { goreLevel } on the bus).
//   level       0..1 the raw slider            mode        'mild' | 'normal' | 'max' (the old three-step setting)
//   blood       0..1.5 amount multiplier for blood droplets / bleeding (0 = no blood at all: draw clear serum instead)
//   saturation  0.7..1.15 colour saturation for blood / pus / redness (1 = as authored)
//   lens        false = keep the camera glass clean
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
