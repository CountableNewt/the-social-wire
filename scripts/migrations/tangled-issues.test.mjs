import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planIssueImport, commentRkey, materializeOperation, recordHash, validateCheckpoint, pendingOperations, pendingAttestations } from './tangled-issues.mjs';

const repoDid = 'did:plc:verifiedrepository';
function issue(overrides = {}) {
  return { number: 42, title: 'Reader recovery', body: 'Original **body**', state: 'OPEN', author: { login: 'someone' }, createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-02-01T00:00:00Z', closedAt: null, url: 'https://github.com/CountableNewt/the-social-wire/issues/42', labels: [{ name: 'Bug', color: 'f00baa', description: 'A bug' }], assignees: [{ login: 'maintainer' }], milestone: { title: 'Release', description: 'Release scope' }, comments: [{ id: 'IC_1', author: { login: 'commenter' }, createdAt: '2025-01-02T00:00:00Z', body: 'A reply', url: 'https://github.com/CountableNewt/the-social-wire/issues/42#issuecomment-1' }], ...overrides };
}
function planned(value = issue()) { return planIssueImport([value], { repoDid }); }
function checkpoint(plan, op, stage = 'attested') {
  return { version: 1, repoDid, entries: { [op.id]: { sourceHash: op.sourceHash, recordHash: op.recordHash, writtenRecordHash: recordHash(materializeOperation(op, { uri: op.subjectUri, cid: 'bafycurrent' })), uri: `at://${repoDid}/${op.collection}/${op.rkey}`, cid: 'bafyreceipt', ...(op.requiresLatestSubject ? { subjectCid: 'bafycurrent' } : {}), stage } } };
}

test('plans complete issue, labels and comments with original provenance and no impersonated native assignee', () => {
  const plan = planned();
  assert.deepEqual(plan.counts, { issues: 1, comments: 1, labels: 1 });
  const ticket = plan.operations.find(op => op.id === 'issue:42');
  assert.equal(ticket.record.state, 'open');
  assert.match(ticket.record.body.text, /Original \*\*body\*\*/);
  assert.match(ticket.record.body.text, /someone/);
  assert.match(ticket.record.body.text, /maintainer/);
  assert.match(ticket.record.body.text, /Release/);
  assert.equal(ticket.record.assignees, undefined);
  assert.deepEqual(ticket.dependencies, ['label:Bug']);
  assert.equal(ticket.record.tangledLabels[0].key, plan.operations[0].rkey);
  assert.equal(plan.operations[0].record.color, '#f00baa');
  assert.equal(plan.mapping[0].sourceMetadata.milestone.title, 'Release');
  assert.equal(ticket.record.createdAt, '2025-01-01T00:00:00.000Z');
});

test('is deterministic across issue, comment, label and object-key export ordering', () => {
  const a = issue({ labels: [{ name: 'Web', color: 'ffffff' }, { name: 'Bug', color: 'f00baa' }] }), b = issue({ number: 43, url: 'https://github.com/CountableNewt/the-social-wire/issues/43', labels: [], comments: [] });
  const left = planIssueImport([a, b], { repoDid });
  const right = planIssueImport([b, { ...a, labels: [...a.labels].reverse(), comments: [...a.comments].reverse() }], { repoDid });
  assert.deepEqual(left, right);
  assert.equal(recordHash({ a: 1, b: { y: 2, x: 1 } }), recordHash({ b: { x: 1, y: 2 }, a: 1 }));
});

test('preserves unknown closed reason and only maps explicit completion to completed', () => {
  assert.equal(planned(issue({ state: 'CLOSED' })).operations[1].record.state, 'closed');
  assert.equal(planned(issue({ state: 'CLOSED', stateReason: 'COMPLETED' })).operations[1].record.state, 'completed');
  assert.equal(planned(issue({ state: 'closed', state_reason: 'not_planned' })).operations[1].record.state, 'closed');
  assert.throws(() => planned(issue({ state: 'unexpected' })), /Unsupported/);
});

test('comment payload requires a freshly resolved matching ticket CID', () => {
  const op = planned().operations.find(op => op.requiresLatestSubject);
  assert.equal(op.record.subject, undefined);
  assert.throws(() => materializeOperation(op), /latest subject/);
  assert.throws(() => materializeOperation(op, { uri: 'at://wrong', cid: 'bafyold' }), /latest subject/);
  const first = materializeOperation(op, { uri: op.subjectUri, cid: 'bafyversion1' });
  const retry = materializeOperation(op, { uri: op.subjectUri, cid: 'bafyversion2' });
  assert.equal(retry.subject.cid, 'bafyversion2');
  assert.equal(first.subject.uri, planIssueImport([issue()], { repoDid }).mapping[0].uri);
  assert.notEqual(recordHash(first), recordHash(retry));
  assert.equal(op.record.subject, undefined);
});

test('comment keys are valid chronological TIDs and stable per source identity', () => {
  const first = commentRkey('source1', '2025-01-01T00:00:00Z');
  assert.match(first, /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/);
  assert.equal(first, commentRkey('source1', '2025-01-01T00:00:00.000Z'));
  assert.ok(first < commentRkey('source2', '2025-01-02T00:00:00Z'));
});

test('rejects missing destination, duplicate issues and mismatched source URLs', () => {
  assert.throws(() => planIssueImport([issue()]), /repository DID/);
  assert.throws(() => planIssueImport([issue(), issue()], { repoDid }), /unique/);
  assert.throws(() => planned(issue({ url: 'https://attacker.example/issues/42' })), /Unexpected GitHub/);
  assert.throws(() => planned(issue({ pull_request: {} })), /Pull requests/);
  assert.throws(() => planned(issue({ createdAt: 'invalid' })), /timestamp/);
  assert.throws(() => planned(issue({ comments: 2 })), /full comment array/);
});

test('fails before import on oversized data, invalid labels or duplicate comment IDs', () => {
  assert.throws(() => planned(issue({ title: 'a'.repeat(257) })), /size limit/);
  assert.throws(() => planned(issue({ body: 'a'.repeat(65536) })), /size limit/);
  assert.throws(() => planned(issue({ labels: [{ name: 'x'.repeat(65) }] })), /size limit/);
  assert.throws(() => planned(issue({ labels: [{ name: 'Bug', color: 'not-a-color' }] })), /Invalid label color/);
  const a = issue();
  assert.throws(() => planned({ ...a, comments: [...a.comments, ...a.comments] }), /collision|Duplicate/);
});

test('checkpoints skip writes but retain pending attribution, and reject drift or wrong destinations', () => {
  const plan = planned(), op = plan.operations[1], saved = checkpoint(plan, op, 'written');
  assert.equal(validateCheckpoint(plan, saved), saved);
  assert.deepEqual(pendingAttestations(plan, saved), [op]);
  assert.equal(pendingOperations(plan, saved).some(value => value.id === op.id), false);
  assert.throws(() => validateCheckpoint(plan, { ...saved, repoDid: 'did:plc:other' }), /destination differs/);
  const bad = structuredClone(saved); bad.entries[op.id].recordHash = 'changed';
  assert.throws(() => validateCheckpoint(plan, bad), /content differs/);
  const missingCid = structuredClone(saved); delete missingCid.entries[op.id].cid;
  assert.throws(() => validateCheckpoint(plan, missingCid), /receipt/);
  const comment = plan.operations.find(op => op.requiresLatestSubject), commentSaved = checkpoint(plan, comment);
  assert.equal(validateCheckpoint(plan, commentSaved), commentSaved);
  commentSaved.entries[comment.id].subjectCid = 'bafydifferent';
  assert.throws(() => validateCheckpoint(plan, commentSaved), /written payload/);
  const corruptPlan = structuredClone(plan); corruptPlan.operations[0].record.name = 'changed';
  assert.throws(() => validateCheckpoint(corruptPlan, saved), /Plan hash/);
  const corruptOp = structuredClone(op); corruptOp.record.state = 'closed';
  assert.throws(() => materializeOperation(corruptOp), /hash mismatch/);
});

test('an empty export is deterministic and has no records to write', () => {
  const plan = planIssueImport([], { repoDid });
  assert.deepEqual(plan.counts, { issues: 0, comments: 0, labels: 0 });
  assert.deepEqual(pendingOperations(plan, { version: 1, entries: {} }), []);
});
