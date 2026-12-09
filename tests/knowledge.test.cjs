const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const knowledge = require('../scripts/knowledge.cjs');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'knowledge.cjs');
const PREFIX = 'ctxmgmt-knowledge-test-';
const uuid = n => `doc_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const write = (root, p, content) => {
  fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
  fs.writeFileSync(path.join(root, p), content);
};
const head = obj => `<!-- knowledge: ${JSON.stringify(obj)} -->\n`;
const ok = (extra = {}) => ({ status: 'confirmed', checked: '2026-12-01', sources: ['../README.md'], ...extra });

function tmpRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// ---------------- search ----------------

function searchCorpus(t) {
  const root = tmpRoot(t);
  write(root, 'README.md', '# Readme\n\nGeneral notes about deployment.\n');
  write(root, 'docs/workflows/deploy.md', `${head({ id: uuid(1), status: 'confirmed', checked: '2026-12-01' })}# Deployment workflow\n\nHow to deploy the service safely.\n`);
  write(root, 'docs/knowledge/aliases.md', `${head({ aliases: ['zebra'] })}# Striped animals\n\nNothing else here.\n`);
  write(root, 'docs/knowledge/code.md', '# Code sample\n\nIntro paragraph.\n\n```sh\nquokka --run\n```\n');
  write(root, 'docs/knowledge/multi.md', '<!-- knowledge: {\n  "status": "confirmed",\n  "aliases": ["platypus"]\n} -->\n# Multi\n\nThe platypus lives here.\n');
  write(root, 'docs/archive/old.md', '# Old deployment\n\nLegacy deployment notes.\n');
  write(root, 'docs/knowledge/long.md', `# Long\n\nwombat ${'x'.repeat(300)}\n`);
  write(root, 'node_modules/pkg/deploy.md', '# deployment\n');
  return root;
}

test('search: keyword scoring with title boost, history excluded by default', t => {
  const root = searchCorpus(t);
  const r = knowledge.search('deployment', { root });
  assert.deepEqual(r.map(x => x.path), ['docs/workflows/deploy.md', 'README.md']);
  assert.ok(r[0].score > r[1].score, 'title match boosts score');
  assert.equal(r[0].id, uuid(1));
  assert.equal(r[0].status, 'confirmed');
  assert.equal(r[0].checked, '2026-12-01');
  assert.equal(r[0].kind, 'workflow');
  assert.equal(r[1].status, 'unmarked');
  const h = knowledge.search('deployment', { root, includeHistory: true });
  assert.equal(h.at(-1).path, 'docs/archive/old.md', 'history sorts last');
  assert.equal(h.at(-1).history, true);
  assert.ok(!h.some(x => x.path.startsWith('node_modules')));
});

test('search: alias boost, header stripping with original line numbers, match kinds', t => {
  const root = searchCorpus(t);
  const alias = knowledge.search('zebra', { root });
  assert.equal(alias.length, 1);
  assert.equal(alias[0].path, 'docs/knowledge/aliases.md');
  assert.equal(alias[0].match, 'fallback', 'header-only hit falls back to the first paragraph');
  assert.equal(alias[0].context, 'Nothing else here.');
  assert.equal(alias[0].line, 4);
  assert.ok(alias[0].score >= 125, 'alias coverage + alias boost');

  const multi = knowledge.search('platypus', { root });
  assert.equal(multi[0].match, 'body');
  assert.equal(multi[0].line, 7, 'line number counted in the original file');
  assert.match(multi[0].context, /The platypus lives here/);
  assert.ok(!/aliases/.test(multi[0].context));

  const code = knowledge.search('quokka', { root });
  assert.equal(code[0].match, 'code');
  assert.equal(code[0].line, 6);
});

test('search: --kind, --path, --max-chars, limits and input validation', t => {
  const root = searchCorpus(t);
  assert.deepEqual(knowledge.search('deployment', { root, kind: 'readme' }).map(x => x.path), ['README.md']);
  assert.deepEqual(knowledge.search('deployment', { root, path: 'docs/' }).map(x => x.path), ['docs/workflows/deploy.md']);
  assert.equal(knowledge.search('deployment', { root, limit: 1 }).length, 1);
  const long = knowledge.search('wombat', { root, maxChars: 40 });
  assert.equal(long[0].context_truncated, true);
  assert.equal(long[0].context.length, 40);
  assert.ok(long[0].context.endsWith('…'));
  assert.throws(() => knowledge.search('x', { root, kind: 'nope' }), /kind must be one of/);
  assert.throws(() => knowledge.search('x', { root, path: '../up' }), /'\.\.' and empty segments/);
  assert.throws(() => knowledge.search('   ', { root }), /Search query is empty/);
  assert.throws(() => knowledge.search('x', { root, maxChars: 10 }), /max-chars must be an integer/);
  assert.throws(() => knowledge.search('x', { root, limit: 0 }), /limit must be 1–100/);
  assert.deepEqual(knowledge.search('nonexistentterm', { root }), []);
});

