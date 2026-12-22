/**
 * Stage 1 question: can we trigger the double-order bug on demand, without
 * false alarms? Usage: npm run experiment -- [runs per condition] [parallel runs]
 *
 * Pass mark, fixed before the first run:
 * - buggy shop, each dropout moment: duplicates in at least 95% of runs
 * - every other condition: exactly one order in every run
 * - no run may crash
 *
 * Added after the first full run, to make the test stricter:
 * - fixed shop, each dropout moment: repeat requests must really reach the shop
 *   in at least 95% of runs, or its clean result would prove nothing
 * - buggy shop: the proxy and the shop must agree on the number of orders
 */
import { mkdir, writeFile } from 'node:fs/promises';
import type { ShopVariant } from './demo-shop/server.ts';
import { MOMENTS, type Moment } from './proxy.ts';
import { launchBrowser, runOnce, type RunResult } from './run.ts';
import { loadTrace } from './trace.ts';

const runs = Number(process.argv[2] ?? 20);
const parallel = Number(process.argv[3] ?? 6);
if (!(Number.isInteger(runs) && runs > 0 && Number.isInteger(parallel) && parallel > 0)) {
  throw new Error('Both arguments must be positive whole numbers');
}

const trace = await loadTrace(new URL('../traces/synthetic-tunnel.json', import.meta.url));
const conditions = (['buggy', 'fixed'] as ShopVariant[]).flatMap((variant) =>
  ([null, ...MOMENTS] as (Moment | null)[]).map((moment) => ({
    variant,
    moment,
    shouldDuplicate: variant === 'buggy' && moment !== null,
    results: [] as RunResult[],
    errors: [] as string[],
  })),
);

// Interleave conditions so a slow patch on this computer affects them all.
const queue = Array.from({ length: runs }, () => conditions).flat();
const startedAt = performance.now();
const browser = await launchBrowser({ headless: true });
const browserVersion = browser.version();

async function worker(): Promise<void> {
  for (let condition = queue.shift(); condition; condition = queue.shift()) {
    try {
      condition.results.push(await runOnce({ browser, trace, ...condition }));
    } catch (error) {
      condition.errors.push(String(error));
    }
  }
}
try {
  await Promise.all(Array.from({ length: parallel }, worker));
} finally {
  await browser.close();
}

const summary = conditions.map(({ variant, moment, shouldDuplicate, results, errors }) => {
  const count = (test: (result: RunResult) => boolean) => results.filter(test).length;
  const duplicated = count((r) => r.orders > 1);
  const exactlyOne = count((r) => r.orders === 1);
  const repeated = count((r) => r.requestsReceived > 1);
  const passed =
    errors.length === 0 &&
    (shouldDuplicate ? duplicated / runs >= 0.95 : exactlyOne === runs) &&
    (moment === null || repeated / runs >= 0.95);
  const orderCounts = Object.fromEntries(
    [...new Set(results.map((r) => r.orders))].sort((a, b) => a - b).map((n) => [n, count((r) => r.orders === n)]),
  );
  return { variant, moment: moment ?? 'no dropout', runs, repeated, duplicated, crashed: errors.length, orderCounts, passed };
});

console.table(summary.map((row) => ({ ...row, orderCounts: JSON.stringify(row.orderCounts) })));
const passed = summary.every((row) => row.passed);
const seconds = Math.round((performance.now() - startedAt) / 1000);
console.log(`${passed ? 'PASS' : 'FAIL'}: ${runs * conditions.length} runs in ${seconds}s`);

await mkdir(new URL('../results/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../results/stage1.json', import.meta.url),
  JSON.stringify(
    {
      finishedAt: new Date().toISOString(),
      trace: { name: trace.name, synthetic: trace.synthetic },
      browser: `${process.env.TUNNELTEST_BROWSER ?? 'msedge'} ${browserVersion}`,
      passed,
      summary,
      errors: conditions.flatMap((c) => c.errors),
      examples: conditions.map((c) => c.results[0]).filter(Boolean),
    },
    null,
    2,
  ) + '\n',
);
process.exitCode = passed ? 0 : 1;
