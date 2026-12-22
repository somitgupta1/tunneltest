import assert from 'node:assert/strict';
import { it } from 'node:test';
import { RequestTracker } from '../src/request-tracker.ts';

const post = 'POST /api/orders HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nhello';
const expected = { method: 'POST', path: '/api/orders' };

it('sees a request that arrives in one piece', () => {
  assert.deepEqual(new RequestTracker().feed(Buffer.from(post)), { started: expected, completed: expected });
});

it('reports start and completion once each when split at every possible byte', () => {
  for (let split = 1; split < post.length; split++) {
    const tracker = new RequestTracker();
    const results = [tracker.feed(Buffer.from(post.slice(0, split))), tracker.feed(Buffer.from(post.slice(split)))];
    assert.deepEqual(results.flatMap((r) => r.started ?? []), [expected], `start, split ${split}`);
    assert.deepEqual(results.map((r) => r.completed), [undefined, expected], `completion, split ${split}`);
  }
});

it('follows several requests on one connection', () => {
  const tracker = new RequestTracker();
  tracker.feed(Buffer.from(post));
  const next = tracker.feed(Buffer.from('GET /next HTTP/1.1\r\nHost: x\r\n\r\n'));
  assert.deepEqual(next.completed, { method: 'GET', path: '/next' });
});
