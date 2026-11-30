import type { Config } from './config.ts';
import { failedDurationMs, lastError, runKey } from './model.ts';
import type { Run, TestRecord } from './model.ts';
import { ownersFor } from './owners.ts';
import type { OwnerRule } from './owners.ts';
import { categorize, errorSignature } from './signature.ts';
import type { ErrorCategory } from './signature.ts';
import { wilson } from './stats.ts';
import type { Interval } from './stats.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export type Classification = 'broken' | 'flaky' | 'suspected' | 'stable' | 'insufficient-data';

/** One piece of evidence that a test is flaky. */
export interface FlakeEvent {
  runKey: string;
  commit: string;
  startedAt: string;
  /** passed-on-retry: failed, then passed in the same run. intermittent-failure: failed in a run, passed in the next. */
  kind: 'passed-on-retry' | 'intermittent-failure';
  signature: string | null;
  category: ErrorCategory | null;
  failedMs: number;
}

export interface BrokenInfo {
  since: string;
  suspectCommit: string;
  lastGoodCommit: string | null;
  failingRuns: number;
  /** Signature of the most recent failure. */
  signature: string | null;
}

export interface TestAnalysis {
  id: string;
  project: string;
  file: string;
  title: string;
  owners: string[];
  classification: Classification;
  /** Main-branch runs, outside infra incidents, in which the test ran. */
  observedRuns: number;
  flakeEvents: number;
  flakeRate: number;
  flakeRateCI: Interval;
  /** Times the test passed on retry in pull-request runs. Supporting evidence only. */
  prRetryPasses: number;
  /** Main builds that went red because of an intermittent failure of this test. */
  redMainBuilds: number;
  minutesLost: number;
  topSignature: { signature: string; category: ErrorCategory; count: number } | null;
  broken: BrokenInfo | null;
  /** Past streaks of consecutive failures that ended: real breakages that were fixed, not flakiness. */
  recoveredBreakages: number;
  /** Failures in the latest main runs, too few yet to call the test broken. */
  pendingFailures: number;
  /** Consecutive clean main runs at the end of the window. */
  cleanStreak: number;
  lastSeen: string;
  hints: string[];
  events: FlakeEvent[];
}

export interface InfraIncident {
  runKey: string;
  commit: string;
  branch: string;
  startedAt: string;
  failedTests: number;
  totalTests: number;
  signature: string;
  category: ErrorCategory;
}

export interface Analysis {
  generatedAt: string;
  window: { from: string; to: string; days: number };
  runs: { total: number; main: number; pullRequest: number; excluded: number };
  suiteSize: number;
  incidents: InfraIncident[];
  totals: { flaky: number; suspected: number; broken: number; redMainBuilds: number; minutesLost: number };
  /** Sorted by impact: CI minutes lost, then number of flake events. */
  tests: TestAnalysis[];
}

export interface AnalyzeOptions {
  now: Date;
  owners?: OwnerRule[];
}

interface Observation {
  run: Run;
  record: TestRecord;
}

