import { setTimeout as sleep } from 'node:timers/promises';
import type { ConnectedSegment, Trace } from './trace.ts';

export type Direction = 'up' | 'down';

/**
 * The simulated mobile connection, shared by every TCP connection in a run.
 *
 * The trace is held in the good conditions just before its first dropout until
 * `startDropout()` is called. From then on it plays in real time. That is trace
 * alignment: the dropout keeps its recorded length and aftermath, but its start
 * is moved to a moment we choose.
 */
export class Link {
  readonly #before: ConnectedSegment;
  readonly #fromDropout: Trace['segments'];
  readonly #lineFreeAt: Record<Direction, number> = { up: 0, down: 0 };
  #dropoutStartedAt: number | undefined;

  constructor(trace: Trace) {
    const dropout = trace.segments.findIndex((segment) => !segment.connected);
    const before = trace.segments[dropout - 1];
    if (!before?.connected || !trace.segments.at(-1)?.connected) {
      throw new Error('Trace needs a dropout with a connected segment before it and at the end');
    }
    this.#before = before;
    this.#fromDropout = trace.segments.slice(dropout);
  }

  get dropoutStarted(): boolean {
    return this.#dropoutStartedAt !== undefined;
  }

  /** Starts the dropout. Returns false if it had already started. */
  startDropout(): boolean {
    if (this.dropoutStarted) return false;
    this.#dropoutStartedAt = performance.now();
    return true;
  }

  /** Current segment and how long it has left. The last segment never ends. */
  #current() {
    if (this.#dropoutStartedAt === undefined) return { segment: this.#before, remainingMs: Infinity };
    let elapsed = performance.now() - this.#dropoutStartedAt;
    for (const segment of this.#fromDropout) {
      if (elapsed < segment.durationMs) return { segment, remainingMs: segment.durationMs - elapsed };
      elapsed -= segment.durationMs;
    }
    return { segment: this.#fromDropout.at(-1)!, remainingMs: Infinity };
  }

  /** Waits out any dropout, then returns the conditions at that moment. */
  async whenConnected(): Promise<ConnectedSegment> {
    for (;;) {
      const { segment, remainingMs } = this.#current();
      if (segment.connected) return segment;
      await sleep(Math.ceil(remainingMs));
    }
  }

  /** Sends bytes over the shared line. Resolves when the last one has left. */
  async transmit(direction: Direction, bytes: number): Promise<void> {
    const conditions = await this.whenConnected();
    const kbps = direction === 'up' ? conditions.upKbps : conditions.downKbps;
    const startAt = Math.max(performance.now(), this.#lineFreeAt[direction]);
    const doneAt = startAt + (bytes * 8) / kbps;
    this.#lineFreeAt[direction] = doneAt;
    await sleep(Math.max(0, doneAt - performance.now()));
  }

  /** Time for data to cross the network. A dropout on the way delays arrival. */
  async propagate(): Promise<void> {
    const { rttMs } = await this.whenConnected();
    await sleep(rttMs / 2);
    await this.whenConnected();
  }
}
