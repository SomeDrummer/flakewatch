/** Runs the whole flow on a simulated history: simulate, ingest, analyze, then triage two PR runs. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from '../src/cli.ts';
import type { ManifestEntry } from '../src/ingest/index.ts';

export interface PipelineOptions {
  dir: string;
  seed: number;
  end: string;
  log?: (message: string) => void;
}

export interface PipelineResult {
  reportPath: string;
  brokenPrTriagePath: string;
  cleanPrTriagePath: string;
}

export async function runPipeline({ dir, seed, end, log = console.log }: PipelineOptions): Promise<PipelineResult> {
  const io = { log, error: (message: string) => console.error(message), env: {} };
  const step = async (args: string[], expected: number[] = [0]) => {
    const code = await main(args, io);
    if (!expected.includes(code)) throw new Error(`"flakewatch ${args[0]}" exited with ${code}`);
    return code;
  };

  await step(['simulate', '--out-dir', dir, '--seed', String(seed), '--end', end]);
  const history = join(dir, 'history.ndjson');
  await step(['ingest', '--manifest', join(dir, 'runs.json'), '--history', history]);

  const reportDir = join(dir, 'report');
  await step([
    'analyze', '--history', history, '--quarantine', join(dir, 'quarantine.json'),
    '--codeowners', join(dir, 'CODEOWNERS'), '--now', end, '--out-dir', reportDir,
  ]);

  const runs = JSON.parse(await readFile(join(dir, 'runs.json'), 'utf8')) as ManifestEntry[];
  const triageRun = async (entry: ManifestEntry, out: string) => {
    await step(
      [
        'triage', ...entry.reports.map((r) => join(dir, r.path)), '--project', 'api',
        '--history', history, '--quarantine', join(dir, 'quarantine.json'), '--codeowners', join(dir, 'CODEOWNERS'),
        '--now', end, '--run-id', entry.runId, '--attempt', String(entry.attempt), '--commit', entry.commit,
        '--branch', entry.branch, '--started-at', entry.startedAt, '--out', out,
      ],
      [0, 1],
    );
  };

  // A PR that breaks the search page, and the most recent ordinary PR.
  const brokenPr = runs.find((r) => r.branch === 'feature/redesign-search-header');
  const cleanPr = [...runs].reverse().find((r) => r.branch !== 'main' && r.branch !== 'feature/redesign-search-header');
  if (!brokenPr || !cleanPr) throw new Error('The simulation has no pull-request runs to triage.');

  const brokenPrTriagePath = join(dir, 'triage-search-redesign.md');
  const cleanPrTriagePath = join(dir, 'triage-latest-pr.md');
  await triageRun(brokenPr, brokenPrTriagePath);
  await triageRun(cleanPr, cleanPrTriagePath);
  return { reportPath: join(reportDir, 'report.md'), brokenPrTriagePath, cleanPrTriagePath };
}
