import { readFile } from 'node:fs/promises';
import type { ErrorCategory } from './signature.ts';

export interface Config {
  /** Rolling window of history to analyse, in days. */
  windowDays: number;
  /** Branches whose runs are the baseline. Failures elsewhere may be caused by the change under review. */
  mainBranches: string[];
  /** Below this many observed main runs a test is "insufficient-data". */
  minRuns: number;
  /** This many consecutive failing main runs, still ongoing, mean "broken", not flaky. */
  brokenStreak: number;
  flaky: {
    /** Minimum number of flake events. */
    minEvents: number;
    /** Lower bound of the 95% Wilson interval of the flake rate needed to call a test flaky. */
    minLowerBound: number;
  };
  infraIncident: {
    /** A run needs at least this many failed tests to be an incident... */
    minFailedTests: number;
    /** ...and at least this share of them failing with the same error signature... */
    minSameSignatureShare: number;
    /** ...whose category is one of these. A mass of assertion failures is a code change, not infra. */
    categories: ErrorCategory[];
  };
  /** Minutes of a full pipeline re-run, charged for every red main build caused by an intermittent failure. */
  pipelineMinutes: number;
  hints: {
    timeOfDayMinEvents: number;
    timeOfDayWindowHours: number;
    timeOfDayMinShare: number;
    coFailureMinShared: number;
    coFailureMinJaccard: number;
  };
  quarantine: {
    /** Days until a quarantine expires and must be fixed or renewed. */
    ttlDays: number;
    /** Consecutive clean main runs needed to release a quarantined test. */
    releaseAfterCleanRuns: number;
    /** Maximum share of the suite that may be quarantined at once. */
    maxShareOfSuite: number;
  };
  ownership: {
    /** Path to a CODEOWNERS file. Empty means no ownership data. */
    codeownersPath: string;
    /** Prefix per project to turn report paths into repository paths, e.g. { "chromium": "e2e/" }. */
    pathPrefixes: Record<string, string>;
  };
  report: {
    topN: number;
  };
}

export const DEFAULT_CONFIG: Config = {
  windowDays: 14,
  mainBranches: ['main', 'master'],
  minRuns: 10,
  brokenStreak: 3,
  flaky: { minEvents: 2, minLowerBound: 0.01 },
  infraIncident: { minFailedTests: 10, minSameSignatureShare: 0.6, categories: ['network', 'crash', 'timeout'] },
  pipelineMinutes: 15,
  hints: {
    timeOfDayMinEvents: 5,
    timeOfDayWindowHours: 3,
    timeOfDayMinShare: 0.8,
    coFailureMinShared: 3,
    coFailureMinJaccard: 0.6,
  },
  quarantine: { ttlDays: 14, releaseAfterCleanRuns: 20, maxShareOfSuite: 0.05 },
  ownership: { codeownersPath: '', pathPrefixes: {} },
  report: { topN: 10 },
};

/** Keys whose value is a free-form map rather than a fixed set of options. */
const FREE_FORM_MAPS = new Set(['ownership.pathPrefixes']);

export async function loadConfig(path?: string): Promise<Config> {
  if (!path) return DEFAULT_CONFIG;
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`);
  }
  return resolveConfig(data, path);
}

/** Merges overrides onto the defaults. Unknown keys and wrong types fail loudly instead of being ignored. */
export function resolveConfig(overrides: unknown, source = 'config'): Config {
  return merge(DEFAULT_CONFIG, overrides, '', source) as Config;
}

function merge(base: unknown, override: unknown, path: string, source: string): unknown {
  if (override === undefined) return base;
  const where = `${source}: "${path || '(root)'}"`;

  if (isPlainObject(base)) {
    if (!isPlainObject(override)) throw new Error(`${where} must be an object`);
    if (FREE_FORM_MAPS.has(path)) {
      for (const [key, value] of Object.entries(override)) {
        if (typeof value !== 'string') throw new Error(`${source}: "${path}.${key}" must be a string`);
      }
      return { ...override };
    }
    const result: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(override)) {
      if (key === '$schema') continue;
      const childPath = path ? `${path}.${key}` : key;
      if (!(key in base)) throw new Error(`${source}: unknown option "${childPath}"`);
      result[key] = merge(base[key], value, childPath, source);
    }
    return result;
  }
  if (Array.isArray(base)) {
    if (!Array.isArray(override)) throw new Error(`${where} must be an array`);
    return override;
  }
  if (typeof base !== typeof override) throw new Error(`${where} must be a ${typeof base}`);
  if (typeof override === 'number' && (!Number.isFinite(override) || override < 0)) {
    throw new Error(`${where} must be a non-negative number`);
  }
  return override;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
