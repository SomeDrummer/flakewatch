/** Writes a simulation to disk as the real report files a CI would produce, plus a run manifest. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ManifestEntry } from './ingest/index.ts';
import { TITLE_SEPARATOR } from './model.ts';
import type { TestRecord } from './model.ts';
import type { Simulation, TestDef } from './simulate.ts';

export async function writeSimulation(sim: Simulation, dir: string): Promise<void> {
  const defs = new Map(sim.tests.map((test) => [test.id, test]));
  const manifest: ManifestEntry[] = [];

  for (const run of sim.runs) {
    const folder = `reports/${run.runId}-${run.attempt}`;
    await mkdir(join(dir, folder), { recursive: true });
    await Promise.all([
      writeFile(join(dir, folder, 'playwright.json'), toPlaywrightJson(run.tests.filter((t) => t.project === 'chromium'), defs)),
      writeFile(join(dir, folder, 'junit.xml'), toJUnit(run.tests.filter((t) => t.project === 'api'), defs)),
    ]);
    manifest.push({
      runId: run.runId,
      attempt: run.attempt,
      commit: run.commit,
      branch: run.branch,
      startedAt: run.startedAt,
      reports: [{ path: `${folder}/playwright.json` }, { path: `${folder}/junit.xml`, project: 'api' }],
    });
  }

  await writeFile(join(dir, 'runs.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(join(dir, 'quarantine.json'), JSON.stringify(sim.quarantine, null, 2) + '\n');
  await writeFile(join(dir, 'CODEOWNERS'), sim.codeowners);
  await writeFile(join(dir, 'ground-truth.json'), JSON.stringify(sim.truth, null, 2) + '\n');
}

function definition(defs: Map<string, TestDef>, record: TestRecord): TestDef {
  const def = defs.get(record.id);
  if (!def) throw new Error(`Unknown simulated test ${record.id}`);
  return def;
}

type Entry = { def: TestDef; record: TestRecord };

/** The shape of Playwright's JSON reporter: file suites, describe suites, specs, tests, results. */
export function toPlaywrightJson(records: TestRecord[], defs: Map<string, TestDef>): string {
  const files = new Map<string, Map<string, Entry[]>>();
  for (const record of records) {
    const def = definition(defs, record);
    const describes = files.get(def.file) ?? new Map<string, Entry[]>();
    const specs = describes.get(def.describe) ?? [];
    specs.push({ def, record });
    describes.set(def.describe, specs);
    files.set(def.file, describes);
  }

  const status = (record: TestRecord) =>
    record.outcome === 'pass' ? 'expected' : record.outcome === 'flaky' ? 'flaky' : record.outcome === 'skip' ? 'skipped' : 'unexpected';

  const suites = [...files].map(([file, describes]) => ({
    title: file,
    file,
    line: 0,
    column: 0,
    specs: [],
    suites: [...describes].map(([describe, specs]) => ({
      title: describe,
      file,
      line: 3,
      column: 6,
      specs: specs.map(({ def, record }, index) => ({
        title: def.title,
        ok: record.outcome !== 'fail',
        tags: [],
        file,
        line: 5 + index * 12,
        column: 7,
        tests: [
          {
            timeout: 30000,
            annotations: [],
            expectedStatus: 'passed',
            projectId: 'chromium',
            projectName: 'chromium',
            results: record.attempts.map((attempt, retry) => ({
              workerIndex: retry,
              status: attempt.status,
              duration: attempt.durationMs,
              retry,
              errors: attempt.error ? [{ message: attempt.error }] : [],
              ...(attempt.error ? { error: { message: attempt.error } } : {}),
            })),
            status: status(record),
          },
        ],
      })),
    })),
  }));

  return JSON.stringify({ config: { version: '1.65.1', projects: [{ name: 'chromium', retries: 1 }] }, suites, errors: [] }, null, 1);
}

function xmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
}

function cdata(value: string): string {
  return `<![CDATA[${value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}

/** JUnit XML with Surefire-style retries, as an API test runner would write it. */
export function toJUnit(records: TestRecord[], defs: Map<string, TestDef>): string {
  const byFile = new Map<string, Entry[]>();
  for (const record of records) {
    const def = definition(defs, record);
    const list = byFile.get(def.file) ?? [];
    list.push({ def, record });
    byFile.set(def.file, list);
  }

  const totalMs = (record: TestRecord) => record.attempts.reduce((sum, a) => sum + a.durationMs, 0);
  const failures = records.filter((r) => r.outcome === 'fail').length;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="api" tests="${records.length}" failures="${failures}" errors="0" time="${seconds(records.reduce((s, r) => s + totalMs(r), 0))}">`,
  ];

  for (const [file, entries] of byFile) {
    const suiteFailures = entries.filter((e) => e.record.outcome === 'fail').length;
    const suiteTime = seconds(entries.reduce((s, e) => s + totalMs(e.record), 0));
    lines.push(`  <testsuite name="${xmlAttr(file)}" file="${xmlAttr(file)}" tests="${entries.length}" failures="${suiteFailures}" errors="0" skipped="0" time="${suiteTime}">`);
    for (const { def, record } of entries) {
      const name = `${def.describe}${TITLE_SEPARATOR}${def.title}`;
      const open = `    <testcase classname="${xmlAttr(def.describe)}" name="${xmlAttr(name)}" file="${xmlAttr(file)}"`;
      const element = (tag: string, error: string, ms: number) =>
        `      <${tag} message="${xmlAttr(error.split('\n')[0] ?? '')}" type="Error" time="${seconds(ms)}">${cdata(error)}</${tag}>`;
      const failedAttempts = record.attempts.filter((a) => a.status !== 'passed');
      const last = record.attempts[record.attempts.length - 1];

      if (record.outcome === 'pass' && last) {
        lines.push(`${open} time="${seconds(last.durationMs)}"/>`);
      } else if (record.outcome === 'flaky' && last) {
        lines.push(`${open} time="${seconds(last.durationMs)}">`);
        for (const attempt of failedAttempts) lines.push(element('flakyFailure', attempt.error ?? 'failed', attempt.durationMs));
        lines.push('    </testcase>');
      } else {
        lines.push(`${open} time="${seconds(totalMs(record))}">`);
        failedAttempts.forEach((attempt, index) => {
          lines.push(element(index === 0 ? 'failure' : 'rerunFailure', attempt.error ?? 'failed', attempt.durationMs));
        });
        lines.push('    </testcase>');
      }
    }
    lines.push('  </testsuite>');
  }
  lines.push('</testsuites>', '');
  return lines.join('\n');
}
