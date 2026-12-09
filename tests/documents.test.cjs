const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const documents = require('../scripts/documents.cjs');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'documents.cjs');
const PREFIX = 'ctxmgmt-documents-test-';
const uuid = n => `doc_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const write = (root, p, content) => {
  fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
  fs.writeFileSync(path.join(root, p), content);
};
const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');
const metaOf = (root, p) => documents.splitHead(read(root, p)).metadata;
const G = { git: false };

function tmpRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// ---------------- splitHead / renderHead ----------------

test('splitHead: plain head, BOM, YAML frontmatter and leading blank lines', () => {
  const plain = documents.splitHead('<!-- knowledge: {"id":"x"} -->\n# T\n');
  assert.deepEqual(plain.metadata, { id: 'x' });
  assert.equal(plain.body, '# T\n');
  assert.equal(plain.bom, '');

  const bom = documents.splitHead('\uFEFF<!-- knowledge: {"a":1} -->\r\n# T\r\n');
  assert.equal(bom.bom, '\uFEFF');
  assert.equal(bom.newline, '\r\n');
  assert.deepEqual(bom.metadata, { a: 1 });
  assert.equal(bom.body, '# T\r\n');

  const fm = documents.splitHead('---\ntitle: x\n---\n\n<!-- knowledge: {"a":2} -->\nbody\n');
  assert.equal(fm.frontmatter, '---\ntitle: x\n---\n');
  assert.equal(fm.lead, '\n');
  assert.deepEqual(fm.metadata, { a: 2 });
  assert.equal(fm.body, 'body\n');

  const none = documents.splitHead('# Title\n\ntext\n');
  assert.equal(none.metadata, null);
  assert.equal(none.comment, null);
});

test('splitHead: "-->" inside JSON string values does not end the comment', () => {
  const h = documents.splitHead('<!-- knowledge: {"note":"a --> b","id":"x"} -->\n# T\n');
  assert.deepEqual(h.metadata, { note: 'a --> b', id: 'x' });
  assert.equal(h.body, '# T\n');
  // re-rendering escapes the terminator so the output parses back identically
  const out = documents.renderHead(h, h.metadata);
  assert.ok(!/a --> b/.test(out));
  assert.deepEqual(documents.splitHead(out).metadata, h.metadata);
});

test('splitHead: fenced and mid-body knowledge comments are body text, not metadata', () => {
  const fenced = documents.splitHead('```\n<!-- knowledge: {"id":"x"} -->\n```\n');
  assert.equal(fenced.metadata, null);
  const mid = documents.splitHead('# T\n\n<!-- knowledge: {"id":"x"} -->\n');
  assert.equal(mid.metadata, null);
  assert.throws(() => documents.splitHead('<!-- knowledge: {bad json} -->\n'), /invalid knowledge metadata JSON/);
  assert.throws(() => documents.splitHead('<!-- knowledge: [1,2] -->\n'), /must be an object/);
});

test('renderHead: preserves compact, spaced and multi-line formatting and everything around the head', () => {
  const compact = '<!-- knowledge: {"id":"a","x":[1,2]} -->\n# T\n';
  const h1 = documents.splitHead(compact);
  assert.equal(documents.renderHead(h1, h1.metadata), compact);
  assert.equal(documents.renderHead(h1, { ...h1.metadata, y: 'z' }), '<!-- knowledge: {"id":"a","x":[1,2],"y":"z"} -->\n# T\n');

  const spaced = '<!-- knowledge: {"id": "a", "x": [1, 2]} -->\n# T\n';
  const h2 = documents.splitHead(spaced);
  assert.equal(documents.renderHead(h2, h2.metadata), spaced);

  const multi = '<!-- knowledge: {\n  "id": "a"\n} -->\n# T\n';
  const h3 = documents.splitHead(multi);
  assert.equal(documents.renderHead(h3, h3.metadata), multi);

  const fm = '\uFEFF---\nk: v\n---\n<!-- knowledge: {"id":"a"} -->\r\nBody\r\n';
  const h4 = documents.splitHead(fm);
  assert.equal(documents.renderHead(h4, h4.metadata), fm);

  const noHead = documents.splitHead('---\nk: v\n---\n# T\n');
  assert.equal(documents.renderHead(noHead, { id: 'n' }), '---\nk: v\n---\n<!-- knowledge: {"id":"n"} -->\n# T\n');
});

test('linkTargets ignores fenced code, inline code, images and comments', () => {
  const body = '[a](a.md) ![img](i.png) `[b](b.md)`\n```\n[c](c.md)\n```\n<!-- [d](d.md) -->\n[ref]: <e f.md>\n[g](<g h.md> "title")\n';
  assert.deepEqual(documents.linkTargets(body), ['a.md', 'g h.md', 'e f.md']);
});

// ---------------- registerDocs ----------------

function corpus(t) {
  const root = tmpRoot(t);
  write(root, 'docs/a.md', '# A\n\nSee [B](b.md) and [external](https://example.com) and [anchor](#x).\n');
  write(root, 'docs/b.md', '<!-- knowledge: {"status":"confirmed","sources":["c.md"]} -->\n# B\n');
  write(root, 'docs/c.md', '# C\n');
  write(root, 'docs/new.md', '<!-- knowledge: {"supersedes":["c.md"]} -->\n# New\n\n```\n[not a link](a.md)\n```\n');
  return root;
}

test('registerDocs: assigns doc_<uuid> ids and infers based_on, supersedes and links_to', t => {
  const root = corpus(t);
  const r = documents.registerDocs(root, G);
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.equal(r.assigned.length, 4);
  for (const a of r.assigned) assert.match(a.id, documents.ID_RE);
  const id = p => metaOf(root, p).id;
  assert.deepEqual(metaOf(root, 'docs/a.md').references, [{ id: id('docs/b.md'), relation: 'links_to' }]);
  assert.deepEqual(metaOf(root, 'docs/b.md'), { id: id('docs/b.md'), status: 'confirmed', sources: ['c.md'], references: [{ id: id('docs/c.md'), relation: 'based_on' }] });
  assert.deepEqual(metaOf(root, 'docs/new.md').references, [{ id: id('docs/c.md'), relation: 'supersedes' }]);
  assert.equal(metaOf(root, 'docs/c.md').references, undefined, 'no empty references array is added');
  assert.ok(read(root, 'docs/b.md').startsWith(`<!-- knowledge: {"id":"${id('docs/b.md')}","status"`), 'id goes first');
  assert.equal(r.index.ok, true);
  assert.equal(r.index.documents, 4);
});

test('registerDocs: idempotent, keeps explicit relations, dry-run writes nothing', t => {
  const root = corpus(t);
  const dry = documents.registerDocs(root, { ...G, dryRun: true });
  assert.equal(dry.ok, true);
  assert.equal(dry.assigned.length, 4);
  assert.equal(read(root, 'docs/c.md'), '# C\n');
  assert.equal(fs.existsSync(path.join(root, '.cache/documents.sqlite')), false);

  assert.equal(documents.registerDocs(root, G).ok, true);
  const cId = metaOf(root, 'docs/c.md').id;
  const aMeta = metaOf(root, 'docs/a.md');
  write(root, 'docs/a.md', read(root, 'docs/a.md').replace('"relation":"links_to"}]', `"relation":"links_to"},{"id":"${cId}","relation":"summarizes"}]`));
  const again = documents.registerDocs(root, G);
  assert.equal(again.ok, true);
  assert.deepEqual(again.assigned, []);
  assert.deepEqual(again.updated, []);
  assert.equal(again.unchanged, 4);
  assert.deepEqual(metaOf(root, 'docs/a.md').references, [...aMeta.references, { id: cId, relation: 'summarizes' }]);
});

test('registerDocs: --paths limits the scope; unknown paths are errors', t => {
  const root = corpus(t);
  const r = documents.registerDocs(root, { ...G, paths: ['docs/c.md'] });
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.deepEqual(r.assigned.map(a => a.path), ['docs/c.md']);
  assert.equal(metaOf(root, 'docs/a.md'), null);
  const bad = documents.registerDocs(root, { ...G, paths: ['docs/zzz.md'] });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('\n'), /docs\/zzz\.md: not an inventoried Markdown document/);
});

test('registerDocs: duplicate, invalid and dangling ids are refused without writing', t => {
  const cases = [
    [{ 'a.md': `<!-- knowledge: {"id":"${uuid(1)}"} -->\n`, 'b.md': `<!-- knowledge: {"id":"${uuid(1)}"} -->\n` }, /duplicate id/],
    [{ 'a.md': '<!-- knowledge: {"id":"doc_123"} -->\n' }, /invalid id "doc_123"/],
    [{ 'a.md': `<!-- knowledge: {"id":"${uuid(1)}","references":[{"id":"${uuid(9)}","relation":"links_to"}]} -->\n` }, /dangling reference/],
    [{ 'a.md': `<!-- knowledge: {"id":"${uuid(1)}","references":[{"id":"${uuid(1)}","relation":"likes"}]} -->\n` }, /invalid relation likes/],
    [{ 'a.md': '<!-- knowledge: {"id": -->\n' }, /invalid knowledge metadata JSON/],
  ];
  for (const [files, re] of cases) {
    const root = tmpRoot(t);
    for (const [p, c] of Object.entries(files)) write(root, p, c);
    write(root, 'plain.md', '# plain\n');
    const r = documents.registerDocs(root, G);
    assert.equal(r.ok, false);
    assert.match(r.errors.join('\n'), re);
    assert.equal(read(root, 'plain.md'), '# plain\n');
  }
});

test('registerDocs: blocked directories and hidden paths are not inventoried', t => {
  const root = tmpRoot(t);
  write(root, 'a.md', '# a\n');
  write(root, 'node_modules/x.md', '# x\n');
  write(root, '.cache/y.md', '# y\n');
  write(root, 'secrets/z.md', '# z\n');
  write(root, '.agent/skills/s/SKILL.md', '# s\n');
  const paths = documents.inventoryDocs(root, G).map(d => d.path);
  assert.deepEqual(paths, ['.agent/skills/s/SKILL.md', 'a.md']);
});

// ---------------- rebuildIndex / checkIndex / queries ----------------

test('rebuildIndex/checkIndex: freshness, change detection and moves that keep the id', t => {
  const root = corpus(t);
  const missing = documents.checkIndex(root, G);
  assert.equal(missing.ok, false);
  assert.equal(missing.missing_ids.length, 4);
  assert.equal(documents.registerDocs(root, G).ok, true);
  const fresh = documents.checkIndex(root, G);
  assert.equal(fresh.ok, true, fresh.errors.join('\n'));
  assert.equal(fresh.fresh, true);

  fs.appendFileSync(path.join(root, 'docs/c.md'), 'more\n');
  const changed = documents.checkIndex(root, G);
  assert.equal(changed.fresh, false);
  assert.deepEqual(changed.stale.changed, ['docs/c.md']);
  assert.equal(changed.reason, 'files changed since index');

  const cId = metaOf(root, 'docs/c.md').id;
  fs.mkdirSync(path.join(root, 'docs/sub'));
  fs.renameSync(path.join(root, 'docs/c.md'), path.join(root, 'docs/sub/c.md'));
  const moved = documents.checkIndex(root, G);
  assert.deepEqual(moved.stale.moved, [{ id: cId, from: 'docs/c.md', to: 'docs/sub/c.md' }]);
  // b.md sources c.md (missing now) and still stores based_on c's id -> moved_to hint
  assert.ok(moved.missing_links.some(m => m.path === 'docs/b.md' && m.target === 'c.md' && m.moved_to?.includes('docs/sub/c.md')), JSON.stringify(moved.missing_links));
  assert.ok(moved.unconfirmed_references.some(u => u.path === 'docs/b.md' && u.id === cId && u.relation === 'based_on'));
  const rb = documents.rebuildIndex(root, G);
  assert.equal(rb.ok, true);
  assert.equal(documents.findDocument(root, cId).path, 'docs/sub/c.md');
});

test('checkIndex: detects an id lost from a regenerated file', t => {
  const root = corpus(t);
  assert.equal(documents.registerDocs(root, G).ok, true);
  const id = metaOf(root, 'docs/c.md').id;
  write(root, 'docs/c.md', '# C regenerated without metadata\n');
  const r = documents.checkIndex(root, G);
  assert.deepEqual(r.lost_ids, ['docs/c.md']);
  assert.ok(r.errors.some(e => e.includes(`indexed id ${id} is missing from the file`)));
});

test('rebuildIndex leaves the existing DB untouched when files are invalid', t => {
  const root = corpus(t);
  assert.equal(documents.registerDocs(root, G).ok, true);
  const db = path.join(root, '.cache/documents.sqlite');
  const before = fs.readFileSync(db);
  write(root, 'docs/dup.md', read(root, 'docs/c.md'));
  const r = documents.rebuildIndex(root, G);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /duplicate id/);
  assert.deepEqual(fs.readFileSync(db), before);
});

test('show, relations and query read the index', t => {
  const root = corpus(t);
  write(root, 'docs/c.md', '<!-- knowledge: {"status":"deprecated","aliases":["sea"]} -->\n# C\n');
  assert.equal(documents.registerDocs(root, G).ok, true);
  const id = p => metaOf(root, p).id;
  const c = documents.findDocument(root, 'docs/c.md', { body: true });
  assert.equal(c.id, id('docs/c.md'));
  assert.equal(c.title, 'C');
  assert.equal(c.status, 'deprecated');
  assert.deepEqual(c.aliases, ['sea']);
  assert.match(c.body, /# C/);
  assert.deepEqual(c.incoming.map(r => [r.source_path, r.relation, r.origin]).sort(), [['docs/b.md', 'based_on', 'sources'], ['docs/new.md', 'supersedes', 'supersedes']]);
  assert.equal(documents.findDocument(root, 'docs/none.md'), null);

  const out = documents.relationsOf(root, id('docs/a.md'), { direction: 'out' });
  assert.deepEqual(out.map(r => [r.target_path, r.relation, r.origin]), [['docs/b.md', 'links_to', 'prose']]);
  assert.equal(documents.relationsOf(root, 'docs/c.md', { direction: 'in', relation: 'supersedes' }).length, 1);

  assert.deepEqual(documents.queryDocuments(root, { status: 'deprecated' }).map(d => d.path), ['docs/c.md']);
  assert.deepEqual(documents.queryDocuments(root, { alias: 'sea' }).map(d => d.path), ['docs/c.md']);
  assert.deepEqual(documents.queryDocuments(root, { relation: 'based_on', target: 'docs/c.md' }).map(d => d.path), ['docs/b.md']);
  assert.equal(documents.queryDocuments(root, { limit: 2 }).length, 2);

  const cli = spawnSync(process.execPath, [SCRIPT, 'show', 'docs/c.md', '--root', root], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).document.id, id('docs/c.md'));
  const nf = spawnSync(process.execPath, [SCRIPT, 'show', 'docs/none.md', '--root', root], { encoding: 'utf8' });
  assert.equal(nf.status, 1);
  assert.equal(spawnSync(process.execPath, [SCRIPT, 'bogus'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' }).status, 0);
});

test('queries fail clearly when the index is missing', t => {
  const root = corpus(t);
  assert.throws(() => documents.findDocument(root, 'docs/a.md'), /index missing/);
});

test('registration lock: live pid refuses, stale lock from a dead pid is cleaned', t => {
  const root = corpus(t);
  write(root, '.cache/documents.lock', JSON.stringify({ pid: process.pid, at: 'now' }));
  assert.throws(() => documents.registerDocs(root, G), /registration locked by pid/);
  write(root, '.cache/documents.lock', JSON.stringify({ pid: 2147483646, at: 'old' }));
  const r = documents.registerDocs(root, G);
  assert.equal(r.ok, true);
  assert.equal(fs.existsSync(path.join(root, '.cache/documents.lock')), false);
});
