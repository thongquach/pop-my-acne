// First-run tutorial: non-blocking coach marks with an animated hand. It only watches bus events and tells
// the HUD what to show; the player can ignore it or skip it at any time.
//   teaches: press & hold -> milk (release, re-squeeze) -> knead for more force -> two-finger pinch -> switch tool -> wipe -> switch back
//   Steps are gated on what the player achieved (the lesion is cleared), never on a timer, and the coach hand
//   moves to whichever lesion the player actually grabs.
export class Tutorial {
  constructor(game) {
    this.game = game; this.i = -1; this.active = false; this.wiped = 0; this.t = 0;
    const on = (type, fn) => game.bus.on(type, (e) => { if (this.active) fn(e || {}); });
    on('burst', (e) => {
      if (e.soft || e.plop || e.climax) return;
      if (this.id === 'hold') this.go('pump', e.lesion);
      else if (this.id === 'knead' || this.id === 'pinch') this.show({ text: 'Bật rồi! Nhả ra, bóp lại, vắt cho sạch.', gesture: 'pump', lesion: e.lesion });
    });
    on('cleared', () => {
      if (this.id === 'hold' || this.id === 'pump') this.go('knead');
      else if (this.id === 'knead') this.go('pinch');
      else if (this.id === 'pinch') this.go('pick');
      else if (this.id === 'last') this.finish();
    });
    // the coach follows the player: whichever squeezable lesion is grabbed becomes the one the hand points at
    on('grab', (e) => {
      const st = this.game.hud.coachState, l = e.lesion;
      if (st && st.lesion && l && l !== st.lesion && !l.cleared && (e.tool === 'squeeze' || !e.tool)) { st.lesion = l; this.game.hud.placeHand(); }
    });
    on('pinch', () => { if (this.id === 'pinch') { this.pinched = true; this.show({ text: 'Chuẩn! Bóp hai ngón lại gần nhau, từ từ.', gesture: 'pinch' }); } });
    on('toolChange', (e) => {
      if (this.id === 'pick' && e.id === 'wipe') this.go('swipe');
      else if (this.id === 'back' && e.id === 'fingers') this.go('last');
    });
    on('wipe', (e) => { if (this.id === 'swipe') { this.wiped += (e.removed || 0) + 0.02; if (this.wiped >= 5) this.go('back'); } });
  }
  get id() { return this.active ? this.order[this.i] : null; }
  start(resumed) {
    this.order = ['hold', 'pump', 'knead', 'pinch', 'pick', 'swipe', 'back', 'last'];
    this.active = true; this.i = -1; this.wiped = 0; this.pinched = false;
    // a client picked up again after a reload: carry on from what is already done, not from the top
    let first = 'hold';
    if (resumed) {
      const g = this.game, n = g.lesions.filter(l => l.cleared).length;
      first = n <= 0 ? 'hold' : n === 1 ? 'knead' : n === 2 ? 'pinch' : g.toolId === 'wipe' ? 'swipe' : 'pick';
    }
    this.go(first);
  }
  stop() { if (!this.active) return; this.active = false; this.game.hud.coach(null); }
  finish() {
    const g = this.game;
    this.stop();
    g.save.tutorial.done = true; g.persist();
    g.hud.toast('Hết bài học! Giờ là phòng khám của bạn.', 'good');
  }
  target() { return this.game.lesions.find(l => !l.cleared && !(l.constructor.tools || []).includes('gel')) || null; }
  go(id, lesion) {
    const g = this.game, touch = matchMedia('(pointer: coarse)').matches;
    this.i = this.order.indexOf(id); this.t = 0;
    const l = lesion && !lesion.cleared ? lesion : this.target();
    if (!l && (id === 'knead' || id === 'pinch' || id === 'last')) return id === 'last' ? this.finish() : this.go('pick');
    // (one short line each: it is read with a thumb already on the screen)
    const steps = {
      hold: { text: 'Nhấn giữ lên nốt mụn cho tới khi nó bật!', gesture: 'hold', lesion: l },
      pump: { text: 'Bật rồi! Nhả ra, bóp lại, vắt cho sạch.', gesture: 'pump', lesion: l },
      knead: { text: touch ? 'Nốt kế: nhấn giữ rồi MIẾT nhẹ ngón tay để bóp mạnh hơn.' : 'Nốt kế: nhấn giữ rồi lắc nhẹ chuột để bóp mạnh hơn.', gesture: 'knead', lesion: l },
      pinch: { text: touch ? 'Giờ kẹp hai ngón hai bên nốt mụn rồi bóp vào nhau. Canh thanh lực bên mép!' : 'Nốt cuối: nhấn giữ, canh lực trong khoảng sáng của thanh lực bên mép.', gesture: touch ? 'pinch' : 'hold', lesion: l },
      pick: { text: 'Bầy hầy ghê! Chọn Bông lau ở dưới.', tool: 'wipe' },
      swipe: { text: 'Vuốt qua lại trên da để lau sạch.', gesture: 'swipe', lesion: g.lesions.find(x => x.cleared) || l },
      back: { text: 'Sạch bong! Chọn lại Tay.', tool: 'fingers' },
      last: { text: 'Nặn nốt phần còn lại, rồi bấm Xong.', gesture: 'hold', lesion: l },
    };
    this.show(steps[id]);
  }
  show(step) { this.game.hud.coach({ ...step, step: this.i + 1, total: this.order.length }); }
  update(dt) {
    if (!this.active) return;
    this.t += dt;
    // never leave the player stuck on a step that no longer applies
    const st = this.game.hud.coachState;
    if (st && st.lesion && st.lesion.cleared && this.id !== 'swipe') { const l = this.target(); if (l) { st.lesion = l; } else if (this.id === 'last') this.finish(); }
    if (this.id === 'swipe' && this.t > 14) this.go('back');
  }
}