test('search CLI prints results and JSON', t => {
  const root = searchCorpus(t);
  const r = spawnSync(process.execPath, [SCRIPT, 'search', 'deployment', '--root', root, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout)[0].path, 'docs/workflows/deploy.md');
  const none = spawnSync(process.execPath, [SCRIPT, 'search', 'nonexistentterm', '--root', root], { encoding: 'utf8' });
  assert.match(none.stdout, /No results/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, 'search', 'x', '--bogus'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' }).status, 0);
});

// ---------------- readDocument ----------------

function readCorpus(t) {
  const root = tmpRoot(t);
  write(root, 'docs/guide.md', `${head({ id: uuid(7), status: 'confirmed', checked: '2026-12-01' })}# Guide\n\nIntro.\n\n## Setup\n\nsetup one\n\n### Details\n\ndeep\n\n## Usage\n\nuse it\n\n# Setup\n\ntop-level setup\n\n## Setup\n\nsecond h2 setup\n`);
  write(root, 'docs/emoji.md', `${'a'.repeat(19)}😀b\n`);
  write(root, 'node_modules/x.md', '# hidden\n');
  write(root, 'docs/notes.txt', 'text\n');
  return root;
}

test('readDocument: by path and by doc_<uuid>, header removed', t => {
  const root = readCorpus(t);
  const byPath = knowledge.readDocument('docs/guide.md', { root });
  assert.equal(byPath.id, uuid(7));
  assert.equal(byPath.status, 'confirmed');
  assert.ok(!byPath.content.includes('knowledge:'));
  assert.ok(byPath.content.startsWith('# Guide'));
  const byId = knowledge.readDocument(uuid(7), { root });
  assert.equal(byId.path, 'docs/guide.md');
  assert.equal(byId.content, byPath.content);
  assert.equal(knowledge.readDocument('./docs\\guide.md', { root }).path, 'docs/guide.md');
  assert.throws(() => knowledge.readDocument(uuid(8), { root }), /Document ID not found/);
  assert.throws(() => knowledge.readDocument('doc_bad', { root }), /Invalid document ID/);
});

test('readDocument: sections, heading level disambiguation and --occurrence', t => {
  const root = readCorpus(t);
  const usage = knowledge.readDocument('docs/guide.md', { root, section: 'Usage' });
  assert.equal(usage.content, '## Usage\n\nuse it\n\n');
  assert.deepEqual(usage.section, { heading: 'Usage', level: 2, start_line: 14, end_line: 17 });
  const details = knowledge.readDocument('docs/guide.md', { root, section: '### Details' });
  assert.match(details.content, /^### Details\n\ndeep\n/);
  assert.throws(() => knowledge.readDocument('docs/guide.md', { root, section: 'Setup' }), /Ambiguous section Setup: line 6, line 18, line 22/);
  const h1 = knowledge.readDocument('docs/guide.md', { root, section: '# Setup' });
  assert.equal(h1.section.start_line, 18);
  assert.match(h1.content, /second h2 setup/, 'a level-1 section contains its subsections');
  const second = knowledge.readDocument('docs/guide.md', { root, section: '## Setup', occurrence: 2 });
  assert.equal(second.section.start_line, 22);
  const first = knowledge.readDocument('docs/guide.md', { root, section: '## Setup', occurrence: 1 });
  assert.match(first.content, /### Details/);
  assert.ok(!first.content.includes('## Usage'));
  assert.throws(() => knowledge.readDocument('docs/guide.md', { root, section: '## Setup', occurrence: 3 }), /occurrence 3 not found/);
  assert.throws(() => knowledge.readDocument('docs/guide.md', { root, section: 'Nope' }), /Section not found: Nope\. Headings: # Guide/);
  assert.throws(() => knowledge.readDocument('docs/guide.md', { root, occurrence: 1 }), /occurrence needs --section/);
});

test('readDocument: --offset/--max-chars pagination never splits surrogate pairs', t => {
  const root = readCorpus(t);
  const p1 = knowledge.readDocument('docs/guide.md', { root, maxChars: 20 });
  assert.equal(p1.truncated, true);
  assert.equal(p1.content.length, 20);
  const p2 = knowledge.readDocument('docs/guide.md', { root, maxChars: 20, offset: p1.next_offset });
  assert.equal(p2.offset, 20);
  assert.equal(p1.content + p2.content, knowledge.readDocument('docs/guide.md', { root }).content.slice(0, 40));

  const e = knowledge.readDocument('docs/emoji.md', { root, maxChars: 20 });
  assert.equal(e.content, 'a'.repeat(19), 'stops before the high surrogate');
  assert.equal(e.next_offset, 19);
  const rest = knowledge.readDocument('docs/emoji.md', { root, maxChars: 20, offset: 19 });
  assert.ok(rest.content.startsWith('😀b'));
  assert.throws(() => knowledge.readDocument('docs/emoji.md', { root, offset: 20 }), /offset splits a character/);
  assert.throws(() => knowledge.readDocument('docs/emoji.md', { root, offset: 9999 }), /beyond the content length/);
  assert.throws(() => knowledge.readDocument('docs/emoji.md', { root, maxChars: 5 }), /max-chars must be an integer/);
});

test('readDocument: out-of-scope targets are rejected', t => {
  const root = readCorpus(t);
  assert.throws(() => knowledge.readDocument('../outside.md', { root }), /'\.\.' and empty segments/);
  assert.throws(() => knowledge.readDocument('/abs/x.md', { root }), /must be relative/);
  assert.throws(() => knowledge.readDocument('C:/x.md', { root }), /':' are not allowed/);
  assert.throws(() => knowledge.readDocument('node_modules/x.md', { root }), /not found in the allowlisted scope/);
  assert.throws(() => knowledge.readDocument('docs/notes.txt', { root }), /only \.md documents/);
  assert.throws(() => knowledge.readDocument('  ', { root }), /Empty document target/);
});

// ---------------- audit ----------------

function auditCorpus(t, { config } = {}) {
  const root = tmpRoot(t);
  if (config) write(root, 'doc-memory.config.json', JSON.stringify(config));
  write(root, 'README.md', `${head(ok({ sources: ['docs/INDEX.md'] }))}# Readme\n`);
  write(root, 'docs/INDEX.md', `${head(ok())}# Index\n\n- [A](a.md)\n- [Readme](../README.md)\n`);
  write(root, 'docs/a.md', `${head(ok())}# A\n`);
  return root;
}

test('audit: clean corpus passes with English default statuses', t => {
  const root = auditCorpus(t);
  const r = knowledge.audit(root, { today: '2026-12-09' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.active, 3);
});

test('audit: reachability, invalid status, future checked date, missing source, review_after, deprecated', t => {
  const root = auditCorpus(t);
  write(root, 'docs/orphan.md', `${head(ok())}# Orphan\n`);
  write(root, 'docs/bad.md', `${head(ok({ status: '확정', checked: '2027-01-01', sources: ['nope.md'] }))}# Bad\n`);
  write(root, 'docs/review.md', `${head(ok({ review_after: '2026-12-05' }))}# Review\n`);
  write(root, 'docs/dep.md', `${head(ok({ status: 'deprecated' }))}# Dep\n`);
  write(root, 'docs/dep-linked.md', `${head(ok({ status: 'deprecated' }))}# Dep\n\nReplaced by [A](a.md).\n`);
  write(root, 'docs/legacy.md', '# Legacy\n');
  write(root, 'docs/archive/old.md', '# Archived, not audited for metadata\n');
  const r = knowledge.audit(root, { today: '2026-12-09' });
  assert.ok(r.errors.includes('docs/bad.md: invalid status "확정" (allowed: confirmed, assumption, unverified, deprecated)'), r.errors.join('\n'));
  assert.ok(r.errors.includes('docs/bad.md: invalid/future checked date'));
  assert.ok(r.errors.includes('docs/bad.md: missing source nope.md'));
  assert.ok(r.warnings.includes('docs/orphan.md: not reachable from docs/INDEX.md'));
  assert.ok(r.warnings.includes('docs/review.md: review due 2026-12-05 (not automatically invalid)'));
  assert.ok(r.warnings.includes('docs/dep.md: deprecated without a related-document link'));
  assert.ok(!r.warnings.some(w => w.startsWith('docs/dep-linked.md: deprecated')));
  assert.ok(r.warnings.includes('docs/legacy.md: legacy document, missing knowledge metadata'));
  assert.ok(!r.warnings.concat(r.errors).some(x => x.startsWith('docs/archive/')));
  const strict = knowledge.audit(root, { today: '2026-12-09', strict: true });
  assert.ok(strict.errors.includes('docs/legacy.md: legacy document, missing knowledge metadata'));
  assert.throws(() => knowledge.audit(root, { today: '2026-02-30' }), /Invalid --today/);
  const cli = spawnSync(process.execPath, [SCRIPT, 'audit', '--root', root, '--today', '2026-12-09'], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
});

test('audit: Korean preset via doc-memory.config.json', t => {
  const root = auditCorpus(t, { config: { language: 'ko' } });
  const r = knowledge.audit(root, { today: '2026-12-09' });
  assert.equal(r.errors.length, 3, 'English statuses are invalid under the ko preset');
  assert.match(r.errors[0], /allowed: 확정, 가정, 미확인, 폐기/);
  for (const p of ['README.md', 'docs/INDEX.md', 'docs/a.md']) {
    const file = path.join(root, p);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"confirmed"', '"확정"'));
  }
  assert.deepEqual(knowledge.audit(root, { today: '2026-12-09' }).errors, []);
  write(root, 'docs/dep.md', `${head(ok({ status: '폐기' }))}# 폐기\n`);
  assert.ok(knowledge.audit(root, { today: '2026-12-09' }).warnings.includes('docs/dep.md: deprecated without a related-document link'));
});

test('audit: id and reference integrity errors are included', t => {
  const root = auditCorpus(t);
  write(root, 'docs/a.md', `${head(ok({ id: uuid(1), references: [{ id: uuid(2), relation: 'links_to' }] }))}# A\n`);
  const r = knowledge.audit(root, { today: '2026-12-09' });
  assert.ok(r.errors.includes(`docs/a.md: dangling reference ${uuid(2)}`), r.errors.join('\n'));
});

// ---------------- metadataBudget ----------------

test('metadataBudget: excludes valid id and references, counts everything else', () => {
  const refs = [{ id: uuid(2), relation: 'links_to' }];
  const text = `<!-- knowledge: ${JSON.stringify({ id: uuid(1), status: 'x', references: refs })} -->\n# T\n`;
  const stripped = '<!-- knowledge: {"status":"x"} -->\n# T\n';
  const b = knowledge.metadataBudget(text);
  assert.equal(b.bytes, Buffer.byteLength(text));
  assert.equal(b.budgeted, Buffer.byteLength(stripped));
  assert.equal(b.overhead, b.bytes - b.budgeted);
  assert.deepEqual(b.excluded, ['id', 'references']);

  const idOnly = knowledge.metadataBudget(`<!-- knowledge: {"id":"${uuid(1)}"} -->\n# T\n`);
  assert.equal(idOnly.budgeted, Buffer.byteLength('# T\n'));

  const badId = `<!-- knowledge: {"id":"doc_123","references":[]} -->\n# T\n`;
  const bb = knowledge.metadataBudget(badId);
  assert.deepEqual(bb.excluded, ['references'], 'malformed id keeps counting');
  assert.equal(bb.budgeted, Buffer.byteLength('<!-- knowledge: {"id":"doc_123"} -->\n# T\n'));

  const badRefs = `<!-- knowledge: {"id":"${uuid(1)}","references":[{"id":"${uuid(2)}","relation":"links_to","extra":1}]} -->\n# T\n`;
  const br = knowledge.metadataBudget(badRefs);
  assert.deepEqual(br.excluded, ['id'], 'references with extra fields keep counting');

  for (const t of ['# Plain\n', '<!-- knowledge: {broken -->\n', '<!-- knowledge: {"status":"x"} -->\n']) {
    const p = knowledge.metadataBudget(t);
    assert.deepEqual(p, { bytes: Buffer.byteLength(t), budgeted: Buffer.byteLength(t), overhead: 0, excluded: [] });
  }
  assert.equal(knowledge.metadataBudget('한글').bytes, 6, 'UTF-8 bytes, not characters');
  assert.equal(knowledge.IDENTITY_OVERHEAD_LIMIT, 65536);
});

// ---------------- doctor ----------------

test('doctor: validates runtime and config', t => {
  const root = tmpRoot(t);
  const d = knowledge.doctor(root);
  assert.equal(d.node_sqlite, true);
  assert.equal(d.config_ok, true);
  assert.equal(d.config.exists, false);
  assert.equal(d.config.language, 'en');
  assert.equal(d.config.state_md, 'docs/state/current.md');
  assert.equal(d.git, false);
  assert.equal(typeof d.ripgrep.ok, 'boolean');
  assert.equal(d.ok, d.ripgrep.ok);
  write(root, 'doc-memory.config.json', JSON.stringify({ language: 'ko', paths: { index: 'INDEX.md' } }));
  const ko = knowledge.doctor(root);
  assert.equal(ko.config.exists, true);
  assert.equal(ko.config.timezone, 'Asia/Seoul');
  assert.equal(ko.config.index, 'INDEX.md');
  write(root, 'doc-memory.config.json', '{ broken');
  const bad = knowledge.doctor(root);
  assert.equal(bad.ok, false);
  assert.equal(bad.config_ok, false);
  assert.ok(bad.errors.some(e => /config error: doc-memory\.config\.json: invalid JSON/.test(e)));
  const cli = spawnSync(process.execPath, [SCRIPT, 'doctor', '--root', root], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
});
