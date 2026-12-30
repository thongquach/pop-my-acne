// Static game data + every Vietnamese string that is not plain HUD chrome.
// Lesion ids are the registry types of js/lesions; tool ids are the tool registry ids.

export const LESIONS = {
  whitehead: { name: 'Mụn đầu trắng', short: 'Đầu trắng', dot: '#f6efcf', pts: 100, w: 1.0, par: 9, foot: 0.75,
    best: ['fingers', 'extractor'], ok: [],
    how: 'Nhấn giữ, tăng lực từ từ tới khi bật nhân rồi vắt cho hết.',
    fact: 'Lỗ chân lông bị bít kín nên bã nhờn không gặp không khí và vẫn trắng. Tên “sang”: comedone đóng.' },
  pustule: { name: 'Mụn mủ', short: 'Mụn mủ', dot: '#f3e08a', pts: 130, w: 1.2, par: 10, foot: 0.8,
    best: ['fingers'], ok: ['extractor', 'lancet'],
    how: 'Chín vàng là nặn được. Bóp vừa tay, đừng tham lực kẻo toé máu.',
    fact: 'Phần trắng vàng là “chiến trường” của bạch cầu sau trận đánh với vi khuẩn. Nghe ghê mà đúng vậy đó.' },
  blackhead: { name: 'Mụn đầu đen', short: 'Đầu đen', dot: '#4a3a2c', pts: 150, w: 1.0, par: 10, foot: 0.55,
    best: ['extractor'], ok: ['fingers', 'tweezers', 'strip'],
    how: 'Ép đều và giữ nhịp, con “sâu” bã nhờn sẽ trồi ra từng nấc.',
    fact: 'Đầu đen không phải do bẩn! Bã nhờn gặp không khí bị oxy hoá nên sẫm màu, y như quả táo cắt dở.' },
  winer: { name: 'Lỗ giãn Winer', short: 'Winer', dot: '#2c211a', pts: 320, w: 2.0, par: 16, foot: 0.85,
    best: ['extractor', 'tweezers'], ok: ['fingers'],
    how: 'Đầu đen khổng lồ. Ép thật kiên nhẫn, nhân dài lắm đấy.',
    fact: 'Được bác sĩ Louis Winer mô tả năm 1954: một lỗ chân lông giãn to chứa nhân sừng có thể dài cả centimet.' },
  filaments: { name: 'Sợi bã nhờn', short: 'Sợi bã', dot: '#cdbf8e', pts: 220, w: 1.5, par: 12, foot: 1.25,
    best: ['strip'], ok: ['fingers', 'extractor'],
    how: 'Dán miếng lột rồi kéo một phát, hoặc ép cho từng sợi trồi lên.',
    fact: 'Là “ống dẫn dầu” bình thường của da, ai cũng có. Lấy xong chừng 30 ngày chúng lại đầy như cũ.' },
  milium: { name: 'Hạt kê', short: 'Hạt kê', dot: '#fffbe8', pts: 180, w: 1.2, par: 11, foot: 0.45,
    best: ['extractor', 'fingers'], ok: [], prep: 'lancet',
    how: 'Không có lỗ thoát: chích mở bằng kim trước, rồi ép nhẹ là hạt ngọc lăn ra.',
    fact: 'Milia là nang sừng (keratin) tí hon nằm ngay dưới da. Em bé sơ sinh rất hay có và tự hết.' },
  cyst: { name: 'Mụn bọc', short: 'Mụn bọc', dot: '#e0786a', pts: 420, w: 2.5, par: 22, foot: 1.25,
    best: ['fingers', 'tweezers'], ok: ['extractor'], prep: 'lancet',
    how: 'Chườm ấm cho mềm, chích mở đường, rồi bóp sâu và đều tay. Nhớ lấy trọn nhân.',
    fact: 'Mụn bọc nằm sâu và có “túi”. Lấy không sạch túi là nó quay lại đúng chỗ cũ.' },
  ingrown: { name: 'Lông mọc ngược', short: 'Lông ngược', dot: '#8a5a4a', pts: 260, w: 1.5, par: 12, foot: 0.6,
    best: ['tweezers'], ok: [], prep: 'lancet',
    how: 'Chích mở lớp da mỏng, kẹp nhíp sát chân lông rồi kéo thẳng, dứt khoát.',
    fact: 'Sợi lông cuộn ngược vào da thay vì mọc ra ngoài. Hay gặp sau khi cạo râu hoặc wax.' },
  papule: { name: 'Mụn sẩn', short: 'Mụn sẩn', dot: '#d9574a', pts: 200, w: 0, par: 4, foot: 0.6, leave: true,
    best: ['compress', 'gel'], ok: [],
    how: 'Chưa có nhân: ĐỪNG nặn. Để yên, bôi gel dịu hoặc chườm ấm cho chín.',
    fact: 'Mụn đỏ chưa chín mà nặn chỉ tổ sưng to và để lại thâm. Kiên nhẫn là một loại kỹ năng.' },
  boil: { name: 'Nhọt chúa', short: 'Nhọt chúa', dot: '#b5352c', pts: 1200, w: 5, par: 40, foot: 1.6,
    best: ['fingers', 'tweezers'], ok: ['extractor'], prep: 'lancet',
    how: 'Trùm cuối. Chườm ấm thật kỹ, chích, rồi dồn lực rút cho bằng được cái cồi.',
    fact: 'Nhọt là ổ nhiễm trùng quanh nang lông, có “cồi” ở giữa. Rút trọn cồi là khoảnh khắc huyền thoại.' },
};
export const LESION_ORDER = ['whitehead', 'pustule', 'blackhead', 'filaments', 'milium', 'cyst', 'ingrown', 'papule', 'winer', 'boil'];
// what to build when a registry type is not there (yet)
export const LESION_FALLBACK = { pustule: 'whitehead', winer: 'blackhead', milium: 'whitehead', ingrown: 'blackhead', boil: 'cyst', papule: null };

