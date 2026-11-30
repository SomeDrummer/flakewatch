export type AttemptStatus = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';

export interface Attempt {
  status: AttemptStatus;
  durationMs: number;
  error?: string;
}

/** Final outcome of one test in one CI run, derived from its attempts. */
export type Outcome = 'pass' | 'flaky' | 'fail' | 'skip';

export interface TestRecord {
  id: string;
  project: string;
  file: string;
  title: string;
  outcome: Outcome;
  attempts: Attempt[];
}

/** Where and when a CI run happened. `runId` + `attempt` identify it, as in GitHub Actions re-runs. */
export interface RunMeta {
  runId: string;
  attempt: number;
  commit: string;
  branch: string;
  startedAt: string;
}

export interface Run extends RunMeta {
  tests: TestRecord[];
}

/** Separator between describe blocks and the test title. */
export const TITLE_SEPARATOR = ' > ';

/** A test is identified by project, file and full title. Renaming a test starts a new history. */
export function makeTestId(project: string, file: string, title: string): string {
  return `${project}::${file}::${title}`;
}

export function runKey(run: RunMeta): string {
  return `${run.runId}#${run.attempt}`;
}

export function isFailedAttempt(attempt: Attempt): boolean {
  return attempt.status === 'failed' || attempt.status === 'timedOut';
}

/**
 * pass:  the last attempt passed and no attempt failed
 * flaky: the last attempt passed after at least one failed attempt (passed on retry)
 * fail:  the last attempt failed
 * skip:  nothing ran (skipped or interrupted)
 */
export function deriveOutcome(attempts: Attempt[]): Outcome {
  const ran = attempts.filter((a) => a.status !== 'skipped' && a.status !== 'interrupted');
  const last = ran[ran.length - 1];
  if (!last) return 'skip';
  if (last.status !== 'passed') return 'fail';
  return ran.some(isFailedAttempt) ? 'flaky' : 'pass';
}

export function makeRecord(project: string, file: string, title: string, attempts: Attempt[]): TestRecord {
  return { id: makeTestId(project, file, title), project, file, title, outcome: deriveOutcome(attempts), attempts };
}

/** The most relevant error of a record: the one from its last failed attempt. */
export function lastError(record: TestRecord): string | undefined {
  for (let i = record.attempts.length - 1; i >= 0; i--) {
    const attempt = record.attempts[i];
    if (attempt && isFailedAttempt(attempt) && attempt.error) return attempt.error;
  }
  return undefined;
}

export function failedDurationMs(record: TestRecord): number {
  return record.attempts.filter(isFailedAttempt).reduce((sum, attempt) => sum + attempt.durationMs, 0);
}

export function shortSha(commit: string): string {
  return commit.slice(0, 7);
}
