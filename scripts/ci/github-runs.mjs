const repository = 'CountableNewt/the-social-wire';
const runID = /^[1-9]\d*$/;

export function actionsContext(env, allowPush) {
  const branch = env.GITHUB_REF_NAME;
  const push = env.GITHUB_EVENT_NAME === 'push';
  const pipeline = env.GITHUB_RUN_ID;
  const verificationPipeline = push ? pipeline : env.TANGLED_INPUT_VERIFICATION_PIPELINE_ID;
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== repository ||
      !['main', 'dev'].includes(branch) || env.GITHUB_REF !== 'refs/heads/' + branch ||
      !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA) || !runID.test(pipeline) ||
      !runID.test(verificationPipeline) || !(push ? allowPush : env.GITHUB_EVENT_NAME === 'workflow_dispatch') ||
      env.TANGLED_VERCEL_TOPOLOGY !== 'consolidated') throw new Error('Invalid protected Actions context.');
  return {
    github: true, branch, sha: env.GITHUB_SHA, pipeline, verificationPipeline,
    kind: push ? 'push' : 'manual', topology: 'consolidated',
    appEnv: branch === 'main' ? 'prod' : 'dev', target: branch === 'main' ? 'production' : 'preview',
  };
}

export async function verifyRun(id, workflow, branch, sha, { running = false, request = fetch } = {}) {
  if (!runID.test(id)) throw new Error('Invalid GitHub run ID.');
  const url = 'https://api.github.com/repos/' + repository + '/actions/runs/' + id;
  const options = {
    headers: { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN },
    signal: AbortSignal.timeout(15000), redirect: 'error',
  };
  const response = await request(url, options);
  if (!response.ok) throw new Error('Cannot verify Actions run.');
  const run = await response.json();
  if (String(run.id) !== id || run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
      run.path !== '.github/workflows/' + workflow || run.head_branch !== branch ||
      !/^[a-f0-9]{40}$/.test(run.head_sha) || (sha && run.head_sha !== sha) ||
      run.event !== (workflow === 'ci.yml' ? 'push' : 'workflow_dispatch') ||
      (running ? run.status !== 'in_progress' : run.status !== 'completed' || (run.conclusion !== 'success' && !(workflow === 'ci.yml' && run.conclusion === 'failure')))) {
    throw new Error('Actions workflow provenance or result mismatch.');
  }
  // The release itself can fail after all required checks passed.
  if (workflow === 'ci.yml') {
    const jobs = await request(url + '/jobs?filter=latest&per_page=100', options);
    if (!jobs.ok) throw new Error('Cannot verify required check.');
    const result = await jobs.json();
    const required = result.jobs.filter(job => job.name === 'CI — Required');
    if (result.total_count !== result.jobs.length || required.length !== 1 ||
        required[0].head_sha !== sha || required[0].conclusion !== 'success') {
      throw new Error('Required GitHub checks did not pass.');
    }
  }
  return run.head_sha;
}
