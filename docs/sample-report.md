# Flaky test report

2026-11-16 to 2026-11-30 (14 days) · 161 CI runs (103 on main, 58 on pull requests) · 105 tests

| | |
| --- | ---: |
| Flaky tests | **7** |
| Suspected, not enough evidence yet | 1 |
| Broken on main | **1** |
| Red main builds caused by intermittent failures | 21 |
| CI time lost to flakiness | 5.4 h |
| Runs excluded as infrastructure incidents | 1 |
| Quarantine budget | 5 of 5 |

## Top flaky tests by impact

| # | Test | Owner | Flake rate (95% CI) | Red builds | CI time lost | Main failure |
| ---: | --- | --- | --- | ---: | ---: | --- |
| 1 | **Sessions > expires an idle session after 30 minutes**<br>`tests/auth/sessions.spec.ts` · chromium | @acme/identity | 19.6% (13.1%–28.4%) · 20/102 | 20 | 5.1 h | `Error: expect(locator).toHaveText(expected) failed \| Locator: getByTe…` |
| 2 | **Payment > shows a confirmation after paying with a saved card**<br>`tests/checkout/payment.spec.ts` · chromium | @acme/payments | 10.8% (6.1%–18.3%) · 11/102 | 1 | 16 min | `TimeoutError: locator.click: Timeout <n>ms exceeded. \| - waiting for …` |
| 3 | **Search results > loads more results on scroll**<br>`tests/search/results.spec.ts` · chromium | @acme/search | 9.8% (5.4%–17.1%) · 10/102 | 0 | <1 min | `Error: expect(locator).toHaveCount(expected) failed \| Locator: getByT…` |
| 4 | **Profile > shows the updated name in the header**<br>`tests/account/profile.spec.ts` · chromium | @acme/identity | 7.8% (4.0%–14.7%) · 8/102 | 0 | <1 min | `Error: expect(locator).toHaveText(expected) failed \| Locator: getByTe…` |
| 5 | **Profile > updates the display name**<br>`tests/account/profile.spec.ts` · chromium | @acme/identity | 7.8% (4.0%–14.7%) · 8/102 | 0 | <1 min | `Error: expect(locator).toHaveText(expected) failed \| Locator: getByTe…` |
| 6 | **Cart > merges the guest cart after login**<br>`tests/checkout/cart.spec.ts` · chromium *(quarantined)* | @acme/payments | 4.9% (2.1%–11.0%) · 5/102 | 0 | <1 min | `Error: expect(received).toBe(expected) // Object.is equality \| Expect…` |
| 7 | **Inventory API > syncs stock from the warehouse feed**<br>`tests/api/inventory.spec.ts` · api | @acme/platform | 5.9% (2.7%–12.2%) · 6/102 | 0 | <1 min | `Error: socket hang up` |

### Where to start looking

- **Sessions > expires an idle session after 30 minutes**
  - Fails on assertions with changing values: check shared or time-dependent data, or a state the test does not wait for.
  - Time-dependent: 20 of 20 failures happened between 23:00 and 00:00 UTC, when only 20% of its runs happen. Look for date, time-zone or day-boundary logic, in the test or in the product.
- **Payment > shows a confirmation after paying with a saved card**
  - Fails with timeouts: look for a race, or a wait on time instead of on a condition.
  - Also passed on retry in 4 pull-request run(s).
- **Search results > loads more results on scroll**
  - Fails on assertions with changing values: check shared or time-dependent data, or a state the test does not wait for.
  - Also passed on retry in 3 pull-request run(s).
- **Profile > shows the updated name in the header**
  - Fails on assertions with changing values: check shared or time-dependent data, or a state the test does not wait for.
  - Also passed on retry in 6 pull-request run(s).
  - Fails in the same runs as "Profile > updates the display name" (8 times): look for shared state or a dependency on test order.
- **Profile > updates the display name**
  - Fails on assertions with changing values: check shared or time-dependent data, or a state the test does not wait for.
  - Also passed on retry in 6 pull-request run(s).
  - Fails in the same runs as "Profile > shows the updated name in the header" (8 times): look for shared state or a dependency on test order.