export function analyze(allRuns: Run[], config: Config, options: AnalyzeOptions): Analysis {
  const to = options.now.getTime();
  const from = to - config.windowDays * DAY_MS;
  const runs = allRuns
    .filter((run) => {
      const time = Date.parse(run.startedAt);
      return time >= from && time <= to;
    })
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || runKey(a).localeCompare(runKey(b)));

  const incidents = runs
    .map((run) => detectIncident(run, config))
    .filter((incident): incident is InfraIncident => incident !== undefined);
  const excluded = new Set(incidents.map((incident) => incident.runKey));
  const mainBranches = new Set(config.mainBranches);

  const mainObservations = new Map<string, Observation[]>();
  const prRetryPasses = new Map<string, number>();
  const latest = new Map<string, Observation>();
  let mainRuns = 0;

  for (const run of runs) {
    const isMain = mainBranches.has(run.branch);
    if (isMain) mainRuns++;
    const isExcluded = excluded.has(runKey(run));
    for (const record of run.tests) {
      latest.set(record.id, { run, record });
      if (isExcluded || record.outcome === 'skip') continue;
      if (isMain) {
        const list = mainObservations.get(record.id);
        if (list) list.push({ run, record });
        else mainObservations.set(record.id, [{ run, record }]);
      } else if (record.outcome === 'flaky') {
        prRetryPasses.set(record.id, (prRetryPasses.get(record.id) ?? 0) + 1);
      }
    }
  }

  const ownerRules = options.owners ?? [];
  const tests = [...latest.values()].map(({ run, record }) =>
    analyzeTest(record, run.startedAt, mainObservations.get(record.id) ?? [], prRetryPasses.get(record.id) ?? 0, config, ownerRules),
  );
  addCoFailureHints(tests, config);
  tests.sort(byImpact);

  const count = (classification: Classification) => tests.filter((t) => t.classification === classification).length;
  const redRuns = new Set(
    tests.flatMap((t) => t.events.filter((e) => e.kind === 'intermittent-failure').map((e) => e.runKey)),
  );

  return {
    generatedAt: options.now.toISOString(),
    window: { from: new Date(from).toISOString(), to: options.now.toISOString(), days: config.windowDays },
    runs: { total: runs.length, main: mainRuns, pullRequest: runs.length - mainRuns, excluded: excluded.size },
    suiteSize: latest.size,
    incidents,
    totals: {
      flaky: count('flaky'),
      suspected: count('suspected'),
      broken: count('broken'),
      redMainBuilds: redRuns.size,
      minutesLost: round1(tests.reduce((sum, t) => sum + t.minutesLost, 0)),
    },
    tests,
  };
}

/**
 * A run is an infrastructure incident when many tests fail with the same network, crash or
 * timeout error. Those failures say nothing about the tests, so they are kept out of the stats.
 */
