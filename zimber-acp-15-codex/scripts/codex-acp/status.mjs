// Read-only checkout check. Do not import or start any of the tools being inspected.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('../../', import.meta.url);
const version = '1.11.2-acp.14-codex';
const marker = '.planning/codex/VERSION';
const claude = '.claude/get-shit-done/VERSION';
const lint = 'scripts/codex-acp/lint-plan.mjs';
const sizes = 'scripts/framework/check-sizes.mjs';
const guide = '.planning/codex/ACP-FOR-CODEX.md';
const status = 'scripts/codex-acp/status.mjs';
const standing = ['9. Orders 1–8 apply on every turn.', '10. Prioritize saving overnight fixes.', '11. Merge order is not a gate.',
  '12. Every user-visible merge', '13. Before **every dispatch**', '14. Paperwork smaller than the fix.',
  'Commit necessary expected values with the fix'];
const docs = {
  'AGENTS.md': [marker, version, status, ...standing],
  [guide]: [version, status, lint, 'SESSION-COORDINATION.md', 'WORKER-BRIEF-2026-12-12.md', ...standing],
  '.planning/codex/handover-2026-12-12/OWNER-RULES.md': standing,
  '.planning/codex/CHANGELOG.md': [version, lint, 'N9 held'],
  '.planning/codex/WORKER-BRIEF-2026-12-12.md': ['SESSION-COORDINATION.md', ...standing],
  '.planning/codex/SESSION-COORDINATION.md': ['WORKER-BRIEF-2026-12-12.md', '## Starting a lead', '## Stall and loop rules', '## Completion signals', ...standing],
  '.planning/codex/LESSONS.md': ['# Codex session lessons'],
  '.planning/workstreams/dev/OWNER-QUESTIONS.md': ['# Owner questions'],
  'scripts/codex-acp/watch-receipt.mjs': ['export function waitReceipt', 'export function notify', 'export function guardedSignal', 'Refill first across lanes'],
  'scripts/codex-acp/capacity-watch.mjs': ['export async function capacity', 'requirePickup', 'assertActiveHandover'],
};
// Git blob IDs after adapting the N8 import and usage paths. Normalize Windows checkout endings only.
const pins = {
  [lint]: '546ffaaa0c3453b666291a2657af688a3fca1485',
  [sizes]: '05b1226667779a4b3ce39e4375e3cf43ff7ce480',
};

function disk(file) {
  return readFileSync(new URL(file, root), 'utf8');
}
function inspect(read) {
  if (read(marker)?.trim() !== version) throw new Error('Missing or stale ' + marker);
  for (const [file, terms] of Object.entries(docs)) {
    const body = read(file);
    if (!terms.every(term => body?.includes(term))) throw new Error('Missing or stale ' + file);
  }
  for (const [file, pin] of Object.entries(pins)) {
    const body = read(file)?.replaceAll('\r\n', '\n');
    if (!body) throw new Error('Missing ' + file);
    const id = createHash('sha1').update('blob ' + Buffer.byteLength(body) + '\0').update(body).digest('hex');
    if (id !== pin) throw new Error('Unverified revision: ' + file);
  }
  // This is information, never a dependency of the Codex edition.
  try {
    const other = read(claude)?.trim();
    if (/^[A-Za-z0-9._-]{1,64}$/.test(other ?? '')) return other;
  } catch { /* An independent checkout can omit Claude. */ }
  return 'unavailable';
}

// A mixed commit counts once as code. First-parent history excludes imported dev work.
function totals(log) {
  const counts = {code:0, added:0, removed:0, records:0};
  for (const change of log.split(/^@@[0-9a-f]{40}\r?$/m).slice(1)) {
    let code=false;
    for (const line of change.split(/\r?\n/)) {
      const m=/^(\d+|-)\t(\d+|-)\t(?:src|scripts|knowledge|service-a|service-b|supabase)\//.exec(line);
      if (!m) continue;
      code=true;
      counts.added+=Number(m[1])||0;
      counts.removed+=Number(m[2])||0;
    }
    counts[code?'code':'records']++;
  }
  return counts;
}

