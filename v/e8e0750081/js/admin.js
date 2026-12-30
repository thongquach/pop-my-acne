import { CONFIG } from './config.js';
import { MAX_LEVEL, TOOLS, GLOVES, LIGHTS } from './game/data.js';
import { campaignSpec } from './game/levels.js';
import { loadSave } from './game/save.js';
const FLAG = 'nanda.admin.on';
const flag = (v) => { try { if (v === undefined) return localStorage.getItem(FLAG) === '1'; if (v) localStorage.setItem(FLAG, '1'); else localStorage.removeItem(FLAG); } catch (_) { } return false; };
export function adminStart() {
if (CONFIG.fresh || !(flag() || new URLSearchParams(location.search).get('admin') === '1')) return false;
flag(true); useAdminKeys(); return true;
}
function useAdminKeys() { CONFIG.realSaveKey = CONFIG.saveKey; CONFIG.saveKey = 'nanda.admin.v1'; CONFIG.sessionKey = 'nanda.admin.session.v1'; }
const CSS = `
#adminBtn{position:fixed;z-index:21;left:calc(6px + var(--sal));top:42%;min-width:44px;height:44px;padding:0 9px;border-radius:12px;border:1px solid var(--butter);background:rgba(8,20,22,.8);color:var(--butter);font:700 12px/1 var(--font)}
#adminPanel{position:fixed;inset:0;z-index:36;display:flex;align-items:center;justify-content:center;padding:calc(12px + var(--sat)) 12px calc(12px + var(--sab));background:rgba(4,12,13,.72)}
#adminPanel[hidden],#adminBtn[hidden]{display:none}
#adminPanel .box{width:min(420px,100%);max-height:100%;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;padding:16px;border-radius:20px;background:var(--panel-solid);border:1px solid var(--line-2);color:var(--ink);font:500 14px/1.4 var(--font)}
#adminPanel h2{margin:0;font:800 20px/1.2 var(--display)}#adminPanel p{margin:4px 0 12px;color:var(--ink-2);font-size:13px}
#adminPanel .row{display:grid;gap:8px;margin-top:8px}#adminPanel .r2{grid-template-columns:1fr 1fr}#adminPanel .r3{grid-template-columns:56px 1fr 56px}#adminPanel .r5{grid-template-columns:repeat(5,1fr)}
#adminPanel button{min-height:46px;padding:6px 8px;border-radius:12px;border:1px solid var(--line-2);background:var(--panel-2);color:var(--ink);font:600 14px/1.2 var(--font)}
#adminPanel button.main{background:var(--mint);color:var(--mint-ink);border-color:transparent}#adminPanel button.on{border-color:var(--butter);color:var(--butter)}#adminPanel button:disabled{opacity:.4}
#adminPanel .now{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}#adminPanel .now b{font-size:17px}#adminPanel .now small{color:var(--ink-2);font-size:12px}`;
export function initAdmin(game, hook) {
let pick = 1, btn = null, panel = null, wasPaused = false;
const { save } = game;
const playing = () => game.state === 'play';
function render() {
const s = campaignSpec(pick);
panel.innerHTML = `<div class="box" role="dialog" aria-label="Chế độ admin"><h2>Admin</h2><p>Nhảy tới màn nào cũng được. Tiến trình admin được lưu riêng, tiến trình thật giữ nguyên.</p>
      <div class="row r3"><button data-ad="less" aria-label="Màn trước" ${pick < 2 ? 'disabled' : ''}>−</button><div class="now"><b>Màn ${pick}</b><small>${s.title}</small></div><button data-ad="more" aria-label="Màn sau" ${pick >= MAX_LEVEL ? 'disabled' : ''}>+</button></div>
      <div class="row"><button class="main" data-ad="go">Chơi màn ${pick}</button></div>
      <div class="row r5">${[1, 3, 5, 8, 9, 10, 11, 13, 14, 16, 18, 19, 20, 25, 30, 35, 40, 50].map(n => `<button data-ad="pick:${n}" class="${n === pick ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="row r2"><button data-ad="win" ${playing() ? '' : 'disabled'}>Thắng ngay 3 sao</button><button data-ad="pop" ${playing() ? '' : 'disabled'}>Nặn sạch hết</button>
      <button data-ad="daily">Khách hôm nay</button><button data-ad="zen">Zen</button>
      <button data-ad="all">Mở hết đồ + xu</button><button data-ad="exit">Thoát admin</button></div>
      <div class="row"><button data-ad="close">Đóng</button></div></div>`;
}
function open() {
if (game.asmr) game.act.asmr('off');
try { game.input.cancelAll(); } catch (_) { }
wasPaused = game.paused; if (playing()) game.paused = true;
if (game.spec && game.spec.mode === 'campaign') pick = game.spec.n;
render(); panel.hidden = false;
}
function close() { panel.hidden = true; if (playing()) game.paused = wasPaused; }
function jump(n) {
panel.hidden = true;
game.act.photoClose();
if (typeof n === 'number') { save.level = Math.max(save.level, n); save.tutorial.done = save.tutorial.done || n > 1; }
hook.startLevel(n); game.persist();
}
const actions = {
less() { pick = Math.max(1, pick - 1); render(); }, more() { pick = Math.min(MAX_LEVEL, pick + 1); render(); },
pick(n) { pick = +n; render(); }, go() { jump(pick); }, daily() { jump('daily'); }, zen() { jump('zen'); },
win() {
if (!playing()) return;
close();
const sc = game.scorer, had = Object.prototype.hasOwnProperty.call(sc, 'result'), real = sc.result;
sc.result = (spec) => Object.assign(real.call(sc, spec), { stars: 3, idle: false, clean: 100, allDone: true });
try { game.act.finish(); } finally { if (had) sc.result = real; else delete sc.result; }
},
pop() { close(); if (playing()) { game.hud.closeAll(); game.paused = false; } game.lesions.filter(l => !l.cleared).forEach((l, i) => setTimeout(() => { if (playing() && game.lesions.includes(l) && !l.cleared) l.forcePop(); }, 250 * i)); },
all() {
const add = (list, def) => { for (const id of Object.keys(def)) if (!list.includes(id)) list.push(id); };
add(save.owned.tools, TOOLS); add(save.owned.gloves, GLOVES); add(save.owned.lights, LIGHTS); save.coins = Math.max(save.coins, 99999);
game.persist(); game.hud.refresh(); game.hud.rerender(); game.hud.toast('Đã mở hết dụng cụ, găng tay, đèn', 'good'); close();
},
close,
exit() {
flag(false);
try { const u = new URL(location.href); u.searchParams.delete('admin'); u.searchParams.delete('level'); history.replaceState(null, '', u); } catch (_) { }
try { location.reload(); } catch (_) { game.hud.toast('Bạn tải lại trang để thoát nhé'); }
},
};
function enable() {
if (btn) return;
if (!CONFIG.admin) {
CONFIG.admin = true; game.realSave = JSON.parse(JSON.stringify(save));
if (!CONFIG.fresh) flag(true); useAdminKeys();
let had = false; try { had = !!localStorage.getItem(CONFIG.saveKey); } catch (_) { }
if (had && !CONFIG.fresh) { const a = loadSave(null), keep = save.settings; for (const k of Object.keys(save)) delete save[k]; Object.assign(save, a, { settings: keep }); }
game.persist();
}
const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
btn = Object.assign(document.createElement('button'), { id: 'adminBtn', type: 'button', textContent: 'Admin' });
panel = Object.assign(document.createElement('div'), { id: 'adminPanel', hidden: true });
btn.addEventListener('click', open);
panel.addEventListener('click', (e) => {
if (e.target === panel) { close(); return; }
const b = e.target.closest('[data-ad]'); if (!b || b.disabled) return;
const [name, arg] = b.dataset.ad.split(':'); actions[name](arg);
});
document.body.append(btn, panel);
}
game.act.admin = () => {
if (CONFIG.admin) { actions.exit(); return; }
game.persist(); enable(); game.hud.rerender(); open();
};
if (CONFIG.admin || new URLSearchParams(location.search).get('admin') === '1') enable();
}
