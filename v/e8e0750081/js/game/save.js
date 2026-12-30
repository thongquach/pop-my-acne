import { CONFIG } from '../config.js';
import { MAX_LEVEL } from './data.js';
export const SAVE_VERSION = 1;
export function defaultSave() {
return {
v: SAVE_VERSION, t: 0,
wiped: 0,
coins: 0,
level: 1,
stars: {}, best: {},
owned: { tools: ['fingers', 'wipe'], gloves: ['bare'], lights: ['day'] },
upg: { steady: 0, wipe: 0 },
equip: { glove: 'bare', light: 'day' },
settings: { master: 0.9, sfx: 1, ui: 0.8, voice: 0.85, music: true, ambience: true, muted: false, haptics: true, hapticsLevel: 0.7, quality: 'auto', reduceMotion: false, gore: 'normal', goreLevel: 0.5, lefty: false },
book: { seen: {}, records: { worm: 0, erupt: 0, threads: 0, combo: 0, ml: 0, pops: 0, perfect: 0, legend: 0, gentle: 0, photos: 0, asmr: 0, streak: 0 } },
ach: {},
daily: { date: '', stars: 0, streak: 0 },
tutorial: { done: false },
zen: { pops: 0, ml: 0 },
};
}
function merge(def, src) {
if (Array.isArray(def)) return Array.isArray(src) ? src.filter(x => typeof x === 'string') : def;
if (def && typeof def === 'object') {
const out = {};
const open = Object.keys(def).length === 0;
if (open) { if (src && typeof src === 'object') for (const k in src) if (typeof src[k] === 'number') out[k] = src[k]; return out; }
for (const k in def) out[k] = merge(def[k], src && typeof src === 'object' ? src[k] : undefined);
return out;
}
return typeof src === typeof def && !(typeof src === 'number' && !isFinite(src)) ? src : def;
}
export function sanitizeSave(raw) {
const s = merge(defaultSave(), raw && typeof raw === 'object' ? raw : {});
s.v = SAVE_VERSION;
s.coins = Math.min(999999999, Math.max(0, Math.floor(s.coins))); s.level = Math.min(MAX_LEVEL + 1, Math.max(1, Math.floor(s.level)));
for (const [k, base] of [['tools', ['fingers', 'wipe']], ['gloves', ['bare']], ['lights', ['day']]]) {
for (const b of base) if (!s.owned[k].includes(b)) s.owned[k].unshift(b);
}
if (!s.owned.gloves.includes(s.equip.glove)) s.equip.glove = 'bare';
if (!s.owned.lights.includes(s.equip.light)) s.equip.light = 'day';
if (!['auto', 'high', 'medium', 'low'].includes(s.settings.quality)) s.settings.quality = 'auto';
if (!['mild', 'normal', 'max'].includes(s.settings.gore)) s.settings.gore = 'normal';
const rs = raw && typeof raw === 'object' && raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
if (typeof rs.goreLevel !== 'number') s.settings.goreLevel = { mild: 0.1, normal: 0.5, max: 0.95 }[s.settings.gore];
s.settings.goreLevel = Math.min(1, Math.max(0, s.settings.goreLevel));
s.settings.gore = s.settings.goreLevel < 0.25 ? 'mild' : s.settings.goreLevel > 0.75 ? 'max' : 'normal';
s.settings.hapticsLevel = Math.min(1, Math.max(0, s.settings.hapticsLevel));
if (typeof rs.hapticsLevel !== 'number' && rs.haptics === false) s.settings.hapticsLevel = 0;
s.settings.haptics = s.settings.hapticsLevel > 0.02;
for (const k of ['master', 'sfx', 'ui', 'voice']) s.settings[k] = Math.min(1, Math.max(0, s.settings[k]));
for (const k in s.book.records) s.book.records[k] = Math.max(0, s.book.records[k]);
s.daily.streak = Math.max(0, Math.floor(s.daily.streak)); s.daily.stars = Math.min(3, Math.max(0, Math.floor(s.daily.stars)));
if (!/^\d{4}-\d{2}-\d{2}$/.test(s.daily.date)) s.daily = { date: '', stars: 0, streak: 0 };
s.daily.streak = Math.min(s.daily.streak, 9999);
const ach = {}, ra = raw && raw.ach;
if (ra && typeof ra === 'object' && !Array.isArray(ra)) for (const k of Object.keys(ra)) if (/^[a-z][a-z0-9]{1,15}$/.test(k) && typeof ra[k] === 'number' && isFinite(ra[k]) && ra[k] > 0) ach[k] = ra[k];
s.ach = ach;
return s;
}
function read(key) {
try { const txt = localStorage.getItem(key); return txt ? JSON.parse(txt) : null; } catch (_) { return null; }
}
function write(key, obj) {
try { if (obj == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(obj)); return true; } catch (_) { return false; }
}
const known = new Map();
const note = (s) => known.set(CONFIG.saveKey, { t: s.t, settings: JSON.stringify(s.settings), equip: JSON.stringify(s.equip) });
const maxMap = (a, b) => { for (const k in b) if (typeof b[k] === 'number') a[k] = Math.max(a[k] || 0, b[k]); };
export function absorbSave(save, other, base) {
if (other.wiped > save.wiped) { Object.assign(save, other); return; }
if (save.wiped > other.wiped) return;
save.level = Math.max(save.level, other.level); save.coins = Math.max(save.coins, other.coins);
for (const k of ['stars', 'best', 'upg', 'ach', 'zen']) maxMap(save[k], other[k]);
maxMap(save.book.seen, other.book.seen); maxMap(save.book.records, other.book.records);
for (const k in save.owned) for (const id of other.owned[k]) if (!save.owned[k].includes(id)) save.owned[k].push(id);
if (other.daily.date > save.daily.date) Object.assign(save.daily, other.daily);
else if (other.daily.date === save.daily.date) maxMap(save.daily, { stars: other.daily.stars, streak: other.daily.streak });
save.tutorial.done = save.tutorial.done || other.tutorial.done;
for (const k of ['settings', 'equip']) if (base && base[k] === JSON.stringify(save[k])) Object.assign(save[k], other[k]);
}
export function loadSave(hot) {
const stored = CONFIG.fresh ? null : read(CONFIG.saveKey);
const a = stored && stored.v === SAVE_VERSION ? stored : null;
const b = hot && hot.save && hot.save.v === SAVE_VERSION ? hot.save : null;
const save = sanitizeSave(a && b ? ((b.t || 0) >= (a.t || 0) ? b : a) : (b || a));
if (a) note(sanitizeSave(a));
return save;
}
export function storeSave(save) {
if (CONFIG.fresh) { save.t = Date.now(); return false; }
const cur = read(CONFIG.saveKey), base = known.get(CONFIG.saveKey);
if (cur && cur.v === SAVE_VERSION && (!base || cur.t !== base.t)) absorbSave(save, sanitizeSave(cur), base);
save.t = Math.max(Date.now(), base ? base.t + 1 : 0);
note(save);
return write(CONFIG.saveKey, save);
}
export function validSession(raw, maxAgeMs = 7 * 24 * 3600e3) {
if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
const int = (v, lo, hi) => typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi;
const out = { ...raw };
if (raw.mode === 'campaign') { if (!int(raw.n, 1, 9999)) return null; }
else if (raw.mode === 'zen') { if (!int(raw.seed, 0, 4294967295)) return null; }
else if (raw.mode === 'daily') { if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return null; }
else return null;
out.t = typeof raw.t === 'number' && isFinite(raw.t) ? raw.t : 0;
if (maxAgeMs > 0 && (out.t > Date.now() + 60e3 || Date.now() - out.t > maxAgeMs)) return null;
if (typeof raw.toolId !== 'string' || raw.toolId.length > 24) delete out.toolId;
const c = raw.cam;
if (!(c && typeof c === 'object' && [c.x, c.y, c.dist].every(v => typeof v === 'number' && isFinite(v)) && c.dist > 0 && Math.abs(c.x) < 50 && Math.abs(c.y) < 50)) delete out.cam;
return out;
}
export function loadSession(hot) {
if (hot && hot.session && typeof hot.session === 'object') return validSession(hot.session, 0);
if (CONFIG.fresh) return null;
return validSession(read(CONFIG.sessionKey));
}
export function sanitizeSession(raw, base, toolIds) {
const out = { ...base }, src = raw && typeof raw === 'object' ? raw : {};
const num = (v, d, lo = 0, hi = 1e9) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
for (const k of ['elapsed', 'score', 'combo', 'bestCombo', 'ml', 'pops', 'damage', 'bleeds', 'soothe', 'partial', 'cores', 'wiped', 'threadsBest', 'wormBest', 'mlBanked', 'popsBanked', 'legend', 'super', 't']) {
if (k in src || k in base) out[k] = num(src[k], base[k] ?? 0);
}
for (const k of ['score', 'combo', 'bestCombo', 'pops', 'bleeds', 'partial', 'cores', 'legend', 'super']) out[k] = Math.floor(out[k]);
out.grades = { ...base.grades };
if (src.grades && typeof src.grades === 'object') for (const k in out.grades) out.grades[k] = Math.floor(num(src.grades[k], 0));
out.cleared = Array.isArray(src.cleared) ? [...new Set(src.cleared.filter(v => Number.isInteger(v)))] : [];
out.borrowed = Array.isArray(src.borrowed) ? [...new Set(src.borrowed.filter(v => typeof v === 'string' && (!toolIds || toolIds.includes(v))))] : [];
const b = src.biggest;
out.biggest = b && typeof b === 'object' && Number.isInteger(b.id) && typeof b.type === 'string' && typeof b.ml === 'number' && isFinite(b.ml) ? { id: b.id, type: b.type, ml: b.ml } : null;
const nc = src.mode === 'zen' ? out.pops : out.cleared.length;
out.pops = Math.min(out.pops, src.mode === 'zen' ? 5000 : nc * 8 + 8); out.combo = Math.min(out.combo, out.pops, nc); out.bestCombo = Math.min(Math.max(out.bestCombo, out.combo), out.pops, nc);
out.score = Math.min(out.score, nc * 6000 + 2000); out.ml = Math.min(out.ml, 400);
if ('legend' in out) out.legend = Math.min(out.legend, nc); if ('super' in out) out.super = Math.min(out.super, nc);
if ('cores' in out) out.cores = Math.min(out.cores, nc); if ('partial' in out) out.partial = Math.min(out.partial, nc);
out.mlBanked = Math.min(out.mlBanked || 0, out.ml); out.popsBanked = Math.min(out.popsBanked || 0, out.pops);
let graded = 0; for (const k in out.grades) graded += out.grades[k];
if (graded > Math.min(out.pops, nc)) for (const k in out.grades) out.grades[k] = 0;
out.done = src.done === true;
if (typeof src.date === 'string') out.date = src.date;
return out;
}
export function storeSession(session) { if (!CONFIG.fresh) write(CONFIG.sessionKey, session); }
