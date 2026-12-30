import { clamp } from './config.js';
import { LESIONS, LESION_ORDER, TOOLS, TOOL_ORDER, fmtMl, fmtInt, streakOf, comboMult } from './game/data.js';
import { ICON } from './game/icons.js';
import { SCREENS, titleHTML, isFirstRun } from './game/screens.js';
import { shareableFile } from './mobile.js';
const $ = (id) => document.getElementById(id);
export class Hud {
constructor(game) {
this.game = game;
this.el = {
hud: $('hud'), pct: $('cleanPct'), goalArc: $('goalArc'), goalLabel: $('goalLabel'), ml: $('ml'), chips: $('chips'), combo: $('combo'),
tray: $('tray'), toolbox: $('toolbox'), done: $('btnDone'), skip: $('btnSkip'), view: $('btnView'), gauge: $('gauge'), gaugeFill: $('gaugeFill'), gaugeBand: $('gaugeBand'), gaugeName: $('gaugeName'), fps: $('fps'), photo: $('photo'),
floaters: $('floaters'), toasts: $('toasts'), cue: $('cue'), coach: $('coach'), coachText: $('coachText'), coachStep: $('coachStep'), hand: $('hand'),
title: $('title'), sheet: $('sheet'), card: $('sheetCard'), loading: $('loading'), loadingText: $('loadingText'), veil: $('veil'), banner: $('banner'),
};
this.pressure = 0; this.tension = 0; this.pain = 0; this.target = null; this.ringOn = false;
this.last = { pct: -1, ml: '', chips: '', combo: -1, done: null, ring: '' };
this.sheets = []; this.coachState = null; this.mlShown = 0; this.acc = 0; this.tipSeen = {}; this.gauge = null;
this.cueId = ''; this.cueTool = null; this.cueT = 0; this.fq = new Map(); this.touch = false;
this.tq = []; this.toastCur = null; this.bannerOn = false; this.quiet = false; this.fpsT = 0; this.note = null; this.guideTool = null;
try { this.touch = matchMedia('(pointer: coarse)').matches; } catch (_) { }
if (!this.el.cue) { try { const c = document.createElement('div'); c.id = 'cue'; $('anchors').appendChild(c); this.el.cue = c; } catch (_) { this.el.cue = null; } }
const bus = game.bus;
bus.on('pressure', (e) => { this.pressure = Math.max(this.pressure, e.value || 0); this.tension = Math.max(this.tension, e.tension || 0); this.pain = Math.max(this.pain, e.pain || 0); if (e.lesion) this.target = e.lesion; this.gauge = e.lance && e.range ? e.range : null; });
bus.on('lance', () => this.toast('Đã chích mở đường, giờ bóp thôi!', 'good'));
bus.on('cleared', () => { this.tq = this.tq.filter(t => t.kind !== 'tip' && !/^Ngăn \d/.test(t.text) && !/giờ bóp thôi/.test(t.text)); });
bus.on('combo', (e) => this.showCombo(e.combo, e.broken));
bus.on('level:start', (e) => { this.showCombo(e && e.session ? e.session.combo || 0 : 0, false); this.fq.clear(); this.setCue(null); this.el.floaters.textContent = ''; });
const away = () => { if (this.bannerOn && performance.now() - this.bannerAt > 250) this.hideBanner(); };
try { $('view').addEventListener('pointerdown', away, { passive: true }); $('view').addEventListener('touchstart', away, { passive: true }); } catch (_) { }
document.addEventListener('pointerup', (ev) => {
const t = ev.target;
if (this.mode === 'title' && !this.sheets.length && (t === document.body || t === this.el.title || t === $('view')) && isFirstRun(game)) game.act.play();
}, { passive: true });
bus.on('toolChange', (e) => {
this.boxOpen = false; this.refreshTray();
const tip = TOOLS[e.id]?.tip, n = this.tipSeen[e.id] || 0;
if (tip && n < 2 && game.playing && !game.tutorial?.active) { this.tipSeen[e.id] = n + 1; this.toast(tip, 'tip', 4200); }
});
bus.on('strip', (e) => {
if (!game.playing) return;
if (e.phase === 'done' && e.miss) this.toast('Trượt rồi! Dán miếng lột ngay lên đám chấm lấm tấm nhé.', 'bad', 3200);
});
const fire = (b) => { const fn = game.act[b.dataset.act]; if (fn) fn(b.dataset.arg, b); };
const press = new Map(); let eaten = [];
document.addEventListener('pointerdown', (ev) => {
if (ev.pointerType === 'mouse') { eaten = []; return; }
const b = ev.target.closest && ev.target.closest('[data-act]');
if (b && !b.disabled) press.set(ev.pointerId, { b, x: ev.clientX, y: ev.clientY, t: performance.now() });
}, true);
document.addEventListener('pointerup', (ev) => {
const p = press.get(ev.pointerId); if (!p) return; press.delete(ev.pointerId);
let b = p.b;
if (!b.isConnected) {
const at = document.elementFromPoint(ev.clientX, ev.clientY), nb = at && at.closest ? at.closest('[data-act]') : null;
if (!nb || nb.dataset.act !== b.dataset.act || nb.dataset.arg !== b.dataset.arg) return;
b = nb;
}
if (b.disabled || Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 12 || performance.now() - p.t > 1500) return;
const r = b.getBoundingClientRect();
if (ev.clientX < r.left - 6 || ev.clientX > r.right + 6 || ev.clientY < r.top - 6 || ev.clientY > r.bottom + 6) return;
const e = { x: ev.clientX, y: ev.clientY, t: Infinity }; eaten.push(e); if (eaten.length > 4) eaten.shift();
try { fire(b); } finally { e.t = performance.now() + 2500; }
}, true);
document.addEventListener('pointercancel', (ev) => press.delete(ev.pointerId), true);
document.addEventListener('click', (ev) => {
const now = performance.now(); eaten = eaten.filter(e => now <= e.t);
const hit = ev.detail !== 0 ? eaten.findIndex(e => Math.hypot(ev.clientX - e.x, ev.clientY - e.y) < 30) : -1;
if (hit >= 0) { eaten.splice(hit, 1); ev.preventDefault(); ev.stopPropagation(); return; }
const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
ev.preventDefault();
fire(b);
}, true);
const sweep = (keep) => { for (const f of [...this.el.floaters.children]) if (f.dataset.lid !== keep && !f.classList.contains('bye')) { f.classList.add('bye'); setTimeout(() => f.remove(), 180); } };
bus.on('grab', (e) => { this.toolbox(false); if (this.chipsOpen) this.moreChips(); if (e && e.lesion) sweep(String(e.lesion.id)); });
$('view').addEventListener('pointerdown', () => this.toolbox(false));
bus.on('toolChange', () => { this.fgen = (this.fgen || 0) + 1; sweep(''); });
document.addEventListener('input', (ev) => {
const t = ev.target; if (!t.dataset || !t.dataset.setting) return;
game.act.setting(t.dataset.setting, t.type === 'checkbox' ? t.checked : parseFloat(t.value));
if (t.type === 'range') { t.style.setProperty('--v', (t.value * 100).toFixed(0) + '%'); if (t.dataset.setting === 'goreLevel') { const g = game.save.settings.gore; for (const b of this.el.card.querySelectorAll('[data-arg^="gore:"]')) { const on = b.dataset.arg === 'gore:' + g; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); } } const o = t.closest('.field')?.querySelector('output'); if (o && t.dataset.words) { const w = t.dataset.words.split('|'); o.textContent = w[Math.min(w.length - 1, Math.floor(t.value * w.length))]; } }
});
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
setMode(mode) {
this.mode = mode; this.boxOpen = this.chipsOpen = false;
document.body.dataset.mode = mode;
this.el.hud.hidden = mode !== 'play';
this.el.title.hidden = mode !== 'title';
if (mode === 'title') this.el.title.innerHTML = titleHTML(this.game);
if (mode !== 'play') { this.note = null; this.guideTool = null; this.coach(null); this.hideGauge(); this.setCue(null); this.hideBanner(true); this.el.floaters.textContent = ''; this.clearToasts(); this.el.toasts.classList.remove('low'); this.squeezing = false; }
}
loading(on, text) {
if (text) this.el.loadingText.textContent = text;
this.el.loading.classList.toggle('gone', !on);
if (!on) setTimeout(() => { if (this.el.loading.classList.contains('gone')) this.el.loading.hidden = true; }, 600); else this.el.loading.hidden = false;
}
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
const ba = card.querySelector('.ba');
if (ba && !keepScroll) { ba.style.setProperty('--p', '100%'); setTimeout(() => { if (ba.isConnected && !ba.classList.contains('touched')) { ba.classList.add('go'); ba.style.setProperty('--p', '50%'); } }, 700); }
}
rerender() {
if (this.sheets.length) this.renderSheet(true);
if (this.mode === 'title') this.el.title.innerHTML = titleHTML(this.game);
this.refreshTray();
}
refresh() { this.refreshTray(); this.last.chips = ''; this.last.pct = -1; this.syncGoal(true); this.showCombo(this.game.session ? this.game.session.combo || 0 : 0, false); }
refreshTray() {
const g = this.game, tray = this.el.tray; if (!tray) return;
const all = TOOL_ORDER.filter(id => g.tools && g.tools[id] && g.toolAvailable(id)), ids = this.trayIds(all), more = all.length > ids.length;
const sig = all.join() + '|' + ids.join() + (this.boxOpen ? '+' : '') + '|' + g.toolId + '|' + (this.coachState?.tool || '') + '|' + (this.cueTool || '') + '|' + (this.guideTool || '');
if (sig === this.last.tray) return; this.last.tray = sig;
const btn = (id) => `<button data-act="tool" data-arg="${id}" class="${id === g.toolId ? 'on' : ''}${this.coachState?.tool === id || ((this.cueTool === id || this.guideTool === id) && id !== g.toolId) ? ' hint' : ''}" aria-label="${TOOLS[id].name}" aria-pressed="${id === g.toolId}">${ICON[id]}<span>${TOOLS[id].name}</span>${g.session?.borrowed.includes(id) ? '<em>mượn</em>' : ''}</button>`;
tray.innerHTML = ids.map(btn).join('') + (more ? `<button data-act="toolbox" class="more${this.boxOpen ? ' open' : ''}" aria-expanded="${!!this.boxOpen}" aria-label="Tất cả dụng cụ">${ICON.grid}<span>Thêm</span></button>` : '');
if (this.el.toolbox) { this.el.toolbox.hidden = !(this.boxOpen && more); this.el.toolbox.innerHTML = this.boxOpen && more ? all.map(btn).join('') : ''; }
tray.classList.toggle('many', ids.length + more > 4);
const on = tray.querySelector('.on'); if (on && on.scrollIntoView && ids.length > 5) { try { on.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (_) { } }
}
trayIds(all) {
if (all.length <= 5) return all;
const g = this.game, counts = (g.spec && g.spec.counts) || {}, score = {}, add = (id, n) => { score[id] = (score[id] || 0) + n; };
for (const t in counts) {
const L = LESIONS[t]; if (!L || !counts[t]) continue;
if (L.prep) add(L.prep, 6); if (L.w >= 2.5) add('compress', 5);
L.best.forEach((id, i) => add(id, (3 - i) * (L.w || 1))); L.ok.forEach((id) => add(id, 0.3));
}
for (const id of g.session?.borrowed || []) add(id, 3);
const fixed = ['fingers', 'wipe'], pick = all.filter(id => !fixed.includes(id)).sort((a, b) => (score[b] || 0) - (score[a] || 0)).slice(0, 3);
const must = [g.toolId, this.coachState?.tool, this.cueTool, this.guideTool].filter(id => id && all.includes(id) && !fixed.includes(id));
for (const id of must) if (!pick.includes(id)) { let i = pick.length - 1; while (i > 0 && must.includes(pick[i])) i--; pick[i] = id; }
return all.filter(id => fixed.includes(id) || pick.includes(id));
}
toolbox(on = !this.boxOpen) { if (!!this.boxOpen === !!on) return; this.boxOpen = !!on; this.refreshTray(); }
moreChips() { this.chipsOpen = !this.chipsOpen; this.last.chips = ''; this.syncGoal(); }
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
const kinds = LESION_ORDER.filter(t => p.left[t]), cut = kinds.length > 3 && !this.chipsOpen;
const html = (cut ? kinds.slice(0, 2) : kinds).map(t => `<button type="button" class="chip${LESIONS[t].leave ? ' leave' : ''}" data-act="where" data-arg="${t}" aria-label="${LESIONS[t].name}: còn ${p.left[t]}. Chạm để xem ở đâu và nặn thế nào"><i style="background:${LESIONS[t].dot}"></i>${LESIONS[t].short}<b>${LESIONS[t].leave ? 'để yên' : '×' + p.left[t]}</b></button>`).join('') + (cut ? `<button type="button" class="chip plus" data-act="moreChips" aria-label="Xem hết các loại còn lại">+${kinds.length - 2} loại</button>` : '');
this.el.chips.innerHTML = p.allDone && !zen ? `<button type="button" class="chip ok" data-act="where" data-arg="mess">${ICON.check}Sạch mụn rồi!</button>` + html : html;
if (this.bannerOn) this.placeBanner();
}
const done = !zen && p.allDone;
if (done !== L.done) { L.done = done; this.el.done.classList.toggle('show', done); this.el.done.tabIndex = done ? 0 : -1; }
if (this.el.skip) { const skip = !done && !zen && !!(g.guide && g.guide.skipOn) && !(g.tutorial && g.tutorial.active); if (skip !== L.skip) { L.skip = skip; this.el.skip.classList.toggle('show', skip); this.el.skip.tabIndex = skip ? 0 : -1; } }
if (this.el.view) {
const R = g.renderer, far = g.overviewDist || R.maxDist;
let off = false;
if (R.cam.dist >= far * 0.72) { const W = R.cssW, H = R.cssH; for (const l of g.lesions) { const sc = R.worldToScreen(l.x, l.y); if (sc.x < 0 || sc.x > W || sc.y < 0 || sc.y > H) { off = true; break; } } }
const zoomed = (off || R.cam.dist < far * 0.72) && !(g.tool && (g.tool.lesion || g.tool.pt || g.tool.h)) && !(g.director && g.director.held) && !(g.input && g.input.points.size);
if (zoomed !== L.view) { L.view = zoomed; this.el.view.classList.toggle('show', zoomed); this.el.view.tabIndex = zoomed ? 0 : -1; }
}
if (s.ml < this.mlShown) this.mlShown = s.ml;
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
const up = tier && tier.name !== this.comboTier && n > (this.comboN || 0);
this.comboTier = tier ? tier.name : ''; this.comboN = n;
c.className = 'show' + hot; void c.offsetWidth; c.classList.add(up ? 'tier' : 'bump');
} else { this.comboTier = ''; this.comboN = 0; c.className = broken ? 'show broken' : ''; if (broken) setTimeout(() => { if (c.classList.contains('broken')) c.className = ''; }, 500); else c.textContent = ''; }
}
hideGauge() { if (this.gaugeOn) { this.gaugeOn = false; this.el.gauge.className = ''; } }
hideRing() { this.hideGauge(); }
cueText(l) {
const id = l.cue, needs = l.t && l.t.needsOpen;
if (l.text) return l.text;
switch (id) {
case 'dry': return 'Nhả ra rồi bóp lại!';
case 'stuck': return this.touch ? 'Kẹt rồi: lắc ngón hoặc kẹp hai ngón!' : 'Kẹt rồi: lắc chuột hoặc nhấp nhịp!';
case 'sealed': return needs ? (l.warmth > 0.3 ? 'Mềm rồi: dùng Kim chích mở đường' : 'Nang sâu: chườm ấm, rồi dùng Kim chích') : 'Chưa có đường ra: dùng Kim chích';
case 'unripe': return 'Chưa chín: chườm ấm hoặc bôi gel';
case 'tweeze': return 'Dùng Nhíp kẹp sợi lông rồi kéo';
case 'done': return 'Sạch rồi, nhả tay thôi!';
case 'filament': return l.cueTool ? 'Sợi lì quá: giữ thêm chút, hoặc dán Miếng lột cho nhanh' : 'Giữ thêm chút nữa, sợi đang trồi lên';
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
el.className = 'show ' + (id === 'guide' ? 'guide' : id === 'done' ? 'good' : id === 'dry' || id === 'stuck' ? 'act' : 'need');
void el.offsetWidth; el.classList.add('pop');
}
this.cueT = 0.45;
el.classList.toggle('top', !!top);
const tool = l.cueTool || null;
if (tool !== this.cueTool) { this.cueTool = tool; this.refreshTray(); }
} else if (this.cueId && (this.cueT <= 0 || this.quiet)) {
this.cueId = ''; el.className = '';
if (this.cueTool) { this.cueTool = null; this.refreshTray(); }
}
}
keepOut(l) {
const R = this.game.renderer, s = R.worldToScreen(l.x, l.y);
return { x: s.x, y: s.y, r: clamp(l.r * R.pxPerUnit() * 1.15 + 14, 40, Math.min(R.cssW, R.cssH) * 0.3) };
}
update(dt) {
const g = this.game, R = g.renderer;
const l = this.target, on = this.pressure > 0.03 && l && this.mode === 'play' && !this.quiet;
const was = this.squeezing;
this.squeezing = this.pressure > 0.03 && !!l && this.mode === 'play';
if (this.squeezing !== was) {
this.el.toasts.classList.toggle('low', this.squeezing && this.keepOut(l).y <= R.cssH * 0.58);
if (!this.squeezing) setTimeout(() => this.pumpToast(), 350);
else if (this.toastCur && this.toastCur.kind !== 'bad' && !this.toastCur.leaving) { clearTimeout(this.toastCur.timer); this.toastCur.timer = setTimeout(this.toastCur.leave, 500); }
}
if (on) {
const k = this.keepOut(l), ga = this.el.gauge, v = clamp(this.pressure, 0, 1);
const need = l.cleared || l.drained ? null : (typeof l.t?.yield === 'number' ? l.t.yield : null);
const sweet = this.gauge || (l.sweet !== undefined ? l.sweet : (need !== null ? [clamp(need, 0.1, 0.9), 1] : null));
const done = !this.gauge && (l.inGrace || l.cue === 'done');
const zone = done ? 'done' : this.pain > 0.3 ? 'over' : l.cue === 'dry' ? 'dry' : sweet ? (v > sweet[1] ? 'over' : v >= sweet[0] ? 'sweet' : 'low') : (v > 0.45 ? 'sweet' : 'low');
this.el.gaugeFill.style.transform = `scaleY(${v.toFixed(3)})`;
if (sweet && this.last.sweet !== sweet.join()) {
this.last.sweet = sweet.join();
this.el.gaugeBand.style.bottom = (sweet[0] * 100).toFixed(1) + '%'; this.el.gaugeBand.style.height = (Math.max(0.04, sweet[1] - sweet[0]) * 100).toFixed(1) + '%';
}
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
if (!on || !l.cue) { const n = this.note; if (n && !this.squeezing && this.mode === 'play') this.setCue(n, !!n.top); else this.setCue(null); }
if (g.guide) g.guide.place(this.squeezing);
this.el.hand.classList.toggle('busy', this.squeezing);
this.pressure *= Math.exp(-dt * 10); this.tension *= Math.exp(-dt * 10); this.pain *= Math.exp(-dt * 6);
this.acc += dt;
if (this.acc > 0.1) { this.acc = 0; if (this.mode === 'play') this.syncGoal(); }
if (this.coachState) this.placeHand();
}
showFps(sec) {
const el = this.el.fps; if (!el) return;
if (document.getElementById('fpsReadout')) { el.hidden = true; return; }
this.fpsT += sec; if (this.fpsT < 0.5) return; this.fpsT = 0;
const R = this.game.renderer, P = R.perf || (typeof R.stats === 'function' ? R.stats() : R.stats) || null;
if (!P || typeof P.fps !== 'number') { el.hidden = true; return; }
el.hidden = false;
el.textContent = `${Math.round(P.fps)} fps · ${(P.ms || 1000 / P.fps).toFixed(1)} ms · ${Math.round((P.scale ?? R.scale ?? 1) * 100)}%${P.tier ? ' · ' + P.tier : ''}`;
}
toast(text, kind = '', ms = 2300) {
if (this.quiet) { if (kind === 'ach') (this.heldToasts || (this.heldToasts = [])).push({ text, kind, ms }); return; }
const cur = this.toastCur, q = this.tq;
if ((cur && cur.text === text) || q.some(t => t.text === text)) return;
q.push({ text, kind, ms });
while (q.length > 2) { const i = q.findIndex(t => t.kind === 'tip'); q.splice(i >= 0 ? i : 0, 1); }
if (cur && !cur.leaving) { const left = Math.max(0, 1100 - (performance.now() - cur.at)); clearTimeout(cur.timer); cur.timer = setTimeout(cur.leave, left); }
this.pumpToast();
}
pumpToast() {
if (this.toastCur || !this.tq.length || this.bannerOn) return;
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
clearToasts() { this.tq.length = 0; const c = this.toastCur; if (c) { clearTimeout(c.timer); this.toastCur = null; } this.el.toasts.textContent = ''; }
banner(html, ms = 3200) {
if (this.quiet) return;
const b = this.el.banner; b.innerHTML = html; b.classList.add('show');
this.placeBanner();
this.bannerOn = true; this.bannerAt = performance.now();
clearTimeout(this._bt); this._bt = setTimeout(() => this.hideBanner(), ms);
}
placeBanner() {
try { const r = this.el.chips.getBoundingClientRect(), b = this.el.banner; b.style.top = r.height > 0 && r.bottom > 0 ? Math.round(r.bottom + 12) + 'px' : ''; } catch (_) { }
}
hideBanner(now) {
if (!this.bannerOn) return;
this.bannerOn = false; clearTimeout(this._bt);
const b = this.el.banner; b.classList.remove('show'); if (now) b.textContent = '';
setTimeout(() => this.pumpToast(), now ? 0 : 220);
}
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
while (host.children.length >= 3) host.firstElementChild.remove();
let l = null, bd = 1e9;
for (const x of g.lesions) { const d = Math.hypot(x.x - wx, x.y - wy); if (d < bd && d < x.r + 0.6) { bd = d; l = x; } }
const k = l ? this.keepOut(l) : (() => { const s = R.worldToScreen(wx, wy); return { x: s.x, y: s.y, r: 46 }; })();
const f = document.createElement('div');
f.className = 'floater ' + cls; f.dataset.lid = l ? String(l.id) : '';
f.style.setProperty('--tilt', ((Math.random() - 0.5) * 8).toFixed(1) + 'deg');
const m = /^\+(\d+)(.*)$/.exec(sub || '');
f.innerHTML = `<b>${text}</b>${sub ? `<span>${m ? '+<u>0</u>' + m[2] : sub}</span>` : ''}${note ? `<i>${note}</i>` : ''}`;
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
if (m) {
const u = f.querySelector('u'), to = +m[1], t0 = performance.now();
if (document.body.classList.contains('reduce-motion')) u.textContent = to;
else { const tick = (t) => { const kk = clamp((t - t0) / 520, 0, 1); u.textContent = Math.round(to * (1 - Math.pow(1 - kk, 3)) / 10) * 10; if (kk < 1 && f.isConnected) requestAnimationFrame(tick); else u.textContent = to; }; requestAnimationFrame(tick); }
}
setTimeout(() => f.remove(), cls.startsWith('grade') ? 2100 : 1500);
};
if (wait > 8) setTimeout(show, wait); else show();
}
setQuiet(on) {
this.quiet = !!on;
document.body.classList.toggle('asmr', this.quiet);
if (this.quiet) { this.clearToasts(); this.hideBanner(true); this.hideGauge(); this.setCue(null); this.el.floaters.textContent = ''; }
else if (this.heldToasts && this.heldToasts.length) { const h = this.heldToasts.splice(0); setTimeout(() => { for (const t of h) this.toast(t.text, t.kind, t.ms); }, 400); }
}
photoCard(data) {
const el = this.el.photo; if (!el) return;
if (!data) { el.hidden = true; el.innerHTML = ''; this.photoFile = null; this.photoUrl = ''; return; }
if (data.url !== this.photoUrl) { this.photoUrl = data.url; this.photoFile = shareableFile(data.url); }
const share = !!this.photoFile;
el.innerHTML = `<div class="polaroid" role="dialog" aria-label="Ảnh vừa chụp">
      <div class="pic">${data.url ? `<img src="${data.url}" alt="Ảnh chụp làn da">` : '<span class="nopic">Máy ảnh bị mờ ống kính rồi…</span>'}<span class="stamp">NẶN ĐÃ</span></div>
      <button class="cap" data-act="photoLine" aria-label="Đổi lời đề"><b>${data.line}</b><small>${data.title} · ${data.sub}</small><em>${data.stamp}</em></button>
    </div>
    <p class="hint">${share ? 'Chạm lời đề để đổi câu.' : this.touch ? 'Nhấn giữ ảnh để lưu, hoặc chụp màn hình để khoe. Chạm lời đề để đổi câu.' : 'Chụp màn hình để khoe nhé. Chạm lời đề để đổi câu.'}</p>
    <div class="row"><button class="btn" data-act="photo">${ICON.camera}<span>Chụp lại</span></button>${share ? '<button class="btn" data-share><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 7.5 12 3.5l4 4M6 11.5v7a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-7"/></svg><span>Chia sẻ</span></button>' : ''}<button class="cta small" data-act="photoClose"><span>Xong</span></button></div>`;
el.hidden = false;
}
coach(state) {
this.coachState = state;
const c = this.el.coach;
if (!state) { c.hidden = true; this.el.hand.className = ''; this.last.tray = ''; this.refreshTray(); return; }
c.hidden = false;
this.el.coachText.textContent = state.text;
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
