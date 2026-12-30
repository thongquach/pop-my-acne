import { CLIENTS } from './data.js';
import { VOICE_LINES, VOICE_OF } from './voicelines.js';
const BUILT = 'vendor/voice-1ae049cc/', BASE = BUILT.startsWith('__') ? 'audio/' : BUILT;
export class Voice {
constructor(game) {
this.game = game; this.buf = new Map(); this.src = null; this.next = {}; this.any = 0; this.idle = 0; this.idled = false; this.said = 0; this.wait = null;
const on = (n, f) => game.bus.on(n, (e) => { try { f(e || {}); } catch (_) { } });
on('mode', (e) => { if (e.mode === 'intro' || e.mode === 'play') this.load(this.group()); if (e.mode === 'title') this.stop(); });
on('level:start', (e) => {
this.idle = 0; this.idled = false; this.next = {}; this.any = 0;
const c = e.spec && e.spec.client; if (e.restored || !c || e.spec.tutorial && !game.save.tutorial.done) return;
const i = CLIENTS[c.index].quotes.indexOf(c.quote); this.say('q' + c.index, 0, Math.max(0, i), 3);
});
on('pain', (e) => { if ((e.value || 0) > 0.45) this.say('ouch', 7); });
on('penalty', () => this.say('ouch', 4));
on('grab', () => { this.idle = 0; });
on('burst', (e) => { if (e.lesion && !e.soft && !e.plop && Math.random() < 0.4) this.later(550, 'pop', 12); });
on('cleared', (e) => { const l = e.lesion; if (l && !e.skipped && (['boil', 'cyst', 'cheese', 'volcano', 'winer', 'amber'].includes(l.type))) this.later(700, 'big', 9); });
on('level:end', (e) => { const r = e.result || {}; this.later(900, r.idle || r.stars < 2 ? 'bad' : 'done', 0); });
on('ui', (n) => { if (n === 'open') this.stop(); });
on('asmr', (e) => { if (e.on) this.stop(); });
on('tick', (e) => { this.idle += e.dt || 0; if (this.idle > 28 && !this.idled && !(game.tutorial && game.tutorial.active) && game.lesions.some(l => !l.cleared)) { this.idled = true; this.say('idle', 0); } });
}
group() { const c = this.game.spec && this.game.spec.client; return c ? VOICE_OF[c.index] : 0; }
get level() { const s = this.game.save.settings; return this.game.asmr || s.muted ? 0 : s.voice ?? 0.85; }
load(g) {
const c = this.game.audio.ctx; if (!c || this.buf.has(g) || this.level < 0.01) return this.buf.get(g);
const p = fetch(BASE + 'v' + g + '.mp3').then(r => { if (!r.ok) throw new Error('voice ' + r.status); return r.arrayBuffer(); })
.then(a => new Promise((yes, no) => { c.decodeAudioData(a, yes, no); }));
this.buf.set(g, p); p.catch(() => setTimeout(() => this.buf.delete(g), 20000));
return p;
}
later(ms, kind, gap) { clearTimeout(this.wait); this.wait = setTimeout(() => this.say(kind, gap), ms); }
say(kind, gap = 5, i = -1, fresh = 1.2) {
const now = performance.now() / 1000, g = this.group(), lines = VOICE_LINES[g][kind], a = this.game.audio;
if (!lines || !a.ctx || this.level < 0.01 || now < (this.next[kind] || 0) || (gap && now < this.any)) return false;
if (this.game.state === 'play' && this.game.paused) return false;
const p = this.load(g); if (!p) return false;
this.next[kind] = now + gap;
const line = lines[i >= 0 ? i % lines.length : (this.said++ + ((Math.random() * lines.length) | 0)) % lines.length], who = this.game.spec.client.index;
p.then((buf) => {
const c = a.ctx; if (!c || c.state !== 'running' || performance.now() / 1000 - now > fresh || this.level < 0.01 || (this.game.state === 'play' && this.game.paused)) return;
this.stop();
const s = c.createBufferSource(), v = c.createGain(), rate = 1 + ((who * 37) % 7 - 3) * 0.014;
s.buffer = buf; s.playbackRate.value = rate; v.gain.value = this.level * this.level * 1.15;
s.connect(v); v.connect(a.master); s.start(0, line[0], line[1] + 0.05); s.onended = () => { if (this.src === s) this.src = null; try { v.disconnect(); } catch (_) { } };
this.src = s; this.any = performance.now() / 1000 + line[1] / rate + 2.5; this.last = kind; this.count = (this.count || 0) + 1;
}).catch(() => {});
return true;
}
stop() { clearTimeout(this.wait); const s = this.src; this.src = null; if (s) { try { s.stop(); } catch (_) { } } }
}
