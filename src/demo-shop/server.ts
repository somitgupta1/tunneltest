import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkoutPage } from './page.ts';

export type ShopVariant = 'buggy' | 'fixed';

export interface Order {
  id: number;
  name: string;
  address: string;
}

export interface Shop {
  port: number;
  url: string;
  close(): Promise<void>;
}

export interface ShopOptions {
  variant: ShopVariant;
  port?: number;
  /** Pretend payment time. */
  processingMs?: number;
  /** How long the page waits before telling the user the order failed. */
  timeoutMs?: number;
}

async function readJson(request: IncomingMessage): Promise<{ name: string; address: string }> {
  let body = '';
  for await (const chunk of request) body += chunk;
  return JSON.parse(body);
}

/**
 * A deliberately small shop.
 *
 * - `buggy` creates an order for every POST it receives.
 * - `fixed` creates one order per idempotency key, including when two requests
 *   with the same key are being processed at the same time.
 */
export async function startShop(options: ShopOptions): Promise<Shop> {
  const { variant, port = 0, processingMs = 300, timeoutMs = 3000 } = options;
  const orders: Order[] = [];
  const ordersByKey = new Map<string, Promise<Order>>();

  async function createOrder(details: { name: string; address: string }): Promise<Order> {
    await sleep(processingMs);
    const order = { id: orders.length + 1, ...details };
    orders.push(order);
    return order;
  }

  const server: Server = createServer(async (request, response) => {
    const route = `${request.method} ${request.url}`;
    const sendJson = (status: number, value: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };

    try {
      if (route === 'GET /') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(checkoutPage({ sendIdempotencyKey: variant === 'fixed', timeoutMs }));
      } else if (route === 'GET /api/orders') {
        sendJson(200, orders);
      } else if (route === 'POST /api/orders') {
        const details = await readJson(request);
        if (variant === 'buggy') return sendJson(201, await createOrder(details));

        const key = request.headers['idempotency-key'];
        if (typeof key !== 'string') return sendJson(400, { error: 'idempotency-key is required' });
        // Store the promise, not the result, so a retry that arrives while the
        // first request is still being processed waits for it.
        let pending = ordersByKey.get(key);
        if (!pending) {
          pending = createOrder(details);
          ordersByKey.set(key, pending);
        }
        sendJson(201, await pending);
      } else {
        sendJson(404, { error: 'not found' });
      }
    } catch {
      if (!response.headersSent) sendJson(400, { error: 'bad request' });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actualPort = (server.address() as AddressInfo).port;

  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
