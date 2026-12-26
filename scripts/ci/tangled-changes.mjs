import { execFileSync } from 'node:child_process';

const fullVerificationFiles = new Set([
  '.tangled/workflows/ci.yml',
  '.tangled/workflows/ci-go.yml',
  '.tangled/workflows/ci-appview-image.yml',
  '.tangled/workflows/ci-release.yml',
  '.tangled/workflows/ci-web.yml',
  '.tangled/workflows/ci-web-image.yml',
  'scripts/ci/tangled-ci.mjs',
  'scripts/ci/tangled-changes.mjs',
  'scripts/ci/tangled-verify.mjs',
]);

const webMatchers = [
  /^apps\/web\//,
  /^packages\/read-state\//,
  /^packages\/vendor\//,
  /^packages\/lexicons\//,
  /^services\/appview\/internal\/edge\/legacy_ios_scopes\.txt$/,
  /^scripts\/check-bun-coverage-inventory\.ts$/,
  /^scripts\/generate-native-oauth-metadata\.ts$/,
  /^scripts\/ci\/verify-runtime-images/,
  /^scripts\/ci\/run-web-coverage-batched\.mjs$/,
  /^scripts\/ci\/emit-log\.py$/,
  /^package\.json$/,
  /^bun\.lock$/,
  /^turbo\.json$/,
  /^\.dockerignore$/,
];

const sectionMatchers = {
  ci: [
    /^scripts\/ci\//,
    /^\.tangled\/workflows\//,
    /^config\/appview-container-artifact\.json$/,
    /^config\/tangled-known-hosts$/,
  ],
  docs: [
    /^docs\/wiki\//,
    /^docs\/user-guide\//,
    /^docs\/lichen-sources\.json$/,
    /^scripts\/ci\/check-public-docs/,
    /^scripts\/check-wiki-links\.sh$/,
  ],
  contracts: [
    /^packages\/lexicons\//,
    /^packages\/spec\//,
    /^apps\/apple\//,
    /^services\/appview\//,
    /^docs\/runbooks\//,
    /^scripts\//,
    /^tools\//,
    /^vercel\.ts$/,
    /^package\.json$/,
    /^bun\.lock$/,
    /^turbo\.json$/,
    /^\.github\/workflows\/ci\.yml$/,
  ],
  web: webMatchers,
  webImage: webMatchers,
  go: [
    /^services\/appview\/go\.(?:mod|sum)$/,
    /^services\/appview\/cmd\//,
    /^services\/appview\/internal\//,
    /^packages\/spec\/openapi\.yaml$/,
    /^packages\/lexicons\//,
  ],
  appviewImage: [
    /^services\/appview\/Dockerfile\.standalone$/,
    /^services\/appview\/bin\/standalone-entrypoint$/,
    /^services\/appview\/go\.(?:mod|sum)$/,
    /^services\/appview\/cmd\/(?:appview|sqlite-backup|database-preflight)\//,
    /^services\/appview\/internal\//,
    /^\.dockerignore$/,
    /^scripts\/ci\/verify-runtime-images/,
  ],
  deployable: [
    /^apps\/web\//,
    /^packages\/read-state\//,
    /^packages\/vendor\//,
    /^packages\/lexicons\//,
    /^services\/appview\/Dockerfile\.container$/,
    /^services\/appview\/go\.(?:mod|sum)$/,
    /^services\/appview\/cmd\//,
    /^services\/appview\/internal\//,
    /^services\/appview\/scripts\/vercel-build\.sh$/,
    /^config\/appview-container-artifact\.json$/,
    /^vercel\.ts$/,
    /^scripts\/vercel-config\.ts$/,
    /^scripts\/render-vercel-config\.ts$/,
    /^scripts\/generate-native-oauth-metadata\.ts$/,
    /^package\.json$/,
    /^bun\.lock$/,
    /^turbo\.json$/,
    /^\.dockerignore$/,
  ],
};

export const sectionOrder = Object.freeze(['ci', 'docs', 'contracts', 'go', 'appviewImage', 'web', 'webImage']);

function matchesAny(file, patterns) {
  return patterns.some(pattern => pattern.test(file));
}

/** Classify repository-relative changed paths into affected verification and deploy sections. */
export function classifyChangedPaths(rawPaths, { matchAll = false } = {}) {
  const files = [...new Set((rawPaths ?? []).map(path => String(path).trim()).filter(Boolean))].sort();
  const forceAll = Boolean(matchAll) || files.some(file => fullVerificationFiles.has(file));

  const sections = {
    ci: forceAll,
    docs: forceAll,
    contracts: forceAll,
    web: forceAll,
    webImage: forceAll,
    go: forceAll,
    appviewImage: forceAll,
    deployable: forceAll,
  };

  if (!forceAll) {
    for (const file of files) {
      for (const [section, patterns] of Object.entries(sectionMatchers)) {
        // Still run verification for tests, but don't publish identical functions.
        if (section === 'deployable' && (
          /^services\/appview\/(cmd|internal)\/.*_test\.go$/.test(file) ||
          /^apps\/web\/src\/__tests__\/.*\.test\.tsx?$/.test(file)
        )) continue;
        if (!sections[section] && matchesAny(file, patterns)) sections[section] = true;
      }
    }
  }

  // Web verification executes packages/lexicons and packages/spec inside the builder
  // container, so only run standalone contracts when Web verification is skipped.
  const verificationSteps = sectionOrder.filter(section => {
    if (section === 'contracts' && sections.web) return false;
    return sections[section];
  });

  return {
    matchAll: forceAll,
    files,
    sections,
    verificationSteps,
  };
}

/** Compute changed files between base and head, failing closed to matchAll when diffing is impossible. */
export function detectChangedSections({
  cwd = process.cwd(),
  base,
  head,
  matchAll = false,
  readGit = args => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
} = {}) {
  if (matchAll || !base || !head || /^0+$/.test(base) || base === head) {
    return classifyChangedPaths([], { matchAll: true });
  }
  const output = readGit(['diff', '--name-only', `${base}..${head}`]);
  const files = output ? output.split('\n').filter(Boolean) : [];
  return classifyChangedPaths(files, { matchAll: false });
}
