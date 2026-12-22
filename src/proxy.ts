import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Direction, Link } from './link.ts';
import { RequestTracker, type TrackedRequest } from './request-tracker.ts';

/**
 * Where the dropout lands relative to the request being tested:
 * - `before-send`: as the request leaves the phone
 * - `in-flight`: as soon as the server has the whole request
 * - `before-reply`: when the server answers, before the phone hears it
 */
export const MOMENTS = ['before-send', 'in-flight', 'before-reply'] as const;
export type Moment = (typeof MOMENTS)[number];

export interface DropoutTrigger extends TrackedRequest {
  moment: Moment;
}

export interface ProxyEvent {
  atMs: number;
  connection: number;
  what: string;
}

export interface NetworkProxy {
  url: string;
  events: ProxyEvent[];
  /** Resolves when nothing is waiting to cross the simulated network. */
  drain(): Promise<void>;
  close(): Promise<void>;
}

/** One direction of one connection. Keeps bytes in order and applies the link. */
class Lane {
  #sent: Promise<void> = Promise.resolve();
  #arrived: Promise<void> = Promise.resolve();
  readonly #link: Link;
  readonly #direction: Direction;
  readonly #work: Set<Promise<void>>;

  constructor(link: Link, direction: Direction, work: Set<Promise<void>>) {
    this.#link = link;
    this.#direction = direction;
    this.#work = work;
  }

  push(bytes: number, onArrival: () => void): void {
    const sent = this.#sent.then(() => this.#link.transmit(this.#direction, bytes));
    const crossed = sent.then(() => this.#link.propagate());
    const arrived = Promise.all([this.#arrived, crossed]).then(onArrival);
    this.#sent = sent;
    this.#arrived = arrived;
    this.#work.add(arrived);
    void arrived.finally(() => this.#work.delete(arrived));
  }
}

/**
 * A TCP proxy that puts a simulated mobile connection between browser and app.
 *
 * A dropout stalls traffic and never resets it, because that is what losing
 * signal does: neither side is told. Two consequences are modelled explicitly:
 * - Data given to an open connection still arrives after the dropout, even if
 *   the browser has given up on it, because the phone's OS keeps resending.
 * - A connection first attempted during a dropout does not exist yet. If the
 *   browser gives up on it before the signal returns, the server never sees it.
 *
 * Data is buffered without a limit, which is fine for test-sized pages.
 */
export async function startProxy(options: {
  targetPort: number;
  link: Link;
  trigger?: DropoutTrigger;
}): Promise<NetworkProxy> {
  const { targetPort, link, trigger } = options;
  const startedAt = performance.now();
  const events: ProxyEvent[] = [];
  const work = new Set<Promise<void>>();
  const sockets = new Set<Socket>();
  let connections = 0;

  function keep(socket: Socket): void {
    socket.setNoDelay(true);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {}); // 'close' always follows and is handled.
  }

  async function handle(client: Socket): Promise<void> {
    const connection = ++connections;
    const log = (what: string) => events.push({ atMs: Math.round(performance.now() - startedAt), connection, what });
    const isTarget = (request?: TrackedRequest) =>
      request !== undefined && request.method === trigger?.method && request.path === trigger.path;
    const dropAt = (moment: Moment) => {
      if (trigger?.moment === moment && link.startDropout()) log(`DROPOUT STARTS (${moment})`);
    };

    // The browser's socket opens instantly because the proxy is local, so hold
    // its data until the simulated handshake is done.
    const early: Buffer[] = [];
    let clientDone = false;
    let onData = (chunk: Buffer) => void early.push(chunk);
    let onDone = () => {};
    const finish = () => {
      if (clientDone) return;
      clientDone = true;
      onDone();
    };
    client.on('data', (chunk: Buffer) => onData(chunk));
    client.on('end', finish);
    client.on('close', finish);

    await link.whenConnected().then(({ rttMs }) => sleep(rttMs));
    await link.whenConnected();
    if (clientDone) {
      if (early.length > 0) log('browser gave up before the connection opened; request never sent');
      client.destroy();
      return;
    }

    const upstream = connect({ port: targetPort, host: '127.0.0.1', allowHalfOpen: true });
    keep(upstream);
    const up = new Lane(link, 'up', work);
    const down = new Lane(link, 'down', work);
    const tracker = new RequestTracker();
    let awaitingReply: TrackedRequest | undefined; // the server has not answered
    let unanswered: TrackedRequest | undefined; // the browser has not heard an answer

    onData = (chunk) => {
      const { started, completed } = tracker.feed(chunk);
      if (started) {
        unanswered = started;
        log(`browser sends ${started.method} ${started.path}`);
      }
      if (isTarget(started)) dropAt('before-send');
      up.push(chunk.length, () => {
        if (upstream.writable) upstream.write(chunk);
        if (!completed) return;
        log(`server receives ${completed.method} ${completed.path}`);
        awaitingReply = completed;
        if (isTarget(completed)) dropAt('in-flight');
      });
    };
    onDone = () => {
      if (unanswered) log(`browser gives up on ${unanswered.method} ${unanswered.path}`);
      up.push(0, () => upstream.end());
    };
    early.forEach((chunk) => onData(chunk));

    upstream.on('data', (chunk: Buffer) => {
      const request = awaitingReply;
      awaitingReply = undefined;
      if (request) log(`server replies to ${request.method} ${request.path}`);
      if (isTarget(request)) dropAt('before-reply');
      down.push(chunk.length, () => {
        if (client.writable) client.write(chunk);
        if (!request) return;
        log(clientDone ? 'reply arrives too late; browser already gave up' : 'browser receives the reply');
        unanswered = undefined;
      });
    });
    upstream.on('close', () => down.push(0, () => client.end()));
  }

  const server = createServer({ allowHalfOpen: true }, (client) => {
    keep(client);
    const task = handle(client);
    work.add(task);
    void task.finally(() => work.delete(task));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    events,
    async drain() {
      while (work.size > 0) await Promise.all(work);
    },
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      sockets.forEach((socket) => socket.destroy());
      await closed;
    },
  };
}
