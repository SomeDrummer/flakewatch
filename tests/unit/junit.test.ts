import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseJUnit } from '../../src/ingest/junit.ts';

test('reads passed, failed and skipped tests, with durations and errors', () => {
  const records = parseJUnit(
    `<testsuites>
      <testsuite name="orders" file="tests/api/orders.spec.ts">
        <testcase classname="Orders" name="creates an order" time="0.250"/>
        <testcase classname="Orders" name="rejects bad input" time="1.5">
          <failure message="expected 400" type="AssertionError"><![CDATA[AssertionError: expected 400, got 500]]></failure>
        </testcase>
        <testcase classname="Orders" name="exports a CSV"><skipped/></testcase>
      </testsuite>
    </testsuites>`,
    'api',
  );
  assert.deepEqual(records.map((r) => [r.id, r.outcome]), [
    ['api::tests/api/orders.spec.ts::creates an order', 'pass'],
    ['api::tests/api/orders.spec.ts::rejects bad input', 'fail'],
    ['api::tests/api/orders.spec.ts::exports a CSV', 'skip'],
  ]);
  assert.deepEqual(records[0]?.attempts, [{ status: 'passed', durationMs: 250 }]);
  assert.equal(records[1]?.attempts[0]?.error, 'AssertionError: expected 400, got 500');
});

test('a passing test with <flakyFailure> passed on retry', () => {
  const [record] = parseJUnit(
    `<testsuite name="s"><testcase classname="tests/a.spec.ts" name="t" time="1">
       <flakyFailure message="socket hang up" time="0.4"/>
     </testcase></testsuite>`,
    'api',
  );
  assert.equal(record?.outcome, 'flaky');
  assert.equal(record?.file, 'tests/a.spec.ts', 'falls back to classname when there is no file attribute');
  assert.deepEqual(record?.attempts, [
    { status: 'failed', durationMs: 400, error: 'socket hang up' },
    { status: 'passed', durationMs: 1000 },
  ]);
});

test('a failing test with <rerunFailure> failed on every attempt', () => {
  const [record] = parseJUnit(
    `<testsuite name="s" file="f.ts"><testcase name="t">
       <failure message="first"/><rerunFailure message="second"/>
     </testcase></testsuite>`,
    'api',
  );
  assert.equal(record?.outcome, 'fail');
  assert.deepEqual(record?.attempts.map((a) => a.error), ['first', 'second']);
});

test('reads nested test suites', () => {
  const records = parseJUnit(
    '<testsuites><testsuite name="outer" file="o.ts"><testsuite name="inner" file="i.ts"><testcase name="deep"/></testsuite></testsuite></testsuites>',
    'p',
  );
  assert.deepEqual(records.map((r) => r.id), ['p::i.ts::deep']);
});

test('rejects XML that is not a JUnit report', () => {
  assert.throws(() => parseJUnit('<html></html>', 'p'), /Not a JUnit report/);
});
