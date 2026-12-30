import { CONFIG, clamp } from '../config.js';
import { LESIONS, GRADES, RANKS, BONUSES, BURST_WORDS, TOOL_ALIAS, TOOLS, STYLE_NOTES, comboMult, streakOf } from './data.js';
import { checkAchievements } from './achieve.js';
import { residue } from './compat.js';
const GRADE_VALUE = { perfect: 1, great: 0.8, ok: 0.55, sloppy: 0.25 };
const CORE_TYPES = ['blackhead', 'amber', 'winer', 'cyst', 'cheese', 'boil', 'milium', 'ingrown'];
const PENALTY_MSG = {
unripe: 'Mụn chưa chín, để yên đã!', oversqueeze: 'Nhẹ tay thôi, chảy máu rồi!', sealed: 'Chưa có đường ra: chích mở trước đã!',
deep: 'Chích sâu quá rồi!', snap: 'Đứt mất rồi!', empty: 'Hết nhân rồi, đừng bóp nữa!', bleed: 'Chảy máu rồi, nhẹ tay thôi!', bruise: 'Bầm da rồi, nhẹ tay thôi!',
};
const alias = (id) => TOOL_ALIAS[id] || id;
const n01 = (v, d = null) => (typeof v === 'number' && isFinite(v) ? clamp(v, 0, 1) : d);
export
function descriptorOf(e) {
const d = [e.descriptor, e.desc, e.q, e.detail, e.quality].find(v => v && typeof v === 'object' && !Array.isArray(v));
if (!d) return null;
const tags = [];
for (const src of [d.tags, d.style, d.styles, e.tags, e.style]) {
if (typeof src === 'string') tags.push(src); else if (Array.isArray(src)) for (const t of src) if (typeof t === 'string') tags.push(t);
}
const power = typeof d.power === 'number' && isFinite(d.power) ? clamp(d.power > 1 ? d.power / 2 : d.power, 0, 1) : null;
return {
score: n01(d.score ?? d.value ?? d.total ?? d.overall), ripeness: n01(d.ripeness ?? d.ripe), power, completeness: n01(d.completeness ?? d.complete ?? d.drained),
coreWhole: typeof (d.coreWhole ?? d.whole) === 'boolean' ? (d.coreWhole ?? d.whole) : null, tags: tags.map(t => t.toLowerCase()),
finesse: n01(d.finesse), label: Array.isArray(d.labels) && typeof d.labels[0] === 'string' && d.labels[0].length < 48 ? d.labels[0] : null,
};
}
export function newSession(spec) {
return {
mode: spec.mode, n: spec.n, seed: spec.seed, date: spec.date || '',
elapsed: 0, score: 0, combo: 0, bestCombo: 0, ml: 0, pops: 0,
grades: { perfect: 0, great: 0, ok: 0, sloppy: 0 },
cleared: [], damage: 0, bleeds: 0, soothe: 0, partial: 0, cores: 0, wiped: 0,
legend: 0, super: 0,
borrowed: [], biggest: null, threadsBest: 0, wormBest: 0, done: false, t: 0,
};
}
export class Scorer {
constructor(game) {
this.game = game; this.track = new Map(); this.threadsNow = 0; this.messV = 0; this.messT = 0; this.wordI = 0;
const on = (type, fn) => game.bus.on(type, (e) => { if (game.session && game.playing) fn(e || {}, game.session); });
on('pressure', (e, s) => this.onPressure(e, s));
on('burst', (e, s) => this.onBurst(e, s));
on('extrude', (e, s) => this.onExtrude(e, s));
on('release', (e, s) => this.endSqueeze(e.lesion, s));
on('cleared', (e, s) => this.onCleared(e, s));
on('wipe', (e, s) => { s.wiped += e.removed || 0; });
on('lance', (e) => { this.of(e.lesion).lanced = true; });
on('prick', (e) => game.hud.toast(e.reason === 'shallow' ? 'Chích nông quá, ấn sâu thêm chút.' : e.reason === 'open' ? 'Chỗ này mở sẵn rồi, bóp thôi.' : 'Kim không hợp với nốt này.', 'bad'));
on('penalty', (e, s) => this.hurt(e.lesion, s, 1, PENALTY_MSG[e.reason] || PENALTY_MSG.oversqueeze, true));
on('damage', (e, s) => this.hurt(e.lesion, s, e.amount ?? 1, PENALTY_MSG[e.kind] || PENALTY_MSG.oversqueeze, e.kind === 'bleed'));
on('sac', (e, s) => { const t = this.of(e.lesion); if (!t.core) { t.core = true; s.cores++; }
const l = e.lesion; if (!l) return;
const whole = !t.snapped, bonus = whole ? Math.round(this.info(l).pts * 0.5 / 10) * 10 : 0;
s.score += bonus; t.sacBonus = bonus;
game.hud.floater(l.x, l.y, whole ? 'TRỌN BỌC!' : 'Ra bọc rồi!', 'burst big sac', bonus ? '+' + bonus : '', whole ? 'Nguyên cái bọc, không rách!' : '');
try { if (game.save.settings.haptics !== false && !game.director?.vibrate && navigator.vibrate) navigator.vibrate([30, 40, 40, 40, 140]); } catch (_) { }
});
on('snap', (e, s) => { this.of(e.lesion).snapped = true; s.partial++; if (e.kind !== 'sac') game.hud.toast('Đứt mất rồi! Lấy nốt phần còn lại nhé.', 'bad'); });
on('ripen', (e) => { this.of(e.lesion).warm = 1; game.hud.toast(e.soft ? 'Mềm rồi: chích mở rồi bóp!' : 'Chín rồi, nặn được đó!', 'good'); });
on('chamber', (e) => game.hud.toast(`Ngăn ${Math.min((e.index || 0) + 1, e.total || 9)}/${e.total || '?'}: bóp tiếp!`, 'good'));
on('warm', (e) => { const t = this.of(e.lesion); t.warm = (t.warm || 0) + (e.amount ?? 1); });
on('soothe', (e, s) => { s.soothe += e.amount ?? 1; });
on('strip', (e, s) => { if (e.miss) return; if (e.threads) this.threads(e.threads, s); else if (e.phase === 'done' && e.count) this.threads(e.count, s); });
}
reset() { this.track.clear(); this.threadsNow = 0; this.messV = 0; this.messT = -1; this.rec0 = { ...this.game.save.book.records }; this.recTold = {}; }
of(lesion) {
let t = this.track.get(lesion);
if (!t) { t = { ml: 0, peak: 0, hurt: 0, after: 0, unripe: 0, worm: 0, tool: null, warned: 0 }; if (lesion) this.track.set(lesion, t); }
return t;
}
info(lesion) { return LESIONS[lesion?.want] || LESIONS[lesion?.type] || LESIONS.whitehead; }
leave(lesion) { const i = this.info(lesion); return !!i.leave && !((lesion.ripeness ?? lesion.ripe ?? 0) >= 0.8 || lesion.matured); }
onPressure(e, s) {
const l = e.lesion; if (!l) return;
const t = this.of(l), v = e.value || 0;
t.peak = Math.max(t.peak, v);
if (typeof l.trauma === 'number') return;
if (l.cleared && v > 0.7) {
t.after += 1 / 60;
if (t.after > 1.1) { t.after = 0; this.hurt(l, s, 0.6, PENALTY_MSG.empty, true); }
} else if (this.leave(l) && v > 0.55) {
t.unripe += 1 / 60;
if (t.unripe > 0.7) { t.unripe = 0; this.hurt(l, s, 1, PENALTY_MSG.unripe); }
}
}
hurt(lesion, s, amount, msg, blood) {
const t = this.of(lesion);
t.hurt += amount; s.damage += amount; if (blood) s.bleeds++;
const g = this.game;
if (msg && g.time - (t.warned || -9) > 2.5) { t.warned = g.time; g.hud.toast(msg, 'bad'); if (lesion) g.hud.floater(lesion.x, lesion.y, 'Ui da!', 'bad'); }
if (s.combo > 1) { s.combo = 0; g.bus.emit('combo', { combo: 0, broken: true }); }
}
onBurst(e, s) {
const l = e.lesion; if (!l) return;
const t = this.of(l);
t.tool = this.game.toolId;
t.power = Math.max(t.power || 0, typeof e.power === 'number' ? e.power : 1); if (e.climax) t.climax = true;
if (!e.soft && !e.plop && !e.bead && !t.word) {
t.word = true;
this.game.hud.floater(l.x, l.y, BURST_WORDS[this.wordI++ % BURST_WORDS.length], (e.power || 1) >= 2 ? 'burst big' : 'burst');
}
}
onExtrude(e, s) {
const l = e.lesion; if (!l) return;
const t = this.of(l);
if (!t.tool) t.tool = this.game.toolId;
if (e.pop) { this.threadsNow++; this.addMl(l, 0.02, s); return; }
const len = (e.speed ?? (e.flow || 0)) * (this.game.dt || 1 / 60);
const r = l.t?.ropeR ?? l.plugR ?? 0.04;
if (e.kind === 'sebum' || e.kind === 'keratin') t.worm += len;
if (len > 0) this.addMl(l, len * r * r * Math.PI * 14, s);
}
onEmit(o) {
const g = this.game, s = g.session; if (!s || !g.playing || o.kind === 'serum') return;
let best = null, bd = 2.2;
for (const l of g.lesions) { const d = Math.hypot(l.x - o.x, l.y - o.y); if (d < bd) { bd = d; best = l; } }
const r = o.r || 0.05;
this.addMl(best, 110 * r * r * r * (o.amt ?? 1), s);
}
addMl(lesion, ml, s) {
s.ml += ml;
if (lesion) { const t = this.of(lesion); t.ml += ml; if (!s.biggest || t.ml > s.biggest.ml) { const fresh = !s.biggest || s.biggest.id !== lesion.id; s.biggest = { id: lesion.id, type: lesion.want || lesion.type, ml: t.ml }; if (fresh) this.game.onBiggest?.(lesion); } }
if (((s.ml * 10) | 0) !== (((s.ml - ml) * 10) | 0)) this.game.bus.emit('volume', { ml, total: s.ml });
}
threads(n, s) {
if (n > s.threadsBest) s.threadsBest = n;
if (n >= 4) this.game.hud.toast(`${n} sợi một lượt!`, 'good');
}
endSqueeze(lesion, s) { if (this.threadsNow) { this.threads(this.threadsNow, s); this.threadsNow = 0; } }
onCleared(e, s) {
const l = e.lesion; if (!l || s.cleared.includes(l.id)) return;
const g = this.game, info = this.info(l), t = this.of(l);
s.cleared.push(l.id); s.pops++;
const tool = t.tool || g.toolId, steady = g.save.upg.steady || 0;
const allowed = (l.constructor.tools || []).map(alias);
const D = descriptorOf(e);
const given = typeof e.quality === 'number' ? e.quality : D && D.score !== null ? D.score : null;
let q = given !== null ? clamp(given + 0.05 * steady * (given < 1 ? 1 : 0), 0, 1) : 1;
const bad = [], good = [], zen = s.mode === 'zen';
if ((e.penalties || 0) > 0 || t.hurt > 0) bad.push('Làm khách đau rồi…');
if (!e.calmed) {
if (!(info.best.includes(tool) || tool === info.prep)) {
q -= info.ok.includes(tool) || allowed.includes(tool) ? 0.12 : 0.35;
const want = TOOLS[info.best[0]];
if (want) bad.push(`Dùng ${want.name.toLowerCase()} sẽ đẹp hơn`);
}
if (e.over) { q -= 0.12 * (1 - 0.3 * steady); bad.push('Bóp mạnh quá, toé tung!'); }
const taught = g.tutorial && g.tutorial.active && (g.tutorial.id === 'hold' || g.tutorial.id === 'pump' || g.tutorial.id === 'knead') && s.pops <= 1;
if (e.passive && !taught) { q -= 0.12; bad.push('Giữ lì quá: nhả rồi bóp lại mới nhanh'); }
const par = info.par || 10, took = typeof e.time === 'number' ? e.time : 0;
if (!zen && took > par * 2) { q -= clamp((took / par - 2) * 0.1, 0.08, 0.2); bad.push('Hơi lâu, khách ngồi mỏi rồi'); }
const n = e.strokes || 0;
if (typeof e.par === 'number' && !e.passive && !e.over) { if (n <= 1) good.push('Bật một phát!'); else if (n <= e.par) good.push(`Vắt ${n} nhịp gọn`); }
if (took > 0 && took < par * 0.6) good.push('Nhanh gọn!');
}
if (given === null) {
if (info.prep && !(t.lanced || l.lanced || l.opened)) q -= 0.22;
q -= 0.28 * t.hurt * (1 - 0.15 * steady);
}
const core = CORE_TYPES.includes(l.want || l.type), broke = t.snapped || (core && (e.whole === false || (D && D.coreWhole === false)));
if (broke) { q -= 0.15; bad.push('Nhân bị đứt, chưa trọn'); }
else if (core && !e.calmed) good.unshift((l.want || l.type) === 'milium' ? 'Bật nguyên hạt!' : (l.want || l.type) === 'ingrown' ? 'Nhổ tận gốc!' : (l.want || l.type) === 'cyst' || (l.want || l.type) === 'boil' ? 'Trọn bọc, sạch gốc!' : 'Nguyên con!');
if (e.calmed) good.unshift('Không cần nặn mà vẫn xẹp');
if (broke && !t.snapped) { t.snapped = true; s.partial++; }
if (e.calmed) s.soothe += 2;
if (e.skipped) { q = Math.min(q, 0.3); bad.length = 0; good.length = 0; bad.push('Bỏ qua, tính điểm nhẹ thôi'); }
const grade = GRADES.find(gr => q >= gr.min) || GRADES[GRADES.length - 1];
s.grades[grade.id]++;
const type = l.want || l.type, n = e.strokes || 0, par = info.par || 10, took = typeof e.time === 'number' ? e.time : 0;
const whole = core && !broke, size = clamp(info.pts / 420, 0.25, 1);
let wow;
if (D && (D.power !== null || D.ripeness !== null || D.completeness !== null)) {
wow = 0.26 * (D.power ?? 0.5) + 0.14 * (D.ripeness ?? 0.7) + 0.14 * (D.completeness ?? 0.7) + 0.14 * ((D.coreWhole ?? whole) ? 1 : core ? 0 : 0.5) + 0.32 * (D.finesse ?? 0.6);
wow += 0.03 * Math.min(3, D.tags.filter(tg => STYLE_NOTES[tg]).length);
} else {
const oneShot = typeof e.par === 'number' ? (n <= 1 ? 1 : n <= e.par ? 0.65 : 0.25) : 0.5;
wow = 0.34 * clamp((t.power || 0.8) / 1.5, 0, 1) + 0.2 * oneShot + 0.16 * (took > 0 && took < par * 0.6 ? 1 : took < par ? 0.6 : 0.2) + 0.3 * (whole ? 1 : core ? 0.1 : 0.35 + 0.5 * size);
if (t.climax) wow += 0.1;
}
if (s.combo >= 4) wow += 0.06;
if (e.calmed) wow = Math.min(wow, 0.5);
wow = clamp(wow, 0, 1);
const deft = !D || D.finesse == null ? (n <= Math.max(2, (typeof e.par === 'number' ? e.par : 3)) && took < par) : (D.finesse >= 0.8 || D.tags.includes('one-squeeze') || D.tags.includes('lightning'));
const strong = (t.power || 0) >= 1.05 || t.climax || (D && D.power !== null && D.power >= 0.8);
const legendOk = wow >= 0.9 && deft && !e.calmed && strong && type !== 'milium' && !(g.spec && g.spec.tutorial) && !(s.mode === 'campaign' && s.n === 1);
const rankId = grade.id === 'perfect' ? (legendOk ? 'legend' : 'perfect') : grade.id === 'great' ? (wow >= 0.68 ? 'super' : 'great') : grade.id;
const rankIndex = RANKS.findIndex(r => r.id === rankId), rank = RANKS[rankIndex];
if (rankId === 'legend') s.legend = (s.legend || 0) + 1; else if (rankId === 'super') s.super = (s.super || 0) + 1;
const styled = D ? (D.label || D.tags.map(tg => STYLE_NOTES[tg]).find(Boolean)) : null;
if (styled) good.unshift(styled);
const cleanPop = (grade.id === 'perfect' || grade.id === 'great') && !(e.penalties > 0) && !e.over && !e.passive;
const note = grade.id === 'perfect' ? (good[0] || 'Sạch bong, không một vết xước') : rankId === 'super' ? (good[0] || bad[0] || 'Đã cái tay!') : (bad[0] || good[0] || '');
const was = s.combo;
s.combo = cleanPop ? s.combo + 1 : 0;
s.bestCombo = Math.max(s.bestCombo, s.combo);
const mult = comboMult(s.combo);
const points = Math.round(info.pts * rank.mult * mult / 10) * 10;
s.score += points;
const streak = streakOf(s.combo);
if (s.combo !== was) g.bus.emit('combo', { combo: s.combo, broken: !cleanPop && was > 1, mult, tier: streak ? streak.name : '', x: l.x, y: l.y });
g.bus.emit('score', { lesion: l, grade: grade.id, label: rank.label, points, combo: s.combo, mult, x: l.x, y: l.y, note, clean: cleanPop, rank: rankId, rankIndex, wow, tags: D ? D.tags : [], streak: streak ? streak.name : '' });
g.hud.floater(l.x, l.y, e.calmed ? 'Êm ru!' : e.skipped ? 'Bỏ qua' : rank.label, 'grade ' + grade.id + (rankId === 'legend' ? ' legend' : rankId === 'super' ? ' super' : ''), '+' + points + (s.combo > 1 ? `  x${s.combo}` : ''), note);
const worm = Math.max(t.worm, typeof (e.length ?? l.total) === 'number' && (info === LESIONS.blackhead || info === LESIONS.winer || info === LESIONS.amber) ? (e.length ?? l.total) : 0) * CONFIG.mmPerUnit;
if (worm > s.wormBest) s.wormBest = worm;
if ((l.type === 'filaments' || l.want === 'filaments') && Array.isArray(l.dots) && (e.stripped || tool === 'strip') && l.dots.length > s.threadsBest) s.threadsBest = l.dots.length;
if (core && !t.snapped && !t.core) { t.core = true; s.cores++; }
const book = g.save.book, key = l.want || l.type;
const first = !book.seen[key];
book.seen[key] = (book.seen[key] || 0) + 1;
book.records.pops++; if (grade.id === 'perfect') book.records.perfect++;
if (rankId === 'legend') book.records.legend = (book.records.legend || 0) + 1;
if (g.asmr) book.records.asmr = (book.records.asmr || 0) + 1;
if (first) g.hud.toast(`Sổ tay mụn: mở khoá “${info.name}”`, 'book');
this.records(s);
checkAchievements(g);
}
records(s) {
const R = this.game.save.book.records;
const told = this.recTold || (this.recTold = {}), old = this.rec0 || {}, hud = this.game.hud, live = this.game.playing;
const say = { worm: (v) => `Kỷ lục mới: sâu bã dài ${String(v).replace('.', ',')} mm!`, erupt: (v) => `Kỷ lục mới: cú phun ${String(v).replace('.', ',')} ml!`, threads: (v) => `Kỷ lục mới: ${v} sợi một lượt!`, combo: (v) => `Kỷ lục mới: chuỗi sạch x${v}!` };
const put = (id, v) => {
if (v > (R[id] || 0) + 1e-6) {
R[id] = v;
const first = !told[id] && (old[id] || 0) > 0 && live;
if (first) { told[id] = true; hud.toast(say[id](v), 'record', 2600); }
this.game.bus.emit('record', { id, value: v, first });
}
};
put('worm', Math.round(s.wormBest * 10) / 10);
put('erupt', s.biggest ? Math.round(s.biggest.ml * 10) / 10 : 0);
put('threads', s.threadsBest);
put('combo', s.bestCombo);
}
newRecords() {
const R = this.game.save.book.records, labels = { worm: 'Sâu bã dài nhất', erupt: 'Cú phun lớn nhất', threads: 'Nhiều sợi nhất một lượt', combo: 'Chuỗi nặn sạch dài nhất' };
return Object.keys(labels).filter(id => (R[id] || 0) > (this.rec0[id] || 0) + 1e-6).map(id => ({ id, value: R[id], label: labels[id] }));
}
mess() {
const g = this.game;
if (g.time - this.messT < 0.25 && g.time >= this.messT) return this.messV;
this.messT = g.time;
return (this.messV = typeof g.residue === 'function' ? clamp(g.residue(), 0, 1) : residue(g));
}
progress() {
const g = this.game; let total = 0, done = 0; const left = {};
for (const l of g.lesions) {
const info = this.info(l), key = l.want || l.type;
if (this.leave(l)) { if (!l.cleared) left[key] = (left[key] || 0) + 1; continue; }
const w = info.w || 1; total += w;
if (l.cleared) done += w; else left[key] = (left[key] || 0) + 1;
}
const C = total ? done / total : 1, M = this.mess();
const allDone = total > 0 && done >= total - 1e-6;
return { clean: clamp(Math.round(100 * C - 12 * M * Math.min(1, C * 3)), 0, 100), left, allDone, mess: M, cleared: done, total };
}
result(spec) {
const g = this.game, s = g.session, p = this.progress();
const n = s.pops || 1;
let qSum = 0; for (const k in s.grades) qSum += s.grades[k] * GRADE_VALUE[k];
const avgQ = s.pops ? qSum / n : 0;
const bonuses = [];
const has = (types) => g.lesions.some(l => types.includes(l.want || l.type));
if (p.allDone) {
if (s.pops >= 2 && s.grades.ok + s.grades.sloppy === 0) bonuses.push('clean');
if (s.bleeds === 0 && s.damage < 0.5) bonuses.push('noblood');
if (has(CORE_TYPES) && s.partial === 0) bonuses.push('core');
if (s.elapsed <= spec.par) bonuses.push('speed');
if (p.mess < 0.06 && s.wiped > 0) bonuses.push('wiped');
if (s.soothe >= 1.5) bonuses.push('calm');
}
const sat = 0.55 * p.clean + 45 * avgQ - 6 * s.damage + 2 * bonuses.length;
const idle = s.pops === 0 && s.cleared.length === 0;
const stars = p.clean < 40 || idle ? 0 : sat >= 88 ? 3 : sat >= 68 ? 2 : 1;
let coins = 15 + Math.round(s.score / 30);
const list = bonuses.map(id => ({ id, ...BONUSES[id] }));
for (const b of list) coins += b.coins;
if (spec.boss && p.allDone) coins += 60;
if (spec.mode === 'daily') coins = Math.round(coins * 1.5);
if (s.borrowed.length) coins = Math.round(coins * 0.8);
if (p.clean < 40) coins = Math.round(coins * 0.4);
if (idle) coins = 0;
const info = s.biggest ? LESIONS[s.biggest.type] || LESIONS.whitehead : null;
return {
clean: p.clean, stars, score: s.score, coins, bonuses: list, grades: { ...s.grades }, bestCombo: s.bestCombo, ml: s.ml,
biggest: s.biggest ? { name: info.name, ml: s.biggest.ml, type: s.biggest.type } : null,
time: s.elapsed, par: spec.par, borrowed: s.borrowed.slice(), allDone: p.allDone, records: (this.records(s), this.newRecords()),
worm: s.wormBest, threads: s.threadsBest, legend: s.legend || 0, super: s.super || 0, idle, pops: s.pops,
gentle: p.allDone && s.bleeds === 0 && s.damage < 0.5,
};
}
}
