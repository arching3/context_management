const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const sync = require('../scripts/document-sync.cjs');
const memory = require('../scripts/memory.cjs');
const knowledge = require('../scripts/knowledge.cjs');

const SYNC = path.join(__dirname, '..', 'scripts', 'document-sync.cjs');
const MEMORY = path.join(__dirname, '..', 'scripts', 'memory.cjs');
const PREFIX = 'ctxmgmt-sync-test-';
const TODAY = '2026-12-09';
const uuid = n => `doc_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const write = (root, p, content) => {
  fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
  fs.writeFileSync(path.join(root, p), content);
};
const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');
const head = obj => `<!-- knowledge: ${JSON.stringify(obj)} -->\n`;
const meta = (extra = {}) => ({ status: 'confirmed', checked: '2026-12-01', ...extra });

function stateJson(root, sources = { state: 'docs/state/current.md' }, extra = {}) {
  const state = { version: 1, updated_at: '2026-12-08', summary: 'Manual summary', sources, source_sha256: {}, ...extra };
  for (const [k, p] of Object.entries(sources)) state.source_sha256[k] = sha(fs.readFileSync(path.join(root, p)));
  return JSON.stringify(state, null, 2) + '\n';
}

function tmpRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// Unregistered corpus (no ids yet): the first sync registers it.
function fixture(t, { ids = false, config } = {}) {
  const root = tmpRoot(t);
  const id = n => (ids ? { id: uuid(n) } : {});
  write(root, 'README.md', head({ ...id(1), ...meta({ sources: ['docs/INDEX.md'] }) }) + '# Project\n\nSee [index](docs/INDEX.md).\n');
  write(root, 'docs/INDEX.md', head({ ...id(2), ...meta({ sources: ['../README.md'] }) })
    + '# Index\n\n- [Current state](state/current.md)\n- [Open items](state/open-items.md)\n- [Readme](../README.md)\n');
  write(root, 'docs/state/open-items.md', head({ ...id(3), ...meta({ sources: ['current.md'] }) }) + '# Open items\n\n- none yet\n');
  write(root, 'docs/state/current.md', head({ ...id(4), ...meta({ sources: ['open-items.md'] }) })
    + '# Current state\n\nManual summary. Details in [open items](open-items.md).\n');
  if (config) write(root, 'doc-memory.config.json', JSON.stringify(config, null, 2));
  write(root, 'docs/state/current.json', stateJson(root));
  return root;
}

function snapshot(root) {
  const out = {};
  (function visit(rel) {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (p === '.cache') continue;
      if (e.isDirectory()) visit(p); else out[p] = sha(fs.readFileSync(path.join(root, p)));
    }
  })('');
  return out;
}

const run = (script, root, args, env = {}) => spawnSync(process.execPath, [script, ...args, '--root', root], {
  encoding: 'utf8', env: { ...process.env, ...env },
});
const opts = { git: false };

// ---------------- document-sync.cjs ----------------

test('sync: initial run registers ids, refreshes the owned hash, rebuilds the index; check passes', t => {
  const root = fixture(t);
  const r = sync.runSync(root, opts);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.register.ran, true);
  assert.equal(r.register.assigned.length, 4);
  assert.ok(r.written.includes('docs/state/current.md'));
  assert.ok(r.written.includes('docs/state/current.json'));
  assert.equal(r.index.rebuilt, true);
  assert.equal(r.index.documents, 4);
  assert.deepEqual(r.needs_review, []);
  const state = JSON.parse(read(root, 'docs/state/current.json'));
  assert.equal(state.source_sha256.state, sha(fs.readFileSync(path.join(root, 'docs/state/current.md'))));
  assert.equal(state.summary, 'Manual summary');
  assert.equal(state.updated_at, '2026-12-08', 'updated_at is never touched automatically');
  assert.match(read(root, 'docs/state/current.md'), /^<!-- knowledge: \{"id":"doc_[0-9a-f-]{36}"/);
  assert.equal(fs.existsSync(path.join(root, '.cache/document-sync.lock')), false, 'lock released');
  const c = sync.runCheck(root, opts);
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  assert.equal(c.index.fresh, true);
});

test('sync: second run on unchanged inputs is idempotent (writes nothing, skips register and rebuild)', t => {
  const root = fixture(t);
  assert.equal(sync.runSync(root, opts).ok, true);
  const before = snapshot(root);
  const dbBefore = sha(fs.readFileSync(path.join(root, '.cache/documents.sqlite')));
  const r = sync.runSync(root, opts);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.written, []);
  assert.equal(r.register.ran, false);
  assert.equal(r.index.rebuilt, false);
  assert.deepEqual(snapshot(root), before);
  assert.equal(sha(fs.readFileSync(path.join(root, '.cache/documents.sqlite'))), dbBefore);
});

test('sync: editing the owned state Markdown refreshes its hash and the index without --refresh-all-hashes', t => {
  const root = fixture(t);
  assert.equal(sync.runSync(root, opts).ok, true);
  fs.appendFileSync(path.join(root, 'docs/state/current.md'), '\nNew manual line.\n');
  const c = sync.runCheck(root, opts);
  assert.equal(c.ok, false);
  assert.ok(c.errors.some(e => /stale source hash state \(run: node scripts\/document-sync\.cjs sync\)/.test(e)), c.errors.join('\n'));
  assert.ok(c.errors.some(e => /index stale/.test(e)));
  const r = sync.runSync(root, opts);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.written, ['docs/state/current.json']);
  assert.equal(r.index.rebuilt, true);
  assert.equal(sync.runCheck(root, opts).ok, true);
});

test('sync: unreviewed secondary source is reported in needs_review and fails check until --refresh-all-hashes', t => {
  const root = fixture(t);
  assert.equal(sync.runSync(root, opts).ok, true);
  // add a secondary source with a correct hash, then change it
  write(root, 'docs/state/current.json', stateJson(root, { state: 'docs/state/current.md', open_items: 'docs/state/open-items.md' }));
  assert.equal(sync.runSync(root, opts).ok, true);
  assert.equal(sync.runCheck(root, opts).ok, true);
  fs.appendFileSync(path.join(root, 'docs/state/open-items.md'), '- a new open item\n');
  const jsonBefore = read(root, 'docs/state/current.json');
  const r = sync.runSync(root, opts);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.needs_review, ['open_items']);
  assert.ok(r.warnings.some(w => /meaning unreviewed\): open_items/.test(w) && /--refresh-all-hashes/.test(w)));
  assert.equal(read(root, 'docs/state/current.json'), jsonBefore, 'secondary hash not auto-refreshed');
  assert.equal(r.index.rebuilt, true, 'changed Markdown still reindexed');
  const c = sync.runCheck(root, opts);
  assert.equal(c.ok, false);
  assert.deepEqual(c.needs_review, ['open_items']);
  assert.ok(c.errors.some(e => /open_items .*review summary meaning.*--refresh-all-hashes/.test(e)), c.errors.join('\n'));
  const fixed = sync.runSync(root, { ...opts, refreshAllHashes: true });
  assert.equal(fixed.ok, true);
  assert.deepEqual(fixed.needs_review, []);
  assert.deepEqual(fixed.written, ['docs/state/current.json']);
  assert.equal(sync.runCheck(root, opts).ok, true);
});

test('sync: budget exceeded refuses without writing anything (exit 1)', t => {
  const root = fixture(t, { config: { budgets: { files: { 'docs/state/current.md': 60 } } } });
  const before = snapshot(root);
  const r = sync.runSync(root, opts);
  assert.equal(r.ok, false);
  assert.equal(r.partial, false);
  assert.deepEqual(r.written, []);
  assert.ok(r.errors.some(e => /docs\/state\/current\.md: context size budget exceeded \(\d+ > 60 bytes\)/.test(e)), r.errors.join('\n'));
  assert.deepEqual(snapshot(root), before);
  const cli = run(SYNC, root, ['sync', '--no-git']);
  assert.equal(cli.status, 1, cli.stderr);
  assert.match(cli.stderr, /sync refused \(no files written\)/);
  assert.deepEqual(snapshot(root), before);
});

test('sync: invalid state JSON refuses with exit 1 and writes nothing', t => {
  for (const [name, mutate, re] of [
    ['version', s => ({ ...s, version: 2 }), /version must be 1/],
    ['updated_at', s => ({ ...s, updated_at: '2026-02-30' }), /updated_at must be a valid/],
    ['escape', s => ({ ...s, sources: { ...s.sources, bad: '../outside.md' } }), /invalid source bad/],
    ['missing source', s => ({ ...s, sources: { ...s.sources, gone: 'docs/nope.md' } }), /invalid source gone/],
    ['self', s => ({ ...s, sources: { ...s.sources, me: 'docs/state/current.json' } }), /must not point at the state JSON itself/],
    ['no hashes', s => { const { source_sha256: _, ...rest } = s; return rest; }, /"source_sha256" object required/],
  ]) {
    const root = fixture(t);
    const s = JSON.parse(read(root, 'docs/state/current.json'));
    write(root, 'docs/state/current.json', JSON.stringify(mutate(s), null, 2) + '\n');
    const before = snapshot(root);
    const r = sync.runSync(root, opts);
    assert.equal(r.ok, false, name);
    assert.ok(r.errors.some(e => re.test(e)), `${name}: ${r.errors.join('\n')}`);
    assert.deepEqual(snapshot(root), before, name);
  }
  const root = fixture(t);
  write(root, 'docs/state/current.json', '{ not json');
  const cli = run(SYNC, root, ['sync', '--no-git', '--json']);
  assert.equal(cli.status, 1);
  assert.match(JSON.parse(cli.stderr).errors.join('\n'), /invalid JSON/);
});

test('sync: simulated partial failure exits 3 and a retry recovers', t => {
  const root = fixture(t);
  const r = sync.runSync(root, { ...opts, _failAfter: 'register' });
  assert.equal(r.ok, false);
  assert.equal(r.partial, true);
  assert.equal(r.retry, 'node scripts/document-sync.cjs sync');
  assert.ok(r.written.includes('docs/state/current.md'));
  assert.ok(!r.written.includes('docs/state/current.json'));
  assert.equal(fs.existsSync(path.join(root, '.cache/document-sync.lock')), false);
  assert.equal(sync.runCheck(root, opts).ok, false);
  const retry = sync.runSync(root, opts);
  assert.equal(retry.ok, true, JSON.stringify(retry.errors));
  assert.equal(retry.register.ran, false, 'ids already stored');
  assert.deepEqual(retry.written, ['docs/state/current.json']);
  assert.equal(retry.index.rebuilt, true);
  assert.equal(sync.runCheck(root, opts).ok, true);

  const root2 = fixture(t);
  const cli = run(SYNC, root2, ['sync', '--no-git'], { DOCUMENT_SYNC_TEST_FAIL_AFTER: 'json' });
  assert.equal(cli.status, 3, cli.stderr);
  assert.match(cli.stderr, /sync partial/);
  assert.match(cli.stderr, /Retry: node scripts\/document-sync\.cjs sync/);
  const again = run(SYNC, root2, ['sync', '--no-git']);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(run(SYNC, root2, ['check', '--no-git']).status, 0);
});

test('sync: relation drift and missing links are warnings, stored relations are never removed', t => {
  const root = fixture(t);
  write(root, 'docs/notes/old-name.md', head(meta({ sources: ['../INDEX.md'] })) + '# Note\n');
  fs.appendFileSync(path.join(root, 'docs/INDEX.md'), '- [Note](notes/old-name.md)\n');
  assert.equal(sync.runSync(root, opts).ok, true);
  // move the note: INDEX keeps the stored links_to relation; the prose link now points to a missing file
  fs.mkdirSync(path.join(root, 'docs/archive'), { recursive: true });
  fs.renameSync(path.join(root, 'docs/notes/old-name.md'), path.join(root, 'docs/archive/old-name.md'));
  const indexBefore = read(root, 'docs/INDEX.md');
  const r = sync.runSync(root, opts);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.ok(r.missing_links.some(m => m.path === 'docs/INDEX.md' && m.target === 'notes/old-name.md'
    && m.moved_to && m.moved_to.includes('docs/archive/old-name.md')), JSON.stringify(r.missing_links));
  assert.ok(r.unconfirmed_references.some(u => u.path === 'docs/INDEX.md' && u.relation === 'links_to'));
  // the stored target path is resolved through the (pre-move) index, so the old path is shown
  assert.ok(r.warnings.some(w => /no longer implied/.test(w) && /docs\/INDEX\.md -> docs\/notes\/old-name\.md links_to/.test(w)), r.warnings.join('\n'));
  assert.ok(r.warnings.some(w => /moved to docs\/archive\/old-name\.md\?/.test(w)));
  assert.equal(read(root, 'docs/INDEX.md'), indexBefore, 'stored relation kept');
  const c = sync.runCheck(root, opts);
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  assert.ok(c.warnings.length >= 2);
});

test('sync: lock held by a live pid exits 2; a stale lock from a dead pid is cleaned', t => {
  const root = fixture(t);
  write(root, '.cache/document-sync.lock', JSON.stringify({ pid: process.pid, at: 'now' }));
  const r = sync.runSync(root, opts);
  assert.equal(r.locked, true);
  assert.match(r.errors[0], /locked by pid/);
  const cli = run(SYNC, root, ['sync', '--no-git']);
  assert.equal(cli.status, 2);
  write(root, '.cache/document-sync.lock', JSON.stringify({ pid: 2147483646, at: 'long ago' }));
  const ok = sync.runSync(root, opts);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(fs.existsSync(path.join(root, '.cache/document-sync.lock')), false);
});

test('sync: respects custom config paths', t => {
  const root = tmpRoot(t);
  write(root, 'doc-memory.config.json', JSON.stringify({ paths: { state_md: 'STATE.md', state_json: 'state.json', cache_dir: '.idx', db: '.idx/docs.sqlite' }, budgets: { files: { 'STATE.md': 4000 } } }));
  write(root, 'STATE.md', '# State\n\nhello\n');
  write(root, 'state.json', JSON.stringify({ version: 1, updated_at: '2026-12-01', sources: { state: 'STATE.md' }, source_sha256: {} }));
  const r = sync.runSync(root, opts);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.ok(fs.existsSync(path.join(root, '.idx/docs.sqlite')));
  assert.equal(JSON.parse(read(root, 'state.json')).source_sha256.state, sha(fs.readFileSync(path.join(root, 'STATE.md'))));
  assert.equal(sync.runCheck(root, opts).ok, true);
});

test('document-sync CLI: help, usage errors and exit codes', t => {
  const root = fixture(t);
  for (const h of ['--help', '-h', 'help']) {
    const r = spawnSync(process.execPath, [SYNC, h], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /usage: node scripts\/document-sync\.cjs sync\|check/);
  }
  assert.equal(spawnSync(process.execPath, [SYNC], { encoding: 'utf8' }).status, 2);
  assert.equal(run(SYNC, root, ['bogus']).status, 2);
  assert.equal(run(SYNC, root, ['sync', '--nope']).status, 2);
  assert.equal(run(SYNC, root, ['check', '--refresh-all-hashes']).status, 2);
  assert.equal(spawnSync(process.execPath, [SYNC, 'sync', '--root'], { encoding: 'utf8' }).status, 2);
  const c = run(SYNC, root, ['check', '--no-git']);
  assert.equal(c.status, 1, 'unregistered corpus fails check');
  assert.match(c.stderr, /missing knowledge\.id/);
  const s = run(SYNC, root, ['sync', '--no-git', '--json']);
  assert.equal(s.status, 0, s.stderr);
  assert.equal(JSON.parse(s.stdout).ok, true);
  const c2 = run(SYNC, root, ['check', '--no-git']);
  assert.equal(c2.status, 0, c2.stderr);
  assert.match(c2.stdout, /check ok: index fresh/);
  write(root, 'doc-memory.config.json', '{ bad');
  assert.equal(run(SYNC, root, ['check', '--no-git']).status, 2, 'config error is a runtime error');
  assert.equal(run(SYNC, root, ['sync', '--no-git']).status, 2);
});

// ---------------- memory.cjs ----------------

test('memory: full pass on a consistent corpus', t => {
  const root = fixture(t, { ids: true });
  const r = memory.runCheck(root, { git: false, today: TODAY });
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.equal(r.documents, 4);
  assert.ok(r.links >= 5);
  const cli = run(MEMORY, root, ['check', '--no-git', '--today', TODAY]);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /^PASS: 4 Markdown files/m);
  const json = run(MEMORY, root, ['check', '--json', '--today', TODAY]);
  assert.equal(json.status, 0);
  assert.deepEqual(JSON.parse(json.stdout).errors, []);
});

test('memory: stale source hash fails; sync refreshes hashes only', t => {
  const root = fixture(t, { ids: true });
  fs.appendFileSync(path.join(root, 'docs/state/current.md'), 'More.\n');
  const r = memory.runCheck(root, { git: false, today: TODAY });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => /stale source hash state/.test(e)), r.errors.join('\n'));
  const before = JSON.parse(read(root, 'docs/state/current.json'));
  const cli = run(MEMORY, root, ['sync']);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /Review summary meaning and updated_at manually/);
  const after = JSON.parse(read(root, 'docs/state/current.json'));
  assert.deepEqual({ ...after, source_sha256: null }, { ...before, source_sha256: null });
  assert.notEqual(after.source_sha256.state, before.source_sha256.state);
  assert.equal(memory.runCheck(root, { git: false, today: TODAY }).ok, true);
  assert.deepEqual(memory.runSync(root).written, [], 'second sync is a no-op');
});

test('memory: broken prose link fails; links in fenced and inline code are ignored', t => {
  const root = fixture(t, { ids: true });
  fs.appendFileSync(path.join(root, 'README.md'), '\n```md\n[example](docs/does-not-exist.md)\n```\n\nInline `[x](nope.md)` sample.\n\n~~~\n[tilde](gone.md)\n~~~\n');
  assert.equal(memory.runCheck(root, { git: false, today: TODAY }).ok, true);
  fs.appendFileSync(path.join(root, 'README.md'), '\nA real [broken link](docs/missing.md#part).\n[ref]: ../outside.md\n');
  const r = memory.runCheck(root, { git: false, today: TODAY });
  assert.equal(r.ok, false);
  assert.ok(r.errors.includes('README.md: broken link docs/missing.md#part'), r.errors.join('\n'));
  assert.ok(r.errors.includes('README.md: link escapes the root ../outside.md'), r.errors.join('\n'));
  assert.ok(!r.errors.some(e => /does-not-exist|nope\.md|gone\.md/.test(e)));
});

test('memory: blocked directories are never link-checked', t => {
  const root = fixture(t, { ids: true });
  write(root, 'node_modules/pkg/README.md', '[x](missing.md)\n');
  write(root, '.cache/notes.md', '[x](missing.md)\n');
  write(root, '.orca-preparing/a.md', '[x](missing.md)\n');
  assert.equal(memory.runCheck(root, { git: false, today: TODAY }).ok, true);
});

test('memory: context size budget boundary (exact limit passes, +1 byte fails)', t => {
  const root = fixture(t, { ids: true });
  const file = 'docs/state/open-items.md';
  const budgeted = knowledge.metadataBudget(read(root, file)).budgeted;
  write(root, 'doc-memory.config.json', JSON.stringify({ budgets: { files: { [file]: budgeted } } }));
  const ok = memory.runCheck(root, { git: false, today: TODAY });
  assert.equal(ok.ok, true, ok.errors.join('\n'));
  fs.appendFileSync(path.join(root, file), 'x');
  const bad = memory.runCheck(root, { git: false, today: TODAY });
  assert.ok(bad.errors.includes(`${file}: context size budget exceeded (${budgeted + 1} > ${budgeted} bytes)`), bad.errors.join('\n'));
});

test('memory: 64 KiB identity overhead boundary', t => {
  const root = fixture(t, { ids: true, config: { budgets: { files: { 'docs/state/open-items.md': 5120 } } } });
  const file = 'docs/state/open-items.md';
  const refs = Array.from({ length: 870 }, () => ({ id: uuid(4), relation: 'related_to' }));
  const build = pad => {
    const m = { id: uuid(3), ...meta({ sources: ['current.md'] }) };
    const json = JSON.stringify(m).slice(0, -1) + `,"references":[${pad}${refs.map(r => JSON.stringify(r)).join(',')}]}`;
    return `<!-- knowledge: ${json} -->\n# Open items\n`;
  };
  const base = knowledge.metadataBudget(build('')).overhead;
  assert.ok(base < 65536 && base > 60000, `fixture overhead ${base}`);
  const exact = build(' '.repeat(65536 - base));
  assert.equal(knowledge.metadataBudget(exact).overhead, 65536);
  write(root, file, exact);
  write(root, 'docs/state/current.json', stateJson(root));
  const ok = memory.runCheck(root, { git: false, today: TODAY });
  assert.ok(!ok.errors.some(e => /overhead/.test(e)), ok.errors.join('\n'));
  assert.equal(ok.ok, true, ok.errors.join('\n'));
  write(root, file, build(' '.repeat(65537 - base)));
  const bad = memory.runCheck(root, { git: false, today: TODAY });
  assert.ok(bad.errors.includes(`${file}: identity metadata overhead exceeded (65537 > 65536 bytes)`), bad.errors.join('\n'));
});

