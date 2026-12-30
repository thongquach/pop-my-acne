// The "pressurised sac" family: whitehead, pustule, papule (unripe), deep cyst, boil (multi-chamber boss).
//
//   intact : squeeze above `need` wears the roof down (wall 1 -> 0); the dome swells, blanches, wobbles and
//            sweats micro-leaks. Easing off lets the wall recover a little — it is the player's pressure,
//            not a timer, that pops it.
//   burst  : jet scaled by the pressure at the moment of failure, leaning away from the stronger pad.
//   drain  : contents only move WHILE SQUEEZED. flow = f(pressure, viscosity, charge). `charge` is the
//            material within reach of the current grip: it runs down during a squeeze and refills when
//            the player lets go, so milking takes several squeezes. A fast re-squeeze gives a spurt.
//            Cysts have clogs (thick plugs) that need a hard push and release as extra climaxes, and end
//            with the sac itself sliding out whole.
//   after  : blood tail -> clear serum -> spent. Squeezing a spent lesion bruises it ('penalty').
//
// Review round 2:
//   * sweet band: the roof fails cleanly between `need` and `need + band`. Bursting it ABOVE the band is an
//     over-pressure pop — bigger spray, blood in it, burst { over: true } (the grader docks it).
//   * the grip is analog: `charge` refills in proportion to how far the fingers relax from the last peak
//     (a natural pulsing pinch milks), creeps back slowly even on a dead hold (a pure hold never stalls),
//     and every quick relax-and-re-squeeze with a full grip is a stroke that fires a spurt.
//   * a dry grip / a leaned-on clog / a sealed roof raise a cue (see base.js 'cue') instead of silence.
//   * clogs give visibly: leaning on one drives tension (ring, creaks, haptic ticks, dome bulge) and works it loose in ~2 s.
//
// Squeeze-feel round:
//   * no two roofs are alike: each lesion has its own toughness (`tough`, 0.72..1.5 x wallTime). A tough one holds out
//     longer and goes off harder. A sudden push on a weakened roof (pressure spike) pops it at once, with a bonus.
//   * burst violence k = pressure + overshoot above the yield point + how fast it was still rising + thumb pumping /
//     kneading + toughness (burst { k, strong }): a motionless hold gives a modest pop, a worked one a proper jet.
//   * a steady hold drains in GLUGS: pockets break loose by themselves every second or so (lurch { glug }), small ones
//     sputter, so the dead-hold path has rhythm too and never stalls. Easing the grip to about three quarters of its
//     peak already lets the contents settle back; re-squeezing fires a spurt.
//   * a lesion that cannot give yet (sealed cyst, unripe papule) answers every squeeze: quiver, creaks, a throb of
//     tension, the contents rising faintly — and says what it needs (base.js hint).
//   * surprises: a double-chamber head (`twin`: pops, drains half, seals, swells and pops AGAIN — chamber + surprise
//     events), and a chain reaction (a strong burst makes a ripe neighbour sweat pus and weakens its roof).
import { Lesion, registerLesion, pick, mix4, COL, hint } from './base.js';
import { StickSlip, plugHandle } from './stickslip.js';
import { CONFIG, clamp, lerp, damp, smooth } from '../config.js';

export class Sac extends Lesion {
  static type = 'sac';
  static def = {
    R: [0.42, 0.56], H: [0.20, 0.27], headR: [0.115, 0.16], sharp: 1.7, red: 0.95, taut: 0.8, head: 1,
    yield: 0.46, yieldOpen: 0.26, yieldSealed: 0.46, needsOpen: false,
    wallTime: 0.95, wallHeal: 0.22,          // seconds of full overpressure to fail / recovery per second when eased off
    visc: 1, depth: 0.15, ripeness: [0.9, 1], ripenTime: 4.5,
    band: 0.36,                              // width of the sweet band above `need`
    volume: 2.3, stroke: 0.55,               // seconds of full-flow milking / fraction one grip can deliver (a plain whitehead is done in ~3 grips)
    ropeLen: [1.7, 2.5], ropeR: 0.040, ropeShare: 1,
    jet: 26, jetSpeed: 5.0, lensDrops: 2, power: 1, oozeRate: 16,
    blood: 0.7, serum: 0.6, bloodDrops: 4,
    clogs: 0, sac: false, sacLen: 0, chambers: 1,
    lance: [0.08, 0.5],
    color: COL.PUS, colorOld: COL.PUS_OLD,
  };
  constructor(ctx, id, x, y, rng, opts) {
    super(ctx, id, x, y, rng, opts);
    const D = Object.assign({}, this.constructor.def, this.opts.def);
    const sz = this.size;
    const t = this.t = Object.assign({}, D, {
      R: pick(rng, D.R, sz), H: pick(rng, D.H, Math.sqrt(sz)), headR: pick(rng, D.headR, sz), ropeLen: pick(rng, D.ropeLen, sz),
      volume: pick(rng, D.volume, sz), chambers: Math.round(pick(rng, D.chambers)), sacLen: pick(rng, D.sacLen, sz),
    });
    this.r = t.R;
    this.visc = t.visc; this.depth = t.depth; this.ripeness = this.opts.ripeness ?? pick(rng, D.ripeness); this.inflam = t.red;
    this.chambers = null; this.ci = 0; this.done = [];
    if (t.chambers > 1) {
      // boss: a big angry mound with several separate heads
      const m = this.mound = this.addPrim(x, y, t.R * 1.25);
      m.h = t.H * 0.7; m.sharp = 1.3; m.red = t.red; m.taut = 0.45;
      this.chambers = [];
      const a0 = rng() * 6.283;
      for (let i = 0; i < t.chambers; i++) {
        const a = a0 + i / t.chambers * 6.283 + rng.range(-0.3, 0.3), d = i === t.chambers - 1 ? 0 : t.R * rng.range(0.42, 0.55);
        const cx = x + Math.cos(a) * d, cy = y + Math.sin(a) * d * 0.9;
        const p = this.addPrim(cx, cy, t.R * (d === 0 ? 0.5 : 0.4));
        this.initPrim(p, d === 0 ? 0.62 : 0.5, 0.75);
        this.chambers.push({ x: cx, y: cy, prim: p });
      }
      this.selectChamber(0);
    } else {
      this.prim = this.addPrim(x, y, t.R);
      this.initPrim(this.prim, 1, 1);
    }
    this.rope = null; this.ropeLeft = t.ropeLen; this.emitAcc = 0; this.leakAcc = 0; this.tailAcc = 0;
    this.since = 0; this.idleT = 0; this.charge = 1; this.boost = 0; this.spurtCd = 0; this.headShow = this.headTarget(0);
    this.prim.pus = this.headShow;
    this.makeClogs();
    this.sacSlip = null; this.sacStrand = null; this.pullS = 0; this._tick = 0;
    this.gripPeak = 0; this.gripLow = 0; this.relaxed = true; this.relT = 9; this.dryT = 0; this.passiveT = 0; this.drainT = 0;
    // ---- private dice (own stream: the level layout does not change)
    const h = this.own;
    this.tough = this.opts.tough ?? (0.72 + 0.78 * h() * h() + 0.2 * h());           // most are easy, a few are stubborn
    const plain = !this.chambers && !t.sac && !t.needsOpen;
    this.twin = this.opts.twin ?? (plain && h() < 0.17);                              // double chamber
    this.twinAt = 0.4 + 0.16 * h(); this.twinDone = false;
    this.chainK = h(); this.primed = 0; this._symT = 0; this.quiver = 0;
    this.glug = 0; this.glugT = 0.5 + 0.6 * h(); this.overT = 0; this.strainT = 0; this.spike = 0; this.bursts = 0; this.kMax = 0; this.glugs = 0;
  }
  /** pressure window in which the roof fails cleanly (shown on the ring). null once it is open */
  get sweet() {
    const st = this.state;
    if (st !== 'idle' && st !== 'pressing' && st !== 'straining') return null;
    if (this.ripeness < 0.6 || (this.t.needsOpen && !this.opened && this.warmth < 0.25)) return null;
    const lo = clamp(this.need ?? this.t.yield, 0.1, 0.9), steady = (this.ctx.game && this.ctx.game.mods && this.ctx.game.mods.steady) || 0;
    return [lo, clamp(lo + this.t.band + 0.04 * steady, lo + 0.1, 1)];
  }
  initPrim(p, hk, headk) {
    const t = this.t;
    p.h = t.H * hk; p.sharp = t.sharp; p.red = t.red; p.pus = t.head; p.taut = t.taut; p.headR = t.headR * headk;
    p._hk = hk; p._headk = headk;
  }
  selectChamber(i) {
    const c = this.chambers[i]; this.ci = i; this.prim = c.prim; this.ox = c.x; this.oy = c.y;
  }
  makeClogs() {
    const t = this.t, rng = this.rng; this.clogs = [];
    const n = this.chambers ? (this.ci === this.chambers.length - 1 ? 1 : 0) : t.clogs;
    for (let i = 0; i < n; i++) this.clogs.push({ at: 0.86 - (i + rng.range(0.25, 0.75)) * 0.72 / n, need: rng.range(0.62, 0.8), time: rng.range(0.55, 0.9), strain: 0, hit: false });
  }
  headTarget(T) { return this.t.head * smooth(0.5, 1, this.ripeness); }
  get H() { return this.t.H * (this.prim._hk || 1); }
  get headR() { return this.t.headR * (this.prim._headk || 1); }

