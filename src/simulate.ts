/**
 * Generates a realistic CI history with known, planted problems, so the analysis can be
 * tested against ground truth instead of against hand-picked examples.
 *
 * The simulated team pushes five commits a day to main, runs a nightly build, opens pull
 * requests and re-runs red main builds about half of the time. CI retries each test once.
 */
import { TITLE_SEPARATOR, makeRecord, makeTestId, runKey } from './model.ts';
import type { Attempt, Run, TestRecord } from './model.ts';
import type { QuarantineManifest } from './policy.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const MAX_ATTEMPTS = 2;

type Project = 'chromium' | 'api';

interface SuiteFile {
  project: Project;
  file: string;
  describe: string;
  titles: string[];
}

const SUITE: SuiteFile[] = [
  { project: 'chromium', file: 'tests/checkout/cart.spec.ts', describe: 'Cart', titles: [
    'adds an item from the product page', 'updates the quantity of an item', 'removes an item', 'keeps the cart after a page reload',
    'shows the subtotal with taxes', 'merges the guest cart after login', 'limits the quantity to the available stock', 'shows an empty state'] },
  { project: 'chromium', file: 'tests/checkout/payment.spec.ts', describe: 'Payment', titles: [
    'pays with a new card', 'shows a confirmation after paying with a saved card', 'rejects an expired card', 'asks for 3-D Secure when required',
    'retries a declined payment with another card', 'pays with a gift card and a card', 'shows the order in the account after paying', 'keeps the cart when the payment fails'] },
  { project: 'chromium', file: 'tests/checkout/promo.spec.ts', describe: 'Promo codes', titles: [
    'applies a percentage discount', 'applies a fixed discount', 'rejects an expired code', 'rejects a code below the minimum spend',
    'removes a code', 'does not stack two codes'] },
  { project: 'chromium', file: 'tests/checkout/shipping.spec.ts', describe: 'Shipping', titles: [
    'shows delivery options for the address', 'charges express shipping', 'offers free shipping above the threshold',
    'rejects an address outside the delivery area', 'estimates the delivery date', 'switches to store pickup', 'keeps the shipping choice after editing the cart'] },
  { project: 'chromium', file: 'tests/search/results.spec.ts', describe: 'Search results', titles: [
    'finds a product by name', 'shows suggestions while typing', 'paginates results', 'shows a no-results state',
    'keeps the query in the URL', 'sorts by price', 'sorts by rating', 'loads more results on scroll'] },
  { project: 'chromium', file: 'tests/search/filters.spec.ts', describe: 'Filters', titles: [
    'filters by category', 'filters by price range', 'filters by brand', 'combines two filters', 'clears all filters', 'shows the number of results per filter'] },
  { project: 'chromium', file: 'tests/search/autocomplete.spec.ts', describe: 'Autocomplete', titles: [
    'suggests products after two characters', 'highlights the matching text', 'navigates suggestions with the keyboard',
    'shows recent searches', 'clears recent searches', 'hides suggestions on Escape'] },
  { project: 'chromium', file: 'tests/auth/login.spec.ts', describe: 'Login', titles: [
    'logs in with email and password', 'shows an error for a wrong password', 'locks the account after five failed attempts',
    "remembers the user with 'Keep me signed in'", 'logs in with a magic link', 'redirects to the page that asked for login'] },
  { project: 'chromium', file: 'tests/auth/signup.spec.ts', describe: 'Sign up', titles: [
    'creates an account', 'rejects an email that is already registered', 'validates the password strength', 'sends a verification email',
    'accepts the terms only once'] },
  { project: 'chromium', file: 'tests/auth/sessions.spec.ts', describe: 'Sessions', titles: [
    'logs out from all devices', 'expires an idle session after 30 minutes', 'shows the active sessions', 'refreshes the token in the background'] },
  { project: 'chromium', file: 'tests/account/profile.spec.ts', describe: 'Profile', titles: [
    'updates the display name', 'shows the updated name in the header', 'uploads an avatar', 'changes the email with confirmation', 'changes the language'] },
  { project: 'chromium', file: 'tests/account/addresses.spec.ts', describe: 'Addresses', titles: [
    'adds a new address', 'sets a default address', 'edits an address', 'deletes an address', 'validates the postal code'] },
  { project: 'chromium', file: 'tests/account/billing.spec.ts', describe: 'Billing', titles: [
    'downloads an invoice as PDF', 'updates the billing address', 'shows the invoice history', 'removes a saved card'] },
  { project: 'api', file: 'tests/api/orders.spec.ts', describe: 'Orders API', titles: [
    'creates an order', 'rejects an order without items', 'returns 404 for an unknown order', 'lists orders with pagination',
    'cancels an order before shipping', 'refuses to cancel a shipped order', 'is idempotent with the same Idempotency-Key', 'returns orders only to their owner'] },
  { project: 'api', file: 'tests/api/inventory.spec.ts', describe: 'Inventory API', titles: [
    'reserves stock for an order', 'releases stock when an order is cancelled', 'rejects a reservation above the stock',
    'syncs stock from the warehouse feed', 'returns stock per warehouse', 'handles concurrent reservations of the last item'] },
  { project: 'api', file: 'tests/api/payments.spec.ts', describe: 'Payments API', titles: [
    'authorises a payment', 'captures an authorised payment', 'refunds a captured payment', 'rejects a refund above the captured amount',
    'handles the provider webhook', 'ignores a duplicated webhook', 'returns the payment status'] },
  { project: 'api', file: 'tests/api/users.spec.ts', describe: 'Users API', titles: [
    'creates a user', 'rejects a duplicated email', 'returns the profile of the current user', 'updates the user preferences',
    'deletes a user and their data', 'rate-limits repeated login attempts'] },
];

