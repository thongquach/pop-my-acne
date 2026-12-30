// NẶN ĐÃ — bootstrap, game loop and level lifecycle (title -> client intro -> play -> result).
//
// The shell owns no simulation: it wires renderer / lesions / tools / fx / audio together through the bus and
// feature-detects everything optional (see game/compat.js), so it keeps running while those modules evolve.
//
// Bus events emitted by the shell (new):
//   'tick'            { dt }                         once per fixed simulation step (for modules that need a clock)
//   'toolChange'      { id, prev }                   active tool changed (ids: fingers, extractor, lancet, tweezers, wipe, compress, strip, gel)
//   'level:start'     { spec, session, restored }    a client lies down      'level:complete' { spec }   every required lesion is done
//   'level:end'       { spec, result }               result card is shown    'levelComplete'  { stars }  (same moment, audio jingle name)
//   'settings'        { ...save.settings }           any setting changed     'mode' { mode: 'title'|'intro'|'play'|'result' }
//   'ui'              'tap'|'open'|'close'|'error'|'reward'|'star'|'tool'     plain-string payload understood by audio.js
//   plus 'score' / 'combo' / 'volume' / 'record' from game/score.js, 'achievement' { id, title, coins } from game/achieve.js
//   'asmr' { on }     ASMR mode toggled (no HUD, wetter mix, slow camera drift)      'shutter' {}   a photo was taken
//   'settings' also carries { goreLevel 0..1, hapticsLevel 0..1, lefty }; the live gore flags are CONFIG.gore (config.js GORE)
import { CONFIG, GORE, makeRng, clamp, damp } from './config.js';
import { bus } from './bus.js';
import * as Deform from './deform.js';
import { Renderer } from './renderer.js';
import { StrandSystem } from './strands.js';
import { Fluid } from './fluid.js';
import * as Lesions from './lesions/index.js';
import * as Tools from './tools.js';
import { Input } from './input.js';
import { Director } from './fx.js';
import { AudioEngine } from './audio.js';
import { Hud } from './hud.js';
import { loadSave, storeSave, loadSession, storeSession, defaultSave, sanitizeSession, validSession } from './game/save.js';
import { TOOLS, TOOL_ALIAS, UPGRADES, GLOVES, LIGHTS, LESIONS, PHOTO_LINES, todayKey, fmtMl, fmtInt } from './game/data.js';
import { checkAchievements, liveStreak } from './game/achieve.js';
import { campaignSpec, dailySpec, zenSpec, buildLevel, frameLesions } from './game/levels.js';
import { Scorer, newSession } from './game/score.js';
import { Tutorial } from './game/tutorial.js';
import * as C from './game/compat.js';
import { initAdmin } from './admin.js';

const canvas = document.getElementById('view');
const STEP = 1 / 60;

function fatal(title, detail) {
  const m = document.getElementById('fatal');
  m.innerHTML = `<div><h2>${title}</h2><p>${detail}</p><button type="button">Thử lại</button></div>`;
  const rb = m.querySelector('button'); if (rb) rb.addEventListener('click', () => { try { location.reload(); } catch (_) { /* sandboxed */ } });
  m.hidden = false;
  const l = document.getElementById('loading'); if (l) l.hidden = true;
  window.__bootFailed = true;
}
function hasWebGL2() {
  try { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); } catch (_) { return false; }
}

function start(hot) {
  hot = hot && typeof hot === 'object' ? hot : {};
  if (!hasWebGL2()) {
    fatal('Thiết bị chưa hỗ trợ', 'Nặn Đã cần WebGL2 để dựng làn da 3D. Bạn thử mở bằng Chrome, Safari hoặc Firefox bản mới, hoặc bật tăng tốc phần cứng trong cài đặt trình duyệt nhé.');
    return;
  }
  // let the loading screen paint before the (synchronous) shader compile + texture bake
  requestAnimationFrame(() => setTimeout(() => {
    try { boot(hot); } catch (err) {
      console.warn(err);
      fatal('Không khởi động được', 'Trình duyệt này không dựng được đồ hoạ của trò chơi (cần WebGL2 với float render target). Bạn thử tải lại trang hoặc dùng trình duyệt khác nhé.');
    }
  }, 30));
}

