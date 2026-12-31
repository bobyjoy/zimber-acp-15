// A large restart is a reason to prepare, never permission to start a second dispatcher.
// Only the two visible root sessions participate. No queue calls or process control.
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,existsSync,lstatSync,mkdirSync,openSync,readFileSync,readSync,readdirSync,
  realpathSync,renameSync,rmdirSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {oldComputer} from './lane-activity.mjs';

const script=fileURLToPath(import.meta.url);
const digest=x=>createHash('sha256').update(x).digest('hex');
// The day boundary of "at most one move per day": UTC plus ACP_DAY_OFFSET_HOURS (default 3, the source project's local time).
const dayOffset=3600000*(Number.isFinite(Number(process.env.ACP_DAY_OFFSET_HOURS)) && process.env.ACP_DAY_OFFSET_HOURS!=="" ? Number(process.env.ACP_DAY_OFFSET_HOURS) : 3);
const day=now=>new Date(now+dayOffset).toISOString().slice(0,10);
const minute=60000;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const notices=root=>join(root,'.deploy-temp','receipt-notices');
function insist(ok,message) { if (!ok) throw Error(message); }
function plain(file,max=65536) {
  const stat=lstatSync(file);
  insist(stat.isFile() && stat.nlink===1 && stat.size<=max && realpathSync.native(file)===resolve(file),'Unsafe shift input');
  return readFileSync(file,'utf8');
}
function atomic(file,value) {
  const tmp=file+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600});
  renameSync(tmp,file);
}