const CODEOWNERS = `# Default owner for anything without a more specific rule
*                                @acme/qa-platform

/tests/checkout/                 @acme/payments
/tests/search/                   @acme/search
/tests/auth/                     @acme/identity
/tests/account/                  @acme/identity
/tests/account/billing.spec.ts   @acme/payments
/tests/api/                      @acme/platform
`;

function idOf(project: Project, file: string, describe: string, title: string): string {
  return makeTestId(project, file, `${describe}${TITLE_SEPARATOR}${title}`);
}

/** The planted problems. Every one of them has to be found, and nothing else. */
export const PLANTED = {
  flakyTimeout: idOf('chromium', 'tests/checkout/payment.spec.ts', 'Payment', 'shows a confirmation after paying with a saved card'),
  flakyScroll: idOf('chromium', 'tests/search/results.spec.ts', 'Search results', 'loads more results on scroll'),
  flakyNetwork: idOf('api', 'tests/api/inventory.spec.ts', 'Inventory API', 'syncs stock from the warehouse feed'),
  flakyData: idOf('chromium', 'tests/checkout/cart.spec.ts', 'Cart', 'merges the guest cart after login'),
  lowRate: idOf('api', 'tests/api/users.spec.ts', 'Users API', 'rate-limits repeated login attempts'),
  timeDependent: idOf('chromium', 'tests/auth/sessions.spec.ts', 'Sessions', 'expires an idle session after 30 minutes'),
  pairA: idOf('chromium', 'tests/account/profile.spec.ts', 'Profile', 'updates the display name'),
  pairB: idOf('chromium', 'tests/account/profile.spec.ts', 'Profile', 'shows the updated name in the header'),
  regression: idOf('chromium', 'tests/checkout/promo.spec.ts', 'Promo codes', 'applies a percentage discount'),
  recovered: idOf('chromium', 'tests/search/filters.spec.ts', 'Filters', 'filters by price range'),
  releasable: idOf('chromium', 'tests/auth/login.spec.ts', 'Login', "remembers the user with 'Keep me signed in'"),
  stale: makeTestId('chromium', 'tests/checkout/legacy-cart.spec.ts', `Legacy cart${TITLE_SEPARATOR}migrates the old cart cookie`),
} as const;

/** Probability that one attempt fails, for tests that fail at random. */
const FLAKE_RATES: ReadonlyMap<string, number> = new Map([
  [PLANTED.flakyTimeout, 0.1],
  [PLANTED.flakyScroll, 0.1],
  [PLANTED.flakyNetwork, 0.06],
  [PLANTED.flakyData, 0.06],
  [PLANTED.lowRate, 0.015],
]);

const PAIR_RATE = 0.07;
const PR_BREAK_BRANCH = 'feature/redesign-search-header';
const PR_BREAK_FILES = new Set(['tests/search/results.spec.ts', 'tests/search/filters.spec.ts', 'tests/search/autocomplete.spec.ts']);
const PR_BRANCHES = [
  'feature/one-click-checkout', 'feature/wishlist-sharing', 'fix/cart-rounding', 'feature/address-autocomplete',
  'chore/upgrade-playwright', 'fix/login-redirect-loop', 'feature/order-tracking', 'refactor/payment-client',
];

