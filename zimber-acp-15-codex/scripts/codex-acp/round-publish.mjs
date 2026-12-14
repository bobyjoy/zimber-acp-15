// Publish one reporter snapshot. No second inventory, packet read or session scan.
import {randomUUID} from 'node:crypto';
import {closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {boardRows, currentBoard, lanes, marker, target} from './round-report.mjs';

function atomic(path,text) {
  const tmp=path+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,text,{flag:'wx',mode:0o600});
  renameSync(tmp,path);
}
export function decode(input,previous,now) {
  if (!input||input.length>256*1024||!/^[a-zA-Z0-9+/]+=*$/.test(input)) throw Error('Invalid pipe');
  const value=JSON.parse(Buffer.from(input,'base64').toString('utf8'));
  const {baseline,report,state,updated}=value;
  const rows=boardRows(updated);
  if (baseline!==(previous.at??null)||!Number.isSafeInteger(state.at)||state.at<=baseline||
      state.at>now||now-state.at>120000||state.summary.now!==state.at||
      report.trimEnd().split('\n').length>40||!report.startsWith(marker+' ')||
      !updated.includes(report.split('\n')[0])||!updated.startsWith('# Dispatch board NOW')||
      Object.keys(rows).length!==lanes.length||lanes.some(id=>!rows[id])) throw Error('Stale or incomplete round');
  return value;
}

function main() {
  const init=process.argv.length===3&&process.argv[2]==='--initialize';
  if (!init&&process.argv.length!==2) throw Error('Invalid options');
  const input=init?'':readFileSync(0,'utf8').trim();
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
  try { main(); }
  catch { console.error('Step 2 HOLD. Publication unavailable. Check snapshot age, previous baseline and publisher lock.'); process.exitCode=1; }
}
