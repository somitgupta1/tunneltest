import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, it, type TestContext } from 'node:test';
import { Link } from '../src/link.ts';
import { MOMENTS, startProxy, type Moment } from '../src/proxy.ts';
import { timed, tunnelTrace } from './helpers.ts';

const DROPOUT = 600;

async function setup(t: TestContext, moment?: Moment) {
  const received: string[] = [];
  const app = createServer((request, response) => {
    request.resume().on('end', () => {
      received.push(`${request.method} ${request.url}`);
      response.end(request.url === '/big' ? Buffer.alloc(250_000) : 'ok');
    });
  });
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  const link = new Link(tunnelTrace(DROPOUT));
  const proxy = await startProxy({
    targetPort: (app.address() as AddressInfo).port,
    link,
    trigger: moment && { method: 'POST', path: '/pay', moment },
  });
  t.after(async () => {
    await proxy.close();
    app.closeAllConnections();
    app.close();
  });
  const send = (path: string, method = 'GET') =>
    fetch(proxy.url + path, { method, body: method === 'POST' ? 'x' : undefined }).then((r) => r.arrayBuffer());
  return { received, link, proxy, send };
}

describe('network proxy', { concurrency: true }, () => {
  it('adds the round-trip time and passes data through unchanged', async (t) => {
    const { send } = await setup(t);
    const { value, ms } = await timed(() => send('/'));
    assert.equal(Buffer.from(value).toString(), 'ok');
    assert.ok(ms >= 75, `handshake plus request should take 2 round trips, took ${ms}`);
  });

  it('limits bandwidth', async (t) => {
    const { send } = await setup(t);
    const { value, ms } = await timed(() => send('/big'));
    assert.equal(value.byteLength, 250_000);
    assert.ok(ms >= 195, `250 kB at 10 Mbps needs 200 ms, took ${ms}`);
  });

  for (const moment of MOMENTS) {
    it(`${moment}: delays the reply until the dropout ends`, async (t) => {
      const { send, received } = await setup(t, moment);
      const { ms } = await timed(() => send('/pay', 'POST'));
      assert.ok(ms >= DROPOUT, `took ${ms}`);
      assert.deepEqual(received, ['POST /pay']);
    });
  }

  it('ignores requests that are not the target', async (t) => {
    const { send, link } = await setup(t, 'before-send');
    await send('/other', 'POST');
    await send('/pay', 'GET');
    assert.equal(link.dropoutStarted, false);
  });

  it('delivers data on an open connection even if the browser gives up', async (t) => {
    const { proxy, received } = await setup(t, 'before-send');
    const socket = connect(Number(new URL(proxy.url).port), '127.0.0.1');
    socket.write('GET /warm HTTP/1.1\r\nHost: x\r\n\r\n');
    await new Promise((resolve) => socket.once('data', resolve));
    socket.write('POST /pay HTTP/1.1\r\nHost: x\r\nContent-Length: 1\r\n\r\nx');
    await sleep(100);
    socket.destroy();
    assert.deepEqual(received, ['GET /warm']);
    await proxy.drain();
    await sleep(50);
    assert.deepEqual(received, ['GET /warm', 'POST /pay']);
  });

  it('never delivers a request whose connection was abandoned during the dropout', async (t) => {
    const { proxy, link, received } = await setup(t);
    link.startDropout();
    const socket = connect(Number(new URL(proxy.url).port), '127.0.0.1');
    socket.write('POST /pay HTTP/1.1\r\nHost: x\r\nContent-Length: 1\r\n\r\nx');
    await sleep(100);
    socket.destroy();
    await proxy.drain();
    await sleep(50);
    assert.deepEqual(received, []);
  });
});

it('logs a reply that comes after the browser gave up as too late', async (t) => {
  const { proxy } = await setup(t, 'before-reply');
  const reply = fetch(`${proxy.url}/pay`, { method: 'POST', body: 'x', signal: AbortSignal.timeout(300) });
  await assert.rejects(reply, { name: 'TimeoutError' });
  await proxy.drain();
  const log = proxy.events.map((event) => event.what);
  assert.ok(log.includes('browser gives up on POST /pay'), log.join('\n'));
  assert.ok(log.includes('reply arrives too late; browser already gave up'), log.join('\n'));
  assert.ok(!log.includes('browser receives the reply'), log.join('\n'));
});
