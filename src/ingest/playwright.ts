import { TITLE_SEPARATOR, makeRecord } from '../model.ts';
import type { Attempt, AttemptStatus, TestRecord } from '../model.ts';

interface PwError {
  message?: string;
}

interface PwResult {
  status?: string;
  duration?: number;
  retry?: number;
  error?: PwError;
  errors?: PwError[];
}

interface PwTest {
  projectName?: string;
  results?: PwResult[];
}

interface PwSpec {
  title: string;
  file?: string;
  tests?: PwTest[];
}

interface PwSuite {
  title: string;
  file?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}

const KNOWN_STATUSES: ReadonlySet<string> = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted']);

/** Parses the output of Playwright's JSON reporter (`--reporter=json`). */
export function parsePlaywrightJson(json: string, fallbackProject = 'default'): TestRecord[] {
  let report: unknown;
  try {
    report = JSON.parse(json);
  } catch (error) {
    throw new Error(`Not valid JSON: ${(error as Error).message}`);
  }
  if (!isObject(report) || !Array.isArray(report['suites'])) {
    throw new Error('Not a Playwright JSON report: missing "suites"');
  }

  const records: TestRecord[] = [];
  // Top-level suites are files; nested suites are describe blocks.
  for (const fileSuite of report['suites'] as PwSuite[]) {
    walk(fileSuite, [], fileSuite.file ?? fileSuite.title, fallbackProject, records);
  }
  return records;
}

function walk(suite: PwSuite, describePath: string[], file: string, fallbackProject: string, out: TestRecord[]): void {
  for (const spec of suite.specs ?? []) {
    const title = [...describePath, spec.title].join(TITLE_SEPARATOR);
    for (const test of spec.tests ?? []) {
      const results = [...(test.results ?? [])].sort((a, b) => (a.retry ?? 0) - (b.retry ?? 0));
      out.push(makeRecord(test.projectName || fallbackProject, spec.file ?? file, title, results.map(toAttempt)));
    }
  }
  for (const child of suite.suites ?? []) {
    walk(child, [...describePath, child.title], child.file ?? file, fallbackProject, out);
  }
}

function toAttempt(result: PwResult): Attempt {
  const status = (KNOWN_STATUSES.has(result.status ?? '') ? result.status : 'failed') as AttemptStatus;
  const message = result.error?.message ?? result.errors?.find((error) => error.message)?.message;
  const attempt: Attempt = { status, durationMs: Math.round(result.duration ?? 0) };
  if (message) attempt.error = message;
  return attempt;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
