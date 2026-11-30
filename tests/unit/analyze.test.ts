import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { analyze } from '../../src/analyze.ts';
import type { Analysis, TestAnalysis } from '../../src/analyze.ts';
import { DEFAULT_CONFIG, resolveConfig } from '../../src/config.ts';
import { makeRecord } from '../../src/model.ts';
import type { Run } from '../../src/model.ts';
import { parseCodeowners } from '../../src/owners.ts';
import { HOUR_MS, NETWORK_ERROR, START, after, idOf, passes, timelines } from '../helpers.ts';

function run(runs: Run[], config = DEFAULT_CONFIG): Analysis {
  return analyze(runs, config, { now: after(runs) });
}

function testOf(analysis: Analysis, name: string): TestAnalysis {
  const found = analysis.tests.find((t) => t.id === idOf(name));
  assert.ok(found, `no analysis for ${name}`);
  return found;
}

describe('flake evidence', () => {
  test('a failure on main followed by a pass is an intermittent failure that turned main red', () => {
    const t = testOf(run(timelines({ a: `${passes(10)}F${passes(10)}` })), 'a');
    assert.equal(t.flakeEvents, 1);
    assert.equal(t.redMainBuilds, 1);
    assert.equal(t.events[0]?.kind, 'intermittent-failure');
    assert.equal(t.events[0]?.commit, 'c10');
  });

  test('a pass on retry is evidence, but does not turn main red', () => {
    const t = testOf(run(timelines({ a: `${passes(5)}R${passes(8)}R${passes(5)}` })), 'a');
    assert.equal(t.flakeEvents, 2);
    assert.equal(t.redMainBuilds, 0);
    assert.deepEqual(t.events.map((e) => e.kind), ['passed-on-retry', 'passed-on-retry']);
  });

  test('skipped runs and runs where the test did not run are not observations', () => {
    const t = testOf(run(timelines({ a: `${passes(10)}SS..`, b: passes(14) })), 'a');
    assert.equal(t.observedRuns, 10);
  });
});

describe('classification', () => {
  test('flaky needs both enough events and a confidence interval above the threshold', () => {
    const flaky = testOf(run(timelines({ a: `${passes(9)}F`.repeat(6) })), 'a');
    assert.equal(flaky.classification, 'flaky');
    assert.ok(flaky.flakeRateCI.low >= DEFAULT_CONFIG.flaky.minLowerBound);

    // 2 failures in 200 runs: real, but too rare to be sure it is not noise.
    const rare = testOf(run(timelines({ a: `${passes(60)}F${passes(70)}F${passes(68)}` })), 'a');
    assert.equal(rare.classification, 'suspected');
    assert.ok(rare.flakeRateCI.low < DEFAULT_CONFIG.flaky.minLowerBound);
  });

  test('a test that keeps failing is broken, with the commit that started it', () => {
    const t = testOf(run(timelines({ a: `${passes(11)}FFFF` })), 'a');
    assert.equal(t.classification, 'broken');
    assert.deepEqual({ ...t.broken, signature: null }, {
      since: new Date(START + 11 * HOUR_MS).toISOString(),
      suspectCommit: 'c11',
      lastGoodCommit: 'c10',
      failingRuns: 4,
      signature: null,
    });
    assert.ok(t.broken?.signature?.startsWith('Error: expect(received).toBe(expected)'));
    assert.equal(t.flakeEvents, 0, 'a breakage is not flakiness');
  });

  test('a breakage that was fixed is not flakiness', () => {
    const t = testOf(run(timelines({ a: `${passes(5)}FFFFF${passes(10)}` })), 'a');
    assert.equal(t.classification, 'stable');
    assert.equal(t.recoveredBreakages, 1);
    assert.equal(t.flakeEvents, 0);
  });

  test('a short failing streak at the end is pending: suspected, not broken and not flaky yet', () => {
    const t = testOf(run(timelines({ a: `${passes(12)}FF` })), 'a');
    assert.equal(t.classification, 'suspected');
    assert.equal(t.pendingFailures, 2);
    assert.equal(t.flakeEvents, 0);
  });

  test('too few runs means insufficient data, whatever happened', () => {
    assert.equal(testOf(run(timelines({ a: 'PPFPP' })), 'a').classification, 'insufficient-data');
  });

  test('a test that always passes is stable', () => {
    const t = testOf(run(timelines({ a: passes(30) })), 'a');
    assert.equal(t.classification, 'stable');
    assert.equal(t.cleanStreak, 30);
  });
});