export function detectIncident(run: Run, config: Config): InfraIncident | undefined {
  const failed = run.tests.filter((t) => t.outcome === 'fail');
  if (failed.length < config.infraIncident.minFailedTests) return undefined;

  const groups = new Map<string, { count: number; category: ErrorCategory }>();
  for (const record of failed) {
    const error = lastError(record) ?? '';
    const signature = errorSignature(error);
    const group = groups.get(signature);
    if (group) group.count++;
    else groups.set(signature, { count: 1, category: categorize(error) });
  }
  const top = [...groups.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  if (!top) return undefined;
  const [signature, { count, category }] = top;
  if (count / failed.length < config.infraIncident.minSameSignatureShare) return undefined;
  if (!config.infraIncident.categories.includes(category)) return undefined;

  return {
    runKey: runKey(run),
    commit: run.commit,
    branch: run.branch,
    startedAt: run.startedAt,
    failedTests: failed.length,
    totalTests: run.tests.length,
    signature,
    category,
  };
}

function analyzeTest(
  record: TestRecord,
  lastSeen: string,
  observations: Observation[],
  prRetryPasses: number,
  config: Config,
  ownerRules: OwnerRule[],
): TestAnalysis {
  const events: FlakeEvent[] = [];
  let recoveredBreakages = 0;
  let pendingFailures = 0;
  let broken: BrokenInfo | null = null;

  let i = 0;
  while (i < observations.length) {
    const current = observations[i];
    if (!current) break;
    if (current.record.outcome === 'flaky') {
      events.push(toEvent(current, 'passed-on-retry'));
      i++;
      continue;
    }
    if (current.record.outcome !== 'fail') {
      i++;
      continue;
    }

    let end = i;
    while (end < observations.length && observations[end]?.record.outcome === 'fail') end++;
    const streak = observations.slice(i, end);
    const ongoing = end === observations.length;
    const first = streak[0];

    if (streak.length >= config.brokenStreak && first) {
      if (ongoing) {
        const latestError = lastError(streak[streak.length - 1]?.record ?? first.record);
        broken = {
          since: first.run.startedAt,
          suspectCommit: first.run.commit,
          lastGoodCommit: observations[i - 1]?.run.commit ?? null,
          failingRuns: streak.length,
          signature: latestError ? errorSignature(latestError) : null,
        };
      } else {
        recoveredBreakages++;
      }
    } else if (!ongoing) {
      // A short streak that ended with a pass: the test failed and then passed without being fixed.
      for (const observation of streak) events.push(toEvent(observation, 'intermittent-failure'));
    } else {
      // A short streak still going at the end is pending: it may become "broken" or turn out flaky.
      pendingFailures = streak.length;
    }
    i = end;
  }

  let cleanStreak = 0;
  for (let j = observations.length - 1; j >= 0 && observations[j]?.record.outcome === 'pass'; j--) cleanStreak++;

  const observedRuns = observations.length;
  const flakeEvents = events.length;
  const flakeRateCI = wilson(flakeEvents, observedRuns);

  let classification: Classification;
  if (broken) classification = 'broken';
  else if (observedRuns < config.minRuns) classification = 'insufficient-data';
  else if (flakeEvents >= config.flaky.minEvents && flakeRateCI.low >= config.flaky.minLowerBound) classification = 'flaky';
  else if (flakeEvents > 0 || prRetryPasses > 0 || pendingFailures > 0) classification = 'suspected';
  else classification = 'stable';

  const redMainBuilds = events.filter((e) => e.kind === 'intermittent-failure').length;
  const failedMs = events.reduce((sum, e) => sum + e.failedMs, 0);
  const minutesLost = round1(failedMs / 60_000 + redMainBuilds * config.pipelineMinutes);
  const topSignature = dominantSignature(events);

  const hints: string[] = [];
  if (topSignature) {
    const hint = CATEGORY_HINTS[topSignature.category];
    if (hint) hints.push(hint);
  }
  const timeHint = timeOfDayHint(events, observations, config);
  if (timeHint) hints.push(timeHint);
  if (prRetryPasses > 0) hints.push(`Also passed on retry in ${prRetryPasses} pull-request run(s).`);
  if (pendingFailures > 0) {
    hints.push(`Failed in the last ${pendingFailures} main run(s): it counts as broken after ${config.brokenStreak} in a row.`);
  }

  const repoPath = (config.ownership.pathPrefixes[record.project] ?? '') + record.file;

  return {
    id: record.id,
    project: record.project,
    file: record.file,
    title: record.title,
    owners: ownersFor(ownerRules, repoPath),
    classification,
    observedRuns,
    flakeEvents,
    flakeRate: observedRuns === 0 ? 0 : flakeEvents / observedRuns,
    flakeRateCI,
    prRetryPasses,
    redMainBuilds,
    minutesLost,
    topSignature,
    broken,
    recoveredBreakages,
    pendingFailures,
    cleanStreak,
    lastSeen,
    hints,
    events,
  };
}

const CATEGORY_HINTS: Record<ErrorCategory, string | null> = {
  timeout: 'Fails with timeouts: look for a race, or a wait on time instead of on a condition.',
  network: 'Fails with network errors: a dependency or the test environment is unstable.',
  assertion: 'Fails on assertions with changing values: check shared or time-dependent data, or a state the test does not wait for.',
  crash: 'Fails with crashes: check memory and resources on the CI runner.',
  other: null,
};

function toEvent(observation: Observation, kind: FlakeEvent['kind']): FlakeEvent {
  const error = lastError(observation.record);
  return {
    runKey: runKey(observation.run),
    commit: observation.run.commit,
    startedAt: observation.run.startedAt,
    kind,
    signature: error ? errorSignature(error) : null,
    category: error ? categorize(error) : null,
    failedMs: failedDurationMs(observation.record),
  };
}

function dominantSignature(events: FlakeEvent[]): TestAnalysis['topSignature'] {
  const groups = new Map<string, { category: ErrorCategory; count: number }>();
  for (const event of events) {
    if (!event.signature || !event.category) continue;
    const group = groups.get(event.signature);
    if (group) group.count++;
    else groups.set(event.signature, { category: event.category, count: 1 });
  }
  const top = [...groups.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  return top ? { signature: top[0], ...top[1] } : null;
}

/**
 * Flags tests whose failures cluster in a few hours of the day, compared with when the test runs.
 * Comparing with the test's own runs matters: most runs happen in working hours, so most
 * failures do too, and that alone means nothing.
 */
function timeOfDayHint(events: FlakeEvent[], observations: Observation[], config: Config): string | null {
  const { timeOfDayMinEvents, timeOfDayWindowHours: width, timeOfDayMinShare } = config.hints;
  if (events.length < timeOfDayMinEvents) return null;

  const hourOf = (iso: string) => new Date(iso).getUTCHours();
  const eventHours = events.map((e) => hourOf(e.startedAt));
  const runHours = observations.map((o) => hourOf(o.run.startedAt));
  const inWindow = (hour: number, start: number) => (hour - start + 24) % 24 < width;
  const shareOf = (hours: number[], start: number) => hours.filter((h) => inWindow(h, start)).length / Math.max(1, hours.length);

  let best = { start: 0, eventShare: -1, baseline: 1 };
  for (let start = 0; start < 24; start++) {
    const eventShare = shareOf(eventHours, start);
    const baseline = shareOf(runHours, start);
    if (eventShare > best.eventShare || (eventShare === best.eventShare && baseline < best.baseline)) {
      best = { start, eventShare, baseline };
    }
  }
  if (best.eventShare < timeOfDayMinShare || best.eventShare < 2 * best.baseline) return null;

  // Report the tightest span of hours inside the window that actually holds the failures.
  const offsets = eventHours.filter((h) => inWindow(h, best.start)).map((h) => (h - best.start + 24) % 24);
  const firstOffset = Math.min(...offsets);
  const lastOffset = Math.max(...offsets);
  const spanStart = (best.start + firstOffset) % 24;
  const spanEnd = (best.start + lastOffset + 1) % 24;
  const inSpan = (hour: number) => {
    const offset = (hour - best.start + 24) % 24;
    return offset >= firstOffset && offset <= lastOffset;
  };
  const failures = eventHours.filter(inSpan).length;
  const baseline = runHours.filter(inSpan).length / Math.max(1, runHours.length);
  return (
    `Time-dependent: ${failures} of ${eventHours.length} failures happened between ` +
    `${pad(spanStart)}:00 and ${pad(spanEnd)}:00 UTC, when only ${percent(baseline)} of its runs happen. ` +
    'Look for date, time-zone or day-boundary logic, in the test or in the product.'
  );
}

/** Tests that fail in the same runs, far more often than chance, usually share state or depend on order. */
function addCoFailureHints(tests: TestAnalysis[], config: Config): void {
  const { coFailureMinShared, coFailureMinJaccard } = config.hints;
  const candidates = tests.filter((t) => t.events.length >= coFailureMinShared);
  const runSets = candidates.map((t) => new Set(t.events.map((e) => e.runKey)));

  for (let a = 0; a < candidates.length; a++) {
    for (let b = a + 1; b < candidates.length; b++) {
      const setA = runSets[a];
      const setB = runSets[b];
      const testA = candidates[a];
      const testB = candidates[b];
      if (!setA || !setB || !testA || !testB) continue;
      let shared = 0;
      for (const key of setA) if (setB.has(key)) shared++;
      const union = setA.size + setB.size - shared;
      if (shared >= coFailureMinShared && shared / union >= coFailureMinJaccard) {
        testA.hints.push(coFailureHint(testB, shared));
        testB.hints.push(coFailureHint(testA, shared));
      }
    }
  }
}

function coFailureHint(other: TestAnalysis, shared: number): string {
  return `Fails in the same runs as "${other.title}" (${shared} times): look for shared state or a dependency on test order.`;
}

function byImpact(a: TestAnalysis, b: TestAnalysis): number {
  return b.minutesLost - a.minutesLost || b.flakeEvents - a.flakeEvents || a.id.localeCompare(b.id);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function pad(hour: number): string {
  return String(hour).padStart(2, '0');
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