  update(dt) {
    super.update(dt);
    let s = this.input(dt);
    if (this.autoPump && this.auto > 0) {       // scripted milking: squeeze, let go, squeeze...
      const ph = this.time % 1.7; s = this.s = this.P = ph < 0.28 ? 0.04 : this.autoP;
      if (this.state === 'spent' || this.state === 'serum') this.auto = 0;
    }
    this.since += dt;
    this.idleT = s < 0.1 ? this.idleT + dt : 0;
    if (this.primed > 0) this.primed -= dt;
    if (this.quiver > 0) this.quiver = Math.max(0, this.quiver - dt * 1.4);
    if (this._symT > 0) { this._symT -= dt; if (this._symT <= 0) this.sweat(); }
    for (const d of this.done) { d.heal += dt; this.healPrim(d.prim, d.heal, 0, dt); }
    if (this.mound) { const m = this.mound; m.blanch = (this.t.sac ? 0.12 : 0.3) * s; m.red = this.inflam * (this.drained ? 0.5 + 0.5 * Math.exp(-this.heal / 12) : 1); m.h = damp(m.h, this.t.H * (this.drained ? 0.25 : 0.7 - 0.12 * this.ci), 2, dt); }
    const st = this.state;
    if (st === 'idle' || st === 'pressing' || st === 'straining') this.intact(dt, s);
    else if (st === 'burst' || st === 'draining') this.drain(dt, s);
    else if (st === 'sac') this.sacPhase(dt, s);
    else this.aftermath(dt, s);
  }

  // ------------------------------------------------------------------ intact
  intact(dt, s) {
    const t = this.t, p = this.prim, { bus, fluid, rng } = this.ctx;
    const soft = smooth(0, 0.8, this.warmth);
    let need = t.needsOpen ? lerp(t.yieldSealed, t.yield, soft) : t.yield - 0.06 * soft;
    if (this.opened) need = Math.min(need, t.yieldOpen);
    if (this.twinDone) need = Math.min(need, t.yield - 0.06);                  // the second chamber sits right under the opening
    this.need = need;
    const unripe = this.ripeness < 0.6, wallTime = t.wallTime * this.tough;
    let fut = 0;
    if (unripe) { this.hurt(dt, s, 'unripe'); this.wall = Math.min(1, this.wall + dt * t.wallHeal); fut = this.futileT; }
    else if (t.needsOpen && !this.opened && s > 0.12 && s <= need) {
      // a deep one that is still shut: say so at once (and only hurt when it is really being forced)
      if (soft < 0.3) this.hurt(dt, s > 0.55 ? s : Math.min(s, 0.29), 'sealed', 0.3, 'compress');
      else { this.say('sealed', 'lancet'); this.futile(dt, s, 'sealed'); if (s > 0.2) hint(this.ctx.game, 'soft:' + this.type, 'Mềm rồi đó — giờ lấy Kim chích mở đường cho nhân ra.', this, 'lancet'); }
      this.wall = Math.min(1, this.wall + dt * t.wallHeal); fut = this.futileT;
    }
    else if (s > need) {
      const ex = (s - need) / (1.001 - need);
      this.wall -= (0.35 + 0.65 * ex) * dt / wallTime * (this.opened ? 1.5 : 1) * (this.primed > 0 ? 1.25 : 1);
      this.strainT += dt;
      this.workI = Math.min(1.2, (this.workI || 0) + dt * (0.25 + ex));        // pressure history: how long and how far past the yield point it was held
      const band = this.sweet; if (band && s > band[1] + 0.02) this.overT += dt;
      // a sudden push on a roof that is already giving: it goes NOW, and harder
      if (this.wall < 0.5 && this.wall > 0 && this.ds > 1.7 && ex > 0.12) { this.spike = clamp((this.ds - 1.7) / 3.5, 0.15, 1); this.wall = 0; }
    }
    else if (this.primed <= 0) this.wall = Math.min(1, this.wall + dt * t.wallHeal);
    if (!(s > need) && this.workI > 0) this.workI = Math.max(0, this.workI - dt * 0.5);
    const T = this.tension = clamp(Math.max((1 - this.wall) * 0.84 + (s > 0.02 ? 0.16 * Math.min(1, s / need) : 0), fut), 0, 1);
    this.setState(!unripe && s > need ? 'straining' : s > 0.02 ? 'pressing' : 'idle');
    // dome swells, blanches and the head stretches as the contents are forced upwards
    const wob = T * s * (0.4 + 0.6 * T) + this.quiver * 0.5, H = this.H * (this.twinDone ? 0.72 : 1);
    // (the head throbs: a slow pulse that quickens and deepens as the roof gets close to giving)
    const throb = fut > 0 ? 0.5 + 0.5 * Math.sin(this.time * 9) : 0.5 + 0.5 * Math.sin(this.time * (5 + 13 * T));
    if (fut <= 0 || !unripe) { p.wx = Math.sin(this.time * 27) * t.R * 0.035 * wob + this.bias.x * 0.03 * s; p.wy = Math.cos(this.time * 21 + 1) * t.R * 0.035 * wob + this.bias.y * 0.03 * s; }
    p.h = damp(p.h, H * (1 + 0.42 * s + 0.30 * T + 0.05 * wob * Math.sin(this.time * 33) + 0.035 * T * throb) * (unripe ? 0.9 + 0.1 * this.ripeness : 1), 14, dt);
    this.headShow = damp(this.headShow, this.headTarget(T), 5, dt);
    p.pus = this.headShow * (1 + 0.16 * T * (throb - 0.5)); p.headR = this.headR * (1 + 0.55 * T + 0.2 * s + 0.07 * T * throb) * (this.twinDone ? 0.8 : 1);
    p.taut = lerp(t.taut, 1, Math.max(s, T)); p.blanch = (t.sac ? 0.5 : 0.85) * s * (0.5 + 0.5 * T);
    p.red = this.inflam * (1 + 0.25 * T + (fut > 0 ? 0.18 * throb : 0)) + this.bruise * 0.4;
    if (s > 0.02) bus.emit('pressure', { lesion: this, value: s, tension: T, pain: this.pain, futile: fut > 0 });
    // micro-leaks: beads of serum/pus sweat out of the head just before it goes
    if (T > 0.5 && s > 0.4 && !unripe && fut <= 0) {
      this.leakAcc += dt * (2 + 14 * (T - 0.5));
      while (this.leakAcc > 1) {
        this.leakAcc -= 1;
        const a = rng() * 6.283, d = rng() * p.headR * 0.5;
        fluid.emit({ x: this.ox + Math.cos(a) * d, y: this.oy + Math.sin(a) * d, r: rng.range(0.014, 0.024), kind: rng() < 0.6 ? 'serum' : 'pus', amt: 0.9 });
        bus.emit('leak', { lesion: this, tension: T });
      }
    }
    if (this.wall <= 0) this.burst();
  }
  /** chain reaction: a neighbour's eruption squeezed this one too — it sweats pus and its roof is half gone */
  sympathy(from, delay = 0.4) { if (this.primed > 0 || this.cleared || this.wall <= 0) return false; this._symFrom = from; this._symT = delay; this.primed = 12; return true; }
  sweat() {
    const { bus, fluid, rng } = this.ctx, p = this.prim;
    const st = this.state;
    if (this.cleared || (st !== 'idle' && st !== 'pressing' && st !== 'straining')) return;
    this.wall = Math.min(this.wall, 0.5); this.quiver = 1; this._settle = 1.6; this.chained = true;
    for (let i = 0; i < 4; i++) { const a = rng() * 6.283, d = rng() * p.headR * 0.45; fluid.emit({ x: this.ox + Math.cos(a) * d, y: this.oy + Math.sin(a) * d, r: rng.range(0.02, 0.032), kind: i % 3 === 2 ? 'serum' : 'pus', amt: 0.9 }); }
    bus.emit('leak', { lesion: this, tension: 0.8 });
    bus.emit('surprise', { lesion: this, kind: 'chain', from: this._symFrom, x: this.ox, y: this.oy, text: 'Nốt bên cũng rỉ theo!' });
  }
  chain(k) {
    const g = this.ctx.game; if (!g || !g.lesions || k < 1.0 || this.chainK > 0.3 || this._chained) return;     // (a rare treat: a hard pop, about one lesion in three, once)
    let best = null, bd = 2.4 + this.r;
    for (const o of g.lesions) {
      if (o === this || !(o instanceof Sac) || o.cleared || o.chambers || o.t.needsOpen || o.ripeness < 0.6 || o.primed > 0 || (o.state !== 'idle' && o.state !== 'pressing')) continue;
      const d = Math.hypot(o.x - this.x, o.y - this.y);
      if (d < bd + o.r) { bd = d - o.r; best = o; }
    }
    if (best) { this._chained = true; best.sympathy(this); }
  }