- **Cart > merges the guest cart after login**
  - Fails on assertions with changing values: check shared or time-dependent data, or a state the test does not wait for.
  - Also passed on retry in 2 pull-request run(s).
- **Inventory API > syncs stock from the warehouse feed**
  - Fails with network errors: a dependency or the test environment is unstable.
  - Also passed on retry in 1 pull-request run(s).

## Suspected

Failed intermittently, but not often enough to be sure. Watch them; do not quarantine yet.

| Test | Owner | Evidence |
| --- | --- | --- |
| **Users API > rate-limits repeated login attempts**<br>`tests/api/users.spec.ts` · api | @acme/platform | 2 intermittent failure(s) in 102 main runs; passed on retry in 2 PR run(s) |

## Broken on main: fix or revert, do not quarantine

These tests fail in every recent run. That is a regression, not flakiness.

| Test | Owner | Failing since | Suspect commit | Last good commit | Main failure |
| --- | --- | --- | --- | --- | --- |
| **Promo codes > applies a percentage discount**<br>`tests/checkout/promo.spec.ts` · chromium | @acme/payments | 2026-11-27 08:53 UTC (32 runs) | `4315cb0` | `0ca35b9` | `Error: expect(locator).toHaveText(expected) failed \| Locato…` |

## Infrastructure incidents (excluded from the statistics)

| Run | Branch | Started | Failed tests | Shared error |
| --- | --- | --- | ---: | --- |
| 11873401496#1 @ `e5da463` | main | 2026-11-25 13:46 UTC | 93 of 105 | `Error: page.goto: net::ERR_CONNECTION_REFUSED at https://staging.acme…` (network) |

## Quarantine changes (proposed)

Budget: 5 of 5 quarantine slots used after these changes.

**Add.** Each one needs a ticket before this change is merged.

- **Sessions > expires an idle session after 30 minutes** · `tests/auth/sessions.spec.ts` → @acme/identity, expires 2026-12-14. Flaky in 20 of 102 main runs, 20 red main build(s), 5.1 h of CI lost.
- **Payment > shows a confirmation after paying with a saved card** · `tests/checkout/payment.spec.ts` → @acme/payments, expires 2026-12-14. Flaky in 11 of 102 main runs, 1 red main build(s), 16 min of CI lost.
- **Search results > loads more results on scroll** · `tests/search/results.spec.ts` → @acme/search, expires 2026-12-14. Flaky in 10 of 102 main runs, 0 red main build(s), <1 min of CI lost.
- **Profile > shows the updated name in the header** · `tests/account/profile.spec.ts` → @acme/identity, expires 2026-12-14. Flaky in 8 of 102 main runs, 0 red main build(s), <1 min of CI lost.

**Release.** Clean on main and no longer flaky in the window.

- **Login > remembers the user with 'Keep me signed in'** · `tests/auth/login.spec.ts`: 102 clean main runs in a row, close QA-1287.

**Overdue.** The quarantine expired: the owner must fix the test or renew it with a reason.

- **Cart > merges the guest cart after login** · `tests/checkout/cart.spec.ts` → @acme/payments: expired 4 day(s) ago (QA-1301).

**Remove.** No longer in the suite (deleted or renamed).

- `chromium::tests/checkout/legacy-cart.spec.ts::Legacy cart > migrates the old cart cookie`

**Over budget.** Flaky, but the quarantine is full. These need a fix, not a place in the quarantine.

- **Profile > updates the display name** · `tests/account/profile.spec.ts`: <1 min of CI lost.
- **Inventory API > syncs stock from the warehouse feed** · `tests/api/inventory.spec.ts`: <1 min of CI lost.

## By owner

| Owner | Flaky | Suspected | Broken | CI time lost |
| --- | ---: | ---: | ---: | ---: |
| @acme/identity | 3 | 0 | 0 | 5.1 h |
| @acme/payments | 2 | 0 | 1 | 16 min |
| @acme/search | 1 | 0 | 0 | <1 min |
| @acme/platform | 1 | 1 | 0 | <1 min |

---

Generated by flakewatch at 2026-11-30 20:00 UTC. A test is flaky when the lower bound of its 95% confidence interval clears the threshold, counting only main-branch runs outside infrastructure incidents. See docs/methodology.md.
