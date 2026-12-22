/** Watch one run in a visible browser: npm run demo -- [buggy|fixed] [moment] */
import { MOMENTS, type Moment } from './proxy.ts';
import { launchBrowser, runOnce } from './run.ts';
import { loadTrace } from './trace.ts';

const [variant = 'buggy', moment = 'before-reply'] = process.argv.slice(2);
if ((variant !== 'buggy' && variant !== 'fixed') || !MOMENTS.includes(moment as Moment)) {
  console.error(`Usage: npm run demo -- [buggy|fixed] [${MOMENTS.join('|')}]`);
  process.exit(1);
}

const trace = await loadTrace(new URL('../traces/synthetic-tunnel.json', import.meta.url));
const browser = await launchBrowser({ headless: false, slowMo: 400 });
try {
  const result = await runOnce({ browser, trace, variant, moment: moment as Moment });
  for (const event of result.events) {
    console.log(`${(event.atMs / 1000).toFixed(2).padStart(6)}s  [conn ${event.connection}] ${event.what}`);
  }
  console.log(`\nThe user wanted 1 order, tapped ${result.taps} time(s) and last saw: "${result.finalMessage}"`);
  console.log(`The ${variant} shop created ${result.orders} order(s).${result.orders > 1 ? '  <-- BUG' : ''}`);
} finally {
  await browser.close();
}
