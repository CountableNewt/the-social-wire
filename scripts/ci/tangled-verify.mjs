import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const targets = new Set(['go', 'appview-image', 'web', 'web-tests', 'web-image']);
const commitPattern = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 60_000 }).trim();
}

/** Match the immutable CI revision, rather than whichever branch tip is current. */
export function verifyCheckout(expectedCommit, { cwd = process.cwd(), readGit = args => git(cwd, args) } = {}) {
  if (!commitPattern.test(expectedCommit ?? '')) throw new Error('A full immutable expected commit is required.');
  const commit = readGit(['rev-parse', '--verify', 'HEAD^{commit}']);
  if (commit !== expectedCommit) throw new Error('Checked-out commit differs from the expected CI revision.');
  const tree = readGit(['rev-parse', '--verify', 'HEAD^{tree}']);
  if (!commitPattern.test(tree)) throw new Error('Invalid checkout tree.');
  if (readGit(['status', '--porcelain'])) throw new Error('Source differs from the expected CI revision.');
  return { commit, tree };
}

export function verificationEnvironment(environment) {
  return Object.fromEntries(Object.entries(environment).filter(([key]) =>
    !/^(?:ATCR_|VERCEL_|TURSO_|SCHEDULING_TURSO_|SCHEDULING_STORAGE_KEY$|SOCIAL_DRAFT_STORAGE_KEY$|SOCIAL_DRAFT_REKEY_RECOVERY_KEY$|GATEWAY_APPVIEW_INTERNAL_SECRET$|GITHUB_TOKEN$|GH_TOKEN$|RAILWAY_|BLOB_READ_WRITE_TOKEN$|CRON_SECRET$|JOBS_SECRET$|PDS_ATTESTATION_RECEIPT_SECRET$|RELEASE_GIT_SSH_KEY$|LATR_)/.test(key)));
}

export function verificationCommands(target, cwd, environment = process.env) {
  if (!targets.has(target)) throw new Error('Verification target must be go, appview-image, web, web-tests or web-image.');
  if (target !== 'go') return [['bash', ['scripts/ci/verify-runtime-images.sh', target === 'appview-image' ? 'appview' : target]]];
  if (environment?.TANGLED_DOCKER_AVAILABLE === 'false') {
    return [['bash', ['-euc',
      'cd services/appview && unformatted="$(gofmt -l cmd internal)"; if [ -n "$unformatted" ]; then printf "gofmt required:\\n%s\\n" "$unformatted"; exit 1; fi; GOFLAGS=-mod=readonly go test -vet=all -count=1 ./...']]];
  }
  return [['docker', ['run', '--rm', '--init', '--platform', 'linux/amd64',
    '--mount', `type=bind,src=${cwd},dst=/workspace,readonly`,
    '--workdir', '/workspace/services/appview', '--env', 'GOFLAGS=-mod=readonly',
    'golang:1.27-bookworm', 'bash', '-euc',
    'unformatted="$(gofmt -l cmd internal)"; if [ -n "$unformatted" ]; then printf "gofmt required:\\n%s\\n" "$unformatted"; exit 1; fi; go test -vet=all -count=1 ./...']]];
}

export function verifyProductionParity(environment, cwd, run, { readGit = args => git(cwd, args), pushBase, requireDevelopmentAncestry = false } = {}) {
  const targetBranch = environment.TANGLED_PIPELINE_KIND === 'pull_request'
    ? environment.TANGLED_PR_TARGET_BRANCH
    : environment.TANGLED_REF_NAME;
  if (targetBranch !== 'main') return;
  const shallow = readGit(['rev-parse', '--is-shallow-repository']);
  if (shallow === 'true') run('git', ['fetch', '--unshallow', '--no-tags', 'origin']);
  run('git', ['fetch', '--no-tags', 'origin', '+refs/heads/dev:refs/remotes/origin/dev', '+refs/heads/main:refs/remotes/origin/main']);
  if (requireDevelopmentAncestry) {
    // A manual verification record has no previous branch revision to compare.
    try { run('git', ['merge-base', '--is-ancestor', environment.TANGLED_SHA, 'refs/remotes/origin/dev']); }
    catch { throw new Error('Manual Production verification must prove the exact release commit is in Development.'); }
    return;
  }
  const base = pushBase ?? (environment.TANGLED_PIPELINE_KIND === 'pull_request'
    ? readGit(['merge-base', 'HEAD', 'refs/remotes/origin/main'])
    : readGit(['rev-parse', 'HEAD^']));
  // The candidate must not be able to weaken its own release guard.
  const trustedGuard = readGit(['show', 'refs/remotes/origin/dev:scripts/ci/development-parity.mjs']);
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-parity-'));
  try {
    const path = join(directory, 'development-parity.mjs');
    writeFileSync(path, trustedGuard, { mode: 0o600 });
    run(process.execPath, [realpathSync(path), '--base', base, '--head', environment.TANGLED_SHA, '--development', 'refs/remotes/origin/dev']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function runVerification(target, {
  cwd = process.cwd(), environment = process.env,
  execute = (command, args, options) => execFileSync(command, args, options),
  checkout = expected => verifyCheckout(expected, { cwd }),
  parity = run => verifyProductionParity(environment, cwd, run),
} = {}) {
  const commands = verificationCommands(target, cwd);
  const before = checkout(environment.TANGLED_SHA);
  const run = (command, args) => execute(command, args, {
    cwd, env: verificationEnvironment(environment), stdio: 'inherit',
  });
  parity(run);
  run(process.execPath, ['--test', 'scripts/ci/tangled-verify.test.mjs']);
  for (const [command, args] of commands) run(command, args);
  const after = checkout(environment.TANGLED_SHA);
  if (before.commit !== after.commit || before.tree !== after.tree) throw new Error('Source changed during verification.');
  return { version: 1, target, commit: after.commit, tree: after.tree };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: tangled-verify.mjs <go|appview-image|web|web-tests|web-image>');
    console.log(`CI_VERIFICATION_RECEIPT ${JSON.stringify(runVerification(process.argv[2]))}`);
  } catch (error) {
    console.error(`Verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}
