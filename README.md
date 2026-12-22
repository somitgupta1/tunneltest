# TunnelTest

Finds bugs that web apps only show on real, unreliable mobile networks.

You tap "Place order" as your train enters a tunnel. The order goes through, but
the reply never reaches you. The page says it failed, so you tap again. How many
orders did you just make?

**Status: stage 1 of 7, proof of concept.** The network trace is made up, and the
only app tested is the demo shop in this repo.

## Stage 1 result

One intended purchase per run, with a 3 second dropout placed at a chosen moment.
20 runs per row, 160 in total, in headless Edge on Windows.

| Shop | Dropout starts | Runs with duplicate orders |
|---|---|---|
| Buggy | never | 0 / 20 |
| Buggy | as the request leaves | 20 / 20 |
| Buggy | once the server has the request | 20 / 20 |
| Buggy | before the reply gets back | 20 / 20 |
| Fixed | never | 0 / 20 |
| Fixed | any of the three moments | 0 / 60 |

The buggy shop made 2 or 3 orders each time. In all 60 fixed-shop dropout runs,
repeat requests did reach the server and still produced exactly one order.
Raw output: [results/stage1.json](results/stage1.json).

## Run it

Needs Node 24+ and Microsoft Edge. For Chrome, set `TUNNELTEST_BROWSER=chrome`.

    npm install
    npm run demo                   # watch the bug happen
    npm run demo -- fixed          # same dropout, fixed shop
    npm run experiment             # the table above, about a minute
    npm test
    npm run typecheck

## How it works

    browser (Playwright) -> network proxy -> demo shop
                                 ^
                       trace + chosen moment

- `src/link.ts` plays a network trace: delay, bandwidth and dropouts. It holds the
  trace just before the dropout until told to start. This is *trace alignment*.
- `src/proxy.ts` applies that to real TCP connections and watches for the target
  request, so the app under test needs no changes.
- `src/run.ts` acts as a user who taps again whenever the page reports a failure,
  then counts the orders.
- `src/demo-shop/` is the same shop twice. The fixed one sends an idempotency key
  that stays the same across retries, and the server makes one order per key.

A dropout stalls traffic instead of resetting it, because losing signal tells
neither side anything. So a request the browser has given up on can still arrive
once the signal returns.

## Limits

- The page gives up after 1 second and the dropout lasts 3, to keep runs short.
  Real apps usually wait longer, so they need a longer dropout to show this bug.
- After a dropout, waiting data moves at once. Real TCP backs off and may take
  longer to resume.
- Packet loss is not modelled separately, only its effects: delay and stalls.
- The proxy reads plain HTTP/1.1, not HTTPS or HTTP/2.
- Duplicates are counted using the demo shop's own order list. General detectors
  come in stage 4.
