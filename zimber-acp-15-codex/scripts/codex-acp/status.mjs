// Read-only checkout check. Do not import or start any of the tools being inspected.
// acp.34: the version is read from .planning/codex/VERSION (never hard-coded here), and the check
// is that the Codex edition is consistent and not behind the Claude line. Pinned rule anchors rotted
// every time a card was trimmed (acp.15 to acp.33 the check always failed), so they are gone.
// Package edit (Zimber ACP 16.2): this package's VERSION holds the package version (for example 16.2) and its CHANGELOG
// entry names the source version it carries ("Zimber ACP 16.2 (source 1.11.2-acp.34-codex)"), which the behind check
// reads; the source's long guide (ACP-FOR-CODEX.md) is checked only when the project keeps one, and the source's track
// tools (not in this package) are not required.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { appLanes, engine } from './delivery-alarm.mjs';
import { checkpointReport } from './capacity-watch.mjs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const marker = '.planning/codex/VERSION';
const claude = '.claude/get-shit-done/VERSION';
const guide = '.planning/codex/ACP-FOR-CODEX.md';
const changelog = '.planning/codex/CHANGELOG.md';
const docs = {
  'AGENTS.md': ['.planning/codex/COORDINATOR-START.md', '.planning/codex/WORKER-CARD.md'],
  '.planning/codex/COORDINATOR-START.md': ['Five merge checks'],
  '.planning/codex/WORKER-CARD.md': [],
  '.planning/codex/LESSONS.md': ['# Codex session lessons'],
  '.planning/codex/TOPIC-INDEX.md': [],
  'scripts/codex-acp/lint-plan.mjs': [],
  'scripts/codex-acp/acp-save.mjs': [],
};

function disk(file) {
  return readFileSync(new URL(file, root), 'utf8');
}
const line = (text) => /acp\.(\d+)/.exec(text ?? '')?.[1];
const optional = (read, file) => { try { return read(file); } catch { return undefined; } };
function inspect(read) {
  const version = read(marker)?.trim();
  if (!/^(\d+\.\d+\.\d+-acp\.\d+-codex|\d+\.\d+)$/.test(version ?? '')) throw new Error('Missing or stale ' + marker);
  const guideText = optional(read, guide);
  if (guideText !== undefined && !guideText?.split(/\r?\n/, 1)[0].includes(version)) throw new Error('Missing or stale ' + guide + ' (title must name ' + version + ')');
  const entry = read(changelog)?.split(/\r?\n/).find(l => l.startsWith('## ') && l.split(/[\s()]+/).includes(version));
  if (!entry) throw new Error('Missing or stale ' + changelog + ' (no ## entry naming ' + version + ')');
  const edition = line(version) ?? line(entry);
  for (const [file, terms] of Object.entries(docs)) {
    const body = read(file);
    if (body === undefined || !terms.every(term => body.includes(term))) throw new Error('Missing or stale ' + file);
  }
  let other = 'unavailable';
  try { other = read(claude)?.trim() || 'unavailable'; } catch { /* An independent checkout can omit Claude. */ }
  if (other !== 'unavailable' && Number(edition) < Number(line(other)))
    throw new Error('Codex edition ' + version + ' is behind Claude ' + other + ': update .planning/codex (VERSION, guide title, CHANGELOG)');
  return { version, other, edition };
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
  console.log(checkpointReport(fileURLToPath(root)));
  const since='--since=@'+(Math.floor(Date.now()/1000)-86400);
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true,maxBuffer:16000000});
  const rows=[];
  const row=(cwd,lane,tip,merges)=>{
    const t=totals(git(cwd,'log',since,'--first-parent','--no-merges','--no-renames',
      '--numstat','--format=@@%H',tip,'--'));
    rows.push({lane,...t,merges,cutProcess:t.records>0 && t.records>=3*t.code});
  };
  for (const [cwd,branches] of [[root,appLanes],[engine[0],engine[1].slice(0,1)]]) {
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
  const required = [marker, changelog, ...Object.keys(docs)];
  for (const name of required) assert.throws(() => inspect(withFile(name, undefined)), /Missing/);
  for (const name of [marker, guide, changelog, 'AGENTS.md', '.planning/codex/COORDINATOR-START.md', '.planning/codex/LESSONS.md'])
    assert.throws(() => inspect(withFile(name, 'stale')), /stale/);
  const now = inspect(disk);
  assert.equal(inspect(withFile(claude, undefined)).other, 'unavailable');
  assert.throws(() => inspect(withFile(claude, '1.11.2-acp.' + (Number(now.edition) + 1))), /behind Claude/);
  assert.equal(inspect(withFile(claude, '1.11.2-acp.' + now.edition)).version, now.version);
  assert.deepEqual(inspect(file => disk(file).replace(/\r?\n/g, '\r\n')), now);
  const entry='@@'+'a'.repeat(40)+'\r\n';
  assert.deepEqual(totals(entry+'2\t3\tsrc/a\n1\t1\t.planning/b\n'+entry+'7\t0\t.planning/a\n'+
    entry+'-\t-\tknowledge/img\n'),{code:2,added:2,removed:3,records:1});
  console.log('status self-test: PASS (' + (required.length + 10) + ' checks)');
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && !['--self-test','--delivery'].includes(args[0]))) {
  console.error('usage: node scripts/codex-acp/status.mjs [--self-test | --delivery]');
  process.exitCode = 2;
} else {
  try {
    const { version, other } = inspect(disk);
    if (args[0]==='--self-test') selfTest();
    if (args[0]==='--delivery') delivery();
    console.log('Codex: ' + version + ' | guide, changelog and cards consistent');
    console.log('Claude (separate): ' + other);
  } catch (error) {
    console.error('Codex edition check failed: ' + error.message);
    process.exitCode = 1;
  }
}
