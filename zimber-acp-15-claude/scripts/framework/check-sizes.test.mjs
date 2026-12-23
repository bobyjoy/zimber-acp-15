// Tests for the acp.32 weight guard in check-sizes.mjs: c1 setup block, c2 addedWeight, c3 the CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as cs from './check-sizes.mjs';

const SCRIPT = path.resolve(import.meta.dirname, 'check-sizes.mjs');
const MIB = 1048576;
const BLOCK = [
  '# Setup', '', '## Repo weight and scratch (acp.32)', '', 'prose', '', '```json',
  JSON.stringify({
    evidenceFolders: ['.review-artifacts/', '.tmp-codex-review-*/'],
    addedFileLimitBytes: MIB,
    allow: ['**/test/fixtures/**', '**/__fixtures__/**', 'e2e/fixtures/**', 'public/**', 'service-a/assets/sounds/**'],
  }, null, 1), '```', '',
].join('\n');

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-weight-'));
  git(dir, 'init', '-q', '-b', 'dev');
  git(dir, 'config', 'user.email', 't@example.invalid');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}
function put(dir, rel, bytes) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.alloc(bytes, 97));
}
function cli(dir, ...args) {
  const env = { ...process.env };
  delete env.NODE_USE_ENV_PROXY; // its experimental-warning would land in stderr
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env });
  return { code: r.status, text: (r.stdout + r.stderr).trim() };
}

test('c1 weightSetup reads the block and returns null with none', () => {
  assert.equal(cs.weightSetup('# nothing here\n'), null);
  assert.equal(cs.weightSetup('## Repo weight\n\nno fence\n'), null);
  const s = cs.weightSetup(BLOCK);
  assert.equal(s.addedFileLimitBytes, MIB);
  assert.deepEqual(s.evidenceFolders, ['.review-artifacts/', '.tmp-codex-review-*/']);
  assert.throws(() => cs.weightSetup('## Repo weight\n```json\n{bad\n```\n'));
});

test('c2 addedWeight refuses evidence adds and heavy adds, passes fixtures, ignores modified', () => {
  const setup = cs.weightSetup(BLOCK);
  const rows = [
    { path: '.review-artifacts/x/a.json', bytes: 10, status: 'A' },
    { path: 'src/big.bin', bytes: 2 * MIB, status: 'A' },
    { path: 'service-a/test/fixtures/big.bin', bytes: 2 * MIB, status: 'A' },
    { path: 'src/other-big.bin', bytes: 2 * MIB, status: 'M' },
    { path: 'src/small.ts', bytes: 10, status: 'A' },
    { path: '.tmp-codex-review-7/r.txt', bytes: 1, status: 'A' },
  ];
  const refused = cs.addedWeight(rows, setup).map((r) => r.path).sort();
  assert.deepEqual(refused, ['.review-artifacts/x/a.json', '.tmp-codex-review-7/r.txt', 'src/big.bin']);
});

test('c3 the CLI: committed and staged adds, clean, off, bad json', () => {
  const dir = tempRepo();
  try {
    // off: no ACP-SETUP.md
    let r = cli(dir, '--added', 'dev');
    assert.equal(r.code, 0);
    assert.match(r.text, /weight guard off: no setup block/);
    // setup committed on dev
    fs.mkdirSync(path.join(dir, '.planning'));
    fs.writeFileSync(path.join(dir, '.planning', 'ACP-SETUP.md'), BLOCK);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'setup');
    git(dir, 'checkout', '-q', '-b', 'lane');
    r = cli(dir, '--added', 'dev');
    assert.equal(r.code, 0, r.text);
    // committed add under evidence folder; staged 2 MiB add
    put(dir, '.review-artifacts/x/a.json', 10);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'evidence');
    put(dir, 'src/big.bin', 2 * MIB);
    put(dir, 'service-a/test/fixtures/ok.bin', 2 * MIB);
    git(dir, 'add', '-A');
    r = cli(dir, '--added', 'dev');
    assert.equal(r.code, 1);
    const lines = r.text.split('\n');
    assert.ok(lines.some((l) => l.startsWith('refused .review-artifacts/x/a.json: ')), r.text);
    assert.ok(lines.some((l) => l.startsWith('refused src/big.bin: ')), r.text);
    assert.equal(lines.filter((l) => l.startsWith('refused ')).length, 2, r.text);
    assert.match(lines[lines.length - 1], /\.planning\/ACP-SETUP\.md, Repo weight and scratch/);
    // bad json
    fs.writeFileSync(path.join(dir, '.planning', 'ACP-SETUP.md'), '## Repo weight\n```json\n{bad\n```\n');
    r = cli(dir, '--added', 'dev');
    assert.equal(r.code, 1);
    assert.equal(r.text.split('\n').length, 1, r.text);
    assert.match(r.text, /^weight guard: bad json in \.planning\/ACP-SETUP\.md/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('c4 addedRows fails closed: a size git cannot read is an error, never 0 bytes (review N1)', () => {
  const dir = tempRepo();
  try {
    put(dir, 'src/lost.bin', 2 * MIB);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'big');
    const sha = git(dir, 'rev-parse', 'HEAD:src/lost.bin').trim();
    assert.equal(cs.addedRows(dir, 'HEAD~1...HEAD').find((r) => r.path === 'src/lost.bin').bytes, 2 * MIB);
    const loose = path.join(dir, '.git', 'objects', sha.slice(0, 2), sha.slice(2));
    fs.chmodSync(loose, 0o666);
    fs.rmSync(loose, { force: true });
    assert.throws(() => cs.addedRows(dir, 'HEAD~1...HEAD'), /cat-file/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
