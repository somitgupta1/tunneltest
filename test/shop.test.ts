import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startShop, type Shop } from '../src/demo-shop/server.ts';

const details = JSON.stringify({ name: 'Asha', address: 'Pune' });

function placeOrder(shop: Shop, key?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (key) headers['idempotency-key'] = key;
  return fetch(`${shop.url}/api/orders`, { method: 'POST', headers, body: details });
}
const countOrders = async (shop: Shop) => (await (await fetch(`${shop.url}/api/orders`)).json()).length;

describe('demo shop', () => {
  let buggy: Shop;
  let fixed: Shop;
  before(async () => {
    buggy = await startShop({ variant: 'buggy', processingMs: 50 });
    fixed = await startShop({ variant: 'fixed', processingMs: 50 });
  });
  after(() => Promise.all([buggy.close(), fixed.close()]));

  it('buggy: creates an order for every request', async () => {
    await Promise.all([placeOrder(buggy, 'same'), placeOrder(buggy, 'same')]);
    assert.equal(await countOrders(buggy), 2);
  });

  it('fixed: creates one order per key, even for simultaneous requests', async () => {
    const replies = await Promise.all([placeOrder(fixed, 'a'), placeOrder(fixed, 'a')]);
    replies.push(await placeOrder(fixed, 'a'));
    const ids = await Promise.all(replies.map(async (reply) => (await reply.json()).id));
    assert.deepEqual(ids, [1, 1, 1]);
    assert.equal(await countOrders(fixed), 1);
  });

  it('fixed: still accepts separate purchases, and rejects a missing key', async () => {
    const before = await countOrders(fixed);
    assert.equal((await placeOrder(fixed, 'b')).status, 201);
    assert.equal((await placeOrder(fixed)).status, 400);
    assert.equal(await countOrders(fixed), before + 1);
  });
});
