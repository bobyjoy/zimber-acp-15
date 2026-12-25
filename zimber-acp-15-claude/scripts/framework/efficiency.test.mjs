// efficiency.mjs tests. Light: node builtins, temp dirs, invented transcripts only. Run:
//   node --test scripts/framework/efficiency.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, METRICS, MEASURE, audit, comparable, looksAtRun, findings, judge, lintLessons, measure, queueIdle, readTranscript, roleOf, handoffs, handoffLine, testRows, wasteTrend, checkReports, checkReds } from './efficiency.mjs';

const T0 = Date.parse('2030-01-01T00:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
const call = (id, min, read, write, content = [], model = 'claude-opus-x') => ({ type: 'assistant', timestamp: at(min), message: { id, model, content, usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 0 } } });
const waitUse = (id) => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'node scripts/framework/wait-run.mjs --file x' } });
const result = (min) => ({ type: 'user', timestamp: at(min), message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }] } });
const say = (min) => ({ type: 'user', timestamp: at(min), message: { content: 'go on' } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eff-'));
function write(dir, name, rows, meta) {
  fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n')); if (meta) fs.writeFileSync(path.join(dir, `${name}.meta.json`), JSON.stringify(meta)); return f;
}

test('a re-read names its cause: several waits, a pause, a model change; a compaction is not one', async () => {
  const d = tmp();
  const one = async (rows) => (await readTranscript(write(d, `t${Math.random()}`, rows, { description: 'Build x' }), T0, DEFAULTS)).cold.map((c) => c.cause);
  assert.deepEqual(await one([call('m1', 0, 0, 100000, [waitUse('a'), waitUse('b')]), result(6), call('m2', 6, 0, 120000)]), ['2 waits in one step']);
  assert.deepEqual(await one([call('m1', 0, 0, 100000, [waitUse('a')]), result(3), call('m2', 3, 100000, 500)]), []);
  assert.deepEqual(await one([call('m1', 0, 0, 100000), say(30), call('m2', 30, 0, 120000)]), ['continued after a pause']);
  assert.deepEqual(await one([call('m1', 0, 0, 100000), result(1), call('m2', 1, 0, 120000, [], 'claude-sonnet-x')]), ['the model was changed']);
  assert.deepEqual(await one([call('m1', 0, 0, 100000), { isCompactSummary: true, type: 'user', timestamp: at(1), message: { content: 's' } }, call('m2', 1, 0, 120000)]), []);
  fs.rmSync(d, { recursive: true });
});

// Measured: every call above the size limit counted whole as waste, 39% shown where about 9% was lost.
test('waste counts a call once: a cold re-read, a look at a run or a wake of one step; the size of a helper is no waste', async () => {
  const d = tmp(); const cfg = { ...DEFAULTS, helperPeak: 50000 };
  // all three calls are above the size limit; the second is a cold re-read, the third follows a step that only looked at a run
  const helper = await readTranscript(write(d, 'h', [call('m1', 0, 0, 60000), result(30), call('m2', 30, 0, 120000, [waitUse('a')]), result(32), call('m3', 32, 120000, 0), result(33), call('m4', 33, 120000, 0)], { description: 'Build x' }), T0, cfg);
  assert.equal(helper.cold.length, 1); assert.equal(helper.over.toFixed(6), helper.usd.toFixed(6));
  assert.equal(helper.waste.toFixed(6), (helper.cold[0].usd + 120000 * 0.2 / 1e6).toFixed(6));
  // main session: a wake of one step that is also cold, then a turn of two steps with one cold re-read
  const main = await readTranscript(write(d, 'm', [say(0), call('m1', 0, 0, 100000), say(30), call('m2', 30, 0, 120000), result(31), call('m3', 31, 120000, 100), say(60), call('m4', 60, 0, 130000)]), T0, cfg);
  const idle = main.turns.filter((t) => t.steps === 1).reduce((a, t) => a + t.usd, 0);
  const cold = main.cold.reduce((a, c) => a + c.usd, 0);
  assert.equal(main.turns.length, 3); assert.equal(main.waste.toFixed(6), (idle + main.cold[0].usd).toFixed(6));
  for (const list of [[helper], [main], [helper, main]]) {
    const m = measure(list, []); const total = list.reduce((a, r) => a + r.usd, 0);
    assert.ok(m.wasteShare <= 1);
    if (list.includes(main)) assert.ok(m.wasteShare * total < idle + cold + (list.includes(helper) ? helper.waste : 0), 'a call with two causes counts once');
  }
  fs.rmSync(d, { recursive: true });
});

test('hand-offs: who handed back, what the first written line cost, and the cost of a later call by end size', async () => {
  const d = tmp(); const edit = { type: 'tool_use', id: 'e', name: 'Edit', input: {} };
  const report = { type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message: 'FRESH-NEEDED: two tasks left' } };
  const rows = (end, last) => Array.from({ length: 12 }, (_, i) => call(`m${i}`, i, i === 11 ? end : 100000, 0, i === 2 ? [edit] : i === 11 ? last : []));
  const one = async (name, list) => readTranscript(write(d, name, list, { description: 'Build x' }), T0, DEFAULTS);
  const a = await one('a', rows(320000, [report])); const b = await one('b', rows(120000, [{ type: 'text', text: 'done; no FRESH-NEEDED here' }]));
  const early = await one('c', [call('m1', 0, 100000, 0, [{ type: 'text', text: '**FRESH-NEEDED** before a line' }])]);
  assert.deepEqual([a.fresh, b.fresh, early.fresh], [true, false, true]);
  const x = handoffs([a, b, early]);
  assert.deepEqual([x.fresh, x.helpers, x.measured, x.firstCtx], [2, 3, 2, 100000]);
  assert.equal(x.firstUsd.toFixed(6), (3 * 100000 * 0.2 / 1e6).toFixed(6));
  assert.deepEqual(x.bands.map((v) => [v.from, v.to, v.n, v.fresh]), [[100, 150, 1, 0], [300, null, 1, 1]]);
  assert.equal(x.bands[0].usdPerCall.toFixed(6), ((8 * 100000 + 120000) * 0.2 / 1e6 / 9).toFixed(6));
  assert.match(handoffLine(x), /^HANDOFFS 2 of 3 helpers handed back FRESH-NEEDED; until the first written line 0\.06 USD and 100k \(middle of 2\)/);
  assert.match(handoffLine(handoffs([])), /^HANDOFFS 0 of 0 .*no helper with a written line to measure$/);
  fs.rmSync(d, { recursive: true });
});

test('a look at a run: waits, sleeps and exit files; a step that reads or writes a file, or starts something, is none', () => {
  const bash = (command) => ({ name: 'Bash', input: { command } });
  for (const c of ['node "C:/x/scripts/framework/wait-run.mjs" --file a.exit 2>/dev/null | tail -1', 'sleep 120; cat a.log.exit 2>/dev/null', 'cd /c/x; until [ -f a.exit ]; do sleep 5; done; grep -E "Tests |not ok" a.log | cut -c1-90', 'node scripts/codex-acp/light-run.mjs --status'])
    assert.equal(looksAtRun([bash(c)]), true, c);
  for (const c of ['cat a.log', 'git commit -qm x -- a.ts; cat a.exit', 'cat a.exit; sed -n 1,40p src/a.ts', 'node --test a.test.mjs > a.log; echo $? > a.exit', 'cat > a.txt <<E\nx\nE'])
    assert.equal(looksAtRun([bash(c)]), false, c);
  assert.equal(looksAtRun([bash('cat a.exit'), { name: 'Edit', input: {} }]), false); assert.equal(looksAtRun([]), false);
});

test('values of an older way of counting are never compared with the new one', () => {
  const metrics = { wasteShare: 0.39, coldRereadShare: 0.06 };
  assert.deepEqual(comparable({ metrics }).metrics, { coldRereadShare: 0.06 });
  assert.deepEqual(comparable({ metrics, measure: MEASURE }).metrics, metrics);
  const lesson = { metric: 'wasteShare', since: at(0), before: 0.4, target: 0.15 };
  assert.match(judge(lesson, [], DEFAULTS), /^OLD MEASURE/); assert.equal(judge({ ...lesson, measure: MEASURE.wasteShare }, [], DEFAULTS), 'NOT MEASURED YET');
  const m = Object.fromEntries(Object.keys(METRICS).map((k) => [k, null]));
  assert.deepEqual(findings({ ...m, oversizeShare: 0.4 }, [], [], { ...DEFAULTS, limits: { oversizeShare: 0.05 } }), [], 'a note raises no finding');
});

test('the waste trend shows the last five recorded audits that have it; an old row without it changes nothing', () => {
  const h = (...v) => v.map((x) => ({ metrics: x === null ? {} : { wasteShare: x } }));
  assert.equal(wasteTrend(h(0.9, 0.31, 0.28, null, 0.3, 0.29, 0.27), 0.25), 'wasteShare trend: 31% 28% 30% 29% 27% now 25%');
  assert.equal(wasteTrend(h(null, null), 0.25), ''); assert.equal(wasteTrend([], 0.25), ''); assert.equal(wasteTrend(h(0.3), null), '');
  const m = Object.fromEntries(Object.keys(METRICS).map((k) => [k, null]));
  assert.deepEqual(findings({ ...m, wasteShare: 0.5 }, [], h(null, null, null), DEFAULTS), []);
});

test('a call split over several records counts once', async () => {
  const d = tmp(); const r = await readTranscript(write(d, 'x', [call('m1', 0, 1e6, 0), call('m1', 0, 1e6, 0)]), T0, DEFAULTS);
  assert.equal(r.steps, 1); assert.equal(r.usd.toFixed(2), '0.20'); fs.rmSync(d, { recursive: true });
});

test('roles come from settings, not from task names', () => {
  assert.equal(roleOf('gsd-planner', 'Anything', DEFAULTS.roles), 'planning');
  assert.equal(roleOf('gsd-executor', 'Check and build the plan', DEFAULTS.roles), 'building');
  assert.equal(roleOf('gsd-verifier', 'Look at it', DEFAULTS.roles), 'review');
  assert.equal(roleOf('general-purpose', 'Build the plan', DEFAULTS.roles), 'building');
  assert.equal(roleOf('general-purpose', 'Check the plan', DEFAULTS.roles), 'planning');
  assert.equal(roleOf('painter', 'Sky', [['art', 'painter']]), 'art');
});

test('test rows: the same row at another commit is a repeat; short rows give the wait', () => {
  const d = tmp(); const row = (label, q, c, e) => fs.writeFileSync(path.join(d, `${label}.gate.json`), JSON.stringify({ label, queuedAt: at(q), childAt: c === null ? null : at(c), endedAt: at(e) }));
  row('suite-abcdef1234', 0, 0, 10); row('suite-1234abcdef', 10, 10, 20); row('quick', 0, 30, 31); row('refused', 0, null, 5);
  const m = measure([], testRows(d, T0)); assert.equal(m.repeatedTestShare.toFixed(2), '0.48'); assert.equal(m.shortTestWait, 30);
  const w = tmp(); // three walks of 10 minutes: only the second look at the same list is a repeat, never one that names no list
  for (const [id, list] of [['a', 'video'], ['b', 'video'], ['c', 'site'], ['d', undefined], ['e', undefined]]) {
    fs.writeFileSync(path.join(w, `${id}-gate.gate.json`), JSON.stringify({ label: `9702-walk-abcdef123${id}-1234567${id}`, parent: id, queuedAt: at(0), childAt: at(0), endedAt: at(10) }));
    fs.writeFileSync(path.join(w, `${id}.json`), JSON.stringify({ id, list }));
  }
  assert.equal(measure([], testRows(w, T0)).repeatedTestShare.toFixed(2), '0.20'); fs.rmSync(w, { recursive: true });
  // A row still running counts for the idle queue only, while its monitor lives.
  const open = (label, pid) => fs.writeFileSync(path.join(d, `${label}.gate.running.json`), JSON.stringify({ label, queuedAt: at(31), childAt: at(36), monitorPid: pid }));
  open('now', process.pid); open('dead', 2 ** 30);
  const live = testRows(d, T0); assert.deepEqual(live.filter((x) => x.began).map((x) => [x.label, x.run, x.wait]), [['now', null, 5]]);
  assert.equal(measure([], live).repeatedTestShare, m.repeatedTestShare);
  live.find((x) => x.began).end = T0 + 90 * 60000; assert.equal(queueIdle(live, T0).idle, 15); // 20 to 30 and 31 to 36, not the run after
  // Dropped yesterday, its program number belongs to another program now: only a ticket in the queue folder says that it still waits.
  const queue = path.join(d, 'queue'); fs.mkdirSync(queue); fs.writeFileSync(path.join(queue, 't-1'), 'x');
  for (const [label, ticket] of [['waits', 't-1'], ['dropped', 't-2']]) fs.writeFileSync(path.join(d, `${label}.gate.running.json`), JSON.stringify({ label, ticket, queuedAt: at(31), supervisorPid: process.pid }));
  assert.deepEqual(testRows(d, T0, undefined, queue).filter((x) => ['waits', 'dropped'].includes(x.label)).map((x) => x.label), ['waits']);
  assert.deepEqual(testRows(null, T0), []); fs.rmSync(d, { recursive: true });
});

test('idle queue: time nothing ran while work waited, short handovers left out, and the finding says who waited and why', () => {
  const m = (n) => T0 + n * 60000;
  const rows = [
    { label: 'a', run: 10, wait: 0, end: m(10) }, // 0 to 10 runs
    { label: 'big', run: 10, wait: 20, end: m(40), why: 'needs 4 GiB more' }, // waits 10 to 30
    { label: 'gone', run: null, wait: 5, end: m(20) }, // waited and never ran
    { label: 'next', run: 5, wait: 11, end: m(46) }, // 40 to 41 is a handover
    { label: 'old', run: 5, wait: 5, end: m(-10) }, // before the window
  ];
  assert.deepEqual(queueIdle(rows, T0), { idle: 20, busy: 46, worst: { from: m(10), to: m(30), waiters: [rows[1], rows[2]] } });
  const got = measure([], rows, T0); assert.equal(got.idleQueueShare.toFixed(3), '0.435');
  assert.equal(measure([], [], T0).idleQueueShare, null);
  const cfg = { ...DEFAULTS, limits: { idleQueueShare: 0.02 } };
  assert.match(findings(got, [], [], cfg, rows, T0).join('\n'), /idleQueueShare 43\.5%[^]*longest 20 min, 2 waited: big \(needs 4 GiB more\); gone/);
});
test('findings: a set limit, the own usual value, and a helper far above its role', () => {
  const m = Object.fromEntries(Object.keys(METRICS).map((k) => [k, null])); const hist = [1, 1, 1].map(() => ({ metrics: { idleWakeShare: 0.02 } }));
  const h = (name, usd) => ({ name, usd, helper: true, role: 'building', peak: 1, cold: [] });
  const out = findings({ ...m, planningShare: 0.5, idleWakeShare: 0.05 }, [h('a', 1), h('b', 1), h('c', 1), h('d', 1), h('big', 9)], hist, { ...DEFAULTS, limits: { planningShare: 0.4 } });
  assert.equal(out.length, 3); assert.match(out[0], /over its limit/); assert.match(out[1], /unusual/); assert.match(out[2], /"big"/);
  assert.equal(findings({ ...m, idleWakeShare: 0.05 }, [], hist.slice(1), DEFAULTS).length, 0);
});

test('a lesson is judged by later audits only', () => {
  const l = { metric: 'planningShare', before: 0.6, target: 0.4, since: at(0) }; const h = (...v) => v.map((x, i) => ({ from: at(i), metrics: { planningShare: x } }));
  assert.equal(judge(l, [{ from: at(-5), metrics: { planningShare: 0.1 } }], DEFAULTS), 'NOT MEASURED YET');
  assert.equal(judge(l, h(0.3), DEFAULTS), 'WATCHING'); assert.equal(judge(l, h(0.3, 0.35), DEFAULTS), 'WORKS');
  assert.equal(judge(l, h(0.3, 0.35, 0.7), DEFAULTS), 'CAME BACK'); assert.equal(judge(l, h(0.6, 0.58, 0.61), DEFAULTS), 'CHANGE THE FIX');
  assert.equal(judge(l, h(0.5, 0.45, 0.44), DEFAULTS), 'WATCHING'); assert.equal(judge({ ...l, retired: 'why' }, h(0.9), DEFAULTS), 'RETIRED');
});

test('the lint refuses a principle tied to one task', () => {
  const ok = { id: 'a', principle: 'Send one wait per step.', cause: 'c', layer: 'guard', where: 'w', since: at(0), metric: 'planningShare', before: 1, target: 0 };
  assert.deepEqual(lintLessons([ok]), []);
  for (const p of ['Do as in 120-02.', 'Since 2030-01-01 wait.', 'As in commit 0a1b2c3d4e.', 'It cost 5 USD.', 'See C:/x.']) assert.equal(lintLessons([{ ...ok, principle: p }]).length >= 1, true, p);
  assert.equal(lintLessons([ok, ok]).length, 1); assert.equal(lintLessons([{ ...ok, metric: 'mood' }]).length, 1);
});

test('the audit runs on another project with no settings, records once, and the shipped lessons pass', async () => {
  const home = tmp(); const root = path.join(home, 'my app'); fs.mkdirSync(root);
  write(path.join(home, '.claude/projects', path.resolve(root).replace(/[^A-Za-z0-9]/g, '-')), 'main', [say(0), call('m1', 0, 1000, 60000)]);
  const file = path.join(home, '.claude/projects', path.resolve(root).replace(/[^A-Za-z0-9]/g, '-'), 'main.jsonl'); fs.utimesSync(file, T0 / 1000 + 60, T0 / 1000 + 60);
  const r = await audit({ root, home, since: T0, record: true }); assert.equal(r.helpers, 0); assert.equal(r.metrics.coordinationShare, 1);
  assert.equal(fs.readFileSync(path.join(root, DEFAULTS.history), 'utf8').trim().split('\n').length, 1); fs.rmSync(home, { recursive: true });
  const f = fileURLToPath(new URL('../../.planning/LESSONS.json', import.meta.url)); if (fs.existsSync(f)) assert.deepEqual(lintLessons(JSON.parse(fs.readFileSync(f, 'utf8')).lessons), []);
});

test('storedCopyShare counts each failed test of a merge check once, and only reports newer than the audit start', () => {
  const root = tmp(); const dir = path.join(root, '.checks/run-1'); fs.mkdirSync(dir, { recursive: true });
  const test1 = (title, message) => ({ title, status: message ? 'failed' : 'passed', failureMessages: message ? [message] : [] });
  const report = JSON.stringify({ testResults: [{ name: 'C:\\t\\a.test.ts', assertionResults: [test1('ok'), test1('hash', "AssertionError: expected '36727664ea817938ad13…' to be 'e11964522eeca77dd392…'"),
    test1('sizes', 'expected [ 1652, 1758 ] to deeply equal [ 1652, 1638 ]'), test1('count', 'expected 57 to be 56 // Object.is'), test1('real', 'expected null not to be null')] }] });
  for (const f of ['g-1.json', 'g-2.json', 'old.json']) fs.writeFileSync(path.join(dir, f), report);
  fs.writeFileSync(path.join(dir, 'plan.json'), '{}'); fs.utimesSync(path.join(dir, 'old.json'), 1, 1);
  const reports = checkReports(root, 1000e3, '.checks/run-'); assert.equal(reports.length, 2);
  const reds = checkReds(reports); assert.deepEqual(reds.map((r) => [r.title, r.stored]), [['hash', true], ['sizes', true], ['count', true], ['real', false]]);
  assert.equal(measure([], [], 0, reds).storedCopyShare, 0.75); assert.equal(measure([], []).storedCopyShare, null); assert.deepEqual(checkReports(root, 0, null), []);
  fs.rmSync(root, { recursive: true });
});

test('checkMinutes adds the rows of one check, repeats are named by group, and a silent meter with a limit is a finding', () => {
  const row = (label, run) => ({ label, check: /^(.+-reach-[0-9a-f]+)-/.exec(label)?.[1] ?? null, key: label.replace(/[0-9a-f]{7,40}/g, ''), run, wait: 0, end: 1 });
  const rows = [row('7-reach-aaaaaaaaaa-big', 30), row('7-reach-aaaaaaaaaa-small', 2), row('7-reach-bbbbbbbbbb-big', 28)];
  const m = measure([], rows); assert.equal(m.checkMinutes, 32);
  const cfg = { ...DEFAULTS, limits: { repeatedTestShare: 0.1, planningShare: 0.5 } };
  const out = findings(m, [], [{ metrics: {} }, { metrics: {} }], cfg, rows);
  assert.ok(out.some((l) => l.includes('repeats by group, 28 minutes: 7-reach--big 2 runs, 28 min again')), out.join('\n'));
  assert.ok(out.some((l) => l.startsWith('planningShare has a limit but no data')), out.join('\n'));
  assert.ok(!findings(m, [], [{ metrics: { planningShare: 0.2 } }, { metrics: {} }], cfg, rows).some((l) => l.includes('no data')));
});
