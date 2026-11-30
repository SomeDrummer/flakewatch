#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { ParseArgsOptionsConfig } from 'node:util';
import { analyze } from './analyze.ts';
import { loadConfig } from './config.ts';
import type { Config } from './config.ts';
import { appendRuns, readHistory } from './history.ts';
import { buildRun, loadRunManifest, validateRunMeta } from './ingest/index.ts';
import { runKey, shortSha } from './model.ts';
import type { Run, RunMeta } from './model.ts';
import { parseCodeowners } from './owners.ts';
import type { OwnerRule } from './owners.ts';
import { applyPolicy, loadQuarantine, saveQuarantine } from './policy.ts';
import { renderReport, renderTriage } from './report/markdown.ts';
import { postToSlack, slackPayload } from './report/slack.ts';
import { simulate } from './simulate.ts';
import { writeSimulation } from './simulate-reports.ts';
import { triage } from './triage.ts';

const USAGE = `flakewatch: find, rank and quarantine flaky tests from CI history

Usage:
  flakewatch ingest <report...> --history <file> [run options]
  flakewatch ingest --manifest <runs.json> --history <file>
  flakewatch analyze --history <file> [--out-dir <dir>] [--quarantine <file>] [--write-quarantine] [--notify]
  flakewatch triage <report...> --history <file> [--quarantine <file>] [--out <file>] [run options]
  flakewatch simulate --out-dir <dir> [--seed <n>] [--days <n>] [--end <date>]

Options:
  --config <file>        JSON config file; see docs/methodology.md for every option
  --codeowners <file>    CODEOWNERS file used to assign owners
  --now <date>           Analyse as of this date (default: now)
  --report-url <url>     Link to the full report, used in the Slack message
  --notify               Post the summary to the Slack webhook in SLACK_WEBHOOK_URL

Run options (default to the GitHub Actions environment):
  --run-id <id>          GITHUB_RUN_ID
  --attempt <n>          GITHUB_RUN_ATTEMPT
  --commit <sha>         GITHUB_SHA
  --branch <name>        GITHUB_HEAD_REF, then GITHUB_REF_NAME
  --started-at <date>    now
  --project <name>       project name for JUnit reports (default: "default")

Exit codes:
  0  success
  1  triage found failures that need attention
  2  usage or input error
`;

class UsageError extends Error {}

export interface Io {
  log: (message: string) => void;
  error: (message: string) => void;
  env: Record<string, string | undefined>;
}

const defaultIo: Io = {
  log: (message) => console.log(message),
  error: (message) => console.error(message),
  env: process.env,
};

export async function main(argv: string[], io: Io = defaultIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'ingest':
        return await ingestCommand(rest, io);
      case 'analyze':
        return await analyzeCommand(rest, io);
      case 'triage':
        return await triageCommand(rest, io);
      case 'simulate':
        return await simulateCommand(rest, io);
      case undefined:
      case 'help':
      case '--help':
      case '-h':
        io.log(USAGE);
        return command === undefined ? 2 : 0;
      default:
        throw new UsageError(`Unknown command "${command}".`);
    }
  } catch (error) {
    const message = (error as Error).message;
    io.error(error instanceof UsageError ? `${message}\n\n${USAGE}` : `flakewatch: ${message}`);
    return 2;
  }
}

const RUN_OPTIONS = {
  'run-id': { type: 'string' },
  attempt: { type: 'string' },
  commit: { type: 'string' },
  branch: { type: 'string' },
  'started-at': { type: 'string' },
  project: { type: 'string' },
} as const;

const COMMON_OPTIONS = {
  history: { type: 'string' },
  config: { type: 'string' },
  codeowners: { type: 'string' },
  now: { type: 'string' },
  quarantine: { type: 'string' },
} as const;

function parse<T extends ParseArgsOptionsConfig>(args: string[], options: T) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true as const });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function required(value: string | boolean | undefined, name: string): string {
  if (typeof value !== 'string' || value === '') throw new UsageError(`Missing --${name}.`);
  return value;
}

