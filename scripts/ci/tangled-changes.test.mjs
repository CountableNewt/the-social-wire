import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { classifyChangedPaths, detectChangedSections } from './tangled-changes.mjs';

test('web-only changes run web checks and deploy while skipping Go, AppView image, docs and CI tests', () => {
  const result = classifyChangedPaths(['apps/web/src/components/Feed.tsx']);
  assert.equal(result.matchAll, false);
  assert.deepEqual(result.sections, {
    ci: false,
    docs: false,
    contracts: false,
    web: true,
    webImage: true,
    go: false,
    appviewImage: false,
    deployable: true,
  });
  assert.deepEqual(result.verificationSteps, ['web', 'webImage']);
});

test('Go internal changes run Go, AppView image, fast contracts and deploy while skipping Web', () => {
  const result = classifyChangedPaths(['services/appview/internal/reader/routes.go']);
  assert.deepEqual(result.sections, {
    ci: false,
    docs: false,
    contracts: true,
    web: false,
    webImage: false,
    go: true,
    appviewImage: true,
    deployable: true,
  });
  assert.deepEqual(result.verificationSteps, ['contracts', 'go', 'appviewImage']);
});

test('legacy iOS scope list change also triggers Web tests because atprotoOAuthScopes.test.ts reads it', () => {
  const result = classifyChangedPaths(['services/appview/internal/edge/legacy_ios_scopes.txt']);
  assert.equal(result.sections.web, true);
  assert.equal(result.sections.webImage, true);
  assert.equal(result.sections.go, true);
  assert.equal(result.sections.appviewImage, true);
  assert.equal(result.sections.deployable, true);
  // Contracts are covered by Web when Web runs.
  assert.deepEqual(result.verificationSteps, ['go', 'appviewImage', 'web', 'webImage']);
});

test('Apple-only changes run only fast contract checks and skip Web, Go, AppView image and Vercel deploy', () => {
  const result = classifyChangedPaths(['apps/apple/SocialWire/Services/Gateway/SocialWireGatewayClient.swift']);
  assert.deepEqual(result.sections, {
    ci: false,
    docs: false,
    contracts: true,
    web: false,
    webImage: false,
    go: false,
    appviewImage: false,
    deployable: false,
  });
  assert.deepEqual(result.verificationSteps, ['contracts']);
});

test('Docs-only changes run only public docs checks and skip Vercel deploy', () => {
  const result = classifyChangedPaths(['docs/wiki/Home.md', 'docs/user-guide/Getting-Started.md']);
  assert.deepEqual(result.sections, {
    ci: false,
    docs: true,
    contracts: false,
    web: false,
    webImage: false,
    go: false,
    appviewImage: false,
    deployable: false,
  });
  assert.deepEqual(result.verificationSteps, ['docs']);
});

test('Container pin-only commit runs fast CI guards and deploys without rebuilding Go, AppView image or Web', () => {
  const result = classifyChangedPaths(['config/appview-container-artifact.json']);
  assert.deepEqual(result.sections, {
    ci: true,
    docs: false,
    contracts: false,
    web: false,
    webImage: false,
    go: false,
    appviewImage: false,
    deployable: true,
  });
  assert.deepEqual(result.verificationSteps, ['ci']);
});

test('Bruno-only changes run only fast contract checks and skip Go, AppView image, Web and deploy', () => {
  const result = classifyChangedPaths(['services/appview/bruno/XRPC/app.thesocialwire.publication.getSidebar.bru']);
  assert.deepEqual(result.sections, {
    ci: false,
    docs: false,
    contracts: true,
    web: false,
    webImage: false,
    go: false,
    appviewImage: false,
    deployable: false,
  });
  assert.deepEqual(result.verificationSteps, ['contracts']);
});

test('Standalone Dockerfile changes verify AppView image and contracts without deploying to Vercel', () => {
  const result = classifyChangedPaths(['services/appview/Dockerfile.standalone']);
  assert.deepEqual(result.sections, {
    ci: false,
    docs: false,
    contracts: true,
    web: false,
    webImage: false,
    go: false,
    appviewImage: true,
    deployable: false,
  });
  assert.deepEqual(result.verificationSteps, ['contracts', 'appviewImage']);
});

