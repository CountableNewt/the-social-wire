import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';

const webDir = resolve(process.cwd(), 'apps/web');
const tsxBatchSize = Number(process.env.WEB_COVERAGE_TSX_BATCH_SIZE || 12);
const tsBatchSize = Number(process.env.WEB_COVERAGE_TS_BATCH_SIZE || 60);
// Heavy Happy DOM + Base UI test suites stay comfortably under 2 GiB when run in their own process.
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

const files = collectTests(join(webDir, 'src'), webDir).sort();
if (files.length === 0) {
  console.error('No web test files discovered under apps/web/src.');
  process.exit(1);
}

const batches = [];
const tsxFiles = [];
const tsFiles = [];
for (const file of files) {
  if (isolatedFiles.has(basename(file))) {
    batches.push([file]);
  } else if (file.endsWith('.tsx') || file.endsWith('.jsx')) {
    tsxFiles.push(file);
  } else {
    tsFiles.push(file);
  }
}
for (let i = 0; i < tsxFiles.length; i += tsxBatchSize) batches.push(tsxFiles.slice(i, i + tsxBatchSize));
for (let i = 0; i < tsFiles.length; i += tsBatchSize) batches.push(tsFiles.slice(i, i + tsBatchSize));

const coverageRoot = join(webDir, 'coverage');
rmSync(coverageRoot, { recursive: true, force: true });
mkdirSync(coverageRoot, { recursive: true });

try {
  let mergedLcov = '';
  console.log(`Running ${files.length} web test files in ${batches.length} batches...`);

  for (let idx = 0; idx < batches.length; idx++) {
    const batchNumber = idx + 1;
    const batch = batches[idx];
    const batchDir = join(coverageRoot, `batch-${batchNumber}`);
    const started = Date.now();
    const result = spawnSync(
      'bun',
      ['--smol', 'test', '--coverage', '--coverage-reporter=lcov', `--coverage-dir=${batchDir}`, ...batch],
      { cwd: webDir, env: process.env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (result.error || result.status !== 0) {
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      console.error(`Batch ${batchNumber}/${batches.length} failed (exit ${result.status ?? 'error'}) in ${seconds}s.`);
      process.exit(result.status || 1);
    }
    const summaryLine = (result.stderr || result.stdout || '').split('\n').find(line => /Ran \d+ tests across/.test(line)) ?? '';
    console.log(`Batch ${batchNumber}/${batches.length} passed (${batch.length} files, ${seconds}s) ${summaryLine.trim()}`);
    const lcovPath = join(batchDir, 'lcov.info');
    if (existsSync(lcovPath)) {
      mergedLcov += `${readFileSync(lcovPath, 'utf8')}\n`;
    }
    rmSync(batchDir, { recursive: true, force: true });
  }

  writeFileSync(join(coverageRoot, 'lcov.info'), mergedLcov);

  const inventory = spawnSync(
    'bun',
    ['../../scripts/check-bun-coverage-inventory.ts', 'src', 'coverage/lcov.info', 'coverage-inventory-allowlist.txt'],
    { cwd: webDir, env: process.env, stdio: 'inherit' },
  );
  if (inventory.error || inventory.status !== 0) {
    process.exit(inventory.status || 1);
  }
} finally {
  rmSync(coverageRoot, { recursive: true, force: true });
}