export const TOOLS = {
  fingers: { name: 'Tay', price: 0, desc: 'Hai đầu ngón tay. Nhấn giữ, hoặc kẹp hai ngón hai bên mụn.', tip: 'Nhấn giữ lên nốt mụn, miết hoặc nhấp nhịp để bóp mạnh hơn. Hoặc kẹp hai ngón hai bên.' },
  extractor: { name: 'Cây nặn', price: 60, desc: 'Vòng thép ép đều quanh nhân: đầu đen ra gọn, ít xước da.', tip: 'Đặt vòng thép lên lỗ chân lông, ấn xuống rồi miết qua miết lại.' },
  lancet: { name: 'Kim chích', price: 90, desc: 'Chạm để chích mở đường cho hạt kê, mụn bọc và nhọt.', tip: 'Chạm nhanh để chích nông, giữ lâu hơn để chích sâu. Sâu quá là chảy máu!' },
  tweezers: { name: 'Nhíp', price: 120, desc: 'Kẹp rồi kéo: lông mọc ngược, cồi nhọt, nhân cứng đầu.', tip: 'Kẹp vào đầu nhân hoặc sợi lông rồi kéo ra từ từ. Giật mạnh là đứt!' },
  wipe: { name: 'Bông lau', price: 0, desc: 'Vuốt để lau sạch mủ, máu và nhân rơi vãi.', tip: 'Vuốt qua vuốt lại trên da để lau cho sạch.' },
  compress: { name: 'Chườm ấm', price: 120, desc: 'Áp vài giây cho nhân mềm và trồi lên. Mụn sâu dễ ra hẳn.', tip: 'Áp khăn ấm lên nốt mụn và giữ vài giây cho nhân mềm ra.' },
  strip: { name: 'Miếng lột', price: 90, desc: 'Dán lên đám sợi bã nhờn rồi lột: cả rừng sợi lên cùng lúc.', tip: 'Chạm vào đám sợi bã để dán, chờ khô rồi kéo một đầu để lột.' },
  gel: { name: 'Gel dịu', price: 150, desc: 'Thoa lên vùng vừa nặn để da bớt đỏ. Mụn sẩn cũng dịu theo.', tip: 'Lăn quả cầu lạnh lên chỗ sưng đỏ hoặc vừa nặn cho dịu da.' },
};
export const TOOL_ORDER = ['fingers', 'extractor', 'lancet', 'tweezers', 'compress', 'strip', 'gel', 'wipe'];
// ids used by older tool modules -> our ids
export const TOOL_ALIAS = { squeeze: 'fingers', finger: 'fingers', loop: 'extractor', comedone: 'extractor', cotton: 'wipe', swab: 'wipe', warm: 'compress', porestrip: 'strip', soothe: 'gel' };

