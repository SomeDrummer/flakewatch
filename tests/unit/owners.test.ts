import assert from 'node:assert/strict';
import { test } from 'node:test';
import { globToRegExp, ownersFor, parseCodeowners } from '../../src/owners.ts';

const rules = parseCodeowners(`
# comments and blank lines are ignored
*                              @acme/qa
/tests/checkout/               @acme/payments   # trailing comment
/tests/account/billing.spec.ts @acme/payments @alice
*.visual.spec.ts               @acme/design
/tests/api/**/admin/           @acme/security
`);

test('the last matching rule wins, as on GitHub', () => {
  assert.deepEqual(ownersFor(rules, 'tests/checkout/cart.spec.ts'), ['@acme/payments']);
  assert.deepEqual(ownersFor(rules, 'tests/account/billing.spec.ts'), ['@acme/payments', '@alice']);
  assert.deepEqual(ownersFor(rules, 'tests/account/profile.spec.ts'), ['@acme/qa']);
});

test('a pattern without a slash matches at any depth', () => {
  assert.deepEqual(ownersFor(rules, 'tests/checkout/header.visual.spec.ts'), ['@acme/design']);
});

test('supports ** and anchors patterns that contain a slash', () => {
  assert.deepEqual(ownersFor(rules, 'tests/api/v2/admin/users.spec.ts'), ['@acme/security']);
  assert.ok(!globToRegExp('/tests/checkout/').test('legacy/tests/checkout/cart.spec.ts'));
  assert.ok(globToRegExp('docs/*.md').test('docs/readme.md'));
  assert.ok(!globToRegExp('docs/*.md').test('docs/deep/readme.md'));
});

test('returns no owners when nothing matches', () => {
  assert.deepEqual(ownersFor(parseCodeowners('/src/ @dev'), 'tests/a.spec.ts'), []);
});
