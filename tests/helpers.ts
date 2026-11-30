import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRecord } from '../src/model.ts';
import type { Attempt, Run, TestRecord } from '../src/model.ts';

export const HOUR_MS = 60 * 60 * 1000;
export const START = Date.parse('2026-11-01T00:00:00Z');

export const ASSERTION_ERROR = 'Error: expect(received).toBe(expected)\n\nExpected: 3\nReceived: 2';
export const NETWORK_ERROR = 'Error: connect ECONNREFUSED 10.0.3.12:5432';

/**
 * One character per run:
 *   P pass   F fail   R failed, then passed on retry   S skipped   . did not run
 */
export type Timeline = string;

export function record(name: string, outcome: string, error = ASSERTION_ERROR, durationMs = 1000): TestRecord | null {
  let attempts: Attempt[];
  switch (outcome) {
    case 'P':
      attempts = [{ status: 'passed', durationMs }];
      break;
    case 'F':
      attempts = [{ status: 'failed', durationMs, error }];
      break;
    case 'R':
      attempts = [{ status: 'failed', durationMs, error }, { status: 'passed', durationMs }];
      break;
    case 'S':
      attempts = [{ status: 'skipped', durationMs: 0 }];
      break;
    case '.':
      return null;
    default:
      throw new Error(`Unknown outcome "${outcome}"`);
  }
  return makeRecord('e2e', `tests/${name}.spec.ts`, name, attempts);
}

export function idOf(name: string): string {
  return `e2e::tests/${name}.spec.ts::${name}`;
}

export interface TimelineOptions {
  branch?: string;
  /** Hours between runs. */
  every?: number;
  start?: number;
  errors?: Record<string, string>;
  runIdPrefix?: string;
}

/** Builds one run per column of the timelines, on main by default, one hour apart. */
export function timelines(spec: Record<string, Timeline>, options: TimelineOptions = {}): Run[] {
  const length = Math.max(...Object.values(spec).map((t) => t.length));
  const runs: Run[] = [];
  for (let i = 0; i < length; i++) {
    const tests = Object.entries(spec)
      .map(([name, timeline]) => record(name, timeline[i] ?? '.', options.errors?.[name]))
      .filter((r): r is TestRecord => r !== null);
    runs.push({
      runId: `${options.runIdPrefix ?? 'run'}-${i}`,
      attempt: 1,
      commit: `c${i}`,
      branch: options.branch ?? 'main',
      startedAt: new Date((options.start ?? START) + i * (options.every ?? 1) * HOUR_MS).toISOString(),
      tests,
    });
  }
  return runs;
}

/** A moment safely after every run built by `timelines`. */
export function after(runs: Run[]): Date {
  return new Date(Math.max(...runs.map((r) => Date.parse(r.startedAt))) + HOUR_MS);
}

export function passes(n: number): string {
  return 'P'.repeat(n);
}

export async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'flakewatch-'));
}