  burst(scale = 1) {
    const t = this.t, p = this.prim, { bus } = this.ctx;
    const s = Math.max(this.s, 0.3);
    // how violent: pressure at failure (+ how fast it was still rising); a lanced head just gives way
    // (+ what the thumb was doing: a kneading / pumping finger pops harder than a dead hold, and no two pops are alike)
    const band = this.sweet, over = !!band && this.s > band[1] + 0.02 && !this.auto && !this.twinDone;   // (the hidden second chamber is a gift, never a fault)
    const big = t.power >= 1.3;                 // big lesions erupt even when lanced; only small lanced heads "just give way"
    const need = this.need ?? t.yield, ex = clamp((this.s - need) / (1.001 - need), 0, 1), spike = this.spike || 0, again = this.twinDone;
    const k = clamp((0.5 + 0.62 * s + 0.2 * ex + 0.07 * Math.max(0, this.ds) + 0.45 * (this.pump || 0) + 0.24 * (this.tough - 1) + 0.25 * spike + 0.10 * clamp((this.workI || 0) / 0.9, 0, 1)) * (this.opened ? (big ? 0.88 : 0.62) : 1) * this.rng.range(0.94, 1.1) * (over ? 1.12 : 1) * (again ? 0.9 : 1), 0.45, 1.6) * scale;
    this.overBurst = this.overBurst || over; this.burstS = this.s; this.bursts++; this.kMax = Math.max(this.kMax, k); this.spike = 0;
    this.setState('burst'); this.since = 0; this.tension = 0; this.wall = 0; this.burstK = k;
    p.holeR = this.headR * 0.50; p.holeD = 0.03; p.wound = 1; p.blanch = 0; p.wx = p.wy = 0;
    // (the harder it goes, the more it arcs across the frame instead of straight at the lens)
    const { pos, dir } = this.pore(0.34 + 0.3 * Math.min(1.2, k));
    this.jetDir = dir;
    // THE FIRST FRAME. viol 0..1: how violent this pop is (pressure, overshoot, pumping, spike, how long it was held)
    const viol = this.viol = clamp((k - 0.62) / 0.75, 0, 1) * (this.opened && !big ? 0.5 : 1);
    // the coherent stream (one glossy tube): already a few hundredths of a second old on the frame the roof fails
    this.stream(pos, dir, t.jet * 1.9 * k, k, big ? 0.06 + 0.05 * viol : 0.025 + 0.03 * viol);
    const em = this.jetEm, jd = em ? { x: em.dx, y: em.dy, z: em.dz } : dir, jv = em ? em.speed : t.jetSpeed * k * 1.1, rj = 0.05 * (0.8 + 0.3 * t.power);
    // ...led by a thin fast jet that is ALREADY well out of the pore (same aim as the stream, so it reads as its whip-thin
    // front, not as a second squirt), and a handful of flecks thrown wide
    if (em) {
      this.jet(pos, jd, { count: 12 + 10 * viol, speed: jv * (1.16 + 0.2 * viol), rawSpread: 0.02, r: rj * (0.36 + 0.1 * viol), kind: 'pus', duration: (0.085 + 0.05 * viol) * (big ? 1.3 : 1), wag: 0.05, decay: 0.3, prewarm: (0.05 + 0.045 * viol) * (big ? 1.25 : 1), aim: false, serumMix: 0.12 });   // (big lesions are framed from further away: their lead has to be longer to read)
      this.jet(pos, jd, { count: 2 + 5 * viol, speed: jv * (0.95 + 0.25 * viol), spread: 0.55 + 0.25 * viol, r: 0.036 * (0.8 + 0.3 * t.power), kind: 'pus', duration: 0.04, prewarm: 0.035 + 0.03 * viol });
    } else this.jet(pos, dir, { count: Math.min(4, t.jet * 0.2 * k), speed: t.jetSpeed * k * 1.1, spread: 0.5, r: 0.04 * (0.8 + 0.3 * t.power), kind: 'pus', power: k * t.power, duration: 0.05 });
    // where it will come down (for the camera)
    const g = CONFIG.gravity, gz = Math.abs(g[2]) || 11, Tf = 2 * Math.max(jd.z, 0.2) * jv / gz * 0.9;
    const land = { x: pos.x + jd.x * jv * Tf, y: pos.y + jd.y * jv * Tf + 0.5 * g[1] * Tf * Tf };
    const lens = Math.round(t.lensDrops * clamp((k - 0.8) * 2.2, 0, 1));
    if (lens > 0) this.lensShot(pos, lens, t.power);
    this.startRope();
    // big, deep ones (cyst, boil): the first thing out is a fat, forceful SURGE of the thick contents that travels — the
    // rope leaves the pore at speed for a few tenths of a second and is thrown clear before it starts to coil
    if (t.power >= 1.8 && this.rope) this.surge(dir, viol);
    this.boost = 1; this.charge = 1; this.spurtCd = 0.5; this.gripPeak = this.s; this.gripLow = this.s; this.relaxed = false; this.dryT = 0; this.strokes = Math.max(1, this.strokes);
    if (over) {                                 // crushed it: the spray tears the rim and takes blood with it
      this.jet(pos, dir, { count: t.jet * 0.35 * k, speed: t.jetSpeed * k * 0.9, spread: 0.95, r: 0.03, kind: 'pus', bloodMix: 0.5, duration: 0.05 });
      this.well('blood', 2 + Math.round(t.power), 0.03);
      this.inflam = Math.min(1.7, this.inflam + 0.2); this.bruise = Math.min(1, this.bruise + 0.2); this.pain = Math.max(this.pain, 0.5);
    }
    const power = t.power * (0.5 + 0.55 * k);
    // soft = "it just gave way": only a small head that was lanced first. Everything else gets the full eruption.
    const soft = !big && this.opened && !again && power < 0.82;
    bus.emit('burst', { lesion: this, power, x: this.ox, y: this.oy, pressure: s, dir, soft, over, speed: t.jetSpeed * k * 1.1, chamber: this.chambers ? this.ci : undefined, sound: this.constructor.sound,
      k, strong: !soft && k >= 0.98, spike: spike > 0, twin: again || undefined, land, viol });
    if (!soft) this.chain(k);
  }
  /** the coherent squirt after the first spray */
  stream(pos, dir, count, k, prewarm = 0) {
    const t = this.t, fluid = this.ctx.fluid;
    this.jetLeft = 0; this.squirt = null;
    if (fluid.emitJet) {
      try {
        // (a big dome needs a column to match: the tube scales with the head, and it runs longer and fuller)
        const big = t.power >= 1.3;
        this.jetEm = fluid.emitJet({ pos: { x: pos.x, y: pos.y, z: pos.z + 0.03 }, dir, speed: t.jetSpeed * k * 1.1, rate: count / (big ? 0.3 : 0.42), duration: big ? 0.8 : 0.5, r: Math.max(0.05 * (0.8 + 0.3 * t.power), big ? this.headR * 0.4 : 0), kind: 'pus', spread: 0.03, wag: 0.16, decay: 0.65, prewarm });
        return;
      } catch (_) { /* old fluid: fall through */ }
    }
    this.jetTotal = this.jetLeft = Math.round(count);
    // a thin, limp rope fired at speed — reads as a continuous stringy jet
    this.squirt = this.ctx.strands.create(pos, dir, { radius: 0.015 * (0.7 + 0.5 * t.power), segLen: 0.045, bend: 0.05, damping: 0.992, maxNodes: 48, sides: 6, friction: 0.85, lump: 0.28, colorAt: () => t.color });
    this.squirtT = 0; this.jetAcc = 0; this.jetPhase = this.rng() * 6.283;
  }
  startRope() {
    const t = this.t, rng = this.rng;
    const { pos, dir } = this.pore(0.35);
    const k0 = this.ropeCount = (this.ropeCount || 0) + 1;
    // squeeze 1: the pressurised gush. squeeze 2: what was sitting deeper — thicker, stiffer, slower, less of it.
    // squeeze 3+ / nearly empty: a thin string, streaked with blood, with clear serum weeping round it ("that was it").
    const sq = this.sq || 1, late = this.vol < 0.24, thick = t.visc > 1.1;
    const rk = this.ropeK = late ? 0.66 : sq === 2 ? 1.24 : sq >= 3 ? 0.9 : 1;
    const R = t.ropeR * rk * rng.range(0.94, 1.08);
    this.rope = this.ctx.strands.create(pos, dir, {
      radius: R, segLen: R * (thick ? 1.05 : 1.25), bend: sq === 2 ? 0.34 : thick ? 0.3 : 0.22, damping: sq === 2 || thick ? 0.86 : 0.90, maxNodes: 64, sides: 8, friction: 0.75, kind: 'pus',
      lump: thick ? 0.03 : 0.06, vary: thick ? 0.13 : sq === 2 ? 0.3 : 0.24, slump: thick ? 0.34 : 0.24, bloodMix: late ? 0.42 : sq >= 3 && this.vol < 0.45 ? 0.16 : 0,
      colorAt: (k) => (this.vol < 0.2 ? mix4(t.color, COL.BLOODY, clamp((0.2 - this.vol) * 5, 0, 0.85)) : (k0 > 1 || k > 3 ? t.color : t.colorOld)),
      // (the wet lesions flood the place: a let-go rope left waiting 7 s stood out of the pool as a stalk)
      ...(t.jet >= 40 ? { melt: 1.6 } : null),
    });
  }
  surge(dir, viol) {
    const r = this.rope, { deform } = this.ctx;
    // lean it well off the lens axis so the travel reads on screen (same heading as the jet)
    const dx = dir.x, dy = dir.y, dz = dir.z * 0.62, l = Math.hypot(dx, dy, dz) || 1;
    r.dir.x = dx / l; r.dir.y = dy / l; r.dir.z = dz / l;
    this.surgeD0 = r.o.damping; this.surgeB0 = r.o.bend; this.surgeC0 = r.o.curl;
    r.o.damping = 0.985; r.o.bend = 0.5; r.o.curl = 0;
    this.surgeT0 = this.surgeT = 0.26 + 0.10 * viol; this.surgeV = 4.2 + 2.6 * viol; this.surgeRope = r;
    // already a few hundredths of a second old on the frame the roof fails (the hit-stop freezes that frame)
    const h = 1 / 90, n = Math.round(4 + 4 * viol);
    for (let i = 0; i < n && r.attached; i++) { r.feed(this.surgeV * h); r.update(h, deform); this.ropeLeft -= this.surgeV * h * 0.5; }
  }
  surgeStep(dt) {
    const r = this.surgeRope;
    if (!r || r !== this.rope || !r.attached || r.dead) { this.surgeEnd(); return; }
    const k = clamp(this.surgeT / this.surgeT0, 0, 1), len = this.surgeV * (0.35 + 0.65 * k) * dt;
    r.pore.z = this.ctx.deform.heightAt(this.ox, this.oy) - 0.01;
    r.feed(len); this.ropeLeft = Math.max(0, this.ropeLeft - len * 0.5);
    this.surgeT -= dt;
    if (this.surgeT <= 0) this.surgeEnd();
  }
  surgeEnd() {
    const r = this.surgeRope; this.surgeRope = null; this.surgeT = 0;
    if (r && !r.dead) { r.o.damping = this.surgeD0; r.o.bend = this.surgeB0; r.o.curl = this.surgeC0; }
  }
  spurt(k) {
    const t = this.t, { bus } = this.ctx;
    const { pos, dir } = this.pore(0.4);
    this.jet(pos, dir, { count: t.jet * 0.3 * k, speed: t.jetSpeed * (0.55 + 0.4 * k), spread: 0.35, r: 0.024 * (0.8 + 0.3 * t.power), kind: 'pus', power: k });
    this.boost = Math.max(this.boost, 0.55 * k); this.spurtCd = 0.55; this.spurts++;
    bus.emit('spurt', { lesion: this, power: t.power * 0.45 * k, x: this.ox, y: this.oy });
  }

