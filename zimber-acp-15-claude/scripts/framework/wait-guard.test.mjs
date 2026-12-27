// wait-guard, its place in the installer, and wait-cost (acp.66). Light: node builtins and temp folders; never the real settings. Run:
//   node --test --test-concurrency=1 scripts/framework/wait-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { guard, isWait, readStep, REFUSAL } from './wait-guard.mjs';
import { main as cost } from './wait-cost.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'waitguard-'));
const W1 = 'node scripts/framework/wait-run.mjs --file a.exit'; const W2 = 'cd x; until [ -f b.exit ]; do sleep 5; done; tail -1 b.log';

test('isWait: the ways helpers really waited, and what only looks like one', () => {
  for (const c of [W1, W2, 'sleep 60', 'cd x && sleep 20', 'sleep 2m; ls', 'sleep 12; ls; sleep 12', 'bash -c "sleep 90"',
    'node "C:/a project/scripts/framework/wait-run.mjs" --max 170 --file "C:/x y/a.exit"',
    'for i in $(seq 1 17); do [ -f log/done ] && break; sleep 10; done; date', 'for i in $(seq 1 33); do grep -q "^done" e.txt && break; sleep 5; done',
    'while ! grep -q ok x.log\ndo\n  sleep 3\ndone', 'for i in {1..30}; do sleep 1; done', 'until [ -f a ]; do sleep $S; done']) assert.equal(isWait(c), true, c);
  for (const c of [undefined, 'ls', 'sleep 5; tail -2 x.log', '(node a.mjs > a.log 2>&1 &) ; sleep 1; echo started', 'for i in 1 2 3; do curl -s x; sleep 2; done',
    'for f in *.md; do wc -l $f; done', 'grep -n "sleep 60" x.sh', 'grep -n SAME scripts/framework/wait-run.mjs', 'node scripts/framework/wait-run.mjs --self-test',
    "cat > w.sh <<'E'\nuntil [ -f a ]; do sleep 20; done\nE\necho ok", 'git commit -m "docs: no sleep 170 any more"']) assert.equal(isWait(c), false, String(c));
});

/** A session with one helper whose last step holds these Bash calls; the calls before the last are answered. */
function helper(commands, { dir = mk(), answered = commands.length - 1, step = (i) => 'm1' } = {}) {
  const id = 'a0123456789abcdef'; const sub = path.join(dir, 'S', 'subagents'); fs.mkdirSync(sub, { recursive: true });
  const lines = [{ type: 'user', timestamp: '2026-12-27T01:00:00.000Z', message: { content: 'go' } }];
  commands.forEach((c, i) => lines.push({ type: 'assistant', timestamp: `2026-12-27T01:00:0${i + 1}.000Z`, message: { id: step(i), content: [
    { type: 'tool_use', id: `t${i}`, name: c.name ?? 'Bash', input: typeof c === 'string' ? { command: c } : c.input }] } }));
  for (let i = 0; i < answered; i++) lines.push({ type: 'user', timestamp: '2026-12-27T01:02:00.000Z', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'x' }] } });
  const file = path.join(sub, `agent-${id}.jsonl`); fs.writeFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const last = commands.at(-1);
  // The fields of the official PreToolUse example (code.claude.com/docs/en/hooks), with the two a subagent adds.
  const input = { session_id: 'S', transcript_path: path.join(dir, 'S.jsonl'), cwd: dir, permission_mode: 'auto', agent_id: id, agent_type: 'gsd-executor',
    hook_event_name: 'PreToolUse', tool_name: last.name ?? 'Bash', tool_input: typeof last === 'string' ? { command: last, timeout: 180000 } : last.input, tool_use_id: `t${commands.length - 1}` };
  return { dir, file, input };
}

test('the second waiting call of one step is refused, whichever of the two kinds it is and whatever stands between', () => {
  for (const calls of [[W1, W1], [W1, W2], [W2, 'sleep 60'], [W1, 'ls', W1], [W1, W1, W2]]) assert.equal(guard(helper(calls).input), REFUSAL, calls.join(' | '));
  assert.match(REFUSAL, /in your next step wait for all your runs with one call, alone: node scripts\/framework\/wait-run\.mjs --file/);
});

test('silent: one wait, a wait beside other work, waits of two steps, a background wait, no wait, the main session, an unknown step', () => {
  for (const calls of [[W1], [W2], ['ls', W2], [W1, 'ls'], [{ input: { command: W2, run_in_background: true } }, W1], [{ name: 'Read', input: { file_path: 'x' } }, W1]]) {
    assert.equal(guard(helper(calls).input), null, JSON.stringify(calls));
  }
  assert.equal(guard(helper([W1, W1], { step: (i) => `m${i}` }).input), null, 'two steps');
  const h = helper([W1, W1]);
  for (const over of [{ agent_id: undefined }, { agent_id: '../../x' }, { tool_use_id: 'unknown' }, { tool_use_id: undefined }]) assert.equal(guard({ ...h.input, ...over }), null, JSON.stringify(over));
});

