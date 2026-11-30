import { makeRecord } from '../model.ts';
import type { Attempt, TestRecord } from '../model.ts';
import { childrenNamed, parseXml } from './xml.ts';
import type { XmlElement } from './xml.ts';

/**
 * Parses a JUnit XML report.
 *
 * Retries follow the Maven Surefire convention, which many runners also emit:
 * `<flakyFailure>` / `<flakyError>` inside a passing test are earlier failed attempts, and
 * `<rerunFailure>` / `<rerunError>` inside a failing test are later failed attempts.
 */
export function parseJUnit(xml: string, project: string): TestRecord[] {
  const root = parseXml(xml);
  let suites: XmlElement[];
  if (root.name === 'testsuites') suites = collectSuites(root);
  else if (root.name === 'testsuite') suites = [root, ...collectSuites(root)];
  else throw new Error(`Not a JUnit report: the root element is <${root.name}>`);

  const records: TestRecord[] = [];
  for (const suite of suites) {
    for (const testcase of childrenNamed(suite, 'testcase')) {
      const file =
        testcase.attrs['file'] ?? suite.attrs['file'] ?? testcase.attrs['classname'] ?? suite.attrs['name'] ?? 'unknown';
      const title = testcase.attrs['name'] ?? '(unnamed test)';
      records.push(makeRecord(project, file, title, attemptsOf(testcase)));
    }
  }
  return records;
}

function collectSuites(element: XmlElement): XmlElement[] {
  return childrenNamed(element, 'testsuite').flatMap((suite) => [suite, ...collectSuites(suite)]);
}

function toMs(seconds: string | undefined): number {
  const parsed = Number.parseFloat(seconds ?? '');
  return Number.isFinite(parsed) ? Math.round(parsed * 1000) : 0;
}

function messageOf(element: XmlElement): string {
  return element.text.trim() || element.attrs['message'] || element.attrs['type'] || element.name;
}

function attemptsOf(testcase: XmlElement): Attempt[] {
  const durationMs = toMs(testcase.attrs['time']);
  const failed = (element: XmlElement): Attempt => ({
    status: 'failed',
    durationMs: element.attrs['time'] === undefined ? durationMs : toMs(element.attrs['time']),
    error: messageOf(element),
  });

  if (childrenNamed(testcase, 'skipped').length > 0) return [{ status: 'skipped', durationMs }];

  const failures = childrenNamed(testcase, 'failure', 'error');
  if (failures.length > 0) {
    return [...failures, ...childrenNamed(testcase, 'rerunFailure', 'rerunError')].map(failed);
  }
  return [...childrenNamed(testcase, 'flakyFailure', 'flakyError').map(failed), { status: 'passed', durationMs }];
}
