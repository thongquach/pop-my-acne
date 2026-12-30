// Milium: a hard white keratin pearl sealed under a thin roof of skin. Squeezing it closed only hurts.
// Prick the roof with the lancet, then a firm squeeze pops the pearl out WHOLE — a solid bead that
// flies, bounces and rolls.
import { Lesion, registerLesion, COL } from './base.js';
import { Bead } from './solids.js';
import { clamp, damp, lerp } from '../config.js';

export class Milium extends Lesion {
  static type = 'milium';
  static label = 'Hạt kê (milia)';
  static blurb = 'Hạt ngọc trắng cứng. Phải chích mở nắp rồi mới nặn bật ra.';
  static footprint = 0.5;
  static tools = ['lancet', 'squeeze', 'extractor'];
  static sound = { burst: 'tick', flow: 'none', pitch: 1.8 };
  static tier = 2;
  constructor(ctx, id, x, y, rng, opts) {
    super(ctx, id, x, y, rng, opts);
    const sz = this.size;
    this.R = rng.range(0.19, 0.25) * sz; this.H = rng.range(0.085, 0.11) * sz; this.pearlR = this.R * 0.46;
    this.r = Math.max(0.3, this.R * 1.3); this.visc = 3; this.depth = 0.1; this.inflam = 0.12;
    const p = this.prim = this.addPrim(x, y, this.R);
    p.h = this.H; p.sharp = 1.15; p.red = this.inflam; p.pus = 1; p.taut = 0.95; p.headR = this.R * 0.62;
    this.beads = []; this.lanceRange = [0.08, 0.5];
  }
  update(dt) {
    super.update(dt);
    const s = this.input(dt), p = this.prim, { bus } = this.ctx;
    let moving = false;
    for (const b of this.beads) { b.update(dt); moving = moving || b.active; }
    this._beadMoving = moving;
    if (this.drained) {
      if (s > 0.35 && this.state !== 'healed') this.hurt(dt, s, 'oversqueeze');
      if (s < 0.1) this.heal += dt * (1 + 2 * this.cooled);
      const k = Math.exp(-this.heal / 6);
      p.h = damp(p.h, this.H * 0.12, 8, dt); p.pus = damp(p.pus, 0, 10, dt); p.red = 0.2 + 0.45 * k + this.bruise * 0.5; p.wound = 0.5 * k; p.holeD = damp(p.holeD, 0.02, 2, dt); p.taut = 0.1; p.blanch = 0.3 * s;
      if (s > 0.05) bus.emit('pressure', { lesion: this, value: s, tension: 0, pain: this.pain });
      this.setState(this.heal > 12 ? 'healed' : 'spent');
      return;
    }
    if (!this.opened) {
      // sealed: the roof will not give. it just hurts.
      this.hurt(dt, s, 'sealed', 0.8);
      // (the roof will not give, but the pearl answers: it shows whiter through the stretched skin, creaks and trembles)
      this.tension = this.futileT;
      p.h = damp(p.h, this.H * (1 + 0.25 * s + 0.06 * this.futileT * Math.sin(this.time * 9)), 14, dt); p.blanch = 0.6 * s; p.red = this.inflam + this.bruise * 0.5; p.headR = this.R * (0.62 + 0.12 * s);
      this.setState(s > 0.02 ? 'pressing' : 'idle');
    } else {
      const need = 0.5 - 0.08 * this.warmth;
      if (s > need) this.wall -= (0.4 + 0.6 * (s - need) / (1 - need)) * dt / 0.55; else this.wall = Math.min(1, this.wall + dt * 0.5);
      const T = this.tension = clamp(1 - this.wall, 0, 1);
      // the pearl crowns through the slit
      p.h = damp(p.h, this.H * (1 + 0.3 * s + 0.5 * T), 14, dt); p.blanch = 0.7 * s; p.headR = this.R * (0.62 + 0.2 * T); p.holeR = this.pearlR * (0.35 + 0.6 * T);
      p.wx = Math.sin(this.time * 38) * 0.008 * T; p.wy = Math.cos(this.time * 31) * 0.008 * T; p.red = this.inflam + 0.3 * T + this.bruise * 0.5;
      this.setState(s > need ? 'straining' : s > 0.02 ? 'pressing' : 'idle');
      if (this.wall <= 0) this.pop();
    }
    if (s > 0.02) bus.emit('pressure', { lesion: this, value: s, tension: this.tension, pain: this.pain });
  }
  pop() {
    const { bus, rng } = this.ctx, p = this.prim;
    const { pos, dir } = this.pore(0.42);
    const sp = lerp(1.5, 2.5, clamp(this.s, 0, 1)) * rng.range(0.9, 1.1);
    this.beads.push(new Bead(this.ctx, { x: pos.x, y: pos.y, z: pos.z + this.pearlR, vx: dir.x * sp, vy: dir.y * sp, vz: dir.z * sp, r: this.pearlR, color: COL.KERATIN }));
    p.holeR = this.pearlR * 0.9; p.holeD = this.pearlR * 0.8; p.wound = 0.7; p.wx = p.wy = 0;
    this.vol = 0; this.heal = 0; this.tension = 0;
    this.bead('serum', 0.02, 0.02);
    bus.emit('bead', { lesion: this, x: this.x, y: this.y, r: this.pearlR });
    bus.emit('burst', { lesion: this, power: 0.7, x: this.x, y: this.y, pressure: this.s, dir, bead: true, sound: this.constructor.sound });
    bus.emit('drain', { lesion: this });
    this.setState('spent');
    const time = this.grabT >= 0 ? this.time - this.grabT : 0, spd = clamp(1.5 - time / 9, 0, 1), rs = clamp(1 - this.painMax * 0.7 - 0.3 * this.penalties, 0, 1), pw = clamp((this.s - 0.45) / 0.45, 0.2, 1);
    this.markCleared({ whole: true, facts: { power: pw, speed: spd, restraint: rs, whole: true, style: ['whole'].concat(pw > 0.7 ? ['gusher'] : []), labels: ['Bật nguyên hạt ngọc!'].concat(pw > 0.7 ? ['Hạt ngọc bay xa!'] : []), finesse: clamp(0.4 + 0.3 * rs + 0.18 * spd + 0.12 * pw, 0, 1) } });
  }
  lance(depth = 0.3) {
    const { bus } = this.ctx, p = this.prim;
    if (this.opened || this.drained) { bus.emit('prick', { lesion: this, reason: 'open' }); return { ok: false, reason: 'open' }; }
    const [lo, hi] = this.lanceRange;
    if (depth < lo) { bus.emit('prick', { lesion: this, reason: 'shallow' }); return { ok: false, reason: 'shallow' }; }
    const deep = depth > hi;
    this.opened = true; p.holeR = this.pearlR * 0.35; p.holeD = 0.012; p.wound = 0.5; p.taut = 0.6;
    if (deep) { this.pain = 1; this.penalize('deep', 3); }
    const quality = deep ? 0.3 : 1;
    bus.emit('lance', { lesion: this, depth, quality, deep });
    return { ok: true, quality, deep };
  }
  dispose() {                                  // level change: the pearl must not stay in the scene
    super.dispose();
    for (const b of this.beads) if (!b.dead) { b.dead = true; try { this.ctx.renderer.scene.remove(b.mesh); b.mat.dispose(); } catch (_) { /* already gone */ } }
    this.beads.length = 0;
  }
  forcePop() { this.opened = true; this.prim.holeR = this.pearlR * 0.35; this.auto = 1.5; this.autoP = 0.9; }
  get busy() { return super.busy || this._beadMoving; }
}
registerLesion(Milium);
