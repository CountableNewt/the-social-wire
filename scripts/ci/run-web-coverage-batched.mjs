import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, join, resolve } from 'node:path';

const webDir = resolve(process.cwd(), 'apps/web');
const tsxBatchSize = Number(process.env.WEB_COVERAGE_TSX_BATCH_SIZE || 28);
const tsBatchSize = Number(process.env.WEB_COVERAGE_TS_BATCH_SIZE || 75);
// Heavy Happy DOM + Base UI test suites stay comfortably under 2 GiB when run isolated with --smol.
const isolatedFiles = new Set([
  'SidebarListsSection.test.tsx',
  'ProfileEditDialog.test.tsx',
  'LivePostsWorkspace.test.tsx',
]);

function collectTests(directory, base = directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...collectTests(full, base));
    } else if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      found.push(full.slice(base.length + 1));
    }
  }
  return found;
}

function runBatch({ batchNumber, totalBatches, files, batchDir, smol }) {
  return new Promise((resolveBatch, rejectBatch) => {
    const started = Date.now();
    const args = [
      ...(smol ? ['--smol'] : []),
      'test',
      '--coverage',
      '--coverage-reporter=lcov',
      `--coverage-dir=${batchDir}`,
      ...files,
    ];
    const child = spawn('bun', args, { cwd: webDir, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.on('error', err => rejectBatch(err));
    child.on('close', code => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (code !== 0) {
        if (stdout) process.stdout.write(stdout);
        if (stderr) process.stderr.write(stderr);
        rejectBatch(new Error(`Batch ${batchNumber}/${totalBatches} failed (exit ${code ?? 'signal'}) in ${seconds}s.`));
        return;
      }
      const summaryLine = (stderr || stdout).split('\n').find(line => /Ran \d+ tests across/.test(line)) ?? '';
      console.log(`Batch ${batchNumber}/${totalBatches} passed (${files.length} files, ${seconds}s) ${summaryLine.trim()}`);
      const lcovPath = join(batchDir, 'lcov.info');
      const lcov = existsSync(lcovPath) ? readFileSync(lcovPath, 'utf8') : '';
      rmSync(batchDir, { recursive: true, force: true });
      resolveBatch(lcov);
    });
  });
}

async function runPool(items, concurrency) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await runBatch(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

const files = collectTests(join(webDir, 'src'), webDir).sort();
if (files.length === 0) {
  console.error('No web test files discovered under apps/web/src.');
  process.exit(1);
}

const sequentialJobs = [];
const tsxFiles = [];
const tsFiles = [];
for (const file of files) {
  if (isolatedFiles.has(basename(file))) {
    sequentialJobs.push({ files: [file], smol: true });
  } else if (file.endsWith('.tsx') || file.endsWith('.jsx')) {
    tsxFiles.push(file);
  } else {
    tsFiles.push(file);
  }
}
for (let i = 0; i < tsxFiles.length; i += tsxBatchSize) {
  sequentialJobs.push({ files: tsxFiles.slice(i, i + tsxBatchSize), smol: false });
}
const parallelTsJobs = [];
for (let i = 0; i < tsFiles.length; i += tsBatchSize) {
  parallelTsJobs.push({ files: tsFiles.slice(i, i + tsBatchSize), smol: false });
}

const totalBatches = sequentialJobs.length + parallelTsJobs.length;
const coverageRoot = join(webDir, 'coverage');
rmSync(coverageRoot, { recursive: true, force: true });
mkdirSync(coverageRoot, { recursive: true });

try {
  console.log(`Running ${files.length} web test files in ${totalBatches} batches (${sequentialJobs.length} sequential + ${parallelTsJobs.length} parallel TS)...`);
  const lcovParts = [];
  for (let i = 0; i < sequentialJobs.length; i++) {
    const batchNumber = i + 1;
    lcovParts.push(await runBatch({
      batchNumber,
      totalBatches,
      files: sequentialJobs[i].files,
      batchDir: join(coverageRoot, `batch-${batchNumber}`),
      smol: sequentialJobs[i].smol,
    }));
  }
  const tsItems = parallelTsJobs.map((job, idx) => ({
    batchNumber: sequentialJobs.length + idx + 1,
    totalBatches,
    files: job.files,
    batchDir: join(coverageRoot, `batch-${sequentialJobs.length + idx + 1}`),
    smol: false,
  }));
  lcovParts.push(...await runPool(tsItems, 2));

  writeFileSync(join(coverageRoot, 'lcov.info'), lcovParts.filter(Boolean).join('\n'));

  const inventory = await new Promise((resolveInv, rejectInv) => {
    const child = spawn(
      'bun',
      ['../../scripts/check-bun-coverage-inventory.ts', 'src', 'coverage/lcov.info', 'coverage-inventory-allowlist.txt'],
      { cwd: webDir, env: process.env, stdio: 'inherit' },
    );
    child.on('error', rejectInv);
    child.on('close', code => resolveInv(code ?? 1));
  });
  if (inventory !== 0) process.exit(inventory);
} finally {
  rmSync(coverageRoot, { recursive: true, force: true });
}