export interface TestDef {
  id: string;
  project: Project;
  file: string;
  describe: string;
  title: string;
  baseMs: number;
}

export interface GroundTruth {
  /** Should be classified flaky, or at least suspected when the dice gave few failures. */
  flaky: string[];
  /** Fails rarely: may legitimately look stable, suspected or flaky. Never broken. */
  lowRate: string[];
  broken: { testId: string; commit: string }[];
  recovered: string[];
  timeDependent: string[];
  coFailing: [string, string];
  incidents: string[];
  prBreak: { branch: string; testIds: string[] };
  quarantine: { release: string[]; escalate: string[]; removeStale: string[] };
}

export interface Simulation {
  end: string;
  tests: TestDef[];
  runs: Run[];
  truth: GroundTruth;
  codeowners: string;
  quarantine: QuarantineManifest;
}

export interface SimulationOptions {
  seed?: number;
  days?: number;
  end?: Date;
}

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sha(rng: Rng): string {
  let out = '';
  for (let i = 0; i < 40; i++) out += Math.floor(rng() * 16).toString(16);
  return out;
}

interface Plan {
  at: number;
  branch: string;
  commit: string;
  /** Index of the main commit the run is based on (for PRs, filled in while replaying in time order). */
  mainIndex: number;
  incident: boolean;
}

interface RunContext {
  hour: number;
  date: Date;
  mainIndex: number;
  branch: string;
  incident: boolean;
  pairTriggered: boolean;
  regressionIndex: number;
  recoveredFrom: number;
  recoveredTo: number;
}