  // ------------------------------------------------------------------ draining
  drain(dt, s) {
    const t = this.t, p = this.prim, { fluid, bus, rng, deform } = this.ctx;
    this.boost = Math.max(0, this.boost - dt * 3);
    if (this.state === 'burst' && this.since > 0.35) this.setState('draining');
    if (this.surgeRope) this.surgeStep(dt);
    if (this.squirt && this.squirt.attached) {
      this.squirtT += dt;
      const k = this.squirtT / 0.26, d = this.jetDir, sq = this.squirt;
      if (k >= 1) { sq.release(); this.squirt = null; }
      else {
        const wx = 0.22 * Math.sin(this.jetPhase + k * 8), wy = 0.16 * Math.cos(this.jetPhase * 1.7 + k * 6);
        const l = Math.hypot(d.x + wx, d.y + wy, d.z);
        sq.dir.x = (d.x + wx) / l; sq.dir.y = (d.y + wy) / l; sq.dir.z = d.z / l;
        sq.pore.z = deform.heightAt(this.ox, this.oy);
        sq.feed(t.jetSpeed * this.burstK * (1.15 - 0.75 * k) * dt);
      }
    }
    if (this.jetLeft > 0) {
      // stream: closely spaced droplets with a slowly wagging direction read as a continuous squirt
      this.jetAcc += dt * this.jetTotal / 0.24;
      const z = deform.heightAt(this.ox, this.oy) + 0.03, d = this.jetDir;
      while (this.jetAcc >= 1 && this.jetLeft > 0) {
        this.jetAcc -= 1; this.jetLeft -= 1;
        const k = 1 - this.jetLeft / this.jetTotal;
        const wag = 0.16 * Math.sin(this.jetPhase + k * 9), wag2 = 0.12 * Math.cos(this.jetPhase * 1.7 + k * 7);
        const sp = t.jetSpeed * this.burstK * (1.15 - 0.75 * k) * rng.range(0.95, 1.04), j = 0.022;
        fluid.emit({ x: this.ox, y: this.oy, z, vx: (d.x + wag + rng.range(-j, j)) * sp, vy: (d.y + wag2 + rng.range(-j, j)) * sp, vz: d.z * sp, r: rng.range(0.016, 0.034) * (0.8 + 0.3 * t.power) * (1 - 0.3 * k), kind: 'pus', air: true });
      }
    }
    // the grip: what is within reach of this squeeze runs down, letting go lets the contents settle back
    // ANALOG: any relax below ~two thirds of the last peak refills in proportion to how far the fingers opened; a dead hold
    // still creeps (deep contents settle towards the opening), so nothing ever stalls.
    this.gripPeak = Math.max(this.gripPeak, s); this.gripLow = Math.min(this.gripLow, s); this.relT += dt;
    const relaxAt = Math.max(0.15, this.gripPeak * 0.76);
    if (s < relaxAt) {
      const depth = s < 0.15 ? 1 : clamp(1 - (s - 0.12) / Math.max(relaxAt - 0.12, 0.05), 0, 1);
      this.charge = Math.min(Math.max(this.charge, Math.max(0.62, 1 - 0.14 * ((this.sq || 1) - 1))), this.charge + dt * 3.2 * (0.34 + 0.66 * depth));
      if (!this.relaxed) { this.relaxed = true; this.relT = 0; this.gripLow = s; }
    } else if (s > 0.3) {
      // (a dead hold settles at a steady, modest ooze; a thumb that keeps kneading / pumping massages the contents towards
      //  the opening — continuous milking, no need to let go)
      const work = clamp((this.pump || 0) / 0.3, 0, 1);
      this.charge = Math.min(1, this.charge + dt * (0.15 / (t.volume * t.stroke) + 0.55 * work));
      if (work > 0.3) { this.workT = (this.workT || 0) + dt; this.dryT = 0; }
    }
    let stroke = false;
    if (this.relaxed && s > Math.max(0.28, this.gripLow + 0.14) && this.ds > 0) {
      // a new stroke
      this.relaxed = false; this.gripPeak = s; this.strokes++; stroke = true; this.dryT = 0;
      // a new squeeze of the same lesion lays a NEW rope (see startRope): the old one is let go where it lies
      if (this.since > 0.6) { this.sq = (this.sq || 1) + 1; if (this.rope && this.rope.attached && this.rope.length > t.ropeR * 5) { this.rope.release(); this.rope = null; } }
    }
    const visc = t.visc * (1 - 0.3 * this.warmth);
    const drive = s > 0.12 ? Math.pow((s - 0.1) / 0.9, 1.25) : 0;
    this.glug = Math.max(0, this.glug - dt * 2.4);
    let flow = (Math.max(this.boost * 0.9, drive * (0.07 + 0.93 * this.charge)) + this.glug * 0.55 * Math.min(1, drive * 2.5)) / visc;
    // clogs: a thick plug blocks the channel until a hard push clears it -> extra climax
    const clog = this.clogs[0];
    let clogged = false;
    if (clog && this.vol <= clog.at) {
      clogged = true;
      if (!clog.hit) { clog.hit = true; bus.emit('snag', { lesion: this, need: clog.need }); }
      flow *= 0.05;
      if (clog.need0 === undefined) { clog.need0 = clog.need; clog.lean = 0; clog.leanT = 0; }
      if (s > clog.need) { clog.strain += dt * (0.55 + (s - clog.need) / (1.001 - clog.need)) / clog.time; clog.lean = Math.max(clog.lean, 0.5); }
      else if (s > 0.36) {
        // leaned on (firm, not quite enough): the plug visibly works loose — the tension climbs, the dome bulges,
        // it creaks and ticks — and in a couple of seconds it gives. No dead air, no dead ends for one finger.
        clog.need = Math.max(0.4, clog.need - dt * 0.2); clog.leanT += dt;
        clog.lean = clamp((clog.need0 - clog.need) / Math.max(0.03, clog.need0 - s), 0, 1);
        clog.strain = Math.min(0.62, clog.strain + dt * 0.3 / clog.time);
        if (clog.leanT > 1) this.say('stuck');
      } else clog.strain = Math.max(0, clog.strain - dt * 0.35);
      const creak = 0.06 * Math.sin(this.time * 17) * Math.sin(this.time * 5.3);
      this.tension = clamp(Math.max(clog.strain, s > 0.36 ? 0.34 + 0.52 * clog.lean + creak : 0), 0, 1);
      // (never silent: the plug weeps round its edges and ticks while it is being worked on)
      if (s > 0.36) {
        this.leakAcc += dt * (1.6 + 3 * this.tension);
        if (this.leakAcc > 1) { this.leakAcc = 0; const a = rng() * 6.283; fluid.emit({ x: this.ox + Math.cos(a) * p.holeR, y: this.oy + Math.sin(a) * p.holeR, r: rng.range(0.016, 0.028), kind: rng() < 0.5 ? 'serum' : 'pus', amt: 0.9 }); bus.emit('leak', { lesion: this, tension: this.tension }); }
      }
      if (clog.strain >= 1) { this.clogs.shift(); this.climax(); }
    } else this.tension = 0;
    this.spurtCd -= dt;
    // spurts: a fast squeeze (pinch), or any quick re-squeeze with a full grip (one finger / mouse rhythm)
    if (!clogged && this.vol > 0.12 && this.spurtCd <= 0 && this.boost < 0.3 && this.since > 0.5) {
      if (this.ds > 2.0 && s > 0.45 && this.charge > 0.55) this.spurt(clamp(0.5 + 0.5 * s, 0, 1));
      else if (stroke && this.relT < 1.7 && this.charge > 0.45) this.spurt(clamp(0.38 + 0.45 * s + 0.9 * (this.pump || 0) + 0.2 * this.charge, 0.4, 1));
    }
    // a steady hold drains in glugs: a pocket breaks loose by itself every second or so (felt, heard, seen), now and then
    // with a little sputter — so holding still is slower than milking, but never dead
    if (!clogged && !stroke && s > 0.3 && this.since > 0.7 && this.boost < 0.1 && this.vol > 0.04) {
      this.glugT -= dt * (0.45 + s) * (0.6 + 0.4 * this.vol);
      if (this.glugT <= 0) {
        const g = rng.range(0.35, 1);
        this.glugT = rng.range(0.55, 1.25); this.glug = Math.max(this.glug, g); this.glugs++;
        this.charge = Math.min(1, this.charge + 0.12 * g);
        bus.emit('lurch', { lesion: this, len: 0.04 * g, power: 0.25 + 0.4 * g, kind: 'pus', glug: true });
        if (g > 0.78 && this.vol > 0.18 && this.spurtCd <= 0) { const sp = this.spurts; this.spurt(0.34 + 0.2 * g); this.spurts = sp; }      // (a sputter, not a player's spurt)
      }
    }
    // a dry grip must read as one: cue, squeak, ring — on every level
    if (!clogged && this.charge < 0.6 && s > 0.3 && this.boost < 0.05 && (this.pump || 0) < 0.1) { this.dryT += dt; this.passiveT += dt; if (this.dryT > 0.8) this.say('dry'); } else if (s < 0.2 || this.charge > 0.7) this.dryT = 0;
    this.drainT += dt;
    if (this.twin && !this.twinDone && this.vol <= this.twinAt && this.boost < 0.3) { this.secondChamber(); return; }
    const floor = t.sac && this.lastChamber ? 0.06 : 0;
    if (flow > 0.004 && this.vol > floor) {
      const dv = Math.min(this.vol - floor, flow * dt / t.volume * (this.autoPump && this.auto > 0 ? Math.max(1, t.volume / 2.2) : 1));   // (forcePop hurries)
      this.vol -= dv;
      if (this.boost < 0.05) this.charge = Math.max(0, this.charge - dv / t.stroke);
      // rope of pus, fed like toothpaste
      if (this.ropeLeft > 0) {
        if (!this.rope || !this.rope.attached || this.rope.dead) this.startRope();
        const rk = this.ropeK || 1, len = Math.min(this.ropeLeft, dv * t.ropeLen * t.ropeShare / (rk * rk) * (rk < 0.8 ? 0.55 : 1));     // (a fatter rope is a shorter one; the last string is mostly ooze)
        this.rope.pore.z = deform.heightAt(this.ox, this.oy) - 0.01;
        this.rope.feed(len);
        this.ropeLeft -= len;
        this.ropeSpeed = len / Math.max(dt, 1e-4);
      }
      // wet ooze that pools around the opening
      this.emitAcc += flow * dt * t.oozeRate;
      const thick = t.visc > 1.1;
      while (this.emitAcc > 1) {
        this.emitAcc -= thick ? 1.8 : 1;
        const a = rng() * 6.283, d = p.holeR * (thick ? rng.range(0.15, 0.7) : rng.range(0.6, 1.4));
        const bloody = this.vol < 0.25 && rng() < (0.25 - this.vol) * 3.2;
        // nearly empty: what weeps out is clear serum with a thread of blood in it, not more pus
        const clear = !bloody && this.vol < 0.2 && rng() < 0.3 + (0.2 - this.vol) * 3;
        // (a thick paste comes out as fewer, fatter, overlapping dollops right at the opening: they fuse into one mass
        //  instead of a ring of curd beads)
        fluid.emit({ x: this.ox + Math.cos(a) * d, y: this.oy + Math.sin(a) * d - 0.01, vx: Math.cos(a) * (thick ? 0.12 : 0.3), vy: Math.sin(a) * (thick ? 0.12 : 0.3) - 0.15, r: (thick ? rng.range(0.05, 0.07) : rng.range(0.03, 0.055)) * (0.85 + 0.25 * t.power) * (clear ? 0.8 : 1),
          kind: bloody ? 'blood' : clear ? 'serum' : 'pus', bloodMix: bloody ? rng.range(0.35, 0.8) : clear ? rng.range(0.05, 0.3) : this.vol < 0.4 ? rng() * (0.4 - this.vol) : 0, serumMix: clear ? 0.7 : undefined });
      }
      this.flow = flow; this.flowKind = 'pus';
      bus.emit('extrude', { lesion: this, flow, kind: 'pus', speed: this.ropeSpeed || 0, volume: this.vol, viscosity: visc });
    }
    // dome deflates as it empties (and re-swells behind a clog)
    const T = this.tension;
    p.h = damp(p.h, this.H * (0.12 + 0.88 * this.vol) * (1 + 0.35 * s + 0.3 * T), 10, dt);
    p.pus = damp(p.pus, this.headShow * this.vol * 0.6, 6, dt);
    p.headR = damp(p.headR, this.headR, 4, dt); p.taut = lerp(0.2, t.taut, this.vol); p.blanch = 0.6 * s;
    p.holeD = damp(p.holeD, 0.05, 4, dt); p.red = this.inflam + this.bruise * 0.4;
    p.wx = Math.sin(this.time * 31) * t.R * 0.03 * T * s; p.wy = Math.cos(this.time * 23) * t.R * 0.03 * T * s;
    if (s > 0.05) bus.emit('pressure', { lesion: this, value: s, tension: T, pain: this.pain });
    if (this.vol <= floor + 1e-5) {
      if (this.chambers && this.ci < this.chambers.length - 1) this.nextChamber();
      else if (t.sac) this.startSac();
      else this.finish();
    }
  }
  get lastChamber() { return !this.chambers || this.ci === this.chambers.length - 1; }
  /** surprise: the flow stops dead — there is a second pocket behind the first. It swells up and has to be popped again */
  secondChamber() {
    const { bus } = this.ctx;
    this.twinDone = true; this.sq = 1; this.workI = 0; this.wall = 1; this.tough = 0.55 + 0.25 * this.own(); this.boost = 0; this.glug = 0; this.since = 0; this.tension = 0;
    if (this.rope) { this.rope.release(); this.rope = null; }
    this.ropeLeft = Math.max(this.ropeLeft, this.t.ropeLen * this.vol);
    this.headShow = 0.2; this.charge = 1; this.relaxed = true;
    this.setState('pressing');
    bus.emit('snag', { lesion: this, need: 0.5, strength: 0.9 });
    bus.emit('chamber', { lesion: this, index: 1, total: 2, twin: true });
    bus.emit('surprise', { lesion: this, kind: 'twin', x: this.ox, y: this.oy, text: 'Mụn hai ngăn!' });
  }
  climax() {
    const t = this.t, { bus } = this.ctx;
    const { pos, dir } = this.pore(0.35);
    this.jetDir = dir; this.burstK = 0.85;
    this.jet(pos, dir, { count: Math.min(4, t.jet * 0.2), speed: t.jetSpeed * 0.95, spread: 0.45, r: 0.04 * (0.8 + 0.3 * t.power), kind: 'pus', power: 0.8 });
    this.stream(pos, dir, t.jet * 0.9, 0.85);
    if (this.s > 0.85) this.lensShot(pos, 1, t.power);
    this.boost = 1; this.charge = 1; this.spurtCd = 0.6; this.tension = 0;
    bus.emit('lurch', { lesion: this, len: 0.2, power: 1 });
    bus.emit('burst', { lesion: this, power: t.power * 0.8, x: this.ox, y: this.oy, pressure: this.s, dir, climax: true, sound: this.constructor.sound });
  }
  nextChamber() {
    const t = this.t;
    if (this.rope) this.rope.release();
    this.done.push({ prim: this.prim, heal: 0 });
    this.selectChamber(this.ci + 1);
    this.vol = 1; this.wall = 1; this.charge = 1; this.opened = false; this.ropeLeft = t.ropeLen; this.boost = 0; this.sq = 1; this.workI = 0;
    this.makeClogs(); this.headShow = this.prim.pus; this.overBurst = false;
    this.setState('pressing');
    this.ctx.bus.emit('chamber', { lesion: this, index: this.ci, total: this.chambers.length });
  }

