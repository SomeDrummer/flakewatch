import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONFIG, resolveConfig } from '../../src/config.ts';

test('merges overrides onto the defaults', () => {
  const config = resolveConfig({ windowDays: 28, flaky: { minLowerBound: 0.02 } });
  assert.equal(config.windowDays, 28);
  assert.equal(config.flaky.minLowerBound, 0.02);
  assert.equal(config.flaky.minEvents, DEFAULT_CONFIG.flaky.minEvents);
});

test('fails loudly on unknown options and wrong types, instead of ignoring them', () => {
  assert.throws(() => resolveConfig({ flaky: { minLowerBond: 0.02 } }), /unknown option "flaky.minLowerBond"/);
  assert.throws(() => resolveConfig({ windowDays: '14' }), /"windowDays" must be a number/);
  assert.throws(() => resolveConfig({ windowDays: -1 }), /non-negative/);
  assert.throws(() => resolveConfig({ mainBranches: 'main' }), /must be an array/);
});

test('accepts any keys in free-form maps', () => {
  const config = resolveConfig({ ownership: { pathPrefixes: { chromium: 'e2e/', api: 'services/api/' } } });
  assert.deepEqual(config.ownership.pathPrefixes, { chromium: 'e2e/', api: 'services/api/' });
  assert.throws(() => resolveConfig({ ownership: { pathPrefixes: { chromium: 1 } } }), /must be a string/);
});

test('ignores a $schema key', () => {
  assert.equal(resolveConfig({ $schema: './schema.json' }).windowDays, DEFAULT_CONFIG.windowDays);
});
