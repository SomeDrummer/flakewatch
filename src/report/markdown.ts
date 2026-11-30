import type { Analysis, TestAnalysis } from '../analyze.ts';
import { shortSha } from '../model.ts';
import type { Decision, PolicyResult } from '../policy.ts';
import type { TriageResult, Verdict } from '../triage.ts';
import { cell, code, dateTime, day, duration, percent } from './format.ts';

export function renderReport(analysis: Analysis, policy: PolicyResult, options: { topN: number }): string {
  const lines: string[] = [];
  const { window, runs, totals } = analysis;
  const byId = new Map(analysis.tests.map((t) => [t.id, t]));
  const quarantined = new Set(policy.quarantinedBefore);

  lines.push('# Flaky test report', '');
  lines.push(
    `${day(window.from)} to ${day(window.to)} (${window.days} days) · ${runs.total} CI runs ` +
      `(${runs.main} on main, ${runs.pullRequest} on pull requests) · ${analysis.suiteSize} tests`,
    '',
  );
  lines.push('| | |', '| --- | ---: |');
  lines.push(`| Flaky tests | **${totals.flaky}** |`);
  lines.push(`| Suspected, not enough evidence yet | ${totals.suspected} |`);
  lines.push(`| Broken on main | **${totals.broken}** |`);
  lines.push(`| Red main builds caused by intermittent failures | ${totals.redMainBuilds} |`);
  lines.push(`| CI time lost to flakiness | ${duration(totals.minutesLost)} |`);
  lines.push(`| Runs excluded as infrastructure incidents | ${runs.excluded} |`);
  lines.push(`| Quarantine budget | ${policy.budget.used} of ${policy.budget.limit} |`);
  lines.push('');

  const flaky = analysis.tests.filter((t) => t.classification === 'flaky').slice(0, options.topN);
  lines.push('## Top flaky tests by impact', '');
  if (flaky.length === 0) {
    lines.push('No test meets the bar for flaky in this window.', '');
  } else {
    lines.push('| # | Test | Owner | Flake rate (95% CI) | Red builds | CI time lost | Main failure |');
    lines.push('| ---: | --- | --- | --- | ---: | ---: | --- |');
    flaky.forEach((t, index) => {
      const tag = quarantined.has(t.id) ? ' *(quarantined)*' : '';
      lines.push(
        `| ${index + 1} | ${testCell(t)}${tag} | ${owners(t)} | ${percent(t.flakeRate)} ` +
          `(${percent(t.flakeRateCI.low)}–${percent(t.flakeRateCI.high)}) · ${t.flakeEvents}/${t.observedRuns} | ` +
          `${t.redMainBuilds} | ${duration(t.minutesLost)} | ${t.topSignature ? code(t.topSignature.signature, 70) : '–'} |`,
      );
    });
    lines.push('');
    const withHints = flaky.filter((t) => t.hints.length > 0);
    if (withHints.length > 0) {
      lines.push('### Where to start looking', '');
      for (const t of withHints) {
        lines.push(`- **${cell(t.title)}**`);
        for (const hint of t.hints) lines.push(`  - ${hint}`);
      }
      lines.push('');
    }
  }

  const suspected = analysis.tests.filter((t) => t.classification === 'suspected');
  if (suspected.length > 0) {
    lines.push('## Suspected', '');
    lines.push('Failed intermittently, but not often enough to be sure. Watch them; do not quarantine yet.', '');
    lines.push('| Test | Owner | Evidence |', '| --- | --- | --- |');
    for (const t of suspected) {
      const evidence = [
        t.flakeEvents > 0 ? `${t.flakeEvents} intermittent failure(s) in ${t.observedRuns} main runs` : null,
        t.prRetryPasses > 0 ? `passed on retry in ${t.prRetryPasses} PR run(s)` : null,
        t.pendingFailures > 0 ? `failed in the last ${t.pendingFailures} main run(s)` : null,
      ].filter(Boolean).join('; ');
      lines.push(`| ${testCell(t)} | ${owners(t)} | ${evidence} |`);
    }
    lines.push('');
  }

  const broken = analysis.tests.filter((t) => t.broken);
  if (broken.length > 0) {
    lines.push('## Broken on main: fix or revert, do not quarantine', '');
    lines.push('These tests fail in every recent run. That is a regression, not flakiness.', '');
    lines.push('| Test | Owner | Failing since | Suspect commit | Last good commit | Main failure |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const t of broken) {
      const info = t.broken;
      if (!info) continue;
      const lastFailure = info.signature;
      lines.push(
        `| ${testCell(t)} | ${owners(t)} | ${dateTime(info.since)} (${info.failingRuns} runs) | \`${shortSha(info.suspectCommit)}\` | ` +
          `${info.lastGoodCommit ? `\`${shortSha(info.lastGoodCommit)}\`` : '–'} | ${lastFailure ? code(lastFailure, 60) : '–'} |`,
      );
    }
    lines.push('');
  }

  if (analysis.incidents.length > 0) {
    lines.push('## Infrastructure incidents (excluded from the statistics)', '');
    lines.push('| Run | Branch | Started | Failed tests | Shared error |', '| --- | --- | --- | ---: | --- |');
    for (const incident of analysis.incidents) {
      lines.push(
        `| ${incident.runKey} @ \`${shortSha(incident.commit)}\` | ${cell(incident.branch)} | ${dateTime(incident.startedAt)} | ` +
          `${incident.failedTests} of ${incident.totalTests} | ${code(incident.signature, 70)} (${incident.category}) |`,
      );
    }
    lines.push('');
  }

  lines.push(...renderQuarantine(policy, byId));

  const teams = new Map<string, { flaky: number; suspected: number; broken: number; minutes: number }>();
  for (const t of analysis.tests) {
    if (t.classification !== 'flaky' && t.classification !== 'suspected' && t.classification !== 'broken') continue;
    const team = t.owners[0] ?? 'unowned';
    const row = teams.get(team) ?? { flaky: 0, suspected: 0, broken: 0, minutes: 0 };
    if (t.classification === 'flaky') row.flaky++;
    if (t.classification === 'suspected') row.suspected++;
    if (t.classification === 'broken') row.broken++;
    row.minutes += t.minutesLost;
    teams.set(team, row);
  }
  if (teams.size > 0) {
    lines.push('## By owner', '');
    lines.push('| Owner | Flaky | Suspected | Broken | CI time lost |', '| --- | ---: | ---: | ---: | ---: |');
    for (const [team, row] of [...teams].sort((a, b) => b[1].minutes - a[1].minutes)) {
      lines.push(`| ${team} | ${row.flaky} | ${row.suspected} | ${row.broken} | ${duration(row.minutes)} |`);
    }
    lines.push('');
  }

  lines.push('---', '');
  lines.push(
    `Generated by flakewatch at ${dateTime(analysis.generatedAt)}. A test is flaky when the lower bound of its 95% ` +
      'confidence interval clears the threshold, counting only main-branch runs outside infrastructure incidents. ' +
      'See docs/methodology.md.',
  );
  return lines.join('\n') + '\n';
}

