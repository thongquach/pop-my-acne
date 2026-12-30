// DOM HUD: goal ring ("% sạch"), remaining-lesion chips, ml meter, combo badge, tool tray, a slim pressure gauge on the
// screen edge, floating reward text, one-at-a-time toasts, tutorial coach marks, the photo card, and the host for the
// title screen + bottom sheets (templates live in game/screens.js).
//
// LAYOUT RULE (review round 3): while a squeeze is active NOTHING may sit on the lesion or on the jet above it.
//   - pressure feedback is the edge gauge (#gauge; right edge, left with the left-handed layout, and it jumps to the other
//     edge when the lesion itself is under it). The old ring around the lesion is gone.
//   - the coaching cue is a fixed strip above the tool tray (or under the top bar when the lesion is low on screen)
//   - floaters are placed BESIDE the lesion (whichever side has room; else under it / above the jet column) and rise there
//   - toasts are a queue: exactly one on screen, the next one waits; the client banner counts as one and leaves on the
//     first touch
//   - body.asmr hides every piece of HUD except the exit dot; body.shoot hides it for the 2 s before a photo is taken
// Bus events consumed here: pressure, lance, combo, toolChange, strip (phase 'lay' / 'set' -> how-to toasts).
// The Hud never changes game state itself: every button calls game.act.<name>(arg).
import { clamp } from './config.js';
import { LESIONS, LESION_ORDER, TOOLS, TOOL_ORDER, fmtMl, fmtInt, streakOf, comboMult } from './game/data.js';
import { ICON } from './game/icons.js';
import { SCREENS, titleHTML, isFirstRun } from './game/screens.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(game) {
    this.game = game;
    this.el = {
      hud: $('hud'), pct: $('cleanPct'), goalArc: $('goalArc'), goalLabel: $('goalLabel'), ml: $('ml'), chips: $('chips'), combo: $('combo'),
      tray: $('tray'), done: $('btnDone'), view: $('btnView'), gauge: $('gauge'), gaugeFill: $('gaugeFill'), gaugeBand: $('gaugeBand'), gaugeName: $('gaugeName'), fps: $('fps'), photo: $('photo'),
      floaters: $('floaters'), toasts: $('toasts'), cue: $('cue'), coach: $('coach'), coachText: $('coachText'), coachStep: $('coachStep'), hand: $('hand'),
      title: $('title'), sheet: $('sheet'), card: $('sheetCard'), loading: $('loading'), loadingText: $('loadingText'), veil: $('veil'), banner: $('banner'),
    };
    this.pressure = 0; this.tension = 0; this.pain = 0; this.target = null; this.ringOn = false;
    this.last = { pct: -1, ml: '', chips: '', combo: -1, done: null, ring: '' };
    this.sheets = []; this.coachState = null; this.mlShown = 0; this.acc = 0; this.tipSeen = {}; this.gauge = null;
    this.cueId = ''; this.cueTool = null; this.cueT = 0; this.fq = new Map(); this.touch = false;
    this.tq = []; this.toastCur = null; this.bannerOn = false; this.quiet = false; this.fpsT = 0;
    try { this.touch = matchMedia('(pointer: coarse)').matches; } catch (_) { /* old browser */ }
    if (!this.el.cue) { try { const c = document.createElement('div'); c.id = 'cue'; $('anchors').appendChild(c); this.el.cue = c; } catch (_) { this.el.cue = null; } }
    const bus = game.bus;
    bus.on('pressure', (e) => { this.pressure = Math.max(this.pressure, e.value || 0); this.tension = Math.max(this.tension, e.tension || 0); this.pain = Math.max(this.pain, e.pain || 0); if (e.lesion) this.target = e.lesion; this.gauge = e.lance && e.range ? e.range : null; });
    bus.on('lance', () => this.toast('Đã chích mở đường, giờ bóp thôi!', 'good'));
    // how-to chatter that waited out a squeeze is stale once that lesion is done: never tell the player to lance / keep squeezing a cleared one
    bus.on('cleared', () => { this.tq = this.tq.filter(t => t.kind !== 'tip' && !/^Ngăn \d/.test(t.text) && !/giờ bóp thôi/.test(t.text)); });
    bus.on('combo', (e) => this.showCombo(e.combo, e.broken));
    bus.on('level:start', (e) => { this.showCombo(e && e.session ? e.session.combo || 0 : 0, false); this.fq.clear(); this.setCue(null); this.el.floaters.textContent = ''; });
    // the client's intro banner never outstays its welcome: the first touch on the skin sends it away
    const away = () => { if (this.bannerOn && performance.now() - this.bannerAt > 250) this.hideBanner(); };
    try { $('view').addEventListener('pointerdown', away, { passive: true }); $('view').addEventListener('touchstart', away, { passive: true }); } catch (_) { /* no canvas?! */ }
    // first run: the start screen is just the skin and one button, and touching the skin itself starts the first client
    // (the canvas takes no pointer events outside play, so the tap arrives on the page behind the title)
    document.addEventListener('pointerup', (ev) => {
      const t = ev.target;
      if (this.mode === 'title' && !this.sheets.length && (t === document.body || t === this.el.title || t === $('view')) && isFirstRun(game)) game.act.play();
    }, { passive: true });
    bus.on('toolChange', (e) => {
      this.refreshTray();
      // the first couple of times a tool is picked up, say how it is used
      const tip = TOOLS[e.id]?.tip, n = this.tipSeen[e.id] || 0;
      if (tip && n < 2 && game.playing && !game.tutorial?.active) { this.tipSeen[e.id] = n + 1; this.toast(tip, 'tip', 4200); }
    });
    bus.on('strip', (e) => {
      if (!game.playing) return;
      if (e.phase === 'lay') this.toast('Thả tay để dán. Xoa lên miếng dán cho mau khô nhé.', 'tip', 3600);
      else if (e.phase === 'set') this.toast('Khô rồi! Giữ một đầu rồi kéo ngang để LỘT.', 'good', 3600);
    });

    // one delegated handler for every button the shell draws.
    // Touch / pen: buttons fire on POINTERUP (same button as the pointerdown, < 12 px of travel). Browsers only synthesise
    // `click` for a lone finger, so with a thumb holding a lesion a second finger's tap on pause / camera / a tool did
    // nothing; and the first tap after a flick (a wipe stroke) can lose its click to fling suppression. The click that
    // may follow is swallowed (by place, until the next press: the tap may have put a different button under the finger,
    // and after a slow handler the click can arrive a second late).
    // Mouse and keyboard still use click.
    const fire = (b) => { const fn = game.act[b.dataset.act]; if (fn) fn(b.dataset.arg, b); };
    const press = new Map(); let eaten = null;
    document.addEventListener('pointerdown', (ev) => {
      eaten = null;                                   // a new press: whatever click was owed to the last tap is not coming
      if (ev.pointerType === 'mouse') return;
      const b = ev.target.closest && ev.target.closest('[data-act]');
      if (b && !b.disabled) press.set(ev.pointerId, { b, x: ev.clientX, y: ev.clientY, t: performance.now() });
    }, true);
    document.addEventListener('pointerup', (ev) => {
      const p = press.get(ev.pointerId); if (!p) return; press.delete(ev.pointerId);
      const b = p.b;
      if (!b.isConnected || b.disabled || Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 12 || performance.now() - p.t > 1500) return;
      const r = b.getBoundingClientRect();
      if (ev.clientX < r.left - 6 || ev.clientX > r.right + 6 || ev.clientY < r.top - 6 || ev.clientY > r.bottom + 6) return;
      // the click the browser may synthesise for this tap is swallowed by place, for a short while only (400 ms counted
      // from the END of the handler, so a slow one — building a level — does not use the window up): a later, genuine
      // click at the same spot is never eaten
      eaten = { x: ev.clientX, y: ev.clientY, t: Infinity };
      try { fire(b); } finally { if (eaten && eaten.t === Infinity) eaten.t = performance.now() + 400; }
    }, true);
    document.addEventListener('pointercancel', (ev) => press.delete(ev.pointerId), true);
    document.addEventListener('click', (ev) => {
      // (ev.detail === 0: keyboard activation, never swallowed)
      if (eaten && performance.now() > eaten.t) eaten = null;
      if (eaten && ev.detail !== 0 && Math.hypot(ev.clientX - eaten.x, ev.clientY - eaten.y) < 30) { eaten = null; ev.preventDefault(); ev.stopPropagation(); return; }
      const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
      ev.preventDefault();
      fire(b);
    }, true);
    // grade floaters never linger over the next job: a new grab elsewhere / another tool sends them away
    const sweep = (keep) => { for (const f of [...this.el.floaters.children]) if (f.dataset.lid !== keep && !f.classList.contains('bye')) { f.classList.add('bye'); setTimeout(() => f.remove(), 180); } };
    bus.on('grab', (e) => { if (e && e.lesion) sweep(String(e.lesion.id)); });
    bus.on('toolChange', () => { this.fgen = (this.fgen || 0) + 1; sweep(''); });
    document.addEventListener('input', (ev) => {
      const t = ev.target; if (!t.dataset || !t.dataset.setting) return;
      game.act.setting(t.dataset.setting, t.type === 'checkbox' ? t.checked : parseFloat(t.value));
      if (t.type === 'range') { t.style.setProperty('--v', (t.value * 100).toFixed(0) + '%'); if (t.dataset.setting === 'goreLevel') { const g = game.save.settings.gore; for (const b of this.el.card.querySelectorAll('[data-arg^="gore:"]')) { const on = b.dataset.arg === 'gore:' + g; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); } } const o = t.closest('.field')?.querySelector('output'); if (o && t.dataset.words) { const w = t.dataset.words.split('|'); o.textContent = w[Math.min(w.length - 1, Math.floor(t.value * w.length))]; } }
    });
    // before / after slider on the result card
    document.addEventListener('input', (ev) => { const t = ev.target; if (t.dataset && t.dataset.ba !== undefined) { const f = t.closest('.ba'); if (f) { f.classList.add('touched'); f.style.setProperty('--p', t.value + '%'); } } });
    this.el.sheet.addEventListener('click', (ev) => { if (ev.target === this.el.sheet) game.act.dismiss(); });
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' || (ev.key === 'p' && this.mode === 'play')) game.act.escape();
      else if (this.mode === 'play' && !this.sheets.length && ev.key === 'a') game.act.asmr();
      else if (this.mode === 'play' && !this.sheets.length && ev.key === 'c') game.act.photo();
      else if (this.mode === 'play' && !this.sheets.length && ev.key >= '1' && ev.key <= '9') { const b = this.el.tray.children[+ev.key - 1]; if (b) game.act.tool(b.dataset.arg); }
    });
    this.refreshTray();
  }

  // ---------------------------------------------------------------- layers
  setMode(mode) {
    this.mode = mode;
    document.body.dataset.mode = mode;
    this.el.hud.hidden = mode !== 'play';
    this.el.title.hidden = mode !== 'title';
    if (mode === 'title') this.el.title.innerHTML = titleHTML(this.game);
    if (mode !== 'play') { this.coach(null); this.hideGauge(); this.setCue(null); this.hideBanner(true); this.el.floaters.textContent = ''; this.clearToasts(); this.el.toasts.classList.remove('low'); this.squeezing = false; }
  }
  loading(on, text) {
    if (text) this.el.loadingText.textContent = text;
    this.el.loading.classList.toggle('gone', !on);
    if (!on) setTimeout(() => { if (this.el.loading.classList.contains('gone')) this.el.loading.hidden = true; }, 600); else this.el.loading.hidden = false;
  }
  /** quick dark veil while a new patch of skin is built */
  veil(on) { this.el.veil.classList.toggle('on', !!on); }
  openSheet(name, data, replace) {
    if (replace) this.sheets.pop();
    this.sheets.push({ name, data });
    this.renderSheet();
  }
  closeSheet() { this.sheets.pop(); this.renderSheet(); return this.sheets.length; }
  closeAll() { this.sheets.length = 0; this.renderSheet(); }
  get sheetName() { const s = this.sheets[this.sheets.length - 1]; return s ? s.name : null; }
  renderSheet(keepScroll) {
    const s = this.sheets[this.sheets.length - 1], host = this.el.sheet, card = this.el.card;
    if (!s) { host.hidden = true; card.innerHTML = ''; return; }
    const body = card.querySelector('.sheet-body'), top = keepScroll && body ? body.scrollTop : 0;
    card.innerHTML = SCREENS[s.name](this.game, s.data || {});
    card.dataset.name = s.name;
    if (host.hidden || !keepScroll) { card.classList.remove('in'); void card.offsetWidth; card.classList.add('in'); }
    host.hidden = false;
    const nb = card.querySelector('.sheet-body'); if (nb && top) nb.scrollTop = top;
    for (const r of card.querySelectorAll('input[type=range][data-setting]')) r.style.setProperty('--v', (r.value * 100).toFixed(0) + '%');
    // the before / after split wipes open once (starts on "before", settles in the middle)
    const ba = card.querySelector('.ba');
    if (ba && !keepScroll) { ba.style.setProperty('--p', '100%'); setTimeout(() => { if (ba.isConnected && !ba.classList.contains('touched')) { ba.classList.add('go'); ba.style.setProperty('--p', '50%'); } }, 700); }
  }
  /** re-render whatever is showing (after a purchase, a setting change...) */
  rerender() {
    if (this.sheets.length) this.renderSheet(true);
    if (this.mode === 'title') this.el.title.innerHTML = titleHTML(this.game);
    this.refreshTray();
  }

  // ---------------------------------------------------------------- play HUD
  refresh() { this.refreshTray(); this.last.chips = ''; this.last.pct = -1; this.syncGoal(true); this.showCombo(this.game.session ? this.game.session.combo || 0 : 0, false); }
  refreshTray() {
    const g = this.game, tray = this.el.tray; if (!tray) return;
    const ids = TOOL_ORDER.filter(id => g.tools && g.tools[id] && g.toolAvailable(id));
    const sig = ids.join() + '|' + g.toolId + '|' + (this.coachState?.tool || '') + '|' + (this.cueTool || '');
    if (sig === this.last.tray) return; this.last.tray = sig;
    tray.innerHTML = ids.map(id => `<button data-act="tool" data-arg="${id}" class="${id === g.toolId ? 'on' : ''}${this.coachState?.tool === id || (this.cueTool === id && id !== g.toolId) ? ' hint' : ''}" aria-label="${TOOLS[id].name}" aria-pressed="${id === g.toolId}">${ICON[id]}<span>${TOOLS[id].name}</span>${g.session?.borrowed.includes(id) ? '<em>mượn</em>' : ''}</button>`).join('');
    tray.classList.toggle('many', ids.length > 5); tray.classList.toggle('full', ids.length > 6);
    const on = tray.querySelector('.on'); if (on && on.scrollIntoView && ids.length > 5) { try { on.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (_) { /* old browsers */ } }
  }
  syncGoal(force) {
    const g = this.game, s = g.session; if (!s || !g.scorer) return;
    const p = g.scorer.progress(), L = this.last, zen = s.mode === 'zen';
    const pct = zen ? s.pops : p.clean;
    if (pct !== L.pct || force) {
      L.pct = pct;
      this.el.pct.textContent = zen ? fmtInt(s.pops) : pct + '%';
      this.el.goalLabel.textContent = zen ? 'đã nặn' : 'sạch';
      this.el.goalArc.style.strokeDashoffset = (100.5 * (1 - (zen ? 1 : pct / 100))).toFixed(1);
    }
    const chips = LESION_ORDER.filter(t => p.left[t]).map(t => `${t}:${p.left[t]}`).join() + (p.allDone ? '|done' : '');
    if (chips !== L.chips) {
      L.chips = chips;
      const html = LESION_ORDER.filter(t => p.left[t]).map(t => `<span class="chip${LESIONS[t].leave ? ' leave' : ''}"><i style="background:${LESIONS[t].dot}"></i>${LESIONS[t].short}<b>${LESIONS[t].leave ? 'để yên' : '×' + p.left[t]}</b></span>`).join('');
      this.el.chips.innerHTML = p.allDone && !zen ? `<span class="chip ok">${ICON.check}Sạch mụn rồi!</span>` + html : html;
      if (this.bannerOn) this.placeBanner();
    }
    const done = !zen && p.allDone;
    if (done !== L.done) { L.done = done; this.el.done.classList.toggle('show', done); this.el.done.tabIndex = done ? 0 : -1; }
    // "whole patch" button: there while zoomed in and nothing is being held
    if (this.el.view) {
      const R = g.renderer, far = g.overviewDist || R.maxDist;
      // (not gated on tool.busy: the fingers stay "busy" for 6-8 s after a squeeze while the flush fades)
      // ... or while part of the job is off screen (the camera parked on the last lesion with the rest out of frame)
      let off = false;
      if (R.cam.dist >= far * 0.72) { const W = R.cssW, H = R.cssH; for (const l of g.lesions) { const sc = R.worldToScreen(l.x, l.y); if (sc.x < 0 || sc.x > W || sc.y < 0 || sc.y > H) { off = true; break; } } }
      const zoomed = (off || R.cam.dist < far * 0.72) && !(g.tool && (g.tool.lesion || g.tool.pt || g.tool.h)) && !(g.director && g.director.held) && !(g.input && g.input.points.size);
      if (zoomed !== L.view) { L.view = zoomed; this.el.view.classList.toggle('show', zoomed); this.el.view.tabIndex = zoomed ? 0 : -1; }
    }
    // ml meter eases towards the real value so it visibly "fills"
    if (s.ml < this.mlShown) this.mlShown = s.ml;                       // a new client: no counting down
    this.mlShown += (s.ml - this.mlShown) * 0.2; if (Math.abs(s.ml - this.mlShown) < 0.05) this.mlShown = s.ml;
    const ml = fmtMl(this.mlShown);
    if (ml !== L.ml) { L.ml = ml; this.el.ml.textContent = ml; }
    return p;
  }
  showCombo(n, broken) {
    const c = this.el.combo;
    if (n >= 2) {
      const tier = streakOf(n), hot = n >= 5 ? ' hot' : n >= 3 ? ' warm' : '';
      c.innerHTML = `<b>x${n}</b><span>${tier ? tier.name : 'Chuỗi sạch'}<em>điểm ×${String(comboMult(n)).replace('.', ',')}</em></span>`;
      // a new streak tier (x3 Nóng tay, x5 Bốc lửa, ...) lands harder than an ordinary +1
      const up = tier && tier.name !== this.comboTier && n > (this.comboN || 0);
      this.comboTier = tier ? tier.name : ''; this.comboN = n;
      c.className = 'show' + hot; void c.offsetWidth; c.classList.add(up ? 'tier' : 'bump');
    } else { this.comboTier = ''; this.comboN = 0; c.className = broken ? 'show broken' : ''; if (broken) setTimeout(() => { if (c.classList.contains('broken')) c.className = ''; }, 500); else c.textContent = ''; }
  }
  hideGauge() { if (this.gaugeOn) { this.gaugeOn = false; this.el.gauge.className = ''; } }
  hideRing() { this.hideGauge(); }                         // (old name, kept for callers)
  /** one line of coaching in a fixed strip (and a pulse on the tool it asks for). l = null hides it */
  cueText(l) {
    const id = l.cue, needs = l.t && l.t.needsOpen;
    switch (id) {
      case 'dry': return 'Nhả ra rồi bóp lại!';
      case 'stuck': return this.touch ? 'Kẹt rồi: lắc ngón hoặc kẹp hai ngón!' : 'Kẹt rồi: lắc chuột hoặc nhấp nhịp!';
      case 'sealed': return needs ? (l.warmth > 0.3 ? 'Mềm rồi: dùng Kim chích mở đường' : 'Nang sâu: chườm ấm, rồi dùng Kim chích') : 'Chưa có đường ra: dùng Kim chích';
      case 'unripe': return 'Chưa chín: chườm ấm hoặc bôi gel';
      case 'tweeze': return 'Dùng Nhíp kẹp sợi lông rồi kéo';
      case 'done': return 'Sạch rồi, nhả tay thôi!';
      default: return '';
    }
  }
  setCue(l, top) {
    const el = this.el.cue; if (!el) return;
    const id = l && l.cue && !this.quiet ? l.cue : '';
    if (id) {
      const text = this.cueText(l), sig = id + '|' + text;
      if (sig !== this.cueId) {
        this.cueId = sig; el.textContent = text;
        el.className = 'show ' + (id === 'done' ? 'good' : id === 'dry' || id === 'stuck' ? 'act' : 'need');
        void el.offsetWidth; el.classList.add('pop');
      }
      this.cueT = 0.45;                                    // lingers a beat so it never flickers
      el.classList.toggle('top', !!top);
      const tool = l.cueTool || null;
      if (tool !== this.cueTool) { this.cueTool = tool; this.refreshTray(); }
    } else if (this.cueId && (this.cueT <= 0 || this.quiet)) {
      this.cueId = ''; el.className = '';
      if (this.cueTool) { this.cueTool = null; this.refreshTray(); }
    }
  }
  /** screen-space circle that must stay free while this lesion is worked on: { x, y, r } (css px) */
  keepOut(l) {
    const R = this.game.renderer, s = R.worldToScreen(l.x, l.y);
    return { x: s.x, y: s.y, r: clamp(l.r * R.pxPerUnit() * 1.15 + 14, 40, Math.min(R.cssW, R.cssH) * 0.3) };
  }
  update(dt) {
    const g = this.game, R = g.renderer;
    // ---- pressure gauge on the screen edge (never on the lesion)
    const l = this.target, on = this.pressure > 0.03 && l && this.mode === 'play' && !this.quiet;
    const was = this.squeezing;
    this.squeezing = this.pressure > 0.03 && !!l && this.mode === 'play';
    if (this.squeezing !== was) {
      // toasts: out of the jet's way while squeezing (down by the tray), back under the top bar afterwards
      this.el.toasts.classList.toggle('low', this.squeezing && this.keepOut(l).y <= R.cssH * 0.58);
      if (!this.squeezing) setTimeout(() => this.pumpToast(), 350);
      else if (this.toastCur && this.toastCur.kind !== 'bad' && !this.toastCur.leaving) { clearTimeout(this.toastCur.timer); this.toastCur.timer = setTimeout(this.toastCur.leave, 500); }
    }
    if (on) {
      const k = this.keepOut(l), ga = this.el.gauge, v = clamp(this.pressure, 0, 1);
      // the band shows how hard this one needs to be pressed; it turns coral while the patient is hurting
      // (lesions that know their own sweet band say so through lesion.sweet; null = no band right now)
      const need = l.cleared || l.drained ? null : (typeof l.t?.yield === 'number' ? l.t.yield : null);
      const sweet = this.gauge || (l.sweet !== undefined ? l.sweet : (need !== null ? [clamp(need, 0.1, 0.9), 1] : null));
      const done = !this.gauge && (l.inGrace || l.cue === 'done');
      const zone = done ? 'done' : this.pain > 0.3 ? 'over' : l.cue === 'dry' ? 'dry' : sweet ? (v > sweet[1] ? 'over' : v >= sweet[0] ? 'sweet' : 'low') : (v > 0.45 ? 'sweet' : 'low');
      this.el.gaugeFill.style.transform = `scaleY(${v.toFixed(3)})`;
      if (sweet && this.last.sweet !== sweet.join()) {
        this.last.sweet = sweet.join();
        this.el.gaugeBand.style.bottom = (sweet[0] * 100).toFixed(1) + '%'; this.el.gaugeBand.style.height = (Math.max(0.04, sweet[1] - sweet[0]) * 100).toFixed(1) + '%';
      }
      // which edge: the far side from the lesion if the lesion sits under the usual one
      const lefty = document.body.classList.contains('lefty'), edge = lefty ? k.x - k.r < 34 : k.x + k.r > R.cssW - 34;
      const sig = zone + (sweet ? 1 : 0) + l.id + (edge ? 'f' : '');
      if (sig !== this.last.ring || !this.gaugeOn) {
        this.last.ring = sig; this.gaugeOn = true;
        ga.className = `live ${zone}${sweet ? ' has-sweet' : ''}${edge ? ' flip' : ''}`;
        this.el.gaugeName.textContent = (LESIONS[l.want] || LESIONS[l.type] || { short: '' }).short;
      }
      this.setCue(l, k.y > R.cssH * 0.58);
    } else if (this.gaugeOn) this.hideGauge();
    this.cueT -= dt;
    if (!on || !l.cue) this.setCue(null);
    this.el.hand.classList.toggle('busy', this.squeezing);  // never cover the pore while it is being worked on
    this.pressure *= Math.exp(-dt * 10); this.tension *= Math.exp(-dt * 10); this.pain *= Math.exp(-dt * 6);
    // ---- slower stuff
    this.acc += dt;
    if (this.acc > 0.1) { this.acc = 0; if (this.mode === 'play') this.syncGoal(); }
    if (this.coachState) this.placeHand();
  }
  /** ?fps=1: frame time readout from the renderer's own rolling stats (called from the frame loop, real time) */
  showFps(sec) {
    const el = this.el.fps; if (!el) return;
    if (document.getElementById('fpsReadout')) { el.hidden = true; return; }      // the renderer draws its own, richer one
    this.fpsT += sec; if (this.fpsT < 0.5) return; this.fpsT = 0;
    const R = this.game.renderer, P = R.perf || (typeof R.stats === 'function' ? R.stats() : R.stats) || null;
    if (!P || typeof P.fps !== 'number') { el.hidden = true; return; }
    el.hidden = false;
    el.textContent = `${Math.round(P.fps)} fps · ${(P.ms || 1000 / P.fps).toFixed(1)} ms · ${Math.round((P.scale ?? R.scale ?? 1) * 100)}%${P.tier ? ' · ' + P.tier : ''}`;
  }

  // ---------------------------------------------------------------- juice
  /** Toasts queue up: ONE on screen at a time. A waiting toast shortens the current one (never below ~1.1 s on screen). */
  toast(text, kind = '', ms = 2300) {
    if (this.quiet) { if (kind === 'ach') (this.heldToasts || (this.heldToasts = [])).push({ text, kind, ms }); return; }   // ASMR mode: no chatter (achievements wait until it ends)
    const cur = this.toastCur, q = this.tq;
    if ((cur && cur.text === text) || q.some(t => t.text === text)) return;
    q.push({ text, kind, ms });
    while (q.length > 3) { const i = q.findIndex(t => t.kind === 'tip'); q.splice(i >= 0 ? i : 0, 1); }
    if (cur && !cur.leaving) { const left = Math.max(0, 1100 - (performance.now() - cur.at)); clearTimeout(cur.timer); cur.timer = setTimeout(cur.leave, left); }
    this.pumpToast();
  }
  pumpToast() {
    if (this.toastCur || !this.tq.length || this.bannerOn) return;
    // while a squeeze is on, only warnings are worth the player's eye (and they show low, in the hand zone); the rest waits
    let i = 0;
    if (this.squeezing) { i = this.tq.findIndex(t => t.kind === 'bad'); if (i < 0) return; }
    const host = this.el.toasts, q = this.tq.splice(i, 1)[0];
    const t = document.createElement('div');
    t.className = 'toast ' + q.kind; t.textContent = q.text; t.setAttribute('role', 'status');
    host.textContent = ''; host.appendChild(t);
    q.at = performance.now();
    q.leave = () => { if (q.leaving) return; q.leaving = true; t.classList.add('out'); setTimeout(() => { t.remove(); if (this.toastCur === q) this.toastCur = null; this.pumpToast(); }, 240); };
    q.timer = setTimeout(q.leave, this.tq.length ? Math.min(q.ms, 1500) : q.ms);
    this.toastCur = q;
  }
  /** drop everything that is waiting or showing (a new client, ASMR mode) */
  clearToasts() { this.tq.length = 0; const c = this.toastCur; if (c) { clearTimeout(c.timer); this.toastCur = null; } this.el.toasts.textContent = ''; }
  banner(html, ms = 3200) {
    if (this.quiet) return;
    const b = this.el.banner; b.innerHTML = html; b.classList.add('show');
    this.placeBanner();
    this.bannerOn = true; this.bannerAt = performance.now();
    clearTimeout(this._bt); this._bt = setTimeout(() => this.hideBanner(), ms);
  }
  /** the banner sits under the lesion chips, however many rows they wrap to */
  placeBanner() {
    try { const r = this.el.chips.getBoundingClientRect(), b = this.el.banner; b.style.top = r.height > 0 && r.bottom > 0 ? Math.round(r.bottom + 12) + 'px' : ''; } catch (_) { /* default spot */ }
  }
  hideBanner(now) {
    if (!this.bannerOn) return;
    this.bannerOn = false; clearTimeout(this._bt);
    const b = this.el.banner; b.classList.remove('show'); if (now) b.textContent = '';
    setTimeout(() => this.pumpToast(), now ? 0 : 220);
  }
  /** floating reward text. It is placed BESIDE the spot it belongs to (never on the lesion or on the jet above it) and
   *  rises there. Texts for one spot queue up (0.35 s apart, stacked).
   *  sub: '+840  x3' (a leading number counts up), note: one-line reason under it */
  floater(wx, wy, text, cls = '', sub = '', note = '') {
    if (this.mode !== 'play' || this.quiet) return;
    const now = performance.now(), key = Math.round(wx * 4) + ':' + Math.round(wy * 4);
    let q = this.fq.get(key);
    if (!q || now > q.until) { q = { n: 0, off: 0, until: 0, next: now }; this.fq.set(key, q); if (this.fq.size > 12) this.fq.delete(this.fq.keys().next().value); }
    const wait = Math.max(0, q.next - now), gen = this.fgen || 0; q.n++;
    q.next = now + wait + 350; q.until = q.next + 1100;
    const show = () => {
      if (this.mode !== 'play' || this.quiet || gen !== (this.fgen || 0)) return;
      const g = this.game, R = g.renderer, host = this.el.floaters, W = R.cssW, H = R.cssH;
      while (host.children.length >= 5) host.firstElementChild.remove();
      // what must stay visible: the lesion this belongs to (or the one being squeezed) plus the jet column above it
      let l = null, bd = 1e9;
      for (const x of g.lesions) { const d = Math.hypot(x.x - wx, x.y - wy); if (d < bd && d < x.r + 0.6) { bd = d; l = x; } }
      const k = l ? this.keepOut(l) : (() => { const s = R.worldToScreen(wx, wy); return { x: s.x, y: s.y, r: 46 }; })();
      const f = document.createElement('div');
      f.className = 'floater ' + cls; f.dataset.lid = l ? String(l.id) : '';
      f.style.setProperty('--tilt', ((Math.random() - 0.5) * 8).toFixed(1) + 'deg');
      const m = /^\+(\d+)(.*)$/.exec(sub || '');
      f.innerHTML = `<b>${text}</b>${sub ? `<span>${m ? '+<u>0</u>' + m[2] : sub}</span>` : ''}${note ? `<i>${note}</i>` : ''}`;
      // 1) beside the lesion, on the side with more room (the left-handed layout leans right: the hand comes in from the left)
      // 2) no room beside it (zoomed in on a phone): a corner next to the jet column, above the lesion when that is clear
      //    of the top bar, otherwise below it on the off-hand side (the thumb comes in from the other one)
      const lefty = document.body.classList.contains('lefty'), pad = 8, col = k.r * 0.5;
      const roomL = k.x - k.r - pad * 2, roomR = W - (k.x + k.r) - pad * 2 - 18;
      const side = Math.max(roomL, roomR) >= 92 ? (roomR > roomL + (lefty ? -30 : 30) ? 'r' : 'l') : '';
      const cornL = k.x - col - pad * 2, cornR = W - (k.x + col) - pad * 2 - 18;
      const corner = side ? '' : ((lefty ? cornR < 96 : cornL >= 96) ? 'l' : 'r');
      f.style.maxWidth = Math.max(96, Math.floor(side ? (side === 'r' ? roomR : roomL) : (corner === 'r' ? cornR : cornL))) + 'px';
      f.style.visibility = 'hidden';
      host.appendChild(f);
      const w = f.offsetWidth, h = f.offsetHeight, top = 150 + h * 1.1, bot = H - 178 - h / 2;
      let x, y;
      if (side) { x = side === 'r' ? k.x + k.r + pad + w / 2 : k.x - k.r - pad - w / 2; y = k.y - k.r * 0.35 + q.off; }
      else {
        x = corner === 'r' ? k.x + col + pad + w / 2 : k.x - col - pad - w / 2;
        const up = k.y - k.r - h / 2 - 8 - q.off;
        if (up >= top && !q.down) y = up;
        else { q.down = true; y = k.y + k.r + 10 + h / 2 + q.off; f.classList.add('drop'); }
      }
      q.off += h + 2;
      f.style.left = clamp(x, w / 2 + 4, W - w / 2 - 4).toFixed(0) + 'px'; f.style.top = clamp(y, top, Math.max(top, bot)).toFixed(0) + 'px';
      f.style.visibility = '';
      if (m) {                                         // the points count up
        const u = f.querySelector('u'), to = +m[1], t0 = performance.now();
        if (document.body.classList.contains('reduce-motion')) u.textContent = to;
        else { const tick = (t) => { const kk = clamp((t - t0) / 520, 0, 1); u.textContent = Math.round(to * (1 - Math.pow(1 - kk, 3)) / 10) * 10; if (kk < 1 && f.isConnected) requestAnimationFrame(tick); else u.textContent = to; }; requestAnimationFrame(tick); }
      }
      setTimeout(() => f.remove(), cls.startsWith('grade') ? 2100 : 1500);
    };
    if (wait > 8) setTimeout(show, wait); else show();
  }
  /** ASMR mode: every piece of HUD goes away (the exit dot stays) */
  setQuiet(on) {
    this.quiet = !!on;
    document.body.classList.toggle('asmr', this.quiet);
    if (this.quiet) { this.clearToasts(); this.hideBanner(true); this.hideGauge(); this.setCue(null); this.el.floaters.textContent = ''; }
    else if (this.heldToasts && this.heldToasts.length) { const h = this.heldToasts.splice(0); setTimeout(() => { for (const t of h) this.toast(t.text, t.kind, t.ms); }, 400); }
  }
  /** the framed still of "Máy ảnh". data: { url, title, sub, line, stamp } or null to close */
  photoCard(data) {
    const el = this.el.photo; if (!el) return;
    if (!data) { el.hidden = true; el.innerHTML = ''; return; }
    el.innerHTML = `<div class="polaroid" role="dialog" aria-label="Ảnh vừa chụp">
      <div class="pic">${data.url ? `<img src="${data.url}" alt="Ảnh chụp làn da">` : '<span class="nopic">Máy ảnh bị mờ ống kính rồi…</span>'}<span class="stamp">NẶN ĐÃ</span></div>
      <button class="cap" data-act="photoLine" aria-label="Đổi lời đề"><b>${data.line}</b><small>${data.title} · ${data.sub}</small><em>${data.stamp}</em></button>
    </div>
    <p class="hint">Chụp màn hình để khoe nhé. Chạm lời đề để đổi câu.</p>
    <div class="row"><button class="btn" data-act="photo">${ICON.camera}<span>Chụp lại</span></button><button class="cta small" data-act="photoClose"><span>Xong</span></button></div>`;
    el.hidden = false;
  }

  // ---------------------------------------------------------------- tutorial coach marks
  /** state: { text, gesture: 'hold'|'pump'|'pinch'|'swipe'|null, lesion, tool, step, total } or null */
  coach(state) {
    this.coachState = state;
    const c = this.el.coach;
    if (!state) { c.hidden = true; this.el.hand.className = ''; this.last.tray = ''; this.refreshTray(); return; }
    c.hidden = false;
    this.el.coachText.textContent = state.text;
    // progress as dots (a "1/8" badge made the lesson look long before it began)
    this.el.coachStep.innerHTML = state.total ? Array.from({ length: state.total }, (_, i) => `<i class="${i + 1 < state.step ? 'done' : i + 1 === state.step ? 'on' : ''}"></i>`).join('') : '';
    this.el.coachStep.setAttribute('aria-label', state.total ? `Bước ${state.step} trên ${state.total}` : '');
    this.el.hand.className = state.gesture ? 'show ' + state.gesture : '';
    c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop');
    this.last.tray = ''; this.refreshTray();
    this.placeHand();
  }
  placeHand() {
    const st = this.coachState; if (!st || !st.gesture || !st.lesion) return;
    const R = this.game.renderer, s = R.worldToScreen(st.lesion.x, st.lesion.y);
    const k = clamp(st.lesion.r * R.pxPerUnit() / 46, 0.75, 2.2);
    this.el.hand.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`;
    this.el.hand.style.setProperty('--k', k.toFixed(2));
  }
}
