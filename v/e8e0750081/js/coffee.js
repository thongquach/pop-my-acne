import { isIOS, shareableFile } from './mobile.js';
const N = 49, BITS = 'fe1a459a94bfc1323d7269d06eb67d34f26bb757c2bc4725dba8147e2442ec156eb161f107faaaaaaaaafe015c0457a600be6c7bf22cbe3cc420c122b488940d7d0f6926a535a1f68735397c2b668e024ffdc89a09ea3ef53fd0fd13f27d7ad7c6f98382baf378e2fe22f2258a96a5b408b11711203d16a27b27a3e6cc2e25ca2c0eceb45a090cfe2b5fb4bfee119f9c5723182abd7eb269ab84589119a2c48fe301fd4b3f311914dd42880b29f62976d6d9e8032d924a8b49d782509bbac0778fd7740bbed39f823dbb9a2be2fb0052b8ba1a04a7ed20800cde7a0a96216c1424dbbc690bb71249251db42234be86e308cdd72088e24efff24ffa804b1319a646bf8620ad0b6a305b20c5fa719bab023f669fadd4a608ba81eeeb255a48b919047bd21da059fe9ebdf768438';
let url = '', file = null;
function picture() {
if (url) return url;
const px = 16, edge = 4 * px, W = N * px + 2 * edge, c = document.createElement('canvas'), g = c.getContext('2d');
c.width = W; c.height = W + 44;
g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
for (let i = 0; i < N * N; i++) if (parseInt(BITS[i >> 2], 16) >> (3 - (i & 3)) & 1) g.fillRect(edge + (i % N) * px, edge + ((i / N) | 0) * px, px, px);
g.font = "700 34px 'Be Vietnam Pro', sans-serif"; g.textAlign = 'center'; g.fillText('Nặn Đã · Mời mình ly cà phê', W / 2, W + 8);
url = c.toDataURL('image/jpeg', 0.95); file = isIOS ? shareableFile(url) : null;
return url;
}
export function coffeeHTML(head) {
return `${head('Mời cà phê ☕', 'Tuỳ tâm thôi, game vẫn miễn phí')}
  <div class="sheet-body coffee">
    <p>Chơi thấy đã thì mời mình ly cà phê nhé. Bao nhiêu cũng quý, không gửi cũng không sao!</p>
    <img src="${picture()}" alt="Mã VietQR để chuyển tiền cà phê" width="264" height="277">
    <ol><li>Bấm <b>Lưu mã QR</b> (hoặc nhấn giữ vào hình).</li><li>Mở MoMo hoặc app ngân hàng, chọn <b>Quét QR</b>, rồi lấy hình vừa lưu.</li><li>Nhập số tiền tuỳ ý. Cảm ơn bạn!</li></ol>
  </div>
  <footer class="sheet-foot"><button class="cta" data-coffee-save><span>Lưu mã QR</span></button>
    <div class="row"><button class="btn" data-act="dismiss"><span>Để sau</span></button></div></footer>`;
}
export function bindCoffee(game) {
document.addEventListener('click', (e) => {
if (!(e.target.closest && e.target.closest('[data-coffee-save]'))) return;
const hold = () => game.hud.toast('Chưa lưu được. Bạn nhấn giữ vào mã QR hoặc chụp màn hình nhé.', '', 5000);
if (isIOS) {
if (!file) { hold(); return; }
try { navigator.share({ files: [file] }).catch((err) => { if (err && err.name !== 'AbortError') hold(); }); } catch (_) { hold(); }
return;
}
const a = document.createElement('a'); a.href = picture(); a.download = 'nan-da-ca-phe.jpg'; document.body.appendChild(a); a.click(); a.remove();
game.hud.toast('Đã lưu mã QR. Không thấy hình? Nhấn giữ vào mã hoặc chụp màn hình.', 'good', 5000);
});
}