function delivery() {
  const since='--since=@'+(Math.floor(Date.now()/1000)-86400);
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true,maxBuffer:16000000});
  const rows=[];
  const row=(cwd,lane,tip,merges)=>{
    const t=totals(git(cwd,'log',since,'--first-parent','--no-merges','--no-renames',
      '--numstat','--format=@@%H',tip,'--'));
    rows.push({lane,...t,merges,cutProcess:t.records>0 && t.records>=3*t.code});
  };
  for (const [cwd,branches] of [[root,['617-example-lane','624-example-lane','625-example-lane',
    '626-example-lane','627-example-lane','628-example-lane','629-example-lane',
    '631-example-lane','632-example-lane','633-example-lane']],['<LANE_WORKTREE>',['example/engine-branch-a']]]) {
    const parents=git(cwd,'log',since,'--first-parent','--merges','--format=%P%x09%s','refs/heads/dev','--')
      .trim().split('\n').filter(Boolean).map(line=>{
        const [p,subject]=line.split('\t');
        const [base,...tips]=p.split(' ');
        return {base,tips,lane:/^merge\(([\w.-]+)\)/.exec(subject)?.[1]};
      });
    const seen=new Set();
    for(const lane of branches) {
      const tip=git(cwd,'rev-parse','--verify','refs/heads/'+lane).trim();
      const history=new Set(git(cwd,'rev-list','--first-parent',tip,'--').trim().split(/\s+/));
      const merged=parents.filter(group=>group.tips.some(hash=>history.has(hash)));
      for(const group of merged) seen.add(group);
      row(cwd,lane,tip,merged.length);
    }
    // Include landed lanes even when their working branch is gone.
    for (const group of parents) if(!seen.has(group))
      row(cwd,group.lane || group.tips[0].slice(0,10),group.base+'..'+group.tips[0],1);
  }
  console.table(rows);
}

function selfTest() {
  const withFile = (name, value) => file => file === name ? value : disk(file);
  const required = [marker, ...Object.keys(docs), ...Object.keys(pins)];
  for (const name of required) {
    assert.throws(() => inspect(withFile(name, undefined)), /Missing/);
    assert.throws(() => inspect(withFile(name, 'stale')), /stale|Unverified/);
  }
  assert.equal(inspect(withFile(claude, '1.11.1-acp.14-claude')), '1.11.1-acp.14-claude');
  assert.equal(inspect(withFile(claude, undefined)), 'unavailable');
  assert.equal(inspect(file => disk(file).replace(/\r?\n/g, '\r\n')), inspect(disk));
  const entry='@@'+'a'.repeat(40)+'\r\n';
  assert.deepEqual(totals(entry+'2\t3\tsrc/a\n1\t1\t.planning/b\n'+entry+'7\t0\t.planning/a\n'+
    entry+'-\t-\tknowledge/img\n'),{code:2,added:2,removed:3,records:1});
  const covered=Object.keys(docs).filter(f=>docs[f].includes(standing[0]));
  assert.equal(covered.length,5);
  for (const file of covered)
    for (const term of standing) assert.throws(()=>inspect(withFile(file,disk(file).replaceAll(term,''))),/stale/);
  console.log('status self-test: PASS (' + (2 * required.length + 5 + covered.length*standing.length) + ' checks)');
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && !['--self-test','--delivery'].includes(args[0]))) {
  console.error('usage: node scripts/codex-acp/status.mjs [--self-test | --delivery]');
  process.exitCode = 2;
} else {
  try {
    const other = inspect(disk);
    if (args[0]==='--self-test') selfTest();
    if (args[0]==='--delivery') delivery();
    console.log('Codex: ' + version + ' | N8 plan lint verified | N9 tracker held');
    console.log('Claude (separate): ' + other);
  } catch (error) {
    console.error('Codex edition check failed: ' + error.message);
    process.exitCode = 1;
  }
}
