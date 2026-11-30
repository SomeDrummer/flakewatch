/** npm run demo: the full pipeline on a fresh simulation ending now. Output goes to out/demo. */
import { rm } from 'node:fs/promises';
import { runPipeline } from './pipeline.ts';

const dir = 'out/demo';
await rm(dir, { recursive: true, force: true });
const result = await runPipeline({ dir, seed: Number(process.env['SEED'] ?? 42), end: new Date().toISOString() });
console.log(`\nOpen ${result.reportPath}, ${result.brokenPrTriagePath} and ${result.cleanPrTriagePath}.`);
