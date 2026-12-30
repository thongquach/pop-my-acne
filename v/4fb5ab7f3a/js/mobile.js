import { CONFIG } from './config.js';
const UA = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
export const isAndroid = /Android/i.test(UA);
export const isIOS = /iPhone|iPad|iPod/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const inApp = /FBAN|FBAV|FB_IAB|Instagram|Zalo|\bLine\//i.test(UA);
const framed = (() => { try { return window.top !== window; } catch (_) { return true; } })();
const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };
export function shareableFile(dataUrl) {
try {
if (!navigator.canShare || !/^data:image\/jpeg;base64,/.test(dataUrl)) return null;
const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), a = new Uint8Array(bin.length);
for (let i = 0; i < a.length; i++) a[i] = bin.charCodeAt(i);
const file = new File([a], 'nan-da.jpg', { type: 'image/jpeg' });
return navigator.canShare({ files: [file] }) ? file : null;
} catch (_) { return null; }
}
export function bindMobile(game) {
const parts = [backButton, wakeLock, rotateHint, edgeSwipe, sharePhoto, fitTitle, toastSpot, lowEffects, saveNotice];
for (const f of parts) { try { f(game); } catch (err) { console.warn('mobile:', f.name, err); } }
}
function backButton(game) {
if (!isAndroid || framed || !window.history || !history.pushState) return;
let armed = !!(history.state && history.state.nd);
const photo = () => { const p = game.hud.el.photo; return !!p && !p.hidden; };
const inside = () => game.state === 'play' || !!game.hud.sheetName || photo();
const arm = () => { if (armed || !inside()) return; try { history.pushState({ nd: 1 }, ''); armed = true; } catch (_) { } };
document.addEventListener('pointerup', arm);
document.addEventListener('click', arm);
window.addEventListener('popstate', (e) => {
if (e.state && e.state.nd) { armed = true; return; }
if (!armed) return;
armed = false;
if (!inside()) { history.back(); return; }
if (!photo() && !game.asmr && game.hud.sheetName === 'result') game.act.home(); else game.act.escape();
});
}
function wakeLock(game) {
if (CONFIG.manual || framed || !navigator.wakeLock) return;
let lock = null, asking = false, touched = performance.now();
const want = () => game.state === 'play' && !game.paused && !document.hidden && performance.now() - touched < (game.asmr ? 30 : 3) * 60e3;
const drop = () => { const l = lock; lock = null; if (l) l.release().catch(() => {}); };
const sync = () => {
if (!want()) { drop(); return; }
if (lock || asking) return;
asking = true;
navigator.wakeLock.request('screen').then((l) => {
lock = l; l.addEventListener('release', () => { if (lock === l) lock = null; });
if (!want()) drop();
}).catch(() => {}).then(() => { asking = false; });
};
document.addEventListener('pointerdown', () => { touched = performance.now(); }, { capture: true, passive: true });
document.addEventListener('visibilitychange', sync);
setInterval(sync, 3000);
}
function rotateHint(game) {
let shown = 0;
const check = () => {
if (shown >= 2 || game.state !== 'play' || !coarse() || innerWidth <= innerHeight || innerHeight > 480) return;
shown++; game.hud.toast('Xoay dọc máy để thấy trọn vùng da, nặn đã hơn nhé.', 'tip', 3600);
};
game.bus.on('level:start', () => setTimeout(check, 0));
let wide = innerWidth > innerHeight;
window.addEventListener('resize', () => { const w = innerWidth > innerHeight; if (w !== wide) { wide = w; check(); } });
}
function edgeSwipe(game) {
if (!isIOS) return;
game.renderer.canvas.addEventListener('touchstart', (e) => {
const x = e.touches[0] ? e.touches[0].clientX : 99;
if (e.cancelable && (x < 24 || x > innerWidth - 24)) e.preventDefault();
}, { passive: false });
}
function sharePhoto(game) {
document.addEventListener('click', (e) => {
const f = game.hud.photoFile; if (!f || !(e.target.closest && e.target.closest('[data-share]'))) return;
try { navigator.share({ files: [f], title: 'Nặn Đã' }).catch((err) => { if (err && err.name !== 'AbortError') game.hud.toast('Máy này chưa chia sẻ được ảnh. Bạn chụp màn hình nhé.', 'bad'); }); } catch (_) { }
});
}
function fitTitle(game) {
const host = game.hud.el.title;
const fit = () => {
const h = host.querySelector('.brand h1'); if (!h) return;
h.style.fontSize = '';
const room = h.parentElement.clientWidth;
let size = parseFloat(getComputedStyle(h).fontSize);
for (let i = 0; i < 3 && room > 0 && h.scrollWidth > room; i++) { size *= room / h.scrollWidth * 0.98; h.style.fontSize = size.toFixed(1) + 'px'; }
};
new MutationObserver(fit).observe(host, { childList: true, attributes: true, attributeFilter: ['hidden'] });
window.addEventListener('resize', fit);
if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', fit);
}
function toastSpot(game) {
if (typeof ResizeObserver !== 'function') return;
const { chips, toasts } = game.hud.el;
new ResizeObserver(() => { const r = chips.getBoundingClientRect(); toasts.style.setProperty('--under', r.height > 0 ? Math.round(r.bottom + 8) + 'px' : '0px'); }).observe(chips);
}
function lowEffects(game) {
const sync = () => document.body.classList.toggle('gfx-low', game.renderer.tier === 'low');
sync(); setInterval(sync, 2000);
}
function saveNotice(game) {
if (framed || CONFIG.fresh || CONFIG.manual) return;
const KEY = 'nanda.inapp.v1';
let done = false;
game.bus.on('level:end', () => {
if (done) return; done = true;
let works = false, told = false;
try { localStorage.setItem(KEY + '.t', '1'); localStorage.removeItem(KEY + '.t'); works = true; told = !!localStorage.getItem(KEY); } catch (_) { }
if (!works) game.hud.toast('Trình duyệt này không lưu được tiến trình. Mở bằng Chrome hoặc Safari để giữ xu và sao nhé.', '', 6000);
else if (inApp && !told) { try { localStorage.setItem(KEY, '1'); } catch (_) { } game.hud.toast('Muốn giữ xu và sao lâu dài? Mở liên kết này bằng Chrome hoặc Safari nhé.', '', 6000); }
else if (!inApp && !/Firefox/.test(UA)) { try { navigator.storage.persist().catch(() => {}); } catch (_) { } }
});
}
