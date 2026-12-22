import type { Trace } from '../src/trace.ts';

const good = { connected: true, rttMs: 40, downKbps: 10000, upKbps: 10000 } as const;

export function tunnelTrace(dropoutMs: number): Trace {
  return {
    name: 'test',
    synthetic: true,
    description: '',
    segments: [
      { ...good, durationMs: 1000 },
      { connected: false, durationMs: dropoutMs },
      { ...good, durationMs: 1000 },
    ],
  };
}

export async function timed<T>(action: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await action();
  return { value, ms: performance.now() - start };
}
