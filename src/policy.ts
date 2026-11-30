import { readFile, writeFile } from 'node:fs/promises';
import type { Analysis } from './analyze.ts';
import type { Config } from './config.ts';
import { duration } from './report/format.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface QuarantineEntry {
  testId: string;
  owner: string;
  reason: string;
  /** Tracking ticket. A quarantine without a ticket is just a hidden failure. */
  ticket: string | null;
  quarantinedAt: string;
  expiresAt: string;
}

export interface QuarantineManifest {
  version: 1;
  entries: QuarantineEntry[];
}

export type Decision =
  | { action: 'add'; testId: string; entry: QuarantineEntry; minutesLost: number }
  | { action: 'release'; testId: string; entry: QuarantineEntry; cleanRuns: number }
  | { action: 'escalate'; testId: string; entry: QuarantineEntry; daysOverdue: number }
  | { action: 'remove-stale'; testId: string; entry: QuarantineEntry }
  | { action: 'over-budget'; testId: string; minutesLost: number };

export interface PolicyResult {
  /** Tests that were quarantined before this run of the policy. */
  quarantinedBefore: string[];
  decisions: Decision[];
  /** The manifest after applying every decision. Written only on request. */
  next: QuarantineManifest;
  budget: { limit: number; used: number };
}

export const EMPTY_MANIFEST: QuarantineManifest = { version: 1, entries: [] };

/**
 * Quarantine rules:
 * - Only "flaky" tests are added. A broken test is a real failure: quarantining it would hide a bug.
 * - Quarantine is a budget (a share of the suite). When it is full, the most expensive tests win
 *   and the rest are reported, because the answer is fixing tests, not hiding more of them.
 * - Every entry expires. An expired entry is escalated to its owner, not silently renewed.
 * - A test is released after a run of clean main builds, and only if the window no longer says "flaky":
 *   a short clean streak is not proof on its own.
 */
export function applyPolicy(analysis: Analysis, manifest: QuarantineManifest, config: Config, now: Date): PolicyResult {
  const byId = new Map(analysis.tests.map((test) => [test.id, test]));
  const decisions: Decision[] = [];
  const kept: QuarantineEntry[] = [];

  for (const entry of manifest.entries) {
    const test = byId.get(entry.testId);
    if (!test) {
      decisions.push({ action: 'remove-stale', testId: entry.testId, entry });
      continue;
    }
    const releasable =
      test.cleanStreak >= config.quarantine.releaseAfterCleanRuns &&
      test.classification !== 'flaky' &&
      test.classification !== 'broken';
    if (releasable) {
      decisions.push({ action: 'release', testId: entry.testId, entry, cleanRuns: test.cleanStreak });
      continue;
    }
    kept.push(entry);
    const overdueDays = (now.getTime() - Date.parse(entry.expiresAt)) / DAY_MS;
    if (overdueDays > 0) {
      decisions.push({ action: 'escalate', testId: entry.testId, entry, daysOverdue: Math.floor(overdueDays) });
    }
  }

  const limit = Math.floor(analysis.suiteSize * config.quarantine.maxShareOfSuite);
  const quarantined = new Set(kept.map((entry) => entry.testId));
  const added: QuarantineEntry[] = [];
  let used = kept.length;

  // analysis.tests is sorted by impact, so the most expensive flaky tests are added first.
  for (const test of analysis.tests) {
    if (test.classification !== 'flaky' || quarantined.has(test.id)) continue;
    if (used >= limit) {
      decisions.push({ action: 'over-budget', testId: test.id, minutesLost: test.minutesLost });
      continue;
    }
    const entry: QuarantineEntry = {
      testId: test.id,
      owner: test.owners[0] ?? 'unowned',
      reason:
        `Flaky in ${test.flakeEvents} of ${test.observedRuns} main runs, ` +
        `${test.redMainBuilds} red main build(s), ${duration(test.minutesLost)} of CI lost.`,
      ticket: null,
      quarantinedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + config.quarantine.ttlDays * DAY_MS).toISOString(),
    };
    added.push(entry);
    used++;
    decisions.push({ action: 'add', testId: test.id, entry, minutesLost: test.minutesLost });
  }

  return {
    quarantinedBefore: manifest.entries.map((entry) => entry.testId),
    decisions,
    next: { version: 1, entries: [...kept, ...added].sort((a, b) => a.testId.localeCompare(b.testId)) },
    budget: { limit, used },
  };
}

export async function loadQuarantine(path: string): Promise<QuarantineManifest> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, entries: [] };
    throw error;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`);
  }
  const manifest = data as Partial<QuarantineManifest> | null;
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.entries)) {
    throw new Error(`${path}: expected { "version": 1, "entries": [...] }`);
  }
  manifest.entries.forEach((entry, index) => {
    if (typeof entry?.testId !== 'string' || typeof entry.expiresAt !== 'string' || Number.isNaN(Date.parse(entry.expiresAt))) {
      throw new Error(`${path}: entries[${index}] needs a "testId" and a valid "expiresAt"`);
    }
  });
  return manifest as QuarantineManifest;
}

export async function saveQuarantine(path: string, manifest: QuarantineManifest): Promise<void> {
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
}
