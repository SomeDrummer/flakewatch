import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { categorize, errorSignature } from '../../src/signature.ts';

describe('errorSignature', () => {
  test('groups the same failure despite changing numbers, ids, timestamps, hashes and query strings', () => {
    const a = errorSignature(
      'Error: order 8f14e45f-ceea-467a-9575-4e3b2c1d0a11 failed at 2026-11-28T10:15:02.123Z | request a1b2c3d4e5f6 took 5021ms https://api.acme.test/orders/123?session=abc',
    );
    const b = errorSignature(
      'Error: order 0c9a7b3e-1111-4222-8333-944455556666 failed at 2026-11-29T23:59:59Z | request 9f8e7d6c5b4a took 18ms https://api.acme.test/orders/987?session=xyz',
    );
    assert.equal(a, b);
    assert.match(a, /<uuid>.*<timestamp>.*<hex>.*<n>ms/);
  });

  test('keeps the first two meaningful lines, without ANSI codes, stack frames or "Call log:"', () => {
    const signature = errorSignature(
      "\u001b[31mTimeoutError: locator.click: Timeout 5000ms exceeded.\u001b[39m\nCall log:\n  - waiting for getByRole('button', { name: 'Pay now' })\n    at Object.<anonymous> (payment.spec.ts:42:17)",
    );
    assert.equal(signature, "TimeoutError: locator.click: Timeout <n>ms exceeded. | - waiting for getByRole('button', { name: 'Pay now' })");
  });

  test('replaces an IP but keeps the port, which tells which service is down', () => {
    assert.equal(errorSignature('Error: connect ECONNREFUSED 10.0.3.12:5432'), 'Error: connect ECONNREFUSED <ip>:5432');
  });

  test('collapses URL paths, so one outage groups across pages', () => {
    assert.equal(
      errorSignature('net::ERR_CONNECTION_REFUSED at https://staging.acme.test/cart'),
      errorSignature('net::ERR_CONNECTION_REFUSED at https://staging.acme.test/search/results'),
    );
  });
});

describe('categorize', () => {
  test('recognises crashes, network errors, assertions and timeouts', () => {
    assert.equal(categorize('Error: page.goto: Target page, context or browser has been closed'), 'crash');
    assert.equal(categorize('Error: socket hang up'), 'network');
    assert.equal(categorize('Error: connect ECONNREFUSED 10.0.3.12:5432'), 'network');
    assert.equal(categorize('Request failed with status 503 Service Unavailable'), 'network');
    assert.equal(categorize('AssertionError: expected 200 to equal 429'), 'assertion');
    assert.equal(categorize('TimeoutError: locator.click: Timeout 5000ms exceeded.'), 'timeout');
    assert.equal(categorize('TypeError: cannot read properties of undefined'), 'other');
  });

  test('treats a Playwright web-first assertion as an assertion, even though it mentions a timeout', () => {
    assert.equal(categorize("Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByTestId('total')\nTimeout: 5000ms"), 'assertion');
  });
});
