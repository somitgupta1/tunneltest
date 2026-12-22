import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type Browser, type Page } from 'playwright';
import { startShop, type Order, type ShopVariant } from './demo-shop/server.ts';
import { Link } from './link.ts';
import { startProxy, type Moment, type ProxyEvent } from './proxy.ts';
import type { Trace } from './trace.ts';

const PROCESSING_MS = 200;
const MAX_TAPS = 10;

export interface RunResult {
  variant: ShopVariant;
  /** null means the control: same network, no dropout. */
  moment: Moment | null;
  /** Orders in the shop afterwards. The user only ever wants one. */
  orders: number;
  /** Order requests that reached the shop, counted by the proxy. */
  requestsReceived: number;
  taps: number;
  finalMessage: string;
  events: ProxyEvent[];
}

/** Uses installed Edge by default. Set TUNNELTEST_BROWSER to use another channel, such as chrome. */
export function launchBrowser(options: { headless: boolean; slowMo?: number }): Promise<Browser> {
  return chromium.launch({ channel: process.env.TUNNELTEST_BROWSER ?? 'msedge', ...options });
}

/** Someone who wants one chai kit and taps again whenever the page says it failed. */
async function buyOneKit(page: Page, url: string): Promise<{ taps: number; finalMessage: string }> {
  await page.goto(url);
  await page.getByLabel('Name').fill('Asha');
  await page.getByLabel('Address').fill('12 MG Road, Pune');
  const outcome = page.locator('#status[data-state=success], #status[data-state=error]');
  for (let taps = 1; ; taps++) {
    await page.locator('#pay').click();
    await outcome.waitFor();
    const finalMessage = await outcome.innerText();
    const succeeded = (await outcome.getAttribute('data-state')) === 'success';
    if (succeeded || taps === MAX_TAPS) return { taps, finalMessage };
    await sleep(300);
  }
}

/** One purchase in a fresh shop, network and browser profile. */
export async function runOnce(options: {
  browser: Browser;
  trace: Trace;
  variant: ShopVariant;
  moment: Moment | null;
  timeoutMs?: number;
}): Promise<RunResult> {
  const { browser, trace, variant, moment, timeoutMs = 1000 } = options;
  const link = new Link(trace);
  const shop = await startShop({ variant, processingMs: PROCESSING_MS, timeoutMs });
  const proxy = await startProxy({
    targetPort: shop.port,
    link,
    trigger: moment ? { method: 'POST', path: '/api/orders', moment } : undefined,
  });
  const context = await browser.newContext();
  try {
    const { taps, finalMessage } = await buyOneKit(await context.newPage(), proxy.url);
    if (moment && !link.dropoutStarted) throw new Error('The dropout never started, so this run proves nothing');

    // Let delayed requests arrive and finish before counting. The count goes
    // straight to the shop, not through the simulated network.
    await proxy.drain();
    await sleep(PROCESSING_MS + 150);
    const orders = (await (await fetch(`${shop.url}/api/orders`)).json()) as Order[];
    const events = [...proxy.events];
    const requestsReceived = events.filter((event) => event.what === 'server receives POST /api/orders').length;
    if (variant === 'buggy' && requestsReceived !== orders.length) {
      throw new Error(`Proxy delivered ${requestsReceived} order requests but the shop has ${orders.length} orders`);
    }
    return { variant, moment, orders: orders.length, requestsReceived, taps, finalMessage, events };
  } finally {
    await context.close();
    await proxy.close();
    await shop.close();
  }
}