export const UPGRADES = {
  // (review: both used to promise more than the code did. steady = wider sweet band on pus-filled lesions (lesions/whitehead.js)
  //  + a kinder judge (score.js: +5% quality per level, over-pressure penalty -30% per level); wipe = +25% pad radius per level)
  steady: { name: 'Tay vững', prices: [100, 200, 350], desc: 'Mỗi cấp: vùng lực “vừa đẹp” của mụn có mủ rộng thêm, lỡ bóp lố cũng bị trừ điểm nhẹ hơn.' },
  wipe: { name: 'Bông cỡ đại', prices: [80, 160, 280], desc: 'Mỗi cấp miếng bông to thêm 25%: lau nhanh hơn hẳn.' },
};
export const GLOVES = {
  bare: { name: 'Tay trần', price: 0, rgb: [0.93, 0.72, 0.62], css: '#e9b49c' },
  blue: { name: 'Găng xanh y tế', price: 80, rgb: [0.36, 0.62, 0.95], css: '#5c9ef2' },
  mint: { name: 'Găng bạc hà', price: 100, rgb: [0.52, 0.90, 0.78], css: '#84e6c6' },
  pink: { name: 'Găng hồng', price: 100, rgb: [0.98, 0.56, 0.72], css: '#fa8fb8' },
  black: { name: 'Găng đen', price: 140, rgb: [0.10, 0.10, 0.12], css: '#1c1c20' },
  gold: { name: 'Găng vàng kim', price: 400, rgb: [0.98, 0.80, 0.36], css: '#fbcc5c' },
};
// col is the linear light colour * intensity, dir points towards the light, amb tints the fill light
export const LIGHTS = {
  day: { name: 'Ánh ngày', price: 0, col: [2.10, 2.00, 1.85], dir: [-0.52, 0.56, 0.60], css: '#fff3dc', desc: 'Nắng cửa sổ dịu, trung tính.' },
  ring: { name: 'Đèn ring', price: 150, col: [2.35, 2.35, 2.40], dir: [-0.10, 0.22, 0.97], css: '#f2f6ff', desc: 'Sáng phẳng, soi rõ từng lỗ chân lông.' },
  warm: { name: 'Đèn bàn ấm', price: 150, col: [2.30, 1.80, 1.25], dir: [0.62, 0.42, 0.50], css: '#ffc98a', desc: 'Ánh vàng xiên, nổi khối cực “điện ảnh”.' },
  candle: { name: 'Ánh nến spa', price: 200, col: [2.00, 1.35, 0.80], dir: [-0.70, -0.20, 0.42], css: '#ff9d55', desc: 'Thư giãn hết nấc cho chế độ Zen.' },
  neon: { name: 'Neon tiệm nail', price: 250, col: [2.20, 1.25, 2.00], dir: [0.50, 0.60, 0.55], css: '#ff7ad9', desc: 'Hồng tím sành điệu.' },
  uv: { name: 'Đèn UV', price: 350, col: [0.55, 0.42, 1.60], dir: [-0.20, 0.40, 0.85], css: '#8f6bff', uv: true, desc: 'Bã nhờn phát sáng dưới tia cực tím: soi là thấy hết.' },
};

export const SKINS = {
  fair: { name: 'Trắng hồng', tone: [0.86, 0.62, 0.53] },
  light: { name: 'Sáng', tone: [0.80, 0.55, 0.45] },
  tan: { name: 'Bánh mật', tone: [0.70, 0.46, 0.34] },
  brown: { name: 'Nâu', tone: [0.54, 0.33, 0.23] },
  deep: { name: 'Nâu sẫm', tone: [0.38, 0.22, 0.16] },
};
export const ZONES = {
  nose: { name: 'Mũi & vùng chữ T', bounds: [-2.9, 2.9, -5.4, 5.4], decor: 5 },
  cheek: { name: 'Má', bounds: [-4.3, 4.3, -6.0, 6.0], decor: 8 },
  forehead: { name: 'Trán', bounds: [-4.4, 4.4, -4.2, 5.8], decor: 6 },
  chin: { name: 'Cằm', bounds: [-4.0, 4.0, -6.0, 2.6], decor: 7 },
  back: { name: 'Lưng & vai', bounds: [-4.4, 4.4, -6.2, 6.2], decor: 9 },
};

