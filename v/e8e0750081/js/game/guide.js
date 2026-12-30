import { CONFIG, clamp } from '../config.js';
import { LESIONS, TOOLS } from './data.js';
import { retire } from './compat.js';
const HINT_AT = 20, HINT_EVERY = 20, SKIP_AT = 45, SHOW_FOR = 9;
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export class Guide {
constructor(game) {
this.game = game;
this.ringEl = document.getElementById('ring'); this.edgeEl = document.getElementById('edges');
this.noteObj = { cue: 'guide', text: '', cueTool: null, top: false };
this.reset();
game.bus.on('level:start', () => this.reset());
game.bus.on('cleared', (e) => { if (e && e.lesion === this.target) this.drop(); this.skipOn = false; this.idle = 0; this.nextAt = HINT_AT; });
game.bus.on('toolChange', () => { if (this.target && this.showT > 0) { const how = this.howTo(this.target); this.text = how.text; this.tool = how.tool; } });
game.bus.on('mode', (e) => { if (!e || e.mode !== 'play') this.drop(); });
game.bus.on('strip', (e) => { if (e && e.phase === 'done' && e.miss && game.playing) this.point(e.miss, { quiet: true }); });
}
reset() { this.idle = 0; this.sig = ''; this.nextAt = HINT_AT; this.skipOn = false; this.edgeSig = ''; this.drop(); }
drop() { this.target = null; this.text = ''; this.tool = null; this.showT = 0; if (this.game.hud) { this.game.hud.note = null; this.setTool(null); } if (this.ringEl) this.ringEl.className = ''; }
setTool(id) { const h = this.game.hud; if (h && h.guideTool !== id) { h.guideTool = id; h.refreshTray(); } }
required(l) { return !!l && !l.cleared && !this.game.scorer.leave(l); }
left(type) { return this.game.lesions.filter(l => !l.cleared && (!type || (l.want || l.type) === type)); }
nearest(list) {
const c = this.game.renderer.cam; let best = null, bd = 1e9;
for (const l of list) { const d = Math.hypot(l.x - c.x, l.y - c.y); if (d < bd) { bd = d; best = l; } }
return best;
}
smear() {
const g = this.game, cells = new Map();
const add = (x, y) => { if (!isFinite(x) || !isFinite(y)) return; const k = Math.round(x / 1.2) + ':' + Math.round(y / 1.2); let c = cells.get(k); if (!c) cells.set(k, c = { n: 0, x: 0, y: 0 }); c.n++; c.x += x; c.y += y; };
try { const F = g.fluid; for (let i = 0; i < (F.nL || 0); i++) add(F.lx[i], F.ly[i]); } catch (_) { }
try { for (const st of g.strands.list || []) { const nd = st && !st.dead && !st.wiped && st.nodes && st.nodes[0]; if (nd) add(nd.x, nd.y); } } catch (_) { }
let best = null; for (const c of cells.values()) if (!best || c.n > best.n) best = c;
return best ? { x: best.x / best.n, y: best.y / best.n, r: 0.75, mess: true } : null;
}
howTo(l) {
const g = this.game, has = (id) => !!g.toolAvailable(id), heat = has('compress') ? 'compress' : has('steamer') ? 'steamer' : null, type = l.want || l.type, info = LESIONS[type] || LESIONS[l.type] || {};
let tool = 'fingers', move = 'ấn giữ lên nốt, miết nhẹ cho tới khi ra hết';
if (l.mess) { tool = 'wipe'; move = 'vuốt qua lại chỗ bẩn này (hoặc bấm Xong luôn cũng được)'; }
else if (g.scorer.leave(l)) return { tool: has('gel') ? 'gel' : null, text: has('gel') ? 'Mụn sẩn chưa chín: đừng nặn. Chọn Gel dịu → thoa lên cho bớt đỏ' : 'Mụn sẩn chưa chín: cứ để yên, đừng nặn nhé' };
else if (type === 'filaments' || l.type === 'filaments') {
if (has('strip')) { tool = 'strip'; move = 'chạm lên đám chấm để dán, chờ khô rồi kéo ngang'; } else move = 'ấn giữ lên đám chấm cho tới khi sợi trồi hết';
} else if (type === 'cam') {
if (has('vacuum')) { tool = 'vacuum'; move = 'áp đầu hút lên đám hạt và giữ'; } else if (has('sonic')) { tool = 'sonic'; move = 'rê qua rê lại trên đám hạt'; } else move = 'ấn giữ lên đám hạt cho tới khi trồi hết';
} else {
const sealed = !l.opened && !l.drained && (info.prep === 'lancet' || (l.t && l.t.needsOpen));
if (sealed && l.t && l.t.needsOpen && (l.warmth || 0) < 0.25 && heat) { tool = heat; move = 'áp lên nốt vài giây cho mềm, rồi mới chích'; }
else if (sealed && has('lancet')) { tool = 'lancet'; move = 'chạm nhanh lên nốt để mở đường, rồi bóp'; }
else if (type === 'ingrown' && has('tweezers')) { tool = 'tweezers'; move = 'kẹp sợi lông rồi kéo ra từ từ'; }
else if ((l.ripeness ?? 1) < 0.6 && heat) { tool = heat; move = 'áp lên nốt vài giây cho chín, rồi nặn'; }
else if (g.toolId === 'extractor' && has('extractor') && (info.best || []).concat(info.ok || []).includes('extractor')) { tool = 'extractor'; move = 'đặt vòng thép lên nốt, ấn xuống rồi miết qua lại'; }
else if (['vacuum', 'sonic'].includes(g.toolId) && (info.best || []).concat(info.ok || []).includes(g.toolId)) { tool = g.toolId; move = tool === 'vacuum' ? 'áp đầu hút lên nốt và giữ' : 'rê qua rê lại trên nốt'; }
else if (type === 'twin') move = 'nặn từng đầu một, xong đầu này thì bóp tiếp đầu kia';
else if (type === 'blackhead' || type === 'winer' || type === 'amber') move = 'ấn giữ lên nốt và nhấp nhịp cho nhân trồi ra';
}
return { tool, text: g.toolId === tool ? cap(move) : `Chọn ${TOOLS[tool].name} → ${move}` };
}
point(l, opts = {}) {
const g = this.game, R = g.renderer, d = g.director; if (!l) return false;
const how = this.howTo(l);
this.target = l; this.text = how.text; this.tool = how.tool; this.showT = SHOW_FOR;
try {
R.updateCamera();
const s = R.worldToScreen(l.x, l.y), px = l.r * R.pxPerUnit(), W = R.cssW, H = R.cssH;
const seen = s.x > 36 && s.x < W - 36 && s.y > 150 && s.y < H - 200;
if (!seen || px < 15 || px > Math.min(W, H) * 0.45) {
const fill = l.mess ? 0.3 : clamp(0.2 + 0.1 * l.r, 0.2, 0.34);
const dist = px >= 15 && px <= Math.min(W, H) * 0.45 ? R.cam.dist : d.distFor(l, fill);
d.goal = { x: l.x, y: l.y - 0.15 * (dist / R.maxDist), dist }; d.home = null; d._home0 = null; d.goalRate = 3.2; d.lostCheck = false; d.bcam = null; d.frame = null;
}
} catch (_) { }
this.place(false);
return true;
}
where(arg) {
const g = this.game; if (!g.playing) return false;
let l = null;
if (typeof arg === 'string' && arg.startsWith('id:')) l = g.lesions.find(x => x.id === +arg.slice(3) && !x.cleared) || null;
else if (arg === 'mess') return this.pointMess();
else l = this.nearest(this.left(arg));
if (!l) l = this.nearest(this.left().filter(x => this.required(x)));
return l ? this.point(l) : this.pointMess();
}
pointMess() {
const g = this.game, p = g.scorer.progress(), sm = p.mess > 0.03 ? this.smear() : null;
if (sm) return this.point(sm);
this.drop();
g.hud.toast(p.allDone ? 'Sạch bong rồi! Bấm Xong để tiễn khách.' : 'Da đang sạch. Nặn tiếp mấy nốt còn lại nhé.', 'good', 2600);
return false;
}
auto() {
const g = this.game, p = g.scorer.progress();
if (p.allDone) {
if (p.mess > 0.06) { const sm = this.smear(); if (sm) return this.point(sm, { quiet: true }); }
g.hud.toast('Xong việc rồi! Bấm Xong để tiễn khách.', 'good', 3000);
return false;
}
const l = this.nearest(this.left().filter(x => this.required(x)));
return l ? this.point(l, { quiet: true }) : false;
}
skip() {
const g = this.game; if (!g.playing || !g.session) return false;
const l = this.required(this.target) && !this.target.mess ? this.target : this.nearest(this.left().filter(x => this.required(x)));
if (!l) return false;
try { g.input.cancelAll(); } catch (_) { }
try { const st = g.tools.strip; if (st && st.state !== 'none' && st.state !== 'reward') st.reset(); } catch (_) { }
retire(g, l); l.skipped = true;
g.bus.emit('cleared', { lesion: l, type: l.type, quality: 0.3, penalties: 0, clean: true, strokes: 0, time: 0, descriptor: null, style: [], styleLabel: '', skipped: true });
this.drop(); this.skipOn = false; this.idle = 0; this.nextAt = HINT_AT;
g.hud.last.chips = '';
const more = this.left().some(x => this.required(x));
g.hud.toast(more ? 'Đã bỏ qua nốt đó. Làm tiếp mấy nốt còn lại nhé!' : 'Đã bỏ qua nốt đó. Bấm Xong để tiễn khách.', '', 2600);
return true;
}
onPause() { const g = this.game; if (g.session && g.session.mode !== 'zen' && this.left().some(x => this.required(x))) this.skipOn = true; }
signature() {
const g = this.game, p = g.scorer.progress(); let v = 0, o = 0;
for (const l of g.lesions) if (!l.cleared) { v += (typeof l.vol === 'number' ? l.vol : 1) + (l.slip && typeof l.slip.left === 'number' ? l.slip.left : 0); if (l.opened) o++; }
return p.cleared + '|' + p.clean + '|' + Math.round(v * 12) + '|' + o;
}
update(h) {
const g = this.game, hud = g.hud, s = g.session;
if (!g.playing || g.paused || !s || !hud) return;
if (!CONFIG.manual) { const now = performance.now(), was = this._wall; this._wall = now; h = was ? Math.min(0.5, Math.max(0, (now - was) / 1000)) : h; }
if (this.showT > 0) { this.showT -= h; if (this.showT <= 0 || (this.target && this.target.cleared)) this.drop(); }
const st = g.tools && g.tools.strip, n = this.noteObj; let text = '', tool = null, at = null;
const pointing = this.showT > 0 && !!this.text;
if (st && st.state !== 'none' && st.state !== 'reward' && !(pointing && g.toolId !== 'strip' && st.state !== 'laying')) {
at = st.c;
if (g.toolId !== 'strip') { if (st.state !== 'laying') { text = 'Chọn Miếng lột → kéo miếng dán sang ngang để lột'; tool = 'strip'; } }
else if (st.state === 'laying') text = 'Thả tay ra để dán miếng lột';
else if (st.state === 'setting') text = 'Chờ khô một chút… xoa lên miếng dán cho nhanh';
else if (st.state === 'set' || (st.state === 'peeling' && !st.auto && (!st.pt || st.u < 0.25))) text = 'Khô rồi! Kéo miếng dán sang ngang để LỘT';
} else if (pointing) { text = this.text; tool = this.tool; at = this.target; }
if (text && !(g.tutorial && g.tutorial.active)) {
n.text = text; n.cueTool = tool && tool !== g.toolId ? tool : null;
try { n.top = !!at && g.renderer.worldToScreen(at.x, at.y).y > g.renderer.cssH * 0.58; } catch (_) { n.top = false; }
hud.note = n;
} else hud.note = null;
this.setTool(text && tool && tool !== g.toolId ? tool : null);
if (s.mode === 'zen' || g.asmr || (g.tutorial && g.tutorial.active)) { this.idle = 0; return; }
this.sigT = (this.sigT || 0) - h;
if (this.sigT <= 0) { this.sigT = 0.5; const sig = this.signature(); if (sig !== this.sig) { this.sig = sig; this.idle = 0; this.nextAt = HINT_AT; } }
this.idle += h;
const hands = hud.squeezing || (g.input && g.input.points.size > 0) || (st && (st.state === 'laying' || st.state === 'peeling' || st.state === 'reward' || (st.state !== 'none' && g.toolId === 'strip')));
if (this.idle >= this.nextAt && !hands && !hud.bannerOn) { this.nextAt = this.idle + HINT_EVERY; this.auto(); }
if (this.idle >= SKIP_AT && !this.skipOn && this.left().some(x => this.required(x))) this.skipOn = true;
}
place(squeezing) {
const g = this.game, R = g.renderer, ring = this.ringEl; if (!ring) return;
const l = this.target, fingers = squeezing || (g.input && g.input.points.size > 0);
let on = !!l && this.showT > 0 && g.playing && !fingers && !(g.hud && g.hud.quiet);
try { if (g.playing) R.updateCamera(); } catch (_) { }
if (on) {
const s = R.worldToScreen(l.x, l.y), d = clamp(l.r * R.pxPerUnit() * 2.5 + 22, 58, Math.min(R.cssW, R.cssH) * 0.7);
ring.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`; ring.style.setProperty('--d', d.toFixed(0) + 'px');
if (s.x < 0 || s.x > R.cssW || s.y < 70 || s.y > R.cssH - 90) on = false;
}
if (on !== this.ringOn) { this.ringOn = on; ring.className = on ? 'show' : ''; }
const host = this.edgeEl; if (!host) return;
let sig = '';
const out = [];
if (g.playing && !fingers && !(g.hud && g.hud.quiet) && !(g.tutorial && g.tutorial.active) && g.session && !(g.director && g.director.goal)) {
const W = R.cssW, H = R.cssH;
for (const x of g.lesions) {
if (!this.required(x) || out.length >= 3) continue;
const s = R.worldToScreen(x.x, x.y), m = clamp(x.r * R.pxPerUnit() * 0.8, 4, 36); if (s.x > m && s.x < W - m && s.y > 60 && s.y < H - 90) continue;
const ex = clamp(s.x, 26, W - 26), ey = clamp(s.y, 150, H - 262), a = Math.atan2(s.y - ey, s.x - ex);
out.push({ id: x.id, x: Math.round(ex / 4) * 4, y: Math.round(ey / 4) * 4, a: Math.round(a * 8) / 8, name: (LESIONS[x.want || x.type] || {}).short || 'Mụn' });
}
sig = out.map(o => `${o.id}:${o.x}:${o.y}:${o.a}`).join();
}
if (sig !== this.edgeSig) {
this.edgeSig = sig;
host.innerHTML = out.map(o => `<button type="button" class="edge" data-act="where" data-arg="id:${o.id}" aria-label="${o.name} nằm ngoài màn hình: chạm để tới đó" style="left:${o.x}px;top:${o.y}px;--a:${o.a}rad"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg></button>`).join('');
}
}
}
