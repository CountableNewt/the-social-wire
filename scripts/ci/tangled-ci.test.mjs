import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { detect, ensurePinnedVercelCli, planPath, readPlan, retryOperation, runDeployment, runTests, sectionCommands } from './tangled-ci.mjs';
import { unifiedWorkflow } from './tangled-deploy.mjs';

const repo = 'did:plc:k5ntnrs3u7ttf2zzdod4bdln';

function createGitFixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'tangled-ci-fixture-'));
  const home = mkdtempSync(join(tmpdir(), 'tangled-ci-home-'));
  const tmp = join(home, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (rel, content) => {
    mkdirSync(dirname(join(cwd, rel)), { recursive: true });
    writeFileSync(join(cwd, rel), content);
  };
  git(['init', '-qb', 'dev']);
  git(['config', 'user.email', 'ci@example.invalid']);
  git(['config', 'user.name', 'CI Fixture']);
  git(['remote', 'add', 'origin', 'https://tangled.org/samclemente.me/the-social-wire']);
  write('README.md', 'initial\n');
  write('services/appview/internal/source.go', 'package internal\n');
  git(['add', '.']);
  git(['commit', '-qm', 'base']);
  const base = git(['rev-parse', 'HEAD']);

  const commitFiles = (files, message = 'change') => {
    for (const [rel, content] of Object.entries(files)) write(rel, content);
    git(['add', '.']);
    git(['commit', '-qm', message]);
    return git(['rev-parse', 'HEAD']);
  };

  const pipelineFor = (sha, { branch = 'dev', kind = 'push', oldSha = base, id = 'pipe-1' } = {}) => ({
    id,
    repo,
    commit: sha,
    trigger: kind === 'push'
      ? { $type: 'org.tangled.event.push', repo, ref: `refs/heads/${branch}`, oldSha, newSha: sha }
      : { $type: 'org.tangled.ci.trigger.manual', repo, ref: `refs/heads/${branch}`, commit: sha },
    workflows: [{
      id: unifiedWorkflow,
      status: 'running',
      definition: {
        id: unifiedWorkflow,
        source: { $type: 'org.tangled.ci.defs#fileSource', repo, commit: sha, path: `.tangled/workflows/${unifiedWorkflow}` },
      },
    }],
  });

  const envFor = (sha, overrides = {}) => ({
    PATH: process.env.PATH,
    TMPDIR: tmp,
    HOME: home,
    TANGLED_PIPELINE_KIND: 'push',
    TANGLED_PIPELINE_ID: 'pipe-1',
    TANGLED_REF_NAME: 'dev',
    TANGLED_REF: 'refs/heads/dev',
    TANGLED_SHA: sha,
    TANGLED_REPO_REPO_DID: repo,
    TANGLED_SPINDLE_URL: 'https://spindle.tangled.network',
    TANGLED_VERCEL_TOPOLOGY: 'consolidated',
    VERCEL_WEB_PROJECT_ID: 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV',
    VERCEL_ORG_ID: 'team_bkhdFggoSZpUiLHe0aLuShOR',
    VERCEL_WEB_TOKEN: 'secret-web-token',
    ATCR_APP_PASSWORD: 'secret-atcr-password',
    RELEASE_GIT_SSH_KEY: 'secret-ssh-key',
    ...overrides,
  });

  return {
    cwd,
    tmp,
    base,
    git,
    commitFiles,
    pipelineFor,
    envFor,
    cleanup: () => {
      rmSync(cwd, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
}

test('detect classifies web-only, Apple-only, docs-only and pin-only pushes accurately', async () => {
  const fixture = createGitFixture();
  try {
    const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
    rmSync(fixture.tmp, { recursive: true, force: true });
    try {
      const cases = [
        { files: { 'apps/web/src/App.tsx': 'export const App = 1;\n' }, steps: ['web', 'webImage'], deployable: true },
        { files: { 'apps/apple/SocialWire/App.swift': 'struct App {}\n' }, steps: ['contracts'], deployable: false },
        { files: { 'docs/wiki/Intro.md': '# Intro\n' }, steps: ['docs'], deployable: false },
        { files: { 'config/appview-container-artifact.json': '{}\n' }, steps: ['ci'], deployable: true },
      ];
      let prev = fixture.base;
      for (const [index, entry] of cases.entries()) {
        const head = fixture.commitFiles(entry.files, `case-${index}`);
        const env = fixture.envFor(head, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: `pipe-${index}` });
        const plan = await detect({
          cwd: fixture.cwd,
          environment: env,
          fetchSpindle: async () => fixture.pipelineFor(head, { oldSha: prev, id: `pipe-${index}` }),
          readArtifact: () => ({ source: { commit: fixture.base } }),
          retryOptions: { attempts: 1, baseDelayMS: 0 },
        });
        assert.deepEqual(plan.verificationSteps, entry.steps);
        assert.equal(plan.sections.deployable, entry.deployable);
        assert.equal(plan.containerPinOutdated, false);
        assert.equal(plan.verified, false);
        assert.equal(plan.base, prev);
        prev = head;
      }
    } finally {
      rmSync(externalTmp, { recursive: true, force: true });
    }
  } finally {
    fixture.cleanup();
  }
});

test('detect fails closed on zero oldSha and marks deployable when dev container pin is outdated', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    // First change Go internal, then make a README-only commit while pin still points to base.
    const goCommit = fixture.commitFiles({ 'services/appview/internal/source.go': 'package internal // v2\n' }, 'go change');
    const readmeCommit = fixture.commitFiles({ 'README.md': 'updated\n' }, 'readme');
    const env = fixture.envFor(readmeCommit, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-pin-outdated' });
    const plan = await detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(readmeCommit, { oldSha: goCommit, id: 'pipe-pin-outdated' }),
      readArtifact: () => ({ source: { commit: fixture.base } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    assert.deepEqual(plan.verificationSteps, []);
    assert.equal(plan.containerPinOutdated, true);
    assert.equal(plan.sections.deployable, true);

    // Zero oldSha fails closed to matchAll.
    const zeroEnv = fixture.envFor(readmeCommit, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-zero' });
    const zeroPlan = await detect({
      cwd: fixture.cwd,
      environment: zeroEnv,
      fetchSpindle: async () => fixture.pipelineFor(readmeCommit, { oldSha: '0'.repeat(40), id: 'pipe-zero' }),
      readArtifact: () => ({ source: { commit: readmeCommit } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    assert.equal(zeroPlan.matchAll, true);
    assert.deepEqual(zeroPlan.verificationSteps, ['ci', 'docs', 'go', 'appviewImage', 'web', 'webImage']);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('detect enforces main push oldSha and Development parity', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    const head = fixture.commitFiles({ 'apps/web/src/page.tsx': 'export default 1;\n' }, 'web');
    const env = fixture.envFor(head, {
      TMPDIR: externalTmp,
      TANGLED_REF_NAME: 'main',
      TANGLED_REF: 'refs/heads/main',
      TANGLED_PIPELINE_ID: 'pipe-main',
    });
    const parityCalls = [];
    const plan = await detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(head, { branch: 'main', oldSha: fixture.base, id: 'pipe-main' }),
      parity: (_env, _cwd, _run, opts) => parityCalls.push(opts.pushBase),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    assert.deepEqual(parityCalls, [fixture.base]);
    assert.deepEqual(plan.verificationSteps, ['web', 'webImage']);

    await assert.rejects(detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(head, { branch: 'main', oldSha: '0'.repeat(40), id: 'pipe-main' }),
      parity: () => {},
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    }), /previous commit/);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('runTests executes only planned sections with secrets stripped and records verified receipt', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    const head = fixture.commitFiles({ 'services/appview/internal/source.go': 'package internal // test\n' }, 'go');
    const env = fixture.envFor(head, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-test' });
    await detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(head, { oldSha: fixture.base, id: 'pipe-test' }),
      readArtifact: () => ({ source: { commit: fixture.base } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });

    const executed = [];
    const receipt = runTests({
      cwd: fixture.cwd,
      environment: env,
      commandsForSection: section => [['mock-tool', [section]]],
      execute: (tool, args, opts) => {
        assert.equal(opts.env.VERCEL_WEB_TOKEN, undefined);
        assert.equal(opts.env.ATCR_APP_PASSWORD, undefined);
        assert.equal(opts.env.RELEASE_GIT_SSH_KEY, undefined);
        assert.equal(opts.env.PYTHONDONTWRITEBYTECODE, '1');
        executed.push([tool, ...args]);
        return '';
      },
    });
    assert.deepEqual(executed, [
      ['mock-tool', 'contracts'],
      ['mock-tool', 'go'],
      ['mock-tool', 'appviewImage'],
    ]);
    assert.equal(receipt.commit, head);
    assert.deepEqual(receipt.sections, ['contracts', 'go', 'appviewImage']);
    const saved = readPlan(planPath(env), { commit: head, pipeline: 'pipe-test' });
    assert.equal(saved.verified, true);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('runDeployment skips pull requests, skips non-deployable pushes, and blocks unverified plans', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    const prResult = await runDeployment({
      cwd: fixture.cwd,
      environment: fixture.envFor(fixture.base, { TANGLED_PIPELINE_KIND: 'pull_request', TMPDIR: externalTmp }),
      installVercel: () => assert.fail('PR must not install Vercel CLI'),
      deployRelease: async () => assert.fail('PR must not deploy'),
    });
    assert.equal(prResult.skipped, true);

    const head = fixture.commitFiles({ 'apps/apple/SocialWire/View.swift': 'struct View {}\n' }, 'ios');
    const env = fixture.envFor(head, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-ios' });
    await detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(head, { oldSha: fixture.base, id: 'pipe-ios' }),
      readArtifact: () => ({ source: { commit: fixture.base } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });

    // Cannot deploy before runTests sets verified=true.
    await assert.rejects(runDeployment({
      cwd: fixture.cwd,
      environment: env,
      installVercel: () => assert.fail('unverified run must not install Vercel CLI'),
      deployRelease: async () => assert.fail('unverified run must not deploy'),
    }), /verification step has not completed/);

    runTests({
      cwd: fixture.cwd,
      environment: env,
      commandsForSection: () => [],
      execute: () => '',
    });

    // Non-deployable Apple push skips Vercel CLI installation and deployment cleanly.
    const skipped = await runDeployment({
      cwd: fixture.cwd,
      environment: env,
      execute: (tool, args) => {
        if (tool === 'git' && args[0] === 'ls-remote') return `${head}\trefs/heads/dev`;
        return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8' }).trim();
      },
      readArtifact: () => ({ source: { commit: fixture.base } }),
      installVercel: () => assert.fail('non-deployable push must not install Vercel CLI'),
      deployRelease: async () => assert.fail('non-deployable push must not deploy'),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    assert.equal(skipped.skipped, true);
    assert.match(skipped.reason, /no deployable/);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('runDeployment dispatches standard deploy for web changes and container pilot for Go container changes', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    // 1. Web change with current pin -> standard deployRelease without RELEASE_GIT_SSH_KEY.
    const webHead = fixture.commitFiles({ 'apps/web/src/Home.tsx': 'export const Home = 1;\n' }, 'web');
    const webEnv = fixture.envFor(webHead, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-web' });
    await detect({
      cwd: fixture.cwd,
      environment: webEnv,
      fetchSpindle: async () => fixture.pipelineFor(webHead, { oldSha: fixture.base, id: 'pipe-web' }),
      readArtifact: () => ({ source: { commit: fixture.base } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    // Spindle clears each step's temporary directory when that step completes.
    const testTmp = mkdtempSync(join(externalTmp, 'test-'));
    const deployTmp = mkdtempSync(join(externalTmp, 'deploy-'));
    const path = planPath(webEnv);
    assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    const filtered = runTests({ cwd: fixture.cwd, environment: webEnv, selectedSections: ['go'],
      commandsForSection: () => assert.fail('unaffected Go section must not execute') });
    assert.deepEqual(filtered.sections, []);
    assert.equal(readPlan(path).verified, false);
    runTests({ cwd: fixture.cwd, environment: { ...webEnv, TMPDIR: testTmp }, commandsForSection: () => [], execute: () => '' });

    let deployedArgs;
    const webReceipt = await runDeployment({
      cwd: fixture.cwd,
      environment: { ...webEnv, TMPDIR: deployTmp },
      execute: (tool, args) => {
        if (tool === 'git' && args[0] === 'ls-remote') return `${webHead}\trefs/heads/dev`;
        return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8' }).trim();
      },
      readArtifact: () => ({ source: { commit: fixture.base } }),
      installVercel: () => '/mock/vercel/bin',
      migrateSchema: async () => ({ migrated: false, reason: 'schema-unchanged' }),
      deployRelease: async options => {
        deployedArgs = options;
        return { version: 1, deployments: [{ id: 'dpl_web' }] };
      },
      runContainerPilot: async () => assert.fail('current pin must not run container pilot'),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    assert.equal(webReceipt.deployments[0].id, 'dpl_web');
    assert.equal(deployedArgs.verifiedLocally, true);
    assert.equal(deployedArgs.verifiedTrigger.newSha, webHead);
    assert.equal(deployedArgs.environment.RELEASE_GIT_SSH_KEY, undefined);
    assert.ok(deployedArgs.environment.PATH.startsWith('/mock/vercel/bin'));

    // 2. Go container input change on dev -> container pilot with verified wait.
    const goHead = fixture.commitFiles({ 'services/appview/internal/source.go': 'package internal // changed\n' }, 'go');
    const goEnv = fixture.envFor(goHead, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-go' });
    await detect({
      cwd: fixture.cwd,
      environment: goEnv,
      fetchSpindle: async () => fixture.pipelineFor(goHead, { oldSha: webHead, id: 'pipe-go' }),
      readArtifact: () => ({ source: { commit: fixture.base } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    runTests({ cwd: fixture.cwd, environment: goEnv, commandsForSection: () => [], execute: () => '' });

    let pilotCalled = false;
    const goReceipt = await runDeployment({
      cwd: fixture.cwd,
      environment: goEnv,
      execute: (tool, args) => {
        if (tool === 'git' && args[0] === 'ls-remote') return `${goHead}\trefs/heads/dev`;
        return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8' }).trim();
      },
      readArtifact: () => ({ source: { commit: fixture.base } }),
      installVercel: () => '/mock/vercel/bin',
      deployRelease: async () => assert.fail('outdated pin on dev must run container pilot'),
      runContainerPilot: async options => {
        pilotCalled = true;
        assert.equal(options.allowSelfManual, true);
        assert.equal(options.environment.RELEASE_GIT_SSH_KEY, 'secret-ssh-key');
        const waited = await options.wait();
        assert.equal(waited.complete, true);
        return { pin: 'f'.repeat(40), rollout: 'pinned-pending-deployment' };
      },
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    assert.equal(pilotCalled, true);
    assert.equal(goReceipt.mode, 'container-pilot');
    assert.equal(goReceipt.rollout, 'pinned-pending-deployment');
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('detect on pull_request uses merge-base and runs parity for main targets without querying Spindle', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    fixture.git(['update-ref', 'refs/remotes/origin/main', fixture.base]);
    const head = fixture.commitFiles({ 'apps/web/src/Card.tsx': 'export const Card = 1;\n' }, 'pr change');
    const env = fixture.envFor(head, {
      TMPDIR: externalTmp,
      TANGLED_PIPELINE_KIND: 'pull_request',
      TANGLED_PR_TARGET_BRANCH: 'main',
      TANGLED_PIPELINE_ID: 'pipe-pr-main',
    });
    const parityCalled = [];
    const plan = await detect({
      cwd: fixture.cwd,
      environment: env,
      execute: (tool, args, opts) => {
        if (tool === 'git' && args[0] === 'fetch') return '';
        return execFileSync(tool, args, { cwd: opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      },
      fetchSpindle: async () => assert.fail('PR detect must not query Spindle'),
      parity: () => parityCalled.push('main'),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    assert.deepEqual(parityCalled, ['main']);
    assert.equal(plan.base, fixture.base);
    assert.deepEqual(plan.verificationSteps, ['web', 'webImage']);
    assert.equal(plan.sections.deployable, true);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('runDeployment rejects stale branch before installing Vercel CLI', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    const head = fixture.commitFiles({ 'apps/web/src/Stale.tsx': 'export const Stale = 1;\n' }, 'stale');
    const env = fixture.envFor(head, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-stale' });
    await detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(head, { oldSha: fixture.base, id: 'pipe-stale' }),
      readArtifact: () => ({ source: { commit: fixture.base } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    runTests({ cwd: fixture.cwd, environment: env, commandsForSection: () => [], execute: () => '' });

    await assert.rejects(runDeployment({
      cwd: fixture.cwd,
      environment: env,
      execute: (tool, args) => {
        if (tool === 'git' && args[0] === 'ls-remote') return `${'9'.repeat(40)}\trefs/heads/dev`;
        return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8' }).trim();
      },
      installVercel: () => assert.fail('stale branch must stop before installing Vercel CLI'),
      deployRelease: async () => assert.fail('stale branch must not deploy'),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    }), /branch moved/);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('ensurePinnedVercelCli installs without secrets and writes JS wrapper', () => {
  const home = mkdtempSync(join(tmpdir(), 'tangled-vercel-cli-'));
  try {
    const calls = [];
    const binDir = ensurePinnedVercelCli({
      home,
      environment: { PATH: '/bin', VERCEL_WEB_TOKEN: 'secret', ATCR_APP_PASSWORD: 'secret', RELEASE_GIT_SSH_KEY: 'secret' },
      execute: (tool, args, opts) => {
        assert.equal(opts.env.VERCEL_WEB_TOKEN, undefined);
        assert.equal(opts.env.ATCR_APP_PASSWORD, undefined);
        assert.equal(opts.env.RELEASE_GIT_SSH_KEY, undefined);
        calls.push([tool, args]);
        return '';
      },
    });
    assert.equal(calls[0][0], 'npm');
    assert.ok(calls[0][1].includes('vercel@65.16.0'));
    assert.equal(calls[1][0], join(binDir, 'vercel'));
    assert.deepEqual(calls[1][1], ['--version']);
    assert.ok(existsSync(join(binDir, 'vercel')));
    assert.match(readFileSync(join(binDir, 'vercel'), 'utf8'), /@vercel\/cli-support\/dist\/vc\.js/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('sectionCommands maps each section cleanly and retryOperation handles transient errors', async () => {
  const contractsFresh = sectionCommands('contracts', process.cwd(), { hasNodeModules: false });
  assert.deepEqual(contractsFresh[0], ['bun', ['install', '--frozen-lockfile']]);
  assert.deepEqual(contractsFresh[1], ['bun', ['--cwd', 'packages/lexicons', 'test']]);
  assert.deepEqual(contractsFresh[2], ['bun', ['--cwd', 'packages/spec', 'test', '--timeout', '30000']]);
  assert.equal(sectionCommands('contracts', process.cwd(), { hasNodeModules: true }).length, 2);
  assert.equal(sectionCommands('ci', process.cwd()).length, 1);
  assert.equal(sectionCommands('docs', process.cwd()).length, 2);
  assert.equal(sectionCommands('go', process.cwd())[0][0], 'docker');
  const webFresh = sectionCommands('web', process.cwd(), { hasNodeModules: false });
  assert.deepEqual(webFresh[0], ['bun', ['install', '--frozen-lockfile']]);
  assert.equal(webFresh[1][0], 'env');
  assert.equal(webFresh[1][1][0], 'NEXT_PUBLIC_APP_ENV=test');
  assert.equal(sectionCommands('web', process.cwd(), { hasNodeModules: true }).length, 1);
  assert.deepEqual(sectionCommands('webImage', process.cwd()), [['bash', ['scripts/ci/verify-runtime-images.sh', 'web-image']]]);
  assert.throws(() => sectionCommands('unknown', process.cwd()));

  let tries = 0;
  const value = await retryOperation(() => {
    if (++tries < 3) throw new Error('transient');
    return 'ok';
  }, { attempts: 3, baseDelayMS: 0 });
  assert.equal(value, 'ok');
  assert.equal(tries, 3);
  await assert.rejects(retryOperation(() => { throw new Error('permanent'); }, { attempts: 2, baseDelayMS: 0 }), /permanent/);
});

test('hosted protected releases migrate the schema after verification and before deploying', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    const head = fixture.commitFiles({ 'apps/web/src/Schema.tsx': 'export const Schema = 1;\n' }, 'web');
    const env = fixture.envFor(head, { TMPDIR: externalTmp, TANGLED_PIPELINE_ID: 'pipe-schema' });
    await detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(head, { oldSha: fixture.base, id: 'pipe-schema' }),
      readArtifact: () => ({ source: { commit: fixture.base } }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    const release = (overrides) => runDeployment({
      cwd: fixture.cwd,
      environment: { ...env, TMPDIR: mkdtempSync(join(externalTmp, 'deploy-')) },
      hostedShards: true,
      execute: (tool, args) => {
        if (tool === 'git' && args[0] === 'ls-remote') return `${head}\trefs/heads/dev`;
        return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8' }).trim();
      },
      readArtifact: () => ({ source: { commit: fixture.base } }),
      installVercel: () => '/mock/vercel/bin',
      runContainerPilot: async () => assert.fail('current pin must not run container pilot'),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
      ...overrides,
    });
    const order = [];
    await release({
      waitVerified: async context => { order.push(`verified:${context.sha}`); return { complete: true }; },
      migrateSchema: async ({ context, environment }) => {
        assert.ok(environment.PATH.startsWith('/mock/vercel/bin'));
        order.push(`migrate:${context.branch}`);
        return { migrated: false, reason: 'schema-unchanged' };
      },
      deployRelease: async ({ wait }) => {
        order.push('build-local');
        await wait({ sha: head, branch: 'dev' });
        order.push('deploy');
        return { version: 1 };
      },
    });
    assert.deepEqual(order, ['build-local', `verified:${head}`, 'migrate:dev', 'deploy']);

    await assert.rejects(release({
      waitVerified: async () => ({ complete: true }),
      migrateSchema: async () => { throw new Error('schema guard failed'); },
      deployRelease: async ({ wait }) => {
        await wait({ sha: head, branch: 'dev' });
        assert.fail('a failed migration must keep the previous release serving');
      },
    }), /schema guard failed/);

    await assert.rejects(release({
      waitVerified: async () => { throw new Error('verification failed'); },
      migrateSchema: async () => assert.fail('unverified revisions must never migrate'),
      deployRelease: async ({ wait }) => {
        await wait({ sha: head, branch: 'dev' });
        assert.fail('unverified revisions must never deploy');
      },
    }), /verification failed/);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('manual protected releases verify and migrate against their push verification pipeline', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    const head = fixture.commitFiles({ 'apps/web/src/Manual.tsx': 'export const Manual = 1;\n' }, 'web');
    const env = fixture.envFor(head, { TMPDIR: externalTmp, TANGLED_PIPELINE_KIND: 'manual', TANGLED_PIPELINE_ID: 'pipe-release', TANGLED_DOCKER_AVAILABLE: 'false' });
    await detect({
      cwd: fixture.cwd,
      environment: env,
      fetchSpindle: async () => fixture.pipelineFor(head, { kind: 'manual', id: 'pipe-release' }),
      retryOptions: { attempts: 1, baseDelayMS: 0 },
    });
    const release = (environment, overrides) => runDeployment({
      cwd: fixture.cwd,
      environment: { ...environment, TMPDIR: mkdtempSync(join(externalTmp, 'deploy-')) },
      hostedShards: true,
      execute: (tool, args) => {
        if (tool === 'git' && args[0] === 'ls-remote') return `${head}\trefs/heads/dev`;
        return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8' }).trim();
      },
      installVercel: () => '/mock/vercel/bin',
      retryOptions: { attempts: 1, baseDelayMS: 0 },
      ...overrides,
    });

    await assert.rejects(release(env, {
      deployRelease: async () => assert.fail('a manual release without push verification must not deploy'),
    }), /push verification pipeline/);

    const order = [];
    await release({ ...env, TANGLED_INPUT_VERIFICATION_PIPELINE_ID: 'pipe-push' }, {
      waitVerified: async context => { order.push(`verified:${context.verificationPipeline}`); return { complete: true }; },
      migrateSchema: async ({ context }) => { order.push(`migrate:${context.branch}`); return { migrated: false }; },
      deployRelease: async ({ wait, environment }) => {
        assert.equal(environment.TANGLED_INPUT_VERIFICATION_PIPELINE_ID, 'pipe-push');
        await wait({ sha: head, branch: 'dev', verificationPipeline: 'pipe-push' });
        order.push('deploy');
        return { version: 1 };
      },
    });
    assert.deepEqual(order, ['verified:pipe-push', 'migrate:dev', 'deploy']);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});

test('manual Production releases inherit patch parity from their protected push verification', async () => {
  const fixture = createGitFixture();
  const externalTmp = mkdtempSync(join(tmpdir(), 'tangled-ci-plans-'));
  rmSync(fixture.tmp, { recursive: true, force: true });
  try {
    const head = fixture.commitFiles({ 'apps/web/src/Promote.tsx': 'export const Promote = 1;\n' }, 'promote');
    const env = fixture.envFor(head, {
      TMPDIR: externalTmp, TANGLED_PIPELINE_KIND: 'manual', TANGLED_PIPELINE_ID: 'pipe-release',
      TANGLED_REF_NAME: 'main', TANGLED_REF: 'refs/heads/main',
    });
    const manual = fixture.pipelineFor(head, { branch: 'main', kind: 'manual', id: 'pipe-release' });
    const run = (pushPipeline, pushVerificationPipeline) => {
      const parityCalls = [];
      return detect({
        cwd: fixture.cwd,
        environment: env,
        execute: (tool, args, opts) => {
          if (tool === 'git' && args[0] === 'fetch') return '';
          return execFileSync(tool, args, { cwd: opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
        },
        fetchSpindle: async context => context.verificationPipeline === 'pipe-release' ? manual : pushPipeline,
        parity: (_env, _cwd, _run, opts) => parityCalls.push(opts),
        pushVerificationPipeline,
        retryOptions: { attempts: 1, baseDelayMS: 0 },
      }).then(() => parityCalls);
    };

    const push = fixture.pipelineFor(head, { branch: 'main', id: 'pipe-push', oldSha: fixture.base });
    const [inherited] = await run(push, 'pipe-push');
    assert.equal(inherited.pushBase, fixture.base);
    assert.equal(inherited.requireDevelopmentAncestry, undefined);

    await assert.rejects(run(fixture.pipelineFor(fixture.base, { branch: 'main', id: 'pipe-push' }), 'pipe-push'), /protected push verification/);
    await assert.rejects(run(fixture.pipelineFor(head, { branch: 'dev', id: 'pipe-push' }), 'pipe-push'), /protected push verification/);

    const [selfVerified] = await run(undefined, undefined);
    assert.equal(selfVerified.requireDevelopmentAncestry, true);
  } finally {
    rmSync(externalTmp, { recursive: true, force: true });
    fixture.cleanup();
  }
});