export const CLIENTS = [
  { name: 'Bé Na', skin: 'fair', quotes: ['Lần đầu em đi nặn mụn, nhẹ tay nha chị ơi!', 'Em thề là em rửa mặt mỗi ngày rồi đó…'] },
  { name: 'Anh Tuấn', skin: 'tan', quotes: ['Chạy xe ôm cả ngày, bụi nó thương anh lắm.', 'Làm lẹ giúp anh, khách đang đợi.'] },
  { name: 'Chị Lan', skin: 'light', quotes: ['Mai chị đi đám cưới người yêu cũ. Phải ĐẸP.', 'Cái mũi chị soi gương thấy toàn chấm là chấm.'] },
  { name: 'Em Vy', skin: 'fair', quotes: ['Mấy hạt trắng trắng này em cạy hoài không ra.', 'Thi xong rồi, giờ xử lý cái trán thôi.'] },
  { name: 'Chú Bảy', skin: 'brown', quotes: ['Cục này nó hành chú cả tuần nay, nhức thấu trời.', 'Cứ mạnh tay, chú chịu được!'] },
  { name: 'Anh Khoa', skin: 'tan', quotes: ['Cạo râu xong là nó mọc ngược hết trơn.', 'Nhổ giùm anh mấy sợi cứng đầu này với.'] },
  { name: 'Cô Hạnh', skin: 'light', quotes: ['Mấy nốt đỏ này cô ngứa tay muốn nặn lắm…', 'Da cô nhạy cảm, con coi chừng giùm cô.'] },
  { name: 'Bác Tư', skin: 'brown', quotes: ['Cái lưng bác mấy chục năm chưa ai đụng tới.', 'Nghe nói con mát tay nhất xóm.'] },
  { name: 'Minh Thư', skin: 'fair', quotes: ['Tối nay em livestream, cứu em!', 'Filter cũng che không nổi nữa rồi.'] },
  { name: 'Anh Hùng', skin: 'deep', quotes: ['Tập gym mồ hôi nhiều, lưng anh thành bãi mìn.', 'Cục to nhất em để dành cho bác sĩ đó.'] },
  { name: 'Dì Sáu', skin: 'tan', quotes: ['Dì bán cá ngoài chợ, nắng gió quen rồi.', 'Con làm sao cho láng o giùm dì.'] },
  { name: 'Thầy Quang', skin: 'light', quotes: ['Phấn bảng với mồ hôi, combo huỷ diệt.', 'Em cứ làm, thầy chấm điểm sau.'] },
  { name: 'Bảo Ngọc', skin: 'brown', quotes: ['Skincare 12 bước mà vẫn lên mụn, tức ghê.', 'Chị nặn đã tay chưa, cho em coi với!'] },
  { name: 'Ông Năm', skin: 'deep', quotes: ['Hồi trẻ ông đẹp trai lắm, giờ còn mỗi mụn.', 'Từ từ thôi cháu, ông sợ đau.'] },
];

// Hand-written first clients; after these the generator in levels.js escalates on its own.
export const CAMPAIGN = [
  { client: 0, zone: 'nose', counts: { whitehead: 3 }, tutorial: true, tight: true },
  { client: 1, zone: 'cheek', counts: { whitehead: 3, blackhead: 2 }, needs: ['extractor'] },
  { client: 2, zone: 'nose', counts: { filaments: 1, blackhead: 3, whitehead: 2 }, needs: ['strip'] },
  { client: 3, zone: 'forehead', counts: { milium: 3, whitehead: 2, pustule: 2 }, needs: ['lancet'] },
  { client: 4, zone: 'chin', counts: { cyst: 1, pustule: 2, blackhead: 2 }, needs: ['compress', 'lancet'] },
  { client: 5, zone: 'chin', counts: { ingrown: 3, whitehead: 2, papule: 1 }, needs: ['lancet', 'tweezers'] },
  { client: 6, zone: 'cheek', counts: { papule: 3, pustule: 2, winer: 1 }, needs: ['gel', 'extractor'] },
  { client: 7, zone: 'back', counts: { boil: 1, pustule: 2, blackhead: 2 }, needs: ['compress', 'lancet'], boss: true },
  { client: 8, zone: 'nose', counts: { filaments: 2, milium: 2, blackhead: 3 } },
  { client: 9, zone: 'back', counts: { winer: 1, cyst: 1, blackhead: 3, pustule: 2 } },
];