test('readStep: the request time, the open call, and only the end of a large file', () => {
  const h = helper([W1, W2]);
  const big = `${JSON.stringify({ type: 'user', timestamp: '2026-12-27T00:00:00.000Z', message: { content: 'x'.repeat(3e6) } })}\n`;
  fs.writeFileSync(h.file, big + fs.readFileSync(h.file, 'utf8'));
  const s = readStep(h.file, (c) => !c.done);
  assert.equal(new Date(s.since).toISOString(), '2026-12-27T01:00:00.000Z'); assert.equal(s.at, 1); assert.deepEqual(s.calls.map((c) => c.done), [true, false]);
});

const run = (input) => spawnSync(process.execPath, [path.join(HERE, 'wait-guard.mjs')], { input, encoding: 'utf8' });

test('the script itself: a deny in the documented form; any fault is silent with exit 0', () => {
  const h = helper([W1, W2]); const r = run(JSON.stringify(h.input));
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REFUSAL } });
  for (const bad of ['', 'not json', 'null', JSON.stringify({ ...h.input, agent_id: 'gone' }), JSON.stringify({ ...h.input, tool_input: null })]) {
    const x = run(bad); assert.equal(x.status, 0, bad); assert.equal(x.stdout, '', bad);
  }
});

test('installer: beside a context guard that is there already only the wait guard is added; status names both; remove takes both', () => {
  const root = mk(); const dir = path.join(root, 'scripts', 'framework'); fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(root, '.git'));
  for (const f of ['install-context-guard.mjs', 'context-guard.mjs', 'wait-guard.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(dir, f));
  const settings = path.join(root, 'settings.json'); const go = (...a) => spawnSync(process.execPath, [path.join(dir, 'install-context-guard.mjs'), '--settings', settings, ...a], { encoding: 'utf8' });
  const arg = (f) => path.join(dir, f).replace(/\\/g, '/'); const json = () => JSON.parse(fs.readFileSync(settings, 'utf8'));
  // What the installer of acp.41 wrote.
  const old = { hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'node', args: [arg('context-guard.mjs')], timeout: 10 }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'mine' }] }] } };
  fs.writeFileSync(settings, JSON.stringify(old));
  assert.match(go('--status').stdout, /context guard: installed: node .*context-guard\.mjs\nwait guard: not installed/);
  const r = go(); assert.equal(r.status, 0); assert.match(r.stdout, /added the wait guard/); assert.doesNotMatch(r.stdout, /added the context guard/);
  assert.deepEqual(json().hooks, { ...old.hooks, PreToolUse: [...old.hooks.PreToolUse, { matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: [arg('wait-guard.mjs')], timeout: 10 }] }] });
  assert.match(go('--status').stdout, /wait guard: installed: node .*wait-guard\.mjs/); assert.match(go().stdout, /already installed/);
  assert.equal(go('--remove').status, 0); assert.deepEqual(json(), { hooks: { PreToolUse: old.hooks.PreToolUse } });
});

test('wait-cost: every reload under its cause, warm waits apart, the window kept, an empty window is no result', () => {
  const dir = mk(); let clock = Date.parse('2026-12-27T00:00:00Z'); let n = 0; const lines = [];
  // One step: its context and what of it was read from the cache, its calls, and the seconds until its results are there.
  const step = (read, wrote, calls, secs) => {
    lines.push({ type: 'assistant', timestamp: new Date(clock + 1000).toISOString(), message: { id: `m${++n}`, usage: { cache_read_input_tokens: read, cache_creation_input_tokens: wrote }, content: calls.map((c) => ({ type: 'tool_use', name: c.name ?? 'Bash', input: c.input ?? { command: c } })) } });
    clock += secs * 1000; lines.push({ type: 'user', timestamp: new Date(clock).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: 'x' }] } });
  };
  step(0, 100000, [W1], 170); step(100000, 1000, [W1, W1], 340); // warm wait, then two waits
  step(0, 102000, ['node long.mjs'], 400); step(0, 103000, [{ name: 'Agent', input: {} }], 400); step(0, 104000, [{ name: 'SubagentHandback', input: {} }], 900);
  step(0, 105000, ['ls'], 5); step(0, 20000, ['ls'], 5); // the last one: compacted
  fs.writeFileSync(path.join(dir, 'agent-a.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const go = (...a) => { const o = []; const e = []; const code = cost([dir, ...a], { out: (t) => o.push(t), err: (t) => e.push(t), now: Date.parse('2026-12-27T12:00:00Z') }); return { code, o: o.join('\n'), e: e.join('\n') }; };
  const { o } = go(); const has = (name, times, lost) => assert.match(o, new RegExp(`${name}\\s+${times}${lost ? `\\s+${lost}` : ''}(\\n|$)`), o);
  has('normal compaction', 1, '0.02'); has('several calls in one step', 1, '0.10'); has('one long call', 1, '0.10'); has('its own helper', 1, '0.10'); has('after its hand-back', 1, '0.10');
  has('all but compaction\\)', 4, '0.41'); has('two or more waits', 1); has('read 0.00 M\\)', 1);
  assert.match(o, /COMPARE: 0\.41 of 0\.5[34] M written tokens lost to expired caches \(76\.6%\)$/);
  assert.match(go('--since', '2026-12-27T00:09:00Z').o, /several calls in one step\s+0 /);
  const none = go('--since', '2026-12-27T11:00Z'); assert.equal(none.code, 1); assert.match(none.e, /no helper steps/); assert.equal(go('--since', 'x').code, 2);
});
