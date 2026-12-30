// Tiny event bus. Game events: 'pressure', 'burst', 'extrude', 'drain', 'wipe', 'lance', 'leak', 'lens'.
export class Bus {
  constructor() { this.map = new Map(); }
  on(type, fn) {
    if (!this.map.has(type)) this.map.set(type, []);
    this.map.get(type).push(fn);
    return () => this.off(type, fn);
  }
  off(type, fn) {
    const a = this.map.get(type);
    if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }
  }
  emit(type, data) {
    const a = this.map.get(type);
    if (a) for (const fn of a.slice()) fn(data);
  }
}
export const bus = new Bus();
