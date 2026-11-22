import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ticketCollection = 'org.tangled.track.ticket';
const commentCollection = 'org.tangled.feed.comment';
const labelCollection = 'org.tangled.label.definition';
const markdown = 'org.tangled.markup.markdown';
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

export function recordHash(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function checkedText(value, name, maxGraphemes, maxBytes) {
  if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  if (Buffer.byteLength(value) > maxBytes || [...segmenter.segment(value)].length > maxGraphemes) {
    throw new Error(`${name} exceeds Tangled's size limit; split it explicitly before import`);
  }
  return value;
}

function timestamp(value, name) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error(`${name} is not a valid timestamp`);
  return new Date(value).toISOString();
}

function quoted(value) {
  return `\`${String(value ?? 'unknown').replaceAll('`', "'").replaceAll('\n', ' ')}\``;
}

function sourceUrl(value, repository, number) {
  const url = new URL(value);
  if (url.origin !== 'https://github.com' || url.username || url.password || url.pathname !== `/${repository}/issues/${number}` || url.search) {
    throw new Error(`Unexpected GitHub source URL: ${value}`);
  }
  return url.href;
}

function author(record) {
  return record.author?.login ?? record.user?.login ?? 'ghost';
}

function issueState(issue) {
  const state = String(issue.state).toLowerCase();
  if (state === 'open') return 'open';
  if (state !== 'closed') throw new Error(`Unsupported GitHub issue state: ${issue.state}`);
  const reason = String(issue.stateReason ?? issue.state_reason ?? '').toLowerCase();
  return reason === 'completed' ? 'completed' : 'closed';
}

function metadata(issue) {
  return {
    number: issue.number,
    url: issue.url ?? issue.html_url,
    author: author(issue),
    createdAt: issue.createdAt ?? issue.created_at,
    updatedAt: issue.updatedAt ?? issue.updated_at ?? null,
    closedAt: issue.closedAt ?? issue.closed_at ?? null,
    state: issue.state,
    stateReason: issue.stateReason ?? issue.state_reason ?? null,
    assignees: [...(issue.assignees ?? [])].sort((a, b) => String(a.login ?? a).localeCompare(String(b.login ?? b))),
    milestone: issue.milestone ?? null,
    labels: [...(issue.labels ?? [])].sort((a, b) => String(a.name ?? a).localeCompare(String(b.name ?? b))),
  };
}

function issueBody(issue, url) {
  const original = metadata(issue);
  const lines = [
    `Imported from [GitHub #${issue.number}](${url}). Original author: ${quoted(original.author)}.`,
    `Original creation: ${quoted(original.createdAt)}; last update: ${quoted(original.updatedAt)}; closed: ${quoted(original.closedAt)}.`,
    `Original state: ${quoted(original.state)}; reason: ${quoted(original.stateReason)}. Tangled attribution belongs to the importing account.`,
  ];
  if (original.assignees.length) lines.push(`Original assignees: ${original.assignees.map(a => quoted(a.login ?? a)).join(', ')}.`);
  if (original.milestone) lines.push(`Original milestone: ${quoted(original.milestone.title)}. ${original.milestone.description ?? ''}`);
  if (original.labels.length) lines.push(`Original labels: ${original.labels.map(l => quoted(typeof l === 'string' ? l : l.name)).join(', ')}.`);
  return `${issue.body ?? ''}\n\n---\n\n${lines.join('\n\n')}`;
}

// A timestamp-based TID keeps comments chronologically sortable. The clock bits
// derive from the source ID; a collision is rejected rather than overwriting.
export function commentRkey(sourceKey, createdAt) {
  let value = (BigInt(Date.parse(timestamp(createdAt, 'comment createdAt'))) * 1000n << 10n) |
    (BigInt(`0x${recordHash(sourceKey).slice(0, 4)}`) & 1023n);
  if (value < 0n || value > 0xffffffffffffffffn) throw new Error('Comment date cannot be represented as a TID');
  const alphabet = '234567abcdefghijklmnopqrstuvwxyz';
  let key = '';
  for (let i = 0; i < 13; i++) { key = alphabet[Number(value & 31n)] + key; value >>= 5n; }
  return key;
}

function operation(id, collection, rkey, record, source, dependencies = [], subjectUri) {
  return {
    id, collection, rkey, record,
    recordHash: recordHash(record), sourceHash: recordHash(source), sourceMetadata: source,
    dependencies,
    ...(subjectUri ? { subjectUri, requiresLatestSubject: true } : {}),
  };
}