  // ------------------------------------------------------------------ the sac (cyst wall / core plug)
  startSac() {
    const t = this.t, rng = this.rng;
    if (this.rope) this.rope.release();
    this.setState('sac');
    this.sacSlip = new StickSlip(rng, { total: t.sacLen, stick: 0.5, kinetic: 0.38, speed: 0.8, snags: 1, lurch: [0.07, 0.16], hold: 0.45 });       // (0.5: a firm one-finger hold tops out at 0.55, so it must be enough to start the sac moving)
    this.sacStrand = null; this.vol = 0.06;
    this.ctx.bus.emit('snag', { lesion: this, need: 0.5, sac: true });
  }
  sacPhase(dt, s0) {
    const t = this.t, p = this.prim, { bus, strands, deform, rng } = this.ctx;
    const s = Math.max(s0, this.pullS || 0), sl = this.sacSlip;
    const len = sl.step(dt, s, this.warmth);
    if (len > 0) {
      if (!this.sacStrand) {
        const { pos, dir } = this.pore(0.12);
        const R = t.ropeR * 2.3;
        this.sacStrand = strands.create(pos, dir, {
          radius: R, segLen: R * 0.55, bend: 0.9, damping: 0.84, maxNodes: 64, sides: 10, friction: 0.7, lump: 0, waxy: true, brittle: 0, breakLen: 0, melt: 0, tipDark: 0, smooth: 4, gloss: 1, curl: 0, straight: true,
          colorAt: () => COL.SAC,
        });
      }
      this.sacStrand.pore.z = deform.heightAt(this.ox, this.oy) - 0.01;
      this.sacStrand.feed(len);
      this.flow = clamp(len / dt * 1.5, 0, 1); this.flowKind = 'sac';
      bus.emit('extrude', { lesion: this, flow: this.flow, kind: 'sac', speed: len / dt, volume: sl.left / sl.total, viscosity: 2 });
      if (rng() < dt * 6) this.bead(rng() < 0.5 ? 'serum' : 'blood', rng.range(0.02, 0.035), p.holeR);
    }
    if (sl.event === 'lurch') bus.emit('lurch', { lesion: this, len: sl.lurchLen, power: sl.lurchPower, kind: 'sac' });
    if (sl.event === 'snag') bus.emit('snag', { lesion: this, need: sl.need, sac: true });
    if (sl.leaning && sl.leanT > 1) this.say('stuck');
    this.tension = sl.tension;
    p.h = damp(p.h, this.H * (0.16 + 0.3 * s + 0.2 * sl.tension), 10, dt); p.blanch = 0.6 * s0; p.holeR = damp(p.holeR, t.ropeR * 1.9, 6, dt);
    p.pus = damp(p.pus, 0.25, 4, dt); p.red = this.inflam + this.bruise * 0.4;
    if (s > 0.05) bus.emit('pressure', { lesion: this, value: s, tension: sl.tension, pain: this.pain });
    if (sl.left <= 0) {
      const st = this.sacStrand;
      if (st) { st.release(); const n = st.nodes[st.nodes.length - 1]; if (n) n.pz -= 0.035; }
      for (let i = 0; i < 7; i++) this.bead(i % 3 ? 'serum' : 'blood', rng.range(0.03, 0.05), p.holeR * 1.3, 0.3);
      this.gotSac = true;
      bus.emit('sac', { lesion: this, quality: this.quality, x: this.ox, y: this.oy });
      bus.emit('burst', { lesion: this, power: 0.6 * t.power, x: this.ox, y: this.oy, plop: true, sac: true, sound: this.constructor.sound });
      this.finish();
    }
  }
  grab(w) {
    if (this.state !== 'sac') return null;
    const st = this.sacStrand, tip = st && st.attached && st.nodes[0];
    const gx = tip ? tip.x : this.ox, gy = tip ? tip.y : this.oy;
    if (Math.hypot(w.x - gx, w.y - gy) > 0.3 && Math.hypot(w.x - this.ox, w.y - this.oy) > 0.25) return null;
    return plugHandle(this, 'sac', {
      porePos: () => ({ x: this.ox, y: this.oy, z: this.ctx.deform.heightAt(this.ox, this.oy) }),
      strand: () => this.sacStrand, out: () => (this.sacSlip ? this.sacSlip.out : 0), elastic: 0.3, snapAt: 1.6,
      done: () => this.state !== 'sac',
      onSnap: () => { this.pain = 1; this.ctx.bus.emit('snap', { lesion: this, kind: 'sac' }); },
    });
  }

