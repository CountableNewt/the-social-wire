import { readFileSync, realpathSync, existsSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Offline source validation only. This deliberately has no network/authentication path.
export function validatePublicDocs(root = process.cwd()) {
  root = realpathSync(root);
  const manifest = JSON.parse(readFileSync(resolve(root, 'docs/lichen-sources.json'), 'utf8'));
  if (manifest.version !== 1 || manifest.publications?.length !== 2) throw new Error('Expected two public documentation inventories.');
  const sources = new Map(), publications = new Set();
  const read = path => {
    if (!/^docs\/(wiki|user-guide)\/[A-Za-z0-9_-]+\.md$/.test(path)) throw new Error(`Unapproved public source: ${path}`);
    const full = resolve(root, path);
    if (!existsSync(full) || realpathSync(full) !== full) throw new Error(`Missing or symlinked public source: ${path}`);
    return readFileSync(full, 'utf8');
  };
  for (const publication of manifest.publications) {
    if (publications.has(publication.id)) throw new Error('Duplicate publication identity.');
    publications.add(publication.id);
    const ids = new Set(), slugs = new Set();
    if (!publication.pages?.length) throw new Error('Publication has no pages.');
    for (const page of publication.pages) {
      if (!/^[A-Za-z0-9_-]+$/.test(page.id) || !/^[A-Za-z0-9_-]+$/.test(page.slug) || ids.has(page.id) || slugs.has(page.slug) || sources.has(page.source)) throw new Error(`Duplicate or invalid page identity: ${page.source}`);
      ids.add(page.id); slugs.add(page.slug);
      const content = read(page.source);
      if (!/^# .+/m.test(content)) throw new Error(`Missing title: ${page.source}`);
      sources.set(page.source, { ...page, publication, content });
    }
    if (!ids.has('Home')) throw new Error(`Missing Home: ${publication.id}`);
    sources.set(publication.navigation, { publication, navigation: true, content: read(publication.navigation) });
  }
  const links = [];
  for (const [source, page] of sources) {
    const targets = [];
    for (const match of page.content.matchAll(/\[\[([^\]]+)\]\]/g)) {
      const target = match[1].split('|')[0].split('#')[0].replace(/\.md$/, '');
      targets.push(`${dirname(source)}/${target || source.split('/').at(-1).replace(/\.md$/, '')}.md`);
    }
    for (const match of page.content.matchAll(/(!?)\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) {
      const url = match[2];
      if (/^(https?:|mailto:)/.test(url) || url.startsWith('#')) continue;
      if (match[1]) throw new Error(`Unsupported local asset in ${source}: ${url}`);
      const path = url.split('#')[0];
      if (!path || /[?%\\]/.test(path)) throw new Error(`Unsupported local link in ${source}: ${url}`);
      targets.push(relative(root, resolve(root, dirname(source), path)));
    }
    for (const target of targets) {
      if (!sources.has(target) || sources.get(target).navigation) throw new Error(`Unapproved or unresolved link in ${source}: ${target}`);
      links.push({ source, target });
    }
    if (!page.navigation && page.id !== 'Home') {
      const indexed = [page.publication.navigation, page.publication.pages.find(p => p.id === 'Home').source]
        .some(index => sources.get(index).content.includes(`[[${page.source.split('/').at(-1).replace(/\.md$/, '')}`) || sources.get(index).content.includes(`(${page.source.split('/').at(-1)})`));
      if (!indexed) throw new Error(`Page missing from navigation: ${source}`);
    }
  }
  return { publications: manifest.publications.length, pages: [...sources.values()].filter(page => !page.navigation).length, links: links.length, remoteWrites: 0 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(validatePublicDocs())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