function boot(hot) {
  const rng = makeRng(CONFIG.seed);
  const save = loadSave(hot);
  if (!save.t) { try { save.settings.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { /* default stays */ } }
  const game = { bus, rng, lesions: [], time: 0, dt: STEP, ready: false, save, session: null, spec: null, state: 'boot', playing: false, paused: false, mods: {}, shots: new Map(), asmr: false, before: '', after: '' };
  game.deform = new Deform.DeformField();
  game.renderer = new Renderer(canvas, game.deform, makeRng(CONFIG.seed + 101));
  const R = game.renderer;
  game.strands = new StrandSystem(R);
  game.fluid = new Fluid(R, game.deform, bus);
  game.director = new Director(game);
  game.audio = new AudioEngine(bus);
  C.call(game.audio, 'attach', game);
  const ctx = game.ctx = { deform: game.deform, fluid: game.fluid, strands: game.strands, bus, rng, renderer: R, game };

  // ---- tools
  const { map: tools, real: realTools } = C.collectTools(game, Tools);
  game.tools = tools; game.realTools = realTools;
  game.toolList = [...new Set(Object.values(tools))];
  game.tool = tools.fingers; game.toolId = 'fingers';
  game.toolAvailable = (id) => !!tools[id] && (save.owned.tools.includes(id) || !!game.session?.borrowed.includes(id));
  game.setTool = (raw, quiet) => {
    const id = TOOL_ALIAS[raw] || raw;
    if (!tools[id]) return false;
    if (!game.toolAvailable(id)) { game.hud.toast(`Chưa có ${TOOLS[id].name.toLowerCase()}. Ghé cửa hàng nhé!`, 'bad'); ui('error'); return false; }
    if (id === game.toolId) return true;
    const prev = game.toolId;
    // the cotton pad with nothing left to squeeze: show the whole mess (a one-finger drag wipes, it cannot pan there)
    if (id === 'wipe' && game.playing && !quiet && game.lesions.length && !game.lesions.some(l => !l.cleared)) { try { game.act.overview('quiet'); } catch (_) { /* camera stays */ } }
    try { game.input.cancelAll(); } catch (_) { /* nothing held */ }
    C.call(game.tool, 'cancel');
    game.tool = tools[id]; game.toolId = id;
    C.applyImplement(game, id);
    bus.emit('toolChange', { id, prev });
    if (!quiet) ui('tool');
    fieldNeeded = true;
    return true;
  };
  game.cleanAll = () => {
    const n = game.fluid.wipeAll() + game.strands.wipeAll();
    game.director.wipeLens?.();
    bus.emit('wipe', { x: 0, y: 0, speed: 8, removed: n });
  };

  game.input = new Input(game, canvas);
  game.input.onFirstGesture = () => C.unlockAudio(game);
  game.scorer = new Scorer(game);
  game.tutorial = new Tutorial(game);
  C.wrapFluid(game, (o) => game.scorer.onEmit(o));
  game.persist = () => storeSave(save);
  const ui = (name) => { if ((save.settings.ui ?? 1) > 0.01) bus.emit('ui', name); if (typeof game.audio.play !== 'function') C.sfx(game, 'ui.' + name); };

  // ---------------------------------------------------------------- settings / look
  function applySettings(first) {
    const st = save.settings;
    st.haptics = st.hapticsLevel > 0.02; st.gore = st.goreLevel < 0.25 ? 'mild' : st.goreLevel > 0.75 ? 'max' : 'normal';
    C.applyVolumes(game, st); C.applyHaptics(game, st.hapticsLevel); C.applyMotion(game, st.reduceMotion); C.applyGore(game, st.goreLevel);
    C.call(game.audio, 'setHaptics', st.hapticsLevel);
    document.body.classList.toggle('reduce-motion', !!st.reduceMotion);
    document.body.classList.toggle('lefty', !!st.lefty);
    const q = first && CONFIG.quality !== 'auto' ? CONFIG.quality : st.quality;
    if (q !== game.quality) { C.applyQuality(game, q); fieldNeeded = true; }
    game.mods.steady = save.upg.steady || 0; game.mods.wipe = save.upg.wipe || 0;
    const w = tools.wipe;
    if (w) { if (w._baseRadius == null && typeof w.radius === 'number') w._baseRadius = w.radius; if (!C.call(w, 'setSize', 1 + 0.25 * game.mods.wipe) && w._baseRadius != null) w.radius = w._baseRadius * (1 + 0.25 * game.mods.wipe); }
    if (!first) bus.emit('settings', { ...st });
  }
  function applyLook() { C.applyLight(game, save.equip.light); C.applyGlove(game, save.equip.glove); fieldNeeded = true; needDraw = true; }

  // ---------------------------------------------------------------- level lifecycle
  let fieldNeeded = true, needDraw = true, allDoneSeen = false, zenT = 0, shotJob = null, titleCam = null, titleT = 0;
  let doneToastAt = -1, baCam = null, photoJob = false, photoBusy = false, photoData = null, photoLine = 0;
  const dot = document.getElementById('asmrDot');
  const setState = (s) => {
    if (s !== 'play') { if (game.asmr) setAsmr(false); stopPhoto(); C.call(game.audio, 'hush'); }      // nothing drones or lingers under a menu
    game.state = s; game.playing = s === 'play'; bus.emit('mode', { mode: s });
  };
  const specFor = (s) => s.mode === 'daily' ? dailySpec(s.date || todayKey()) : s.mode === 'zen' ? zenSpec(s.seed, save.owned.tools) : campaignSpec(s.n);

  function loadSpec(spec, restore) {
    game.tutorial.stop();
    C.clearScene(game);
    C.applySkin(game, spec);
    const built = buildLevel(ctx, spec, { Lesions, Prim: Deform.Prim, maxPrims: Deform.MAX_PRIMS });
    for (const l of built.lesions) game.lesions.push(l);
    game.spec = spec; game.builtVia = built.via;
    game.session = restore ? { ...sanitizeSession(restore, newSession(spec), Object.keys(tools)), mode: spec.mode, n: spec.n, seed: spec.seed } : newSession(spec);
    game.scorer.reset(); game.shots.clear(); shotJob = null; allDoneSeen = false; zenT = 0; doneToastAt = -1; baCam = null; game.before = ''; game.after = '';
    game.hud?.clearToasts(); if (dot) dot.classList.remove('done');
    if (restore) {
      game.session.cleared = game.session.cleared.filter(id => game.lesions.some(l => l.id === id));       // (ids this client does not have)
      for (const l of game.lesions) if (game.session.cleared.includes(l.id)) C.retire(game, l);
      allDoneSeen = game.scorer.progress().allDone;
    }
    const rc = restore && restore.cam, camOk = rc && typeof rc === 'object' && [rc.x, rc.y, rc.dist].every(v => typeof v === 'number' && isFinite(v)) && rc.dist > 0;
    const cam = camOk ? rc : frameLesions(R, game.lesions);
    R.cam.x = cam.x; R.cam.y = cam.y; R.cam.dist = cam.dist; R.clampCam();
    game.overviewDist = frameLesions(R, game.lesions).dist;
    titleCam = { x: R.cam.x, y: R.cam.y, dist: R.cam.dist };
    if (!game.toolAvailable(game.toolId)) game.setTool('fingers', true);
    fieldNeeded = true; needDraw = true;
    game.hud?.refresh();
  }
  function showTitle() {
    game.resumable = !!stored && stored.mode === 'campaign' && stored.n === save.level;
    game.zenResumable = !!stored && stored.mode === 'zen';
    const spec = campaignSpec(save.level);
    if (!game.spec || game.spec.mode !== 'campaign' || game.spec.n !== spec.n || game.session.pops || game.session.ml > 0) loadSpec(spec);
    game.session.borrowed = [];
    // "Đang làm dở": the card lists what is still LEFT of that client, not the whole job
    game.resumeCounts = null;
    try { if (game.resumable && Array.isArray(stored.cleared)) { const c = {}; let n = 0; for (const l of game.lesions) if (!stored.cleared.includes(l.id) && l.type) { c[l.type] = (c[l.type] || 0) + 1; n++; } if (n) game.resumeCounts = c; } } catch (_) { game.resumeCounts = null; }
    resetHands();
    setState('title');
    game.hud.closeAll(); game.hud.setMode('title');
    game.paused = false;
    // the skin sits a little further back behind the title
    titleCam = frameLesions(R, game.lesions); titleCam.dist = clamp(titleCam.dist * 1.25, R.minDist, R.maxDist); titleT = 0;
    Object.assign(R.cam, titleCam); R.clampCam(); fieldNeeded = true;
    if (CONFIG.manual && game.ready) { try { draw(); } catch (_) { /* next advance draws */ } }
  }
  /** nothing of the last squeeze stays behind a menu: tools let go, the drawn fingers gone, no camera move in flight */
  function resetHands() {
    try { game.input.cancelAll(); } catch (_) { /* nothing held */ }
    for (const t of game._toolReset || game.toolList || []) {
      try { if (t.cancel) t.cancel(); if (t.reset) t.reset(); if (typeof t.alpha === 'number') t.alpha = 0; for (const m of t.meshes || []) m.visible = false; if (t.mesh && t.mesh.isObject3D) t.mesh.visible = false; } catch (_) { /* tool had nothing */ }
    }
    try { const P = game.deform.pads; P.active = false; P._owner = null; P.visual = undefined; P.depth = 0; P.flush = 0; if (R.implement) R.implement.alpha = 0; } catch (_) { /* no pads */ }
    const d = game.director; if (d) { d.bcam = null; d.frame = null; d.home = null; d.goal = null; d.held = null; d.homeT = 0; }
    needDraw = true;
  }
  function openIntro(spec) {
    const same = game.spec && game.spec.mode === spec.mode && game.spec.seed === spec.seed && !game.session.pops && !(game.session.ml > 0);
    if (!same) loadSpec(spec);
    resetHands();
    const cam = frameLesions(R, game.lesions); Object.assign(R.cam, cam); R.clampCam(); fieldNeeded = true;
    setState('intro');
    game.hud.setMode('intro');
    game.hud.closeAll(); game.hud.openSheet('intro', { spec: game.spec });
    game.paused = true; needDraw = true;
    if (CONFIG.manual && game.ready) { try { draw(); } catch (_) { /* next advance draws */ } }
  }
  function begin(restored) {
    const spec = game.spec, s = game.session;
    if (!restored) s.borrowed = spec.needs.filter(id => tools[id] && !save.owned.tools.includes(id));
    game.hud.closeAll();
    setState('play'); game.paused = false;
    game.hud.setMode('play'); game.hud.refresh();
    // a new client always starts with the fingers (the last one ended with the cotton pad: the first press wiped instead of squeezing)
    if (!restored || !game.toolAvailable(game.toolId)) game.setTool('fingers', true);
    C.applyImplement(game, game.toolId);
    const label = spec.mode === 'zen' ? 'Zen · cứ thong thả' : spec.mode === 'daily' ? 'Khách hôm nay' : `Khách số ${spec.n}`;
    // the very first client has the coach instead of a name card: nothing may sit on the skin while the hand points at it
    const teach = spec.tutorial && !save.tutorial.done && spec.mode === 'campaign';
    if (!teach) game.hud.banner(`<small>${label} · ${spec.zoneName}</small><b>${spec.client.name}</b><em>“${spec.client.quote}”</em>`, restored ? 1800 : 3400);
    if (teach) game.tutorial.start(!!restored);
    // "before" picture for the result card (a resumed client has none: the block is simply left out)
    if (!restored && spec.mode !== 'zen') game.before = captureOverview();
    bus.emit('level:start', { spec, session: s, restored: !!restored });
    stored = null; saveSession();
    last = performance.now(); acc = 0;
  }
  function commitSession() {
    const s = game.session; if (!s) return;
    const banked = s.mlBanked || 0;
    save.book.records.ml += Math.max(0, s.ml - banked); s.mlBanked = s.ml;
    if (s.mode === 'zen') { save.zen.pops += s.pops - (s.popsBanked || 0); s.popsBanked = s.pops; save.zen.ml = save.book.records.ml; }
    game.scorer.records(s);
  }
  function finish() {
    if (game.state !== 'play') return;
    const spec = game.spec, s = game.session;
    game.tutorial.stop();
    if (spec.tutorial && game.scorer.progress().allDone) save.tutorial.done = true;
    commitSession();
    const res = game.scorer.result(spec);
    let streakInfo = null;
    if (spec.mode === 'campaign' && res.stars > 0) {
      // beating your own best score for this client is a record too (only on a replay: the first visit has nothing to beat)
      const prevBest = save.best[spec.n] || 0;
      if (prevBest > 0 && res.score > prevBest) res.records.unshift({ id: 'score', value: res.score, label: 'Điểm cao nhất ca này', prev: prevBest });
      if ((save.stars[spec.n] || 0) > 0 && res.stars > save.stars[spec.n]) res.records.unshift({ id: 'stars', value: res.stars, label: 'Số sao cao nhất ca này' });
      save.stars[spec.n] = Math.max(save.stars[spec.n] || 0, res.stars);
      save.best[spec.n] = Math.max(save.best[spec.n] || 0, res.score);
      if (spec.n >= save.level) save.level = spec.n + 1;
    } else if (spec.mode === 'daily' && !res.idle) {
      const y = new Date(); y.setDate(y.getDate() - 1);
      const again = save.daily.date === spec.date;
      const streak = save.daily.date === todayKey(y) ? save.daily.streak + 1 : again ? Math.max(1, save.daily.streak) : 1;
      // keeping the streak pays: +5 coins per day in a row (up to +25), once a day
      const bonus = again ? 0 : Math.min(25, 5 * streak);
      res.coins += bonus;
      save.daily = { date: spec.date, stars: Math.max(again ? save.daily.stars : 0, res.stars), streak };
      save.book.records.streak = Math.max(save.book.records.streak || 0, streak);
      streakInfo = { days: streak, bonus };
    }
    save.coins += res.coins;
    if (res.gentle && !res.idle && spec.mode !== 'zen') save.book.records.gentle = (save.book.records.gentle || 0) + 1;
    game.persist(); stored = null; storeSession(null);
    try { game.input.cancelAll(); } catch (_) { /* nothing held */ }
    // "after" picture from the same spot as the "before" one, then the camera stays on the whole patch behind the card
    game.after = game.before && !res.idle ? captureOverview() : '';
    setState('result'); game.paused = true; needDraw = true;
    game.hud.setMode('result');
    const best = s.biggest && game.shots.get(s.biggest.id), any = [...game.shots.values()].pop();
    game.hud.openSheet('result', { res, spec, shot: best || any || '', before: game.after ? game.before : '', after: game.after, streak: streakInfo });
    checkAchievements(game);
    countUp();
    bus.emit('level:end', { spec, result: res });
    bus.emit('levelComplete', { stars: res.stars });
    return res;
  }
  /** result card reveal: stars pop one by one (each with its chime), "% sạch", score and pay count up, new records
   *  land last with a reward chime. All of it is over in ~1.5 s and never blocks the buttons ("Khách tiếp theo" works at once). */
  let revealTimers = [];
  function countUp(instant) {
    for (const t of revealTimers) clearTimeout(t); revealTimers = [];
    const card = document.querySelector('#sheetCard'); if (!card || !card.querySelector('[data-count]')) return;
    const fmt = (el, v) => (el.dataset.fmt === 'int' ? fmtInt(v) : String(Math.round(v)));
    const els = [...card.querySelectorAll('[data-count]')];
    if (instant || save.settings.reduceMotion || (CONFIG.manual && !window.__revealAnim)) { for (const el of els) el.textContent = fmt(el, +el.dataset.count); return; }
    card.classList.add('reveal');
    const t0 = performance.now();
    const later = (ms, fn) => revealTimers.push(setTimeout(() => { if (card.isConnected && game.hud.sheetName === 'result') fn(); }, ms));
    const tick = (now) => {
      let busy = false;
      for (const el of els) {
        const d = +el.dataset.delay || 0, dur = +el.dataset.dur || 900, k = clamp((now - t0 - d) / dur, 0, 1), to = +el.dataset.count;
        el.textContent = fmt(el, to * (1 - Math.pow(1 - k, 3)));
        if (k < 1) busy = true; else if (!el.dataset.done) { el.dataset.done = '1'; el.classList.add('landed'); }
      }
      if (busy && card.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // (same beats as the CSS: .stars.big i.on pops at .25 s + i * .28 s)
    const stars = card.querySelectorAll('.result .stars.big i.on').length;
    for (let i = 0; i < stars; i++) later(300 + 280 * i, () => { bus.emit('star', { index: i + 1 }); if (i === stars - 1 && stars === 3) C.call(game.director, 'vibrate', [18, 30, 40]); });
    if (card.querySelector('.payout')) later(760, () => ui('reward'));
    if (card.querySelector('.records li')) later(1250, () => { bus.emit('record', { id: 'result', value: 1 }); C.call(game.director, 'vibrate', [25, 40, 25, 40, 90]); });
  }
  function freshSkin() {
    commitSession(); game.persist();
    const keep = game.session;
    game.hud.veil(true);
    setTimeout(() => {
      loadSpec(zenSpec((Math.random() * 1e9) | 0, save.owned.tools));
      Object.assign(game.session, { pops: keep.pops, popsBanked: keep.pops, ml: keep.ml, mlBanked: keep.ml, score: keep.score, bestCombo: keep.bestCombo, elapsed: keep.elapsed });
      begin(true); game.setTool('fingers', true); game.hud.veil(false);
    }, CONFIG.manual ? 0 : 280);
  }
  // zen: healed spots are recycled into new blemishes somewhere else, forever
  function zenTick(h) {
    zenT += h; if (zenT < 4) return; zenT = 0;
    const open = game.lesions.filter(l => !l.cleared).length;
    const old = game.lesions.find(l => l.cleared && l._prims && game.time - (l._clearedAt ?? game.time) > 16);
    if (open === 0 && !old && game.lesions.length && game.lesions.every(l => game.time - (l._clearedAt ?? game.time) > 5)) { freshSkin(); return; }
    if (open >= 7 || !old) return;
    C.removeLesion(game, old);
    const srng = makeRng((game.session.seed + game.session.pops * 977 + (game.time * 10 | 0)) >>> 0);
    const have = Lesions.lesionTypes(), pool = ['whitehead', 'whitehead', 'blackhead', 'blackhead', 'pustule', 'milium', 'winer'].filter(t => have.includes(t) && (t !== 'milium' || save.owned.tools.includes('lancet')));
    const type = srng.pick(pool.length ? pool : have), foot = LESIONS[type]?.foot || 0.7, w = R.win;
    for (let i = 0; i < 80; i++) {
      const x = srng.range(-4.3, 4.3), y = srng.range(-6, 6);
      const visible = x > w.x && x < w.x + w.z && y > w.y && y < w.y + w.w;
      if ((visible && i < 60) || game.lesions.some(l => Math.hypot(l.x - x, l.y - y) < l.r + foot + 0.4)) continue;
      const p0 = game.deform.prims.length;
      let id = 1; for (const l of game.lesions) id = Math.max(id, l.id + 1);
      const l = Lesions.createLesion(type, ctx, id, x, y, makeRng((srng() * 4294967296) >>> 0));
      l._prims = game.deform.prims.slice(p0); l.want = type;
      game.lesions.push(l); fieldNeeded = true; game.hud.last.chips = '';
      break;
    }
  }
  bus.on('cleared', (e) => { if (e && e.lesion) e.lesion._clearedAt = game.time; if (game.playing) saveSession(); });

  // ---------------------------------------------------------------- pictures: before / after, "Máy ảnh"
  // The canvas is copied right after a render (same task), so no preserveDrawingBuffer is needed. A renderer that
  // offers capture({ width, aspect }) -> dataURL is preferred; anything that fails just yields '' and the UI hides.
  const snapCanvas = document.createElement('canvas'), BA_ASPECT = 4 / 3;
  function snap(maxW, aspect) {
    try {
      if (typeof R.capture === 'function') { const u = R.capture({ width: maxW, aspect }); if (typeof u === 'string' && u.startsWith('data:image')) return u; }
      const cw = canvas.width, ch = canvas.height; if (!cw || !ch) return '';
      let sw = cw, sh = Math.round(cw / aspect); if (sh > ch) { sh = ch; sw = Math.round(ch * aspect); }
      const w = Math.min(maxW, sw), h = Math.round(w / aspect);
      snapCanvas.width = w; snapCanvas.height = h;
      snapCanvas.getContext('2d').drawImage(canvas, (cw - sw) / 2, (ch - sh) / 2, sw, sh, 0, 0, w, h);
      const url = snapCanvas.toDataURL('image/jpeg', 0.82);
      return url.length > 200 ? url : '';
    } catch (_) { return ''; }
  }
  /** one extra render of the whole patch from a fixed spot (so "before" and "after" line up), camera restored afterwards */
  function captureOverview() {
    if (!game.lesions.length) return '';
    const c = R.cam, keep = { x: c.x, y: c.y, dist: c.dist, punch: c.punch, shakeX: c.shakeX, shakeY: c.shakeY };
    let url = '';
    try {
      if (!baCam) {
        baCam = frameLesions(R, game.lesions);
        const cropH = Math.min(R.cssH, R.cssW / BA_ASPECT);               // the picture is the middle band of the screen
        baCam.dist = clamp(baCam.dist * clamp(0.52 * R.cssH / (0.86 * cropH), 1, 3), R.minDist, R.maxDist);
      }
      c.x = baCam.x; c.y = baCam.y; c.dist = baCam.dist; c.punch = 0; c.shakeX = c.shakeY = 0; R.clampCam();
      // (no hands in the clinical picture: the pads are parked for this one render)
      const P = game.deform && game.deform.pads, pk = P && { active: P.active, visual: P.visual, depth: P.depth };
      if (P) { P.active = false; P.visual = 'none'; P.depth = 0; }
      try { R.time = game.time; R.render(true); url = snap(600, BA_ASPECT); } finally { if (P) Object.assign(P, pk); }
    } catch (err) { console.warn('snapshot failed', err); url = ''; }
    Object.assign(c, keep); R.clampCam(); fieldNeeded = true; needDraw = true;
    return url;
  }
  function stopPhoto() { photoJob = false; photoBusy = false; clearTimeout(stopPhoto.t); document.body.classList.remove('shoot'); if (photoData) { photoData = null; game.hud?.photoCard(null); } }
  function showPhoto() {
    const s = game.session, spec = game.spec, d = new Date();
    game.hud.photoCard({ url: photoData.url, line: PHOTO_LINES[photoLine % PHOTO_LINES.length], title: spec.client.name, sub: spec.zoneName,
      stamp: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} · ${fmtMl(s.ml)} ml${s.bestCombo > 1 ? ' · chuỗi x' + s.bestCombo : ''}` });
  }
  function takePhoto() {
    // (called right after a render) the still is framed like the screen, a little squarer on tall phones
    const url = snap(900, clamp(R.cssW / R.cssH, 0.8, 1.5));
    document.body.classList.remove('shoot'); photoBusy = false;
    const fl = document.getElementById('flash'); if (fl) { fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go'); }
    bus.emit('shutter', {});
    try { game.input.cancelAll(); } catch (_) { /* nothing held */ }
    game.paused = true; C.call(game.audio, 'hush');
    photoData = { url }; photoLine = (photoLine + 1 + ((Math.random() * 3) | 0)) % PHOTO_LINES.length; showPhoto();
    save.book.records.photos = (save.book.records.photos || 0) + 1; game.persist(); checkAchievements(game);
  }
  // ---------------------------------------------------------------- ASMR mode
  const drift = { x: 0, y: 0, t: 0, k: 0 };
  function setAsmr(on) {
    on = !!on && game.state === 'play';
    if (on === game.asmr) return;
    game.asmr = on;
    game.hud.setQuiet(on); if (dot) { dot.hidden = !on; dot.classList.toggle('done', on && allDoneSeen && game.session.mode !== 'zen'); }
    C.call(game.audio, 'setAsmr', on);
    bus.emit('asmr', { on });
    if (!on && game.state === 'play') { game.hud.refresh(); if (allDoneSeen && game.session.mode !== 'zen') game.hud.toast('Sạch mụn rồi! Lau cho đẹp rồi bấm Xong.', 'good'); }
  }
  /** slow, tiny wander of the camera while nothing is being held (taken out again before the director moves the camera) */
  function driftOut() { R.cam.x -= drift.x; R.cam.y -= drift.y; }
  function driftIn(sec) {
    const free = !(game.input.points && game.input.points.size) && !(game.tool && game.tool.busy);
    const want = game.asmr && game.state === 'play' && !save.settings.reduceMotion ? 1 : 0;
    if (want && free) drift.t += sec;
    if (free || !want) drift.k = damp(drift.k, want, want ? 0.6 : 2.5, sec);
    drift.x = Math.sin(drift.t * 0.17) * 0.26 * drift.k; drift.y = Math.sin(drift.t * 0.11 + 1.3) * 0.2 * drift.k;
    R.cam.x += drift.x; R.cam.y += drift.y;
    if (drift.k > 0.002 && free && want) fieldNeeded = true;
  }
  bus.on('burst', (e) => { if (game.playing && e && e.lesion && !e.soft && !e.plop) shotJob = { lesion: e.lesion, at: game.time + 0.13 }; });

  // ---------------------------------------------------------------- persistence of the running session
  let stored = loadSession(hot);                             // (validated: mode / n / seed / date / age; see save.js validSession)
  const snapshot = () => {
    if (game.state !== 'play' || !game.session) return null;
    const s = game.session;
    return { ...s, cleared: s.cleared.slice(), borrowed: s.borrowed.slice(), biggest: s.biggest && { ...s.biggest }, grades: { ...s.grades }, toolId: game.toolId, cam: { x: R.cam.x, y: R.cam.y, dist: R.cam.dist }, t: Date.now() };
  };
  function saveSession() { const snap = snapshot(); if (snap && (snap.pops || snap.mode === 'zen')) storeSession(snap); }
  function resume(sess) {
    try {
      const spec = specFor(sess);
      loadSpec(spec, sess);
      begin(true);
      if (typeof sess.toolId === 'string' && tools[sess.toolId] && game.toolAvailable(sess.toolId)) game.setTool(sess.toolId, true);
    } catch (err) {
      // a record we cannot rebuild must not come back on every load: drop it and start this client afresh
      console.warn('session: could not resume, starting over', err);
      stored = null; storeSession(null); game.spec = null; game.paused = false;
      openIntro(campaignSpec(save.level));
    }
  }
  try { window.claude?.hot?.snapshot?.(() => (CONFIG.admin ? { save: game.realSave, session: null } : { save, session: snapshot() })); } catch (_) { /* host without hot reload */ }
  window.addEventListener('pagehide', () => { commitSession(); game.persist(); saveSession(); });

  // ---------------------------------------------------------------- actions (everything the UI can do)
  const buyable = { tools: TOOLS, gloves: GLOVES, lights: LIGHTS };
  game.act = {
    play() {
      C.unlockAudio(game); ui('tap');
      if (game.resumable && stored) { const s = stored; game.resumable = false; resume(s); return; }
      const spec = campaignSpec(save.level);
      // very first client: no briefing sheet, straight onto the skin (Bắt đầu -> first pop in a few seconds)
      if (CONFIG.quickStart && spec.tutorial && !save.tutorial.done && !spec.needs.length) {
        if (!game.spec || game.spec.mode !== 'campaign' || game.spec.n !== spec.n || game.session.pops) loadSpec(spec);
        Object.assign(R.cam, frameLesions(R, game.lesions)); R.clampCam(); fieldNeeded = true;
        begin(); return;
      }
      openIntro(spec);
    },
    daily() { C.unlockAudio(game); ui('tap'); openIntro(dailySpec(todayKey())); },
    zen() { C.unlockAudio(game); ui('tap'); if (game.zenResumable && stored && stored.mode === 'zen') { const s = stored; game.zenResumable = false; resume(s); if (game.state === 'play') return; } game.zenResumable = false; loadSpec(zenSpec((Date.now() / 1000) | 0, save.owned.tools)); begin(); },
    begin() { C.unlockAudio(game); ui('tap'); begin(); },
    next() { ui('tap'); openIntro(campaignSpec(save.level)); },
    restart() { ui('tap'); const spec = game.spec; if (spec.mode === 'zen') { game.hud.closeAll(); freshSkin(); return; } loadSpec(specFor(spec)); begin(); },
    home() { ui('close'); if (game.state === 'play') { commitSession(); game.persist(); storeSession(null); } stored = null; game.spec = null; showTitle(); },
    finish() { ui('tap'); game.hud.closeAll(); game.paused = false; finish(); },
    freshSkin() { ui('tap'); game.hud.closeAll(); game.paused = false; freshSkin(); },
    pause() { if (game.state !== 'play' || photoBusy) return; if (game.asmr) setAsmr(false); ui('open'); try { game.input.cancelAll(); } catch (_) { /* nothing held */ } game.paused = true; C.call(game.audio, 'hush'); game.hud.openSheet('pause', { inGame: true }); saveSession(); },
    settings() { C.unlockAudio(game); ui('open'); game.confirmWipe = false; game.hud.openSheet('pause', { inGame: false }); },
    shop(tab) { C.unlockAudio(game); ui('open'); game.hud.openSheet('shop', { tab: typeof tab === 'string' && tab ? tab : 'tools' }); },
    shopTab(tab) { ui('tap'); game.hud.openSheet('shop', { tab }, true); },
    book() { C.unlockAudio(game); ui('open'); game.hud.openSheet('book', {}); },
    ach() { C.unlockAudio(game); ui('open'); game.hud.openSheet('ach', {}); },
    /** ASMR mode: arg 'on' | 'off' | nothing (toggle). Only while playing. */
    asmr(arg) {
      const on = arg === 'on' ? true : arg === 'off' ? false : !game.asmr;
      if (on && game.state !== 'play') return;
      ui(on ? 'open' : 'close');
      if (on) { game.hud.closeAll(); game.paused = false; last = performance.now(); acc = 0; }
      setAsmr(on); needDraw = true;
    },
    /** Máy ảnh: the HUD steps aside for 2 s (keep squeezing!), then the frame is caught and shown as a framed still */
    photo() {
      if (game.state !== 'play' || photoBusy) return;
      C.unlockAudio(game); ui('tap');
      if (photoData) { photoData = null; game.hud.photoCard(null); }
      game.hud.closeAll(); game.paused = false; last = performance.now(); acc = 0;
      photoBusy = true; document.body.classList.add('shoot');
      const fire = () => { if (!photoBusy) return; photoJob = true; needDraw = true; fieldNeeded = true; if (CONFIG.manual) draw(); };
      clearTimeout(stopPhoto.t);
      if (CONFIG.manual) fire(); else stopPhoto.t = setTimeout(fire, 2000);
    },
    photoLine() { if (!photoData) return; ui('tap'); photoLine = (photoLine + 1) % PHOTO_LINES.length; showPhoto(); },
    photoClose() { if (!photoData) return; ui('close'); photoData = null; game.hud.photoCard(null); if (game.state === 'play' && !game.hud.sheetName) { game.paused = false; last = performance.now(); acc = 0; } },
    bookOpen(t) { ui('tap'); const cur = game.hud.sheets[game.hud.sheets.length - 1]; cur.data = { open: cur.data && cur.data.open === t ? null : t }; game.hud.renderSheet(true); },
    tool(id) { C.unlockAudio(game); game.setTool(id); },
    overview(arg) {
      if (arg !== 'quiet') ui('tap');
      // what is left to do — but the WHOLE patch (every lesion + whatever was squirted around them) when the mess is the
      // job: the cotton pad is in hand, or one blemish or none is left
      const left = game.lesions.filter(l => !l.cleared);
      let cam;
      if (arg !== 'quiet' && left.length > 1 && game.toolId !== 'wipe') cam = frameLesions(R, left);
      else {
        const box = game.lesions.map(l => ({ x: l.x, y: l.y, r: l.r }));
        try { const F = game.fluid; for (let i = 0; i < (F.nL || 0); i += 3) if (isFinite(F.lx[i]) && isFinite(F.ly[i])) box.push({ x: F.lx[i], y: F.ly[i], r: 0.15 }); } catch (_) { /* fluid internals are optional */ }
        try { for (const st of game.strands.list || []) { const nd = st && !st.dead && !st.wiped && st.nodes && st.nodes[0]; if (nd && isFinite(nd.x)) box.push({ x: nd.x, y: nd.y, r: 0.2 }); } } catch (_) { /* optional */ }
        cam = frameLesions(R, box);
        cam.dist = Math.max(cam.dist, Math.min(game.overviewDist || cam.dist, R.maxDist));
      }
      cam.isHome = true;
      game.director.goal = cam; game.director.home = null; game.director.goalRate = 3.2; game.director.lostCheck = false;
    },
    skipTutorial() { ui('tap'); game.tutorial.stop(); save.tutorial.done = true; game.persist(); },
    dismiss() {
      const name = game.hud.sheetName; if (!name || name === 'result') return;
      ui('close');
      if (name === 'intro') { showTitle(); return; }
      const left = game.hud.closeSheet();
      if (left === 0 && game.state === 'play') { game.paused = false; last = performance.now(); acc = 0; }
      if (left > 0) { game.hud.renderSheet(); countUp(true); }
    },
    escape() { if (photoData) game.act.photoClose(); else if (game.asmr) game.act.asmr('off'); else if (game.hud.sheetName) game.act.dismiss(); else if (game.state === 'play') game.act.pause(); },
    buy(arg) {
      const [kind, id] = String(arg).split(':');
      let price, apply;
      if (kind === 'upg') { const u = UPGRADES[id], lv = save.upg[id] || 0; if (!u || lv >= u.prices.length) return; price = u.prices[lv]; apply = () => { save.upg[id] = lv + 1; }; }
      else { const def = buyable[kind]?.[id]; if (!def || save.owned[kind].includes(id)) return; price = def.price; apply = () => { save.owned[kind].push(id); if (kind === 'gloves') save.equip.glove = id; if (kind === 'lights') save.equip.light = id; }; }
      if (save.coins < price) { game.hud.toast(`Còn thiếu ${price - save.coins} xu. Nặn thêm vài khách nữa nhé!`, 'bad'); ui('error'); return; }
      save.coins -= price; apply();
      if (kind === 'tools' && game.session) game.session.borrowed = game.session.borrowed.filter(t => t !== id);
      game.persist(); applySettings(); applyLook();
      ui('reward'); game.hud.toast(kind === 'upg' ? `Đã nâng cấp ${UPGRADES[id].name.toLowerCase()}!` : `Đã mua ${buyable[kind][id].name.toLowerCase()}!`, 'good');
      game.hud.rerender();
    },
    equip(arg) {
      const [slot, id] = String(arg).split(':'), kind = slot === 'glove' ? 'gloves' : 'lights';
      if (!save.owned[kind]?.includes(id)) return;
      save.equip[slot] = id; game.persist(); applyLook(); ui('tap'); game.hud.rerender();
    },
    set(arg) { const [key, value] = String(arg).split(':'); game.act.setting(key, value); ui('tap'); game.hud.rerender(); },
    setting(key, value) {
      if (!(key in save.settings)) return;
      // the old on/off and three-step settings still work: they map onto the sliders
      if (key === 'haptics') { key = 'hapticsLevel'; value = value === true || value === 'true' ? 0.7 : 0; }
      else if (key === 'gore') { key = 'goreLevel'; value = ({ mild: 0.1, normal: 0.5, max: 0.95 })[value] ?? 0.5; }
      if (typeof save.settings[key] === 'number') { value = clamp(+value, 0, 1); if (!isFinite(value)) return; }
      else if (typeof save.settings[key] === 'boolean') value = value === true || value === 'true';
      save.settings[key] = value; game.persist(); applySettings(); needDraw = true;
      if (key === 'hapticsLevel' && value > 0.02) { try { navigator.vibrate?.(Math.round(12 + 40 * value)); } catch (_) { /* not allowed */ } C.call(game.audio, 'play', 'thump', { power: 0.2 + 0.6 * value, soft: true }); }
      if (key === 'lefty') game.hud.rerender();
    },
    wipeSave(arg) {
      if (arg !== 'yes') { game.confirmWipe = true; game.hud.rerender(); return; }
      game.confirmWipe = false;
      const keep = save.settings;
      for (const k of Object.keys(save)) delete save[k];
      Object.assign(save, defaultSave(), { settings: keep });
      game.persist(); storeSession(null); stored = null; game.spec = null;
      applySettings(); applyLook(); showTitle(); game.hud.toast('Đã xoá tiến trình. Chào mừng trở lại từ đầu!', 'good');
    },
  };
  game.hud = new Hud(game);
  applySettings(true); applyLook();

  // ---------------------------------------------------------------- simulation step
  function step(h) {
    game.dt = h; game.time += h;
    for (const l of game.lesions) l.squeeze = 0;
    game.input.update();
    for (const t of game.toolList) t.update(h);
    for (const l of game.lesions) l.update(h);
    game.strands.update(h, game.deform);
    game.fluid.update(h);
    game.audio.update?.(h);
    bus.emit('tick', { dt: h });
    game.hud.update(h);
    if (game.playing) {
      const s = game.session, zen = s.mode === 'zen';
      if (!allDoneSeen || zen) s.elapsed += h;
      game.tutorial.update(h);
      if (zen) zenTick(h);
      else if (!allDoneSeen && (allDoneSeen = game.scorer.progress().allDone)) {
        s.done = true;
        doneToastAt = game.time + 1.6;                     // let the last pop have its moment first
        if (dot) dot.classList.toggle('done', game.asmr);
        bus.emit('level:complete', { spec: game.spec });
      }
      if (doneToastAt > 0 && game.time >= doneToastAt) { doneToastAt = -1; game.hud.toast('Sạch mụn rồi! Lau cho đẹp rồi bấm Xong.', 'good'); }
    }
  }
  function settle() {
    let busy = game.strands.active || game.fluid.active;
    for (const t of game.toolList) busy = busy || t.busy;
    for (const l of game.lesions) busy = busy || l.busy;
    fieldNeeded = fieldNeeded || busy;
  }
  function draw() {
    R.time = game.time;
    R.render(fieldNeeded);
    fieldNeeded = false; needDraw = false;
    if (shotJob && game.time >= shotJob.at) { const job = shotJob; shotJob = null; try { grab(job.lesion); } catch (_) { /* snapshots are a nicety */ } }
    if (photoJob) { photoJob = false; try { takePhoto(); } catch (err) { console.warn('photo failed', err); stopPhoto(); } }
  }
  // polaroid of the eruption for the result card (must run right after render, while the back buffer is valid)
  const shotCanvas = document.createElement('canvas'); shotCanvas.width = shotCanvas.height = 192;
  function grab(lesion) {
    const s = R.worldToScreen(lesion.x, lesion.y), k = canvas.width / R.cssW;
    const size = Math.min(canvas.width, canvas.height, Math.max(220 * k, lesion.r * R.pxPerUnit() * 5.5 * k));
    const sx = clamp(s.x * k - size / 2, 0, canvas.width - size), sy = clamp(s.y * k - size * 0.62, 0, canvas.height - size);
    const c2 = shotCanvas.getContext('2d');
    c2.drawImage(canvas, sx, sy, size, size, 0, 0, 192, 192);
    game.shots.set(lesion.id, shotCanvas.toDataURL('image/jpeg', 0.82));
    while (game.shots.size > 5) game.shots.delete(game.shots.keys().next().value);
  }

  // ---------------------------------------------------------------- frame loop (fixed step, scaled by slow motion)
  let last = performance.now(), acc = 0, lost = false, gfxDown = false;
  if (CONFIG.fixedScale) R.setScale(clamp(CONFIG.fixedScale, 0.3, 1));      // ?res= hard lock; otherwise the renderer adapts itself (R.perf)
  function idleCamera(sec) {
    // slow breathing drift behind the title so the scene reads as live
    if (game.state !== 'title' || !titleCam || save.settings.reduceMotion || game.hud.sheetName) return;
    titleT += sec;
    R.cam.x = titleCam.x + Math.sin(titleT * 0.11) * 0.55; R.cam.y = titleCam.y + Math.sin(titleT * 0.083 + 1) * 0.4;
    R.cam.dist = titleCam.dist * (1 + 0.035 * Math.sin(titleT * 0.07)); R.clampCam();
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const ms = Math.min(now - last, 100); last = now;
    if (lost || gfxDown || CONFIG.manual || document.hidden) return;
    if (game.paused) {
      // the world is frozen, but sound must still be able to let go (held squeeze beds decay, the music carries on)
      try { game.audio.update?.(ms / 1000); } catch (_) { /* optional */ }
      if (needDraw || fieldNeeded) draw(); return;
    }
    const sec = ms / 1000;
    driftOut();
    game.director.update(sec); C.enforceMotion(game);
    idleCamera(sec);
    driftIn(sec);
    if (CONFIG.showFps) game.hud.showFps(sec);
    acc += sec;
    if (Math.abs(acc - STEP) < STEP * 0.3) acc = STEP;            // absorb vsync jitter: exactly one step on a normal frame
    let n = 0;
    while (acc >= STEP - 1e-6 && n < 4) { step(STEP * game.director.timeScale); acc -= STEP; n++; }
    if (n === 4) acc = 0;
    settle(); draw();
  }
  requestAnimationFrame(frame);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { commitSession(); game.persist(); saveSession(); try { game.input.cancelAll(); } catch (_) { /* nothing held */ } C.call(game.audio, 'hush'); if (photoBusy) stopPhoto(); if (game.state === 'play' && !game.hud.sheetName && !photoData && !game.asmr && !CONFIG.manual) { game.paused = true; game.hud.openSheet('pause', { inGame: true }); } }
    else { last = performance.now(); acc = 0; needDraw = true; }
  });
  window.addEventListener('resize', () => { R.resize(); R.clampCam(); fieldNeeded = true; needDraw = true; if (CONFIG.manual) draw(); });
  // renderer's own failure overlay (context lost for good / shader build failure): stop the sim and the sound under it
  bus.on('gfx:fail', () => { try { game.input.cancelAll(); } catch (_) { /* nothing held */ } C.call(game.audio, 'hush'); gfxDown = true; });
  bus.on('gfx:ok', () => { gfxDown = false; last = performance.now(); acc = 0; fieldNeeded = true; needDraw = true; });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; game.hud.toast('Đang khôi phục đồ hoạ…'); });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; try { R.bake(); } catch (_) { /* renderer handles it */ } fieldNeeded = true; needDraw = true; });

  // ---------------------------------------------------------------- debug / automation hook
  const hook = {
    ready: true,
    get lesions() { return game.lesions.map(l => ({ id: l.id, type: l.type, x: l.x, y: l.y, r: l.r, state: l.state, cleared: !!l.cleared })); },
    worldToScreen(x, y) { R.updateCamera(); const s = R.worldToScreen(x, y); return { x: s.x, y: s.y }; },
    forcePop(id) { const l = game.lesions.find(l => l.id === id); if (l) l.forcePop(); return !!l; },
    focus(id, fill) { const l = game.lesions.find(l => l.id === id); if (l) { game.director.focus(l, true, fill || 0.36); R.updateCamera(); fieldNeeded = true; if (CONFIG.manual) draw(); } return !!l; },
    setTool(id) { return game.setTool(id, true); },
    setCamera(x, y, dist) { R.cam.x = x; R.cam.y = y; if (dist) R.cam.dist = dist; R.clampCam(); fieldNeeded = true; if (CONFIG.manual) draw(); },
    /** manual mode: advance the simulation by 'sec' seconds and draw one frame */
    advance(sec, slowmo = true, render = true) {
      let left = sec;
      while (left > 1e-6) {
        const h = Math.min(STEP, left); left -= h;
        if (game.paused) continue;
        driftOut(); game.director.update(h); C.enforceMotion(game); driftIn(h);
        step(h * (slowmo ? game.director.timeScale : 1));
      }
      settle();
      if (render) draw();
    },
    stats() { return { scale: R.scale, particles: game.fluid.count?.(), strands: game.strands.list?.length, prims: game.deform.count, calls: R.gl?.info.render.calls, tris: R.gl?.info.render.triangles, low: R.low, quality: game.quality }; },
    /** jump straight into campaign client n (borrowing whatever tools it needs); n = 'zen' | 'daily' also work */
    startLevel(n) {
      const spec = n === 'zen' ? zenSpec(CONFIG.seed, save.owned.tools) : n === 'daily' ? dailySpec(todayKey()) : campaignSpec(n || save.level);
      loadSpec(spec); begin();
      if (CONFIG.manual) draw();
      return hook.state();
    },
    state() {
      const s = game.session, p = s ? game.scorer.progress() : null;
      return {
        mode: game.state, paused: game.paused, tool: game.toolId, sheet: game.hud.sheetName, via: game.builtVia, asmr: game.asmr, photo: !!photoData, gore: { ...GORE },
        level: game.spec && { mode: game.spec.mode, n: game.spec.n, seed: game.spec.seed, zone: game.spec.zone, client: game.spec.client.name, counts: game.spec.counts, needs: game.spec.needs },
        session: s && JSON.parse(JSON.stringify(s)), progress: p,
        save: { coins: save.coins, level: save.level, owned: JSON.parse(JSON.stringify(save.owned)), upg: { ...save.upg }, equip: { ...save.equip }, settings: { ...save.settings }, records: { ...save.book.records }, seen: { ...save.book.seen } },
      };
    },
    finish() { return finish(); },
    act: game.act,
    game,
  };
  try { Tools.installDebugHooks?.(game, hook); } catch (_) { /* optional helpers */ }
  window.__game = hook;

  try { initAdmin(game, hook); } catch (err) { console.warn('admin mode failed', err); }

  // ---------------------------------------------------------------- first screen
  game.hud.loading(false);
  const hotSession = validSession(hot.session, 0);
  if (hotSession) { stored = null; resume(hotSession); }
  else if (CONFIG.startLevel) hook.startLevel(CONFIG.startLevel);
  else if (CONFIG.startMode === 'zen' || CONFIG.startMode === 'daily') hook.startLevel(CONFIG.startMode);
  else if (CONFIG.noTitle) hook.startLevel(save.level);
  else showTitle();
  if (CONFIG.asmr && game.state === 'play') setAsmr(true);
  game.ready = true;
  settle(); draw();
}

window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
