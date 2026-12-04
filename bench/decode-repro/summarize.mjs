// Prints the median and range of each measure per batch and condition. Round 0 is a warmup and is skipped.
// Usage: node summarize.mjs <results.jsonl>
import { readFileSync } from 'node:fs';

const FIELDS = [
  'listToReadyMs',
  'waitMs',
  'removedFrameMs',
  'maxFrameGapBeforeInsertMs',
  'maxFrameGapDuringWaitMs',
  'maxTaskLateBeforeInsertMs',
  'maxTaskLateDuringWaitMs',
  'overlayVisibleLoadedMs',
  'overlayLoadedAtInsert',
  'overlayOffscreenLoadedAtInsert',
  'overlayTotal',
  'visible',
];

const numbers = (values) => values.filter((value) => typeof value === 'number');

function median(values) {
  const sorted = numbers(values).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const rows = readFileSync(process.argv[2], 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const runs = rows.filter((row) => !row.done && row.round > 0);

for (const batch of new Set(runs.map((row) => row.batch))) {
  const batchRuns = runs.filter((row) => row.batch === batch);
  console.log(`\nbatch ${batch}: ${batchRuns[0].ua} viewport ${batchRuns[0].viewport.join('x')}`);
  for (const condition of new Set(batchRuns.map((row) => row.condition))) {
    const attempts = batchRuns.filter((row) => row.condition === condition);
    // Older result files did not record failures. Keep their historical summaries readable.
    const group = attempts.filter((row) => !row.failedImages && row.visible > 0);
    console.log(`  ${condition} (n=${group.length}, excluded=${attempts.length - group.length})`);
    for (const field of FIELDS) {
      const values = numbers(group.map((row) => row[field]));
      if (values.length === 0) continue;
      console.log(
        `    ${field}: median ${median(values)} range ${Math.min(...values)}-${Math.max(...values)}`,
      );
    }
  }
}
