// "Thành tích": small, funny goals. Pure data + one checker. Progress is read from the save (nothing extra is tracked
// here), unlocked ids live in save.ach { id: unlockTime } and every unlock pays a few coins once.
//   checkAchievements(game) -> [newly unlocked defs]   (also toasts, persists and emits 'achievement' { id, title, coins })
//   achievementList(save)   -> [{ id, title, desc, coins, cur, goal, done }] for the sheet
import { LESION_ORDER, TOOL_ORDER, todayKey } from './data.js';

const rec = (sv, k) => (sv.book && sv.book.records && sv.book.records[k]) || 0;
/** the daily streak as it stands today (a streak that was not continued yesterday or today is over) */
export function liveStreak(sv, now = new Date()) {
  const d = sv.daily || {}; if (!d.date || !d.streak) return 0;
  const y = new Date(now); y.setDate(y.getDate() - 1);
  return d.date === todayKey(now) || d.date === todayKey(y) ? d.streak : 0;
}

export const ACHIEVEMENTS = [
  { id: 'first', title: 'Phát súng đầu', desc: 'Nặn nốt mụn đầu tiên trong đời', coins: 10, goal: 1, cur: (sv) => rec(sv, 'pops') },
  { id: 'pops50', title: 'Thợ nặn có tâm', desc: 'Nặn 50 nốt mụn', coins: 30, goal: 50, cur: (sv) => rec(sv, 'pops') },
  { id: 'pops250', title: 'Bàn tay vàng làng nặn mụn', desc: 'Nặn 250 nốt mụn', coins: 80, goal: 250, cur: (sv) => rec(sv, 'pops') },
  { id: 'perfect10', title: 'Mát tay nhất xóm', desc: '10 cú nặn “Hoàn hảo!”', coins: 30, goal: 10, cur: (sv) => rec(sv, 'perfect') },
  { id: 'legend', title: 'Huyền thoại sống', desc: 'Một cú nặn “Huyền thoại!”', coins: 25, goal: 1, cur: (sv) => rec(sv, 'legend') },
  { id: 'combo5', title: 'Bốc lửa', desc: 'Chuỗi 5 cú nặn sạch liên tiếp', coins: 25, goal: 5, cur: (sv) => rec(sv, 'combo') },
  { id: 'combo10', title: 'Liên hoàn nặn', desc: 'Chuỗi 10 cú nặn sạch liên tiếp', coins: 60, goal: 10, cur: (sv) => rec(sv, 'combo') },
  { id: 'worm', title: 'Sâu ơi là sâu', desc: 'Kéo ra con sâu bã dài 12 mm', coins: 30, goal: 12, unit: 'mm', cur: (sv) => rec(sv, 'worm') },
  { id: 'erupt', title: 'Núi lửa phun trào', desc: 'Một nốt mụn cho ra 2 ml', coins: 30, goal: 2, unit: 'ml', cur: (sv) => rec(sv, 'erupt') },
  { id: 'jar', title: 'Hũ đầy rồi nha', desc: 'Lấy ra tổng cộng 50 ml', coins: 40, goal: 50, unit: 'ml', cur: (sv) => rec(sv, 'ml') },
  { id: 'threads', title: 'Nhổ cỏ tận gốc', desc: 'Lột 8 sợi bã trong một lượt', coins: 25, goal: 8, cur: (sv) => rec(sv, 'threads') },
  { id: 'gentle', title: 'Bàn tay nhung', desc: 'Tiễn 3 khách mà không ai chảy máu', coins: 30, goal: 3, cur: (sv) => rec(sv, 'gentle') },
  { id: 'stars', title: 'Khách ruột', desc: 'Được 3 sao từ 5 vị khách', coins: 40, goal: 5, cur: (sv) => Object.values(sv.stars || {}).filter(v => v >= 3).length },
  { id: 'boss', title: 'Diệt nhọt chúa', desc: 'Rút được cồi của Nhọt chúa', coins: 60, goal: 1, cur: (sv) => (sv.book.seen.boil || 0) },
  { id: 'book', title: 'Bách khoa toàn mụn', desc: 'Gặp đủ 10 loại trong Sổ tay mụn', coins: 50, goal: LESION_ORDER.length, cur: (sv) => LESION_ORDER.filter(t => sv.book.seen[t]).length },
  { id: 'tools', title: 'Đồ nghề đủ bộ', desc: 'Sở hữu cả 8 dụng cụ', coins: 50, goal: TOOL_ORDER.length, cur: (sv) => TOOL_ORDER.filter(t => sv.owned.tools.includes(t)).length },
  { id: 'daily3', title: 'Chăm như ong', desc: 'Tiếp “Khách hôm nay” 3 ngày liền', coins: 40, goal: 3, cur: (sv) => Math.max(rec(sv, 'streak'), liveStreak(sv)) },
  { id: 'daily7', title: 'Bảy ngày không nghỉ', desc: 'Tiếp “Khách hôm nay” 7 ngày liền', coins: 100, goal: 7, cur: (sv) => Math.max(rec(sv, 'streak'), liveStreak(sv)) },
  { id: 'photo', title: 'Nhiếp ảnh gia da liễu', desc: 'Chụp một tấm bằng Máy ảnh', coins: 10, goal: 1, cur: (sv) => rec(sv, 'photos') },
  { id: 'asmr', title: 'Tai nghe sẵn sàng', desc: 'Nặn 5 nốt trong Chế độ ASMR', coins: 20, goal: 5, cur: (sv) => rec(sv, 'asmr') },
  { id: 'zen', title: 'Thiền sư nặn mụn', desc: 'Nặn 50 nốt trong Zen', coins: 40, goal: 50, cur: (sv) => (sv.zen && sv.zen.pops) || 0 },
];

export function achievementList(save) {
  return ACHIEVEMENTS.map(a => {
    let cur = 0; try { cur = +a.cur(save) || 0; } catch (_) { cur = 0; }
    const done = !!(save.ach && save.ach[a.id]);
    return { id: a.id, title: a.title, desc: a.desc, coins: a.coins, goal: a.goal, unit: a.unit || '', cur: done ? Math.max(cur, a.goal) : Math.min(cur, a.goal), done };
  });
}

export function checkAchievements(game) {
  const save = game.save, out = [];
  if (!save) return out;
  if (!save.ach || typeof save.ach !== 'object') save.ach = {};
  for (const a of ACHIEVEMENTS) {
    if (save.ach[a.id]) continue;
    let cur = 0; try { cur = +a.cur(save) || 0; } catch (_) { continue; }
    if (cur + 1e-6 < a.goal) continue;
    save.ach[a.id] = Date.now(); save.coins += a.coins; out.push(a);
    try { game.bus.emit('achievement', { id: a.id, title: a.title, coins: a.coins }); } catch (_) { /* nobody listening */ }
  }
  // one toast, however many fell at once (an old save catches up on its first pop)
  if (out.length) {
    const sum = out.reduce((n, a) => n + a.coins, 0);
    try { game.hud?.toast(out.length === 1 ? `Thành tích: “${out[0].title}” · +${sum} xu` : `Mở ${out.length} thành tích: “${out[0].title}” và ${out.length - 1} cái nữa · +${sum} xu`, 'ach', out.length === 1 ? 2600 : 3400); } catch (_) { /* the toast is a nicety */ }
  }
  if (out.length) { try { game.persist?.(); } catch (_) { /* storage full */ } }
  return out;
}