function renderQuarantine(policy: PolicyResult, byId: Map<string, TestAnalysis>): string[] {
  const lines: string[] = ['## Quarantine changes (proposed)', ''];
  const of = <A extends Decision['action']>(action: A) =>
    policy.decisions.filter((d): d is Extract<Decision, { action: A }> => d.action === action);
  const title = (testId: string) => {
    const test = byId.get(testId);
    return test ? `**${cell(test.title)}** · \`${cell(test.file)}\`` : `\`${cell(testId)}\``;
  };

  const adds = of('add');
  const releases = of('release');
  const escalations = of('escalate');
  const stale = of('remove-stale');
  const overBudget = of('over-budget');

  if (policy.decisions.length === 0) {
    lines.push('No changes.', '');
    return lines;
  }
  lines.push(`Budget: ${policy.budget.used} of ${policy.budget.limit} quarantine slots used after these changes.`, '');

  if (adds.length > 0) {
    lines.push('**Add.** Each one needs a ticket before this change is merged.', '');
    for (const d of adds) lines.push(`- ${title(d.testId)} → ${d.entry.owner}, expires ${day(d.entry.expiresAt)}. ${d.entry.reason}`);
    lines.push('');
  }
  if (releases.length > 0) {
    lines.push('**Release.** Clean on main and no longer flaky in the window.', '');
    for (const d of releases) lines.push(`- ${title(d.testId)}: ${d.cleanRuns} clean main runs in a row${d.entry.ticket ? `, close ${d.entry.ticket}` : ''}.`);
    lines.push('');
  }
  if (escalations.length > 0) {
    lines.push('**Overdue.** The quarantine expired: the owner must fix the test or renew it with a reason.', '');
    for (const d of escalations) {
      lines.push(`- ${title(d.testId)} → ${d.entry.owner}: expired ${d.daysOverdue} day(s) ago${d.entry.ticket ? ` (${d.entry.ticket})` : ', no ticket'}.`);
    }
    lines.push('');
  }
  if (stale.length > 0) {
    lines.push('**Remove.** No longer in the suite (deleted or renamed).', '');
    for (const d of stale) lines.push(`- \`${cell(d.testId)}\``);
    lines.push('');
  }
  if (overBudget.length > 0) {
    lines.push('**Over budget.** Flaky, but the quarantine is full. These need a fix, not a place in the quarantine.', '');
    for (const d of overBudget) lines.push(`- ${title(d.testId)}: ${duration(d.minutesLost)} of CI lost.`);
    lines.push('');
  }
  return lines;
}

