// context-guard and its installer (acp.41). Light: node builtins and temp folders; never the real settings. Run:
//   node --test --test-concurrency=1 scripts/framework/context-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { claim, guard, levelOf, limitsOf, DEFAULTS } from './context-guard.mjs';
import { lastContext, summarize } from './usage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ctxguard-'));
const call = (ctx, id = `m${ctx}`, model = 'claude-opus-5-6') => `${JSON.stringify({ type: 'assistant', message: { id, model, usage: {
  input_tokens: 2, cache_read_input_tokens: ctx - 1002, cache_creation_input_tokens: 1000, output_tokens: 5 } } })}\n`;
const result = (text) => `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: text }] } })}\n`;

/** A session folder with one helper; `at(ctx)` adds a call of that size and asks the guard. */
function helper(dir, { type = 'gsd-executor', limits } = {}) {
  const id = 'a0123456789abcdef';
  fs.mkdirSync(path.join(dir, 'S', 'subagents'), { recursive: true });
  const file = path.join(dir, 'S', 'subagents', `agent-${id}.jsonl`);
  fs.writeFileSync(file, '');
  if (limits !== undefined) { fs.mkdirSync(path.join(dir, '.planning'), { recursive: true }); fs.writeFileSync(path.join(dir, '.planning', 'acp-limits.json'), limits); }
  // The fields of a real PostToolUse input inside a subagent, Claude Code 2.1.354.
  const input = { session_id: 'S', transcript_path: path.join(dir, 'S.jsonl'), cwd: dir, permission_mode: 'auto', agent_id: id, agent_type: type,
    hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_response: {}, tool_use_id: 't', duration_ms: 10 };
  const opts = { state: path.join(dir, 'state'), projectDir: dir };
  return { file, input, opts, at: (ctx, over = {}) => { fs.appendFileSync(file, call(ctx)); return guard({ ...input, ...over }, opts); } };
}

test('tells at the first pass of 300k, then once at every further 40k', async () => {
  const h = helper(mk()); const told = [];
  for (const k of [200, 299, 301, 310, 339, 341, 350, 379, 425, 430, 461]) if (await h.at(k * 1000)) told.push(k);
  assert.deepEqual(told, [301, 341, 425, 461]);
  const h2 = helper(mk());
  const text = await h2.at(313400);
  assert.match(text, /now 313k tokens; the limit for a helper here is 300k/);
  assert.match(text, /hand back only if more than about 40 calls are left and your first code commit is made/);
  assert.match(text, /finish the step you are in, commit, write your card, hand back; take no new reads/);
});

test('silent for the main session, a plan checker, the hand-back call, and a helper with no file', async () => {
  const h = helper(mk());
  assert.equal(await h.at(300000, { agent_id: undefined }), null);
  assert.equal(await h.at(300000, { agent_type: 'gsd-plan-checker' }), null);
  assert.equal(await h.at(300000, { tool_name: 'SubagentHandback' }), null);
  await assert.rejects(h.at(300000, { agent_id: 'anotherone' })); // the script turns every error into silence, see below
  assert.equal(await h.at(300000, { agent_id: '../../x' }), null);
  assert.equal(fs.existsSync(h.opts.state), false, 'no silent case may use up a level');
  assert.ok(await h.at(300000));
});

test('limits come from the project, a wrong value falls back, false switches off', async () => {
  assert.deepEqual(limitsOf([mk()]), DEFAULTS);
  const own = helper(mk(), { limits: '{"contextGuard":{"first":50000,"step":-1,"quiet":[]}}', type: 'gsd-plan-checker' });
  assert.deepEqual(limitsOf([own.opts.projectDir]), { first: 50000, step: 40000, quiet: [] });
  assert.match(await own.at(60000), /helper here is 50k/);
  assert.equal(await helper(mk(), { limits: '{"contextGuard":false}' }).at(300000), null);
  assert.deepEqual(limitsOf([helper(mk(), { limits: '{broken' }).opts.projectDir]), DEFAULTS);
  assert.equal(levelOf(299999, DEFAULTS), 0); assert.equal(levelOf(300000, DEFAULTS), 1); assert.equal(levelOf(340000, DEFAULTS), 2);
});

test('a compacted helper is told again; two hooks at once tell once', async () => {
  const h = helper(mk());
  assert.ok(await h.at(350000));
  assert.equal(await h.at(60000), null);
  assert.ok(await h.at(305000));
  const file = path.join(mk(), 'x.txt'); let wins = 0;
  // The other hook appended between our first read and our own line: ours is second, so it stays silent.
  const real = fs.appendFileSync;
  fs.appendFileSync = (f, d) => { if (f === file) real(f, '1 300001 other\n'); return real(f, d); };
  try { if (claim(file, 1, 300002, 'mine')) wins++; } finally { fs.appendFileSync = real; }
  assert.equal(wins, 0);
});

