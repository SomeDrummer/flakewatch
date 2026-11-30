import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveOutcome, lastError } from '../../src/model.ts';
import { record } from '../helpers.ts';

test('deriveOutcome', () => {
  assert.equal(deriveOutcome([{ status: 'passed', durationMs: 1 }]), 'pass');
  assert.equal(deriveOutcome([{ status: 'failed', durationMs: 1 }, { status: 'passed', durationMs: 1 }]), 'flaky');
  assert.equal(deriveOutcome([{ status: 'timedOut', durationMs: 1 }, { status: 'passed', durationMs: 1 }]), 'flaky');
  assert.equal(deriveOutcome([{ status: 'passed', durationMs: 1 }, { status: 'failed', durationMs: 1 }]), 'fail');
  assert.equal(deriveOutcome([{ status: 'skipped', durationMs: 0 }]), 'skip');
  assert.equal(deriveOutcome([{ status: 'interrupted', durationMs: 0 }]), 'skip');
  assert.equal(deriveOutcome([]), 'skip');
});

test('lastError returns the error of the last failed attempt', () => {
  const r = record('x', 'R', 'boom');
  assert.equal(r && lastError(r), 'boom');
  const passing = record('x', 'P');
  assert.equal(passing && lastError(passing), undefined);
});
