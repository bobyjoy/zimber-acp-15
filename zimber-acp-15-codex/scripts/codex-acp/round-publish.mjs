// Publish one reporter snapshot. No second inventory, packet read or session scan.
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {boardRows, currentBoard, lanes, marker, snapshotBytes, target} from './round-report.mjs';
import {chatView} from './round-chat.mjs';

const digestBytes=128*1024, deadline=90_000;
// Cross the child process boundary by exit status only. Never forward a
// command, stdout, stderr, path, session or packet from a failed collection.
const errors=new Map([[70,'Reporter timed out.'],[71,'Snapshot too large.'],[72,'Round state or chat digest too large.']]);
export function publishStatus(error) {
  if (error.code==='ETIMEDOUT'||error.message==='Snapshot timeout') return 70;
  if (error.code==='ENOBUFS'||error.code==='ERR_BUFFER_TOO_LARGE'||error.message==='Oversized snapshot') return 71;
  if (error.message==='Oversized round state') return 72;
  return 1;
}
export function publishReason(status) { return errors.get(status)??''; }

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

function stage(path,text) {
  const tmp=path+'.'+randomUUID()+'.tmp';
  const fd=openSync(tmp,'wx',0o600);
  try {
    try { writeFileSync(fd,text); }
    finally { closeSync(fd); }
    return tmp;
  } catch (error) { unlinkSync(tmp); throw error; }
}
function atomic(path,text) {
  const tmp=stage(path,text);
  try { renameSync(tmp,path); }
  catch (error) { unlinkSync(tmp); throw error; }
}

function privateDirectory(dir) {
  if (!lstatSync(dir,{throwIfNoEntry:false})) mkdirSync(dir,{recursive:true,mode:0o700});
  if (!lstatSync(dir).isDirectory() || realpathSync.native(dir)!==dir) throw Error('Unsafe round directory');
}
function plainFile(path) {
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if (stat && (!stat.isFile() || stat.nlink!==1 || realpathSync.native(path)!==path)) throw Error('Unsafe round file');
  return stat;
}

// Only the last committed timestamp is eligible. A partial write from a
// different round must never suppress a line, even if it is newer.
const digestPath=(dir,at)=>join(dir,at+'.chat.json');
const checksum=state=>createHash('sha256').update(JSON.stringify(state)).digest('hex');
function priorChat(dir,at) {
  if (at===undefined) return;
  if (!Number.isSafeInteger(at) || at<=0) throw Error('Invalid previous round');
  const file=digestPath(dir,at), stat=plainFile(file);
  if (!stat || stat.size>digestBytes) return;
  const raw=readFileSync(file,'utf8');
  try {
    const saved=JSON.parse(raw);
    if (saved?.state?.at===at && saved.hash===checksum(saved.state)) return saved.state;
  } catch { /* corrupt baseline, surface all new decision facts */ }
}

function publish(value,{path,boardPath,previous},view,install) {
  const at=value.state.at, dir=join(dirname(path),'round-reports');
  if (realpathSync.native(dirname(boardPath))!==dirname(boardPath)) throw Error('Unsafe board directory');
  privateDirectory(dir);
  const reportPath=join(dir,at+'.txt'), digest=digestPath(dir,at);
  if (plainFile(reportPath) || plainFile(digest)) throw Error('Round already archived');
  const prior=priorChat(dir,previous.at);
  const {text,state}=view(value.report,prior,at);
  if (state?.at!==at || typeof text!=='string') throw Error('Invalid chat view');
  const chat=JSON.stringify({state,hash:checksum(state)})+'\n';
  const live=JSON.stringify(value.state)+'\n';
  if (Buffer.byteLength(chat)>digestBytes || Buffer.byteLength(live)>65536) throw Error('Oversized round state');

  // Stage all four files under the publisher lock. The unchanged live state
  // format remains the commit point for watcher coverage and digest selection.
  const oldBoard=plainFile(boardPath) ? readFileSync(boardPath) : null;
  plainFile(path);
  const staged=new Map(), installed=[];
  try {
    for (const [file,body] of [[reportPath,value.report],[digest,chat],[boardPath,value.updated],[path,live]]) {
      staged.set(file,stage(file,body));
    }
    for (const [file,tmp] of staged) {
      install(tmp,file);
      staged.delete(file);
      installed.push(file);
    }
  } catch (error) {
    for (const file of installed.reverse()) {
      if (file===boardPath && oldBoard!==null) atomic(boardPath,oldBoard);
      else unlinkSync(file);
    }
    throw error;
  } finally { for (const tmp of staged.values()) unlinkSync(tmp); }
  const baseline=prior ? '' : 'New chat baseline. No previous digest applied.\n';
  return baseline+(text ? text.trimEnd()+'\n' : '')+'Full report '+reportPath.replaceAll('\\','/')+'\n';
}
export function decode(input,previous,now) {
  if (input?.length>snapshotBytes) throw Error('Oversized snapshot');
  if (!input||!/^[a-zA-Z0-9+/]+=*$/.test(input)) throw Error('Invalid pipe');
  const bytes=Buffer.from(input,'base64');
  const raw=bytes[0]===0x1f&&bytes[1]===0x8b?gunzipSync(bytes,{maxOutputLength:1024*1024}):bytes;
  const value=JSON.parse(raw.toString('utf8'));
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

export async function publishRound(args,{locate=target,snapshot=collect,stdin=process.stdin,view=chatView,install=renameSync}={}) {
  const init=args.length===1&&args[0]==='--initialize';
  const report=args.length===1&&args[0]==='--report';
  if (!init&&!report&&args.length!==0) throw Error('Invalid options');
  const input=init?'':report?snapshot():await readSnapshot(stdin);
  const {path}=locate(),lock=path+'.lock';
  privateDirectory(dirname(path));
  const fd=openSync(lock,'wx');
  try {
    const current=locate();
    const {boardPath,dev,previous,now}=current;
    if (path!==current.path) throw Error('Round target changed');
    if (init) {
      // One-time migration. Preserve the existing measurement and private baseline.
      const old=readFileSync(boardPath,'utf8');
      if (old.includes('Generated from lane status files')) throw Error('Already initialized');
      const stage=/^Order 18 · Step [02] .*$/m.exec(old)?.[0];
      if (!stage) throw Error('Missing previous stage');
      atomic(boardPath,currentBoard(dev,now).replace(/^# .*$/m,title=>title+'\n\n'+stage));
      return '';
    }
    const value=decode(input,previous,now);
    return publish(value,current,view,install);
  } finally { closeSync(fd); unlinkSync(lock); }
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { process.stdout.write(await publishRound(process.argv.slice(2))); }
  catch (error) {
    process.exitCode=publishStatus(error);
    console.error('Step 2 HOLD. Publication unavailable. '+(publishReason(process.exitCode)||
      'Check snapshot age, previous baseline and publisher lock.'));
  }
}
