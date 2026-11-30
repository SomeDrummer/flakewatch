import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze } from '../../src/analyze.ts';
import { DEFAULT_CONFIG } from '../../src/config.ts';
import type { Run } from '../../src/model.ts';
import { EMPTY_MANIFEST } from '../../src/policy.ts';
import { triage } from '../../src/triage.ts';
import { HOUR_MS, NETWORK_ERROR, after, idOf, passes, record, timelines } from '../helpers.ts';

const history = timelines({
  stable: passes(40),
  flaky: `${passes(9)}R`.repeat(4),
  broken: `${passes(30)}FFFFFFFFFF`,
  pending: `${passes(38)}FF`,
  quarantined: passes(40),
});
const now = after(history);
const analysis = analyze(history, DEFAULT_CONFIG, { now });

function prRun(outcomes: Record<string, string>, errors: Record<string, string> = {}): Run {
  return {
    runId: 'pr-1', attempt: 1, commit: 'abc1234def', branch: 'feature/x', startedAt: new Date(now.getTime() + HOUR_MS).toISOString(),
    tests: Object.entries(outcomes).map(([name, o]) => record(name, o, errors[name])).filter((r) => r !== null),
  };
}

const verdicts = (result: ReturnType<typeof triage>) => Object.fromEntries(result.failures.map((f) => [f.testId, f.verdict]));

test('separates failures caused by the change from known problems', () => {
  const manifest = { version: 1 as const, entries: [{ testId: idOf('quarantined'), owner: 'x', reason: 'r', ticket: null, quarantinedAt: '', expiresAt: '2027-01-01T00:00:00Z' }] };
  const result = triage(prRun({ stable: 'F', flaky: 'F', broken: 'F', pending: 'F', quarantined: 'F', brandNew: 'F' }), analysis, manifest, DEFAULT_CONFIG);
  assert.deepEqual(verdicts(result), {
    [idOf('stable')]: 'new-failure',
    [idOf('brandNew')]: 'new-failure',
    [idOf('flaky')]: 'known-flaky',
    [idOf('broken')]: 'broken-on-main',
    [idOf('pending')]: 'broken-on-main',
    [idOf('quarantined')]: 'quarantined',
  });
  assert.equal(result.blocking, 2);
  assert.equal(result.failures[0]?.blocking, true, 'blocking failures come first');
  assert.match(result.failures.find((f) => f.testId === idOf('brandNew'))?.reason ?? '', /no history on main/);
});

test('a known flaky test failing with a different error than usual is treated as real', () => {
  const result = triage(prRun({ flaky: 'F' }, { flaky: 'TypeError: price.toFixed is not a function' }), analysis, EMPTY_MANIFEST, DEFAULT_CONFIG);
  assert.equal(result.failures[0]?.verdict, 'new-failure');
  assert.match(result.failures[0]?.reason ?? '', /not one of its usual failures/);
});

test('an infrastructure incident makes every failure non-blocking', () => {
  const names = Array.from({ length: 12 }, (_, i) => `svc${i}`);
  const run = prRun(Object.fromEntries(names.map((n) => [n, 'F'])), Object.fromEntries(names.map((n) => [n, NETWORK_ERROR])));
  const result = triage(run, analysis, EMPTY_MANIFEST, DEFAULT_CONFIG);
  assert.ok(result.incident);
  assert.equal(result.blocking, 0);
  assert.ok(result.failures.every((f) => f.verdict === 'infra'));
});

test('lists tests that passed on retry and says whether they are known flaky', () => {
  const result = triage(prRun({ flaky: 'R', stable: 'R' }), analysis, EMPTY_MANIFEST, DEFAULT_CONFIG);
  assert.deepEqual(result.passedOnRetry.map((p) => [p.title, p.knownFlaky]), [['flaky', true], ['stable', false]]);
  assert.equal(result.blocking, 0);
});