export function planIssueImport(issues, { repository = 'CountableNewt/the-social-wire', repoDid } = {}) {
  if (!Array.isArray(issues)) throw new Error('Issue export must be an array');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error('Expected owner/repository');
  if (typeof repoDid !== 'string' || !/^did:[a-z]+:[^\s/?#]+$/.test(repoDid)) throw new Error('A verified destination repository DID is required');
  const sorted = [...issues].sort((a, b) => a.number - b.number);
  const operations = [], mapping = [], labels = new Map(), keys = new Set(), ids = new Set(), numbers = new Set();
  const earliest = sorted.reduce((a, b) => !a || Date.parse(b.createdAt ?? b.created_at) < Date.parse(a.createdAt ?? a.created_at) ? b : a, null);
  const labelDate = earliest ? timestamp(earliest.createdAt ?? earliest.created_at, 'label createdAt') : null;
  for (const issue of sorted) {
    if (!Number.isSafeInteger(issue.number) || issue.number < 1 || numbers.has(issue.number)) throw new Error('Issue numbers must be unique positive integers');
    if (issue.pull_request) throw new Error('Pull requests must be archived separately, not imported as issues');
    if (!Array.isArray(issue.comments)) throw new Error(`Issue #${issue.number} export must include the full comment array`);
    numbers.add(issue.number);
    for (const label of issue.labels ?? []) {
      const value = typeof label === 'string' ? { name: label } : label;
      checkedText(value.name, 'label name', 64, 640);
      const old = labels.get(value.name);
      if (old && (old.color ?? null) !== (value.color ?? null)) throw new Error(`Conflicting label definition: ${value.name}`);
      labels.set(value.name, value);
    }
  }
  const labelKeys = new Map();
  for (const [name, label] of [...labels].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const rkey = `gh-label-${recordHash([repository, name]).slice(0, 24)}`;
    labelKeys.set(name, rkey);
    if (label.color && !/^#?[0-9a-f]{6}$/i.test(label.color)) throw new Error(`Invalid label color: ${name}`);
    operations.push(operation(`label:${name}`, labelCollection, rkey, {
      $type: labelCollection, name, ...(label.color ? { color: `#${label.color.replace(/^#/, '')}` } : {}), createdAt: labelDate,
    }, label));
  }
  for (const issue of sorted) {
    const id = `issue:${issue.number}`, rkey = `gh-issue-${issue.number}`;
    const uri = `at://${repoDid}/${ticketCollection}/${rkey}`;
    const url = sourceUrl(issue.url ?? issue.html_url, repository, issue.number);
    const issueLabels = (issue.labels ?? []).map(l => typeof l === 'string' ? l : l.name).sort();
    const record = {
      $type: ticketCollection,
      title: { $type: `${markdown}#inline`, text: checkedText(issue.title, `issue #${issue.number} title`, 256, 1024) },
      body: { $type: markdown, text: checkedText(issueBody(issue, url), `issue #${issue.number} body`, 65536, 262144) },
      state: issueState(issue),
      ...(issueLabels.length ? { tangledLabels: issueLabels.map(name => ({ $type: 'org.tangled.label.defs#labelToken', key: labelKeys.get(name) })) } : {}),
      createdAt: timestamp(issue.createdAt ?? issue.created_at, 'issue createdAt'),
    };
    operations.push(operation(id, ticketCollection, rkey, record, metadata(issue), issueLabels.map(name => `label:${name}`)));
    mapping.push({ number: issue.number, sourceUrl: url, sourceMetadata: metadata(issue), uri, operationId: id });
    const comments = [...(issue.comments ?? [])].sort((a, b) => Date.parse(a.createdAt ?? a.created_at) - Date.parse(b.createdAt ?? b.created_at) || String(a.id).localeCompare(String(b.id)));
    for (const comment of comments) {
      if (typeof comment.id !== 'string' && !Number.isSafeInteger(comment.id)) throw new Error('Every comment requires a stable GitHub ID');
      const sourceKey = `${repository}/issues/${issue.number}/comments/${comment.id}`;
      const key = commentRkey(sourceKey, comment.createdAt ?? comment.created_at);
      const commentUrl = sourceUrl(comment.url ?? comment.html_url, repository, issue.number);
      if (!commentUrl.includes('#issuecomment-') && !commentUrl.includes('#')) throw new Error('Comment source URL must include its anchor');
      const source = { ...comment, issueNumber: issue.number };
      const prose = `${comment.body ?? ''}\n\n---\n\nImported [GitHub comment](${commentUrl}) by ${quoted(author(comment))}, originally posted ${quoted(comment.createdAt ?? comment.created_at)}. Tangled attribution belongs to the importing account.${comment.isMinimized ? ` Original comment was minimized (${quoted(comment.minimizedReason)}).` : ''}`;
      operations.push(operation(`comment:${comment.id}`, commentCollection, key, {
        $type: commentCollection,
        body: { $type: markdown, text: checkedText(prose, `comment ${comment.id}`, 65536, 262144) },
        createdAt: timestamp(comment.createdAt ?? comment.created_at, 'comment createdAt'),
      }, source, [id], uri));
    }
  }
  for (const op of operations) {
    const key = `${op.collection}/${op.rkey}`;
    if (keys.has(key)) throw new Error(`Record-key collision: ${key}`);
    if (ids.has(op.id)) throw new Error(`Duplicate operation ID: ${op.id}`);
    keys.add(key); ids.add(op.id);
  }
  const plan = { version: 1, repository, repoDid, counts: { issues: sorted.length, comments: operations.filter(o => o.collection === commentCollection).length, labels: labels.size }, operations, mapping };
  return { ...plan, planHash: recordHash(plan) };
}

// Call only with a freshly fetched ticket version immediately before each
// comment. A CID captured during ticket creation is insufficient after edits.
export function materializeOperation(operation, latestSubject) {
  if (recordHash(operation.record) !== operation.recordHash) throw new Error('Operation record hash mismatch');
  if (!operation.requiresLatestSubject) return operation.record;
  if (latestSubject?.uri !== operation.subjectUri || typeof latestSubject.cid !== 'string' || !latestSubject.cid) {
    throw new Error('Comment requires the latest subject URI/CID; re-fetch after a stale-CID rejection');
  }
  return { ...operation.record, subject: { $type: 'com.atproto.repo.strongRef', uri: latestSubject.uri, cid: latestSubject.cid } };
}

export function validateCheckpoint(plan, checkpoint = { version: 1, entries: {} }) {
  const { planHash, ...content } = plan;
  if (recordHash(content) !== planHash) throw new Error('Plan hash mismatch');
  if (checkpoint.version !== 1 || !checkpoint.entries || typeof checkpoint.entries !== 'object' || Array.isArray(checkpoint.entries)) throw new Error('Invalid checkpoint');
  if (Object.keys(checkpoint.entries).length && checkpoint.repoDid !== plan.repoDid) throw new Error('Checkpoint destination differs');
  const operations = new Map(plan.operations.map(op => [op.id, op]));
  for (const [id, entry] of Object.entries(checkpoint.entries)) {
    const op = operations.get(id);
    if (!op || entry.sourceHash !== op.sourceHash || entry.recordHash !== op.recordHash) throw new Error(`Checkpoint content differs: ${id}`);
    if (entry.uri !== `at://${plan.repoDid}/${op.collection}/${op.rkey}` || typeof entry.cid !== 'string' || !entry.cid || typeof entry.writtenRecordHash !== 'string' || !/^[a-f0-9]{64}$/.test(entry.writtenRecordHash)) throw new Error(`Invalid checkpoint receipt: ${id}`);
    if (!['written', 'attested'].includes(entry.stage)) throw new Error(`Invalid checkpoint stage: ${id}`);
    const written = materializeOperation(op, op.requiresLatestSubject ? { uri: op.subjectUri, cid: entry.subjectCid } : undefined);
    if (recordHash(written) !== entry.writtenRecordHash) throw new Error(`Checkpoint written payload differs: ${id}`);
  }
  return checkpoint;
}

export function pendingAttestations(plan, checkpoint) {
  validateCheckpoint(plan, checkpoint);
  return plan.operations.filter(op => checkpoint.entries[op.id]?.stage === 'written');
}

export function pendingOperations(plan, checkpoint) {
  validateCheckpoint(plan, checkpoint);
  return plan.operations.filter(op => !checkpoint.entries[op.id]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [input, repoDid, output] = process.argv.slice(2);
    if (!input || !repoDid || !output) throw new Error('Usage: node scripts/migrations/tangled-issues.mjs <github-export.json> <repo-did> <private-plan.json>');
    const plan = planIssueImport(JSON.parse(readFileSync(input, 'utf8')), { repoDid });
    writeFileSync(output, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    console.log(JSON.stringify({ ...plan.counts, planHash: plan.planHash, hostedWrites: false }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