export const GRADES = [
  { id: 'perfect', min: 0.9, mult: 2.0, label: 'Hoàn hảo!' },
  { id: 'great', min: 0.7, mult: 1.5, label: 'Ngon!' },
  { id: 'ok', min: 0.45, mult: 1.0, label: 'Tạm được' },
  { id: 'sloppy', min: -9, mult: 0.5, label: 'Ẩu quá…' },
];
// The reward ladder shown to the player. Each rank belongs to one of the four stored grades (session.grades, 'score'.grade)
// and is picked from the grade plus a "wow" score (how ripe / forceful / complete the pop was; see score.js).
export const RANKS = [
  { id: 'sloppy', grade: 'sloppy', label: 'Ẩu quá…', mult: 0.5 },
  { id: 'ok', grade: 'ok', label: 'Tạm được', mult: 1.0 },
  { id: 'great', grade: 'great', label: 'Ngon!', mult: 1.5 },
  { id: 'super', grade: 'great', label: 'Đã quá!', mult: 1.8 },
  { id: 'perfect', grade: 'perfect', label: 'Hoàn hảo!', mult: 2.2 },
  { id: 'legend', grade: 'perfect', label: 'Huyền thoại!', mult: 3.0 },
];
// clean-pop streak tiers (combo badge + rising pitch ladder in audio.js)
export const STREAKS = [{ n: 12, name: 'Vô đối' }, { n: 8, name: 'Thần sầu' }, { n: 5, name: 'Bốc lửa' }, { n: 3, name: 'Nóng tay' }, { n: 2, name: 'Chuỗi sạch' }];
export const streakOf = (n) => STREAKS.find(s => n >= s.n) || null;
export const comboMult = (n) => 1 + 0.25 * Math.min(8, Math.max(0, n - 1));
// style tags a lesion may put on its clear event -> the one-line reason under the rating
export const STYLE_NOTES = {
  'one-squeeze': 'Bật một phát!', rhythm: 'Vắt đúng nhịp, quá mượt!', gusher: 'Phun như vòi rồng!', 'double-jet': 'Hai tia một lúc!', twin: 'Mụn đôi, trúng mánh!',
  'long-worm': 'Ra nguyên sợi dài!', hair: 'Lôi được cả sợi lông!', lightning: 'Nhanh như chớp!', chain: 'Nổ dây chuyền!', oneshot: 'Bật một phát!', single: 'Bật một phát!', rope: 'Ra nguyên sợi dài!', worm: 'Ra nguyên sợi dài!', long: 'Dài ơi là dài!', geyser: 'Phun như vòi rồng!', jet: 'Phun như vòi rồng!',
  explosive: 'Nổ cái đùng!', whole: 'Nguyên con!', core: 'Trọn nhân, sạch gốc!', sac: 'Trọn bọc!', clean: 'Sạch bong kin kít!', ripe: 'Chín muồi, chạm là ra!',
  gentle: 'Nhẹ như lông hồng', fast: 'Nhanh gọn!', quick: 'Nhanh gọn!', deep: 'Moi tận đáy!', milked: 'Vắt kiệt không sót giọt nào', drained: 'Vắt kiệt không sót giọt nào', smooth: 'Mượt như bơ!',
  creamy: 'Mượt như bơ!', big: 'To vật vã!', huge: 'To vật vã!', pearl: 'Bật nguyên hạt!', root: 'Nhổ tận gốc!',
};

export const BONUSES = {
  clean: { name: 'Nặn sạch', desc: 'Mọi cú nặn đều từ “Ngon!” trở lên', coins: 20 },
  noblood: { name: 'Không chảy máu', desc: 'Không làm khách xước da', coins: 15 },
  core: { name: 'Lấy trọn nhân', desc: 'Không sót cái nhân nào', coins: 20 },
  speed: { name: 'Nhanh tay', desc: 'Xong trước giờ hẹn', coins: 15 },
  wiped: { name: 'Lau sạch bong', desc: 'Không để lại vết bẩn', coins: 15 },
  calm: { name: 'Dịu da', desc: 'Da hết đỏ trước khi khách về', coins: 15 },
};
export const BURST_WORDS = ['BỤP!', 'PHỌT!', 'TÉP!', 'Đã ghê!', 'Trời ơi!', 'Ra rồi!', 'XÌ!', 'Ối giời!'];
export const PHOTO_LINES = ['Trước khi lau. Đừng nhìn lúc đang ăn.', 'Một cú để đời.', 'Nghề chọn người chứ ai.', 'Sạch từ gốc tới ngọn.', 'Ai yếu tim xin lướt qua.', 'Đã cái nư!', 'Nặn là mê, mê là nặn.', 'Tác phẩm hôm nay của tui.'];
export const TIPS = [
  'Mẹo: giữ lực trong khoảng sáng trên thanh lực ở mép màn hình. Bóp lố là toé máu, mất “Hoàn hảo”.',
  'Mẹo: miết hoặc lắc nhẹ ngón tay về phía nốt mụn để bóp mạnh hơn.',
  'Mẹo: nhả ra rồi bóp lại vài nhịp để vắt nốt phần còn sót.',
  'Mẹo: kẹp hai ngón tay hai bên mụn cho cảm giác thật nhất.',
  'Mẹo: lau sạch trước khi bấm Xong để ăn trọn điểm “Lau sạch bong”.',
  'Mẹo: mụn sẩn đỏ chưa chín thì để yên, đụng vào là mất điểm.',
  'Mẹo: mụn bọc cứng đầu? Chườm ấm rồi chích trước khi bóp.',
];

export const todayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fmtMl = (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)).replace('.', ',');
export const fmtInt = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
