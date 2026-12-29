/** One request at a time. A manual refresh during a request queues a fresh read after it. */
export class SerialPoller {
  private active: Promise<void> | null = null;
  private queued = false;
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;
  private controller?: AbortController;
  constructor(private readonly run: (signal: AbortSignal) => Promise<void>, private readonly delay: () => number, private readonly visible: () => boolean = () => !document.hidden) {}
  start() { if (this.visible()) void this.refresh().catch(() => {}); else this.schedule(); }
  wake() { if (this.visible()) void this.refresh().catch(() => {}); else if (this.timer) clearTimeout(this.timer); }
  refresh(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.queued = true;
    if (this.timer) clearTimeout(this.timer);
    if (!this.active) this.active = (async () => {
      do {
        this.queued = false; this.controller = new AbortController();
        await this.run(this.controller.signal);
      } while (this.queued && !this.stopped);
    })().finally(() => { this.active = null; this.schedule(); });
    return this.active;
  }
  private schedule() {
    if (!this.stopped) this.timer = setTimeout(() => {
      if (this.visible()) void this.refresh().catch(() => {}); else this.schedule();
    }, this.delay());
  }
  stop() { this.stopped = true; this.queued = false; this.controller?.abort(); if (this.timer) clearTimeout(this.timer); }
}