// Bound the read independently of the size of the chat. Never parse or copy messages.
export function restartInput(file) {
  const st=lstatSync(file);
  insist(st.isFile() && st.nlink===1,'Unknown session file');
  const bytes=Buffer.alloc(Math.min(st.size,8*1024*1024)),fd=openSync(file,'r');
  try {
    insist(readSync(fd,bytes,0,bytes.length,st.size-bytes.length)===bytes.length,'Incomplete metadata');
  } finally { closeSync(fd); }
  let end=bytes.lastIndexOf(10),first=null;
  while (end>0) {
    const start=bytes.lastIndexOf(10,end-1)+1;
    if (!start && bytes.length<st.size) break;
    const line=bytes.toString('latin1',start,Math.min(end,start+144));
    const tag=/^\{"timestamp":"[\dT:.Z-]+",(?:"ordinal":\d+,)?"type":"(compacted|event_msg)"/.exec(line);
    if (tag?.[1]==='compacted') return first;
    if (tag && line.startsWith(',"payload":{"type":"token_count"',tag[0].length)) {
      const match=/"last_token_usage":\{[^{}]*?"input_tokens":(\d+)(?:,|\})/.exec(bytes.toString('latin1',start,Math.min(end,start+2048)));
      // Compaction itself can emit a refresh with zero input before the first call.
      if (match && Number(match[1])>0) first=Number(match[1]);
    }
    end=start-1;
  }
  return null;
}

export function shiftStatus(state,now,input) {
  if (state.lastShift && day(state.lastShift)===day(now)) return 'already moved today';
  if (!Number.isSafeInteger(input) || input<=0) return 'restart size unknown';
  return input>60000 ? 'prepare at next quiet boundary' : 'keep current chat';
}

// A legacy card can outlive a landed branch. Only a committed, unchanged,
// question-free card with a landed revision and no checkout is historical.
// Keep every invalid id in the watcher and report. Never edit cards here.
export function retiredLaneIds(root,state) {
  const result=[];
  if (!Array.isArray(state.invalidLanes)||!state.invalidLanes.length||state.invalidLanes.length>64) return result;
  try {
    const merged=new Set(git(root,'for-each-ref','--merged=dev','--format=%(refname:short)%(if)%(worktreepath)%(then) checked-out%(end)','refs/heads').split(/\r?\n/));
    for (const id of state.invalidLanes) {
      if (!/^\d{3,4}$/.test(id)||state.named?.[id]) continue;
      const path='.planning/workstreams/dev/lanes/'+id+'.json';
      try {
        const text=plain(join(root,path));
        if (git(root,'show','dev:'+path)!==text.replaceAll('\r\n','\n').trim()) continue;
        const row=JSON.parse(text);
        if (row.lane!==id||row.mergeReady!==false||row.question!==''||row.decision||row.blocker||
            !/^[a-f0-9]{10,40}$/.test(row.sha)||!/^[\w.-]+$/.test(row.branch)||!row.branch?.startsWith(id+'-')||!merged.has(row.branch)) continue;
        git(root,'merge-base','--is-ancestor',row.sha,'dev');
        result.push(id);
      } catch { /* Missing card, ambiguous revision or moved branch stays blocking. */ }
    }
  } catch { return []; }
  return result;
}

export function quietBoundary(state,now,retired=[]) {
  return state.pending===null && Array.isArray(state.awaiting) && !state.awaiting.length &&
    !state.urgent && !state.urgentAt && !state.inboxAt && !state.inboxFailed && !state.deferredInbox && !state.gateWake &&
    !state.gateInFlight && !state.slotQueue?.length && !state.slotBacklog?.length &&
    (state.invalidLanes===undefined||Array.isArray(state.invalidLanes)&&state.invalidLanes.every(id=>retired.includes(id))) &&
    !(state.activity?.weeklyStopUntil>now) &&
    Number.isSafeInteger(state.due) && state.due>now+5*minute;
}

export function transferState(state,offer,request,{now,idle,head,card,created,retired}) {
  insist(quietBoundary(state,now,retired) && idle,'Wait for quiet, settled work and an idle source');
  insist(uuid.test(offer.from) && state.owner===digest(offer.from) && state.id===offer.id &&
    state.lastAck===offer.ack && state.renewedAt===offer.renewal,'Source has changed');
  insist(uuid.test(request.to) && request.to!==offer.from && request.code===offer.code &&
    uuid.test(request.code) && Number.isSafeInteger(created) && created>=offer.at && created<=request.at,'Fresh target required');
  insist(Number.isSafeInteger(offer.at) && Number.isSafeInteger(request.at) &&
    request.at<=now && now-request.at<minute && now-offer.at<30*minute &&
    day(offer.at)===day(now) && shiftStatus(state,now,offer.input)==='prepare at next quiet boundary','Expired or ineligible transfer');
  insist(offer.head===head && offer.card===digest(card),'Refresh the checkpoint');
  // Keep the queue, safety due, quota, heavy jobs and receipt cursors. Invalidate the
  // old lease. Only the new root may subsequently request the normal guarded arm.
  return {...state,owner:digest(request.to),armedUntil:now,lastShift:now,shiftedFrom:state.owner};
}

export function pcSettled(pc) {
  return pc.online && !pc.running.length && !pc.uncertain.size && !pc.children.length &&
    pc.unresolved.every(r=>!!r.supersededBy);
}
export function inboxStatus(root) {
  return execFileSync(process.execPath,[[join(dirname(script),'../check-collaboration-inbox.js'),join(dirname(script),'../../../exchange/scripts/check-collaboration-inbox.js')].find(p=>existsSync(p))??join(dirname(script),'../check-collaboration-inbox.js'),'codex','--shift-status'],
    {cwd:root,windowsHide:true,timeout:10000,encoding:'utf8',stdio:['ignore','pipe','pipe'],
      env:{...process.env,AI_CONTENT_COLLAB_ROOT:root}}).trim();
}
function noWork(root) {
  const gate=join(homedir(),'.claude','gate-slots');
  insist(!readdirSync(gate).some(n=>/^slot-[1-4]$/.test(n)) &&
    !readdirSync(join(gate,'queue')).length,'Main PC work outstanding');
  const pc=oldComputer(join(homedir(),'.claude/second-pc-link'),Date.now());
  insist(pcSettled(pc),'Second PC unavailable or work outstanding');
  insist(inboxStatus(root)==='CLEAR','Inbox not clear');
}
function git(root,...args) {
  return execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:5000,stdio:'pipe'}).trim();
}
function snapshot(root) {
  insist(git(root,'branch','--show-current')==='dev','Local dev only');
  const card=plain(join(root,'.deploy-temp','coordinator-next.md'),8000);
  insist(['Owner orders','Work and receipts','Next','Blockers'].every(x=>
    new RegExp('^## '+x+'[ \\t]*\\r?\\n\\s*[^#\\s]','m').test(card)),'Incomplete checkpoint');
  return {head:git(root,'rev-parse','HEAD'),card};
}
async function session(root,id) {
  const {DatabaseSync}=await import('node:sqlite');
  const {rolloutPath}=await import('./round-report.mjs');
  const home=join(homedir(),'.codex'),db=new DatabaseSync(join(home,'state_5.sqlite'),{readOnly:true});
  try {
    const r=db.prepare('SELECT cwd,source,created_at_ms,rollout_path FROM threads WHERE id=? AND archived=0 AND agent_path IS NULL').get(id);
    insist(r?.source==='vscode' && realpathSync.native(r.cwd)===root,'Use a visible VS Code root in this workspace');
    return {created:r.created_at_ms,file:rolloutPath(r.rollout_path,join(home,'sessions'))};
  } finally { db.close(); }
}

