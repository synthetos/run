export class FakeOscillator {
  type = 'sine';
  readonly frequency = { value: 440 };
  started = false;
  stopped = false;
  connect(): void {}
  disconnect(): void {}
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}
