import type { Analysis } from '../analyze.ts';
import { shortSha } from '../model.ts';
import type { PolicyResult } from '../policy.ts';
import { duration, percent } from './format.ts';

/** Slack only needs these three characters escaped in mrkdwn text. */
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A Block Kit payload for an incoming webhook, meant for a team channel. */
export function slackPayload(analysis: Analysis, policy: PolicyResult, options: { reportUrl?: string; top?: number } = {}) {
  const { totals, window } = analysis;
  const flaky = analysis.tests.filter((t) => t.classification === 'flaky').slice(0, options.top ?? 5);
  const broken = analysis.tests.filter((t) => t.broken);
  const count = (action: string) => policy.decisions.filter((d) => d.action === action).length;

  const summary =
    `${totals.flaky} flaky, ${totals.broken} broken on main, ${duration(totals.minutesLost)} of CI lost ` +
    `in the last ${window.days} days`;

  const blocks: unknown[] = [
    { type: 'header', text: { type: 'plain_text', text: 'Flaky test report' } },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*Flaky*\n${totals.flaky}` },
        { type: 'mrkdwn', text: `*Broken on main*\n${totals.broken}` },
        { type: 'mrkdwn', text: `*Red main builds*\n${totals.redMainBuilds}` },
        { type: 'mrkdwn', text: `*CI time lost*\n${duration(totals.minutesLost)}` },
      ],
    },
  ];

  if (flaky.length > 0) {
    const list = flaky
      .map((t, i) => `${i + 1}. *${escape(t.title)}* (${escape(t.owners[0] ?? 'unowned')}): ${percent(t.flakeRate)} flaky, ${duration(t.minutesLost)} lost`)
      .join('\n');
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*Top flaky tests*\n${list}` } });
  }
  if (broken.length > 0) {
    const list = broken
      .map((t) => `• *${escape(t.title)}* (${escape(t.owners[0] ?? 'unowned')}), suspect commit \`${shortSha(t.broken?.suspectCommit ?? '')}\``)
      .join('\n');
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*Broken on main: fix or revert*\n${list}` } });
  }

  const quarantine =
    `Quarantine: ${count('add')} to add, ${count('release')} to release, ${count('escalate')} overdue, ` +
    `${count('over-budget')} over budget`;
  blocks.push({
    type: 'context',
    elements: [{ type: 'mrkdwn', text: options.reportUrl ? `${quarantine} · <${options.reportUrl}|Full report>` : quarantine }],
  });

  return { text: summary, blocks };
}

export async function postToSlack(webhookUrl: string, payload: unknown): Promise<void> {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Slack webhook answered ${response.status} ${response.statusText}`);
}