  // ------------------------------------------------------------------ blood tail -> serum -> spent -> healed
  finish() {
    const t = this.t, p = this.prim;
    if (this.rope) this.rope.release();
    this.vol = 0; this.heal = 0; this.since = 0; this.idleT = 0; this.tension = 0;
    this.bloodLeft = t.blood; this.serumLeft = t.serum;
    this.well('blood', t.bloodDrops, 0.036);
    this.setState('blood');
    this.ctx.bus.emit('drain', { lesion: this });
    // passive: most of it was squeezed out on a dry grip (held and waited instead of milking)
    const par = Math.ceil(1 / t.stroke) * 2 + 1 + (t.clogs || 0) + (t.sac ? 1 : 0) + (this.chambers ? this.chambers.length * 2 : 0);
    // passive: it was held and waited out (a dry grip most of the time, or one motionless squeeze from pop to empty)
    const passive = (this.passiveT > 3 && this.passiveT > this.drainT * 0.45) || (this.strokes <= 1 && this.drainT > 3.2 && (this.workT || 0) < this.drainT * 0.3 && !this.forcedPop);
    this.markCleared({ whole: !!this.gotSac, over: !!this.overBurst, passive, par, twin: this.twinDone || undefined, facts: this.facts(par, passive) });
  }
  /** what the hands did, for the grader (see base.js describe) */
  facts(par, passive) {
    const t = this.t, time = this.grabT >= 0 ? this.time - this.grabT : 0;
    const tPar = t.wallTime * 2.4 + t.volume * 1.7 + (t.clogs || 0) * 2.6 + (t.sac ? 5 : 0) + (this.chambers ? this.chambers.length * 5 : 0) + (t.needsOpen ? 4 : 0);
    const power = clamp((this.kMax - 0.62) / 0.6, 0, 1), n = this.strokes;
    const restraint = clamp(1 - this.overT / 1.2 - (this.overBurst ? 0.35 : 0) - this.painMax * 0.6 - 0.3 * this.penalties - (passive ? 0.2 : 0), 0, 1);
    const speed = clamp(1.5 - time / Math.max(3, tPar), 0, 1);
    const rhythm = passive ? 0.2 : n <= 1 ? 1 : clamp(1.15 - (n - par) / Math.max(3, par), 0.3, 1);
    const style = [], labels = [], tag = (id, text) => { style.push(id); labels.push(text); };
    if (this.twinDone) tag('twin', 'Mụn hai ngăn — nổ hai lần!');
    if (this.gotSac) tag('whole', 'Lôi trọn cả bọc!');
    if (!passive && !this.overBurst && n <= 1 && !t.sac && !this.chambers) tag('one-squeeze', 'Một phát ăn ngay!');
    if (this.spurts >= 2 || (this.bursts >= 2 && !this.chambers && !t.clogs)) tag('double-jet', this.spurts >= 3 ? 'Phun liên hoàn!' : 'Phun đôi!');
    if (power > 0.8 && !this.overBurst) tag('gusher', 'Bắn xa cả gang tay!');
    if (!passive && n > 1 && n <= par) tag('rhythm', `Vắt ${n} nhịp gọn gàng`);
    return {
      power, restraint, speed, completeness: 1, whole: t.sac ? !!this.gotSac : null,
      clean: clamp(1 - (this.overBurst ? 0.4 : 0) - 0.5 * this.penalties - 0.3 * this.bruise, 0, 1), style, labels,
      finesse: clamp(0.3 * power + 0.3 * restraint + 0.22 * rhythm + 0.18 * speed + (this.twinDone ? 0.08 : 0), 0, 1),
    };
  }
  aftermath(dt, s) {
    const t = this.t, p = this.prim, { bus, rng } = this.ctx;
    const drive = s > 0.2 ? s - 0.1 : 0;
    if (this.state === 'blood' || this.state === 'serum') {
      const blood = this.state === 'blood';
      if (drive > 0) {
        if (blood) this.bloodLeft -= drive * dt; else this.serumLeft -= drive * dt;
        this.tailAcc += drive * dt * (blood ? 8 : 6);
        while (this.tailAcc > 1) { this.tailAcc -= 1; this.bead(blood ? (rng() < 0.8 ? 'blood' : 'serum') : 'serum', rng.range(0.024, 0.042), p.holeR, 0.15); }
        this.flow = drive * 0.35; this.flowKind = blood ? 'blood' : 'serum';
        bus.emit('extrude', { lesion: this, flow: this.flow, kind: this.flowKind, speed: 0, volume: 0, viscosity: 0.3 });
      }
      if (blood && (this.bloodLeft <= 0 || this.idleT > 3)) { this.setState('serum'); this.idleT = 0; }
      else if (!blood && (this.serumLeft <= 0 || this.idleT > 3)) this.setState('spent');
    } else if (s > 0.3) this.hurt(dt, s, 'oversqueeze');
    if (s > 0.05) bus.emit('pressure', { lesion: this, value: s, tension: 0, pain: this.pain });
    if (s < 0.1) this.heal += dt * (1 + 2 * this.cooled);
    this.healPrim(p, this.heal, s, dt);
    p.red = this.inflam * (0.45 + 0.55 * Math.exp(-this.heal / 9)) + this.bruise * 0.5;
    if (this.heal > 20 && this.state === 'spent') this.setState('healed');
    this.inflam = damp(this.inflam, t.red * 0.5, 0.04, dt);
  }
  healPrim(p, heal, s, dt) {
    const t = this.t, k = Math.exp(-heal / 9);
    p.h = damp(p.h, t.H * (p._hk || 1) * 0.10 * (1 + s), 5, dt);
    p.red = this.inflam * (0.45 + 0.55 * k); p.taut = damp(p.taut, 0.1, 2, dt); p.blanch = 0.3 * s; p.pus = damp(p.pus, 0, 4, dt);
    // the pore visibly closes: raw crater -> small dark pore over ~20 s (skin shader keeps a pore at wound 0.35)
    const cl = smooth(4, 22, heal);
    p.wound = lerp(0.55 + 0.45 * k, 0.35, cl); p.holeD = damp(p.holeD, 0.035, 1, dt);
    if (heal > 3 && p.holeR > this.headR * 0.28) p.holeR = damp(p.holeR, this.headR * 0.28, 0.14, dt);
    p.wx = p.wy = 0;
  }

