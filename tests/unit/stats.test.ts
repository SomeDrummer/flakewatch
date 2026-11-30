import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wilson } from '../../src/stats.ts';

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-3, `${actual} ≈ ${expected}`);

test('matches known values of the 95% Wilson interval', () => {
  const none = wilson(0, 10);
  close(none.low, 0);
  close(none.high, 0.2775);
  const some = wilson(5, 100);
  close(some.low, 0.0215);
  close(some.high, 0.1118);
});

test('says "anything is possible" with no data and stays inside [0, 1]', () => {
  assert.deepEqual(wilson(0, 0), { low: 0, high: 1 });
  const all = wilson(10, 10);
  assert.ok(all.high <= 1 && all.low > 0.6);
});

test('narrows as evidence grows for the same rate', () => {
  const few = wilson(1, 10);
  const many = wilson(100, 1000);
  assert.ok(many.high - many.low < few.high - few.low);
});
