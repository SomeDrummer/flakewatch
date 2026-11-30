import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze } from '../../src/analyze.ts';
import { DEFAULT_CONFIG } from '../../src/config.ts';
import { applyPolicy, EMPTY_MANIFEST } from '../../src/policy.ts';
import { renderReport, renderTriage } from '../../src/report/markdown.ts';
import { slackPayload } from '../../src/report/slack.ts';
import { triage } from '../../src/triage.ts';
import { after, passes, record, timelines } from '../helpers.ts';

const runs = timelines({
  'checkout | pays with <b>card</b>': `${passes(9)}F`.repeat(4) + 'P',
  broken: `${passes(20)}FFFF`,
  fine: passes(24),
});
const now = after(runs);
const analysis = analyze(runs, DEFAULT_CONFIG, { now });
const policy = applyPolicy(analysis, EMPTY_MANIFEST, DEFAULT_CONFIG, now);

test('the report has every section, and escapes table cells', () => {
  const markdown = renderReport(analysis, policy, { topN: 10 });
  for (const heading of ['# Flaky test report', '## Top flaky tests by impact', '## Broken on main', '## Quarantine changes (proposed)', '## By owner']) {
    assert.ok(markdown.includes(heading), `missing "${heading}"`);
  }
  assert.ok(markdown.includes('checkout \\| pays with'), 'pipes inside cells must be escaped');
  assert.ok(markdown.includes('`c20`'), 'shows the suspect commit');
});

test('the report says so when nothing is flaky', () => {
  const quiet = analyze(timelines({ fine: passes(20) }), DEFAULT_CONFIG, { now });
  const markdown = renderReport(quiet, applyPolicy(quiet, EMPTY_MANIFEST, DEFAULT_CONFIG, now), { topN: 10 });
  assert.ok(markdown.includes('No test meets the bar for flaky'));
  assert.ok(markdown.includes('No changes.'));
});

test('the Slack payload is valid Block Kit and escapes mrkdwn', () => {
  const payload = slackPayload(analysis, policy, { reportUrl: 'https://ci.example/report' });
  assert.match(payload.text, /1 flaky, 1 broken on main/);
  const text = JSON.stringify(payload.blocks);
  assert.ok(text.includes('&lt;b&gt;card&lt;/b&gt;'));
  assert.ok(text.includes('<https://ci.example/report|Full report>'));
});

test('the triage comment leads with what needs attention', () => {
  const run = { ...runs[0]!, runId: 'pr', branch: 'feature/x', tests: [record('fine', 'F'), record('broken', 'F')].filter((r) => r !== null) };
  const markdown = renderTriage(triage(run, analysis, EMPTY_MANIFEST, DEFAULT_CONFIG));
  assert.match(markdown, /\*\*1 failure\(s\) need attention\*\* before merging\. 1 other failure\(s\) are known issues/);
  assert.ok(markdown.indexOf('New failure') < markdown.indexOf('Broken on main'));
});
