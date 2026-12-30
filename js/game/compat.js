// Adapters between the game shell and the simulation modules (renderer / tools / audio / fx / fluid). These used to be
// feature-detected; the modules have settled, so they are plain calls now. `call` remains for the truly optional hooks
// (per-lesion dispose / retire).
import { CONFIG, GORE, setGoreLevel, clamp, damp } from '../config.js';
import { TOOL_ALIAS, TOOL_ORDER, LIGHTS, GLOVES, SKINS } from './data.js';

export const call = (obj, name, ...args) => { try { if (obj && typeof obj[name] === 'function') { obj[name](...args); return true; } } catch (err) { console.warn(name + ' failed', err); } return false; };

// ------------------------------------------------------------------ tools
/** Build { id -> tool } from the tools module (its ids are mapped through TOOL_ALIAS, e.g. squeeze -> fingers). */
export function collectTools(game, Tools) {
  const map = {}, real = new Set();
  const made = Tools.createTools(game);
  for (const tool of Object.values(made)) { const id = TOOL_ALIAS[tool.id] || tool.id; if (id && !map[id]) { map[id] = tool; real.add(id); } }
  if (!map.fingers) throw new Error('no squeeze tool available');
  for (const id of TOOL_ORDER) if (!map[id]) console.warn('tool missing: ' + id);
  return { map, real };
}

let wipeDebris = null;
import('../lesions/solids.js').then((m) => { wipeDebris = m.wipeDebris || null; }).catch(() => {});

// ------------------------------------------------------------------ scene reset
/** Remove every lesion, strand, droplet and stain so a new client can lie down. */
export function clearScene(game) {
  const { deform, strands, fluid, director, renderer: R } = game;
  for (const l of game.lesions) call(l, 'dispose');
  game.lesions.length = 0;
  deform.prims.length = 0;
  const P = deform.pads;
  if (P) { P.active = false; P.depth = 0; P.bulge = 0; P.blanch = 0; P.flush = 0; P.fold = 0; }
  strands.clear();
  fluid.clear();
  try { wipeDebris && wipeDebris(); } catch (_) { /* loose solids are optional */ }
  R.resetSkin();                                          // erythema / post-pop mark history
  if (director) { director.wipeLens(); director.goal = null; director.trauma = 0; director.slow = 0; director.timeScale = 1; if (Array.isArray(director.drops)) director.drops.length = 0; }
  if (R.cam) { R.cam.punch = 0; R.cam.shakeX = R.cam.shakeY = 0; }
}

/** Flatten a lesion that was already dealt with (used when a saved session is restored). */
export function retire(game, lesion) {
  const prims = lesion._prims || game.deform.prims.filter(p => Math.hypot(p.x - lesion.x, p.y - lesion.y) < 0.05 || (p.r < lesion.r && Math.hypot(p.x - lesion.x, p.y - lesion.y) < lesion.r));
  for (const p of prims) { p.h *= 0.08; p.pus = 0; p.red *= 0.35; p.taut = 0.1; p.dark *= 0.3; p.blanch = 0; p.wx = p.wy = 0; if (p.holeR > 0.01) p.holeD = Math.max(p.holeD, 0.02); }
  call(lesion, 'retire');
  lesion.cleared = true; lesion.state = 'healed'; lesion.squeeze = 0; lesion.auto = 0;
  lesion.update = () => {};
  Object.defineProperty(lesion, 'busy', { value: false, configurable: true });
}
/** Take a lesion out of the world completely (zen regeneration). */
export function removeLesion(game, lesion) {
  const prims = lesion._prims; if (!prims) return false;
  call(lesion, 'dispose');
  game.deform.prims = game.deform.prims.filter(p => !prims.includes(p));
  const i = game.lesions.indexOf(lesion); if (i >= 0) game.lesions.splice(i, 1);
  return true;
}

