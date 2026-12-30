// Blackhead and its giant cousin, the dilated pore of Winer: an oxidised plug in a dilated pore.
// The waxy sebum worm comes out by STICK-SLIP: it holds, creaks, lurches, slides, snags again.
// Fingers and the extractor loop push it; tweezers can grab the tip and pull (too fast = it snaps).
import { Lesion, registerLesion, pick, mix4 } from './base.js';
import { StickSlip, plugHandle } from './stickslip.js';
import { clamp, damp, lerp, CONFIG } from '../config.js';
// Squeeze-feel round: a snag that is being leaned on creaks and ticks (snag { creak }) and gives sooner; now and then a
// fine hair rides out with the root of the plug (surprise { kind: 'hair' }); cleared carries a descriptor (whole worm,
// its length, how patiently it was coaxed).

const HAIR = [0.05, 0.035, 0.03, 0.55];
const TIP = [0.075, 0.048, 0.030, 0.30], MID = [0.52, 0.36, 0.16, 0.30], BODY = [0.90, 0.82, 0.52, 0.38], DEEP = [0.95, 0.90, 0.68, 0.45];

export class Blackhead extends Lesion {
  static type = 'blackhead';
  static label = 'Mụn đầu đen';
  static blurb = 'Nhân cứng, ra từng nấc. Kiên nhẫn là ra nguyên con.';
  static footprint = 0.55;
  static tools = ['squeeze', 'extractor', 'tweezers', 'strip'];
  static sound = { burst: 'plop', flow: 'waxy', pitch: 1 };
  static def = {
    plugR: [0.062, 0.092], total: [1.5, 2.8], R: 0.34, primR: 0.30, H: 0.03,
    stick: 0.42, speed: 1.25, visc: 1, snags: [1, 2.6], lurch: [0.05, 0.14], red: 0.22, power: 0.6,
  };
  constructor(ctx, id, x, y, rng, opts) {
    super(ctx, id, x, y, rng, opts);
    const D = Object.assign({}, this.constructor.def, this.opts.def), sz = this.size;
    const t = this.t = Object.assign({}, D, { plugR: pick(rng, D.plugR, sz), total: pick(rng, D.total, sz), snags: Math.floor(pick(rng, D.snags)) });
    this.plugR = t.plugR; this.total = t.total;
    this.r = t.R * Math.max(1, sz); this.visc = t.visc; this.depth = 0.5; this.inflam = t.red;
    const p = this.prim = this.addPrim(x, y, t.primR * Math.max(1, sz));
    p.h = t.H; p.sharp = 2.0; p.red = t.red; p.holeR = this.plugR; p.holeD = 0.006; p.dark = 1; p.taut = 0.15;
    this.slip = new StickSlip(rng, { total: t.total, stick: t.stick, speed: t.speed, visc: t.visc, snags: t.snags, lurch: t.lurch });
    this.worm = null; this.pieces = 0; this.started = false;
    this.hasHair = this.opts.hair ?? (this.own() < 0.24); this.hairS = null; this.hairLeft = 0; this._crk = 0; this.lurches = 0; this.snagsHit = 0; this.yanks = 0;
  }
  get left() { return this.slip.left; }
  update(dt) {
    super.update(dt);
    const s0 = this.input(dt), p = this.prim, t = this.t, { bus, strands, deform, rng, fluid } = this.ctx;
    const s = Math.max(s0, this.pullS || 0);
    if (this.drained) {
      if (s0 > 0.3 && this.state !== 'healed') this.hurt(dt, s0, 'oversqueeze');
      if (s0 < 0.1) this.heal += dt * (1 + 2 * this.cooled);
      const k = Math.exp(-this.heal / 8);
      p.h = damp(p.h, 0.02 + 0.03 * s0, 6, dt); p.red = this.inflam * (0.9 + 2.2 * k) + this.bruise * 0.5; p.dark = 0.35 + 0.25 * k; p.wound = 0.25 * k;
      p.holeD = damp(p.holeD, 0.04, 2, dt); p.holeR = damp(p.holeR, this.plugR * 0.8, 0.3, dt); p.blanch = 0.3 * s0;
      if (s0 > 0.05) bus.emit('pressure', { lesion: this, value: s0, tension: 0, pain: this.pain });
      this.setState(this.heal > 16 ? 'healed' : 'spent');
      // the hair that came out with the root keeps sliding out for a moment, then drops
      if (this.hairS && this.hairLeft > 0) {
        const len = Math.min(this.hairLeft, 1.5 * dt);
        this.hairS.pore.z = deform.heightAt(this.x, this.y) - 0.002; this.hairS.feed(len); this.hairLeft -= len;
        if (this.hairLeft <= 0) { this.hairS.release(); this.hairS = null; }
      }
      return;
    }
    const sl = this.slip;
    const len = sl.step(this.forced ? dt * 2.2 : dt, s, this.warmth);
    this.tension = damp(this.tension, sl.stuck ? Math.max(sl.tension, s > 0.05 && !this.started ? clamp(s * 1.3, 0, 1) * 0.6 : 0) : 0, 12, dt);
    // surrounding skin bulges and blanches, pore mouth stretches open
    p.h = damp(p.h, t.H + 0.13 * s * (1 + 0.5 * this.tension), 10, dt); p.blanch = 0.7 * s0; p.taut = 0.15 + 0.6 * s;
    p.holeR = this.plugR * (1 + 0.18 * s + 0.1 * this.warmth); p.red = this.inflam + 0.5 * this.tension + this.bruise * 0.5;
    p.wx = Math.sin(this.time * 40) * 0.006 * this.tension * s; p.wy = Math.cos(this.time * 33) * 0.006 * this.tension * s;
    if (s > 0.02) bus.emit('pressure', { lesion: this, value: s, tension: this.tension, pain: this.pain });
    if (sl.event === 'snag') { bus.emit('snag', { lesion: this, need: sl.need }); this.snagsHit++; }
    if (sl.leaning && sl.leanT > 0.8) this.say('stuck');
    if (sl.stuck && s > 0.3) {
      // never silent while it holds: dry creaks that quicken as it works loose
      this._crk -= dt * (0.7 + 1.6 * this.tension);
      if (this._crk <= 0) { this._crk = 0.3 + 0.35 * rng(); bus.emit('snag', { lesion: this, need: sl.need, strength: 0.2 + 0.4 * this.tension, creak: true }); }
    }
    if (sl.event === 'lurch') this.lurches++;
    if (len > 0) {
      if (!this.worm || !this.worm.attached || this.worm.dead) {
        const { pos, dir } = this.pore(0.16);
        const R = this.plugR * 0.70, first = this.pieces === 0;
        this.pieces++;
        this.worm = strands.create(pos, dir, {
          radius: R, segLen: R * 1.35, bend: 0.92, damping: 0.86, maxNodes: 70, sides: 8, friction: 0.55, lump: 0.10, waxy: true,
          colorAt: (k) => !first ? mix4(BODY, DEEP, clamp(k / 20, 0, 1)) : k < 1 ? TIP : k < 3 ? mix4(TIP, MID, (k - 1) / 2) : k < 5 ? mix4(MID, BODY, (k - 3) / 2) : mix4(BODY, DEEP, clamp((k - 5) / 22, 0, 1)),
        });
        if (!this.started) { this.started = true; bus.emit('burst', { lesion: this, power: 0.35, x: this.x, y: this.y, soft: true, sound: this.constructor.sound }); }
      }
      this.worm.pore.z = deform.heightAt(this.x, this.y) - 0.004;
      this.worm.feed(len);
      // a real plug tapers: full width at the dark cap, thinning towards the root that comes out last
      if (this.pieces === 1) { const ns = this.worm.nodes, tot = Math.max(8, sl.total / (this.plugR * 0.70 * 1.35)); for (let i = 0; i < ns.length; i++) { const a = ns[i]; if (!a._tp) { a._tp = 1; a.rs *= 1 - 0.42 * clamp((a.k ?? i) / tot, 0, 1); } } }
      p.dark = lerp(0.9, 1, sl.left / sl.total);
      this.flow = clamp(len / dt / t.speed, 0, 1.2); this.flowKind = 'sebum'; this.vol = sl.left / sl.total;
      bus.emit('extrude', { lesion: this, flow: this.flow, kind: 'sebum', speed: len / dt, volume: this.vol, viscosity: t.visc });
      if (sl.event === 'lurch') bus.emit('lurch', { lesion: this, len: sl.lurchLen, power: sl.lurchPower, kind: 'sebum' });
    }
    this.setState(this.started ? (sl.stuck && s > 0.05 ? 'straining' : 'extruding') : (sl.stuck && s > sl.need ? 'straining' : s > 0.02 ? 'pressing' : 'idle'));
    if (sl.left <= 0) {
      // the root lets go with a soft plop
      if (this.worm) { this.worm.release(); const n = this.worm.nodes[this.worm.nodes.length - 1]; if (n) n.pz -= 0.02; }
      this.vol = 0; this.heal = 0; this.tension = 0;
      fluid.emit({ x: this.x, y: this.y - 0.01, r: 0.03 * Math.max(1, this.size), kind: 'serum' });
      bus.emit('burst', { lesion: this, power: t.power, x: this.x, y: this.y, plop: true, sound: this.constructor.sound });
      bus.emit('drain', { lesion: this });
      this.setState('spent');
      if (this.hasHair) {
        // surprise: a fine hair was growing through the plug and slides out after it
        try {
          const { pos, dir } = this.pore(0.3);
          this.hairS = strands.create(pos, dir, { radius: 0.0085, segLen: 0.034, bend: 0.75, damping: 0.9, maxNodes: 30, sides: 4, friction: 0.6, lump: 0, waxy: true, brittle: 0, breakLen: 0, melt: 0, tipDark: 1, colorAt: () => HAIR });
          this.hairLeft = rng.range(0.5, 0.85) * Math.max(1, this.size);
          bus.emit('surprise', { lesion: this, kind: 'hair', x: this.x, y: this.y, text: 'Dính theo cả sợi lông!' });
        } catch (_) { this.hairS = null; this.hasHair = false; }
      }
      this.markCleared({ whole: this.pieces <= 1, length: this.total, facts: this.facts() });
    }
  }
  facts() {
    const time = this.grabT >= 0 ? this.time - this.grabT : 0, whole = this.pieces <= 1, mm = this.total * CONFIG.mmPerUnit;
    const tPar = 2.5 + this.total * 2.4 + this.t.snags * 1.6;
    const style = [], labels = [], tag = (id, text) => { style.push(id); labels.push(text); };
    if (whole) tag('whole', 'Ra nguyên con, không đứt khúc nào!');
    if (mm >= 9) tag('long-worm', `Con sâu bã dài ${mm.toFixed(0)} mm!`);
    if (this.hasHair) tag('hair', 'Kéo theo cả sợi lông!');
    if (whole && this.strokes <= 1 && time < tPar) tag('one-squeeze', 'Một hơi ra hết!');
    const speed = clamp(1.5 - time / tPar, 0, 1), restraint = clamp(1 - this.painMax * 0.7 - 0.3 * this.penalties - 0.25 * (this.pieces - 1), 0, 1);
    const power = clamp(0.35 + this.total / 6 + (whole ? 0.25 : 0), 0, 1);
    return { power, restraint, speed, completeness: 1, whole, length: mm, clean: clamp(1 - 0.5 * this.penalties, 0, 1), style, labels,
      finesse: clamp(0.34 * (whole ? 1 : 0.3) + 0.26 * restraint + 0.22 * speed + 0.18 * power + (this.hasHair ? 0.05 : 0), 0, 1) };
  }
  grab(w) {
    if (this.drained) return null;
    const tip = this.worm && this.worm.attached && this.worm.nodes[0];
    const gx = tip ? tip.x : this.x, gy = tip ? tip.y : this.y;
    if (Math.hypot(w.x - gx, w.y - gy) > 0.24 + this.plugR && Math.hypot(w.x - this.x, w.y - this.y) > 0.2 + this.plugR) return null;
    return plugHandle(this, 'worm', {
      porePos: () => ({ x: this.x, y: this.y, z: this.ctx.deform.heightAt(this.x, this.y) }),
      strand: () => this.worm, out: () => (this.worm && this.worm.attached ? this.worm.length : 0), elastic: 0.32, snapAt: 1.4,
      done: () => this.drained,
      onSnap: () => {                       // pulled too hard: the worm tears, the rest stays in
        if (this.worm && this.worm.attached) this.worm.release();
        this.worm = null;
        this.ctx.bus.emit('snap', { lesion: this, kind: 'worm' });
      },
    });
  }
  /** pore strips pull the top of the plug out (a small blackhead comes out whole) */
  strip(inside, quality = 1) {
    if (this.drained || !inside(this.x, this.y)) return 0;
    const take = Math.min(this.slip.left, 0.5 * quality + 0.25);
    this.slip.left -= take; this.prim.dark = 0.6;
    if (this.slip.left <= 0.05) { this.slip.left = 0; this.vol = 0; this.heal = 0; this.setState('spent'); this.ctx.bus.emit('drain', { lesion: this }); this.markCleared({ whole: true, stripped: true, facts: { power: 0.7, speed: 1, whole: true, style: ['stripped'], labels: ['Lột một phát sạch trơn'], finesse: 1 } }); }
    return 1;
  }
  forcePop() { this.auto = 4 + this.total * 2.2; this.autoP = 0.9; this.forced = true; }
}
registerLesion(Blackhead);

export class Winer extends Blackhead {
  static type = 'winer';
  static label = 'Lỗ chân lông giãn Winer';
  static blurb = 'Đầu đen khổng lồ. Con sâu bã dài không tưởng.';
  static footprint = 0.95;
  static tools = ['squeeze', 'extractor', 'tweezers'];
  static sound = { burst: 'plop', flow: 'waxy', pitch: 0.6 };
  static tier = 3;
  static def = Object.assign({}, Blackhead.def, {
    plugR: [0.135, 0.17], total: [5.5, 8.0], R: 0.52, primR: 0.62, H: 0.05,
    stick: 0.5, speed: 1.05, visc: 1.25, snags: [4, 6.9], lurch: [0.1, 0.26], red: 0.3, power: 1.1,
  });
}
registerLesion(Winer);
