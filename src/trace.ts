import { readFile } from 'node:fs/promises';

export interface ConnectedSegment {
  durationMs: number;
  connected: true;
  rttMs: number;
  downKbps: number;
  upKbps: number;
}

export interface OfflineSegment {
  durationMs: number;
  connected: false;
}

export type Segment = ConnectedSegment | OfflineSegment;

export interface Trace {
  name: string;
  /** True when the trace was invented rather than recorded on a real network. */
  synthetic: boolean;
  description: string;
  segments: Segment[];
}

const isPositive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function validateTrace(trace: Trace): Trace {
  if (!Array.isArray(trace.segments) || trace.segments.length === 0) {
    throw new Error('Trace has no segments');
  }
  trace.segments.forEach((segment, index) => {
    const valid =
      isPositive(segment.durationMs) &&
      (segment.connected === false ||
        (segment.connected === true &&
          isPositive(segment.rttMs) &&
          isPositive(segment.downKbps) &&
          isPositive(segment.upKbps)));
    if (!valid) throw new Error(`Trace segment ${index} is invalid`);
  });
  return trace;
}

export async function loadTrace(path: string | URL): Promise<Trace> {
  return validateTrace(JSON.parse(await readFile(path, 'utf8')));
}