test('Container Dockerfile changes trigger deployable + contracts without requiring Go unit tests', () => {
  const result = classifyChangedPaths(['services/appview/Dockerfile.container']);
  assert.equal(result.sections.deployable, true);
  assert.equal(result.sections.contracts, true);
  assert.equal(result.sections.web, false);
});

test('Non-code metadata changes skip all checks and skip Vercel deploy', () => {
  const result = classifyChangedPaths(['README.md', 'CONTRIBUTING.md']);
  assert.deepEqual(result.verificationSteps, []);
  assert.equal(result.sections.deployable, false);
});

test('Core Tangled CI workflow and orchestrator edits fail closed and verify everything', () => {
  for (const path of [
    '.tangled/workflows/ci.yml',
    '.tangled/workflows/ci-web.yml',
    '.tangled/workflows/ci-web-image.yml',
    'scripts/ci/tangled-ci.mjs',
    'scripts/ci/tangled-changes.mjs',
    'scripts/ci/tangled-verify.mjs',
  ]) {
    const result = classifyChangedPaths([path]);
    assert.equal(result.matchAll, true, `${path} must force full verification`);
    assert.deepEqual(result.verificationSteps, ['ci', 'docs', 'go', 'appviewImage', 'web', 'webImage']);
    assert.equal(result.sections.deployable, true);
  }
});

test('Shared package and lexicon changes cover every affected runtime', () => {
  const lexicon = classifyChangedPaths(['packages/lexicons/app/thesocialwire/personal.json']);
  assert.deepEqual(lexicon.verificationSteps, ['go', 'web', 'webImage']);
  assert.equal(lexicon.sections.deployable, true);

  const openapi = classifyChangedPaths(['packages/spec/openapi.yaml']);
  assert.deepEqual(openapi.verificationSteps, ['contracts', 'go']);
  assert.equal(openapi.sections.deployable, false);

  const vercelConfig = classifyChangedPaths(['scripts/vercel-config.ts']);
  assert.deepEqual(vercelConfig.verificationSteps, ['contracts']);
  assert.equal(vercelConfig.sections.deployable, true);
});

test('detectChangedSections reads real git diffs and fails closed on missing or zero base', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tangled-changes-git-'));
  const git = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (rel, content) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  };
  try {
    git(['init', '-qb', 'dev']);
    git(['config', 'user.email', 'ci@example.invalid']);
    git(['config', 'user.name', 'CI']);
    write('README.md', 'base\n');
    git(['add', '.']);
    git(['commit', '-qm', 'base']);
    const base = git(['rev-parse', 'HEAD']);
    write('apps/web/src/page.tsx', 'export default function Page() {}\n');
    git(['add', '.']);
    git(['commit', '-qm', 'web change']);
    const head = git(['rev-parse', 'HEAD']);

    const detected = detectChangedSections({ cwd: dir, base, head });
    assert.equal(detected.matchAll, false);
    assert.deepEqual(detected.files, ['apps/web/src/page.tsx']);
    assert.deepEqual(detected.verificationSteps, ['web', 'webImage']);
    assert.equal(detected.sections.deployable, true);

    assert.equal(detectChangedSections({ cwd: dir, base: '0'.repeat(40), head }).matchAll, true);
    assert.equal(detectChangedSections({ cwd: dir, base: '', head }).matchAll, true);
    assert.equal(detectChangedSections({ cwd: dir, base: head, head }).matchAll, true);
    assert.equal(detectChangedSections({ cwd: dir, base, head, matchAll: true }).matchAll, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('test-only pushes verify both clients and backend without creating duplicate deployments', () => {
  const tests = ['apps/web/src/__tests__/reader.test.tsx', 'services/appview/internal/reader/routes_test.go'];
  const { sections } = classifyChangedPaths(tests);
  assert.ok(sections.web && sections.go);
  assert.equal(sections.deployable, false);
  for (const runtime of ['apps/web/src/lib/reader.ts', 'services/appview/internal/reader/routes.go']) {
    assert.equal(classifyChangedPaths([...tests, runtime]).sections.deployable, true);
  }
  assert.equal(classifyChangedPaths(tests, { matchAll: true }).sections.deployable, true);
});