describe('what does not count against a test', () => {
  test('failures on pull requests may be the change under review; only retry passes count, as supporting evidence', () => {
    const main = timelines({ a: passes(20) });
    const prs = timelines({ a: 'FFFFRR' }, { branch: 'feature/x', start: START + 100 * HOUR_MS, runIdPrefix: 'pr' });
    const t = testOf(run([...main, ...prs]), 'a');
    assert.equal(t.flakeEvents, 0);
    assert.equal(t.prRetryPasses, 2);
    assert.equal(t.classification, 'suspected');
  });

  test('an infrastructure incident is detected and kept out of the statistics', () => {
    const names = Array.from({ length: 12 }, (_, i) => `t${i}`);
    const spec = Object.fromEntries(names.map((name) => [name, `${passes(10)}F${passes(10)}`]));
    const errors = Object.fromEntries(names.map((name) => [name, NETWORK_ERROR]));
    const analysis = run(timelines(spec, { errors }));

    assert.equal(analysis.incidents.length, 1);
    assert.equal(analysis.incidents[0]?.category, 'network');
    assert.equal(analysis.incidents[0]?.failedTests, 12);
    assert.equal(analysis.runs.excluded, 1);
    assert.equal(testOf(analysis, 't0').flakeEvents, 0);
    assert.equal(testOf(analysis, 't0').classification, 'stable');
  });

  test('a mass of assertion failures is a code change, not an incident', () => {
    const names = Array.from({ length: 12 }, (_, i) => `t${i}`);
    const spec = Object.fromEntries(names.map((name) => [name, `${passes(10)}F${passes(10)}`]));
    assert.equal(run(timelines(spec)).incidents.length, 0);
  });

  test('runs outside the window are ignored', () => {
    const old = timelines({ a: 'F'.repeat(10) }, { start: START - 60 * 24 * HOUR_MS, runIdPrefix: 'old' });
    const recent = timelines({ a: passes(20) });
    assert.equal(testOf(run([...old, ...recent]), 'a').classification, 'stable');
  });
});

describe('impact and hints', () => {
  test('tests are ranked by CI time lost, and red builds cost a full pipeline re-run', () => {
    const analysis = run(timelines({
      retries: `${passes(4)}R`.repeat(6),
      reds: `${passes(9)}F`.repeat(3) + 'P',
    }));
    assert.equal(analysis.tests[0]?.id, idOf('reds'));
    assert.equal(testOf(analysis, 'reds').minutesLost, 3 * DEFAULT_CONFIG.pipelineMinutes + 0.1);
    assert.equal(testOf(analysis, 'retries').minutesLost, 0.1);
  });

  test('flags failures concentrated at an hour of the day, compared with when the test runs', () => {
    // Hourly runs for 6 days (plus one, so the last failure is followed by a pass);
    // "nightly" fails only in the 23:00 run, "random" at varying hours.
    const hours = 6 * 24 + 1;
    let nightly = '';
    let random = '';
    for (let i = 0; i < hours; i++) {
      nightly += i % 24 === 23 ? 'F' : 'P';
      random += i % 23 === 5 ? 'F' : 'P';
    }
    const analysis = run(timelines({ nightly, random }));
    const hint = testOf(analysis, 'nightly').hints.find((h) => h.startsWith('Time-dependent'));
    assert.ok(hint, 'expected a time-of-day hint');
    assert.match(hint, /6 of 6 failures happened between 23:00 and 00:00 UTC/);
    assert.ok(!testOf(analysis, 'random').hints.some((h) => h.startsWith('Time-dependent')));
  });

  test('flags tests that fail in the same runs', () => {
    const pattern = `${passes(4)}R`.repeat(5);
    const analysis = run(timelines({ a: pattern, b: pattern, c: `${passes(2)}R${passes(2)}`.repeat(5) }));
    assert.ok(testOf(analysis, 'a').hints.some((h) => h.includes('Fails in the same runs as "b" (5 times)')));
    assert.ok(testOf(analysis, 'b').hints.some((h) => h.includes('"a"')));
    assert.ok(!testOf(analysis, 'c').hints.some((h) => h.includes('Fails in the same runs')));
  });

  test('assigns owners from CODEOWNERS, using the path prefix of the project', () => {
    const config = resolveConfig({ ownership: { pathPrefixes: { e2e: 'web/' } } });
    const owners = parseCodeowners('/web/tests/ @acme/web');
    const runs = timelines({ a: passes(12) });
    const analysis = analyze(runs, config, { now: after(runs), owners });
    assert.deepEqual(testOf(analysis, 'a').owners, ['@acme/web']);
  });
});

test('summarises the window', () => {
  const runs = [
    ...timelines({ a: `${passes(10)}F${passes(4)}`, b: passes(15) }),
    { runId: 'pr', attempt: 1, commit: 'x', branch: 'feature/y', startedAt: new Date(START + 2 * HOUR_MS).toISOString(),
      tests: [makeRecord('e2e', 'tests/a.spec.ts', 'a', [{ status: 'passed', durationMs: 1 }])] },
  ];
  const analysis = run(runs);
  assert.deepEqual(analysis.runs, { total: 16, main: 15, pullRequest: 1, excluded: 0 });
  assert.equal(analysis.suiteSize, 2);
  assert.equal(analysis.totals.redMainBuilds, 1);
});