async function settled(thread) {
  const {DatabaseSync}=await import('node:sqlite');
  const {workers,groups}=await import('./round-events.mjs');
  const {rolloutPath}=await import('./round-report.mjs');
  const {idleSince}=await import('./round-wake.mjs');
  const home=join(homedir(),'.codex'),db=new DatabaseSync(join(home,'state_5.sqlite'),{readOnly:true});
  try {
    for (const row of workers(db,thread,groups(resolve(dirname(script),'../..'))).values()) {
      const file=rolloutPath(row.rollout_path,join(home,'sessions')),st=lstatSync(file);
      const bytes=Buffer.alloc(Math.min(st.size,1024*1024)),fd=openSync(file,'r');
      try {
        insist(readSync(fd,bytes,0,bytes.length,st.size-bytes.length)===bytes.length &&
          idleSince(bytes)>0,'Worker active or uncertain');
      } finally { closeSync(fd); }
    }
  } finally { db.close(); }
}

// Bind to the preparing turn. An abort or any other turn after the offer
// invalidates it even if the latest event alone would now look idle.
export function sourceCursor(file) {
  const st=lstatSync(file,{bigint:true});
  insist(st.isFile() && st.nlink===1n && st.size>0n,'Unknown source');
  return {ino:String(st.ino),offset:Number(st.size)};
}
export function preparedTurnEnded(file,offer,now) {
  const {ino,offset}=sourceCursor(file),start=offer.cursor?.offset;
  if (ino!==offer.cursor?.ino || !Number.isSafeInteger(start) || start<1 ||
      offset<=start || offset-start>1024*1024) return false;
  const b=Buffer.alloc(offset-start+1),fd=openSync(file,'r');
  try {
    if (readSync(fd,b,0,b.length,start-1)!==b.length || b[0]!==10 || b.at(-1)!==10) return false;
  } finally { closeSync(fd); }
  let end=0;
  for (let i=1;i<b.length;) {
    const stop=b.indexOf(10,i),s=b.toString('latin1',i,Math.min(stop,i+192));
    const event=/^\{"timestamp":"([\dT:.Z-]+)",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"(task_complete|turn_aborted|task_started|user_message)"/.exec(s);
    if (event) {
      if (end || event[2]!=='task_complete') return false;
      end=Date.parse(event[1]);
      if (!Number.isSafeInteger(end) || end<offer.at) return false;
    }
    i=stop+1;
  }
  return end>0 && now-end>=90000 && lstatSync(file).size===offset;
}

async function validate(root,state,offer,request) {
  const {coordinatorIdle}=await import('./round-wake.mjs');
  const {assertActiveHandover}=await import('./watch-receipt.mjs');
  const target=await session(root,request.to);
  const old=await coordinatorIdle(offer.from);
  const source=await session(root,offer.from);
  insist(restartInput(source.file)===offer.input,'Restart evidence changed');
  const retired=retiredLaneIds(root,state);
  await settled(offer.from);
  noWork(root);
  assertActiveHandover(root,offer.at);
  const data=snapshot(root),now=Date.now();
  return transferState(state,offer,request,{...data,created:target.created,now,retired,
    idle:old(now,offer.at) && preparedTurnEnded(source.file,offer,now)});
}

// The running watcher owns publication under its original exclusive lock.
// A request is inert until the named source itself can verify all conditions.
export async function requestedShift(root,state,now) {
  const dir=notices(root),file=join(dir,'shift-request.json');
  if (!existsSync(file)) return;
  const request=JSON.parse(plain(file,1024));
  if (request.at<=state.lastShift || now-request.at>=minute || state.owner===digest(request.to)) return;
  const offer=JSON.parse(plain(join(dir,'shift-offer.json'),2048));
  return validate(root,state,offer,request);
}

async function cli(args) {
  const root=resolve(dirname(script),'../..'),dir=notices(root);
  const {coordinator,launchRoot}=await import('./round-wake.mjs');
  const {assertActiveHandover}=await import('./watch-receipt.mjs');
  const id=coordinator(process.env),now=Date.now(),current=await session(root,id);
  insist(process.cwd()===root && launchRoot(join(root,'scripts','codex-acp','round-wake.mjs'))===root,'Use main dev');
  assertActiveHandover(root,now);
  const file=join(dir,'round-wake.json'),get=()=>JSON.parse(plain(file,512*1024));
  const offerPath=join(dir,'shift-offer.json'),state=get();
  if (args.length===2 && args[0]==='--accept') {
    const offer=JSON.parse(plain(offerPath,2048)),request={to:id,code:args[1],at:now};
    await validate(root,state,offer,request);
    const lock=join(dir,'capacity-watch.lock');
    if (existsSync(lock)) {
      insist(state.shiftVersion===1 && now-state.heartbeat<60000,'Wait for the existing watcher to exit normally');
      atomic(join(dir,'shift-request.json'),request);
      console.log('Requested. Run --status after the source yields. Do not dispatch before ownership and normal arm are confirmed.');
      return;
    }
    mkdirSync(lock);
    try {
      const prior=get();
      insist(prior.armedUntil<=now,'Source lease is still active');
      for (const pid of [prior.pid,prior.supervisorPid]) {
        insist(Number.isSafeInteger(pid)&&pid>0,'Unverified host');
        try { process.kill(pid,0); throw Error('Host still running'); }
        catch(e) { if (e.code!=='ESRCH') throw e; }
      }
      atomic(file,await validate(root,prior,offer,request));
    } finally { rmdirSync(lock); }
    console.log('Ownership transferred. Verify the checkpoint and arm once in this thread before dispatch.');
    return;
  }
  insist(args.length===1 && ['--status','--prepare'].includes(args[0]),'Use --status, --prepare or --accept CODE');
  const input=restartInput(current.file),owner=state.owner===digest(id);
  const status=shiftStatus(state,now,input);
  const retired=retiredLaneIds(root,state),blocking=(state.invalidLanes??[]).filter(id=>!retired.includes(id));
  if (args[0]==='--status') {
    console.log(JSON.stringify({owner,restartInput:input,status,retired,blocking,quiet:quietBoundary(state,now,retired),leaseActive:state.armedUntil>now}));
    return;
  }
  insist(owner && quietBoundary(state,now,retired) && status==='prepare at next quiet boundary','Current owner, quiet boundary and high restart required');
  insist(!existsSync(join(dir,'capacity-watch.lock')) || state.shiftVersion===1,'Existing watcher must exit normally first');
  await settled(id);
  noWork(root);
  const {card,head}=snapshot(root),code=randomUUID();
  atomic(offerPath,{code,from:id,at:now,cursor:sourceCursor(current.file),input,ack:state.lastAck,renewal:state.renewedAt,id:state.id,head,card:digest(card)});
  console.log('Announce ACP coordinator '+day(now)+' before switching. In a new VS Code chat check the inbox, read .deploy-temp/coordinator-next.md and run node scripts/codex-acp/coordinator-shift.mjs --accept '+code+'. No new dispatch here.');
}
if (process.argv[1] && resolve(process.argv[1])===script) cli(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
