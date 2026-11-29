import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageIdentity } from './prepare-atcr-vercel-pilot.mjs';
import { pilotEnvironment } from './atcr-pilot.mjs';

const project = 'prj_LvFeZ9T0TFKITd8TmARy0a0sj8nV';
const team = 'team_bkhdFggoSZpUiLHe0aLuShOR';
const repository = 'social-wire-integrations';
const digestPattern = /^sha256:[a-f0-9]{64}$/;

function command(tool, args, { cwd, environment }) {
  try {
    return execFileSync(tool, args, { cwd, env: environment, encoding: 'utf8', timeout: 600_000,
      maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch { throw new Error('Registry staging command failed; no deployment attempted.'); }
}

// VCR is a platform staging copy. ATCR remains the canonical accepted artifact.
export function stageRegistry(receipt, { cwd = process.cwd(), environment = process.env, execute = command } = {}) {
  if (receipt?.version !== 1 || receipt.environment !== 'development' || receipt.service !== 'integrations' ||
    receipt.repository !== 'did:plc:akmh2xiv3o33rhjl6v3iyn6n' ||
    !/^[a-f0-9]{40}$/.test(receipt.commit ?? '') || receipt.commit !== environment.TANGLED_SHA ||
    !/^atcr\.io\/samclemente\.me\/social-wire-integrations@sha256:[a-f0-9]{64}$/.test(receipt.image ?? '') ||
    receipt.image.split('@')[1] !== receipt.digest || !digestPattern.test(receipt.imageID ?? '') || receipt.deployment !== 'not-deployed') throw new Error('Accepted exact-commit ATCR receipt required for VCR staging.');
  if (environment.TANGLED_PIPELINE_KIND !== 'manual' || environment.TANGLED_REF_NAME !== 'dev' || environment.TANGLED_REF !== 'refs/heads/dev' ||
    environment.VERCEL_ORG_ID !== team || environment.VERCEL_WEB_PROJECT_ID !== project || !environment.VERCEL_WEB_TOKEN) throw new Error('Verified manual Development project credentials required.');
  const directory = mkdtempSync(join(tmpdir(), 'social-wire-vcr-'));
  const clean = pilotEnvironment(environment, join(directory, 'docker'));
  const apiEnv = { ...clean, VERCEL_TOKEN: environment.VERCEL_WEB_TOKEN, VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: project };
  const run = (tool, args, env = clean) => execute(tool, args, { cwd, environment: env });
  const api = path => JSON.parse(run('vercel', ['api', `${path}${path.includes('?') ? '&' : '?'}teamId=${team}`], apiEnv));
  try {
    const p = api(`/v9/projects/${project}`), t = api(`/v2/teams/${team}`);
    const slug = /^[a-z0-9][a-z0-9-]*$/;
    if (p.id !== project || p.accountId !== team || (p.rootDirectory ?? null) !== null || t.id !== team || !slug.test(p.name ?? '') || !slug.test(t.slug ?? '')) throw new Error('VCR project/team identity differs from the existing deployment.');
    const acceptedRaw = run('docker', ['image', 'inspect', receipt.image]);
    if (JSON.parse(acceptedRaw)[0]?.Id !== receipt.imageID) throw new Error('Accepted local image differs from ATCR receipt.');
    const accepted = imageIdentity(acceptedRaw);
    const list = JSON.parse(run('vercel', ['vcr', 'ls', '--project', project, '--scope', team, '--limit', '100', '--json'], apiEnv));
    if (!Array.isArray(list.repositories) || list.nextCursor || list.pagination?.next) throw new Error('VCR repositories could not be completely inspected.');
    if (!list.repositories.some(value => value.name === repository)) {
      run('vercel', ['vcr', 'create', repository, '--project', project, '--scope', team, '--json'], apiEnv);
    }
    run('vercel', ['vcr', 'login', 'docker', '--project', project, '--scope', team], apiEnv);
    const name = `vcr.vercel.com/${t.slug}/${p.name}/${repository}`;
    const tag = `${name}:${receipt.commit}`;
    run('docker', ['tag', receipt.image, tag]);
    run('docker', ['push', tag]);
    const raw = run('docker', ['buildx', 'imagetools', 'inspect', '--raw', tag]);
    const descriptor = JSON.parse(run('docker', ['buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest}}', tag]));
    const digest = descriptor.digest;
    const manifest = JSON.parse(raw);
    if (!digestPattern.test(digest) || `sha256:${createHash('sha256').update(raw).digest('hex')}` !== digest ||
      manifest.schemaVersion !== 2 || !digestPattern.test(manifest.config?.digest ?? '') || !Array.isArray(manifest.layers)) throw new Error('VCR manifest digest could not be verified.');
    const vcrImage = `${name}@${digest}`;
    run('docker', ['image', 'rm', tag]);
    run('docker', ['pull', '--platform', 'linux/amd64', vcrImage]);
    if (!isDeepStrictEqual(accepted, imageIdentity(run('docker', ['image', 'inspect', vcrImage])))) throw new Error('VCR staging changed accepted runtime contents.');
    return { ...receipt, vcrImage, vcrDigest: digest, vcrRepository: repository,
      vcrRuntimeVerified: true, applicationRebuilt: false, platformImportVerified: false };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
