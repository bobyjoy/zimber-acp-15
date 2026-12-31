// node --test scripts/framework/wake-steps.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ALARM, judge, lineOf, ownTranscript, tail, wakesOf } from './wake-steps.mjs';

const T0 = Date.now() - 3600e3; let n = 0;
const at = (m) => new Date(T0 + m * 60000).toISOString();
const wake = (m, kind = 'task-notification') => JSON.stringify({ type: 'user', origin: { kind }, timestamp: at(m), message: { role: 'user', content: 'x' } });
const result = (m) => JSON.stringify({ type: 'user', timestamp: at(m), message: { content: [{ type: 'tool_result' }] } });
const step = (m, over = {}) => JSON.stringify({ type: 'assistant', timestamp: at(m), message: { id: over.id ?? `m${n += 1}`, usage: 'usage' in over ? over.usage : { input_tokens: 10, cache_read_input_tokens: 100000, cache_creation_input_tokens: 990 } }, ...(over.side ? { isSidechain: true } : {}) });
const steps = (m, k) => Array.from({ length: k }, () => step(m));

test('a wake counts its steps and input; tool results start no wake, one answer in several records is one step', () => {
  const w = wakesOf([wake(0), step(1, { id: 'a' }), step(1, { id: 'a' }), result(1), step(2, { id: 'b' }), step(2, { side: true }), wake(5), step(6)]);
  assert.deepEqual(w.map((x) => [x.kind, x.steps, x.input]), [['auto', 2, 202000], ['auto', 1, 101000]]);
});
test('a turn the owner started is counted apart and raises no alarm', () => {
  const r = judge(wakesOf([wake(0, 'human'), ...steps(1, ALARM + 20), wake(9), ...steps(10, 3), wake(12), ...steps(13, 1)]), T0);
  assert.equal(r.owner.length, 1); assert.equal(r.steps, 3); assert.deepEqual(r.why, []); assert.match(lineOf(r, 6), /^wake steps: ok, 2 wakes/);
});
test('one long wake and a high median each raise the alarm', () => {
  const one = judge(wakesOf([wake(0), ...steps(1, 3), wake(2), ...steps(3, ALARM + 1), wake(4), ...steps(5, 3), wake(6), ...steps(7, 3)]), T0);
  assert.equal(one.why.length, 1); assert.match(one.why[0], /1 wake\(s\) over 15 steps, the longest 16/);
  const mid = judge(wakesOf([wake(0), ...steps(1, 10), wake(2), ...steps(3, 12), wake(4), ...steps(5, 1)]), T0);
  assert.match(lineOf(mid, 6), /ALARM median 11 steps/);
});
test('the turn that still runs counts for the alarm, not for the median', () => {
  const r = judge(wakesOf([wake(0), ...steps(1, 4), wake(2), ...steps(3, ALARM + 5)]), T0);
  assert.equal(r.steps, 4); assert.equal(r.over.length, 1);
});
test('acp.71: a coordinator context over the limit is an alarm, whatever the steps', () => {
  const at = (tokens) => judge(wakesOf([wake(0), step(1, { usage: { input_tokens: 10, cache_read_input_tokens: tokens } })]), T0);
  assert.match(lineOf(at(179000), 6), /ALARM context 179k tokens, at most about 100k: write the card/);
  assert.match(lineOf(at(110000), 6), /wake steps: ok/);
});

test('unknown usage and an empty window are said, never passed as fine', () => {
  assert.match(lineOf(judge(wakesOf([wake(0), step(1, { usage: undefined })]), T0), 6), /ALARM 1 step\(s\) with unknown usage/);
  assert.match(lineOf(judge([], T0), 6), /NOT MEASURED/);
  assert.equal(judge(wakesOf([wake(0), step(1, { id: 'late', usage: undefined }), step(1, { id: 'late' })]), T0).unknown, 0);
});
test('only the end of a large log is read, from a whole line on, and the command says so', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-steps-')); const id = 'sess-1';
  try {
    const proj = path.join(dir, '.claude', 'projects', 'p'); fs.mkdirSync(proj, { recursive: true }); const f = path.join(proj, `${id}.jsonl`);
    fs.writeFileSync(f, [`{"pad":"${'é'.repeat(1200000)}"}`, wake(0), ...steps(1, 2), ''].join('\n'));
    const t = tail(f, 1024 * 1024); assert.equal(t.cut, true); assert.equal(wakesOf(t.lines)[0].steps, 2);
    assert.equal(ownTranscript({ CLAUDE_CODE_SESSION_ID: id }, dir), f); assert.equal(ownTranscript({}, dir), null);
    const tool = fileURLToPath(new URL('./wake-steps.mjs', import.meta.url));
    const run = (...a) => spawnSync(process.execPath, [tool, ...a], { encoding: 'utf8' });
    const ok = run(f, '--mb', '1', '--line'); assert.equal(ok.status, 0); assert.match(ok.stdout, /ok, 1 wakes.*only the last 1 MB read/);
    assert.equal(run(path.join(dir, 'none.jsonl')).status, 2); assert.equal(run(f, '--hours', 'x').status, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
