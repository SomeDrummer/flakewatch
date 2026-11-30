import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Analysis, Classification, TestAnalysis } from '../../src/analyze.ts';
import { DEFAULT_CONFIG, resolveConfig } from '../../src/config.ts';
import { applyPolicy } from '../../src/policy.ts';
import type { QuarantineEntry, QuarantineManifest } from '../../src/policy.ts';

const NOW = new Date('2026-11-30T12:00:00Z');

function fakeTest(id: string, classification: Classification, overrides: Partial<TestAnalysis> = {}): TestAnalysis {
  return {
    id, project: 'e2e', file: `${id}.spec.ts`, title: id, owners: ['@acme/team'], classification,
    observedRuns: 100, flakeEvents: classification === 'flaky' ? 8 : 0, flakeRate: 0.08,
    flakeRateCI: { low: 0.04, high: 0.15 }, prRetryPasses: 0, redMainBuilds: 2, minutesLost: 30,
    topSignature: null, broken: null, recoveredBreakages: 0, pendingFailures: 0, cleanStreak: 0,
    lastSeen: NOW.toISOString(), hints: [], events: [], ...overrides,
  };
}

function analysisOf(tests: TestAnalysis[], suiteSize = 100): Analysis {
  return {
    generatedAt: NOW.toISOString(),
    window: { from: NOW.toISOString(), to: NOW.toISOString(), days: 14 },
    runs: { total: 0, main: 0, pullRequest: 0, excluded: 0 },
    suiteSize, incidents: [], totals: { flaky: 0, suspected: 0, broken: 0, redMainBuilds: 0, minutesLost: 0 },
    tests,
  };
}

function entry(testId: string, expiresAt: string): QuarantineEntry {
  return { testId, owner: '@acme/team', reason: 'r', ticket: 'QA-1', quarantinedAt: '2026-11-01T00:00:00Z', expiresAt };
}

const manifest = (...entries: QuarantineEntry[]): QuarantineManifest => ({ version: 1, entries });
const actions = (result: ReturnType<typeof applyPolicy>) => result.decisions.map((d) => `${d.action}:${d.testId}`);

describe('adding to the quarantine', () => {
  test('adds flaky tests with an owner, an expiry date and no ticket yet', () => {
    const result = applyPolicy(analysisOf([fakeTest('a', 'flaky')]), manifest(), DEFAULT_CONFIG, NOW);
    assert.deepEqual(actions(result), ['add:a']);
    const added = result.next.entries[0];
    assert.equal(added?.owner, '@acme/team');
    assert.equal(added?.ticket, null);
    assert.equal(added?.expiresAt, '2026-12-14T12:00:00.000Z');
  });

  test('never quarantines a broken, suspected or stable test', () => {
    const tests = [fakeTest('broken', 'broken'), fakeTest('suspected', 'suspected'), fakeTest('stable', 'stable')];
    assert.deepEqual(applyPolicy(analysisOf(tests), manifest(), DEFAULT_CONFIG, NOW).decisions, []);
  });

  test('respects the budget, giving the slots to the most expensive tests', () => {
    // Analysis order is impact order; 5% of 40 tests is 2 slots.
    const tests = [fakeTest('worst', 'flaky'), fakeTest('second', 'flaky'), fakeTest('third', 'flaky')];
    const result = applyPolicy(analysisOf(tests, 40), manifest(), DEFAULT_CONFIG, NOW);
    assert.deepEqual(actions(result), ['add:worst', 'add:second', 'over-budget:third']);
    assert.deepEqual(result.budget, { limit: 2, used: 2 });
  });

  test('marks unowned tests as such', () => {
    const result = applyPolicy(analysisOf([fakeTest('a', 'flaky', { owners: [] })]), manifest(), DEFAULT_CONFIG, NOW);
    assert.equal(result.next.entries[0]?.owner, 'unowned');
  });
});

describe('managing quarantined tests', () => {
  test('releases a test after enough clean runs, when the window no longer says flaky', () => {
    const tests = [fakeTest('fixed', 'stable', { cleanStreak: 25 })];
    const result = applyPolicy(analysisOf(tests), manifest(entry('fixed', '2026-12-10T00:00:00Z')), DEFAULT_CONFIG, NOW);
    assert.deepEqual(actions(result), ['release:fixed']);
    assert.deepEqual(result.next.entries, []);
  });

  test('does not release on a clean streak alone while the window still says flaky', () => {
    const tests = [fakeTest('lucky', 'flaky', { cleanStreak: 25 })];
    const result = applyPolicy(analysisOf(tests), manifest(entry('lucky', '2026-12-10T00:00:00Z')), DEFAULT_CONFIG, NOW);
    assert.deepEqual(actions(result), []);
    assert.equal(result.next.entries.length, 1);
  });

  test('escalates an expired quarantine instead of renewing it silently', () => {
    const result = applyPolicy(analysisOf([fakeTest('old', 'flaky')]), manifest(entry('old', '2026-11-25T12:00:00Z')), DEFAULT_CONFIG, NOW);
    assert.deepEqual(result.decisions.map((d) => d.action === 'escalate' ? d.daysOverdue : null), [5]);
    assert.equal(result.next.entries.length, 1);
  });

  test('removes entries for tests that no longer exist', () => {
    const result = applyPolicy(analysisOf([]), manifest(entry('gone', '2026-12-10T00:00:00Z')), DEFAULT_CONFIG, NOW);
    assert.deepEqual(actions(result), ['remove-stale:gone']);
    assert.deepEqual(result.next.entries, []);
  });

  test('existing entries count against the budget, and are not added twice', () => {
    const config = resolveConfig({ quarantine: { maxShareOfSuite: 0.02 } });
    const tests = [fakeTest('kept', 'flaky'), fakeTest('new', 'flaky')];
    const result = applyPolicy(analysisOf(tests), manifest(entry('kept', '2026-12-10T00:00:00Z')), config, NOW);
    assert.deepEqual(actions(result), ['add:new']);
    assert.deepEqual(result.quarantinedBefore, ['kept']);
  });
});
