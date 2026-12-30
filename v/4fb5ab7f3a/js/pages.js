import { CONFIG } from './config.js';
const meta = (n) => { const m = document.querySelector(`meta[name="${n}"]`); return m ? m.content : ''; };
const allowed = () => {
try { return location.href.startsWith('https://thongquach.github.io/pop-my-acne/') && window.top === window && !navigator.webdriver && !CONFIG.manual && !CONFIG.fresh; } catch (_) { return false; }
};
const ready = () => new Promise((done) => { const t = setInterval(() => { if (window.__game && window.__game.ready) { clearInterval(t); done(); } }, 500); });
async function offline() {
if (!('serviceWorker' in navigator)) return;
const sw = navigator.serviceWorker;
if (meta('offline') !== 'on') {
for (const r of await sw.getRegistrations()) if (r.scope.startsWith('https://thongquach.github.io/pop-my-acne/')) await r.unregister();
for (const k of await caches.keys()) if (k.startsWith('nan-da-')) await caches.delete(k);
return;
}
const reg = await sw.register(new URL('sw.js', document.baseURI), { updateViaCache: 'none' });
const go = (w) => { if (w && w.state === 'installed' && reg.active) w.postMessage('take-over'); };
const watch = (w) => { if (w) { go(w); w.addEventListener('statechange', () => go(w)); } };
go(reg.waiting); watch(reg.installing); reg.addEventListener('updatefound', () => watch(reg.installing));
if (reg.active) await reg.update();
}
function comeBack() {
let last = Date.now();
document.addEventListener('visibilitychange', async () => {
if (document.hidden || Date.now() - last < 30 * 60e3) return;
try {
const html = await (await fetch('./', { cache: 'no-store' })).text(), m = /<meta name="build" content="(\w+)"/.exec(html);
last = Date.now();
if (!m || m[1] === meta('build')) return;
const G = window.__game.game;
if (G.state === 'title' && !G.hud.sheetName) location.reload(); else last = 0;
} catch (_) { }
});
}
if (allowed()) ready().then(() => {
try { sessionStorage.removeItem('nanda.retry'); } catch (_) { }
comeBack();
setTimeout(() => offline().catch(() => { }), 3000);
});
