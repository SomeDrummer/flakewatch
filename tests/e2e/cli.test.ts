import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import type { ManifestEntry } from '../../src/ingest/index.ts';
import { tempDir } from '../helpers.ts';

const END = '2026-11-30T20:00:00Z';

function cli(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, ['src/cli.ts', ...args], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', ...env },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('the command line, on a simulated history', () => {
  let dir = '';
  let history = '';
  let runs: ManifestEntry[] = [];

  before(async () => {
    dir = await tempDir();
    history = join(dir, 'history.ndjson');
    assert.equal(cli(['simulate', '--out-dir', dir, '--seed', '5', '--end', END]).code, 0);
    runs = JSON.parse(await readFile(join(dir, 'runs.json'), 'utf8')) as ManifestEntry[];
  });

  test('ingest is idempotent: re-ingesting the same runs adds nothing', () => {
    const first = cli(['ingest', '--manifest', join(dir, 'runs.json'), '--history', history]);
    assert.equal(first.code, 0, first.stderr);
    assert.match(first.stdout, new RegExp(`Ingested ${runs.length} run\\(s\\)`));
    const second = cli(['ingest', '--manifest', join(dir, 'runs.json'), '--history', history]);
    assert.match(second.stdout, new RegExp(`Ingested 0 run\\(s\\).*${runs.length} already present`));
  });

  test('analyze writes the report, the JSON, the Slack payload and the proposed quarantine', async () => {
    const summary = join(dir, 'step-summary.md');
    const out = join(dir, 'report');
    const result = cli(
      ['analyze', '--history', history, '--quarantine', join(dir, 'quarantine.json'), '--codeowners', join(dir, 'CODEOWNERS'), '--now', END, '--out-dir', out],
      { GITHUB_STEP_SUMMARY: summary },
    );
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /flaky, \d+ suspected, 1 broken on main/);
    const report = await readFile(join(out, 'report.md'), 'utf8');
    assert.ok(report.startsWith('# Flaky test report'));
    assert.equal(await readFile(summary, 'utf8'), report, 'the report also goes to the GitHub job summary');
    const json = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    assert.ok(Array.isArray(json.analysis.tests) && Array.isArray(json.policy.decisions));
    assert.ok(JSON.parse(await readFile(join(out, 'slack.json'), 'utf8')).blocks.length > 0);
    assert.equal(JSON.parse(await readFile(join(out, 'quarantine.next.json'), 'utf8')).version, 1);
  });

  test('triage exits 1 when a pull request breaks tests, and 0 when its failures are known issues', () => {
    const triageRun = (entry: ManifestEntry) => cli([
      'triage', ...entry.reports.map((r) => join(dir, r.path)), '--project', 'api', '--history', history,
      '--quarantine', join(dir, 'quarantine.json'), '--now', END, '--run-id', entry.runId, '--attempt', String(entry.attempt),
      '--commit', entry.commit, '--branch', entry.branch, '--started-at', entry.startedAt,
    ]);
    const breaking = runs.find((r) => r.branch === 'feature/redesign-search-header');
    assert.ok(breaking);
    const bad = triageRun(breaking);
    assert.equal(bad.code, 1, bad.stderr);
    assert.match(bad.stdout, /failure\(s\) need attention/);

    const latestMain = [...runs].reverse().find((r) => r.branch === 'main');
    assert.ok(latestMain);
    const ok = triageRun(latestMain);
    assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  });

  test('usage and input errors exit with 2 and say what is wrong', () => {
    const unknown = cli(['frobnicate']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /Unknown command "frobnicate"/);

    const missing = cli(['analyze']);
    assert.equal(missing.code, 2);
    assert.match(missing.stderr, /Missing --history/);

    const noMeta = cli(['ingest', join(dir, 'runs.json'), '--history', history]);
    assert.equal(noMeta.code, 2);
    assert.match(noMeta.stderr, /"commit" must be a non-empty string/);
  });
});
