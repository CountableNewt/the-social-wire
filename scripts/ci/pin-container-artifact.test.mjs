import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pinContainerArtifact, pinMessage, pinRemote } from './pin-container-artifact.mjs';
import { validateContainerArtifact } from './container-artifact.mjs';

const digest = `sha256:${'c'.repeat(64)}`;

function repository() {
  const cwd = mkdtempSync(join(tmpdir(), 'pin-container-'));
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-q']); git(['config', 'user.email', 'fixture@example.invalid']); git(['config', 'user.name', 'Fixture']);
  mkdirSync(join(cwd, 'config'));
  writeFileSync(join(cwd, 'source.go'), 'image source\n');
  git(['add', '.']); git(['commit', '-qm', 'staged source']);
  const commit = git(['rev-parse', 'HEAD']), tree = git(['rev-parse', 'HEAD^{tree}']);
  const staged = { repository: 'did:plc:k5ntnrs3u7ttf2zzdod4bdln', commit, tree, pipeline: 'pilot', image: `atcr.io/samclemente.me/social-wire-appview@${digest}`, digest,
    vcrImage: `vcr.vercel.com/sam-clemente-s-team/the-social-wire-web/social-wire-appview@${digest}`, vcrDigest: digest, surfacesHealthy: true,
    deployment: { id: 'dpl_staged', url: 'https://staged.vercel.app', project: 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV' } };
  const environment = { PATH: process.env.PATH, HOME: process.env.HOME, TANGLED_PIPELINE_KIND: 'push', TANGLED_REF_NAME: 'dev', TANGLED_REF: 'refs/heads/dev', TANGLED_SHA: commit,
    RELEASE_GITHUB_TOKEN: 'release-token', ATCR_APP_PASSWORD: 'registry-secret', VERCEL_WEB_TOKEN: 'platform-secret' };
  return { cwd, git, staged, environment, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test('commits only the reviewed manifest on the staged revision and proposes a protected GitHub PR', () => {
  const fixture = repository();
  try {
    const pushes = [];
    const execute = (tool, args, options) => {
      for (const secret of ['RELEASE_GITHUB_TOKEN', 'ATCR_APP_PASSWORD', 'VERCEL_WEB_TOKEN']) assert.equal(options.env[secret], undefined);
      if (tool === 'gh') {
        assert.equal(options.env.GH_TOKEN, 'release-token');
        assert.deepEqual(args.slice(0, 8), ['pr', 'create', '--repo', 'CountableNewt/the-social-wire', '--head', pushes[0].at(-1).split('refs/heads/')[1], '--base', 'dev']);
        return 'https://github.com/CountableNewt/the-social-wire/pull/42';
      }
      if (args.includes('push')) {
        assert.equal(options.env.GH_TOKEN, 'release-token');
        pushes.push(args);
        return '';
      }
      assert.equal(options.env.GH_TOKEN, undefined);
      return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8', env: options.env });
    };
    const result = pinContainerArtifact(fixture.staged, { cwd: fixture.cwd, environment: fixture.environment, execute });
    assert.equal(pushes.length, 1);
    assert.deepEqual(pushes[0].slice(-4), ['push', '--quiet', pinRemote, `${result.pinCommit}:refs/heads/chore/pin-appview-${fixture.staged.commit}-pilot`]);
    assert.match(result.pullRequest, /pull\/42$/);
    assert.equal(fixture.git(['rev-parse', 'HEAD^']), fixture.staged.commit);
    assert.equal(fixture.git(['log', '-1', '--format=%s']), pinMessage);
    assert.equal(fixture.git(['log', '-1', '--format=%an']), 'Social Wire Release');
    assert.equal(fixture.git(['diff', '--name-only', 'HEAD^', 'HEAD']), 'config/appview-container-artifact.json');
    const manifest = JSON.parse(readFileSync(join(fixture.cwd, 'config/appview-container-artifact.json'), 'utf8'));
    assert.deepEqual(validateContainerArtifact(manifest), result.manifest);
    assert.equal(manifest.development.deploymentId, 'dpl_staged');
  } finally { fixture.cleanup(); }
});

test('refuses unhealthy, foreign or unclean staging and missing release credentials before committing', () => {
  for (const change of [
    fixture => { fixture.staged.surfacesHealthy = false; },
    fixture => { fixture.environment.TANGLED_SHA = 'f'.repeat(40); },
    fixture => { fixture.environment.TANGLED_REF_NAME = 'main'; fixture.environment.TANGLED_REF = 'refs/heads/main'; },
    fixture => { delete fixture.environment.RELEASE_GITHUB_TOKEN; },
    fixture => { fixture.environment.RELEASE_GITHUB_TOKEN = 'invalid token'; },
    fixture => { writeFileSync(join(fixture.cwd, 'untracked.txt'), 'dirty\n'); },
  ]) {
    const fixture = repository();
    try {
      change(fixture);
      const head = fixture.git(['rev-parse', 'HEAD']);
      assert.throws(() => pinContainerArtifact(fixture.staged, { cwd: fixture.cwd, environment: fixture.environment,
        execute: (tool, args, options) => { assert.notEqual(args[0], 'push'); return execFileSync(tool, args, { cwd: fixture.cwd, encoding: 'utf8', env: options.env }); } }));
      assert.equal(fixture.git(['rev-parse', 'HEAD']), head);
    } finally { fixture.cleanup(); }
  }
});
