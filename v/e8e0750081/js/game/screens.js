import { coffeeHTML } from '../coffee.js';
import { CONFIG } from '../config.js';
import { LESIONS, LESION_ORDER, TOOLS, TOOL_ORDER, UPGRADES, GLOVES, LIGHTS, SKINS, TIPS, CAMPAIGN, MAX_LEVEL, fmtMl, fmtInt, todayKey } from './data.js';
import { campaignSpec } from './levels.js';
import { ICON } from './icons.js';
import { achievementList, liveStreak } from './achieve.js';
import { isIOS } from '../mobile.js';
const toneCss = (skin) => { const t = (SKINS[skin] || SKINS.light).tone; return `rgb(${t.map(v => Math.round(Math.pow(v, 1 / 2.2) * 255)).join(',')})`; };
const avatar = (spec, cls = '') => `<span class="avatar ${cls}" style="--tone:${toneCss(spec.skin)}"><b>${spec.client.name.split(' ').pop()[0]}</b></span>`;
const stars = (n, cls = '') => `<span class="stars ${cls}" aria-label="${n} trên 3 sao">${[0, 1, 2].map(i => `<i class="${i < n ? 'on' : ''}" style="--i:${i}">${ICON.star}</i>`).join('')}</span>`;
const coin = (n) => `<span class="coin">${ICON.coin}<b>${typeof n === 'string' ? n : fmtInt(n)}</b></span>`;
const head = (title, sub = '', closable = true) => `<header class="sheet-head"><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${closable ? `<button class="round ghost" data-act="dismiss" aria-label="Đóng">${ICON.close}</button>` : ''}</header>`;
const chips = (counts) => LESION_ORDER.filter(t => counts[t]).map(t => `<span class="chip"><i style="background:${LESIONS[t].dot}"></i>${LESIONS[t].short}<b>×${counts[t]}</b></span>`).join('');
export const isFirstRun = (game) => { const sv = game.save; return sv.level <= 1 && !(sv.tutorial && sv.tutorial.done) && !game.resumable && !(sv.book && sv.book.records && sv.book.records.pops > 0); };
export function titleHTML(game) {
const sv = game.save, all = sv.level > MAX_LEVEL, spec = campaignSpec(game.resumable && game.spec ? game.spec.n : sv.level), resume = game.resumable;
const today = todayKey(), dailyDone = sv.daily.date === today, streak = liveStreak(sv);
const ach = achievementList(sv), got = ach.filter(a => a.done).length;
if (isFirstRun(game)) return `
  <div class="t-top"><div class="grp"><button class="round" data-act="settings" aria-label="Cài đặt">${ICON.gear}</button></div></div>
  <div class="brand">
    <h1 aria-label="Nặn Đã"><span>NẶN</span><span>ĐÃ</span></h1>
    <p>Phòng khám da tí hon · nặn là mê</p>
  </div>
  <div class="t-bottom first">
    <button class="cta" data-act="play">${ICON.play}<span>Nặn thử ngay</span></button>
    <p class="tapany">hoặc chạm thẳng vào làn da</p>
    <p class="fine">Chỉ là game thôi nha. Mụn thật hãy để bác sĩ da liễu lo.</p>
  </div>`;
return `
  <div class="t-top">
    <div class="grp"><button class="round" data-act="settings" aria-label="Cài đặt">${ICON.gear}</button>
    <button class="pill trophy" data-act="ach" aria-label="Thành tích: ${got} trên ${ach.length}">${ICON.trophy}<b>${got}/${ach.length}</b></button></div>
    <div class="grp">${streak > 0 ? `<span class="pill streak" title="Chuỗi ngày tiếp Khách hôm nay">${ICON.flame}<b>${streak}</b><small>ngày</small></span>` : ''}<div class="pill wallet">${coin(sv.coins)}</div></div>
  </div>
  <div class="brand">
    <h1 aria-label="Nặn Đã"><span>NẶN</span><span>ĐÃ</span></h1>
    <p>Phòng khám da tí hon · nặn là mê</p>
  </div>
  <div class="t-bottom">
    <button class="next card" data-act="play">
      ${avatar(spec)}
      <span class="who"><small>${resume ? 'Đang làm dở' : all ? 'Đã tiếp đủ 50 khách' : spec.boss ? 'Khách đặc biệt' : 'Khách số ' + spec.n}</small><b>${spec.client.name}</b><em>${spec.title} · ${spec.zoneName}</em></span>
      <span class="mix">${chips(resume && game.resumeCounts ? game.resumeCounts : spec.counts)}</span>
    </button>
    <button class="lvbar" data-act="levels" style="--p:${Math.round(100 * Math.min(MAX_LEVEL, sv.level - 1) / MAX_LEVEL)}%"><i></i>${ICON.map}<b>Màn ${Math.min(MAX_LEVEL, sv.level)}/${MAX_LEVEL}</b><span>${ICON.star}${starSum(sv)}/${MAX_LEVEL * 3}</span><u>Chọn màn</u></button>
    <button class="cta" data-act="play">${ICON.play}<span>${resume ? 'Tiếp tục' : all ? 'Chơi lại màn bất kỳ' : 'Bắt đầu'}</span></button>
    <nav class="modes">
      <button data-act="daily">${ICON.calendar}<span>Khách hôm nay</span>${game.dailyResumable ? '<em class="new">dở dang</em>' : dailyDone ? `<em class="done">${stars(sv.daily.stars, 'tiny')}</em>` : `<em class="new">${streak > 0 ? 'giữ chuỗi ' + streak : 'mới'}</em>`}</button>
      <button data-act="zen">${ICON.leaf}<span>${game.zenResumable ? 'Tiếp tục Zen' : 'Zen'}</span>${game.zenResumable ? '<em class="new">dở dang</em>' : ''}</button>
      <button data-act="shop">${ICON.cart}<span>Cửa hàng</span></button>
      <button data-act="book">${ICON.book}<span>Sổ tay mụn</span></button>
    </nav>
    <p class="fine">Chỉ là game thôi nha. Mụn thật hãy để bác sĩ da liễu lo.</p>
  </div>`;
}
const starSum = (sv) => { let n = 0; for (let i = 1; i <= MAX_LEVEL; i++) n += Math.min(3, sv.stars[i] || 0); return n; };
function levels(game) {
const sv = game.save, open = CONFIG.admin ? MAX_LEVEL : sv.level;
const cell = (c, i) => { const n = i + 1, on = n <= open, cur = n === sv.level; return `<button class="lv${cur ? ' cur' : ''}${c.boss ? ' boss' : ''}" data-act="level" data-arg="${n}" ${on ? '' : 'disabled'} aria-label="Màn ${n}: ${c.t}${on ? '' : ', chưa mở'}"><b>${n}</b>${on ? stars(sv.stars[n] || 0, 'tiny') : ICON.lock}</button>`; };
return `${head('50 vị khách', sv.level > MAX_LEVEL ? 'Phá đảo rồi! Chơi lại màn nào cũng được.' : `Đang ở màn ${sv.level}: ${CAMPAIGN[sv.level - 1].t}`)}
  <div class="sheet-body"><div class="lvgrid">${CAMPAIGN.map(cell).join('')}</div><p class="note">Màn viền đỏ là trùm. Chơi lại màn cũ để lấy thêm sao.</p></div>`;
}
function intro(game, { spec }) {
const sv = game.save;
const label = spec.mode === 'daily' ? 'Khách hôm nay' : spec.mode === 'zen' ? 'Zen' : spec.boss ? `Khách số ${spec.n} · Ca khó` : `Khách số ${spec.n}`;
const needs = spec.needs.filter(id => game.tools[id]);
const rows = needs.map(id => {
const own = sv.owned.tools.includes(id), t = TOOLS[id], can = sv.coins >= t.price;
return `<li class="need ${own ? 'own' : ''}"><span class="ico">${ICON[id]}</span><span class="txt"><b>${t.name}</b><small>${t.desc}</small></span>${
own ? `<span class="tag ok">${ICON.check}Có rồi</span>` : can ? `<button class="buy" data-act="buy" data-arg="tools:${id}">${coin(t.price)}</button>` : `<span class="tag">Cho mượn</span>`}</li>`;
}).join('');
const missing = needs.filter(id => !sv.owned.tools.includes(id));
return `${head(spec.client.name, `${label}${spec.title ? ' · ' + spec.title : ''} · ${spec.zoneName}`)}
  <div class="sheet-body">
    <div class="quote">${avatar(spec, 'big')}<blockquote>“${spec.client.quote}”</blockquote></div>
    <div class="mixrow">${chips(spec.counts)}</div>
    ${rows ? `<h3>Ca này cần</h3><ul class="needs">${rows}</ul>` : ''}
    ${missing.length ? `<p class="note">Chưa có đồ thì phòng khám cho mượn, nhưng tiền công bị trừ 20%.</p>` : `<p class="note">${TIPS[(spec.seed >>> 3) % TIPS.length]}</p>`}
  </div>
  <footer class="sheet-foot"><button class="cta" data-act="begin">${ICON.play}<span>Vào việc</span></button></footer>`;
}
function result(game, { res, spec, shot, before, after, streak }) {
const mood = res.allDone50 ? 'Phá đảo 50 khách!' : res.idle ? 'Chưa nặn nốt nào…' : !res.allDone ? 'Khách về sớm…' : res.legend && res.stars >= 3 && res.clean >= 97 ? 'Huyền thoại phòng khám!' : res.stars >= 3 ? 'Khách mê tít!' : res.stars === 2 ? 'Khách hài lòng' : 'Tạm ổn thôi';
const g = res.grades, perfect = Math.max(0, (g.perfect || 0) - (res.legend || 0)), great = Math.max(0, (g.great || 0) - (res.super || 0));
const gradeLine = [['legend', 'Huyền thoại', res.legend || 0], ['perfect', 'Hoàn hảo', perfect], ['super', 'Đã quá', res.super || 0], ['great', 'Ngon', great], ['ok', 'Tạm được', g.ok], ['sloppy', 'Ẩu', g.sloppy]]
.filter(r => r[2]).map(([k, n, c]) => `<span class="g ${k}">${n} <b>×${c}</b></span>`).join('');
const bonus = res.bonuses.map((b, i) => `<li style="--i:${i}" title="${b.desc}">${ICON.check}<b>${b.name}</b>${coin('+' + b.coins)}</li>`).join('');
const rec = res.records.map((r, i) => `<li style="--i:${i}">${ICON.up}<span>Kỷ lục mới: ${r.label}</span><b>${r.id === 'worm' ? fmtMl(r.value) + ' mm' : r.id === 'erupt' ? fmtMl(r.value) + ' ml' : r.id === 'threads' ? r.value + ' sợi' : r.id === 'score' ? fmtInt(r.value) : r.id === 'stars' ? r.value + ' sao' : 'x' + r.value}</b></li>`).join('');
const next = spec.mode === 'campaign' && (res.stars > 0 || !!res.advance);
const split = before && after ? `<figure class="ba" style="--p:50%"><img class="b" src="${before}" alt="Làn da lúc khách mới tới"><img class="a" src="${after}" alt="Làn da sau khi nặn"><i class="bar"></i><span class="lb">Trước</span><span class="la">Sau</span><input type="range" min="0" max="100" value="50" data-ba aria-label="Kéo để so sánh trước và sau"></figure>` : '';
return `${head(mood, `${spec.client.name} · ${spec.zoneName}`, false)}
  <div class="sheet-body result">
    <div class="hero">
      ${stars(res.stars, 'big')}
      <div class="bigpct"><b data-count="${res.clean}">0</b><span>% sạch</span></div>
    </div>
    ${split}
    <div class="stats">
      <div><small>Điểm</small><b data-count="${res.score}" data-fmt="int" data-delay="300" data-dur="800">0</b></div>
      <div><small>Đã lấy ra</small><b>${fmtMl(res.ml)} ml</b></div>
      <div><small>Chuỗi sạch</small><b>x${res.bestCombo}</b></div>
      <div><small>Thời gian</small><b>${Math.floor(res.time / 60)}:${String(Math.floor(res.time % 60)).padStart(2, '0')}</b></div>
    </div>
    ${gradeLine ? `<div class="grades">${gradeLine}</div>` : ''}
    ${res.idle ? `<p class="note">Chưa nặn được nốt nào nên chưa có tiền công. Thử lại nhé, khách vẫn đang chờ!</p>` : ''}
    ${rec ? `<ul class="records">${rec}</ul>` : ''}
    ${bonus ? `<ul class="bonus">${bonus}</ul>` : ''}
    ${res.biggest && !res.idle && res.biggest.ml > 0 ? `<figure class="biggest">${shot ? `<img src="${shot}" alt="Ảnh chụp cú nặn lớn nhất" width="72" height="72">` : `<span class="noshot">${ICON.drop}</span>`}<figcaption><small>Cú nặn đỉnh nhất</small><b>${res.biggest.name}</b><em>${fmtMl(res.biggest.ml)} ml ${res.worm > 1 ? `· sâu ${fmtMl(res.worm)} mm` : ''}</em></figcaption></figure>` : ''}
    ${streak ? `<p class="note streakline">${ICON.flame}<span>Chuỗi “Khách hôm nay”: <b>${streak.days} ngày</b>${streak.bonus ? ` · thưởng thêm +${streak.bonus} xu` : ''}</span></p>` : ''}
    ${res.borrowed.length && !res.idle ? `<p class="note">Mượn ${res.borrowed.map(id => TOOLS[id].name.toLowerCase()).join(', ')}: tiền công −20%.</p>` : ''}
    ${res.stars >= 3 && !CONFIG.admin ? `<button class="coffeelink" data-act="coffee">Nặn đã tay chưa? <b>Mời mình ly cà phê ☕</b></button>` : ''}
  </div>
  <footer class="sheet-foot">
    <div class="payout"><span>Tiền công</span><span class="coin">${ICON.coin}<b>+<u data-count="${res.coins}" data-fmt="int" data-delay="650" data-dur="750">0</u></b></span></div>
    <button class="cta" data-act="${next ? 'next' : spec.mode === 'campaign' ? 'restart' : 'home'}">${ICON.play}<span>${next ? (spec.n >= MAX_LEVEL ? 'Xem lại 50 khách' : 'Khách tiếp theo') : spec.mode === 'campaign' ? 'Làm lại ca này' : 'Về trang chủ'}</span></button>
    <div class="row">
      ${next || spec.mode !== 'campaign' ? `<button class="btn" data-act="restart">${ICON.redo}<span>Làm lại</span></button>` : ''}
      <button class="btn" data-act="shop">${ICON.cart}<span>Cửa hàng</span></button>
      ${next || spec.mode === 'campaign' ? `<button class="btn" data-act="home">${ICON.home}<span>Trang chủ</span></button>` : ''}
    </div>
  </footer>`;
}
const seg = (key, cur, opts) => `<div class="seg" role="radiogroup">${opts.map(([v, label]) => `<button role="radio" aria-checked="${cur === v}" class="${cur === v ? 'on' : ''}" data-act="set" data-arg="${key}:${v}">${label}</button>`).join('')}</div>`;
const slider = (key, label, v) => `<label class="field"><span>${label}</span><input type="range" min="0" max="1" step="0.05" value="${v}" data-setting="${key}" aria-label="${label}"></label>`;
const toggle = (key, label, v, hint = '') => `<label class="field switch"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" ${v ? 'checked' : ''} data-setting="${key}"><i></i></label>`;
const GORE_WORDS = ['Sạch sẽ', 'Nhẹ nhàng', 'Vừa phải', 'Hơi ghê', 'Tới bến'], HAPTIC_WORDS = ['Tắt', 'Nhẹ', 'Vừa', 'Mạnh', 'Rung bần bật'];
const word = (words, v) => words[Math.min(words.length - 1, Math.floor(v * words.length))];
const wslider = (key, label, v, words, hint = '') => `<label class="field"><span>${label}<small><output>${word(words, v)}</output>${hint ? ' · ' + hint : ''}</small></span><input type="range" min="0" max="1" step="0.05" value="${v}" data-setting="${key}" data-words="${words.join('|')}" aria-label="${label}"></label>`;
function pause(game, { inGame }) {
const st = game.save.settings, s = game.session;
const canVibe = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
return `${head(inGame ? 'Tạm dừng' : 'Cài đặt', inGame && game.spec ? `${game.spec.client.name} · ${game.spec.zoneName}` : '')}
  <div class="sheet-body settings">
    ${inGame ? `<div class="extras">
      <button class="xbtn" data-act="asmr" data-arg="on">${ICON.ear}<span><b>Chế độ ASMR</b><small>Ẩn hết giao diện, tiếng ướt át hơn</small></span></button>
      <button class="xbtn" data-act="photo">${ICON.camera}<span><b>Máy ảnh</b><small>Chụp một tấm để khoe</small></span></button>
    </div>` : ''}
    <div class="field"><span>Chế độ admin<small>${CONFIG.admin ? 'Đang bật, lần sau mở vẫn giữ. Tắt để về tiến trình thật' : 'Chơi thử màn bất kỳ, không ảnh hưởng tiến trình'}</small></span><button class="btn" data-act="admin">${CONFIG.admin ? 'Tắt' : 'Bật'}</button></div>
    ${toggle('muted', 'Tắt tiếng', st.muted, isIOS ? 'Không nghe gì? Tắt chế độ im lặng của máy' + (navigator.audioSession ? ', hoặc bật chế độ ASMR trong lúc nặn' : '') : '')}
    ${slider('master', 'Âm lượng chung', st.master)}
    ${slider('sfx', 'Tiếng nặn (ASMR)', st.sfx)}
    ${slider('voice', 'Tiếng khách nói', st.voice)}
    ${slider('ui', 'Tiếng giao diện', st.ui)}
    ${toggle('music', 'Nhạc nền spa', st.music, 'Vài nốt nhạc êm, thưa thớt')}
    ${toggle('ambience', 'Tiếng nước nhỏ giọt', st.ambience)}
    ${wslider('hapticsLevel', 'Độ rung', st.hapticsLevel, HAPTIC_WORDS, canVibe ? 'rung theo từng cú nặn' : 'máy này không rung được: thay bằng tiếng “thụp” trầm')}
    ${wslider('goreLevel', 'Mức độ ghê', st.goreLevel, GORE_WORDS, 'máu và màu sắc')}
    <div class="field col presets">${seg('gore', st.gore, [['mild', 'Nhẹ nhàng'], ['normal', 'Vừa phải'], ['max', 'Tới bến']])}</div>
    ${toggle('lefty', 'Thuận tay trái', st.lefty, 'Đảo nút Xong, thanh lực và chữ thưởng sang bên kia')}
    ${toggle('reduceMotion', 'Giảm chuyển động', st.reduceMotion, 'Tắt rung màn hình, quay chậm và chớp sáng')}
    <div class="field col"><span>Chất lượng hình ảnh</span>${seg('quality', st.quality, [['auto', 'Tự động'], ['high', 'Cao'], ['medium', 'Vừa'], ['low', 'Thấp']])}</div>
    <div class="field"><span>Ngôn ngữ</span><em>Tiếng Việt</em></div>
    ${inGame ? '' : `<div class="field"><span>Mời mình ly cà phê ☕<small>Game miễn phí, ủng hộ tuỳ tâm</small></span><button class="btn" data-act="coffee">Mời</button></div>`}
    ${inGame ? '' : `<button class="btn danger wide" data-act="wipeSave" data-arg="${game.confirmWipe ? 'yes' : ''}">${game.confirmWipe ? 'Bấm lần nữa để xoá sạch tiến trình' : 'Xoá tiến trình và chơi lại từ đầu'}</button>`}
  </div>
  <footer class="sheet-foot">
    ${inGame ? `<button class="cta" data-act="dismiss">${ICON.play}<span>Tiếp tục</span></button>
    ${s && s.mode !== 'zen' ? `<div class="row unstick">
      ${game.guide && game.guide.left().some(l => game.guide.required(l)) ? `<button class="btn" data-act="skip">${ICON.skip}<span>Bỏ qua mụn này</span></button>` : ''}
      <button class="btn" data-act="finish">${ICON.check}<span>Kết thúc lượt khách</span></button>
    </div>` : ''}
    <div class="row">
      ${s && s.mode !== 'zen' ? '' : `<button class="btn" data-act="freshSkin">${ICON.leaf}<span>Da mới</span></button>`}
      <button class="btn" data-act="restart">${ICON.redo}<span>Làm lại</span></button>
      <button class="btn" data-act="home">${ICON.home}<span>Trang chủ</span></button>
    </div>` : `<button class="cta" data-act="dismiss"><span>Xong</span></button>`}
  </footer>`;
}
function ach(game) {
const sv = game.save, list = achievementList(sv), got = list.filter(a => a.done).length, streak = liveStreak(sv);
const num = (a, v) => (a.unit ? fmtMl(v) + ' ' + a.unit : fmtInt(v));
const rows = list.slice().sort((a, b) => (b.done - a.done) || (b.cur / b.goal - a.cur / a.goal)).map(a => `<li class="ach ${a.done ? 'done' : ''}">
      <span class="medal">${a.done ? ICON.trophy : ICON.lock}</span>
      <span class="txt"><b>${a.title}</b><small>${a.desc}</small>${a.done ? '' : `<span class="prog"><i style="width:${Math.round(100 * a.cur / a.goal)}%"></i></span>`}</span>
      ${a.done ? `<span class="tag ok">${ICON.check}Xong</span>` : `<span class="tag">${num(a, a.cur)}/${num(a, a.goal)}<br>${coin('+' + a.coins)}</span>`}</li>`).join('');
return `${head('Thành tích', `Đã đạt ${got}/${list.length}`)}
  <div class="sheet-body">
    <div class="streakbox ${streak ? 'on' : ''}">${ICON.flame}<span><b>${streak ? `Chuỗi ${streak} ngày` : 'Chưa có chuỗi ngày nào'}</b><small>${streak ? (sv.daily.date === todayKey() ? 'Hôm nay xong rồi. Mai ghé tiếp để giữ chuỗi nhé!' : 'Tiếp “Khách hôm nay” để giữ chuỗi, kẻo đứt!') : 'Tiếp “Khách hôm nay” mỗi ngày: chuỗi càng dài, thưởng càng nhiều (tới +25 xu).'}</small></span></div>
    <ul class="achs">${rows}</ul>
  </div>`;
}
function shop(game, { tab = 'tools' }) {
const sv = game.save;
const tabs = [['tools', 'Dụng cụ', ICON.extractor], ['upg', 'Nâng cấp', ICON.up], ['gloves', 'Găng tay', ICON.glove], ['lights', 'Đèn soi', ICON.lamp]];
const item = (ico, name, desc, right, cls = '') => `<li class="item ${cls}"><span class="ico">${ico}</span><span class="txt"><b>${name}</b><small>${desc}</small></span>${right}</li>`;
const buyBtn = (arg, price) => `<button class="buy${sv.coins < price ? ' poor' : ''}" data-act="buy" data-arg="${arg}" aria-label="Mua với giá ${price} xu">${coin(price)}</button>`;
let list = '';
if (tab === 'tools') {
list = TOOL_ORDER.filter(id => game.tools[id] || true).map(id => item(ICON[id], TOOLS[id].name, TOOLS[id].desc,
sv.owned.tools.includes(id) ? `<span class="tag ok">${ICON.check}Đã có</span>` : buyBtn('tools:' + id, TOOLS[id].price))).join('');
} else if (tab === 'upg') {
list = Object.keys(UPGRADES).map(id => {
const u = UPGRADES[id], lv = sv.upg[id] || 0, max = lv >= u.prices.length;
return item(`<span class="pips">${u.prices.map((_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</span>`, `${u.name} <em>cấp ${lv}/${u.prices.length}</em>`, u.desc, max ? `<span class="tag ok">Tối đa</span>` : buyBtn('upg:' + id, u.prices[lv]));
}).join('');
} else {
const defs = tab === 'gloves' ? GLOVES : LIGHTS, slot = tab === 'gloves' ? 'glove' : 'light';
list = Object.keys(defs).map(id => {
const d = defs[id], own = sv.owned[tab].includes(id), on = sv.equip[slot] === id;
return item(`<span class="swatch" style="--c:${d.css}"></span>`, d.name, d.desc || (id === 'bare' ? 'Mộc mạc, chân thật.' : 'Đổi màu đầu ngón tay khi nặn.'),
on ? `<span class="tag ok">${ICON.check}Đang dùng</span>` : own ? `<button class="btn small" data-act="equip" data-arg="${slot}:${id}">Dùng</button>` : buyBtn(`${tab}:${id}`, d.price), on ? 'on' : '');
}).join('');
}
return `${head('Cửa hàng', '')}
  <div class="walletbar"><span>Ví của bạn</span>${coin(sv.coins)}</div>
  <div class="tabs" role="tablist">${tabs.map(([id, label, ico]) => `<button role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" data-act="shopTab" data-arg="${id}">${ico}<span>${label}</span></button>`).join('')}</div>
  <div class="sheet-body"><ul class="items">${list}</ul></div>`;
}
function book(game, { open }) {
const b = game.save.book, r = b.records;
const seen = LESION_ORDER.filter(t => b.seen[t]).length;
const tiles = LESION_ORDER.map(t => {
const L = LESIONS[t], n = b.seen[t] || 0;
if (!n) return `<li class="entry locked"><span class="blob"></span><b>???</b><small>Chưa gặp</small></li>`;
return `<li class="entry ${open === t ? 'open' : ''}"><button data-act="bookOpen" data-arg="${t}" aria-expanded="${open === t}"><span class="blob" style="--c:${L.dot}"></span><b>${L.name}</b><small>Đã xử lý ${fmtInt(n)}</small></button>${
open === t ? `<div class="more"><p><em>Cách xử lý</em>${L.how}</p><p><em>Có thể bạn chưa biết</em>${L.fact}</p><p class="tools"><em>Hợp nhất với</em>${L.best.map(id => `<span>${ICON[id]}${TOOLS[id].name}</span>`).join('')}</p></div>` : ''}</li>`;
}).join('');
return `${head('Sổ tay mụn', `Đã gặp ${seen}/${LESION_ORDER.length} loại`)}
  <div class="sheet-body">
    <div class="stats four">
      <div><small>Sâu bã dài nhất</small><b>${fmtMl(r.worm)} mm</b></div>
      <div><small>Cú phun lớn nhất</small><b>${fmtMl(r.erupt)} ml</b></div>
      <div><small>Nhiều sợi nhất</small><b>${fmtInt(r.threads)} sợi</b></div>
      <div><small>Chuỗi sạch</small><b>x${fmtInt(r.combo)}</b></div>
    </div>
    <p class="note">Tổng cộng ${fmtInt(r.pops)} nốt đã nặn, ${fmtInt(r.perfect)} cú hoàn hảo, ${fmtMl(r.ml)} ml đã lấy ra.</p>
    <ul class="entries">${tiles}</ul>
  </div>`;
}
export const SCREENS = { levels, intro, result, pause, shop, book, ach, coffee: () => coffeeHTML(head) };