test('memory: state JSON validity and missing state files', t => {
  const root = fixture(t, { ids: true });
  const s = JSON.parse(read(root, 'docs/state/current.json'));
  write(root, 'docs/state/current.json', JSON.stringify({ ...s, version: 3, updated_at: 'yesterday', sources: { ...s.sources, x: '../../etc/passwd' } }));
  const r = memory.runCheck(root, { git: false, today: TODAY });
  assert.ok(r.errors.some(e => /version must be 1/.test(e)));
  assert.ok(r.errors.some(e => /updated_at must be a valid/.test(e)));
  assert.ok(r.errors.some(e => /source x=.* must stay inside the root/.test(e)));
  assert.equal(run(MEMORY, root, ['sync']).status, 1, 'sync refuses unusable sources');
  fs.rmSync(path.join(root, 'docs/state/current.json'));
  fs.rmSync(path.join(root, 'docs/state/current.md'));
  const m = memory.runCheck(root, { git: false, today: TODAY });
  assert.ok(m.errors.includes('docs/state/current.json: missing'));
  assert.ok(m.errors.includes('docs/state/current.md: missing'));
});

test('memory: audit errors fail, warnings become a NOTICE; --strict escalates legacy documents', t => {
  const root = fixture(t, { ids: true });
  write(root, 'docs/orphan.md', '# Orphan legacy doc\n');
  const r = memory.runCheck(root, { git: false, today: TODAY });
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.ok(r.warnings.some(w => /docs\/orphan\.md: not reachable/.test(w)));
  const cli = run(MEMORY, root, ['check', '--today', TODAY]);
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /^NOTICE: \d+ knowledge maintenance warning/m);
  const strict = run(MEMORY, root, ['check', '--strict', '--today', TODAY, '--json']);
  assert.equal(strict.status, 1);
  assert.ok(JSON.parse(strict.stderr).errors.some(e => /orphan\.md: legacy document/.test(e)));
  const future = memory.runCheck(root, { git: false, today: '2026-11-01' });
  assert.ok(future.errors.some(e => /invalid\/future checked date/.test(e)));
});

test('memory CLI: help, usage and runtime exit codes', t => {
  const root = fixture(t, { ids: true });
  for (const h of ['--help', '-h', 'help']) {
    const r = spawnSync(process.execPath, [MEMORY, h], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /usage: node scripts\/memory\.cjs/);
  }
  assert.equal(spawnSync(process.execPath, [MEMORY], { encoding: 'utf8' }).status, 2);
  assert.equal(run(MEMORY, root, ['nope']).status, 2);
  assert.equal(run(MEMORY, root, ['check', '--bogus']).status, 2);
  assert.equal(run(MEMORY, root, ['sync', '--strict']).status, 2);
  assert.equal(run(MEMORY, root, ['check', '--today', '2026-13-40']).status, 2);
  write(root, 'doc-memory.config.json', '[]');
  assert.equal(run(MEMORY, root, ['check']).status, 2);
});