// ------------------------------------------------------------------ look
export function applyLight(game, id) { game.renderer.setLight(id, LIGHTS[id] || LIGHTS.day); }
export function applyGlove(game, id) {
  const def = GLOVES[id] || GLOVES.bare;
  game.glove = { id, rgb: def.rgb };
  game.renderer.setGlove(id, def.rgb);
}
export function applyImplement(game, toolId) { game.renderer.setImplement(toolId, game.glove); }
export function applySkin(game, spec) {
  const R = game.renderer;
  // the renderer owns the tone presets (fair | light | tan | brown | deep); the shell only names one
  R.setSkin({ id: SKINS[spec.skin] ? spec.skin : 'light', zone: spec.zone, seed: spec.seed });
}
/** the renderer runs its own dynamic resolution inside the tier, so the shell never needs its own loop (returns false) */
export function applyQuality(game, tier) { game.quality = tier; game.renderer.setQuality(tier); return false; }
export function applyMotion(game, reduce) { game.reduceMotion = !!reduce; game.director.setReduceMotion(!!reduce); }
/** (the director enforces reduced motion itself; kept so the frame loop's call stays valid) */
export function enforceMotion() {}
/** haptics: on = false / 0 switches them off; a number 0..1 is the strength (pulse lengths scale 0.55x .. 1.45x) */
export function applyHaptics(game, on) {
  const d = game.director; if (!d) return;
  const level = typeof on === 'number' ? clamp(on, 0, 1) : on ? 0.7 : 0, live = level > 0.02;
  game.hapticsLevel = level;
  if (!d._vibrate0) {
    // one wrapper for good: scales every pulse by the strength setting (pauses between pulses keep their length)
    d._vibrate0 = d.vibrate;
    d.vibrate = function (pattern, throttle, thump) {
      const k = 0.55 + 0.9 * (game.hapticsLevel ?? 0.7);
      if (!(game.hapticsLevel > 0.02)) return;
      return d._vibrate0.call(d, Array.isArray(pattern) ? pattern.map((v, i) => (i % 2 === 0 ? Math.max(8, Math.round(v * k)) : v)) : pattern, throttle, thump);
    };
  }
  d.setHaptics(live);
}
export function applyVolumes(game, st) {
  const a = game.audio; if (!a) return;
  game.uiVolume = st.ui;
  a.setVolume('master', st.master); a.setVolume('sfx', st.sfx); a.setVolume('ui', st.ui);
  if (a.musicOn !== !!st.music) a.setMusic(!!st.music);
  if (a.ambienceOn !== !!st.ambience) a.setAmbience(!!st.ambience);
  if (a.muted !== !!st.muted) a.setMuted(!!st.muted);
}
/** UI / reward sounds: 'ui.tap','ui.open','ui.buy','ui.deny','star','coin','perfect','combo','complete' ... */
export function sfx(game, name, params = {}) {
  const a = game.audio; if (!a) return;
  try { a.play(name, { gain: game.uiVolume ?? 1, ...params }); } catch (_) { /* audio is never fatal */ }
}
export function unlockAudio(game) { try { game.audio && game.audio.init(); } catch (_) { /* no audio */ } }
/**
 * Every droplet goes through here on its way into the fluid sim: scoring sees it, and the "mức độ ghê" slider is applied
 * (CONFIG.gore): no blood at the bottom of the scale (clear serum instead, clean lens), fewer and smaller blood drops
 * below the middle, fatter and more of everything above it.
 */
export function wrapFluid(game, onEmit) {
  const fl = game.fluid; if (!fl || fl._shellWrapped) return;
  const emit = fl.emit.bind(fl);
  fl._shellWrapped = true;
  let n = 0;
  fl.emit = (o) => {
    const blood = o.kind === 'blood';
    if (blood) {
      if (GORE.blood <= 0) o.kind = 'serum';
      else if (GORE.blood < 1) { if (((n++ * 0.618034) % 1) > 0.25 + 0.75 * GORE.blood) return undefined; if (o.r) o.r *= 0.72 + 0.28 * GORE.blood; }
      else if (o.r) o.r *= 1 + 0.6 * (GORE.blood - 1);
    } else if (GORE.level > 0.5 && o.r) o.r *= 1 + 0.3 * (GORE.level - 0.5);
    if (typeof o.bloodMix === 'number' && GORE.blood !== 1) o.bloodMix = clamp(o.bloodMix * GORE.blood, 0, 1);       // pus streaked with blood
    if (!GORE.lens && o.lens) { o = { ...o, lens: false, r: (o.r || 0.05) * 0.5 }; }
    try { onEmit(o); } catch (_) { /* scoring must never break the sim */ }
    return emit(o);
  };
}
/** level: 0..1 (or the old 'mild' | 'normal' | 'max'). Publishes CONFIG.gore and nudges whoever has a hook. */
export function applyGore(game, level) {
  const v = typeof level === 'number' ? level : ({ mild: 0.1, normal: 0.5, max: 0.95 })[level] ?? 0.5;
  setGoreLevel(v);
  game.gore = GORE.mode;
  // colour saturation is part of the renderer's post pass (no compositor filter on the canvas)
  game.renderer.setSaturation(GORE.saturation);
}
export { damp };

/** how much wipeable mess is lying on the skin, 0..1: wet matter from the fluid sim plus loose solids */
export function residue(game) {
  let solid = 0;
  for (const x of game.strands.list) if (!x.attached && !x.wiped && !x.dead) solid++;
  return clamp(game.fluid.residue() + solid / 9, 0, 1);
}
