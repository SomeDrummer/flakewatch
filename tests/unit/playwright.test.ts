import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePlaywrightJson } from '../../src/ingest/playwright.ts';

const report = {
  suites: [
    {
      title: 'checkout/cart.spec.ts',
      file: 'checkout/cart.spec.ts',
      specs: [{ title: 'top-level test', tests: [{ projectName: 'chromium', results: [{ status: 'passed', duration: 812.4 }] }] }],
      suites: [
        {
          title: 'Cart',
          suites: [
            {
              title: 'with a coupon',
              specs: [
                {
                  title: 'applies the discount',
                  tests: [
                    {
                      projectName: 'firefox',
                      // Out of order on purpose: attempts must be ordered by retry.
                      results: [
                        { status: 'passed', duration: 900, retry: 1 },
                        { status: 'timedOut', duration: 30000, retry: 0, errors: [{ message: 'Test timeout of 30000ms exceeded.' }] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

test('builds the title from describe blocks and keeps the project', () => {
  const records = parsePlaywrightJson(JSON.stringify(report));
  assert.deepEqual(records.map((r) => r.id), [
    'chromium::checkout/cart.spec.ts::top-level test',
    'firefox::checkout/cart.spec.ts::Cart > with a coupon > applies the discount',
  ]);
  assert.equal(records[0]?.attempts[0]?.durationMs, 812);
});

test('orders attempts by retry and reads the error from "errors"', () => {
  const flaky = parsePlaywrightJson(JSON.stringify(report))[1];
  assert.equal(flaky?.outcome, 'flaky');
  assert.deepEqual(flaky?.attempts, [
    { status: 'timedOut', durationMs: 30000, error: 'Test timeout of 30000ms exceeded.' },
    { status: 'passed', durationMs: 900 },
  ]);
});

test('uses the fallback project and treats unknown statuses as failures', () => {
  const [record] = parsePlaywrightJson(
    JSON.stringify({ suites: [{ title: 'a.spec.ts', specs: [{ title: 't', tests: [{ results: [{ status: 'weird' }] }] }] }] }),
    'web',
  );
  assert.equal(record?.project, 'web');
  assert.equal(record?.outcome, 'fail');
});

test('rejects anything that is not a Playwright JSON report', () => {
  assert.throws(() => parsePlaywrightJson('{"tests": []}'), /missing "suites"/);
  assert.throws(() => parsePlaywrightJson('not json'), /Not valid JSON/);
});