function parseDate(value: string | undefined, name: string): Date {
  if (value === undefined) return new Date();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new UsageError(`--${name} is not a valid date: "${value}".`);
  return date;
}

function parseInteger(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number)) throw new UsageError(`--${name} must be an integer.`);
  return number;
}

function runMetaFrom(values: Record<string, string | boolean | undefined>, env: Io['env']): RunMeta {
  const value = (key: string) => {
    const v = values[key];
    return typeof v === 'string' ? v : undefined;
  };
  return validateRunMeta(
    {
      runId: value('run-id') ?? env['GITHUB_RUN_ID'] ?? `local-${Date.now()}`,
      attempt: Number(value('attempt') ?? env['GITHUB_RUN_ATTEMPT'] ?? 1),
      commit: value('commit') ?? env['GITHUB_SHA'],
      branch: value('branch') ?? (env['GITHUB_HEAD_REF'] || env['GITHUB_REF_NAME']),
      startedAt: value('started-at') ?? new Date().toISOString(),
    },
    'run options (pass --commit and --branch outside GitHub Actions)',
  );
}

async function loadOwners(path: string): Promise<OwnerRule[]> {
  if (!path) return [];
  return parseCodeowners(await readFile(path, 'utf8'));
}

async function loadAnalysisInputs(values: Record<string, string | boolean | undefined>) {
  const config: Config = await loadConfig(values['config'] as string | undefined);
  const owners = await loadOwners((values['codeowners'] as string | undefined) ?? config.ownership.codeownersPath);
  const historyPath = required(values['history'], 'history');
  const runs = await readHistory(historyPath);
  const quarantinePath = (values['quarantine'] as string | undefined) ?? 'quarantine.json';
  const manifest = await loadQuarantine(quarantinePath);
  const now = parseDate(values['now'] as string | undefined, 'now');
  return { config, owners, historyPath, runs, quarantinePath, manifest, now };
}

async function ingestCommand(args: string[], io: Io): Promise<number> {
  const { values, positionals } = parse(args, { ...RUN_OPTIONS, history: { type: 'string' }, manifest: { type: 'string' } });
  const historyPath = required(values.history, 'history');
  let runs: Run[];

  if (values.manifest) {
    if (positionals.length > 0) throw new UsageError('Pass either report files or --manifest, not both.');
    const entries = await loadRunManifest(values.manifest);
    const baseDir = dirname(values.manifest);
    runs = await Promise.all(entries.map((entry) => buildRun(entry, entry.reports, baseDir)));
  } else {
    if (positionals.length === 0) throw new UsageError('Pass at least one report file, or --manifest.');
    const meta = runMetaFrom(values, io.env);
    runs = [await buildRun(meta, positionals.map((path) => (values.project ? { path, project: values.project } : { path })))];
  }

  const { added, duplicates } = await appendRuns(historyPath, runs);
  const tests = runs.reduce((sum, run) => sum + run.tests.length, 0);
  io.log(
    `Ingested ${added} run(s) into ${historyPath}` +
      (duplicates > 0 ? `; ${duplicates} already present and skipped` : '') +
      ` (${tests} test results read).`,
  );
  return 0;
}

