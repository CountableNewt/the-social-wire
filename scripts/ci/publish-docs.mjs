import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCheckout, verifyProductionParity } from './tangled-verify.mjs';

export const publisherGoImage = 'golang:1.27-bookworm@sha256:8c4f7ee39e95f12739404475e5be21f2be462ddeb4470eb0f88f5edbd330a375';

const sourceRepository = 'https://tangled.org/samclemente.me/lichen-publish';
const stateRemote = 'git@tangled.org:samclemente.me/lichen-publish';
const appRepository = 'did:plc:k5ntnrs3u7ttf2zzdod4bdln';
const appRemotes = new Set(['https://github.com/CountableNewt/the-social-wire', 'https://github.com/CountableNewt/the-social-wire.git', 'git@tangled.org:samclemente.me/the-social-wire', 'https://tangled.org/samclemente.me/the-social-wire', 'https://knot1.tangled.sh/did:plc:k5ntnrs3u7ttf2zzdod4bdln', 'ssh://git@knot1.tangled.sh/did:plc:k5ntnrs3u7ttf2zzdod4bdln', 'https://knot1.tangled.sh/samclemente.me/the-social-wire', 'https://knot1.tangled.sh/repo/rkbun7berbohe6huwmh2hxurqe']);
const shaPattern = /^[a-f0-9]{40}$/;

export function publishingContext(environment) {
  if (environment.TANGLED_REF_NAME !== 'main' || environment.TANGLED_REF !== 'refs/heads/main') throw new Error('Documentation publishing requires the protected main branch.');
  if (!['push', 'manual'].includes(environment.TANGLED_PIPELINE_KIND)) throw new Error('Documentation publishing accepts only protected push or manual runs.');
  if (!shaPattern.test(environment.TANGLED_SHA ?? '')) throw new Error('A full immutable source commit is required.');
  if (environment.TANGLED_REPO_REPO_DID !== appRepository) throw new Error('Unexpected publishing repository identity.');
  if (environment.TANGLED_PIPELINE_SOURCE && environment.TANGLED_PIPELINE_SOURCE !== appRepository) throw new Error('Fork sources cannot publish documentation.');
  if (!/^[A-Za-z0-9._~-]{1,128}$/.test(environment.TANGLED_PIPELINE_ID ?? '')) throw new Error('Pipeline identity is required.');
  return { sha: environment.TANGLED_SHA, repo: appRepository, pipeline: environment.TANGLED_PIPELINE_ID };
}

export function publisherPin(value) {
  if (value?.version !== 1 || value.repository !== sourceRepository || value.stateRemote !== stateRemote || value.stateBranch !== 'ci-state/social-wire') throw new Error('Publisher source and state identities must match the reviewed integration.');
  if (!shaPattern.test(value.commit ?? '') || !/^[a-f0-9]{64}$/.test(value.archiveSha256 ?? '')) throw new Error('An immutable publisher commit and archive SHA-256 are required.');
  if (typeof value.sshKnownHosts !== 'string' || value.sshKnownHosts.length > 16384 || !value.sshKnownHosts.trim() || value.sshKnownHosts.split('\n').filter(Boolean).some(line => !/^tangled\.org (?:ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa) [A-Za-z0-9+/]+={0,2}$/.test(line))) throw new Error('Reviewed Tangled SSH host keys are required.');
  return value;
}

// Verification/build children inherit tool paths and certificates, never repository secrets.
export function cleanPublishingEnvironment(environment) {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => /^(?:PATH|HOME|TMPDIR|TMP|TEMP|USER|LOGNAME|LANG|LC_ALL|TZ|SSL_CERT_FILE|SSL_CERT_DIR|NIX_SSL_CERT_FILE)$/.test(key)));
}

export function assertPublishingTip(context, readGit) {
  const remote = readGit(['remote', 'get-url', 'origin']).trim();
  if (!appRemotes.has(remote)) throw new Error('Source origin is not the canonical repository.');
  const output = readGit(['ls-remote', '--symref', 'origin', 'HEAD', 'refs/heads/main']).trim().split('\n');
  if (!output.includes('ref: refs/heads/main\tHEAD') || !output.includes(`${context.sha}\tHEAD`) || !output.includes(`${context.sha}\trefs/heads/main`)) throw new Error('Default branch moved or differs from the source; publish the current verified main revision instead.');
}

