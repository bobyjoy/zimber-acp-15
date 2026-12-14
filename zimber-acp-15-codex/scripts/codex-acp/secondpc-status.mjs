// Main PC coordinator: one status request via the reviewed second-PC transport. No send, stop or fetch.
import { readFileSync, realpathSync, writeFileSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';

// Private paths and hashes replaced: set SECOND_PC_LINK_DIR; fill pins with the SHA-256 of your own reviewed transport files.
const root = process.env.SECOND_PC_LINK_DIR || String.raw`<HOME>\.claude\second-pc-link`;
const powershell = String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`;
const pins = {
  'lane.ps1': '<SHA256_OF_YOUR_lane.ps1>',
  'lane-templates/status.ps1.tpl': '<SHA256_OF_YOUR_status.ps1.tpl>',
};

function validateLane(args) {
  const [lane] = args;
  if (args.length !== 1 || !/^[1-9]\d{2,4}(?:-\d{2})?$/.test(lane) || lane.split('-')[0] === '501') {
    throw Error('Expected one permitted lane number, e.g. 626.');
  }
  return lane;
}

function checkState(s, lane) {
  if (s?.lane !== lane || s.repo !== '<REPO>' ||
      s.worktree !== '<LANE_WORKTREE_PARENT>' + '\\acp-lane-' + lane) throw Error('Unexpected lane mapping.');
}

function verifyFile(name, bytes) {
  if (createHash('sha256').update(bytes).digest('hex') !== pins[name]) {
    throw Error('Transport changed; review before use.');
  }
}

function inspect(lane) {
  function load(name) {
    const file = path.join(root, name);
    if (realpathSync.native(file).toLowerCase() !== file.toLowerCase()) throw Error('Unexpected link path.');
    return readFileSync(file);
  }
  for (const name of Object.keys(pins)) verifyFile(name, load(name));
  const raw = load('lane-state/' + lane + '.json').toString('utf8').replace(/^\uFEFF/, '');
  checkState(JSON.parse(raw), lane);
}

function parse(lane, result) {
  if (result.error || result.status !== 0 || result.stderr.trim()) throw Error('PowerShell failed or warned. Stop; do not retry.');
  const lines = result.stdout.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const headers = lines.filter(s => s.startsWith('== '));
  const parts = lines[0]?.match(/^job (\d{8}-\d{6}-lane-status-([\d-]+)) exit=0$/);
  if (!parts || parts[2] !== lane || lines.filter(s => /^job .*exit=/.test(s)).length !== 1 ||
      headers.join('|') !== '== executor|== run.jsonl|== git log -5|== RAM' || lines[1] !== headers[0] ||
      lines.some(s => /^(?:err(?:or)?\b|fatal:|warning:|stderr tail:)|permission denied|access (?:is )?denied|unauthorizedaccess|securityexception/i.test(s))) {
    throw Error('Unconfirmed or failed status. Inspect the link locally; do not retry.');
  }
  // Old run output is free-form, not a trusted status source.
  const alive = lines[2]?.match(/^ALIVE=(True|False) \(wrapper (True|False), claude (True|False)\)\s+exit-file:/);
  const git = lines.slice(lines.indexOf(headers[2]) + 1, lines.indexOf(headers[3]));
  const dirty = git.pop()?.match(/^dirty files: (\d+)$/);
  const commits = git.map(s => s.match(/^([0-9a-f]{7,40}) \d{4}-\d{2}-\d{2} /)?.[1]);
  const ram = lines.at(-1)?.match(/^RAM free (\d+[.,]\d+) of (\d+[.,]\d+) GB$/);
  if (!alive || lines.slice(2, lines.indexOf(headers[1])).filter(s => s.startsWith('ALIVE=')).length !== 1 ||
      !dirty || !commits.length || commits.length > 5 || commits.some(c => !c) ||
      !ram || lines.at(-2) !== headers[3]) throw Error('Incomplete status; no dispatch.');
  return { job: parts[1], lane, legacyAlive: alive[1] === 'True', codex: 'not measured',
    tip: commits[0], reportedDirty: Number(dirty[1]), freeGB: Number(ram[1].replace(',', '.')) };
}

function status(lane) {
  if (process.platform !== 'win32') throw Error('Windows coordinator only.');
  const dir = path.join(root, 'lane-state');
  if (realpathSync.native(dir).toLowerCase() !== dir.toLowerCase()) throw Error('Unexpected lock path.');
  const lock = path.join(dir, lane + '.codex-status.lock');
  // lane.ps1 uses second-resolution job IDs. Never race another check for this lane.
  writeFileSync(lock, String(process.pid), { flag: 'wx' });
  try {
    inspect(lane);
    return parse(lane, spawnSync(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
      '-File', path.join(root, 'lane.ps1'), 'status', '-Lane', lane,
    ], { cwd: root, shell: false, windowsHide: true, encoding: 'utf8', timeout: 315000 }));
  } finally {
    unlinkSync(lock);
  }
}

function selfTest() {
  const lane = validateLane(['626']);
  assert.equal(validateLane(['612-04']), '612-04');
  for (const args of [[], ['501'], ['501-02'], ['0626'], ['626', 'fetch'], ['626;stop'], ['../626']]) {
    assert.throws(() => validateLane(args));
  }
  const state = { lane, repo: '<REPO>', worktree: '<LANE_WORKTREE_PARENT>\\acp-lane-626' };
  checkState(state, lane);
  for (const field of Object.keys(state)) assert.throws(() => checkState({ ...state, [field]: 'other' }, lane));
  for (const name of Object.keys(pins)) assert.throws(() => verifyFile(name, 'changed'));
  const stdout = [
    'job 20261212-101010-lane-status-626 exit=0', '== executor',
    'ALIVE=False (wrapper False, claude False)  exit-file: 0', '== run.jsonl',
    'ALIVE=True', 'dirty files: 99', '== git log -5', 'abcd12345 2026-12-12 11:15:00 +0300 test',
    'dirty files: 0', '== RAM', 'RAM free 6,64 of 15,94 GB',
  ].join('\r\n');
  const ok = { status: 0, stdout, stderr: '' };
  assert.deepEqual(parse(lane, ok), { job: '20261212-101010-lane-status-626', lane,
    legacyAlive: false, codex: 'not measured', tip: 'abcd12345', reportedDirty: 0, freeGB: 6.64 });
  for (const change of [{ status: 1 }, { stderr: 'warning' }, { error: Error('timeout') },
    ...['exit=running', 'exit=1', 'exit=timeout'].map(s => ({ stdout: stdout.replace('exit=0', s) })),
    { stdout: stdout.replace('626', '624') }, { stdout: stdout.replace('== RAM', '') },
    { stdout: stdout.replace('== RAM', '== RAM\n== RAM') }, { stdout: stdout.replace('abcd12345', 'ERR') },
    { stdout: stdout.replace('dirty files: 0', 'warning: Permission denied\ndirty files: 0') },
    { stdout: stdout + '\n' + stdout }]) assert.throws(() => parse(lane, { ...ok, ...change }));
  console.log('secondpc-status self-test: PASS');
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--self-test') selfTest();
else {
  try {
    console.log(JSON.stringify(status(validateLane(args))));
  } catch (error) {
    // Don't print raw command output, state, or an exception containing a JSON fragment.
    console.error('Second PC status stopped:', error.code || (error instanceof SyntaxError ? 'invalid state' : error.message));
    process.exitCode = 1;
  }
}
