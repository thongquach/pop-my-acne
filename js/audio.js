// NẶN ĐÃ — procedural sound (WebAudio only, nothing is loaded).
//
// ---------------------------------------------------------------------------------------------
// HOW IT IS WIRED
//   const audio = new AudioEngine(bus);   // subscribes itself; no AudioContext yet
//   audio.init();                         // call from a user gesture (also self-unlocks on the
//                                         // first pointer/touch/key event and after interruptions)
//   audio.update(dt);                     // once per frame / sim step (uses the audio clock inside)
//
// The engine listens to EVERY bus event (it taps bus.emit, calling the original first) and routes
// by name, then by alias, then by a fuzzy stem match, with payload feature detection. Anything it
// does not recognise is ignored. Every sound can also be fired directly:
//
//   audio.play(name, params)              // same names/payloads as the bus events below
//
// CONTINUOUS sounds (targets decay in ~150 ms unless refreshed every frame, or pass {hold: sec}):
//   'pressure' { value|P 0..1, tension|stress|strain 0..1, lesion|x,y }   skin stretch + creaks + groan
//   'flow'     { rate|flow|value 0..1.2, viscosity 0 thin..1 thick | kind:'pus'|'serum'|'blood' }
//   'extrude'  { flow|speed, kind:'sebum'|'pus'|'serum'|'filament', pop?, index?, total? }
//              kind 'sebum'/'plug'/'worm' = dry waxy friction, anything else = wet ooze;
//              pop:true = one thread pop (pitch climbs with index/total)
//   'wipe'     { speed (world units/s), x, y, removed? }
//   'peel'     { speed 0..1 (or world u/s), progress 0..1?, x,y?, done|end? }   pore strip
//   'steam'    { level|value 0..1 } or { on:true|false } or { hold: seconds }
// ONE-SHOTS:
//   'burst' { power 0.2..2.5, soft?, plop?, x,y }   'pop' { power }   'plop' { power }
//   'leak' { tension }      'bead' { size?, kind:'blood'|'milium'|... }   'sac' { size|power }
//   'snag' { strength }     'release' { plop|len|kind -> plug plop, else soft finger lift }
//   'prick' / 'lance'       'grab' { tool:'tweezers' -> metal tick, else soft finger contact }
//   'snap' { power }        'splat' { speed, r, x, y }   'lensHit' { x 0..1, r, kind }
//   'hurt' { amount }       'combo' { count|n|level }    'cleared' (one lesion done)
//   'drain'                 'levelComplete' { stars }    'ui' 'tap'|'toggle'|'back'|'open'|'close'|
//                                                             'error'|'reward'|'star'|'tool'|'select'
//   'tick' { pitch, gain }  'blip' { freq, gain }      (the shell's clock event 'tick' { dt } is ignored)
//   'cue' { id:'dry'|'stuck'|'sealed'|'unripe'|... }   coaching cue from a lesion: dry rubbery squeak / dull knock
//   'thump' { power 0..1 }   low body thump (stands in for haptics where navigator.vibrate is missing)
// audio.hush()   drop every continuous bed at once (pause / tab hidden): nothing may drone under a menu. The engine also
//                hushes itself on 'mode' != 'play', and ignores continuous events while the attached game is paused.
// MIX PASS (review round 3): close-mic'd and wet. A proximity shelf (+4 dB under 190 Hz) and less room on the sfx bus,
//   louder pops with a longer, fatter wet tail, squelch grains ~35% up, ooze bed up. this.wet scales every wet layer.
//   audio.setAsmr(on)      ASMR mode: wet layers x1.55, room send up a touch, NO music, UI chimes pulled down
//   audio.setHaptics(0..1) strength of the haptic stand-in: on devices WITHOUT navigator.vibrate (iPhone) soft low "thup"
//                          ticks follow the pressure under the thumb (rate and weight rise with tension); 0 = off
//   'score' { rank, rankIndex, combo }  rating stingers: Đã quá! sparkle, Hoàn hảo! triad, Huyền thoại! fanfare
//   'combo' { combo, tier }  rising pentatonic ladder, one step per clean pop, with a flourish when a streak tier starts
//   'shutter'  camera click      'achievement'  reward chime      'pinch'  second fingertip lands     'surprise' { kind }
// Events of the current lesion/shell modules that are understood as they are:
//   burst { ..., soft?, plop?, bead?, sac?, hair?, climax?, sound: { burst:'pop'|'plop'|'tick'|'thud', pitch } }
//   extrude { ..., kind:'pus'|'sebum'|'sac'|..., viscosity 0..2, volume 0..1 left (the last drops sputter) }
//   spurt { power }   lurch { power, kind }   snag { need, sac? }   snap { kind:'hair'|'worm'|'sac' }
//   hair { tension, done? } (continuous)   pain { value } (continuous unease)   penalty { severity }
//   warm { } (continuous, warm compress = steam)   soothe { } (continuous, gel smear)   strip { threads }
//   chamber { index, total }   ripen   bounce { speed, n }   record   combo { combo, broken }
//   tool { tool, action:'miss'|'pull'|'lay'|'set'|..., ... } (per-frame tool report; only actions without their own
//   event make a sound)   toolChange { id }   compress { heat }   fx { kind:'slowmo' }
//   strip { phase:'lay'|'set'|'peel'|'done'|'gone', progress, count, speed }  (phased pore strip; no phase = instant)
//   'level:start'   'ui' as plain string   and through play(): 'ui.tap' 'ui.open' 'ui.buy' 'ui.deny'
//   'coin' 'perfect' 'complete' with optional { gain }
// Every payload may carry pan (-1..1) or sx (0..1 screen x) or x,y / lesion (world; projected with
// audio.setProjector(fn) / audio.attach(game), falling back to window.__game).
//
// NEW BUS EVENTS EMITTED BY THIS MODULE
//   'audioState' { state: 'running'|'suspended'|'closed'|'none', muted }   context state changes
//
// SETTINGS (persisted in localStorage 'nanda.audio.v1', all guarded):
//   setVolume('master'|'sfx'|'ui'|'ambience'|'music', 0..1), getVolume(k), setMuted(b), toggleMute(),
//   setMusic(on), setAmbience(on), getSettings(), setTimeScale(s) (slow-motion pitch drop; falls
//   back to game.director.timeScale when attached / via window.__game).
// ---------------------------------------------------------------------------------------------

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const R = Math.random;
const rr = (a, b) => a + (b - a) * R();
const jit = (oct) => Math.pow(2, (R() * 2 - 1) * oct);
const num = (v, d) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const EMPTY = Object.freeze({});
const NOISE_VOICES = 22, OSC_VOICES = 14;
const STORE = 'nanda.audio.v1';
const PENT = [0, 2, 4, 7, 9];
const VISC = { pus: 0.72, serum: 0.18, blood: 0.34, sebum: 1, cheese: 0.9, oil: 0.3, water: 0.05, clear: 0.15 };
// music: single soft plucked notes (D major pentatonic) with silence between the phrases. RULE: nothing in the background
// may sound continuously. The old held pad and room tone read as a fridge / motor hum on phone speakers.
const NOTES = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.26, 739.99, 880.0];
const ROOTS = [146.83, 196.0, 220.0, 246.94];

// event name -> handler key
const ALIAS = {
  pressure: 'pressure', squeeze: 'pressure', strain: 'pressure',
  burst: 'burst', pop: 'pop', plop: 'plop', flow: 'flow', ooze: 'flow', drip: 'flow',
  extrude: 'extrude', snag: 'snag', stick: 'snag', release: 'release', squeezeEnd: 'release',
  squeezeStart: 'grab', grab: 'grab', snap: 'snap', pluck: 'snap', wipe: 'wipe',
  prick: 'prick', lance: 'lance', peel: 'peel', steam: 'steam', bead: 'bead', sac: 'sac',
  hurt: 'hurt', penalty: 'hurt', ouch: 'hurt', pain: 'pain', combo: 'combo', streak: 'combo',
  levelComplete: 'levelComplete', levelcomplete: 'levelComplete', complete: 'levelComplete', win: 'levelComplete',
  levelEnd: 'levelComplete', victory: 'levelComplete', stageClear: 'levelComplete',
  cleared: 'cleared', spent: 'cleared', drain: 'drain', drained: 'drain',
  ui: 'ui', click: 'ui', button: 'ui', tool: 'toolAct', toolChange: 'tool', compress: 'warm', fx: 'fx', leak: 'leak', splat: 'splat', lensHit: 'lensHit',
  settings: 'settings', tick: 'tick', blip: 'blip', chime: 'cleared', reward: 'reward', star: 'star',
  spurt: 'spurt', lurch: 'lurch', hair: 'hair', warm: 'warm', soothe: 'soothe', strip: 'strip', chamber: 'chamber',
  ripen: 'ripen', bounce: 'bounce', record: 'reward', coin: 'reward', perfect: 'perfect', 'level:start': 'levelStart',
  cue: 'cue', thump: 'thump', score: 'score', shutter: 'shutter', achievement: 'reward', pinch: 'pinch', surprise: 'surprise',
};
// handlers that only set continuous targets: ignored while the game is paused (nothing may start droning under a sheet)
const CONTINUOUS = { pressure: 1, flow: 1, extrude: 1, wipe: 1, peel: 1, steam: 1, pain: 1, hair: 1, warm: 1, soothe: 1, toolAct: 1 };
// handlers whose loudness follows the 'ui' volume
const UI_GROUP = { ui: 1, tool: 1, reward: 1, star: 1, perfect: 1, combo: 1, levelComplete: 1, levelStart: 1, cleared: 1, score: 1, shutter: 1 };
// mixing desk: per-sound trim applied to everything a handler triggers
const TRIM = { leak: 1, bead: 0.7, snag: 1, prick: 0.7, tweez: 0.8, grab: 0.7, ui: 1, tool: 1, hurt: 0.8, combo: 1.35, splat: 0.55, thread: 0.6, spurt: 1, bounce: 0.6, ripen: 0.8, drain: 1, lensHit: 0.55, levelComplete: 1.2, star: 0.8, lance: 1, snap: 0.85, pinch: 0.5, score: 1.1, shutter: 0.9 };
const IGNORE = { lens: 1, quality: 1, audioState: 1, resize: 1, state: 1, hud: 1, phase: 1, volume: 1, option: 1, asmr: 1, hint: 1, 'level:end': 1, 'level:complete': 1 };
const FUZZY = [
  [/^mode$/, 'ui'],
  [/peel|strip/i, 'peel'], [/steam|vapou?r/i, 'steam'], [/tweez|forcep/i, 'tweez'], [/lancet|needle|prick/i, 'prick'],
  [/milium|milia|bead|pearl/i, 'bead'], [/sac$|sacOut|cystSac/i, 'sac'], [/combo|streak/i, 'combo'],
  [/hurt|penalt|ouch|damage/i, 'hurt'], [/levelcomplete|levelclear|leveldone|victory/i, 'levelComplete'],
  [/snag/i, 'snag'], [/reward|unlock|achiev|coin/i, 'reward'], [/^ui|button|menu/i, 'ui'],
];

