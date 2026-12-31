// node --test scripts/framework/helper-load.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { atOnce, callsOf, codexIds, helpers, lineOf, openPlans, working } from './helper-load.mjs';

const NOW = Date.now(); const at = (m) => new Date(NOW - m * 60000).toISOString();
const say = (m, id) => JSON.stringify({ type: 'assistant', timestamp: at(m), message: { id, model: 'claude-x' } });
const count = (m) => `{"timestamp":"${at(m)}","type":"event_msg","payload":{"type":"token_count","info":null}}`;
const head = (chat, name) => JSON.stringify({ timestamp: at(500), type: 'session_meta', payload: { source: { subagent: { thread_spawn: { parent_thread_id: chat, agent_path: `/root/${name}` } } } } });
const put = (file, lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${lines.join('\n')}\n`); };
function home() {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-load-'));
  const c = path.join(h, '.claude/projects/p/chat-aaaaaa/subagents');
  put(path.join(c, 'agent-1.jsonl'), [say(5, 'a'), say(5, 'a'), say(4, 'b'), say(3, 'c')]); fs.writeFileSync(path.join(c, 'agent-1.meta.json'), '{"description":"Build 700-01"}');
  put(path.join(c, 'agent-2.jsonl'), [say(90, 'a'), say(89, 'b'), say(88, 'c')]);
  const x = path.join(h, '.codex/sessions', ...new Date(NOW).toISOString().slice(0, 10).split('-'));
  put(path.join(x, 'r1.jsonl'), [head('lead-111111', 'p700_02__x'), count(6), count(5), count(4)]);
  put(path.join(x, 'r2.jsonl'), [head('lead-222222', 'p701_01__y'), count(6), count(5), count(4), count(3)]);
  put(path.join(x, 'r3.jsonl'), ['{"type":"session_meta","payload":{"source":"vscode"}}', count(3), count(2), count(1)]);
  return h;
}

test('one answer in several records is one call; made-up records are none', () => {
  assert.equal(callsOf([say(5, 'a'), say(5, 'a'), say(4, 'b')].join('\n'), 'claude').length, 2);
  assert.equal(callsOf(JSON.stringify({ type: 'assistant', timestamp: at(1), message: { id: 'z', model: '<synthetic>' } }), 'claude').length, 0);
  assert.equal(callsOf([count(3), count(2)].join('\n'), 'codex').length, 2);
});
test('helpers are counted per parent chat; a chat of its own is no helper; one that stopped 88 minutes ago does not work', () => {
  const list = helpers({ home: home(), since: NOW - 120 * 60e3 });
  assert.equal(list.length, 4);
  assert.deepEqual(working(list, NOW - 20 * 60e3, NOW), { 'claude aaaaaa': ['Build 700-01:3'], 'codex 111111': ['p700_02__x:3'], 'codex 222222': ['p701_01__y:4'] });
  assert.equal(codexIds('{"type":"session_meta","payload":{}}'), null);
});
test('a helper with one or two calls is waiting, not working', () => {
  assert.deepEqual(working([{ who: 'claude', chat: 'chat-aaaaaa', name: 'x', calls: [NOW - 5, NOW - 4] }], NOW - 60e3, NOW), {});
});
test('three places one after another used by seven helpers are three at once, not seven', () => {
  const h = (from, to) => ({ calls: Array.from({ length: to - from }, (_, i) => NOW - 20 * 60e3 + (from + i) * 60e3 + 1) });
  assert.equal(atOnce([h(0, 5), h(0, 5), h(0, 10), h(5, 15), h(5, 15), h(10, 20), h(15, 20), h(15, 20)], NOW - 20 * 60e3, NOW), 3);
  assert.equal(atOnce([], NOW - 20 * 60e3, NOW), 0);
});
test('open plans beside too few helpers raise the alarm; no open plans do not', () => {
  const one = { 'codex 111111': ['x:9'] };
  assert.match(lineOf({ seen: 4, n: 1, by: one, open: 57, min: 3, minutes: 20 }), /ALARM 1 working .* 57 open plans wait/);
  assert.match(lineOf({ seen: 4, n: 1, by: one, open: 1, min: 3, minutes: 20 }), /: ok, 1 working/);
  assert.match(lineOf({ seen: 4, n: 0, by: {}, open: 0, min: 3, minutes: 20 }), /: ok, 0 working/);
});
test('nothing measured and an unknown number of plans are said, never fine', () => {
  assert.match(lineOf({ seen: 0, n: 0, by: {}, open: 57, min: 3, minutes: 20 }), /NOT MEASURED/);
  const u = lineOf({ seen: 4, n: 0, by: {}, open: null, min: 3, minutes: 20 }); assert.match(u, /open plans not given/); assert.doesNotMatch(u, /ok/);
});
test('open plans come from the tracker table with its age; a file without the table is unknown, not zero', () => {
  const text = `Generated ${at(60 * 30)} by x\n\n| Repo | IN TRACK | PLANNED AND CHECKED | DRAFT |\n|---|---:|---:|---:|\n| A | 8 | 31 | 261 |\n| B | 0 | 6 | 8 |\n| List | 245 of 322 rows |  |  |\n\n| C | 1 | 9 | 9 |`;
  const r = openPlans(text, NOW); assert.equal(r.open, 37); assert.equal(Math.round(r.hours), 30); assert.equal(openPlans('Generated x'), null);
});
test('without a plan table the count is still made and the missing number is said', () => {
  const h = home(); const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helper-load.mjs');
  const r = spawnSync(process.execPath, [tool, '--line'], { cwd: h, env: { ...process.env, USERPROFILE: h, HOME: h }, encoding: 'utf8' });
  assert.equal(r.status, 0); assert.match(r.stdout, /^helper load: \d working at the same time .*; open plans not given \(--open N\)$/m);
});
test('the command ends with 1 on an alarm, 0 when enough work, 2 on a wrong option', () => {
  const h = home(); const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helper-load.mjs');
  const run = (...a) => spawnSync(process.execPath, [tool, ...a], { env: { ...process.env, USERPROFILE: h, HOME: h }, encoding: 'utf8' });
  assert.equal(run('--open', '9', '--min', '1', '--minutes', '5').status, 0); assert.equal(run('--open', '9', '--min', '5').status, 1); assert.equal(run('--minutes', 'x').status, 2);
  assert.match(run('--open', '9', '--hours', '2').stdout, /^\d\d:\d\d \d/m);
});

test('acp.71: with joins waiting, few helpers are no reason to start a plan', () => {
  const x = { seen: 1, n: 1, by: {}, open: 40, min: 3, minutes: 20 };
  assert.match(lineOf(x), /ALARM .* Start the first ready plan/);
  assert.match(lineOf({ ...x, joinFirst: true }), /Joins come first/);
  assert.doesNotMatch(lineOf({ ...x, joinFirst: true }), /ALARM|Start the first/);
});