export function simulate(options: SimulationOptions = {}): Simulation {
  const seed = options.seed ?? 1;
  const days = Math.max(4, options.days ?? 14);
  const end = options.end ?? new Date();
  const rng = mulberry32(seed);

  const tests: TestDef[] = SUITE.flatMap((suiteFile) =>
    suiteFile.titles.map((title) => ({
      id: idOf(suiteFile.project, suiteFile.file, suiteFile.describe, title),
      project: suiteFile.project,
      file: suiteFile.file,
      describe: suiteFile.describe,
      title,
      baseMs: suiteFile.project === 'api' ? 80 + Math.floor(rng() * 800) : 700 + Math.floor(rng() * 5000),
    })),
  );

  // ---- schedule ----
  const startOfEndDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  const plans: Plan[] = [];
  const mainCommits: string[] = [];
  const incidentDay = Math.floor(days * 0.6);
  const prBreakDay = Math.floor(days * 0.55);

  for (let d = 0; d < days; d++) {
    const dayStart = startOfEndDay - (days - 1 - d) * DAY_MS;
    [9 * 60 + 10, 11 * 60 + 25, 13 * 60 + 40, 15 * 60 + 55, 18 * 60 + 10].forEach((minutes, slot) => {
      const commit = sha(rng);
      mainCommits.push(commit);
      plans.push({
        at: dayStart + (minutes + Math.floor((rng() - 0.5) * 40)) * MINUTE_MS,
        branch: 'main',
        commit,
        mainIndex: mainCommits.length - 1,
        incident: d === incidentDay && slot === 2,
      });
    });
    // The nightly build runs on the head of main.
    plans.push({
      at: dayStart + (23 * 60 + 30) * MINUTE_MS,
      branch: 'main',
      commit: mainCommits[mainCommits.length - 1] ?? '',
      mainIndex: mainCommits.length - 1,
      incident: false,
    });
    for (let p = 0; p < 4; p++) {
      const branch = PR_BRANCHES[Math.floor(rng() * PR_BRANCHES.length)] ?? 'feature/x';
      plans.push({ at: dayStart + (9 * 60 + Math.floor(rng() * 600)) * MINUTE_MS, branch, commit: sha(rng), mainIndex: -1, incident: false });
    }
    if (d === prBreakDay) {
      for (const minutes of [10 * 60 + 30, 14 * 60 + 45]) {
        plans.push({ at: dayStart + minutes * MINUTE_MS, branch: PR_BREAK_BRANCH, commit: sha(rng), mainIndex: -1, incident: false });
      }
    }
  }
  plans.sort((a, b) => a.at - b.at);

  const regressionIndex = Math.floor(mainCommits.length * 0.72);
  const recoveredFrom = 12;
  const recoveredTo = 15;

  // ---- execution, in time order ----
  const runs: Run[] = [];
  const incidents: string[] = [];
  let runNumber = 0;
  let latestMainIndex = 0;

  const execute = (plan: Plan, at: number, attempt: number, runId: string, incident: boolean): Run => {
    const date = new Date(at);
    const context: RunContext = {
      hour: date.getUTCHours(),
      date,
      mainIndex: plan.mainIndex,
      branch: plan.branch,
      incident,
      pairTriggered: rng() < PAIR_RATE,
      regressionIndex,
      recoveredFrom,
      recoveredTo,
    };
    const records: TestRecord[] = tests.map((test) =>
      makeRecord(test.project, test.file, `${test.describe}${TITLE_SEPARATOR}${test.title}`, attemptsFor(test, context, rng)),
    );
    return { runId, attempt, commit: plan.commit, branch: plan.branch, startedAt: date.toISOString(), tests: records };
  };

  for (const plan of plans) {
    if (plan.at > end.getTime()) continue;
    if (plan.branch === 'main') latestMainIndex = Math.max(latestMainIndex, plan.mainIndex);
    else plan.mainIndex = latestMainIndex;

    runNumber++;
    const runId = String(11873400000 + runNumber * 17);
    const run = execute(plan, plan.at, 1, runId, plan.incident);
    runs.push(run);
    if (plan.incident) incidents.push(runKey(run));

    // Someone re-runs about half of the red main builds, hoping it was a fluke.
    const red = run.tests.some((t) => t.outcome === 'fail');
    const rerunAt = plan.at + 25 * MINUTE_MS;
    if (plan.branch === 'main' && red && rng() < 0.5 && rerunAt <= end.getTime()) {
      runs.push(execute(plan, rerunAt, 2, runId, false));
    }
  }
  runs.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));

  const day = (offset: number) => new Date(end.getTime() + offset * DAY_MS).toISOString();
  const quarantine: QuarantineManifest = {
    version: 1,
    entries: [
      { testId: PLANTED.flakyData, owner: '@acme/payments', reason: 'Flaky: failed 5 of 70 main runs.', ticket: 'QA-1301', quarantinedAt: day(-30), expiresAt: day(-4) },
      { testId: PLANTED.releasable, owner: '@acme/identity', reason: 'Flaky: failed 4 of 61 main runs.', ticket: 'QA-1287', quarantinedAt: day(-25), expiresAt: day(3) },
      { testId: PLANTED.stale, owner: '@acme/payments', reason: 'Flaky: failed 6 of 58 main runs.', ticket: 'QA-1199', quarantinedAt: day(-40), expiresAt: day(-26) },
    ],
  };

  return {
    end: end.toISOString(),
    tests,
    runs,
    codeowners: CODEOWNERS,
    quarantine,
    truth: {
      flaky: [PLANTED.flakyTimeout, PLANTED.flakyScroll, PLANTED.flakyNetwork, PLANTED.flakyData, PLANTED.timeDependent, PLANTED.pairA, PLANTED.pairB],
      lowRate: [PLANTED.lowRate],
      broken: [{ testId: PLANTED.regression, commit: mainCommits[regressionIndex] ?? '' }],
      recovered: [PLANTED.recovered],
      timeDependent: [PLANTED.timeDependent],
      coFailing: [PLANTED.pairA, PLANTED.pairB],
      incidents,
      prBreak: { branch: PR_BREAK_BRANCH, testIds: tests.filter((t) => PR_BREAK_FILES.has(t.file)).map((t) => t.id) },
      quarantine: { release: [PLANTED.releasable], escalate: [PLANTED.flakyData], removeStale: [PLANTED.stale] },
    },
  };
}