const VERDICT_LABELS: Record<Verdict, string> = {
  'new-failure': '**New failure**',
  'known-flaky': 'Known flaky',
  'broken-on-main': 'Broken on main',
  quarantined: 'Quarantined',
  infra: 'Infrastructure',
};

export function renderTriage(result: TriageResult): string {
  const { run, failures, passedOnRetry, blocking } = result;
  const lines: string[] = [`## Test triage: ${cell(run.branch)} @ \`${shortSha(run.commit)}\``, ''];
  const known = failures.length - blocking;

  if (failures.length === 0) {
    lines.push(`All ${result.totalTests} tests passed.`);
  } else if (blocking > 0) {
    lines.push(
      `**${blocking} failure(s) need attention** before merging.` +
        (known > 0 ? ` ${known} other failure(s) are known issues and do not block.` : ''),
    );
  } else {
    lines.push(`**No failures need attention.** ${known} failure(s) are known issues that do not block this change.`);
  }
  lines.push('');

  if (failures.length > 0) {
    lines.push('| Test | Verdict | Why | Error |', '| --- | --- | --- | --- |');
    for (const failure of failures) {
      lines.push(
        `| **${cell(failure.title)}**<br>\`${cell(failure.file)}\` | ${VERDICT_LABELS[failure.verdict]} | ${cell(failure.reason)} | ` +
          `${failure.signature ? code(failure.signature, 60) : '–'} |`,
      );
    }
    lines.push('');
  }

  if (passedOnRetry.length > 0) {
    lines.push(`<details><summary>Passed on retry (${passedOnRetry.length})</summary>`, '');
    for (const item of passedOnRetry) {
      lines.push(`- ${cell(item.title)} · \`${cell(item.file)}\`${item.knownFlaky ? ' (known flaky)' : ' (not known as flaky: worth a look)'}`);
    }
    lines.push('', '</details>', '');
  }
  lines.push('<sub>Generated by flakewatch from the history of main.</sub>');
  return lines.join('\n') + '\n';
}

function testCell(test: TestAnalysis): string {
  return `**${cell(test.title)}**<br>\`${cell(test.file)}\` · ${cell(test.project)}`;
}

function owners(test: TestAnalysis): string {
  return test.owners.length > 0 ? test.owners.join(', ') : '*unowned*';
}
