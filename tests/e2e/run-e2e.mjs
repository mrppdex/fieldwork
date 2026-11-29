import path from 'node:path';
import { run } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const TIERS = [
  { label: 'Tier 1 (Features F1–F6)', file: path.join(__dirname, 'tier1-features.test.mjs') },
  { label: 'Tier 2 (Boundaries & Negative)', file: path.join(__dirname, 'tier2-boundaries.test.mjs') },
  { label: 'Tier 3 (Pairwise All 15 Pairs)', file: path.join(__dirname, 'tier3-pairwise.test.mjs') },
  { label: 'Tier 4 (Real-World Scenarios)', file: path.join(__dirname, 'tier4-scenarios.test.mjs') },
];

async function runTier(tier) {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const failures = [];

  const stream = run({ files: [tier.file], concurrency: false });
  for await (const event of stream) {
    const isSuite = event.data?.details?.type === 'suite';
    if (event.type === 'test:pass' && !isSuite) {
      if (event.data.skip !== undefined && event.data.skip !== false) {
        skipped += 1;
      } else {
        passed += 1;
      }
    } else if (event.type === 'test:fail' && !isSuite) {
      failed += 1;
      failures.push({
        name: event.data.name,
        message: event.data.details?.error?.message || String(event.data.details?.error || 'failed'),
      });
    }
  }

  return { ...tier, passed, failed, skipped, total: passed + failed + skipped, failures };
}

async function main() {
  const started = Date.now();
  const results = [];
  for (const tier of TIERS) {
    const res = await runTier(tier);
    results.push(res);
    console.log(
      `[${res.failed === 0 ? 'PASS' : 'FAIL'}] ${res.label}: ${res.passed}/${res.total} passed` +
        (res.skipped ? `, ${res.skipped} skipped` : '') +
        (res.failed ? `, ${res.failed} failed` : ''),
    );
    for (const f of res.failures) {
      console.log(`   - FAIL: ${f.name}\n     ${f.message.split('\n')[0]}`);
    }
  }

  const totalPassed = results.reduce((s, r) => s + r.passed, 0);
  const totalFailed = results.reduce((s, r) => s + r.failed, 0);
  const totalSkipped = results.reduce((s, r) => s + r.skipped, 0);
  const totalTests = results.reduce((s, r) => s + r.total, 0);
  const elapsedMs = Date.now() - started;

  console.log('');
  console.log(
    `E2E Summary: ${totalPassed} passed, ${totalFailed} failed, ${totalSkipped} skipped, ${totalTests} total (${elapsedMs} ms)`,
  );
  if (totalFailed > 0) {
    process.exitCode = 1;
  }
}

await main();