export class AudioEngine {
  constructor(bus, opts) {
    this.bus = bus || null; this.ctx = null; this.offline = false;
    // continuous targets (kept as 't' for compatibility), refreshed by events, decayed in update()
    this.t = { strain: 0, tension: 0, ooze: 0, worm: 0, wipe: 0, peel: 0, steam: 0, pain: 0, hair: 0 };
    this._holdT = { strain: 0, tension: 0, ooze: 0, worm: 0, wipe: 0, peel: 0, steam: 0, pain: 0, hair: 0 };
    this._holdV = { strain: 0, tension: 0, ooze: 0, worm: 0, wipe: 0, peel: 0, steam: 0, pain: 0, hair: 0 };
    this._pan = { sq: 0, flow: 0, worm: 0, wipe: 0, peel: 0 };
    this._panT = { sq: -1, flow: -1, worm: -1, wipe: -1, peel: -1 };
    this.visc = 0.7; this.rate = 1; this.pitch = 1; this._pitchApplied = 1; this._ts = 1; this._tsUntil = -1;
    this.vol = { master: 0.9, sfx: 1, ui: 0.8, ambience: 0.6, music: 0.5 };
    this._muted = false; this.musicOn = true; this.ambienceOn = true;
    this.stats = { grains: 0, steals: 0, dropped: 0, errors: 0 };
    this._k = 1; this._fm = 1; this.left = 1; this._peelEndAt = 0; this._stripN = 0; this._last = 0; this._lim = Object.create(null); this._routes = new Map();
    this._cSq = 0; this._cCreak = 0; this._cWob = 0; this._wormPh = 0; this._cPeel = 0; this._cSteam = 1; this._cGlug = 1;
    this._noteT = 1.5; this._noteN = 5; this._noteI = 4; this._pluckI = 0; this._dropT = 6; this._cBeat = 0; this._padPhase = R() * 10;
    this._peelLive = false; this._peelProg = 0; this._game = null; this.project = null; this._gestureBound = false;
    this.wet = 1; this.asmr = false; this.hap = 0.7; this._cThup = 0; this._noVibe = !(typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function');
    this._load();
    if (opts && opts.settings) this._applySettings(opts.settings);
    this.H = this._handlers();
    this._tap(bus);
    this._bindGestures();
    if (opts && opts.ctx) this.init(opts.ctx);
  }

  // ------------------------------------------------------------------ lifecycle
  /** Create / resume the context. Call from a user gesture. Optionally pass an (Offline)AudioContext. */
  init(given) {
    try {
      const isCtx = given && typeof given.createGain === 'function';
      if (this.ctx) { if (!isCtx) this._resume(); return this; }
      let ctx = null;
      if (isCtx) ctx = given;
      else {
        if (typeof window === 'undefined') return this;
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return this;
        try { ctx = new AC({ latencyHint: 'interactive' }); } catch (_) { ctx = new AC(); }
      }
      this.offline = typeof ctx.startRendering === 'function';
      this._build(ctx);
      this.ctx = ctx;
      if (!this.offline) {
        ctx.onstatechange = () => this._emitState();
        this._resume();
      }
    } catch (err) { this.ctx = null; this.stats.errors++; try { console.warn('audio init failed', err); } catch (_) { /* */ } }
    return this;
  }
  unlock() { return this.init(); }
  ok() { const c = this.ctx; return !!c && (this.offline || c.state === 'running'); }
  _resume() {
    const c = this.ctx; if (!c || this.offline) return;
    try { if (c.state !== 'running' && c.state !== 'closed' && !(typeof document !== 'undefined' && document.hidden)) { const p = c.resume(); if (p && p.catch) p.catch(() => {}); } } catch (_) { /* not allowed yet */ }
  }
  suspend() { const c = this.ctx; try { if (c && !this.offline && c.state === 'running') { const p = c.suspend(); if (p && p.catch) p.catch(() => {}); } } catch (_) { /* */ } }
  resume() { this._resume(); }
  _emitState() { try { if (this.bus && this._emit0) this._emit0('audioState', { state: this.ctx ? this.ctx.state : 'none', muted: this._muted }); } catch (_) { /* */ } }
  _bindGestures() {
    if (this._gestureBound || typeof window === 'undefined' || !window.addEventListener) return;
    this._gestureBound = true;
    // first gesture creates the context; later gestures recover from iOS interruptions (phone call, tab switch, lock)
    const kick = () => { if (!this.ctx) this.init(); else if (this.ctx.state !== 'running') this._resume(); };
    const o = { capture: true, passive: true };
    try {
      for (const ev of ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'click', 'keydown']) window.addEventListener(ev, kick, o);
      document.addEventListener('visibilitychange', () => { if (document.hidden) this.suspend(); else this._resume(); });
      window.addEventListener('pageshow', () => this._resume());
      window.addEventListener('focus', () => this._resume());
    } catch (_) { /* */ }
  }
  /** Optional: give the engine the game so it can pan by screen position and follow slow motion. */
  attach(game) { this._game = game || null; return this; }
  /** fn(x, y) -> pan (-1..1) or {x: cssPixels}. */
  setProjector(fn) { this.project = typeof fn === 'function' ? fn : null; }
  setTimeScale(s) { this._ts = clamp(num(s, 1), 0.05, 2); this._tsUntil = this.ctx ? this.ctx.currentTime + 0.5 : -1; if (this.offline) this._tsUntil = 1e9; }