  // ------------------------------------------------------------------ tools
  lance(depth = 0.3) {
    const st = this.state, t = this.t, p = this.prim, { bus } = this.ctx;
    if (st !== 'idle' && st !== 'pressing' && st !== 'straining') { bus.emit('prick', { lesion: this, reason: 'open' }); return { ok: false, reason: 'open' }; }
    if (this.opened) { bus.emit('prick', { lesion: this, reason: 'open' }); return { ok: false, reason: 'open' }; }
    const [lo, hi] = t.lance;
    if (depth < lo) { bus.emit('prick', { lesion: this, reason: 'shallow' }); this.bead('blood', 0.016, 0.01); return { ok: false, reason: 'shallow' }; }
    const deep = depth > hi, unripe = this.ripeness < 0.6;
    const quality = deep || unripe ? 0.3 : clamp(1 - Math.abs(depth - (lo + hi) / 2) / (hi - lo), 0.5, 1);
    this.opened = !unripe;
    p.holeR = 0.03 + 0.02 * t.power; p.holeD = 0.03; p.wound = 0.9;
    this.bead('blood', 0.03, 0.02);
    if (deep) { this.pain = 1; this.penalize('deep', 4); }
    else if (unripe) { this.pain = 1; this.penalize('unripe', 3); }
    bus.emit('lance', { lesion: this, depth, quality, deep });
    return { ok: !unripe, quality, deep, reason: unripe ? 'unripe' : undefined };
  }
  warm(dt, k = 1) {
    super.warm(dt, k);
    const st = this.state;
    if (this.ripeness < 1 && (st === 'idle' || st === 'pressing')) {
      this.ripeness = Math.min(1, this.ripeness + dt * k / this.t.ripenTime);
      if (this.ripeness >= 1 && !(this.t.needsOpen && !this.opened)) this.ctx.bus.emit('ripen', { lesion: this });
    }
    // a deep one is not "ripe" when warm: it is SOFT, and still needs opening
    if (this.t.needsOpen && !this.opened && !this._softSaid && this.warmth > 0.8 && (st === 'idle' || st === 'pressing')) { this._softSaid = true; this.ctx.bus.emit('ripen', { lesion: this, soft: true }); }
  }
  soothe(dt, k = 1) {
    const d = super.soothe(dt, k);
    // an unripe bump that is calmed instead of squeezed counts as treated
    if (this.ripeness < 0.6 && !this.cleared && this.inflam < this.t.red * 0.42) {
      this.calmed = true; this.heal = 12;
      this.setState('spent');
      this.markCleared({ calmed: true });
    }
    return d;
  }
  forcePop() {
    const st = this.state;
    this.auto = 40; this.autoP = 0.92; this.autoPump = true; this.forcedPop = true;
    if (st === 'idle' || st === 'pressing' || st === 'straining') { this.ripeness = 1; this.s = 0.9; this.burst(); }
  }
  get busy() {
    const st = this.state;
    if (st === 'idle' || st === 'healed') return this._settle > 0;
    if ((st === 'spent' || st === 'blood' || st === 'serum') && this.s < 0.02 && this.heal > 1.5) return (this._tick = (this._tick + 1) % 8) === 0;   // slow fade: 8 Hz is plenty
    return true;
  }
}

