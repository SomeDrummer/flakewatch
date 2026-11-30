import { detectIncident } from './analyze.ts';
import type { Analysis, InfraIncident } from './analyze.ts';
import type { Config } from './config.ts';
import { lastError, shortSha } from './model.ts';
import type { Run, RunMeta } from './model.ts';
import type { QuarantineManifest } from './policy.ts';
import { errorSignature } from './signature.ts';

export type Verdict = 'new-failure' | 'known-flaky' | 'broken-on-main' | 'quarantined' | 'infra';

export interface TriageItem {
  testId: string;
  title: string;
  file: string;
  verdict: Verdict;
  blocking: boolean;
  reason: string;
  signature: string | null;
}

export interface TriageResult {
  run: RunMeta;
  totalTests: number;
  failures: TriageItem[];
  passedOnRetry: { testId: string; title: string; file: string; knownFlaky: boolean }[];
  incident: InfraIncident | null;
  blocking: number;
}

/**
 * Explains the failures of one CI run (typically a pull request) using the history of main:
 * which ones are likely caused by the change, and which ones the author can safely ignore.
 */
export function triage(run: Run, analysis: Analysis, manifest: QuarantineManifest, config: Config): TriageResult {
  const incident = detectIncident(run, config) ?? null;
  const byId = new Map(analysis.tests.map((test) => [test.id, test]));
  const quarantined = new Set(manifest.entries.map((entry) => entry.testId));

  const failures: TriageItem[] = run.tests
    .filter((record) => record.outcome === 'fail')
    .map((record) => {
      const known = byId.get(record.id);
      const error = lastError(record);
      const base = { testId: record.id, title: record.title, file: record.file, signature: error ? errorSignature(error) : null };

      if (incident) {
        return {
          ...base,
          verdict: 'infra' as const,
          blocking: false,
          reason: `This run looks like an infrastructure incident: ${incident.failedTests} tests failed with the same ${incident.category} error. Re-run it.`,
        };
      }
      if (quarantined.has(record.id)) {
        return { ...base, verdict: 'quarantined' as const, blocking: false, reason: 'Quarantined: it runs, but does not block merges.' };
      }
      if (known && known.pendingFailures > 0) {
        return {
          ...base,
          verdict: 'broken-on-main' as const,
          blocking: false,
          reason: `Also failed in the last ${known.pendingFailures} main run(s): probably broken on main, not by this change. Not confirmed yet.`,
        };
      }
      if (known?.broken) {
        return {
          ...base,
          verdict: 'broken-on-main' as const,
          blocking: false,
          reason: `Already failing on main since ${known.broken.since.slice(0, 10)} (suspect commit ${shortSha(known.broken.suspectCommit)}).`,
        };
      }
      if (known?.classification === 'flaky') {
        const usual = new Set(known.events.map((event) => event.signature).filter((s): s is string => s !== null));
        if (base.signature && usual.size > 0 && !usual.has(base.signature)) {
          return {
            ...base,
            verdict: 'new-failure' as const,
            blocking: true,
            reason: 'Known flaky, but this error is not one of its usual failures. Treat it as real.',
          };
        }
        return {
          ...base,
          verdict: 'known-flaky' as const,
          blocking: false,
          reason: `Known flaky: failed intermittently in ${known.flakeEvents} of ${known.observedRuns} recent main runs.`,
        };
      }
      let reason: string;
      if (!known || known.observedRuns === 0) reason = 'New or renamed test with no history on main: check it carefully.';
      else if (known.flakeEvents > 0) {
        reason = `Passes on main in ${known.observedRuns - known.flakeEvents} of ${known.observedRuns} runs; it failed intermittently ${known.flakeEvents} time(s), not enough to call it flaky. Treat this failure as real.`;
      } else reason = `Passed in all ${known.observedRuns} recent main runs, so this change is the likely cause.`;
      return { ...base, verdict: 'new-failure' as const, blocking: true, reason };
    })
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || a.testId.localeCompare(b.testId));

  const passedOnRetry = run.tests
    .filter((record) => record.outcome === 'flaky')
    .map((record) => ({
      testId: record.id,
      title: record.title,
      file: record.file,
      knownFlaky: byId.get(record.id)?.classification === 'flaky',
    }));

  const { tests: _tests, ...meta } = run;
  return {
    run: meta,
    totalTests: run.tests.length,
    failures,
    passedOnRetry,
    incident,
    blocking: failures.filter((failure) => failure.blocking).length,
  };
}
