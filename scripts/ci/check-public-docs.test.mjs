import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validatePublicDocs } from './check-public-docs.mjs';

function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'public-docs-'));
  const manifest = { version: 1, publications: ['wiki', 'user-guide'].map(id => ({ id, navigation: `docs/${id}/_Sidebar.md`, pages: ['Home', 'Topic'].map(name => ({ id: name, slug: name, source: `docs/${id}/${name}.md` })) })) };
  const write = (path, content) => writeFileSync(join(root, path), content);
  for (const id of ['wiki', 'user-guide']) {
    mkdirSync(join(root, 'docs', id), { recursive: true });
    write(`docs/${id}/Home.md`, '# Home\n[[Topic]]\n');
    write(`docs/${id}/_Sidebar.md`, '[[Home]]\n[[Topic]]\n');
    write(`docs/${id}/Topic.md`, '# Topic\n[Home](Home.md#home)\n');
  }
  const save = () => write('docs/lichen-sources.json', JSON.stringify(manifest));
  save();
  try { run({ root, manifest, write, save }); } finally { rmSync(root, { recursive: true, force: true }); }
}

test('two publications validate offline with cross-guide relative links and fragments', () => fixture(({ root, write }) => {
  write('docs/wiki/Topic.md', '# Topic\n[Guide](../user-guide/Home.md#home)\n');
  assert.deepEqual(validatePublicDocs(root), { publications: 2, pages: 4, links: 8, remoteWrites: 0 });
}));

test('unapproved sources, duplicate page identities and missing pages fail', () => {
  for (const mutation of [
    m => { m.publications[0].pages[0].source = 'docs/runbooks/private.md'; },
    m => { m.publications[0].pages[1].id = 'Home'; },
    m => { m.publications[0].pages[1].source = 'docs/wiki/Missing.md'; },
  ]) fixture(({ root, manifest, save }) => { mutation(manifest); save(); assert.throws(() => validatePublicDocs(root)); });
});

test('excluded destinations, missing wiki links and local assets fail', () => {
  for (const link of ['[Secret](../operations.md)', '[[Missing]]', '![Image](image.png)', '[Unsafe](javascript:alert)']) {
    fixture(({ root, write }) => { write('docs/wiki/Topic.md', `# Topic\n${link}\n`); assert.throws(() => validatePublicDocs(root)); });
  }
});

test('symlinked sources cannot escape allowlist', () => fixture(({ root }) => {
  rmSync(join(root, 'docs/wiki/Topic.md'));
  symlinkSync('../user-guide/Topic.md', join(root, 'docs/wiki/Topic.md'));
  assert.throws(() => validatePublicDocs(root), /symlinked/);
}));

test('missing navigation index fails', () => fixture(({ root, write }) => {
  write('docs/wiki/Home.md', '# Home'); write('docs/wiki/_Sidebar.md', '[[Home]]');
  assert.throws(() => validatePublicDocs(root), /navigation/);
}));
