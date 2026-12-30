import { registerLesion, COL } from './base.js';
import { Sac, Pustule, Cyst } from './whitehead.js';
import { Winer } from './blackhead.js';
import { Filaments } from './filaments.js';
export class Cam extends Filaments {
static type = 'cam';
static label = 'Mụn cám';
static blurb = 'Lấm tấm cả mảng. Rê máy hút qua là sạch bách.';
static footprint = 1.25;
static tools = ['vacuum', 'sonic', 'squeeze', 'strip', 'extractor'];
static sound = { burst: 'tick', flow: 'wet', pitch: 1.3 };
static look = { tip: [0.98, 0.95, 0.84, 0.6], body: [0.97, 0.93, 0.76, 0.6], dark: 0, pus: 0.95, h: 0.05, hole: 1.35, r: 0.12, gap: 0.21, len: 0.55, red: 0.55, count: 15 };
}
registerLesion(Cam);
export class Twin extends Sac {
static type = 'twin';
static label = 'Mụn đôi';
static blurb = 'Hai đầu chung một gốc. Nặn đầu này, đầu kia trồi lên.';
static footprint = 1.1;
static tools = ['squeeze', 'vacuum', 'lancet'];
static sound = { burst: 'pop', flow: 'wet', pitch: 1 };
static def = Object.assign({}, Sac.def, {
R: [0.72, 0.84], H: [0.28, 0.33], headR: [0.24, 0.29], red: 1.1, taut: 0.85, yield: 0.47, wallTime: 0.95,
volume: 1.7, stroke: 0.6, chambers: [2, 2.3], ropeLen: [1.6, 2.2], ropeR: 0.046, jet: 30, lensDrops: 2, power: 1.3, oozeRate: 20, bloodDrops: 4,
});
}
registerLesion(Twin);
export class Volcano extends Pustule {
static type = 'volcano';
static label = 'Mụn núi lửa';
static blurb = 'Căng như sắp nổ. Bóp là phun thẳng lên màn hình!';
static footprint = 1.1;
static tools = ['squeeze', 'lancet'];
static sound = { burst: 'pop', flow: 'wet', pitch: 0.7 };
static tier = 3;
static def = Object.assign({}, Pustule.def, {
R: [0.72, 0.84], H: [0.40, 0.48], headR: [0.2, 0.25], sharp: 1.35, red: 1.5, taut: 1, yield: 0.56, wallTime: 1.35,
volume: 4.6, jet: 64, jetSpeed: 7.4, lensDrops: 6, power: 2.4, oozeRate: 26,
});
}
registerLesion(Volcano);
export class Cheese extends Cyst {
static type = 'cheese';
static label = 'U bã đậu';
static blurb = 'Mềm mềm, đầy bã đặc như phô mai. Chích một lỗ rồi ép ra cả dây.';
static footprint = 1.25;
static tools = ['lancet', 'squeeze', 'tweezers', 'compress'];
static sound = { burst: 'thud', flow: 'thick', pitch: 0.8 };
static tier = 4;
static def = Object.assign({}, Cyst.def, {
R: [0.82, 0.96], H: [0.36, 0.42], sharp: 1.15, red: 0.4, taut: 0.7, visc: 1.6, volume: 4.6, clogs: 1, ropeLen: [5.5, 7], ropeR: 0.115,
jet: 26, jetSpeed: 4.2, lensDrops: 1, power: 1.8, oozeRate: 20, blood: 0.4, serum: 0.4, bloodDrops: 4,
color: COL.KERATIN, colorOld: [0.90, 0.84, 0.66, 0.5],
});
}
registerLesion(Cheese);
export class Amber extends Winer {
static type = 'amber';
static label = 'Nhân hổ phách';
static blurb = 'Nhân già, cứng và trong như nhựa cây. Lì đòn nhưng bật ra là cực đã.';
static footprint = 0.8;
static tools = ['tweezers', 'extractor', 'squeeze', 'sonic', 'vacuum'];
static sound = { burst: 'plop', flow: 'waxy', pitch: 0.8 };
static cols = { tip: [0.20, 0.085, 0.02, 0.15], mid: [0.62, 0.30, 0.05, 0.15], body: [0.86, 0.50, 0.12, 0.2], deep: [0.93, 0.68, 0.30, 0.3] };
static def = Object.assign({}, Winer.def, {
plugR: [0.13, 0.16], total: [2.4, 3.4], R: 0.46, primR: 0.5, H: 0.08, stick: 0.56, speed: 0.95, snags: [2, 3.9], lurch: [0.16, 0.34], red: 0.45, power: 1.2,
});
}
registerLesion(Amber);