async function analyzeCommand(args: string[], io: Io): Promise<number> {
  const { values } = parse(args, {
    ...COMMON_OPTIONS,
    'out-dir': { type: 'string' },
    'write-quarantine': { type: 'boolean' },
    notify: { type: 'boolean' },
    'report-url': { type: 'string' },
  });
  const { config, owners, historyPath, runs, quarantinePath, manifest, now } = await loadAnalysisInputs(values);
  if (runs.length === 0) throw new Error(`No runs in ${historyPath}. Run "flakewatch ingest" first.`);

  const analysis = analyze(runs, config, { now, owners });
  const policy = applyPolicy(analysis, manifest, config, now);
  const markdown = renderReport(analysis, policy, { topN: config.report.topN });
  const payload = slackPayload(analysis, policy, values['report-url'] ? { reportUrl: values['report-url'] } : {});

  const outDir = values['out-dir'] ?? 'flakewatch-report';
  await mkdir(outDir, { recursive: true });
  await Promise.all([
    writeFile(join(outDir, 'report.md'), markdown),
    writeFile(join(outDir, 'report.json'), JSON.stringify({ analysis, policy }, null, 2) + '\n'),
    writeFile(join(outDir, 'slack.json'), JSON.stringify(payload, null, 2) + '\n'),
    saveQuarantine(join(outDir, 'quarantine.next.json'), policy.next),
  ]);
  if (values['write-quarantine']) await saveQuarantine(quarantinePath, policy.next);
  const summaryPath = io.env['GITHUB_STEP_SUMMARY'];
  if (summaryPath) await appendFile(summaryPath, markdown);
  if (values.notify) {
    const webhook = io.env['SLACK_WEBHOOK_URL'];
    if (!webhook) throw new UsageError('--notify needs the SLACK_WEBHOOK_URL environment variable.');
    await postToSlack(webhook, payload);
  }

  const { totals } = analysis;
  io.log(
    `Analysed ${analysis.runs.total} runs (${analysis.runs.main} on main, ${analysis.runs.excluded} excluded as incidents) ` +
      `of ${analysis.suiteSize} tests: ${totals.flaky} flaky, ${totals.suspected} suspected, ${totals.broken} broken on main.`,
  );
  const changes = policy.decisions.length;
  io.log(
    `Quarantine: ${changes} proposed change(s), ${policy.budget.used} of ${policy.budget.limit} slots used` +
      (values['write-quarantine'] ? `; written to ${quarantinePath}.` : `; see ${join(outDir, 'quarantine.next.json')}.`),
  );
  io.log(`Report: ${join(outDir, 'report.md')}`);
  return 0;
}

async function triageCommand(args: string[], io: Io): Promise<number> {
  const { values, positionals } = parse(args, { ...COMMON_OPTIONS, ...RUN_OPTIONS, out: { type: 'string' } });
  if (positionals.length === 0) throw new UsageError('Pass the report file(s) of the run to triage.');
  const { config, owners, runs, manifest, now } = await loadAnalysisInputs(values);

  const meta = runMetaFrom(values, io.env);
  const run = await buildRun(meta, positionals.map((path) => (values.project ? { path, project: values.project } : { path })));
  // The run under triage must not count as its own evidence.
  const history = runs.filter((past) => runKey(past) !== runKey(run));
  const analysis = analyze(history, config, { now, owners });
  const result = triage(run, analysis, manifest, config);
  const markdown = renderTriage(result);

  if (values.out) {
    await mkdir(dirname(values.out), { recursive: true });
    await writeFile(values.out, markdown);
  } else {
    io.log(markdown);
  }
  const summaryPath = io.env['GITHUB_STEP_SUMMARY'];
  if (summaryPath) await appendFile(summaryPath, markdown);

  const nonBlocking = result.failures.length - result.blocking;
  io.log(
    `Triage of ${run.branch} @ ${shortSha(run.commit)}: ${result.blocking} failure(s) need attention, ` +
      `${nonBlocking} known issue(s), ${result.passedOnRetry.length} passed on retry.`,
  );
  return result.blocking > 0 ? 1 : 0;
}

async function simulateCommand(args: string[], io: Io): Promise<number> {
  const { values } = parse(args, {
    'out-dir': { type: 'string' },
    seed: { type: 'string' },
    days: { type: 'string' },
    end: { type: 'string' },
  });
  const outDir = required(values['out-dir'], 'out-dir');
  const sim = simulate({
    seed: parseInteger(values.seed, 'seed', 1),
    days: parseInteger(values.days, 'days', 14),
    end: parseDate(values.end, 'end'),
  });
  await mkdir(outDir, { recursive: true });
  await writeSimulation(sim, outDir);
  const mainRuns = sim.runs.filter((run) => run.branch === 'main').length;
  io.log(
    `Simulated ${sim.runs.length} CI runs (${mainRuns} on main) of ${sim.tests.length} tests into ${outDir}. ` +
      'The planted problems are listed in ground-truth.json.',
  );
  return 0;
}

const invokedDirectly = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
