const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const CORE_SCRIPTS = ['config.cjs', 'documents.cjs', 'knowledge.cjs', 'document-sync.cjs', 'memory.cjs'];

function runNode(cwd, args) {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8', windowsHide: true });
}

function runGit(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
}

function copyDirFiles(srcDir, dstDir, transform) {
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(dst, { recursive: true });
      copyDirFiles(src, dst, transform);
    } else {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const raw = fs.readFileSync(src, 'utf8');
      fs.writeFileSync(dst, transform ? transform(raw, entry.name) : raw);
    }
  }
}

function listAllFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', '.cache', 'node_modules'].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listAllFiles(full));
    else out.push(full);
  }
  return out;
}

test('templates contain no hardcoded doc_<uuid> IDs or references arrays', () => {
  const tplFiles = listAllFiles(path.join(REPO_ROOT, 'templates'));
  assert.ok(tplFiles.length >= 10, 'expected starter templates');
  for (const file of tplFiles) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(REPO_ROOT, file);
    assert.ok(!/doc_[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text), `${rel} must not contain a hardcoded doc_<uuid>`);
    assert.ok(!/"references"\s*:/.test(text), `${rel} must not contain pre-populated references`);
  }
});

test('repository has no leaked domain terms from the source Earning repo', () => {
  const files = listAllFiles(REPO_ROOT).filter(f => !f.endsWith('install-e2e.test.cjs'));
  const forbidden = /\b(?:profit_project|EARNING_DOCS_DB|P0001|P0002|portfolio\/projects\.json|treasury-policy)\b/i;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(REPO_ROOT, file);
    assert.ok(!forbidden.test(text), `${rel} contains a leaked source-repo term: ${text.match(forbidden)?.[0]}`);
  }
});

test('E2E install into a fresh English repository passes doctor, sync, check, search, and read', t => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-install-en-'));
  t.after(() => fs.rmSync(target, { recursive: true, force: true }));

  const today = '2026-12-09';
  const projectName = 'SampleApp';

  // Step 3: Vendor the 5 core scripts + .gitignore
  fs.mkdirSync(path.join(target, 'scripts'), { recursive: true });
  for (const s of CORE_SCRIPTS) {
    fs.copyFileSync(path.join(REPO_ROOT, 'scripts', s), path.join(target, 'scripts', s));
  }
  fs.writeFileSync(path.join(target, '.gitignore'), '.cache/\n');

  // Step 4 & 5: Config and localized templates
  fs.copyFileSync(path.join(REPO_ROOT, 'templates', 'doc-memory.config.json'), path.join(target, 'doc-memory.config.json'));
  const section = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'AGENTS.section.md'), 'utf8');
  fs.writeFileSync(
    path.join(target, 'AGENTS.md'),
    `<!-- knowledge: {"status":"confirmed","checked":"${today}","sources":["docs/INDEX.md"],"aliases":["agent rules"]} -->\n# ${projectName} Agent Instructions\n\n${section}\n`,
  );
  copyDirFiles(path.join(REPO_ROOT, 'templates', 'docs'), path.join(target, 'docs'), text =>
    text.replaceAll('{{TODAY}}', today).replaceAll('{{PROJECT_NAME}}', projectName),
  );

  // Step 6: Shared skill
  fs.mkdirSync(path.join(target, 'skills', 'doc-memory-cli'), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, 'skills', 'doc-memory-cli', 'SKILL.md'),
    path.join(target, 'skills', 'doc-memory-cli', 'SKILL.md'),
  );

  runGit(target, ['init', '-b', 'main']);

  // Step 7: Doctor, dry-run register, initial sync
  const docRun = runNode(target, ['scripts/knowledge.cjs', 'doctor', '--json']);
  assert.equal(docRun.status, 0, docRun.stdout + docRun.stderr);
  assert.equal(JSON.parse(docRun.stdout).ok, true);

  const dry = runNode(target, ['scripts/documents.cjs', 'register', '--dry-run']);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  const dryJson = JSON.parse(dry.stdout);
  assert.equal(dryJson.dry_run, true);
  assert.ok(dryJson.assigned.length >= 6);

  const sync = runNode(target, ['scripts/document-sync.cjs', 'sync', '--refresh-all-hashes', '--json']);
  assert.equal(sync.status, 0, sync.stdout + sync.stderr);
  assert.equal(JSON.parse(sync.stdout).ok, true);

  // Idempotent second sync writes nothing
  const sync2 = runNode(target, ['scripts/document-sync.cjs', 'sync', '--json']);
  assert.equal(sync2.status, 0, sync2.stdout + sync2.stderr);
  assert.deepEqual(JSON.parse(sync2.stdout).written, []);

  // Step 8: Verification gate
  const syncCheck = runNode(target, ['scripts/document-sync.cjs', 'check', '--json']);
  assert.equal(syncCheck.status, 0, syncCheck.stdout + syncCheck.stderr);
  assert.equal(JSON.parse(syncCheck.stdout).ok, true);

  const memCheck = runNode(target, ['scripts/memory.cjs', 'check', '--strict', '--today', today, '--json']);
  assert.equal(memCheck.status, 0, memCheck.stdout + memCheck.stderr);
  const memJson = JSON.parse(memCheck.stdout);
  assert.equal(memJson.ok, true);
  assert.deepEqual(memJson.errors, []);
  assert.deepEqual(memJson.warnings, []);

  // Search and read by doc_<uuid>
  const search = runNode(target, ['scripts/knowledge.cjs', 'search', 'Navigation', '--json']);
  assert.equal(search.status, 0, search.stdout + search.stderr);
  const hits = JSON.parse(search.stdout);
  assert.ok(hits.some(h => h.path === 'docs/INDEX.md'));
  const indexId = hits.find(h => h.path === 'docs/INDEX.md').id;
  assert.match(indexId, /^doc_/);

  const read = runNode(target, ['scripts/knowledge.cjs', 'read', indexId, '--section', 'Workflows', '--json']);
  assert.equal(read.status, 0, read.stdout + read.stderr);
  const readJson = JSON.parse(read.stdout);
  assert.equal(readJson.path, 'docs/INDEX.md');
  assert.match(readJson.content, /Memory maintenance/);
});