// ---------------------------------------------------------------------------------------------- types
export class Whitehead extends Sac {
  static type = 'whitehead';
  static label = 'Mụn đầu trắng';
  static blurb = 'Chín rồi, nặn nhẹ là ra.';
  static footprint = 0.75;
  static tools = ['squeeze', 'extractor', 'lancet'];
  static sound = { burst: 'pop', flow: 'wet', pitch: 1.1 };
}
registerLesion(Whitehead);

export class Pustule extends Sac {
  static type = 'pustule';
  static label = 'Mụn mủ';
  static blurb = 'To, vàng, căng mọng — bắn xa lắm đó.';
  static footprint = 0.95;
  static tools = ['squeeze', 'lancet'];
  static sound = { burst: 'pop', flow: 'wet', pitch: 0.85 };
  static def = Object.assign({}, Sac.def, {
    R: [0.6, 0.74], H: [0.27, 0.34], headR: [0.22, 0.29], red: 1.15, taut: 0.9,
    yield: 0.5, wallTime: 1.15, visc: 0.8, volume: 4.4, stroke: 0.42,
    ropeLen: [2.6, 3.4], ropeR: 0.048, ropeShare: 0.8, jet: 40, jetSpeed: 5.6, lensDrops: 1, power: 1.35, oozeRate: 24, bloodDrops: 6,
    color: COL.PUS_YELLOW, colorOld: COL.PUS_GREEN,
  });
}
registerLesion(Pustule);

// Papule: red, sore and NOT ready. Squeezing only hurts and bleeds. A warm compress matures it into a
// small pustule; soothing gel / ice calms it down (also counts as treated).
export class Papule extends Sac {
  static type = 'papule';
  static label = 'Mụn sưng đỏ';
  static blurb = 'Chưa chín! Đừng nặn — chườm ấm hoặc bôi gel.';
  static footprint = 0.6;
  static tools = ['compress', 'gel'];
  static sound = { burst: 'pop', flow: 'wet', pitch: 1.2 };
  static def = Object.assign({}, Sac.def, {
    R: [0.3, 0.42], H: [0.12, 0.17], headR: [0.08, 0.11], sharp: 1.9, red: 1.3, taut: 0.5, head: 1,
    ripeness: [0.12, 0.32], ripenTime: 4.2, volume: 2.2, ropeLen: [0.9, 1.4], ropeR: 0.032, jet: 16, power: 0.8, lensDrops: 1,
  });
}
registerLesion(Papule);

// Deep cyst: no head. Needs a warm compress or a (deep enough) lance, then a long multi-stage eruption:
// several clogs = several climaxes, and finally the sac slides out whole.
export class Cyst extends Sac {
  static type = 'cyst';
  static label = 'Nang mụn bọc';
  static blurb = 'Sâu và lì. Chườm ấm hoặc chích trước, rồi nặn tới khi ra cả cái bọc.';
  static footprint = 1.25;
  static tools = ['compress', 'lancet', 'squeeze', 'tweezers'];
  static sound = { burst: 'thud', flow: 'thick', pitch: 0.7 };
  static tier = 3;
  static def = Object.assign({}, Sac.def, {
    R: [0.85, 1.0], H: [0.30, 0.36], headR: [0.19, 0.21], sharp: 1.25, red: 1.45, taut: 0.55, head: 0,
    yield: 0.6, yieldOpen: 0.4, yieldSealed: 0.9, needsOpen: true, wallTime: 1.9, wallHeal: 0.07,
    visc: 1.35, depth: 0.8, volume: 9.0, stroke: 0.3,
    ropeLen: [7.5, 9.5], ropeR: 0.078, jet: 60, jetSpeed: 6.2, lensDrops: 2, power: 2, oozeRate: 22, bloodDrops: 10,
    blood: 1.0, serum: 0.8, clogs: 3, sac: true, sacLen: [1.0, 1.4], lance: [0.42, 0.88],
    color: COL.PUS, colorOld: COL.PUS_OLD,
  });
  headTarget(T) { return clamp(T * 1.2 - 0.25 + 0.5 * this.warmth, 0, 0.9); }               // contents rise to the surface under pressure / heat
}
registerLesion(Cyst);

// Boil ("boss"): rare, huge, several chambers that each need to be burst and milked, then the core.
export class Boil extends Sac {
  static type = 'boil';
  static label = 'Nhọt chúa';
  static blurb = 'Trùm cuối. Nhiều ngăn mủ, nặn từng ngăn rồi lôi cả lõi ra.';
  static footprint = 2.0;
  static tools = ['compress', 'lancet', 'squeeze', 'tweezers'];
  static sound = { burst: 'thud', flow: 'thick', pitch: 0.55 };
  static tier = 5;
  static def = Object.assign({}, Sac.def, {
    R: [1.3, 1.5], H: [0.44, 0.5], headR: [0.3, 0.34], sharp: 1.5, red: 1.6, taut: 0.8, head: 1,
    yield: 0.56, yieldOpen: 0.38, wallTime: 1.5, wallHeal: 0.1,
    visc: 1.15, depth: 0.6, volume: 2.0, stroke: 0.36, chambers: [3, 4.4],
    ropeLen: [3.4, 4.2], ropeR: 0.07, jet: 64, jetSpeed: 6.6, lensDrops: 2, power: 2.6, oozeRate: 24, bloodDrops: 8,
    blood: 1.2, serum: 1.0, sac: true, sacLen: [1.3, 1.7], lance: [0.3, 0.8],
    color: COL.PUS_YELLOW, colorOld: COL.PUS_GREEN,
  });
}
registerLesion(Boil);
