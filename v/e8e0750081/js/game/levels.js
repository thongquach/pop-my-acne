import { CONFIG, makeRng, clamp } from '../config.js';
import { LESIONS, LESION_FALLBACK, CAMPAIGN, MAX_LEVEL, CLIENTS, ZONES, SKINS, todayKey } from './data.js';
const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const NEED_FOR = { milium: 'lancet', cyst: 'lancet', boil: 'lancet', ingrown: 'tweezers', filaments: 'strip', winer: 'extractor', cheese: 'lancet' };
function finish(spec) {
const c = CLIENTS[spec.clientIndex % CLIENTS.length];
const rng = makeRng(spec.seed ^ 0x51ed);
spec.client = { name: c.name, quote: c.quotes[Math.floor(rng() * c.quotes.length)], index: spec.clientIndex % CLIENTS.length };
spec.skin = spec.skin || c.skin;
spec.zoneName = ZONES[spec.zone].name;
spec.needs = spec.needs || [];
for (const t in spec.counts) {
if (!(spec.counts[t] > 0)) continue;
for (const need of [LESIONS[t]?.prep, t === 'ingrown' ? 'tweezers' : null]) if (need && spec.mode !== 'zen' && !spec.needs.includes(need)) spec.needs.push(need);
}
let par = 12;
for (const t in spec.counts) par += (LESIONS[t]?.par || 10) * spec.counts[t];
spec.par = Math.round(par);
return spec;
}
export function campaignSpec(n) {
n = Math.min(MAX_LEVEL, Math.max(1, Math.floor(n)));
const seed = 9000 + n * 7919;
const c = CAMPAIGN[n - 1];
return finish({ mode: 'campaign', n, title: c.t, seed, clientIndex: c.client, zone: c.zone, counts: { ...c.counts }, needs: [...(c.needs || [])], tutorial: !!c.tutorial, tight: !!c.tight, boss: !!c.boss });
}
export function dailySpec(key = todayKey()) {
const seed = hash('nanda-' + key), rng = makeRng(seed);
const zone = rng.pick(Object.keys(ZONES));
const counts = randomCounts(rng, 7, zone, null);
return finish({ mode: 'daily', n: 0, date: key, seed, clientIndex: Math.floor(rng() * CLIENTS.length), zone, skin: rng.pick(Object.keys(SKINS)), counts, needs: neededTools(counts) });
}
export function zenSpec(seed, ownedTools) {
const rng = makeRng(seed);
const zone = rng.pick(Object.keys(ZONES));
const counts = randomCounts(rng, 8, zone, ownedTools);
return finish({ mode: 'zen', n: 0, seed, clientIndex: Math.floor(rng() * CLIENTS.length), zone, skin: rng.pick(Object.keys(SKINS)), counts, needs: [] });
}
function neededTools(counts) {
const out = [];
for (const t in counts) { const need = NEED_FOR[t]; if (need && counts[t] > 0 && !out.includes(need) && need !== 'extractor' && need !== 'strip') out.push(need); }
if (counts.cyst || counts.boil) out.push('compress');
return out;
}
function randomCounts(rng, budget, zone, owned) {
const bag = {
nose: { blackhead: 4, filaments: 2, cam: 1.5, whitehead: 2, amber: 1.5, milium: 1, pustule: 1 },
cheek: { whitehead: 2.5, pustule: 2.5, cam: 2, twin: 2, blackhead: 2, papule: 1, cyst: 1, volcano: 1, milium: 1 },
forehead: { whitehead: 2.5, milium: 2.5, cam: 2, volcano: 1.5, pustule: 2, blackhead: 2, papule: 1 },
chin: { pustule: 2.5, twin: 1.5, cyst: 1.5, ingrown: 2.5, blackhead: 2, whitehead: 2, papule: 1 },
back: { blackhead: 2.5, cyst: 1.5, cheese: 1.5, pustule: 2, volcano: 1, winer: 1, ingrown: 1, whitehead: 1 },
}[zone];
const cost = { filaments: 2.5, cam: 2.5, cyst: 2.5, cheese: 3, winer: 2, twin: 1.6, volcano: 1.8, amber: 1.4, boil: 5 }, max = { filaments: 1, cam: 2, cyst: 1, cheese: 1, winer: 1, papule: 2, volcano: 2, twin: 2, amber: 2, whitehead: 3, blackhead: 3, pustule: 3, milium: 3, ingrown: 3 };
const types = Object.keys(bag).filter(t => !owned || !NEED_FOR[t] || NEED_FOR[t] === 'strip' || NEED_FOR[t] === 'extractor' || owned.includes(NEED_FOR[t]));
const counts = {};
let left = budget, guard = 0;
while (left > 0.5 && guard++ < 80) {
let total = 0; for (const t of types) total += bag[t];
let r = rng() * total, pick = types[0];
for (const t of types) { r -= bag[t]; if (r <= 0) { pick = t; break; } }
if ((counts[pick] || 0) >= (max[pick] || 6)) continue;
counts[pick] = (counts[pick] || 0) + 1; left -= cost[pick] || 1;
}
return counts;
}
function decorate(ctx, rng, taken, zone, budget, Prim) {
if (!Prim) return;
const n = Math.min(ZONES[zone].decor, budget);
for (let i = 0; i < n; i++) {
const x = rng.range(-5.6, 5.6), y = rng.range(-7.6, 7.6);
if (taken.some(t => Math.hypot(t.x - x, t.y - y) < t.f + 0.4)) continue;
const p = ctx.deform.add(new Prim(x, y, rng.range(0.16, 0.30)));
const kind = rng();
if (kind < 0.4) { p.h = rng.range(0.02, 0.045); p.red = rng.range(0.3, 0.6); p.sharp = 1.8; p.taut = 0.25; }
else if (kind < 0.65) { p.h = rng.range(0.02, 0.04); p.red = 0.12; p.pus = 0.15; p.headR = p.r * 0.3; p.taut = 0.2; }
else { p.h = 0.0; p.red = rng.range(0.3, 0.55); p.r *= 1.5; }
}
}
export function buildLevel(ctx, spec, mods) {
const { Lesions, Prim } = mods;
const have = new Set(Lesions.lesionTypes ? Lesions.lesionTypes() : []);
const zone = ZONES[spec.zone] || ZONES.cheek;
const maxPrims = mods.maxPrims || 255;
let b = spec.tight ? [-2.3, 2.3, -3.1, 2.9] : [Math.max(-3.7, zone.bounds[0]), Math.min(3.7, zone.bounds[1]), zone.bounds[2], zone.bounds[3]];
const perLesionRng = (k) => makeRng((spec.seed ^ Math.imul(k + 1, 2654435761)) >>> 0);
if (typeof Lesions.generateLesions === 'function') {
const n0 = ctx.deform.prims.length;
try {
const types = {};
for (const t in spec.counts) { const real = have.has(t) ? t : LESION_FALLBACK[t]; if (real && have.has(real)) types[real] = (types[real] || 0) + spec.counts[t]; }
const hero = types.whitehead ? 'whitehead' : types.pustule ? 'pustule' : undefined;
const all = Object.values(types).reduce((a, v) => a + v, 0); let des = null;
for (const sizeScale of spec.tight ? [2.1, 1.9, 1.6, 1.3, 1.1, 1] : [2.5, 2.25, 2, 1.8, 1.6, 1.45, 1.3, 1.15, 1]) {
des = Lesions.generateLesions(makeRng(spec.seed), { inset: 0.72, types: { ...types }, bounds: b, hero: spec.tight ? undefined : hero, boss: false, decor: 0, sizeScale, difficulty: clamp((spec.n || 6) / 14, 0, 1) });
if (!Array.isArray(des) || des.length >= all) break;
}
if (Array.isArray(des) && des.length && des.every(d => d && typeof d.type === 'string' && isFinite(d.x) && isFinite(d.y))) {
const lesions = [], taken = [];
des.forEach((d, k) => {
const cost = d.type === 'filaments' || d.type === 'cam' ? 22 : d.type === 'boil' ? 6 : 3;
if (ctx.deform.prims.length + cost > maxPrims - 2) return;
const p0 = ctx.deform.prims.length;
const l = Lesions.createLesion(d.type, ctx, lesions.length + 1, d.x, d.y, perLesionRng(k), d.opts);
l._prims = ctx.deform.prims.slice(p0); l.want = d.type;
lesions.push(l); taken.push({ x: d.x, y: d.y, f: (LESIONS[d.type]?.foot || 0.7) * Math.max(1, d.size || 1) });
});
decorate(ctx, makeRng(spec.seed ^ 0xdec0), taken, spec.zone, maxPrims - ctx.deform.prims.length - 4, Prim);
return { lesions, via: 'generateLesions' };
}
} catch (err) { console.warn('generateLesions failed, using the built-in layout', err); ctx.deform.prims.length = n0; }
}
const rng = makeRng(spec.seed), lesions = [], taken = [];
const order = [];
for (const t of ['boil', 'filaments', 'cam', 'cheese', 'cyst', 'twin', 'volcano', 'winer', 'amber', 'pustule', 'whitehead', 'milium', 'ingrown', 'papule', 'blackhead']) {
for (let i = 0; i < (spec.counts[t] || 0); i++) order.push(t);
}
const place = (want, k) => {
const type = have.has(want) ? want : LESION_FALLBACK[want];
const foot = LESIONS[want].foot;
if (type === null || type === undefined || !have.has(type)) {
if (Prim && ctx.deform.prims.length < maxPrims - 2) {
const x = rng.range(b[0], b[1]), y = rng.range(b[2], b[3]);
const p = ctx.deform.add(new Prim(x, y, 0.3)); p.h = 0.07; p.red = 1.0; p.sharp = 1.6; p.taut = 0.4;
taken.push({ x, y, f: 0.5 });
}
return;
}
const primCost = type === 'filaments' || type === 'cam' ? 21 : 2;
if (ctx.deform.prims.length + primCost > maxPrims - 3) return;
for (let tries = 0; tries < 300; tries++) {
const hero = lesions.length === 0 ? 0.3 : (foot > 1 ? 0.65 : 1);
const x = rng.range(b[0], b[1]) * hero, y = rng.range(b[2], b[3]) * hero - (want === 'filaments' && spec.zone === 'nose' ? 1.2 : 0);
const gap = tries < 200 ? 0.35 : 0.12;
if (taken.some(t => Math.hypot(t.x - x, t.y - y) < t.f + foot + gap)) continue;
taken.push({ x, y, f: foot });
const n0 = ctx.deform.prims.length;
const l = Lesions.createLesion(type, ctx, lesions.length + 1, x, y, perLesionRng(k));
l._prims = ctx.deform.prims.slice(n0);
l.want = want;
lesions.push(l);
return;
}
};
order.forEach(place);
decorate(ctx, rng, taken, spec.zone, maxPrims - ctx.deform.prims.length - 4, Prim);
return { lesions, via: 'createLesion' };
}
export function frameLesions(R, lesions) {
if (!lesions.length) return { x: 0, y: 0, dist: R.maxDist * 0.62 };
let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
for (const l of lesions) { x0 = Math.min(x0, l.x - l.r); x1 = Math.max(x1, l.x + l.r); y0 = Math.min(y0, l.y - l.r); y1 = Math.max(y1, l.y + l.r); }
const t = Math.tan(CONFIG.fov * Math.PI / 360);
const needH = (y1 - y0) * Math.cos(CONFIG.camTilt) / 0.52, needW = (x1 - x0) / 0.74 / Math.max(0.3, R.camera.aspect);
return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 - 0.2, dist: clamp(Math.max(needH, needW, 3.2) / (2 * t), R.minDist, R.maxDist) };
}