function attemptsFor(test: TestDef, ctx: RunContext, rng: Rng): Attempt[] {
  const jitter = (ms: number) => Math.round(ms * (0.8 + 0.4 * rng()));
  const pass = (): Attempt => ({ status: 'passed', durationMs: jitter(test.baseMs) });
  const fail = (error: string, durationMs = jitter(test.baseMs)): Attempt => ({ status: 'failed', durationMs, error });
  const failEveryAttempt = (error: () => string, durationMs?: () => number): Attempt[] =>
    Array.from({ length: MAX_ATTEMPTS }, () => fail(error(), durationMs?.()));
  const timeoutMs = () => 5000 + Math.round(rng() * 300);

  if (ctx.incident && rng() < 0.85) {
    return failEveryAttempt(() =>
      test.project === 'api'
        ? 'Error: connect ECONNREFUSED 10.0.3.12:5432\n    at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1611:16)'
        : `Error: page.goto: net::ERR_CONNECTION_REFUSED at https://staging.acme.test/${test.describe.toLowerCase().replace(/\s+/g, '-')}`,
    );
  }
  if (ctx.branch === PR_BREAK_BRANCH && PR_BREAK_FILES.has(test.file)) {
    return failEveryAttempt(
      () => "Error: expect(locator).toBeVisible() failed\n\nLocator: getByRole('searchbox', { name: 'Search' })\nExpected: visible\nReceived: <element(s) not found>\nTimeout: 5000ms",
      timeoutMs,
    );
  }
  if (test.id === PLANTED.regression && ctx.mainIndex >= ctx.regressionIndex) {
    return failEveryAttempt(
      () => "Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByTestId('order-total')\nExpected: \"€90.00\"\nReceived: \"€100.00\"\nTimeout: 5000ms",
      timeoutMs,
    );
  }
  if (test.id === PLANTED.recovered && ctx.mainIndex >= ctx.recoveredFrom && ctx.mainIndex <= ctx.recoveredTo) {
    return failEveryAttempt(() => "Error: locator.fill: Error: strict mode violation: getByLabel('Max price') resolved to 2 elements");
  }
  if (test.id === PLANTED.timeDependent && (ctx.hour === 23 || ctx.hour === 0) && rng() < 0.85) {
    const today = ctx.date.toISOString().slice(0, 10);
    const tomorrow = new Date(ctx.date.getTime() + DAY_MS).toISOString().slice(0, 10);
    const minute = String(ctx.date.getUTCMinutes()).padStart(2, '0');
    return failEveryAttempt(
      () => `Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByTestId('session-expiry')\nExpected: "${tomorrow} 00:${minute}"\nReceived: "${today} 23:${minute}"\nTimeout: 5000ms`,
      timeoutMs,
    );
  }
  if ((test.id === PLANTED.pairA || test.id === PLANTED.pairB) && ctx.pairTriggered) {
    const n = 2 + Math.floor(rng() * 90);
    return [
      fail(`Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByTestId('display-name')\nExpected: "Alex ${n}"\nReceived: "Alex ${n - 1}"\nTimeout: 5000ms`, timeoutMs()),
      pass(),
    ];
  }

  const rate = FLAKE_RATES.get(test.id);
  if (rate !== undefined) {
    const attempts: Attempt[] = [];
    while (attempts.length < MAX_ATTEMPTS) {
      if (rng() < rate) {
        attempts.push(flakyFailure(test.id, rng, timeoutMs, jitter(test.baseMs)));
      } else {
        attempts.push(pass());
        break;
      }
    }
    return attempts;
  }
  return [pass()];
}

function flakyFailure(id: string, rng: Rng, timeoutMs: () => number, normalMs: number): Attempt {
  const failed = (error: string, durationMs: number): Attempt => ({ status: 'failed', durationMs, error });
  switch (id) {
    case PLANTED.flakyTimeout:
      return {
        status: 'timedOut',
        durationMs: timeoutMs(),
        error:
          "TimeoutError: locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Pay now' })\n" +
          '    - locator resolved to <button disabled type="submit">Pay now</button>\n    - element is not enabled',
      };
    case PLANTED.flakyScroll:
      return failed("Error: expect(locator).toHaveCount(expected) failed\n\nLocator: getByTestId('product-card')\nExpected: 40\nReceived: 20\nTimeout: 5000ms", timeoutMs());
    case PLANTED.flakyNetwork:
      return failed(`Error: socket hang up\n    at TLSSocket.socketOnEnd (node:_http_client:${520 + Math.floor(rng() * 8)}:23)`, normalMs);
    case PLANTED.flakyData: {
      const n = 2 + Math.floor(rng() * 6);
      return failed(`Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: ${n}\nReceived: ${n - 1}`, normalMs);
    }
    default:
      return failed('AssertionError: expected 200 to equal 429', normalMs);
  }
}
