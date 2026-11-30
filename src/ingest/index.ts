import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Run, RunMeta, TestRecord } from '../model.ts';
import { parseJUnit } from './junit.ts';
import { parsePlaywrightJson } from './playwright.ts';

export type ReportFormat = 'junit' | 'playwright-json';

export interface ReportRef {
  path: string;
  /** Project name for reports that do not carry one (JUnit). */
  project?: string;
}

/** One line of a run manifest: a CI run and the report files it produced. Used for backfills. */
export interface ManifestEntry extends RunMeta {
  reports: ReportRef[];
}

export function detectFormat(content: string): ReportFormat {
  const head = content.trimStart();
  if (head.startsWith('<')) return 'junit';
  if (head.startsWith('{')) return 'playwright-json';
  throw new Error('Unknown report format: expected JUnit XML or Playwright JSON');
}

export function parseReport(content: string, project?: string): TestRecord[] {
  return detectFormat(content) === 'junit'
    ? parseJUnit(content, project ?? 'default')
    : parsePlaywrightJson(content, project ?? 'default');
}

/** Reads every report of one CI run (for example a Playwright JSON and a JUnit file) into a single Run. */
export async function buildRun(meta: RunMeta, reports: ReportRef[], baseDir = '.'): Promise<Run> {
  const tests: TestRecord[] = [];
  for (const report of reports) {
    const content = await readFile(resolve(baseDir, report.path), 'utf8');
    try {
      tests.push(...parseReport(content, report.project));
    } catch (error) {
      throw new Error(`${report.path}: ${(error as Error).message}`);
    }
  }
  return { ...meta, tests };
}

export async function loadRunManifest(path: string): Promise<ManifestEntry[]> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`);
  }
  if (!Array.isArray(data)) throw new Error(`${path}: expected an array of runs`);

  return data.map((item: unknown, index) => {
    const where = `${path}[${index}]`;
    const meta = validateRunMeta(item, where);
    const reports = isObject(item) ? item['reports'] : undefined;
    if (!Array.isArray(reports) || reports.length === 0) {
      throw new Error(`${where}: "reports" must be a non-empty array`);
    }
    return {
      ...meta,
      reports: reports.map((report: unknown, j) => {
        if (!isObject(report) || typeof report['path'] !== 'string') {
          throw new Error(`${where}.reports[${j}]: "path" must be a string`);
        }
        const project = report['project'];
        if (project !== undefined && typeof project !== 'string') {
          throw new Error(`${where}.reports[${j}]: "project" must be a string`);
        }
        return project === undefined ? { path: report['path'] } : { path: report['path'], project };
      }),
    };
  });
}

export function validateRunMeta(value: unknown, where: string): RunMeta {
  if (!isObject(value)) throw new Error(`${where}: expected an object`);
  const text = (key: string): string => {
    const field = value[key];
    if (typeof field !== 'string' || field.trim() === '') throw new Error(`${where}: "${key}" must be a non-empty string`);
    return field;
  };
  const attempt = value['attempt'] ?? 1;
  if (!Number.isInteger(attempt) || (attempt as number) < 1) {
    throw new Error(`${where}: "attempt" must be a positive integer`);
  }
  const startedAt = text('startedAt');
  if (Number.isNaN(Date.parse(startedAt))) throw new Error(`${where}: "startedAt" is not a valid date`);
  return {
    runId: text('runId'),
    attempt: attempt as number,
    commit: text('commit'),
    branch: text('branch'),
    startedAt: new Date(startedAt).toISOString(),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
