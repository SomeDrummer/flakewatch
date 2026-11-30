# How flakewatch decides

This page explains every number in the report, so that a team can argue with the method rather than with the tool. Every threshold is a config option; defaults are in brackets.

## What is observed

- **Window.** Only runs from the last `windowDays` [14] days count. Old evidence ages out on its own.
- **Baseline branch.** Rates are computed on `mainBranches` [`main`, `master`] only. A failure on a pull request may be caused by the change under review, so it is not evidence against the test. A pass *on retry* on a pull request is different: the same code failed and then passed, so it is recorded as supporting evidence (`prRetryPasses`), but never used for the rate.
- **Observation.** A main-branch run, outside infrastructure incidents, in which the test ran. Skipped and interrupted attempts are not observations.
- **Outcome of a test in a run**, from its attempts: *pass*, *flaky* (failed, then passed on retry), *fail* (the last attempt failed) or *skip*.

## Infrastructure incidents

A run is an incident when at least `infraIncident.minFailedTests` [10] tests fail, at least `minSameSignatureShare` [60%] of them with the same error signature, and that error is in `categories` [network, crash, timeout]. The whole run is left out of the statistics and listed in its own section.

The category condition matters: forty tests failing with the same *assertion* is a change that broke a shared page, not an outage, and must not be explained away.

## Error signatures

Errors are reduced to a signature so that the same failure groups together: ANSI codes, stack frames and Playwright's `Call log:` header are dropped, the first two remaining lines are kept, and changing values are replaced (`<n>`, `<uuid>`, `<timestamp>`, `<date>`, `<ip>`, `<hex>`, URL paths). The port after an IP is kept, because it says which service was down.

The category comes from the raw message, first match wins: crash, network, assertion, timeout, other. A Playwright web-first assertion is an *assertion*, even though its message mentions a timeout.

## Flake evidence

Walking a test's observations in time order:

| Pattern | Meaning | Counts as |
| --- | --- | --- |
| *flaky* outcome | failed, then passed on retry | a flake event (`passed-on-retry`) |
| 1 to `brokenStreak`−1 [2] failures, then a pass | failed with no fix in between | one flake event per failure (`intermittent-failure`), and a red main build each |
| `brokenStreak` [3] or more failures, still going | a regression | **broken**: not flakiness |
| `brokenStreak` or more failures, then passes again | a regression that was fixed | `recoveredBreakages`: not flakiness |
| fewer than `brokenStreak` failures at the very end | not decided yet | `pendingFailures`: suspected, not an event |

For a broken test, the **suspect commit** is the commit of the first run of the current failing streak, and the **last good commit** is the run before it.

## Classification

In this order:

1. **broken**: a failing streak of `brokenStreak` [3] or more that is still going.
2. **insufficient-data**: fewer than `minRuns` [10] observations.
3. **flaky**: at least `flaky.minEvents` [2] flake events **and** the lower bound of the 95% Wilson interval of the flake rate is at least `flaky.minLowerBound` [1%].
4. **suspected**: some evidence (a flake event, a pass on retry on a pull request, or pending failures), but not enough for *flaky*.
5. **stable**: none of the above.

### Why a confidence interval

A naive rate overreacts to small samples: one failure in three runs is "33% flaky". The Wilson score interval gives the range the true rate plausibly lies in, and requiring its *lower* bound to clear the threshold means a test is only called flaky when the data supports it. With 100 observations, that takes about 3 failures; with 20, about 2 is enough if the rate is high.

## Impact

- **Red main builds**: intermittent failures on main. Each one blocked the branch and was probably re-run.
- **CI time lost**: the duration of every failed attempt in a flake event, plus `pipelineMinutes` [15] for every red main build (the cost of re-running the pipeline).

Tests are ranked by CI time lost, then by number of events. Raw failure counts are a poor ranking: a test that passes on retry costs seconds; one that turns main red costs a pipeline and someone's attention.

## Hints

- **Category**: the dominant error category of the test's flake events.
- **Time of day**: at least `hints.timeOfDayMinEvents` [5] events, and at least `timeOfDayMinShare` [80%] of them inside a `timeOfDayWindowHours` [3] hour window (UTC), where that share is also at least twice the share of the test's *runs* in that window. The comparison with runs matters: most runs happen in working hours, so most failures do too.
- **Fails together**: two tests with at least `coFailureMinShared` [3] flake events in the same runs and a Jaccard similarity of at least `coFailureMinJaccard` [0.6]. Usually shared state or a dependency on test order.

## Quarantine policy

- Only **flaky** tests are added. Broken tests are real failures; quarantining them hides a bug.
- The quarantine is a **budget**: at most `quarantine.maxShareOfSuite` [5%] of the suite. When it is full, the most expensive tests win and the rest are reported as *over budget*.
- Every entry **expires** after `ttlDays` [14]. An expired entry is escalated to its owner, never renewed silently.
- A test is **released** after `releaseAfterCleanRuns` [20] clean main runs in a row, and only if the window no longer classifies it as flaky. A short clean streak alone is not proof: a test that fails 6% of the time passes 20 runs in a row about a third of the time.
- Entries for tests that no longer exist are removed.
- Quarantined tests should keep running, without blocking merges, so that there is evidence to release them.

The tool proposes changes in `quarantine.next.json`; it only overwrites the manifest with `--write-quarantine`. The intended flow is a bot opening a pull request that a human reviews.

## Pull-request triage

For each failure in the run under review, first match wins:

1. The run is an infrastructure incident → **infra**, re-run it.
2. The test is quarantined → **quarantined**.
3. The test is failing on main (broken, or pending failures) → **broken on main**.
4. The test is flaky **and** this error matches one of its usual signatures → **known flaky**.
5. Otherwise → **new failure**, blocking. That includes a known flaky test failing in a new way, a suspected test, and a test with no history.

The run under triage is removed from the history before analysing, so it is never its own evidence. The command exits with 1 when any failure blocks.

## Configuration

Pass a JSON file with `--config`. Unknown options and wrong types are errors, so a typo cannot silently fall back to a default. See `examples/flakewatch.config.json`.

`ownership.pathPrefixes` maps a project to the prefix that turns report paths into repository paths, because Playwright reports paths relative to its `testDir`, while CODEOWNERS uses paths from the repository root.