test('lastContext reads the end only, past a large result, and agrees with summarize', () => {
  const f = path.join(mk(), 't.jsonl');
  fs.writeFileSync(f, call(90000) + call(120000) + result('x'.repeat(900000)));
  assert.equal(lastContext(f), 120000);
  assert.equal(lastContext(f), summarize(f).lastContext);
  assert.equal(lastContext(f, { first: 1000, cap: 4000 }), null);
  fs.appendFileSync(f, `${result('"cache_read_input_tokens"')}${call(0, 's', '<synthetic>')}{"type":"assistant","message":{"usage":{"cache_read_input_tokens":7`);
  assert.equal(lastContext(f), 120000);
});

const run = (input, dir) => spawnSync(process.execPath, [path.join(HERE, 'context-guard.mjs')], { input, encoding: 'utf8',
  env: { ...process.env, CLAUDE_PROJECT_DIR: dir, TEMP: dir, TMP: dir, TMPDIR: dir } });

test('the script itself: JSON for the model once, then nothing; any fault is silent with exit 0', () => {
  const dir = mk(); const h = helper(dir); fs.writeFileSync(h.file, call(370000));
  const one = run(JSON.stringify(h.input), dir);
  assert.equal(one.status, 0);
  const out = JSON.parse(one.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PostToolUse'); assert.match(out.additionalContext, /370k/);
  for (const bad of [JSON.stringify(h.input), '', 'not json', 'null', JSON.stringify({ ...h.input, agent_id: 'gone' })]) {
    const r = run(bad, dir); assert.equal(r.status, 0); assert.equal(r.stdout, '');
  }
});

/** The installer copied into a main checkout (.git is a folder) or a linked worktree (.git is a file). */
function checkout(linked = false) {
  const root = mk(); const dir = path.join(root, 'scripts', 'framework'); fs.mkdirSync(dir, { recursive: true });
  for (const f of ['install-context-guard.mjs', 'context-guard.mjs', 'wait-guard.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(dir, f));
  if (linked) fs.writeFileSync(path.join(root, '.git'), 'gitdir: x'); else fs.mkdirSync(path.join(root, '.git'));
  const settings = path.join(root, 'settings.json');
  return { root, settings, go: (...a) => spawnSync(process.execPath, [path.join(dir, 'install-context-guard.mjs'), '--settings', settings, ...a], { encoding: 'utf8' }),
    json: () => JSON.parse(fs.readFileSync(settings, 'utf8')), backups: () => fs.readdirSync(root).filter((f) => f.includes('.bak-')) };
}

test('installer: merges, keeps a backup, is safe to repeat, and removes only its own hook', () => {
  const c = checkout(); const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] };
  const before = { model: 'x', hooks: { Stop: [{ hooks: [] }], PostToolUse: [other] } };
  fs.writeFileSync(c.settings, JSON.stringify(before));
  assert.match(c.go('--status').stdout, /not installed/);
  assert.equal(c.go().status, 0);
  const after = c.json();
  assert.deepEqual(after.hooks.PostToolUse[0], other); assert.deepEqual(after.hooks.Stop, before.hooks.Stop); assert.equal(after.model, 'x');
  assert.deepEqual(after.hooks.PostToolUse[1].hooks[0].args, [path.join(c.root, 'scripts/framework/context-guard.mjs').replace(/\\/g, '/')]);
  assert.equal(c.backups().length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(c.root, c.backups()[0]), 'utf8')), before);
  assert.match(c.go().stdout, /already installed/); assert.equal(c.backups().length, 1);
  assert.match(c.go('--status').stdout, /^context guard: installed: node .*context-guard\.mjs/);
  assert.equal(c.go('--remove').status, 0);
  assert.deepEqual(c.json(), before);
  assert.match(c.go('--remove').stdout, /nothing changed/);
});

test('installer: a missing file is made and emptied again; broken or strange settings and a linked worktree are refused unchanged', () => {
  const c = checkout();
  assert.equal(c.go().status, 0); assert.equal(c.json().hooks.PostToolUse.length, 1);
  assert.equal(c.go('--remove').status, 0); assert.deepEqual(c.json(), {});
  for (const raw of ['{ "a": 1, }', '[]', 'null', '{"hooks":[]}', '{"hooks":{"PostToolUse":{}}}', '{"hooks":{"PostToolUse":[{"command":"x"}]}}']) {
    fs.writeFileSync(c.settings, raw);
    const r = c.go(); assert.equal(r.status, 1, raw); assert.match(r.stderr, /nothing changed/i); assert.equal(fs.readFileSync(c.settings, 'utf8'), raw);
  }
  const l = checkout(true); fs.writeFileSync(l.settings, '{}');
  assert.match(l.go().stderr, /linked worktree/); assert.equal(fs.readFileSync(l.settings, 'utf8'), '{}');
  assert.equal(c.go('--odd').status, 2);
});
