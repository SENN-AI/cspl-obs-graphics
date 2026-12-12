export class Ramp {
  private timer?: ReturnType<typeof setInterval>;

  start(from: number, to: number, duration: number, apply: (value: number) => void) {
    this.cancel();
    if (!Number.isFinite(duration) || duration <= 0 || from === to) {
      apply(to);
      return;
    }
    const start = performance.now();
    this.timer = setInterval(() => {
      const fraction = Math.min(1, (performance.now() - start) / duration);
      if (fraction === 1) this.cancel();
      apply(fraction === 1 ? to : from + (to - from) * fraction);
    }, 20);
  }

  cancel() {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
