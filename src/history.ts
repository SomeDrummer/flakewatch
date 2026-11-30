import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { runKey } from './model.ts';
import type { Run } from './model.ts';

/**
 * The history is an append-only NDJSON file: one CI run per line.
 * It is easy to cache between CI jobs, diff and inspect; a database is the next step at scale.
 */
export async function readHistory(path: string): Promise<Run[]> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const runs: Run[] = [];
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    try {
      runs.push(JSON.parse(line) as Run);
    } catch {
      throw new Error(`${path}:${index + 1}: invalid JSON line`);
    }
  });
  return runs;
}

/** Appends the runs that are not in the history yet. Ingesting the same CI run twice is a no-op. */
export async function appendRuns(path: string, runs: Run[]): Promise<{ added: number; duplicates: number }> {
  const known = new Set((await readHistory(path)).map(runKey));
  const fresh: Run[] = [];
  for (const run of runs) {
    const key = runKey(run);
    if (known.has(key)) continue;
    known.add(key);
    fresh.push(run);
  }
  if (fresh.length > 0) {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, fresh.map((run) => JSON.stringify(run)).join('\n') + '\n');
  }
  return { added: fresh.length, duplicates: runs.length - fresh.length };
}
