# flakewatch

[![CI](https://github.com/SomeDrummer/flakewatch/actions/workflows/ci.yml/badge.svg)](https://github.com/SomeDrummer/flakewatch/actions/workflows/ci.yml)

Finds, ranks and quarantines flaky tests from CI history, and tells the author of a pull request which red tests are actually theirs.

> A portfolio project, built from scratch. It runs on a simulated CI history with planted problems, and its test suite checks that it finds those problems and nothing else.

## The problem

A suite with flaky tests teaches a team to press "re-run" until it goes green. Re-running hides two different things: tests that fail at random, and real breakages that someone hopes are random. Both erode trust in CI, and they need opposite answers: one needs a fix in the test, the other a fix (or a revert) in the product.

flakewatch reads the history of CI runs and separates them, with numbers a team can argue with.

## What it does

- **Ingests** JUnit XML (including the Surefire retry elements that many runners emit) and Playwright JSON into an append-only history. Ingesting the same CI run twice is a no-op.
- **Classifies** every test over a rolling window: *flaky*, *suspected*, *broken on main*, *stable* or *insufficient data*. A test is only called flaky when the lower bound of the 95% confidence interval of its flake rate clears the threshold, so one failure in three runs is not "33% flaky".
- **Keeps noise out of the numbers.** Runs where many tests fail with the same network, crash or timeout error are reported as infrastructure incidents and excluded. Failures on pull requests are not counted, since the change under review may have caused them.
- **Separates flakiness from regressions.** A test that keeps failing is reported as broken, with the commit that started it, never as flaky. A breakage that was fixed is not counted as flakiness either.
- **Ranks by cost**: red main builds and CI time lost, not raw failure counts.
- **Points at a cause**: the dominant error signature, failures concentrated at a time of day, and tests that fail in the same runs.
- **Proposes quarantine changes** with owners from CODEOWNERS, expiry dates, release rules and a budget. It never quarantines a broken test.
- **Triages a pull request run**: each failure is a *new failure* (blocking) or a known issue (known flaky, broken on main, quarantined, infrastructure). A known flaky test failing with an unusual error counts as new.
- **Reports** as Markdown (PR comments and the GitHub job summary), JSON, and a Slack Block Kit message.

See it on a simulated history: [the report](docs/sample-report.md), [triage of a pull request that broke the search page](docs/sample-triage-broken-pr.md) and [triage of an ordinary pull request](docs/sample-triage-clean-pr.md).

## Quick start

Requires Node 22.18 or newer. There are no runtime dependencies.

```bash
npm install
npm run demo
```

The demo simulates two weeks of CI for a 105-test suite, ingests it, analyses it and triages two pull requests. The output goes to `out/demo/`.

## Usage

```bash
# After every CI run on main (run metadata defaults to the GitHub Actions environment)
node src/cli.ts ingest results.json junit.xml --project api --history history.ndjson

# On a schedule: report, Slack message and proposed quarantine changes
node src/cli.ts analyze --history history.ndjson --config flakewatch.config.json \
  --quarantine quarantine.json --codeowners .github/CODEOWNERS --out-dir report

# On a pull request: exits 1 only if a failure is likely caused by the change
node src/cli.ts triage results.json --history history.ndjson --quarantine quarantine.json --out triage.md
```

| Command | Purpose |
| --- | --- |
| `ingest` | Add one run (report files plus metadata) or a backfill (`--manifest runs.json`) to the history |
| `analyze` | Write `report.md`, `report.json`, `slack.json` and `quarantine.next.json`; `--write-quarantine` updates the manifest, `--notify` posts to Slack |
| `triage` | Explain the failures of one run against the history of main |
| `simulate` | Generate a realistic CI history with known problems, as real report files |

Exit codes: `0` success, `1` triage found failures that need attention, `2` usage or input error.

[`examples/github-actions.yml`](examples/github-actions.yml) wires all of this into a repository: main builds feed the history, pull requests get a triage comment, and a scheduled job publishes the report, notifies Slack and opens a pull request with the quarantine changes for a human to review.

## How it decides

[docs/methodology.md](docs/methodology.md) defines every number in the report and every threshold. The short version:

- Evidence of flakiness is a test that **passed on retry**, or that **failed and then passed** in the next main run with no fix in between.
- **Three or more** failures in a row, still going, mean *broken*, not flaky.
- **Flaky** needs at least two events and a Wilson lower bound of at least 1%. Less evidence is *suspected*.
- **Impact** is CI time: the failed attempts, plus a full pipeline re-run for every red main build.

## Design decisions

- **Tested against ground truth.** The simulator models a team: five pushes to main a day, a nightly build, pull requests, people re-running half the red builds, CI retrying once. It plants flaky tests at several rates, a regression with a known commit, a breakage that gets fixed, a date-boundary bug that only fails at night, two tests sharing state, an infrastructure outage and a pull request that breaks a page. The tests check detection on one history end to end through real report files, then on 20 random histories: every planted flaky test is flagged, the suspect commit is right, the outage is found, and there are no false alarms.
- **Statistics instead of fixed counts.** A fixed "3 failures" threshold means different things with 10 runs and with 300. A confidence interval does not.
- **A quarantine is a budget with an expiry date, not a place to forget tests.** Every entry has an owner and a ticket, expires, and is released only when the evidence of the whole window agrees, not after a lucky streak.
- **Retries are fine only when they are measured.** Retrying hides flakiness from the build status; flakewatch records every retry, so the cost stays visible.
- **No runtime dependencies.** A small XML parser covers what test reports need. Fewer things to audit and update in a CI tool.
- **Strict inputs.** Unknown config options, malformed reports and missing run metadata are errors with a location, not silent defaults.

## Development

```bash
npm test             # unit and end-to-end tests, Node's built-in runner
npm run typecheck    # strict TypeScript
npm run test:coverage
npm run sample       # regenerate docs/sample-*.md; CI fails if they are out of date
```

```
src/
  ingest/        JUnit XML and Playwright JSON parsers, run manifests
  analyze.ts     classification, incidents, impact and hints
  policy.ts      quarantine rules
  triage.ts      pull-request triage
  report/        Markdown and Slack output
  simulate*.ts   the CI simulator and its report writers
  cli.ts
tests/
  unit/          one file per module
  e2e/           detection against ground truth, and the CLI
```

## Known limitations

- A test is identified by project, file and title; renaming a test starts a new history.
- Playwright's `test.fail()` (expected failures) is not modelled.
- The history is an NDJSON file. It is easy to cache and inspect, but a large organisation would want a database with retention.
- Hours of the day are in UTC.
- flakewatch is not published to npm: Node does not strip TypeScript types inside `node_modules`, so it runs from a checkout.
- The simulated history is realistic in shape, but it is not real data; the thresholds should be tuned against a real suite.

## License

MIT