  // ------------------------------------------------------------------ settings
  _load() { try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s) this._applySettings(s); } catch (_) { /* private mode */ } }
  _applySettings(s) {
    if (!s || typeof s !== 'object') return;
    for (const k in this.vol) if (typeof s[k] === 'number') this.vol[k] = clamp(s[k], 0, 1);
    if (typeof s.muted === 'boolean') this._muted = s.muted;
    if (typeof s.musicOn === 'boolean') this.musicOn = s.musicOn;
    if (typeof s.ambienceOn === 'boolean') this.ambienceOn = s.ambienceOn;
  }
  _save() { try { localStorage.setItem(STORE, JSON.stringify(this.getSettings())); } catch (_) { /* */ } }
  getSettings() { return { master: this.vol.master, sfx: this.vol.sfx, ui: this.vol.ui, ambience: this.vol.ambience, music: this.vol.music, muted: this._muted, musicOn: this.musicOn, ambienceOn: this.ambienceOn }; }
  getVolume(k) { return num(this.vol[k], 0); }
  setVolume(k, v) { if (!(k in this.vol)) return; this.vol[k] = clamp(num(v, 1), 0, 1); this._applyVolumes(0.05); this._save(); }
  get muted() { return this._muted; }
  set muted(m) { this.setMuted(m); }
  setMuted(m) { this._muted = !!m; this._applyVolumes(0.03); this._save(); this._emitState(); }
  toggleMute() { this.setMuted(!this._muted); return this._muted; }
  setMusic(on) { this.musicOn = !!on; this._applyVolumes(0.4); this._save(); }
  setAmbience(on) { this.ambienceOn = !!on; this._applyVolumes(0.4); this._save(); }
  /** ASMR mode: everything wet comes forward, music and chimes step back */
  setAsmr(on) {
    this.asmr = !!on; this.wet = on ? 1.55 : 1;
    this._applyVolumes(0.5);
    try { if (this.roomSend) this.roomSend.gain.setTargetAtTime(on ? 0.15 : 0.11, this.ctx.currentTime, 0.3); } catch (_) { /* not built yet */ }
  }
  /** strength (0..1) of the audio stand-in for haptics; only audible where the device cannot vibrate */
  setHaptics(level) { this.hap = clamp(num(level === true ? 0.7 : level === false ? 0 : level, 0.7), 0, 1); }
  // 'settings' bus event from the shell: pick up any audio fields it carries (all optional)
  _external(e) {
    if (!e || typeof e !== 'object') return;
    try {
      for (const k in this.vol) if (typeof e[k] === 'number') this.vol[k] = clamp(e[k], 0, 1);
      if (typeof e.muted === 'boolean') this._muted = e.muted; else if (typeof e.mute === 'boolean') this._muted = e.mute;
      if (typeof e.music === 'boolean') this.musicOn = e.music; else if (typeof e.musicOn === 'boolean') this.musicOn = e.musicOn;
      if (typeof e.ambience === 'boolean') this.ambienceOn = e.ambience; else if (typeof e.ambienceOn === 'boolean') this.ambienceOn = e.ambienceOn;
      this._applyVolumes(0.05); this._save();
    } catch (_) { /* */ }
  }
  _applyVolumes(tc) {
    const c = this.ctx; if (!c) return;
    const now = c.currentTime, v = this.vol;
    try {
      this.master.gain.setTargetAtTime(this._muted ? 0 : v.master * v.master * 1.3, now, tc);
      this.sfxVol.gain.setTargetAtTime(v.sfx * v.sfx, now, tc);
      this.ambVol.gain.setTargetAtTime(this.ambienceOn ? v.ambience * v.ambience : 0, now, tc);
      this.musVol.gain.setTargetAtTime(this.musicOn && !this.asmr ? v.music * v.music : 0, now, tc);     // (ASMR mode: no music at all, only the wet detail)
    } catch (_) { /* */ }
  }

  // ------------------------------------------------------------------ graph
  _build(ctx) {
    const sr = ctx.sampleRate;
    this.nyq = sr * 0.45;
    const G = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const F = (type, f, q, gain) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (gain !== undefined) b.gain.value = gain; return b; };
    const P = () => (ctx.createStereoPanner ? ctx.createStereoPanner() : G(1));
    this._hasPan = !!ctx.createStereoPanner;

    // ---- buffers: white, pink, dense crackle (velcro), sparse crackle (stick-slip)
    const mk = (sec, fill) => { const b = ctx.createBuffer(1, Math.floor(sr * sec), sr); fill(b.getChannelData(0)); return b; };
    this.bufWhite = mk(2, (d) => { for (let i = 0; i < d.length; i++) d[i] = R() * 2 - 1; });
    this.noiseBuf = this.bufWhite;
    this.bufPink = mk(3, (d) => {
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < d.length; i++) { const w = R() * 2 - 1; b0 = 0.99765 * b0 + w * 0.0990460; b1 = 0.96300 * b1 + w * 0.2965164; b2 = 0.57000 * b2 + w * 1.0526913; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22; }
    });
    const crackle = (density, tauMin, tauMax) => (d) => {
      let env = 0, k = 0; const p = density / sr;
      for (let i = 0; i < d.length; i++) {
        if (R() < p) { const a = R(); env = Math.max(env, 0.15 + 0.85 * a * a); k = Math.exp(-1 / (sr * rr(tauMin, tauMax))); }
        d[i] = env * (R() * 2 - 1); env *= k;
      }
      const n = Math.floor(sr * 0.01); for (let i = 0; i < n; i++) { d[d.length - 1 - i] *= i / n; }
    };
    this.bufCrk = mk(3, crackle(240, 0.00025, 0.0022));
    this.bufCrkSparse = mk(4, crackle(26, 0.0004, 0.004));

    // ---- output chain
    this.sfxIn = G(1); this.ambIn = G(1); this.musIn = G(1);
    this.sfxVol = G(1); this.ambVol = G(0); this.musVol = G(0);
    this.duck = G(1); this.mix = G(1);
    this.slowLP = F('lowpass', 20000, 0.5);
    this.master = G(0);
    const air = F('highshelf', 5200, 0.7, 3.5);
    const prox = F('lowshelf', 190, 0.7, 4);        // proximity effect: the mic is a few centimetres from the skin
    const comp = this.comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -11; comp.knee.value = 8; comp.ratio.value = 4.5; comp.attack.value = 0.003; comp.release.value = 0.14;
    const clip = ctx.createWaveShaper();
    const curve = new Float32Array(1025);
    for (let i = 0; i < 1025; i++) { const x = i / 512 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.36 * Math.tanh((a - 0.6) / 0.36)); }
    clip.curve = curve;
    this.sfxIn.connect(prox); prox.connect(air); air.connect(this.sfxVol); this.sfxVol.connect(this.mix);
    this.ambIn.connect(this.ambVol); this.ambVol.connect(this.duck);
    this.musIn.connect(this.musVol); this.musVol.connect(this.duck);
    this.duck.connect(this.mix);
    this.mix.connect(this.slowLP); this.slowLP.connect(this.master); this.master.connect(comp); comp.connect(clip); clip.connect(ctx.destination);

    // ---- room: 4-line feedback delay network (Householder), damped, short = small tiled clinic room
    const send = this.roomSend = G(this.asmr ? 0.15 : 0.11), ret = G(0.55), sum = G(-0.5 * 0.6);       // a drier, closer room
    const merge = ctx.createChannelMerger(2);
    const times = [0.0113, 0.0171, 0.0229, 0.0293];
    this.sfxIn.connect(send);
    for (let i = 0; i < 4; i++) {
      const d = ctx.createDelay(0.1); d.delayTime.value = times[i];
      const lp = F('lowpass', 4200 - i * 350, 0.5), fb = G(0.6);
      send.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(sum); sum.connect(d);
      lp.connect(merge, 0, i & 1);
    }
    merge.connect(ret); ret.connect(this.sfxVol);
    // music and water drops get their own long, soft, dark tail (the tiny room above rings metallic on held notes)
    const ir = ctx.createBuffer(2, Math.floor(sr * 2.4), sr);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c); let y = 0;
      for (let i = 0; i < d.length; i++) { const u = i / sr, a = 0.5 * Math.exp(-u * 1.5) + 0.04; y += a * ((R() * 2 - 1) - y); d[i] = y * Math.exp(-u * 2.6) * Math.min(1, u / 0.025); }
    }
    const hall = ctx.createConvolver(), hallIn = G(0.5); hall.buffer = ir;
    this.musIn.connect(hallIn); hallIn.connect(hall); hall.connect(this.musVol);
    const poolV = ctx.createConvolver(), poolIn = G(0.6); poolV.buffer = ir;
    this.ambIn.connect(poolIn); poolIn.connect(poolV); poolV.connect(this.ambVol);

    // ---- one-shot pools (persistent nodes, re-triggered by automation: no per-sound node garbage)
    this.nv = []; this.ov = [];
    for (let i = 0; i < NOISE_VOICES; i++) {
      const src = ctx.createBufferSource(); src.buffer = this.bufWhite; src.loop = true;
      const f = F('bandpass', 1000, 1), g = G(0), p = P();
      src.connect(f); f.connect(g); g.connect(p); p.connect(this.sfxIn); src.start(0, R() * 1.9);
      this.nv.push({ f, g, p, busy: 0, type: 'bandpass' });
    }
    for (let i = 0; i < OSC_VOICES; i++) {
      const o = ctx.createOscillator(), g = G(0), p = P();
      o.connect(g); g.connect(p); p.connect(this.sfxIn); o.start();
      this.ov.push({ o, g, p, busy: 0, type: 'sine' });
    }

    // ---- continuous beds. C(param) wraps an AudioParam so update() only schedules real changes
    const C = (param, v, eps) => { param.value = v; return { p: param, v, e: eps }; };
    const bed = (buf, type, freq, q, dest, rate) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.playbackRate.value = rate || 1;
      const f = F(type, freq, q), g = G(0);
      src.connect(f); f.connect(g); g.connect(dest); src.start(0, R() * (buf.duration - 0.1));
      return { src, f, g, G: C(g.gain, 0, 0.0015), Fq: C(f.frequency, freq, freq * 0.01), Q: C(f.Q, q, 0.05), Rt: C(src.playbackRate, rate || 1, 0.01) };
    };
    const group = () => { const p = P(); p.connect(this.sfxIn); return { node: p, Pn: this._hasPan ? C(p.pan, 0, 0.02) : null }; };
    const b = this.b = {};
    // squeeze: stretch noise, stick-slip creak stream, groan
    b.gSq = group();
    b.stretch = bed(this.bufPink, 'bandpass', 260, 4, b.gSq.node);
    b.creak = bed(this.bufCrkSparse, 'bandpass', 700, 7, b.gSq.node);
    const saw = ctx.createOscillator(); saw.type = 'sawtooth'; saw.frequency.value = 48;
    const glp = F('lowpass', 160, 0.7), gbp = F('bandpass', 300, 3.2), gg = G(0);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 5.3; const lfoG = G(0);
    lfo.connect(lfoG); lfoG.connect(saw.frequency); lfo.start();
    const breath = ctx.createBufferSource(); breath.buffer = this.bufPink; breath.loop = true; const breathG = G(0.5);
    breath.connect(breathG); breathG.connect(gbp); breath.start(0, R());
    const sawG = G(0.3); saw.connect(glp); glp.connect(sawG); sawG.connect(gbp);     // mostly breathy skin, little tone: a loud saw here was a motor
    gbp.connect(gg); gg.connect(b.gSq.node); saw.start();
    b.groan = { G: C(gg.gain, 0, 0.0015), Fo: C(saw.frequency, 48, 0.4), Lp: C(glp.frequency, 160, 3), Bp: C(gbp.frequency, 300, 4), Q: C(gbp.Q, 3.2, 0.1), Vib: C(lfoG.gain, 0, 0.1), Vr: C(lfo.frequency, 5.3, 0.1) };
    // ooze: two wandering formants under the squelch grains
    b.gFlow = group();
    b.oozeA = bed(this.bufPink, 'bandpass', 600, 3.5, b.gFlow.node);
    b.oozeB = bed(this.bufWhite, 'bandpass', 1700, 5, b.gFlow.node);
    // worm: dry waxy friction + squeak + grit
    b.gWorm = group();
    b.wormN = bed(this.bufWhite, 'bandpass', 2200, 1.1, b.gWorm.node);
    b.wormS = bed(this.bufPink, 'bandpass', 3100, 16, b.gWorm.node);
    b.wormC = bed(this.bufCrkSparse, 'bandpass', 2300, 1.6, b.gWorm.node, 1.3);
    // wipe: cloth swish
    b.gWipe = group();
    b.wipe = bed(this.bufWhite, 'bandpass', 1800, 0.6, b.gWipe.node);
    b.wipeLo = bed(this.bufPink, 'lowpass', 500, 0.5, b.gWipe.node);
    // pore strip: velcro crackle + adhesive hiss + low tack ticks
    b.gPeel = group();
    b.peelC = bed(this.bufCrk, 'bandpass', 2600, 0.45, b.gPeel.node);
    b.peelP = bed(this.bufCrk, 'peaking', 3300, 1.2, b.gPeel.node, 0.83);
    b.peelP.f.gain.value = 9;
    b.peelN = bed(this.bufWhite, 'bandpass', 2600, 0.8, b.gPeel.node);
    b.peelT = bed(this.bufCrkSparse, 'bandpass', 950, 2.5, b.gPeel.node, 1.6);
    // taut hair: a thin rising squeak
    const ho = ctx.createOscillator(), hg = G(0); ho.type = 'triangle'; ho.frequency.value = 700; ho.connect(hg); hg.connect(b.gSq.node); ho.start();
    b.hair = { G: C(hg.gain, 0, 0.001), Fo: C(ho.frequency, 700, 3) };
    // steam
    b.steam = bed(this.bufWhite, 'bandpass', 4200, 0.5, this.sfxIn);
    b.steamLo = bed(this.bufPink, 'bandpass', 900, 0.4, this.sfxIn);
    // plucked notes: fundamental + a soft octave that fades first (persistent oscillators, re-triggered)
    this.pluck = [];
    for (let i = 0; i < 5; i++) {
      const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g1 = G(0), g2 = G(0), p = P();
      o1.connect(g1); o2.connect(g2); g1.connect(p); g2.connect(p); p.connect(this.musIn); o1.start(); o2.start();
      this.pluck.push({ o1, o2, g1, g2, p });
    }
    const dO = ctx.createOscillator(), dG = G(0), dP = P(); dO.connect(dG); dG.connect(dP); dP.connect(this.ambIn); dO.start();
    this.dropV = { o: dO, g: dG, p: dP };
    this.Cslow = C(this.slowLP.frequency, 20000, 100);
    this._last = ctx.currentTime;
    this._applyVolumes(0.02);
    this.master.gain.value = this._muted ? 0 : this.vol.master * this.vol.master * 1.3;
    this.sfxVol.gain.value = this.vol.sfx * this.vol.sfx;
    this.ambVol.gain.value = this.ambienceOn ? this.vol.ambience * this.vol.ambience : 0;
    this.musVol.gain.value = this.musicOn && !this.asmr ? this.vol.music * this.vol.music : 0;
  }
  /** one soft music note: quick felt attack, long natural fade to silence */
  _note(f, peak, tau, pan, when) {
    const v = this.pluck[this._pluckI = (this._pluckI + 1) % this.pluck.length], t0 = this.ctx.currentTime + 0.02 + (when || 0);
    for (const g of [v.g1.gain, v.g2.gain]) { g.cancelScheduledValues(t0 - 0.015); g.setTargetAtTime(0, t0 - 0.015, 0.004); }
    v.o1.frequency.setValueAtTime(f, t0); v.o2.frequency.setValueAtTime(f * 2.001, t0);
    v.g1.gain.setTargetAtTime(peak, t0, 0.008); v.g1.gain.setTargetAtTime(0, t0 + 0.03, tau);
    v.g2.gain.setTargetAtTime(peak * 0.22, t0, 0.005); v.g2.gain.setTargetAtTime(0, t0 + 0.02, tau * 0.3);
    if (this._hasPan) v.p.pan.setValueAtTime(clamp(pan, -1, 1), t0);
  }

  // ------------------------------------------------------------------ primitives
  _set(c, v, now, tc) { if (Math.abs(v - c.v) > c.e) { c.v = v; c.p.setTargetAtTime(v, now, tc); } }
  _pick(pool, now, peak) {
    let best = null, bb = Infinity;
    for (let i = 0; i < pool.length; i++) { const v = pool[i]; if (v.busy < bb) { bb = v.busy; best = v; } }
    if (bb > now) { if (peak < 0.07) { this.stats.dropped++; return null; } this.stats.steals++; }
    this.stats.grains++;
    return best;
  }
  /** filtered-noise grain from the pool. when = seconds from now. */
  _n(when, type, f0, f1, q, peak, att, dec, pan) {
    const c = this.ctx; if (!c) return;
    const now = c.currentTime, v = this._pick(this.nv, now, peak); if (!v) return;
    const pm = this.pitch * this._fm, t0 = now + (when > 0 ? when : 0) + 0.001, st = 1 / (0.5 + 0.5 * this.pitch);
    att *= st; dec *= st;
    if (v.type !== type) { v.f.type = type; v.type = type; }
    // loudness compensation: a narrow band of white noise carries little energy, so scale by 1/sqrt(bandwidth)
    const fm = Math.sqrt(f0 * f1), bw = type === 'bandpass' ? fm / (q > 0.3 ? q : 0.3) : type === 'lowpass' ? fm : 16000;
    peak *= this._k * clamp(0.62 * Math.sqrt(22050 / bw), 1, 6);
    const fr = v.f.frequency, gn = v.g.gain;
    fr.cancelScheduledValues(t0); fr.setValueAtTime(clamp(f0 * pm, 30, this.nyq), t0); fr.exponentialRampToValueAtTime(clamp(f1 * pm, 30, this.nyq), t0 + att + dec);
    v.f.Q.cancelScheduledValues(t0); v.f.Q.setValueAtTime(q, t0);
    gn.cancelScheduledValues(t0); gn.setTargetAtTime(peak, t0, att * 0.33 + 0.0002); gn.setTargetAtTime(0, t0 + att, dec * 0.25 + 0.0005);
    if (this._hasPan) v.p.pan.setValueAtTime(clamp(pan || 0, -1, 1), t0);
    v.busy = t0 + att + dec;
  }
  /** oscillator blip / thump / bell from the pool. */
  _o(when, wave, f0, f1, peak, att, dec, pan) {
    const c = this.ctx; if (!c) return;
    const now = c.currentTime, v = this._pick(this.ov, now, peak); if (!v) return;
    const pm = this.pitch * this._fm, t0 = now + (when > 0 ? when : 0) + 0.001, st = 1 / (0.5 + 0.5 * this.pitch);
    att *= st; dec *= st; peak *= this._k;
    if (v.type !== wave) { v.o.type = wave; v.type = wave; }
    const fr = v.o.frequency, gn = v.g.gain;
    fr.cancelScheduledValues(t0); fr.setValueAtTime(clamp(f0 * pm, 20, this.nyq), t0);
    if (f1 !== f0) fr.exponentialRampToValueAtTime(clamp(f1 * pm, 20, this.nyq), t0 + att + dec * 0.8);
    gn.cancelScheduledValues(t0); gn.setTargetAtTime(peak, t0, att * 0.33 + 0.0002); gn.setTargetAtTime(0, t0 + att, dec * 0.25 + 0.0005);
    if (this._hasPan) v.p.pan.setValueAtTime(clamp(pan || 0, -1, 1), t0);
    v.busy = t0 + att + dec;
  }
  /** true if sound 'k' may fire now (min interval in seconds) */
  _gate(k, min) {
    const now = this.ctx.currentTime, l = this._lim[k];
    if (l !== undefined && now - l < min && now >= l) return false;
    this._lim[k] = now; return true;
  }
  _duck(depth, hold) {
    const c = this.ctx, now = c.currentTime, g = this.duck.gain;
    g.cancelScheduledValues(now); g.setTargetAtTime(depth, now, 0.02); g.setTargetAtTime(1, now + hold, 0.6);
  }
  /** stereo position for an event payload */
  _panOf(e, screen01) {
    try {
      if (!e) return 0;
      if (typeof e.pan === 'number') return clamp(e.pan, -1, 1);
      if (typeof e.sx === 'number') return clamp((e.sx * 2 - 1) * 0.8, -1, 1);
      let x = e.x, y = e.y;
      if (screen01 && typeof x === 'number') return clamp((x * 2 - 1) * 0.8, -1, 1);
      if (typeof x !== 'number') { const l = e.lesion || e.pt || e.pos; if (l && typeof l.x === 'number') { x = l.x; y = l.y; } else return 0; }
      if (this.project) { const r = this.project(x, y); return typeof r === 'number' ? clamp(r, -1, 1) : clamp((r.x / (window.innerWidth || 1) * 2 - 1) * 0.8, -1, 1); }
      const g = this._game || (typeof window !== 'undefined' && window.__game && window.__game.game) || null;
      if (g && g.renderer && g.renderer.worldToScreen) { const s = g.renderer.worldToScreen(x, y), w = g.renderer.cssW || window.innerWidth || 1; return clamp((s.x / w * 2 - 1) * 0.8, -1, 1); }
    } catch (_) { /* */ }
    return 0;
  }
  // pan of a continuous layer: re-projected at most 8 times a second
  _panC(k, e) {
    const now = this.ctx ? this.ctx.currentTime : 0;
    if (now - this._panT[k] < 0.12 && now >= this._panT[k]) return;
    this._panT[k] = now; this._pan[k] = this._panOf(e, false);
  }
  _tgt(k, v, e) {
    const t = this.t; if (v > t[k]) t[k] = v;
    if (e && typeof e.hold === 'number' && this.ctx) { this._holdV[k] = v; this._holdT[k] = this.ctx.currentTime + e.hold; }
  }

  // ------------------------------------------------------------------ routing
  _tap(bus) {
    if (!bus) return;
    try {
      if (typeof bus.emit === 'function') {
        const orig = bus.emit.bind(bus);
        this._emit0 = orig;
        bus.emit = (type, data) => { orig(type, data); this.handle(type, data); };
        return;
      }
    } catch (_) { /* fall through */ }
    try { if (typeof bus.on === 'function') for (const k in ALIAS) bus.on(k, (e) => this.handle(k, e)); } catch (_) { /* */ }
  }
  _route(type) {
    let k = this._routes.get(type);
    if (k !== undefined) return k;
    k = null;
    if (typeof type === 'string' && !IGNORE[type]) {
      if (ALIAS[type]) k = ALIAS[type];
      else if (this.H[type]) k = type;
      else if (type.slice(0, 3) === 'ui.') k = 'ui';
      else for (let i = 0; i < FUZZY.length; i++) if (FUZZY[i][0].test(type)) { k = FUZZY[i][1]; break; }
    }
    this._routes.set(type, k);
    return k;
  }
  /** bus entry point; never throws */
  handle(type, e) {
    const k = this._route(type); if (!k) return false;
    if (k === 'settings') { this._external(e); return true; }
    if (type === 'mode') { if (!e || e.mode !== 'play') this.hush(); return true; }
    if (!this.ctx || !this.ok()) return false;
    if (CONTINUOUS[k] && this._game && this._game.paused) return false;
    try {
      if (e === undefined || e === null) e = EMPTY;
      else if (typeof e !== 'object') e = typeof e === 'number' ? { value: e } : { kind: String(e) };
      let g = TRIM[k] || 1;
      if (UI_GROUP[k]) { const u = this.vol.ui; if (u < 0.005) return false; g *= u * u * 1.5 * clamp(num(e.gain, 1), 0, 2) * (this.asmr ? 0.5 : 1); }
      this._k = g;
      this.H[k].call(this, e, type);
      this._k = 1; this._fm = 1;
      return true;
    } catch (err) { this._k = 1; this._fm = 1; this.stats.errors++; return false; }
  }
  /** direct trigger: audio.play('peel', { speed: 0.7 }) */
  play(name, params) { return this.handle(name, params); }

  _handlers() {
    return {
      pressure(e) {
        let s = clamp(num(e.value, num(e.P, num(e.pressure, 0))), 0, 1.2);
        let T = clamp(num(e.tension, num(e.stress, num(e.strain, 0))), 0, 1);
        if (e.lance) { s *= 0.45; T *= 0.6; }           // a needle dimples the skin, it does not wring it
        this._tgt('strain', s, e); this._tgt('tension', T, e); this._panC('sq', e);
      },
      flow(e) {
        const f = clamp(num(e.rate, num(e.flow, num(e.value, num(e.speed, 0)))), 0, 1.3);
        const kind = e.kind || e.fluid;
        if (kind === 'sebum' || kind === 'plug' || kind === 'worm') { this._tgt('worm', Math.min(f, 1), e); this._panC('worm', e); return; }
        this._tgt('ooze', f, e); this._panC('flow', e);
        const v = num(e.viscosity, num(e.visc, VISC[kind] !== undefined ? VISC[kind] : -1));
        if (v >= 0) this.visc += (clamp(v, 0, 1) - this.visc) * 0.25;
      },
      extrude(e) {
        if (e.pop) return this.H.thread.call(this, e);
        const kind = e.kind || e.fluid;
        const f = num(e.flow, num(e.rate, num(e.speed, 0)));
        if (kind === 'sebum' || kind === 'plug' || kind === 'worm' || kind === 'core') { this._tgt('worm', clamp(f, 0, 1), e); this._panC('worm', e); if (e.snag) this.H.snag.call(this, e); return; }
        if (kind === 'sac') this._tgt('worm', clamp(f * 0.4, 0, 0.6), e);          // rubbery wall dragging through the pore
        this._tgt('ooze', clamp(kind === 'sac' ? f * 0.7 : f, 0, 1.3), e); this._panC('flow', e);
        const v = num(e.viscosity, VISC[kind] !== undefined ? VISC[kind] : -1);
        if (v >= 0) this.visc += (clamp(v, 0, 1) - this.visc) * 0.25;
        this.left = clamp(num(e.volume, 1), 0, 1);
      },
      thread(e) {       // one sebaceous filament popping out: tiny tick, pitch climbs along the row
        if (!this._gate('thread', 0.012)) return;
        const k = num(e.total, 0) > 0 ? clamp(num(e.index, 0) / e.total, 0, 1) : R(), pan = this._panOf(e) + rr(-0.15, 0.15);
        const f = (1500 + 1900 * k) * jit(0.12);
        this._n(0, 'bandpass', f, f * 0.6, 7, 0.26, 0.0006, 0.022, pan);
        this._o(0.002, 'sine', f * 0.34, f * 0.62, 0.10, 0.002, 0.035, pan);
        if (R() < 0.35) this._n(0.012, 'bandpass', 900 * jit(0.4), 420, 4, 0.07, 0.003, 0.04, pan);
      },
      burst(e) {
        const pan = this._panOf(e), p = num(e.power, 1), hint = e.sound && typeof e.sound === 'object' ? e.sound : EMPTY;
        const kind = e.kind || e.type;
        if (e.sac || kind === 'sac') return this.H.sac.call(this, e);
        if (e.bead || kind === 'bead' || kind === 'milium') { this._k = TRIM.bead; return this.H.bead.call(this, e); }
        // the lesion's own size tunes the voice on top of its type: a fat one pops lower and rounder, a tiny one ticks higher
        const sz = e.lesion && typeof e.lesion.size === 'number' ? clamp(e.lesion.size, 0.6, 1.5) : 1;
        this._fm = clamp(num(hint.pitch, 1) * Math.pow(sz, -0.45), 0.5, 2);
        if (e.hair) { this.plop(p, pan); this._o(0.004, 'sine', 5150, 5150, 0.03, 0.0006, 0.1, pan); return; }
        if (e.plop || kind === 'plop') return this.plop(p, pan);
        if (hint.burst === 'tick' && p < 0.8) return this.softPop(p, pan);
        if (e.soft && hint.burst !== 'pop' && hint.burst !== 'thud') return this.softPop(p, pan);
        if (hint.burst === 'thud') this._fm *= 0.9;
        this.pop(e.soft ? p * 0.6 : e.climax ? p * 1.25 : p, pan);
        if (hint.burst === 'thud' || e.climax) { this._o(0, 'sine', 150, 48, 0.4, 0.004, 0.3, pan); this._n(0.03, 'bandpass', 700, 180, 2.5, 0.2, 0.03, 0.35, pan); }
      },
      pop(e) { this.pop(num(e.power, num(e.value, 1)), this._panOf(e)); },
      plop(e) { this.plop(num(e.power, num(e.value, 0.6)), this._panOf(e)); },
      leak(e) {         // a bead of fluid forced through stretched skin: tiny squeak + wet blip
        if (!this._gate('leak', 0.03)) return;
        const T = clamp(num(e.tension, num(e.strain, num(e.stress, 0.5))), 0, 1), pan = this._panOf(e), f = (520 + 900 * T) * jit(0.25);
        this._o(0, 'sine', f, f * 2.1, 0.07, 0.003, 0.05, pan);
        this._n(0.004, 'bandpass', 1300 * jit(0.4), 500, 5, 0.09, 0.002, 0.05, pan);
      },
      bead(e) {
        if (!this._gate('bead', 0.03)) return;
        const pan = this._panOf(e), kind = e.kind || e.type, sz = clamp(num(e.size, num(e.r, 0.5)), 0.1, 1.5);
        if (kind === 'blood' || kind === 'serum') {      // soft, round, almost silent swell
          const f = rr(300, 380) / (0.7 + 0.5 * sz);
          this._o(0, 'sine', f, f * 1.35, 0.11, 0.012, 0.09, pan);
          this._n(0.01, 'bandpass', 700, 380, 3, 0.035, 0.01, 0.07, pan);
          return;
        }
        // milium: a hard little pearl popping out -> glassy "pip" + skin tick + tiny bounce
        const f = rr(1250, 1600) / (0.8 + 0.3 * sz);
        this._n(0, 'highpass', 3800, 2200, 0.8, 0.22, 0.0005, 0.012, pan);
        this._o(0, 'sine', f * 0.62, f, 0.26, 0.002, 0.07, pan);
        this._o(0.002, 'sine', f * 2.4, f * 2.42, 0.07, 0.001, 0.12, pan);
        this._n(0.008, 'bandpass', 1500 * jit(0.3), 500, 4, 0.14, 0.003, 0.06, pan);
        this._o(0.11, 'sine', f * 1.5, f * 1.52, 0.05, 0.001, 0.05, pan);
        this._o(0.17, 'sine', f * 1.6, f * 1.62, 0.025, 0.001, 0.04, pan);
      },
      sac(e) {          // the whole cyst sac sliding out: rubbery stretch, suction, deep wet plop, dribble
        if (!this._gate('sac', 0.25)) return;
        const pan = this._panOf(e), p = clamp(num(e.power, num(e.size, 1)), 0.4, 2), j = jit(0.1);
        this._n(0, 'bandpass', 380 * j, 1500 * j, 5, 0.26, 0.09, 0.14, pan);              // suction rising
        this._o(0, 'sawtooth', 70, 150, 0.05, 0.1, 0.1, pan);                             // rubber stretch
        this._n(0.20, 'lowpass', 5200, 600, 0.7, 0.4, 0.001, 0.05, pan);                  // let-go snap
        this._o(0.20, 'sine', 240 * j, 62, 0.6, 0.004, 0.24 + 0.08 * p, pan);             // deep plop
        this._o(0.205, 'triangle', 420 * j, 130, 0.2, 0.003, 0.13, pan);
        this._n(0.21, 'bandpass', 1300 * j, 280, 2.6, 0.38, 0.012, 0.3, pan);             // wet body
        this._o(0.27, 'sine', 380, 980, 0.11, 0.008, 0.06, pan);
        for (let i = 0; i < 9; i++) this._squelch(0.26 + R() * 0.55, 0.5 * (1 - i / 12), 0.8, pan + rr(-0.2, 0.2));
        this._duck(0.4, 0.5); this._tgt('ooze', 1.0);
      },
      snag(e) {         // plug catches on the pore rim: dull tick, tiny squeak
        if (!this._gate('snag', 0.04)) return;
        const pan = this._panOf(e), a = clamp(num(e.strength, num(e.need, num(e.value, 0.6))), 0.2, 1.2);
        if (e.futile) {   // squeezing something that will not give: a dull, dry, low thud of skin under the pads (no squeak)
          this._o(0, 'sine', 120 * jit(0.12), 70, 0.2 * a, 0.004, 0.09, pan);
          this._n(0, 'lowpass', 420, 180, 0.8, 0.12 * a, 0.004, 0.07, pan);
          return;
        }
        if (e.creak) {    // taut skin / a stuck plug creaking under load: a short rising rubbery squeak
          this._n(0, 'bandpass', 1700 * jit(0.2), 2600, 14, 0.13 * a, 0.012, 0.07, pan);
          this._o(0.005, 'triangle', 310 * jit(0.15), 420, 0.05 * a, 0.01, 0.06, pan);
          return;
        }
        this._n(0, 'bandpass', 1250 * jit(0.3), 700, 5, 0.2 * a, 0.0008, 0.03, pan);
        this._o(0, 'triangle', 190 * jit(0.2), 120, 0.1 * a, 0.002, 0.05, pan);
        if (R() < 0.5) this._n(0.03, 'bandpass', 2900 * jit(0.15), 3300, 16, 0.07 * a, 0.01, 0.05, pan);
      },
      release(e) {
        if (e.plop || e.plug || typeof e.len === 'number' || e.kind === 'plug' || e.kind === 'sebum') return this.plop(num(e.power, 0.6), this._panOf(e));
        if (!this._gate('release', 0.08)) return;
        const a = clamp(num(e.value, num(e.peak, 0.4)), 0, 1); if (a < 0.08) return;
        const pan = this._panOf(e);                    // skin un-sticking from the finger pads
        this._n(0, 'bandpass', 520, 900, 1.6, 0.035 + 0.07 * a, 0.012, 0.07, pan);
        this._o(0.01, 'sine', 150, 210, 0.03 + 0.05 * a, 0.01, 0.06, pan);
      },
      grab(e, type) {
        const tool = String(e.tool || e.kind || e.with || '');
        if (/tweez|forcep|metal|extract|lancet|needle/i.test(tool) || /tweez|forcep/i.test(type || '')) { this._k = TRIM.tweez; return this.H.tweez.call(this, e, type); }
        if (!this._gate('grab', 0.1)) return;
        const pan = this._panOf(e);                    // soft finger-pad contact
        this._n(0, 'lowpass', 900, 260, 0.7, 0.09, 0.006, 0.06, pan);
        this._o(0, 'sine', 170, 95, 0.09, 0.006, 0.07, pan);
      },
      tweez(e, type) {
        if (/snap|pluck|pull|out|done|release/i.test(type || '') || e.snap || e.out) return this.H.snap.call(this, e);
        if (!this._gate('tweez', 0.05)) return;
        if (/lancet|needle/i.test(String(e.tool || ''))) this._k *= 0.5;
        const pan = this._panOf(e), j = jit(0.04);     // two steel tips closing
        this._n(0, 'highpass', 6000, 4200, 0.8, 0.14, 0.0004, 0.01, pan);
        this._o(0, 'sine', 5150 * j, 5150 * j, 0.07, 0.0006, 0.09, pan);
        this._o(0, 'sine', 7340 * j, 7340 * j, 0.035, 0.0006, 0.06, pan);
        this._n(0.022, 'bandpass', 3400, 2600, 5, 0.08, 0.0006, 0.014, pan);
      },
      snap(e) {         // tweezers yank something out: bright snap, root "tk", tiny wet tail
        if (!this._gate('snap', 0.05)) return;
        const pan = this._panOf(e), a = clamp(num(e.power, num(e.value, 0.8)), 0.3, 1.5), j = jit(0.08);
        if (e.kind === 'hair') {                       // the hair broke: thin bright "tk" and nothing wet
          this._n(0, 'highpass', 6500, 4000, 0.8, 0.3, 0.0004, 0.01, pan); this._o(0, 'sine', 3900 * j, 3100, 0.1, 0.0006, 0.05, pan);
          this._n(0.002, 'bandpass', 2600 * j, 1500, 5, 0.2, 0.0008, 0.02, pan); return;
        }
        if (e.kind === 'worm' || e.kind === 'sebum') { // the plug tore: dry waxy crack
          this._n(0, 'bandpass', 1700 * j, 800, 3, 0.42, 0.0008, 0.04, pan); this._n(0, 'highpass', 4500, 2800, 0.8, 0.2, 0.0004, 0.012, pan);
          this._o(0, 'triangle', 300 * j, 130, 0.22, 0.002, 0.07, pan); return;
        }
        if (e.kind === 'sac') {                        // the sac wall ripped: rubbery, wet, wrong
          this._n(0, 'lowpass', 4800, 500, 0.7, 0.4, 0.001, 0.06, pan); this._o(0, 'sine', 210 * j, 70, 0.4, 0.003, 0.14, pan);
          this._n(0.01, 'bandpass', 1200 * j, 320, 2.5, 0.3, 0.01, 0.18, pan); this._squelch(0.05, 0.3, 0.8, pan); this._squelch(0.11, 0.2, 0.8, pan); return;
        }
        this._n(0, 'highpass', 5200, 2600, 0.8, 0.34 * a, 0.0004, 0.016, pan);
        this._n(0.001, 'bandpass', 1900 * j, 800, 3.5, 0.32 * a, 0.001, 0.045, pan);
        this._o(0, 'triangle', 620 * j, 210, 0.2 * a, 0.002, 0.06, pan);
        this._o(0.004, 'sine', 5150, 5150, 0.04, 0.0006, 0.11, pan);
        this._o(0.03, 'sine', 420, 900, 0.07 * a, 0.004, 0.045, pan);
        this._squelch(0.04, 0.3 * a, 0.6, pan);
      },
      wipe(e) {
        const sp = num(e.speed, num(e.amount, num(e.value, 0.5) * 8));
        this._tgt('wipe', clamp(sp * 0.12, 0, 1), e); this._panC('wipe', e);
        if (num(e.removed, num(e.n, 0)) > 0 && this._gate('wipeWet', 0.07)) this._squelch(0, 0.22, 0.35, this._pan.wipe);
      },
      prick(e) {        // steel point through skin: needle tick, tiny ring, the skin's "pk"
        if (!this._gate('prick', 0.06)) return;
        const pan = this._panOf(e), j = jit(0.05);
        this._n(0, 'highpass', 6500, 3500, 0.8, 0.2, 0.0004, 0.008, pan);
        this._o(0, 'sine', 4300 * j, 4300 * j, 0.06, 0.0006, 0.085, pan);
        this._o(0, 'sine', 6480 * j, 6480 * j, 0.028, 0.0006, 0.05, pan);
        this._n(0.004, 'bandpass', 2400 * j, 1100, 4, 0.2, 0.0008, 0.022, pan);
        this._o(0.004, 'triangle', 330, 170, 0.08, 0.002, 0.04, pan);
      },
      lance(e) {        // the roof gives: soft wet puncture + first bead
        if (!this._gate('lance', 0.06)) return;
        const pan = this._panOf(e);
        this._n(0.006, 'bandpass', 1700 * jit(0.2), 520, 3, 0.22, 0.002, 0.06, pan);
        this._o(0.012, 'sine', 300, 560, 0.12, 0.006, 0.07, pan);
        this._squelch(0.05, 0.3, 0.5, pan);
      },
      peel(e, type) {
        const done = e.done || e.end || e.complete || e.off || e.phase === 'end' || e.phase === 'done' || /end|done|off|complete|finish|rip/i.test(type && type !== 'peel' ? String(type).replace(/peel|strip/ig, '') : '');
        const prog = num(e.progress, num(e.t, -1));
        if (prog >= 0) this._peelProg = clamp(prog, 0, 1);
        if (done) return this.peelEnd(num(e.power, 1), this._panOf(e));
        let sp = num(e.speed, num(e.rate, num(e.value, num(e.v, 0.5))));
        if (sp > 1.5) sp = sp * 0.25;                 // looks like world units / second
        this._tgt('peel', clamp(sp, 0, 1.2), e);
        if (typeof e.pan === 'number' || typeof e.x === 'number' || typeof e.sx === 'number') this._panC('peel', e);
        if (e.plug || e.pop) this.H.thread.call(this, e);
      },
      steam(e, type) {
        if (e.on === false || e.off === true || e.stop || /off|stop|end/i.test(type && type !== 'steam' ? String(type).replace(/steam/ig, '') : '')) { this._holdT.steam = 0; return; }
        const v = clamp(num(e.level, num(e.value, num(e.intensity, 1))), 0, 1);
        this._tgt('steam', v, e);
        if (e.on === true && typeof e.hold !== 'number') { this._holdV.steam = v; this._holdT.steam = this.ctx.currentTime + 3600; }
        if ((e.on === true || /start|on$/i.test(type || '')) && this._gate('steamOn', 0.5)) { this._n(0, 'highpass', 2000, 5200, 0.6, 0.14, 0.05, 0.4, 0); }
      },
      splat(e) {
        if (!this._gate('splat', 0.022)) return;
        const a = clamp(num(e.speed, 3) * 0.05 + num(e.r, 0.03) * 3, 0.05, 0.5);
        this.splat(a, 900, this._panOf(e));
      },
      lensHit(e) {      // a drop hits the "camera": close, fat, with a glassy tick
        if (!this._gate('lens', 0.05)) return;
        const pan = this._panOf(e, true), j = jit(0.15);
        this._n(0, 'highpass', 4200, 2400, 0.8, 0.16, 0.0005, 0.012, pan);
        this._n(0, 'bandpass', 1100 * j, 260, 1.6, 0.5, 0.002, 0.14, pan);
        this._o(0, 'sine', 210 * j, 90, 0.3, 0.003, 0.09, pan);
        this._o(0.02, 'sine', 420, 880, 0.09, 0.005, 0.05, pan);
        this._n(0.05, 'bandpass', 700 * j, 300, 3, 0.14, 0.01, 0.16, pan * 0.6);
      },
      hurt(e) {         // too rough: dull thud + a small sinking interval. Unpleasant but gentle.
        if (!this._gate('hurt', 0.25)) return;
        const pan = this._panOf(e), a = clamp(num(e.amount, num(e.value, num(e.power, typeof e.severity === 'number' ? 0.6 + 0.15 * e.severity : 0.7))), 0.3, 1.3);
        this._o(0, 'sine', 150, 70, 0.4 * a, 0.004, 0.16, pan);
        this._n(0, 'lowpass', 1400, 300, 0.8, 0.22 * a, 0.002, 0.09, pan);
        this._o(0.02, 'triangle', 311.1, 311.1, 0.1 * a, 0.01, 0.22, pan);
        this._o(0.16, 'triangle', 233.1, 220, 0.11 * a, 0.01, 0.34, pan);
        this._duck(0.6, 0.3);
      },
      combo(e) {        // rising pentatonic ladder
        if (!this._gate('combo', 0.04)) return;
        const cnt = Math.round(num(e.count, num(e.combo, num(e.n, num(e.level, num(e.value, 1))))));
        if (e.broken) { this._o(0, 'triangle', 392, 330, 0.07, 0.004, 0.1, 0); this._o(0.09, 'triangle', 294, 262, 0.07, 0.004, 0.16, 0); if (cnt < 2) return; }
        if (cnt < 1) return;
        const n = (typeof e.combo === 'number' ? Math.max(cnt - 1, 1) : cnt) - 1;      // the shell's combo starts counting at 2
        const semi = Math.min(PENT[n % 5] + 12 * Math.floor(n / 5), 28), f = 523.25 * Math.pow(2, semi / 12), pan = this._panOf(e) * 0.5;
        this._o(0, 'triangle', f, f, 0.13, 0.003, 0.2, pan);
        this._o(0, 'sine', f * 2, f * 2, 0.06, 0.002, 0.3, pan);
        this._n(0, 'bandpass', Math.min(f * 4, 9000), Math.min(f * 3, 8000), 6, 0.05, 0.001, 0.03, pan);
        if (n >= 4) this._o(0.07, 'sine', f * 1.5, f * 1.5, 0.05, 0.003, 0.3, -pan);
        if (n >= 9) this._o(0.14, 'sine', f * 3, f * 3, 0.03, 0.003, 0.4, pan);
        // a streak tier starts (x3 Nóng tay, x5 Bốc lửa, x8 Thần sầu, x12 Vô đối): quick run up to the octave
        if (cnt === 3 || cnt === 5 || cnt === 8 || cnt === 12) { const steps = cnt >= 8 ? 4 : cnt >= 5 ? 3 : 2; for (let i = 1; i <= steps; i++) { const ff = f * Math.pow(2, PENT[i % 5] / 12 + (i >= 5 ? 1 : 0)); this._o(0.06 * i, 'triangle', ff, ff, 0.07, 0.002, 0.16, pan * (i & 1 ? 1 : -1)); } this._n(0.06 * steps, 'highpass', 7000, 9500, 0.5, 0.03, 0.005, 0.25, 0); }
      },
      cleared(e) { this.chime(); if ((e.clean || e.whole) && !e.penalties) this._o(0.14, 'sine', 2637, 2637, 0.03, 0.003, 0.5, 0.2); },
      spurt(e) {        // secondary squirt on a pressure spike: short wet jet
        if (!this._gate('spurt', 0.05)) return;
        const pan = this._panOf(e), a = clamp(0.4 + 0.8 * num(e.power, 0.5), 0.3, 1.3), j = jit(0.2);
        this._n(0, 'bandpass', 2300 * j, 520, 2.4, 0.3 * a, 0.006, 0.1, pan);
        this._n(0, 'highpass', 3600, 4800, 0.6, 0.07 * a, 0.004, 0.05, pan);
        this._o(0.005, 'sine', 330 * j, 820 * j, 0.1 * a, 0.006, 0.05, pan);
        this._squelch(0.03, 0.26 * a, 0.5, pan + rr(-0.2, 0.2)); this._squelch(0.07 + R() * 0.05, 0.18 * a, 0.5, pan + rr(-0.2, 0.2));
        if (this.t.ooze < 0.7) this.t.ooze = 0.7;
      },
      cue(e) {          // a lesion asks for something: dry grip = rubbery squeak of skin on nothing, stuck = dull knock
        const id = e.id || e.kind, pan = this._panOf(e);
        if (id === 'dry') { if (!this._gate('cueDry', 0.6)) return; const f = rr(760, 980); this._n(0, 'bandpass', f, f * 1.5, 16, 0.11, 0.012, 0.09, pan); this._n(0.11, 'bandpass', f * 1.2, f * 0.85, 14, 0.07, 0.01, 0.07, pan); }
        else if (id === 'stuck') { if (!this._gate('cueStuck', 0.6)) return; this._o(0, 'sine', 210, 120, 0.12, 0.004, 0.09, pan); this._n(0.01, 'bandpass', 900, 500, 4, 0.06, 0.003, 0.05, pan); }
        else if (id === 'sealed' || id === 'unripe' || id === 'tweeze') { if (!this._gate('cueNo', 0.8)) return; this._o(0, 'sine', 392, 392, 0.05, 0.006, 0.09, pan); this._o(0.11, 'sine', 311, 300, 0.05, 0.006, 0.14, pan); }
      },
      thump(e) {        // felt more than heard: stands in for a vibration motor
        if (this.hap < 0.02 || !this._gate('thump', 0.05)) return;
        const p = clamp(num(e.power, 0.5), 0.05, 1.5) * (0.45 + 0.8 * this.hap);
        this._o(0, 'sine', 95 + 30 * p, 42, 0.10 + 0.22 * p, 0.003, 0.05 + 0.09 * p, this._panOf(e));
      },
      score(e) {        // the rating lands: nothing for ordinary pops, a little more for each step up the ladder
        const r = num(e.rankIndex, e.grade === 'perfect' ? 4 : -1);
        if (r >= 5) {                                  // Huyền thoại!: rising fanfare + shimmer + low bloom
          if (!this._gate('legend', 0.3)) return;
          const f = 783.99; [0, 4, 7, 12, 16].forEach((st, i) => { const ff = f * Math.pow(2, st / 12); this._o(0.25 + i * 0.07, 'sine', ff, ff, 0.13, 0.003, 0.5 + (i === 4 ? 0.7 : 0), (i / 4 - 0.5) * 0.8); this._o(0.25 + i * 0.07, 'triangle', ff * 2, ff * 2, 0.035, 0.002, 0.3, (0.5 - i / 4) * 0.8); });
          this._o(0.25, 'sine', 98, 98, 0.16, 0.03, 0.9, 0); this._n(0.6, 'highpass', 6500, 10000, 0.5, 0.045, 0.02, 0.8, 0);
        } else if (r === 4) { this._wait = 0.22; this.H.perfect.call(this, e); this._wait = 0; }
        else if (r === 3) { if (this._gate('super', 0.15)) { this._o(0.2, 'sine', 987.77, 987.77, 0.09, 0.003, 0.3, -0.15); this._o(0.27, 'sine', 1318.5, 1318.5, 0.08, 0.003, 0.45, 0.15); } }
      },
      surprise(e) {     // something unexpected (a twin, a chain, a hair): quick "ooh" up-glide + sparkle
        if (!this._gate('surprise', 0.3)) return;
        const pan = this._panOf(e);
        this._o(0.05, 'sine', 440, 880, 0.09, 0.01, 0.16, pan); this._o(0.16, 'sine', 1318.5, 1318.5, 0.06, 0.003, 0.35, -pan); this._n(0.16, 'highpass', 6500, 9000, 0.5, 0.03, 0.004, 0.18, 0);
      },
      shutter() {       // camera: two-stage mechanical click
        if (!this._gate('shutter', 0.2)) return;
        this._n(0, 'highpass', 5200, 3000, 0.8, 0.3, 0.0005, 0.014, 0); this._n(0, 'bandpass', 1900, 900, 2.5, 0.25, 0.001, 0.03, 0); this._o(0, 'triangle', 240, 120, 0.12, 0.002, 0.04, 0);
        this._n(0.07, 'highpass', 4200, 2600, 0.8, 0.22, 0.0005, 0.018, 0); this._n(0.07, 'bandpass', 1300, 700, 2.5, 0.18, 0.001, 0.04, 0);
      },
      pinch(e) {        // the second fingertip lands on the other side of the bump
        if (!this._gate('pinch', 0.25)) return;
        const pan = this._panOf(e);
        this._n(0, 'lowpass', 1000, 300, 0.7, 0.1, 0.006, 0.06, pan); this._o(0, 'sine', 190, 105, 0.1, 0.006, 0.07, pan);
      },
      lurch(e) {        // a stuck plug / sac lets go and jumps forward
        if (!this._gate('lurch', 0.06)) return;
        const pan = this._panOf(e), a = clamp(0.5 + 0.5 * num(e.power, 1), 0.4, 1.3), j = jit(0.15), wet = e.kind === 'sac' || e.kind === 'pus';
        if (e.glug) {     // a steady hold draining in gulps: a round wet "glup" (falling sine bubble + one squelch), no rim tick
          this._o(0, 'sine', 240 * j, 95, 0.2 * a, 0.006, 0.11, pan);
          this._o(0.05, 'sine', 150 * j, 210, 0.07 * a, 0.01, 0.06, pan);
          this._squelch(0.01, 0.32 * a, 0.9, pan); if (this.t.ooze < 0.6) this.t.ooze = 0.6;
          return;
        }
        this._n(0, 'bandpass', 1100 * j, 600, 4, 0.26 * a, 0.0008, 0.03, pan);                        // rim tick
        this._n(0.004, 'bandpass', wet ? 900 : 1900, wet ? 1700 : 3000, 1.4, 0.16 * a, 0.012, 0.09, pan); // the slide
        this._o(0, 'triangle', 230 * j, 110, 0.16 * a, 0.002, 0.07, pan);
        if (wet) { this._squelch(0.02, 0.3 * a, 0.9, pan); this._squelch(0.07, 0.2 * a, 0.9, pan); if (this.t.ooze < 0.6) this.t.ooze = 0.6; }
        else if (this.t.worm < 0.9) this.t.worm = 0.9;
      },
      hair(e) {         // ingrown hair under tension; done = it slides free
        if (e.done) { if (this._gate('hairDone', 0.2)) { const pan = this._panOf(e); this._fm = 1.5; this.plop(0.5, pan); this._fm = 1; this._o(0.01, 'sine', 5150, 5150, 0.04, 0.0006, 0.12, pan); } this.t.hair = 0; return; }
        this._tgt('hair', clamp(num(e.tension, 0.3), 0, 1), e); this._panC('sq', e);
      },
      pain(e) { this._tgt('pain', clamp(num(e.value, num(e.amount, 0.5)), 0, 1), e); },
      warm(e) { this._tgt('steam', clamp(num(e.level, typeof e.heat === 'number' ? 0.45 + 0.5 * e.heat : 0.75), 0, 1), e); },
      soothe(e) {       // gel smeared on: slick, quiet
        this._tgt('wipe', 0.2, e); this._panC('wipe', e);
        if (this._gate('soothe', 0.16)) this._squelch(0, 0.09, 0.95, this._pan.wipe + rr(-0.15, 0.15));
      },
      toolAct(e) {      // per-frame tool report: only what has no event of its own
        const a = e.action;
        if (a === 'miss') { if (this._gate('miss', 0.15)) { const pan = this._panOf(e); this._n(0, 'highpass', 6000, 4200, 0.8, 0.07, 0.0004, 0.01, pan); this._o(0, 'sine', 5150, 5150, 0.03, 0.0006, 0.07, pan); } }
        else if (a === 'pull' && !e.done) { this._tgt('hair', clamp(num(e.tension, num(e.pressure, 0.3)), 0, 1), e); this._panC('sq', e); }
      },
      fx(e) {           // slow motion engages: the air drops out of the room
        if (e.kind !== 'slowmo' || !this._gate('slowmo', 0.5)) return;
        const a = clamp(num(e.power, 0.8), 0.2, 1);
        this._o(0, 'sine', 110, 46, 0.22 * a, 0.03, 0.55, 0); this._n(0, 'lowpass', 1800, 240, 0.7, 0.05 * a, 0.04, 0.5, 0);
      },
      strip(e) {        // pore strip. Phased (lay -> set -> peel -> done) or, without a phase, one instant peel
        const ph = e.phase;
        if (typeof ph === 'string') {
          const pan = this._panOf(e);
          if (ph === 'lay') { if (this._gate('stripLay', 0.2)) { this._n(0, 'bandpass', 1400, 700, 0.8, 0.08, 0.01, 0.1, pan); this._o(0, 'sine', 180, 110, 0.06, 0.006, 0.07, pan); this._stripN = 0; } }
          else if (ph === 'set') { if (this._gate('stripSet', 0.2)) { this._squelch(0, 0.16, 0.9, pan); this._squelch(0.07, 0.12, 0.9, pan); this._o(0.02, 'sine', 240, 420, 0.06, 0.01, 0.08, pan); } }
          else if (ph === 'peel') {
            const sp = num(e.speed, 0.6) / 1.5, c = num(e.count, 0);
            this._peelProg = clamp(num(e.progress, this._peelProg), 0, 1); this._pan.peel = pan;
            this._tgt('peel', clamp(sp, 0.05, 1.2));
            if (c > this._stripN) {                    // every plug that comes away with the strip: one tiny pop
              this._stripN = c;
              if (this._gate('thread', 0.02)) { const f = (1500 + 1900 * this._peelProg) * jit(0.12); this._n(0, 'bandpass', f, f * 0.6, 7, 0.13, 0.0006, 0.022, pan + rr(-0.2, 0.2)); this._o(0.002, 'sine', f * 0.34, f * 0.62, 0.05, 0.002, 0.035, pan); }
            }
          } else if (ph === 'done') { this.peelEnd(1, pan); this._stripN = 0; if (num(e.count, num(e.threads, 0)) >= 6) this._o(0.3, 'sine', 1568, 1568, 0.04 * this.vol.ui, 0.003, 0.5, 0.2); }
          return;
        }
        if (!this._gate('strip', 0.5)) return;
        const now = this.ctx.currentTime, n = clamp(Math.round(num(e.threads, num(e.n, 6))), 0, 14), pan = this._panOf(e);
        this._pan.peel = pan; this._holdV.peel = 0.95; this._holdT.peel = now + 0.42; this._peelEndAt = now + 0.42; this.t.peel = 0.5;
        for (let i = 0; i < n; i++) { const f = (1500 + 1900 * (i / Math.max(n - 1, 1))) * jit(0.1), w = 0.06 + 0.36 * (i + R() * 0.6) / n; this._n(w, 'bandpass', f, f * 0.6, 7, 0.12, 0.0006, 0.022, pan + rr(-0.2, 0.2)); this._o(w + 0.002, 'sine', f * 0.34, f * 0.62, 0.05, 0.002, 0.035, pan); }
      },
      chamber(e) {      // boss cyst: the next chamber comes up
        if (!this._gate('chamber', 0.3)) return;
        const pan = this._panOf(e), k = num(e.total, 0) > 0 ? clamp(num(e.index, 0) / e.total, 0, 1) : 0.5;
        this._o(0, 'sine', 120, 62, 0.3, 0.006, 0.3, pan); this._n(0.02, 'bandpass', 500, 900 + 500 * k, 2, 0.12, 0.06, 0.2, pan);
        this._o(0.1, 'triangle', 196 * (1 + 0.25 * k), 196 * (1 + 0.25 * k), 0.07, 0.01, 0.3, pan);
      },
      ripen(e) {        // warm compress did its job: one soft rising bloop
        if (!this._gate('ripen', 0.4)) return;
        const pan = this._panOf(e);
        this._o(0, 'sine', 330, 620, 0.14, 0.02, 0.14, pan); this._o(0.12, 'sine', 990, 990, 0.06, 0.004, 0.4, pan);
      },
      bounce(e) {       // milium pearl skittering on skin
        if (!this._gate('bounce', 0.025)) return;
        const pan = this._panOf(e), a = clamp(num(e.speed, 1) * 0.35, 0.08, 1), f = rr(1900, 2300) * (1 + 0.06 * num(e.n, 0));
        this._o(0, 'sine', f, f * 1.01, 0.12 * a, 0.0008, 0.05, pan); this._n(0, 'bandpass', 2600, 1500, 4, 0.1 * a, 0.0006, 0.012, pan);
      },
      perfect() {
        if (!this._gate('perfect', 0.15)) return;
        const f = 1046.5, w = this._wait || 0; this._o(w, 'sine', f, f, 0.12, 0.003, 0.35, -0.2); this._o(w + 0.06, 'sine', f * 1.5, f * 1.5, 0.1, 0.003, 0.45, 0.2); this._o(w + 0.12, 'sine', f * 2, f * 2, 0.08, 0.003, 0.7, 0);
        this._n(w + 0.12, 'highpass', 7000, 9500, 0.5, 0.03, 0.01, 0.3, 0);
      },
      levelStart() {    // a new client lies down: soft cloth + two warm notes
        if (!this._gate('levelStart', 0.5)) return;
        this._n(0, 'bandpass', 900, 2200, 0.7, 0.05, 0.08, 0.25, 0);
        this._o(0.05, 'sine', 392, 392, 0.07, 0.02, 0.5, -0.2); this._o(0.2, 'sine', 587.33, 587.33, 0.06, 0.02, 0.7, 0.2);
      },
      drain(e) {        // the last of it: three small sputtering bubbles
        if (!this._gate('drain', 0.15)) return;
        const pan = this._panOf(e);
        for (let i = 0; i < 3; i++) { const f = rr(380, 620) * (1 + i * 0.22); this._o(i * 0.055 + R() * 0.02, 'sine', f, f * 1.9, 0.07 - i * 0.012, 0.004, 0.045, pan); }
        this._n(0.02, 'bandpass', 1500, 600, 3, 0.07, 0.01, 0.12, pan);
      },
      levelComplete(e) {
        if (!this._gate('level', 0.6)) return;
        const stars = clamp(Math.round(num(e.stars, num(e.value, 3))), 1, 3), notes = [523.25, 659.26, 783.99, 1046.5, 1318.5];
        const n = 2 + stars;
        for (let i = 0; i < n; i++) {
          const f = notes[i], w = i * 0.085, pan = (i / (n - 1) - 0.5) * 0.7;
          this._o(w, 'sine', f, f, 0.16, 0.004, 0.9 + (i === n - 1 ? 0.7 : 0), pan);
          this._o(w, 'triangle', f * 2, f * 2, 0.045, 0.003, 0.4, -pan);
        }
        this._o(n * 0.085, 'sine', 261.63, 261.63, 0.12, 0.02, 1.4, 0);
        this._n(n * 0.085, 'highpass', 6500, 9000, 0.5, 0.035, 0.05, 0.7, 0);
        this._duck(0.5, 0.9);
      },
      reward() {
        if (!this._gate('reward', 0.1)) return;
        this._o(0, 'sine', 1318.5, 1318.5, 0.12, 0.002, 0.25, -0.1); this._o(0.07, 'sine', 1760, 1760, 0.12, 0.002, 0.5, 0.1);
        this._o(0.07, 'triangle', 3520, 3520, 0.03, 0.002, 0.3, 0);
      },
      star(e) {
        if (!this._gate('star', 0.08)) return;
        const i = clamp(Math.round(num(e.index, num(e.n, num(e.value, 1)))), 1, 5), f = 783.99 * Math.pow(2, PENT[(i - 1) % 5] / 12);
        this._o(0, 'sine', f, f, 0.15, 0.003, 0.5, 0); this._o(0, 'sine', f * 2.01, f * 2.01, 0.05, 0.002, 0.35, 0);
        this._n(0, 'highpass', 7000, 9000, 0.5, 0.04, 0.002, 0.12, 0);
      },
      tool() { this.H.ui.call(this, { kind: 'tool' }); },
      ui(e, type) {
        if (!this._gate('ui', 0.03)) return;
        const k = String(e.kind || e.type || e.id || e.name || e.action || (typeof type === 'string' && type.slice(0, 3) === 'ui.' ? type.slice(3) : 'tap'));
        if (/err|deny|locked|^no$|fail|bad/i.test(k)) { this._o(0, 'triangle', 196, 185, 0.1, 0.004, 0.09, 0); this._o(0.1, 'triangle', 174.6, 165, 0.1, 0.004, 0.14, 0); return; }
        if (/reward|coin|buy|unlock/i.test(k)) return this.H.reward.call(this, e);
        if (/star/i.test(k)) return this.H.star.call(this, e);
        if (/back|close|cancel/i.test(k)) { this._o(0, 'sine', 760, 520, 0.09, 0.003, 0.07, 0); this._n(0, 'bandpass', 1500, 900, 2, 0.05, 0.002, 0.05, 0); return; }
        if (/open|start|play|next|confirm|ok/i.test(k)) { this._o(0, 'sine', 620, 930, 0.1, 0.003, 0.08, 0); this._o(0.05, 'sine', 1240, 1240, 0.05, 0.003, 0.16, 0); this._n(0, 'bandpass', 2400, 3200, 2, 0.04, 0.002, 0.04, 0); return; }
        if (/toggle|switch|check/i.test(k)) { const up = e.on !== false && e.value !== false; this._o(0, 'sine', up ? 700 : 940, up ? 940 : 700, 0.09, 0.002, 0.06, 0); this._n(0, 'bandpass', 2600, 2000, 4, 0.06, 0.0008, 0.012, 0); return; }
        if (/tool|select|tab/i.test(k)) { this._n(0, 'bandpass', 2100, 1500, 3, 0.09, 0.0008, 0.016, 0); this._o(0, 'sine', 880, 1040, 0.07, 0.002, 0.05, 0); this._o(0.035, 'sine', 1320, 1320, 0.03, 0.002, 0.08, 0); return; }
        // default soft tap, like a fingernail on glass through a cotton pad
        this._n(0, 'bandpass', 2300 * jit(0.05), 1500, 3, 0.08, 0.0008, 0.012, 0);
        this._o(0, 'sine', 1040, 820, 0.06, 0.002, 0.035, 0);
      },
      tick(e) { if (typeof e.dt === 'number' && typeof e.pitch !== 'number') return; const g = num(e.gain, 0.5), p = num(e.pitch, 1); this.tick(1700 * p, 0.22 * g, 0.02, this._panOf(e)); },
      blip(e) { this.blip(num(e.freq, 600), num(e.gain, 0.08), this._panOf(e)); },
    };
  }

  // ------------------------------------------------------------------ one-shots (public, kept from the prototype API)
  /** one wet squelch grain: resonant noise burst with a pitch glide, often with a formant bubble */
  _squelch(when, level, visc, pan) {
    const V = visc, up = R() < 0.18;
    level *= 1.35 * this.wet;                            // mix pass: the wet grains carry the game
    const fc = clamp((1500 - 900 * V) * jit(1.0), 260, 3200);
    const dur = (0.03 + 0.06 * V) * rr(0.7, 1.6);
    this._n(when, 'bandpass', fc, fc * (up ? rr(1.3, 1.8) : rr(0.35, 0.7)), 2 + 6 * R(), level * rr(0.5, 1), 0.004 + 0.01 * V, dur, pan);
    if (R() < 0.5) { const f = rr(230, 800) * (1.3 - 0.5 * V); this._o(when + 0.006, 'sine', f, f * rr(1.4, 2.4), level * 0.42, 0.004, rr(0.025, 0.05), pan); }
    // sticky lip-smack right behind it: the close, mouth-like click that reads as "wet"
    if (level > 0.12 && R() < 0.3) this._n(when + dur * 0.6, 'bandpass', rr(2400, 4200), rr(1500, 2200), 6, level * 0.22, 0.0008, 0.012, pan);
  }
  pop(power = 1, pan = 0) {
    if (!this.ok() || !this._gate('pop', 0.05)) return;
    const P = clamp(num(power, 1), 0.2, 2.4), a = clamp(0.34 + 0.38 * P, 0.36, 1.25), j = jit(0.14), j2 = jit(0.14), W = this.wet;
    pan = num(pan, 0);
    this._n(0, 'highpass', 5200 * j, 2600, 0.8, 0.5 * a, 0.0004, 0.012, pan);                         // roof tearing: click
    this._n(0, 'lowpass', 6800 * j2, 700, 0.7, 0.6 * a, 0.001, 0.05 + 0.02 * P, pan);                 // skin snap
    this._o(0, 'sine', (185 * j) / (1 + 0.22 * P) + 30, 41, 0.78 * a, 0.003, 0.14 + 0.09 * P, pan);   // thump
    this._o(0, 'triangle', 340 * j2, 105, 0.3 * a, 0.002, 0.09 + 0.03 * P, pan);                      // body (audible on phone speakers)
    this._n(0.008, 'bandpass', 1950 * j, 300, 2.2, 0.62 * a * W, 0.012, 0.24 + 0.18 * P, pan);        // wet burst
    this._n(0.022, 'bandpass', 880 * j2, 210, 3.2, 0.42 * a * W, 0.02, 0.24 + 0.16 * P, pan);         // thick tail
    this._n(0.05, 'bandpass', 520 * j, 160, 2.6, 0.2 * a * W, 0.03, 0.26 + 0.2 * P, pan);             // gloop settling
    this._o(0.012, 'sine', 120, 58, 0.3 * a, 0.006, 0.12 + 0.06 * P, pan);                            // chest: felt on headphones
    this._n(0.004, 'highpass', 3200, 4600, 0.6, 0.12 * a, 0.004, 0.07, pan);                          // air
    this._o(0.03, 'sine', 470 * j, 1350 * j, 0.12 * a, 0.008, 0.055, pan);                            // bubble
    if (R() < 0.25) { const w = rr(0.028, 0.05); this._n(w, 'lowpass', 5200, 900, 0.7, 0.3 * a, 0.001, 0.035, pan); this._o(w, 'sine', 260 * j2, 80, 0.3 * a, 0.002, 0.08, pan); }
    const n = Math.round(5 + 5 * P), span = 0.26 + 0.26 * P;                                          // splatter tail
    for (let i = 0; i < n; i++) this._squelch(0.035 + Math.pow(R(), 1.4) * span, 0.42 * a * (1 - 0.5 * i / n), 0.65, pan + rr(-0.35, 0.35));
    if (P >= 0.8) this._duck(0.3, 0.25 + 0.2 * P);
    if (this.t.ooze < 1.1) this.t.ooze = 1.1;
  }
  /** blackhead plug starting to move: a dry, small 'tk' */
  softPop(power = 0.35, pan = 0) {
    if (!this.ok() || !this._gate('softpop', 0.05)) return;
    const j = jit(0.15), a = 0.8 * clamp(0.5 + power, 0.5, 1.2);
    this._n(0, 'bandpass', 1500 * j, 620, 4, 0.3 * a, 0.0008, 0.035, pan);
    this._n(0, 'highpass', 4200, 2800, 0.8, 0.12 * a, 0.0004, 0.01, pan);
    this._o(0, 'triangle', 260 * j, 120, 0.2 * a, 0.002, 0.06, pan);
  }
  plop(power = 0.6, pan = 0) {
    if (!this.ok() || !this._gate('plop', 0.05)) return;
    const j = jit(0.12), a = clamp(0.55 + 0.45 * num(power, 0.6), 0.4, 1.2);
    pan = num(pan, 0);
    this._o(0, 'sine', 520 * j, 125, 0.42 * a, 0.003, 0.1, pan);
    this._n(0, 'bandpass', 1000 * j, 380, 3, 0.2 * a, 0.003, 0.08, pan);
    this._o(0.045, 'sine', 300 * j, 760 * j, 0.14 * a, 0.006, 0.06, pan);                              // cavity "bloop" after the plug leaves
    this._n(0.05, 'bandpass', 620, 300, 2.5, 0.08 * a, 0.01, 0.1, pan);
  }
  tick(freq = 1800, peak = 0.1, dur = 0.018, pan = 0) { if (!this.ok()) return; this._n(0, 'bandpass', freq, freq * 0.7, 6, peak, 0.001, dur, num(pan, 0)); }
  blip(freq = 600, peak = 0.08, pan = 0) { if (!this.ok()) return; this._o(0, 'sine', freq, freq * 2.4, peak, 0.004, 0.045, num(pan, 0)); }
  splat(peak = 0.2, freq = 900, pan = 0) {
    if (!this.ok()) return;
    const j = jit(0.5); pan = num(pan, 0);
    this._n(0, 'bandpass', freq * 1.7 * j, freq * 0.4 * j, 1.6 + 2.5 * R(), peak, 0.002, 0.07 + 0.08 * R(), pan);
    if (peak > 0.12 && R() < 0.5) this._o(0.008, 'sine', 240 * j, 520 * j, peak * 0.3, 0.004, 0.04, pan);
  }
  chime() {
    if (!this.ok() || !this._gate('chime', 0.12)) return;
    const f = 659.26 * (R() < 0.5 ? 1 : 1.122);
    this._o(0, 'sine', f, f, 0.11, 0.004, 0.55, -0.15); this._o(0.06, 'sine', f * 1.5, f * 1.5, 0.08, 0.004, 0.8, 0.15);
    this._o(0.06, 'sine', f * 3.01, f * 3.01, 0.018, 0.003, 0.3, 0);
  }
  /** strip comes off: last rip, whoosh, skin snaps back */
  peelEnd(power = 1, pan = 0) {
    if (!this.ok() || !this._gate('peelEnd', 0.3)) return;
    const a = clamp(num(power, 1), 0.4, 1.4);
    pan = num(pan, 0) || this._pan.peel;
    this._n(0, 'bandpass', 1300, 5200, 0.9, 0.42 * a, 0.03, 0.12, pan);                               // accelerating tear
    this._n(0.10, 'highpass', 4800, 2400, 0.8, 0.46 * a, 0.0005, 0.02, pan);                          // snap
    this._n(0.10, 'lowpass', 4200, 500, 0.7, 0.38 * a, 0.001, 0.07, pan);
    this._o(0.10, 'sine', 230, 70, 0.36 * a, 0.003, 0.13, pan);                                       // skin springs back
    this._n(0.13, 'bandpass', 2600, 900, 0.7, 0.1 * a, 0.03, 0.3, pan);                               // strip flutter
    for (let i = 0; i < 6; i++) { const f = rr(1600, 3600); this._n(0.01 + R() * 0.1, 'bandpass', f, f * 0.6, 7, 0.2 * a, 0.0006, 0.02, pan + rr(-0.3, 0.3)); }
    this._duck(0.45, 0.3);
    this.t.peel = 0; this._holdT.peel = 0; this._peelProg = 0;
  }
  // compatibility with the prototype's helpers
  noise(type, f0, f1, q, peak, attack, decay) { if (this.ok()) this._n(0, type, f0, f1, q, peak, attack, decay, 0); }
  sine(f0, f1, peak, attack, decay, type = 'sine') { if (this.ok()) this._o(0, type, f0, f1, peak, attack, decay, 0); }

  /** let go of every continuous sound now (pause, app switch). One-shots that are already ringing finish naturally. */
  hush() {
    const t = this.t;
    for (const k in t) { t[k] = 0; this._holdT[k] = 0; this._holdV[k] = 0; }
    const c = this.ctx;
    if (!c || !this.ok()) return;
    try { this._last = Math.min(this._last, c.currentTime - 0.05); this._update(c.currentTime, 0.05); this._last = c.currentTime; } catch (err) { this.stats.errors++; }
  }

  // ------------------------------------------------------------------ per-frame
  update(dt) {
    const c = this.ctx, t = this.t;
    if (!c || !this.ok()) { const d = Math.exp(-num(dt, 0.016) * 9); t.strain *= d; t.tension *= d; t.ooze *= d; t.worm *= d; t.wipe *= d; t.peel *= d; t.steam *= d; t.pain *= d; t.hair *= d; return; }
    const now = c.currentTime;
    let adt = now - this._last;
    if (adt <= 0) return;                     // several sim sub-steps inside one audio quantum
    this._last = now; if (adt > 0.1) adt = 0.1;
    try { this._update(now, adt); } catch (err) { this.stats.errors++; }
  }
  _update(now, adt) {
    const t = this.t, b = this.b, hT = this._holdT, hV = this._holdV;
    for (const k in hT) if (hT[k] > now && hV[k] > t[k]) t[k] = hV[k];
    if (this._peelEndAt > 0 && now >= this._peelEndAt) { this._peelEndAt = 0; this.peelEnd(1, this._pan.peel); }

    // ---- slow motion: everything sinks in pitch and loses its top end
    let ts = this._ts;
    if (this._tsUntil < now) { const g = this._game || (typeof window !== 'undefined' && window.__game && window.__game.game) || null; ts = g && g.director && typeof g.director.timeScale === 'number' ? g.director.timeScale : 1; }
    // a hit-stop (timeScale ~0) is a held frame, not slow motion: the pop transient must stay crisp, so hold through it
    if (ts >= 0.08) this.rate += (clamp(ts, 0.25, 1) - this.rate) * (1 - Math.exp(-adt * 9));
    const pm = this.pitch = Math.pow(clamp(this.rate, 0.25, 1), 0.35);
    if (Math.abs(pm - this._pitchApplied) > 0.008) { this._pitchApplied = pm; this._set(this.Cslow, pm > 0.985 ? 20000 : 1500 + 16500 * pm * pm * pm, now, 0.03); }

    // ---- squeeze: stretch noise + stick-slip creaks + rising groan
    const s = Math.min(t.strain, 1.1), T = t.tension, k = 0.045;
    this._set(b.stretch.G, s * s * 0.7 + T * s * 0.3, now, k);
    this._set(b.stretch.Fq, (190 + 330 * s + 560 * T) * pm, now, k);
    this._set(b.stretch.Q, 3.5 + 6 * T, now, k);
    this._set(b.creak.G, s > 0.12 ? s * (0.35 + 0.9 * T) : 0, now, k);
    this._set(b.creak.Fq, (520 + 380 * s + 900 * T) * pm, now, k);
    this._set(b.creak.Q, 6 + 7 * T, now, k);
    this._set(b.creak.Rt, (0.45 + 0.9 * s + 2.4 * T * T) * pm, now, 0.08);     // click rate follows pressure
    const gr = b.groan;
    this._set(gr.G, T * s * 0.5, now, 0.06);
    this._set(gr.Fo, (46 + 22 * s + 66 * T) * pm, now, 0.07);
    this._set(gr.Lp, (130 + 560 * T) * pm, now, 0.07);
    const wob = 1 + 0.13 * T * Math.sin(this._padPhase * 2.9) * Math.sin(this._padPhase * 0.83 + 1);      // a held groan wanders, it never drones
    this._set(gr.Bp, (250 + 190 * s + 620 * T * T) * wob * pm, now, 0.07);
    this._set(gr.Q, 3 + 5 * T, now, 0.07);
    this._set(gr.Vib, 0.6 + 5 * T, now, 0.1);
    this._set(gr.Vr, 4.8 + 4 * T, now, 0.1);
    if (b.gSq.Pn) this._set(b.gSq.Pn, this._pan.sq, now, 0.08);
    // individual creaks: resonant little "eek"s that crowd together just before it gives
    if (s > 0.25) {
      this._cCreak -= adt * (1.2 + 5 * s + 26 * T * T) * pm;
      if (this._cCreak < 0) {
        this._cCreak += 0.35 - Math.log(1 - R() * 0.98);
        const f = (420 + 620 * R() + 1100 * T) * (0.8 + 0.4 * s);
        this._n(0, 'bandpass', f, f * rr(1.04, 1.3), 14 + 10 * R(), 0.03 + 0.07 * T, 0.004, 0.03 + 0.03 * R(), this._pan.sq + rr(-0.1, 0.1));
        if (T > 0.6 && R() < 0.4) this._n(rr(0.02, 0.05), 'bandpass', f * 1.5, f * 1.7, 18, 0.03 + 0.05 * T, 0.003, 0.02, this._pan.sq);
      }
    }

    // ---- haptic stand-in: no vibration motor (iPhone) -> soft low "thup" ticks under the thumb, a ratchet that
    // tightens with tension. Quiet enough to be felt through the speaker more than heard.
    if (this._noVibe && this.hap > 0.02 && s > 0.18) {
      this._cThup -= adt * (2.2 + 5 * s + 9 * T * T);
      if (this._cThup < 0) {
        this._cThup += 1;
        const a = (0.035 + 0.05 * s + 0.07 * T) * (0.4 + 0.9 * this.hap), f = 84 + 34 * T;
        this._o(0, 'sine', f, 44, a, 0.002, 0.045, this._pan.sq); this._n(0, 'lowpass', 420, 160, 0.7, a * 0.35, 0.002, 0.02, this._pan.sq);
      }
    } else if (s <= 0.18) this._cThup = 0.3;

    // ---- wet: wandering formant bed + granular squelch (density follows flow, grain shape follows viscosity)
    const F = Math.min(t.ooze, 1.3), V = this.visc;
    this._cWob -= adt;
    if (this._cWob < 0 && F > 0.01) {
      this._cWob = rr(0.04, 0.12);
      this._set(b.oozeA.Fq, (320 + R() * 900 * (0.5 + 0.5 * F)) * (1.25 - 0.5 * V) * pm, now, 0.03);
      this._set(b.oozeB.Fq, (1100 + R() * 1700) * (1.2 - 0.4 * V) * pm, now, 0.025);
    }
    const Wt = this.wet;
    this._set(b.oozeA.G, F > 0.01 ? Math.pow(F, 0.8) * 0.4 * Wt : 0, now, 0.03);
    this._set(b.oozeB.G, F > 0.01 ? F * 0.15 * (1.3 - V) * Wt : 0, now, 0.03);
    if (b.gFlow.Pn) this._set(b.gFlow.Pn, this._pan.flow, now, 0.08);
    if (F > 0.03) {
      this._cSq -= adt * (6 + 42 * F) * (1.3 - 0.55 * V) * pm * (this.asmr ? 1.2 : 1);
      let n = 0;
      while (this._cSq < 0 && n++ < 3) {
        this._cSq += -Math.log(1 - R() * 0.97);
        this._squelch(R() * 0.02, 0.06 + 0.17 * Math.min(F, 1), V, this._pan.flow + rr(-0.18, 0.18));
        // nearly empty: air gets in, the last drops sputter and bubble
        if (this.left < 0.3 && R() < 0.5 - this.left) { const f = rr(420, 1100); this._o(R() * 0.03, 'sine', f, f * rr(1.6, 2.6), 0.05 + 0.08 * F, 0.003, rr(0.02, 0.04), this._pan.flow + rr(-0.2, 0.2)); }
      }
      this._cGlug -= adt * (0.6 + 3 * F) * V;
      if (this._cGlug < 0) { this._cGlug = rr(0.6, 1.6); const f = rr(150, 240); this._o(0, 'sine', f * 1.5, f, 0.04 + 0.06 * F, 0.008, 0.06, this._pan.flow); }
    } else if (this._cSq < 0) this._cSq = R();

    // ---- worm: dry waxy friction, squeak, grit, stick-slip ticks
    const w = t.worm;
    // stick-slip: the plug grabs the pore wall, lets go, grabs again; faster when it moves faster
    let flick = 0;
    if (w > 0.02) {
      this._wormPh += adt * (5 + 13 * w) * pm * (0.6 + 0.8 * R());
      if (this._wormPh >= 1) {                                                   // slip: a dry waxy tick
        this._wormPh -= Math.floor(this._wormPh);
        const f = rr(850, 1900); this._n(0, 'bandpass', f, f * 0.75, 5 + 4 * R(), 0.04 + 0.07 * w, 0.0008, 0.014 + 0.012 * R(), this._pan.worm + rr(-0.08, 0.08));
      }
      flick = (this._wormPh < 0.6 ? 0.55 + 0.9 * R() : 0.18);
    }
    this._set(b.wormN.G, w * 0.26 * flick, now, 0.018);
    this._set(b.wormN.Fq, (1500 + 2100 * w) * pm, now, 0.05);
    this._set(b.wormS.G, w > 0.02 ? w * 1.4 * flick * (R() < 0.3 ? 1 : 0.25) : 0, now, 0.03);
    this._set(b.wormS.Fq, (2700 + 900 * w + 300 * R()) * pm, now, 0.06);
    this._set(b.wormC.G, w > 0.02 ? 0.35 + 0.6 * w : 0, now, 0.03);
    this._set(b.wormC.Rt, (0.5 + 2.2 * w) * pm, now, 0.06);
    if (b.gWorm.Pn) this._set(b.gWorm.Pn, this._pan.worm, now, 0.08);

    // ---- wipe: cloth swish following the hand
    const wp = t.wipe;
    this._set(b.wipe.G, wp * 0.085, now, 0.04);
    this._set(b.wipe.Fq, (900 + 2600 * wp) * pm, now, 0.05);
    this._set(b.wipeLo.G, wp * 0.035, now, 0.05);
    if (b.gWipe.Pn) this._set(b.gWipe.Pn, this._pan.wipe, now, 0.06);

    // ---- pore strip: velcro. Crackle rate, brightness and level all ride on peel speed.
    const p = Math.min(t.peel, 1.2), pp = this._peelProg;
    const on = p > 0.02;
    this._set(b.peelC.G, on ? 1.25 * Math.pow(p, 0.7) : 0, now, 0.02);
    this._set(b.peelC.Rt, (0.55 + 1.5 * p) * pm, now, 0.04);
    this._set(b.peelC.Fq, (2100 + 1500 * p) * pm, now, 0.05);
    this._set(b.peelP.G, on ? 0.3 * p : 0, now, 0.02);
    this._set(b.peelP.Rt, (0.45 + 1.3 * p) * pm, now, 0.04);
    this._set(b.peelP.Fq, (2700 + 1500 * p + 600 * pp) * pm, now, 0.05);
    this._set(b.peelN.G, on ? 0.09 * p * (0.6 + 0.8 * R()) : 0, now, 0.03);
    this._set(b.peelN.Fq, (1800 + 2600 * p + 700 * pp) * pm, now, 0.05);
    this._set(b.peelT.G, on ? 0.5 + 0.5 * p : 0, now, 0.03);
    this._set(b.peelT.Rt, (0.7 + 2.4 * p) * pm, now, 0.05);
    this._set(b.peelT.Fq, (800 + 500 * p + 300 * pp) * pm, now, 0.05);
    if (b.gPeel.Pn) this._set(b.gPeel.Pn, this._pan.peel, now, 0.08);
    if (on) {
      this._cPeel -= adt * (5 + 30 * p) * pm;
      let n = 0;
      while (this._cPeel < 0 && n++ < 2) {                                      // bigger rips riding on the crackle
        this._cPeel += -Math.log(1 - R() * 0.97);
        const f = rr(900, 2600) * (0.8 + 0.5 * p);
        this._n(R() * 0.015, 'bandpass', f, f * rr(1.2, 2.0), 1.5 + 3 * R(), 0.07 + 0.16 * p * R(), 0.002, 0.02 + 0.03 * R(), this._pan.peel + rr(-0.25, 0.25));
        if (R() < 0.12) this._o(0, 'triangle', rr(180, 320), 120, 0.05 + 0.05 * p, 0.002, 0.04, this._pan.peel);   // skin tugging
      }
      this._peelLive = true;
    } else if (this._peelLive) { this._peelLive = false; this._cPeel = 0.3; }

    // ---- pain and hair tension
    const pn = t.pain, hr = t.hair;
    if (pn > 0.12) {                                                              // a soft heartbeat that quickens with the pain
      this._cBeat -= adt * (1.1 + 0.9 * pn);
      if (this._cBeat < 0) { this._cBeat += 1; const a = 0.05 + 0.09 * pn; this._o(0, 'sine', 210, 105, a, 0.008, 0.11, 0); this._o(0.2, 'sine', 180, 95, a * 0.7, 0.008, 0.12, 0); }
    } else this._cBeat = 0;
    this._set(b.hair.G, hr > 0.03 ? hr * hr * 0.05 * (0.6 + 0.4 * R()) : 0, now, 0.03);
    this._set(b.hair.Fo, (620 + 1100 * hr + 40 * R()) * pm, now, 0.05);
    if (hr > 0.35 && R() < adt * (2 + 14 * hr)) { const f = rr(1800, 3200); this._n(0, 'bandpass', f, f * 1.2, 12, 0.03 + 0.05 * hr, 0.002, 0.02, this._pan.sq); }

    // ---- steam
    const st = t.steam;
    this._padPhase += adt;
    const fl = 0.82 + 0.18 * Math.sin(this._padPhase * 7.3) * Math.sin(this._padPhase * 1.9);
    this._set(b.steam.G, st * 0.045 * fl, now, 0.08);
    this._set(b.steamLo.G, st * 0.02, now, 0.15);
    this._set(b.steam.Fq, (3400 + 1200 * st) * pm, now, 0.1);
    if (st > 0.1) {
      this._cSteam -= adt * (1.5 + 3 * st);
      if (this._cSteam < 0) { this._cSteam = rr(0.4, 1.6); const f = rr(260, 520); this._o(0, 'sine', f, f * rr(1.5, 2.2), 0.03 + 0.03 * st, 0.006, 0.05, rr(-0.5, 0.5)); if (R() < 0.4) this._n(0, 'highpass', 5000, 7000, 0.5, 0.03, 0.02, 0.15, rr(-0.5, 0.5)); }
    }

    // ---- music ("spa"): short phrases of plucked notes, then real silence
    if (this.musicOn && !this.asmr && this.vol.music > 0.001) {
      this._noteT -= adt;
      if (this._noteT < 0) {
        if (this._noteN <= 0) this._noteN = 3 + ((R() * 4) | 0);
        const first = !this._phrase; this._phrase = true;
        const step = 1 + ((R() * 2) | 0), up = R() < (this._noteI > 5 ? 0.3 : this._noteI < 3 ? 0.7 : 0.5);
        this._noteI = clamp(this._noteI + (up ? step : -step), 0, NOTES.length - 1);
        this._note(NOTES[this._noteI], rr(0.13, 0.19), rr(0.5, 0.75), rr(-0.35, 0.35), 0);
        if (first) this._note(ROOTS[(R() * ROOTS.length) | 0], 0.13, 0.9, 0, 0.01);
        this._noteN--;
        if (this._noteN <= 0) { this._noteT = rr(4.5, 8); this._phrase = false; } else this._noteT = rr(0.9, 1.9);
      }
    }
    // ---- ambience: now and then a single drop of water in a quiet tiled room
    if (this.ambienceOn && this.vol.ambience > 0.001) {
      this._dropT -= adt;
      if (this._dropT < 0) {
        this._dropT = rr(7, 16);
        const v = this.dropV, t0 = now + 0.01, f = rr(620, 980);
        v.o.frequency.cancelScheduledValues(t0); v.o.frequency.setValueAtTime(f, t0); v.o.frequency.exponentialRampToValueAtTime(f * 1.7, t0 + 0.06);
        v.g.gain.cancelScheduledValues(t0); v.g.gain.setTargetAtTime(0.045, t0, 0.003); v.g.gain.setTargetAtTime(0, t0 + 0.012, 0.022);
        if (this._hasPan) v.p.pan.setValueAtTime(rr(-0.7, 0.7), t0);
      }
    }

    // ---- targets fall away unless the simulation keeps refreshing them
    const d = Math.exp(-adt * 9), d2 = Math.exp(-adt * 6);
    t.strain *= d; t.tension *= d; t.ooze *= d2; t.worm *= d; t.wipe *= d; t.peel *= Math.exp(-adt * 12); t.steam *= Math.exp(-adt * 2.5); t.pain *= d2; t.hair *= d;
  }
}