test('E2E install into an existing Korean repository preserves legacy docs and passes with ko preset', t => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-install-ko-'));
  t.after(() => fs.rmSync(target, { recursive: true, force: true }));

  const today = '2026-12-09';
  const existingAgents = '# 기존 프로젝트 규칙\n\n기존 지침은 절대 덮어쓰지 않는다.\n';
  const legacyDoc = '# 기존 설계 메모\n\n레거시 문서 본문은 보존된다.\n';
  fs.mkdirSync(path.join(target, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(target, 'AGENTS.md'), existingAgents);
  fs.writeFileSync(path.join(target, 'docs', 'legacy-design.md'), legacyDoc);

  // Vendor scripts
  fs.mkdirSync(path.join(target, 'scripts'), { recursive: true });
  for (const s of CORE_SCRIPTS) {
    fs.copyFileSync(path.join(REPO_ROOT, 'scripts', s), path.join(target, 'scripts', s));
  }
  fs.writeFileSync(path.join(target, '.gitignore'), '.cache/\n');

  // Korean preset config
  fs.writeFileSync(path.join(target, 'doc-memory.config.json'), JSON.stringify({ version: 1, language: 'ko' }, null, 2) + '\n');

  // Non-destructive merge into AGENTS.md
  fs.appendFileSync(path.join(target, 'AGENTS.md'), '\n## 문서 메모리\n\n- 탐색: [docs/INDEX.md](docs/INDEX.md)\n');

  // Localized core docs in Korean linking the untouched legacy doc
  fs.mkdirSync(path.join(target, 'docs', 'state'), { recursive: true });
  fs.writeFileSync(
    path.join(target, 'docs', 'INDEX.md'),
    `<!-- knowledge: {"status":"확정","checked":"${today}","sources":["state/current.md","state/open-items.md"],"aliases":["인덱스"]} -->\n# 문서 인덱스\n\n- [규칙](../AGENTS.md)\n- [현재 상태](state/current.md)\n- [미확인 항목](state/open-items.md)\n- [기존 설계 메모](legacy-design.md)\n`,
  );
  fs.writeFileSync(
    path.join(target, 'docs', 'state', 'current.md'),
    `<!-- knowledge: {"status":"확정","checked":"${today}","sources":["open-items.md","../INDEX.md"],"aliases":["현재 상태"]} -->\n# 현재 상태\n\n확인일: ${today}\n\n- 한국어 프리셋으로 설치 완료.\n`,
  );
  fs.writeFileSync(
    path.join(target, 'docs', 'state', 'open-items.md'),
    `<!-- knowledge: {"status":"확정","checked":"${today}","sources":["current.md"],"aliases":["미확인"]} -->\n# 미확인 항목\n\n- [현재 상태](current.md)\n`,
  );
  fs.writeFileSync(
    path.join(target, 'docs', 'state', 'current.json'),
    JSON.stringify({
      version: 1,
      updated_at: today,
      timezone: 'Asia/Seoul',
      summary: ['한국어 프리셋으로 설치 완료'],
      next: ['첫 작업 정의'],
      unknowns: [],
      sources: { state: 'docs/state/current.md', open_items: 'docs/state/open-items.md' },
      source_sha256: { state: '', open_items: '' },
    }, null, 2) + '\n',
  );

  runGit(target, ['init', '-b', 'main']);

  const sync = runNode(target, ['scripts/document-sync.cjs', 'sync', '--refresh-all-hashes', '--json']);
  assert.equal(sync.status, 0, sync.stdout + sync.stderr);
  assert.equal(JSON.parse(sync.stdout).ok, true);

  // Legacy doc body preserved (only head id added)
  const afterLegacy = fs.readFileSync(path.join(target, 'docs', 'legacy-design.md'), 'utf8');
  assert.ok(afterLegacy.includes(legacyDoc), 'existing legacy prose must be preserved byte-for-byte');
  // Existing AGENTS.md prose preserved
  const afterAgents = fs.readFileSync(path.join(target, 'AGENTS.md'), 'utf8');
  assert.ok(afterAgents.includes('기존 지침은 절대 덮어쓰지 않는다.'));

  // memory.cjs check passes (warnings only for legacy docs), --strict fails on legacy docs
  const mem = runNode(target, ['scripts/memory.cjs', 'check', '--today', today, '--json']);
  assert.equal(mem.status, 0, mem.stdout + mem.stderr);
  const memJson = JSON.parse(mem.stdout);
  assert.equal(memJson.ok, true);
  assert.ok(memJson.warnings.some(w => w.includes('docs/legacy-design.md')));

  const strictMem = runNode(target, ['scripts/memory.cjs', 'check', '--strict', '--today', today, '--json']);
  assert.equal(strictMem.status, 1);

  // Korean keyword search works
  const search = runNode(target, ['scripts/knowledge.cjs', 'search', '레거시', '--json']);
  assert.equal(search.status, 0, search.stdout + search.stderr);
  const hits = JSON.parse(search.stdout);
  assert.equal(hits[0].path, 'docs/legacy-design.md');
});
