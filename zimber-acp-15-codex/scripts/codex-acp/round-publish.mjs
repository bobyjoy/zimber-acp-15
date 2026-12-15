// Publish one reporter snapshot. No second inventory, packet read or session scan.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {boardRows, currentBoard, lanes, marker, target} from './round-report.mjs';

const snapshotBytes=256*1024, deadline=90_000;

// Bound the entire read-only inventory, including the sum of all Git and
// inbox probes. Take the publisher lock only after a successful return.
function collect() {
  const reporter=fileURLToPath(new URL('./round-report.mjs',import.meta.url));
  return execFileSync(process.execPath,['--no-warnings',reporter,'--snapshot'],{
    windowsHide:true,encoding:'utf8',timeout:deadline,killSignal:'SIGKILL',
    maxBuffer:snapshotBytes+2,stdio:['ignore','pipe','pipe']
  }).trim();
}

// Preserve the original pipe command, but never block on a missing EOF.
export async function readSnapshot(stream,timeout=deadline) {
  if (stream.isTTY) throw Error('Expected a snapshot pipe');
  const timer=setTimeout(()=>stream.destroy(Error('Snapshot timeout')),timeout);
  try {
    let input='';
    for await (const chunk of stream) {
      if (input.length+chunk.length>snapshotBytes+2) throw Error('Oversized snapshot');
      input+=chunk;
    }
    return input.trim();
  } finally { clearTimeout(timer); }
}

function atomic(path,text) {
  const tmp=path+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,text,{flag:'wx',mode:0o600});
  renameSync(tmp,path);
}
export function decode(input,previous,now) {
  if (!input||input.length>snapshotBytes||!/^[a-zA-Z0-9+/]+=*$/.test(input)) throw Error('Invalid pipe');
  const value=JSON.parse(Buffer.from(input,'base64').toString('utf8'));
  const {baseline,report,state,updated}=value;
  const rows=boardRows(updated);
  if (baseline!==(previous.at??null)||!Number.isSafeInteger(state.at)||state.at<=baseline||
      state.at>now||now-state.at>120000||state.summary.now!==state.at||
      report.trimEnd().split('\n').length>40||!report.startsWith('READY→LANDED ')||
      !report.split('\n')[0].includes(' | '+marker+' ')||
      !updated.includes(report.split('\n')[0])||!updated.startsWith('# Dispatch board NOW')||
      Object.keys(rows).length!==lanes.length||lanes.some(id=>!rows[id])) throw Error('Stale or incomplete round');
  return value;
}

async function main() {
  const init=process.argv.length===3&&process.argv[2]==='--initialize';
  const report=process.argv.length===3&&process.argv[2]==='--report';
  if (!init&&!report&&process.argv.length!==2) throw Error('Invalid options');
  const input=init?'':report?collect():await readSnapshot(process.stdin);
  const {path}=target(),lock=path+'.lock';
  mkdirSync(dirname(path),{recursive:true});
  const fd=openSync(lock,'wx');
  try {
    const {boardPath,dev,previous,now}=target();
    if (init) {
      // One-time migration. Preserve the existing measurement and private baseline.
      const old=readFileSync(boardPath,'utf8');
      if (old.includes('Generated from lane status files')) throw Error('Already initialized');
      const stage=/^Order 18 · Step [02] .*$/m.exec(old)?.[0];
      if (!stage) throw Error('Missing previous stage');
      atomic(boardPath,currentBoard(dev,now).replace(/^# .*$/m,title=>title+'\n\n'+stage));
      return;
    }
    const value=decode(input,previous,now);
    atomic(boardPath,value.updated);
    atomic(path,JSON.stringify(value.state)+'\n');
    process.stdout.write(value.report);
  } finally { closeSync(fd); unlinkSync(lock); }
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch { console.error('Step 2 HOLD. Publication unavailable. Check snapshot age, previous baseline and publisher lock.'); process.exitCode=1; }
}
