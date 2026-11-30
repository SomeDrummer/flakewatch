/**
 * npm run sample: regenerates docs/sample-*.md from a fixed seed and date.
 * CI runs it and fails if the committed samples differ, so the docs never drift from the code.
 */
import { copyFile, rm } from 'node:fs/promises';
import { runPipeline } from './pipeline.ts';

const dir = 'out/sample';
await rm(dir, { recursive: true, force: true });
const result = await runPipeline({ dir, seed: 42, end: '2026-11-30T20:00:00.000Z', log: () => {} });
await copyFile(result.reportPath, 'docs/sample-report.md');
await copyFile(result.brokenPrTriagePath, 'docs/sample-triage-broken-pr.md');
await copyFile(result.cleanPrTriagePath, 'docs/sample-triage-clean-pr.md');
console.log('Updated docs/sample-report.md, docs/sample-triage-broken-pr.md and docs/sample-triage-clean-pr.md.');