function executeCommand(command, args, { cwd, env, capture = false, binary = false } = {}) {
  try {
    return execFileSync(command, args, { cwd, env, encoding: binary ? undefined : 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', timeout: 30 * 60 * 1000, maxBuffer: 128 * 1024 * 1024 });
  } catch {
    // Child stderr can include credentials returned by an upstream; don't replay it.
    throw new Error(`${command === process.execPath ? 'node' : command.split('/').at(-1)} failed; documentation publication stopped.`);
  }
}
function shellQuote(value) { return `'${value.replaceAll("'", "'\\''")}'`; }

export function publishDocumentation({
  cwd = process.cwd(), environment = process.env, execute = executeCommand,
  checkout, parity, readPin = () => JSON.parse(readFileSync(join(cwd, 'docs/lichen-publisher.json'), 'utf8')),
} = {}) {
  const context = publishingContext(environment);
  const pin = publisherPin(readPin());
  const clean = { ...cleanPublishingEnvironment(environment), GIT_TERMINAL_PROMPT: '0' };
  const run = (command, args, options = {}) => execute(command, args, { cwd, env: clean, ...options });
  const readGit = args => String(run('git', args, { capture: true })).trim();
  const check = checkout ?? (sha => verifyCheckout(sha, { cwd, readGit }));
  check(context.sha);
  assertPublishingTip(context, readGit);
  (parity ?? (() => verifyProductionParity(environment, cwd, (command, args) => run(command, args), { readGit })))();
  run(process.execPath, ['--test', 'scripts/ci/publish-docs.test.mjs']);
  run(process.execPath, ['scripts/ci/check-public-docs.mjs']);
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-lichen-'));
  try {
    const source = join(directory, 'publisher'); mkdirSync(source, { mode: 0o700 });
    const options = { cwd: source, env: clean };
    execute('git', ['init', '--quiet'], options);
    execute('git', ['remote', 'add', 'origin', pin.repository], options);
    execute('git', ['fetch', '--no-tags', '--depth=1', 'origin', pin.commit], options);
    const fetched = String(execute('git', ['rev-parse', '--verify', 'FETCH_HEAD^{commit}'], { ...options, capture: true })).trim();
    if (fetched !== pin.commit) throw new Error('Fetched publisher commit differs from the pin.');
    const archive = execute('git', ['archive', '--format=tar', pin.commit], { ...options, capture: true, binary: true });
    if (!Buffer.isBuffer(archive) || createHash('sha256').update(archive).digest('hex') !== pin.archiveSha256) throw new Error('Publisher archive integrity check failed.');
    execute('git', ['checkout', '--detach', pin.commit], options);
    const output = join(directory, 'bin'); mkdirSync(output, { mode: 0o700 });
    const binary = join(output, 'lichen-publish');
    // The spindle's nixpkgs does not expose Go 1.27. Use the verified official
    // Linux toolchain image; the source mount is read-only and receives no secrets.
    execute('docker', ['run', '--rm', '--init', '--platform', 'linux/amd64',
      '--mount', `type=bind,src=${source},dst=/workspace,readonly`,
      '--mount', `type=bind,src=${output},dst=/out`, '--workdir', '/workspace',
      '--env', 'CGO_ENABLED=0', '--env', 'GOTOOLCHAIN=local', '--env', 'GOFLAGS=-mod=readonly',
      '--env', 'GOSUMDB=sum.golang.org', '--env', 'GOPROXY=https://proxy.golang.org',
      publisherGoImage, 'bash', '-euxc',
      'go test ./...\ngo vet ./...\ngo build -buildvcs=false -trimpath -o /out/lichen-publish .'], { cwd: source, env: clean });
    check(context.sha);
    assertPublishingTip(context, readGit);
    const key = environment.LICHEN_GIT_SSH_KEY;
    if (typeof key !== 'string' || !/^-----BEGIN (?:(?:OPENSSH|RSA|EC) )?PRIVATE KEY-----\n/.test(key) || key.length > 65536) throw new Error('A dedicated state-repository SSH key is required.');
    if (!/^[A-Za-z0-9+/]{43}=$/.test(environment.LICHEN_STATE_KEY ?? '')) throw new Error('A 32-byte encrypted-state key is required.');
    let stateKey;
    try { stateKey = Buffer.from(environment.LICHEN_STATE_KEY ?? '', 'base64'); } catch { throw new Error('A 32-byte encrypted-state key is required.'); }
    if (stateKey.length !== 32) throw new Error('A 32-byte encrypted-state key is required.');
    const keyPath = join(directory, 'state-key');
    const hostsPath = join(directory, 'known_hosts');
    writeFileSync(keyPath, `${key.trim()}\n`, { mode: 0o600, flag: 'wx' });
    writeFileSync(hostsPath, `${pin.sshKnownHosts.trim()}\n`, { mode: 0o600, flag: 'wx' });
    const runtime = { ...clean, LICHEN_STATE_KEY: environment.LICHEN_STATE_KEY,
      GIT_SSH_COMMAND: `ssh -i ${shellQuote(keyPath)} -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${shellQuote(hostsPath)}` };
    assertPublishingTip(context, readGit);
    execute(binary, ['--publish', '--root', cwd, '--config', 'docs/lichen-sources.json',
      '--state-remote', pin.stateRemote, '--state-branch', pin.stateBranch,
      '--run-id', `${context.repo}:${context.pipeline}:${context.sha}`,
      '--source-commit', context.sha, '--source-branch', 'main', '--source-remote', 'origin',
      '--commit', context.sha, '--message', `Production documentation from CI run ${context.pipeline}`], { cwd, env: runtime });
    return { version: 1, commit: context.sha, publisherCommit: pin.commit, pipeline: context.pipeline };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(`CI_DOCUMENTATION_RECEIPT ${JSON.stringify(publishDocumentation())}`); }
  catch (error) { console.error(`Documentation publishing failed: ${error.message}`); process.exitCode = 1; }
}
