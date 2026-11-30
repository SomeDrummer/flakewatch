/**
 * The analysis is tested against ground truth: the simulator plants known problems in a
 * realistic CI history, and these tests check that flakewatch finds them, and nothing else.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { analyze } from '../../src/analyze.ts';
import type { Analysis } from '../../src/analyze.ts';
import { DEFAULT_CONFIG } from '../../src/config.ts';
import { buildRun, loadRunManifest } from '../../src/ingest/index.ts';
import { parseCodeowners } from '../../src/owners.ts';
import { applyPolicy } from '../../src/policy.ts';
import { PLANTED, simulate } from '../../src/simulate.ts';
import type { Simulation } from '../../src/simulate.ts';
import { writeSimulation } from '../../src/simulate-reports.ts';
import { tempDir } from '../helpers.ts';

const END = new Date('2026-11-30T20:00:00Z');

function analyse(sim: Simulation): Analysis {
  return analyze(sim.runs, DEFAULT_CONFIG, { now: END, owners: parseCodeowners(sim.codeowners) });
}

function classify(analysis: Analysis): Map<string, string> {
  return new Map(analysis.tests.map((t) => [t.id, t.classification]));
}

// Seed 42 is the history behind docs/sample-report.md. With only two weeks of data, a test that
// fails 6% of the time sometimes shows too few failures to be called flaky with confidence;
// the multi-seed test below checks that the method holds up across histories.
describe('one simulated history, end to end through real report files', async () => {
  const sim = simulate({ seed: 42, end: END });
  const dir = await tempDir();
  await writeSimulation(sim, dir);
  const entries = await loadRunManifest(join(dir, 'runs.json'));
  const ingested = await Promise.all(entries.map((entry) => buildRun(entry, entry.reports, dir)));
  const analysis = analyze(ingested, DEFAULT_CONFIG, { now: END, owners: parseCodeowners(sim.codeowners) });
  const byId = new Map(analysis.tests.map((t) => [t.id, t]));
  const get = (id: string) => {
    const t = byId.get(id);
    assert.ok(t, `missing ${id}`);
    return t;
  };

  test('the parsers read back exactly what the simulator wrote (Playwright JSON and JUnit XML)', () => {
    assert.equal(ingested.length, sim.runs.length);
    sim.runs.forEach((original, i) => {
      const parsed = ingested[i];
      assert.ok(parsed);
      assert.equal(parsed.tests.length, original.tests.length);
      const parsedById = new Map(parsed.tests.map((t) => [t.id, t]));
      for (const record of original.tests) {
        const back = parsedById.get(record.id);
        assert.ok(back, `lost ${record.id} in run ${original.runId}`);
        assert.equal(back.outcome, record.outcome);
        assert.deepEqual(back.attempts, record.attempts.map((a) => (record.project === 'api' && a.status === 'timedOut' ? { ...a, status: 'failed' } : a)));
      }
    });
  });

  test('finds every planted flaky test', () => {
    for (const id of sim.truth.flaky) assert.equal(get(id).classification, 'flaky', id);
  });

  test('reports the regression as broken, with the commit that introduced it', () => {
    const [truth] = sim.truth.broken;
    assert.ok(truth);
    const t = get(truth.testId);
    assert.equal(t.classification, 'broken');
    assert.equal(t.broken?.suspectCommit, truth.commit);
  });

  test('does not call a fixed breakage flaky', () => {
    for (const id of sim.truth.recovered) {
      assert.equal(get(id).classification, 'stable');
      assert.equal(get(id).recoveredBreakages, 1);
    }
  });

  test('detects the infrastructure incident and keeps it out of the statistics', () => {
    assert.deepEqual(analysis.incidents.map((i) => i.runKey), sim.truth.incidents);
  });

  test('raises no false alarms: everything not planted is stable', () => {
    const planted = new Set([...sim.truth.flaky, ...sim.truth.lowRate, ...sim.truth.broken.map((b) => b.testId)]);
    const falseAlarms = analysis.tests.filter((t) => !planted.has(t.id) && t.classification !== 'stable');
    assert.deepEqual(falseAlarms.map((t) => `${t.id}: ${t.classification}`), []);
  });

  test('a pull request that broke tests does not make them look flaky', () => {
    for (const id of sim.truth.prBreak.testIds) assert.notEqual(get(id).classification, 'broken', id);
  });

  test('explains the time-dependent failure and the tests that fail together', () => {
    for (const id of sim.truth.timeDependent) assert.ok(get(id).hints.some((h) => h.startsWith('Time-dependent')), id);
    const [a, b] = sim.truth.coFailing;
    assert.ok(get(a).hints.some((h) => h.includes(get(b).title)));
    assert.ok(get(b).hints.some((h) => h.includes(get(a).title)));
  });

  test('assigns owners from CODEOWNERS, with the last matching rule winning', () => {
    assert.deepEqual(get(PLANTED.flakyNetwork).owners, ['@acme/platform']);
    const billing = analysis.tests.find((t) => t.file === 'tests/account/billing.spec.ts');
    assert.deepEqual(billing?.owners, ['@acme/payments']);
  });

  test('proposes the expected quarantine changes', () => {
    const policy = applyPolicy(analysis, sim.quarantine, DEFAULT_CONFIG, END);
    const of = (action: string) => policy.decisions.filter((d) => d.action === action).map((d) => d.testId);
    assert.deepEqual(of('release'), sim.truth.quarantine.release);
    assert.deepEqual(of('escalate'), sim.truth.quarantine.escalate);
    assert.deepEqual(of('remove-stale'), sim.truth.quarantine.removeStale);
    assert.ok(!of('add').includes(sim.truth.broken[0]?.testId ?? ''), 'a broken test must never be quarantined');
    assert.ok(policy.budget.used <= policy.budget.limit);
  });
});

test('detection holds across 20 different random histories', () => {
  let flakyFound = 0;
  let flakyPlanted = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const sim = simulate({ seed, end: END });
    const analysis = analyse(sim);
    const classes = classify(analysis);
    const planted = new Set([...sim.truth.flaky, ...sim.truth.lowRate, ...sim.truth.broken.map((b) => b.testId)]);

    for (const id of sim.truth.flaky) {
      flakyPlanted++;
      const c = classes.get(id);
      if (c === 'flaky') flakyFound++;
      assert.ok(c === 'flaky' || c === 'suspected', `seed ${seed}: ${id} was ${c}`);
    }
    for (const id of sim.truth.lowRate) assert.notEqual(classes.get(id), 'broken', `seed ${seed}: ${id}`);
    for (const { testId, commit } of sim.truth.broken) {
      const t = analysis.tests.find((x) => x.id === testId);
      assert.equal(t?.broken?.suspectCommit, commit, `seed ${seed}: wrong suspect commit`);
    }
    assert.deepEqual(analysis.incidents.map((i) => i.runKey), sim.truth.incidents, `seed ${seed}: incidents`);
    const falseAlarms = analysis.tests.filter((t) => !planted.has(t.id) && t.classification !== 'stable');
    assert.deepEqual(falseAlarms.map((t) => t.id), [], `seed ${seed}: false alarms`);
  }
  // Every planted flaky test is at least suspected; nearly all have enough evidence to be called flaky.
  assert.ok(flakyFound / flakyPlanted >= 0.9, `only ${flakyFound} of ${flakyPlanted} classified as flaky`);
});

test('the simulator is deterministic for a given seed', () => {
  const a = simulate({ seed: 3, end: END });
  const b = simulate({ seed: 3, end: END });
  assert.deepEqual(a.runs, b.runs);
});

test('every planted test exists in the simulated suite', () => {
  const ids = new Set(simulate({ seed: 1, end: END }).tests.map((t) => t.id));
  for (const [name, id] of Object.entries(PLANTED)) {
    if (name === 'stale') assert.ok(!ids.has(id));
    else assert.ok(ids.has(id), `${name} is not in the suite`);
  }
});
