// The shared gate serves waiting jobs directly. Handbacks, decisions, inbox
// arrivals and urgent edges bypass the check. Only a quiet safety round can skip a wake.
import {execFile, execFileSync, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash, randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {openSync,readSync,closeSync,appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmdirSync, statfsSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {rolloutPath} from './round-report.mjs';
import {publishReason} from './round-publish.mjs';
import {quietBoundary,requestedShift,retiredLaneIds} from './coordinator-shift.mjs';
import {observe} from './round-events.mjs';
import {armDetached} from './round-supervisor.mjs';
import {appIds,appProgress,landingOrder} from './phase-progress.mjs';
import {capacity, requireDev} from './capacity-watch.mjs';
import {assertActiveHandover, guardedSignal} from './watch-receipt.mjs';

const minute = 60_000, interval = 30 * minute, poll = 1000, limit = 180 * minute;
const script = fileURLToPath(import.meta.url);
const stamp = ms => new Date(ms).toISOString();
const digest = text => createHash('sha256').update(text).digest('hex');
const localHm = ms => stamp(ms + 3*3600000).slice(11,16);
const keyPattern = /^ROUND-\d{13}-[a-f0-9]{12}$/;
const lockId = path => lstatSync(path,{bigint:true}).ino.toString();

export function coordinator(env) {
  const thread = env.CODEX_THREAD_ID;
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(thread) || thread !== env.CODEX_SESSION_ID)
    throw Error('Run only in the current root coordinator');
  return thread;
}

function verify(root, thread) {
  requireDev(root, process.cwd());
  if (thread !== coordinator(process.env)) throw Error('Coordinator changed');
  process.kill(process.ppid, 0);
  const git = (...args) => execFileSync('git', args, {cwd:root, windowsHide:true,
    encoding:'utf8', timeout:5000}).trim();
  const transfer = '.planning/HANDOVER-TO-CODEX.md';
  if (git('branch','--show-current') !== 'dev' ||
      !(Number(git('log','-1','--format=%ct','dev','--',transfer)) >
        Number(git('log','-1','--format=%ct','dev','--','.planning/HANDBACK-TO-CLAUDE.md'))) ||
      git('diff','--name-only','dev','--',transfer))
    throw Error('Require local dev with its committed handover');
}

// Read only lifecycle headers on this root. Unknown, incomplete, busy, stale or
// ambiguous input is never evidence that a turn has ended.
export function lastEvent(bytes) {
  if (bytes.at(-1)!==10) return null;
  let end=bytes.length-1;
  while (end>0) {
    const start=bytes.lastIndexOf(10,end-1)+1;
    const prefix=bytes.toString('latin1',start,Math.min(end,start+144));
    const match=/^\{"timestamp":"([\dT:.Z-]+)",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"(task_complete|turn_aborted|task_started|user_message)"/.exec(prefix);
    if (match) return {kind:match[2],at:Date.parse(match[1])||0};
    end=start-1;
  }
  return null;
}

export function idleSince(bytes) {
  const e=lastEvent(bytes);
  return e && ['task_complete','turn_aborted'].includes(e.kind) ? e.at : 0;
}

export async function coordinatorIdle(thread,home=homedir()) {
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(home,'.codex/state_5.sqlite'),{readOnly:true});
  let file;
  try {
    const row=db.prepare('SELECT rollout_path FROM threads WHERE id=? AND archived=0 AND agent_path IS NULL').get(thread);
    if (!row) throw Error('Coordinator unavailable');
    file=rolloutPath(row.rollout_path,join(home,'.codex/sessions'));
  } finally {db.close();}
  let prior, kind, ended=0;
  const invalidate=()=>{prior=kind=undefined; ended=0; return false;};
  const checker=(now,after)=>{
    try {
      const stat=lstatSync(file,{bigint:true});
      if (!stat.isFile() || stat.nlink!==1n) return invalidate();
      const signature=[stat.ino,stat.size,stat.mtimeNs].join(':');
      if (prior!==signature) {
        const size=Number(stat.size);
        const bytes=Buffer.alloc(Math.min(size,1024*1024));
        const fd=openSync(file,'r');
        try {
          if (readSync(fd,bytes,0,bytes.length,size-bytes.length)!==bytes.length) return invalidate();
          const e=lastEvent(bytes);
          kind=e?.kind;
          ended=e && ['task_complete','turn_aborted'].includes(kind) ? e.at : 0;
        } finally { closeSync(fd); }
        prior=signature;
      }
      return ended>0 && ended>=after && now-ended>=90_000;
    } catch { return invalidate(); }
  };
  checker.aborted=()=>kind==='turn_aborted';
  return checker;
}

function slotSummary(slots) {
  return slots.map(({id,lane,direct})=>{
    if (!/^SLOT-\d{13}-\d+$/.test(id) || !(appIds.includes(lane)||lane==='main') ||
        (direct && !/^\d{3,4} to (?:main|\d{3,4})(?:, \d{3,4} to (?:main|\d{3,4}))*$/.test(direct)))
      throw Error('Invalid slot bundle');
    return id+' for '+lane+(direct?' ('+direct+')':'');
  }).join(', ');
}
const weeklyNotice='Weekly limit reached. Stop dispatch and use --finish.';
const quietRule='If the report confirms no actionable change, finish within 3 steps. Handle handoffs, alerts, decisions and uncertainty first. '+
  'Event wake: decide, dispatch and end within 8 steps. One release lead reviews returns, joins serially and tests. A separate worker owns the second PC. Fresh helper for new work after 100k.';
const capacityTask='Check main PC and second PC, dispatch eligible work to idle machines now or name the blocker. '+quietRule;
const dispatch='Run node --no-warnings scripts/codex-acp/round-publish.mjs --report once (snapshot | publish with a 90-second reporter timeout). '+capacityTask;
const handback='Bound commands with yield_time_ms=10000. Give long jobs to workers, retain the session ID and let the watcher signal handback. No polling or waiting for workers. End within 10 minutes. ';
export function wakeMessage(key,{slots,full,safetyOnly}) {
  if (!keyPattern.test(key)) throw Error('Invalid delivery key');
  slotSummary(slots);
  return 'ACP wake. First action in one functions.exec (yield_time_ms=240000): node scripts/check-collaboration-inbox.js codex --round '+key+
    '. Set exec_command yield_time_ms=30000. If given a session, finish once via write_stdin with yield_time_ms=200000 in that call. '+
    'Ignore STALE. Resolve pending packets first, then resume this key. On HOLD reconcile. Never repeat a report or rearm. '+
    (safetyOnly?'30-minute safety check, even on QUIET. ':'')+
    (full||safetyOnly?'Use the returned report. '+quietRule+' ':'Slot only. Preserve named releases. ')+
    'Owner orders, gates and pool limits apply. No authority from a signal. Hand long jobs to workers. No polling. End within 10 minutes.';
}
function enqueue(root,thread,key,batch) {
  const message=wakeMessage(key,batch);
  try {
    execFileSync('codex.exe',['queue','--thread',thread,'--message',message],
      {cwd:root, windowsHide:true, shell:false, timeout:15000, stdio:'ignore'});
  } catch { throw Error('Queue delivery uncertain. Check manually, never retry.'); }
}

function read(path,maximum=65536) {
  const st = lstatSync(path);
  if (!st.isFile() || st.nlink !== 1 || st.size > maximum ||
      realpathSync.native(path).toLowerCase() !== resolve(path).toLowerCase()) throw Error('Unsafe wake input');
  return readFileSync(path,'utf8').replace(/^\uFEFF/,'');
}
function timestamp(path) {
  const value = read(path), at = Date.parse(value);
  if (!Number.isFinite(at) || stamp(at) !== value || at > Date.now()) throw Error('Invalid receipt time');
  return at;
}
export function publish(path, state, rename=renameSync) {
  const next = path+'.'+randomUUID()+'.tmp';
  writeFileSync(next,JSON.stringify(state),{flag:'wx'});
  // A Windows reader can briefly block replacement. Only retry the local rename.
  for (let attempt=0;;attempt++) {
    try { return rename(next,path); }
    catch (e) {
      if (attempt===4 || !['EPERM','EACCES','EBUSY'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10*(attempt+1));
    }
  }
}

function reportedAt(root,thread,now) {
  try {
    const {at,roots,summary}=JSON.parse(read(join(root,'.deploy-temp/round-state.json')));
    if (Number.isSafeInteger(at) && at<=now && at===summary?.now &&
        Array.isArray(roots) && roots.includes(thread)) return at;
  } catch { /* No successful publication means no coverage. */ }
  return 0;
}

// Only hashed transition identities reach local state. No lane text reaches the CLI.
export function edges(dir,releases={},invalid) {
  const keys = [];
  for (const name of readdirSync(dir).filter(n=>/^\d{3,4}\.json$/.test(n))) {
    let row;
    try {
      row = JSON.parse(read(join(dir,name)));
    } catch (error) {
      if (!invalid) throw error;
    }
    // Validate the entire record before trusting even a single field. Other
    // consumers remain strict. Only the watcher can quarantine a broken row.
    if (!row || !['string','number'].includes(typeof row.lane) ||
        String(row.lane)+'.json' !== name || typeof row.mergeReady !== 'boolean' ||
        typeof row.decision !== 'string' || typeof row.question !== 'string' ||
        (row.state != null && typeof row.state !== 'string') ||
        (row.mergeReady && typeof row.sha !== 'string')) {
      if (!invalid) throw Error('Invalid lane status '+name);
      invalid.push(name.slice(0,-5));
      continue;
    }
    // Only the lane's current state can announce a release. Never infer one
    // from a planned next step, a changed timestamp, or an intermediate lock.
    const target=/(?:\breleased|(?:^|[.;|]|\bEND\b|\b\d{3,4})\s*release)\s+to\s+(main|\d{3,4})\b/i.exec(row.state)?.[1];
    if (target) releases[row.lane]=target.toLowerCase();
    if (row.mergeReady) keys.push(digest(row.lane+':ready:'+row.sha));
    for (const field of ['decision','question']) {
      if (row[field].trim()) keys.push(digest(row.lane+':'+field+':'+row[field].trim()));
    }
  }
  return keys;
}

// One approved v5 migration only. Pin the exact process, original shell's Codex host,
// start time and CLI, with at least two minutes of margin before its first due send.
function endLegacy(deadline) {
  const command = String.raw`
    $ErrorActionPreference = 'Stop'
    function Get-WakeProcess($id) { Get-CimInstance Win32_Process -Filter "ProcessId=$id" }
    $self = Get-WakeProcess $PID
    $caller = Get-WakeProcess $self.ParentProcessId
    $hostId = (Get-WakeProcess $caller.ParentProcessId).ParentProcessId
    $others = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
      $_.ProcessId -ne $caller.ProcessId -and $_.CommandLine -match '(round-wake|capacity-watch)\.mjs'
    })
    $p = Get-Process -Id 17680
    $handle = $p.Handle
    $old = Get-WakeProcess $p.Id
    if ($others.Count -ne 1 -or $others[0].ProcessId -ne $p.Id -or
      $old.CreationDate.ToUniversalTime().ToString('o') -cne '2026-12-13T13:38:41.3336920Z' -or
      $old.ExecutablePath -ne $caller.ExecutablePath -or
      $old.CommandLine -cne ('"'+$caller.ExecutablePath+'" --no-warnings .deploy-temp/wake-bundle-1633/scripts/codex-acp/round-wake.mjs --arm --replace-22628') -or
      (Get-WakeProcess $old.ParentProcessId).ParentProcessId -ne $hostId -or
      (Get-WakeProcess $hostId).Name -ne 'codex.exe' -or
      [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $env:ACP_IDLE_CUTOFF) { throw 'Legacy identity or idle window changed' }
    if (@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=17680').Count) { throw 'Legacy watcher busy' }
    Stop-Process -InputObject $p -ErrorAction Stop
    if (!$p.WaitForExit(5000) -or (Get-CimInstance Win32_Process -Filter 'ProcessId=17680')) { throw 'Legacy exit unverified' }
  `;
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],
    {windowsHide:true,timeout:15000,env:{...process.env,ACP_IDLE_CUTOFF:String(deadline)}});
}

export function verifyTransfer(active,dir,lock) {
  const cutoff=active.due-2*minute;
  if (active.pid!==17680 || active.id!=='3377699727777453' || lockId(lock)!==active.id ||
      !lstatSync(lock).isDirectory() || readdirSync(lock).length ||
      !Number.isSafeInteger(cutoff) || Date.now()>=cutoff ||
      active.pending && (!keyPattern.test(active.pending) || !active.queuedAt ||
        timestamp(join(dir,active.pending+'.claim'))!==active.firedAt))
    throw Error('Legacy lock or idle state unverified');
  for (const item of active.awaiting??[]) {
    if (!keyPattern.test(item.pending) || !item.queuedAt ||
        timestamp(join(dir,item.pending+'.claim'))!==item.firedAt) throw Error('Invalid outstanding key');
  }
  if (!active.activity?.positions || !active.activity.slots || !Array.isArray(active.ready))
    throw Error('Missing watcher cursors');
  return cutoff;
}

function outstanding(state,key) {
  const prior=(state.awaiting??[]).find(item=>item.pending===key);
  return state.pending===key ? state : prior;
}

export function restoreTransfer(latest,activity) {
  // The slot notification listener retains this object during replacement.
  const slots=activity.slots;
  Object.assign(slots,latest.activity.slots);
  Object.assign(activity,latest.activity,{slots});
  return {...latest,activity};
}

// A lock disappearing is a reason to check availability, never a grant.
// Only an explicit release plus the standing job authorization can admit work.
// An explicit owner/release-only wait can move aside. A deferred plan by
// itself says nothing about pending checks, catch-up, UI or other active work.
function onlyWait(row,status) {
  if (!row.head?.startsWith(status?.sha) || !status.sha || status.mergeReady) return;
  const blocker=status.blocker?.trim() || status.state?.trim() || '';
  const only=/^(?:(?:waiting|blocked|awaiting)\s+(?:on |for )?)?(?:only\s+(owner|release)\b|(owner|release)(?:\s+(?:answer|decision|step|approval))?[- ]only\b)/i.exec(blocker);
  if (!only || /\b(?:also|plus|and|pending tests|full gates|test slot)\b/i.test(blocker)) return;
  return (only[1]||only[2]).toLowerCase();
}

export function selectQueue({rows,landed=[],missing=[],queue=landingOrder},statuses) {
  if (missing.length) throw Error('Incomplete queue');
  const skipped=[];
  const candidates=[];
  for (const row of rows) {
    const id=row.id;
    if (!appIds.includes(id) || landed.includes(id)) continue;
    const status=statuses[id];
    const reason=onlyWait(row,status);
    if (reason) { skipped.push(id+' '+reason); continue; }
    const index=queue.indexOf(id);
    const started=row.plans?.started?.length>0;
    const ready=status?.mergeReady || started || row.plans?.done>0 || row.plans?.left===0;
    if (index<0 && !ready) continue; // never open a phase from a slot notice
    const bug=/\b(?:planner|agent|chat)\b/i.test(status?.state+' '+status?.next) &&
      /\b(?:bug|regression|defect|fix)\b/i.test(status?.state+' '+status?.next);
    candidates.push({id,index:index<0 ? queue.length : index,started,bug,
      left:row.plans?.left??Infinity,since:Date.parse(status?.waitingSince??status?.time)||Infinity});
  }
  candidates.sort((a,b)=>a.index-b.index || Number(b.started)-Number(a.started) ||
    Number(b.bug)-Number(a.bug) || a.left-b.left || a.since-b.since || a.id.localeCompare(b.id));
  return {lane:candidates[0]?.id,skipped};
}

export function queueHead(root,event) {
  const statuses={};
  for (const id of appIds) {
    const file=join(root,'.planning/workstreams/dev/lanes',id+'.json');
    if (!existsSync(file)) continue;
    const row=JSON.parse(read(file));
    if (String(row.lane)!==id || !/^[a-f0-9]{7,40}$/i.test(row.sha)) throw Error('Unverified queue');
    statuses[id]=row;
  }
  const inventory=appProgress(root,statuses);
  const {lane,skipped}=selectQueue(inventory,statuses);
  event.skipped=skipped;
  // A fresh explicit release takes precedence over an inferred recipient. If
  // the target differs, leave the named release intact for the coordinator.
  for (const row of Object.values(statuses)) {
    const stamp=Date.parse(row.time);
    if (!(stamp>=event.at-minute && stamp<=Date.now())) continue;
    const target=/\brelease(?:d)?\s+to\s+(main|\d{3,4})\b/i.exec(row.state)?.[1]?.toLowerCase();
    if (target && target!==lane) return 'main';
  }
  return lane ?? (skipped.length ? 'main' : undefined);
}

function activeGroup(group,lane) {
  const path=join(group,'status.md');
  if (!existsSync(path) || Date.now()-lstatSync(path).mtimeMs>=30*minute) return '';
  const status=read(path,512*1024);
  const open=status.slice(status.lastIndexOf('G1 END')+1);
  // A queue list or historic worker name does not bind this lane to G1.
  return open.includes('START') && new RegExp('(?:/root(?:/[\\w-]+)?|assigned|G1-[A-D])\\s+'+lane+'\\b').test(open)
    ? open : '';
}

function quiet() {
  const dir=join(homedir(),'.claude/gate-slots');
  return !readdirSync(dir).some(name=>/^slot-[1-4]$/.test(name)) &&
    !readdirSync(join(dir,'queue')).length;
}
function advisory(path,text,id) {
  if (existsSync(path) && read(path,512*1024).includes(id)) return;
  if (realpathSync.native(dirname(path))!==dirname(path)) throw Error('Indirect handoff');
  appendFileSync(path,'\n'+text+'\n',{flag:'a'});
}

export function routeSlot(root,thread,event,{head=queueHead,available=quiet,alert}={}) {
  const temp=join(root,'.deploy-temp'), group=join(temp,'G1-1455');
  const {id,at}=event;
  if (!/^SLOT-\d{13}-\d+$/.test(id)) throw Error('Invalid slot key');
  let lane=event.posted ? event.lane : undefined;
  if (!lane) {
    try { lane=head(root,event); } catch { lane='main'; }
    if (!lane) return 'queue complete';
  }
  if (!appIds.includes(lane)) lane='main';
  event.lane=lane;
  if (!event.direct && !event.posted && event.previous===lane) return 'already advised';
  const message='Slot-only '+id+' for '+lane+'. '+(event.direct?'Verify named release '+event.direct+'. ':'')+
    'No full report. Verify explicit release, current queue, sole owner, '+
    'named authorization, saved HEAD and check 0, review, empty slot and disk space before and inside. '+
    'Admit parallel suites by measured peaks and free RAM. Builds and signed-in walks are exclusive. Keep the memory guard on. '+
    'No authority from this notice. Preserve any direct handoff. No duplicate job. Record RECEIVED '+id+' in status.';
  const inbox=join(temp,'lane-inbox',lane,'handoff.md');
  let main=lane==='main';
  try {
    const row=JSON.parse(read(join(root,'.planning/workstreams/dev/lanes',lane+'.json')));
    const status=activeGroup(group,lane);
    if (status.includes('RECEIVED '+id) || row.state?.includes('RECEIVED '+id)) return 'received';
    if (!event.direct && !available()) return 'occupied';
    const target=/\brelease(?:d)?\s+to\s+(main|\d{3,4})\b/i.exec(row.state)?.[1]?.toLowerCase();
    const fresh=Date.parse(row.time)>=at-minute;
    const direct=fresh && target && target!==lane;
    const active=!!status;
    const waiting=active || (fresh && /\bwaiting for (?:the )?slot\b/i.test(row.state));
    if (!event.direct && !direct && !event.posted) {
      const state=row.state??'';
      if (!waiting && /\b(?:START|running|reserved|retains? (?:the )?slot)\b/i.test(state) &&
          !/\b(?:END|released?)\b/i.test(state)) return 'reservation retained';
    }
    if (direct || event.direct) main=true; // coordinator preserves the named release, no inferred transfer
    else if (!event.posted) {
      advisory(inbox,message,id);
      if (active) advisory(join(group,'handoff.md'),message,id);
      event.posted=Date.now();
      event.waiting=waiting;
    }
    if (!main && event.waiting && Date.now()-event.posted<15000) return 'waiting';
  } catch { main=true; }
  // Queue through the idle-gated dispatcher only. Tests may supply an isolated sink.
  if (!alert) return 'slot buffered';
  const claim=join(temp,'receipt-notices',id+'.alert');
  if (existsSync(claim)) return 'alert already claimed';
  writeFileSync(claim,stamp(Date.now()),{flag:'wx'});
  try {
    alert(root,thread,'ACP SLOT ONLY. First check the collaboration inbox. No full round or snapshot. '+
      'Verify any direct release and dispatch only the authorized waiting lead if eligible. '+
      'Do not launch a test from this signal. '+message+
      (event.skipped?.length?' Report the exact outstanding need from each lane status. Skipped '+event.skipped.join(', ')+'.':''));
    return 'slot alert queued';
  } catch { return 'slot alert unconfirmed'; }
}

function scanInbox(root) {
  return execFileSync(process.execPath,['--no-warnings','scripts/check-collaboration-inbox.js','codex'],
    {cwd:root,windowsHide:true,encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe'],
      env:{...process.env,COLLABORATION_SCANNER_NO_AUDIT:'1',AI_CONTENT_COLLAB_ROOT:root,GIT_OPTIONAL_LOCKS:'0'}});
}

// Defer only the extra wake. The scanner still handles every packet first
// on the next turn. Unknown formats, edits and receipt problems stay urgent.
function lowNotice(root,binding,output) {
  const match=/^  Expected review binding: Packet-SHA256: (Claude out\/[\w .-]+\.md) ([a-f0-9]{64})$/.exec(binding);
  if (!match||!output.split(/\r?\n/).includes('- [NEW] '+match[1])) return false;
  try {
    const file=join(root,match[1]),stat=lstatSync(file);
    if (!stat.isFile()||stat.nlink!==1||stat.size>65536||realpathSync.native(file)!==file) return false;
    const bytes=readFileSync(file);
    if (digest(bytes)!==match[2]) return false;
    const text=bytes.toString('utf8');
    return /^(?:\uFEFF)?(?:# [^\r\n]+\r?\n)?\s*Urgency: low(?=[.\r\n]|$)/.test(text)&&
      text.match(/Urgency:/gi)?.length===1;
  } catch { return false; }
}
function pollInbox(root,state,now,inbox) {
  if (!inbox || now-(state.inboxCheckedAt??0)<(state.inboxFailed?1:9)*minute) return;
  state.inboxCheckedAt=now;
  try {
    const output=inbox(root).trim();
    const count=output ? Number(/^COLLABORATION INBOX: (\d+) pending Claude packet/.exec(output)?.[1]) : 0;
    if (!Number.isSafeInteger(count)) throw Error('Unknown inbox response');
    const bindings=output.match(/^  Expected review binding: Packet-SHA256: .+$/gm)??[];
    const safe=count&&bindings.length===count&&!/‼|\[(?!NEW\])(?:RECEIPT|REWRITTEN)/.test(output);
    const urgent=safe?bindings.filter(b=>!lowNotice(root,b,output)):bindings;
    state.deferredInbox=!!safe&&urgent.length<count;
    const ids=!count ? [] : bindings.length===count ? urgent.map(digest) : [digest(output)];
    if (!ids.length) state.inboxAt=0;
    else if (ids.some(id=>!state.inboxIds?.includes(id))) state.inboxAt=now;
    state.inboxIds=ids;
    state.inboxFailed=false;
  } catch { state.inboxFailed=true; } // Keep existing pending signals; retry quietly in a minute.
}

// The scanner invokes this only after checking the authoritative inbox. There is
// no direct --round CLI mode on the watcher and no supervisor startup on pickup.
export function runDelivery(root,key) {
  if (root!==launchRoot(script)) throw Error('Require the local dev inbox');
  if (!keyPattern.test(key)) throw Error('Invalid delivery key');
  return watchRounds(['--round',key],{
    root,thread:coordinator(process.env),check:verify,foreground:true,
    report:()=>execFileSync(process.execPath,['--no-warnings','scripts/codex-acp/round-publish.mjs','--report'],{
      cwd:root,windowsHide:true,encoding:'utf8',timeout:100000,killSignal:'SIGKILL',
      maxBuffer:256*1024,stdio:['ignore','pipe','pipe']
    })
  });
}

async function completeDelivery({root,thread,check,sleep,report},id,batch) {
  let output='',failure,renewal,publishing=false;
  const full=batch.full || batch.safetyOnly;
  try {
    if (full) {
      check(root,thread);
      assertActiveHandover(root,Date.now());
      publishing=true;
      output=report().trimEnd();
      if (!output) throw Error('Missing report');
    }
  } catch (error) {
    const reason=!publishing?'':error?.code==='ETIMEDOUT'?'Publisher timed out.':error?.code==='ENOBUFS'?
      'Publisher output too large.':publishReason(error?.status);
    failure=['HOLD. Pickup confirmed but publication unconfirmed.',reason,'Reconcile before retrying.'].filter(Boolean).join(' ');
  }
  // Even a reporter failure must leave the live watcher covered. Pin its lock
  // and never start another instance, replay a report or claim a newer key.
  try {
    renewal=await watchRounds(['--arm'],{root,thread,check,sleep,foreground:true,expectedId:id});
  } catch {
    renewal='HOLD. Watcher renewal unconfirmed. Reconcile manually.';
    failure??='Pickup confirmed. Do not repeat this delivery.';
  }
  if (failure) throw Error([output,failure,renewal].filter(Boolean).join('\n'));
  const slots=batch.slots.length?'Verify explicit handoffs '+slotSummary(batch.slots)+'. Preserve existing ownership and all gates. ':'';
  const task=full?capacityTask:'Slot only. Verify direct release and dispatch only an authorized waiting lead if eligible.';
  return [output,renewal,renewal===weeklyNotice?'':slots+task].filter(Boolean).join('\n');
}

export const safetyFiles={
  rules:'.planning/codex/tick-wake-rules.json',
  state:'.deploy-temp/tick-watch/codex-safety.json'
};

export function safetyGate(root,{script=join(root,'scripts/framework/tick-watch.mjs'),timeoutMs=180_000,node=process.execPath}={}) {
  const rules=join(root,safetyFiles.rules);
  if (!existsSync(rules)) return Promise.resolve(0);
  const cmd='"'+process.execPath+'" --no-warnings scripts/codex-acp/round-report.mjs';
  const args=['--no-warnings',script,'--once','--root',root,'--cmd',cmd,
    '--state',join(root,safetyFiles.state),'--rules',rules,'--timeout','150'];
  return new Promise(resolve=>{
    let timer, done=false;
    function finish(code) {
      if (done) return;
      done=true;
      clearTimeout(timer);
      resolve(Number.isInteger(code)?code:1);
    }
    try {
      const child=spawn(node,args,{cwd:root,windowsHide:true,shell:false,stdio:'ignore'});
      child.once('error',()=>finish(1));
      child.once('exit',finish);
      timer=setTimeout(()=>{
        try { child.kill(); } catch { /* a failed stop still requires a wake */ }
        finish(1);
      },timeoutMs);
    } catch { finish(1); }
  });
}

// An active turn, a full report or a quiet gate can cover the safety wake. None
// of those checks free space. Keep the same grid, independent of chat delivery.
// The tool that removes is your own (the source project's is bound to its folders): "cleanupTool" in .planning/acp-limits.json, a path from
// the main checkout, or ACP_CLEANUP_TOOL. Called with --keeper --run it frees what it can prove safe, never by force, and prints one JSON line:
// {"trees":0-1,"builds":0-4,"media":0-256,"bytes":N,"kept":{"reason":N}}. Without a tool the line says so; under 58 GiB it is an alarm.
const GiB=2**30;
export function cleanupTool(root) {
  let name=process.env.ACP_CLEANUP_TOOL;
  if (!name) try { name=JSON.parse(readFileSync(join(root,'.planning/acp-limits.json'),'utf8')).cleanupTool; }
  catch (e) { if (e.code!=='ENOENT') throw e; }
  return typeof name==='string'&&name?resolve(root,name):undefined;
}
async function runKeeper(root,tool) {
  const {stdout}=await promisify(execFile)(process.execPath,['--no-warnings',tool,'--keeper','--run'],
    {cwd:root,windowsHide:true,timeout:240000,maxBuffer:16384,encoding:'utf8'});
  return JSON.parse(stdout);
}
export async function diskRound(root,{freeBytes=()=>{
  const fs=statfsSync(root);
  return fs.bavail*fs.bsize;
},execute}={},onStart=()=>{}) {
  const bytes=()=>{
    const n=freeBytes();
    if (!Number.isSafeInteger(n)||n<0) throw Error('Free disk unknown');
    return n;
  };
  const gb=n=>(n/GiB).toFixed(2);
  let before;
  try {
    before=bytes();
    if (before>=65*GiB) return '';
    const tool=execute?undefined:cleanupTool(root);
    if (!execute&&!tool) return (before<58*GiB?'ALARM ':'')+'DISK '+gb(before)+' GiB free, no cleanup tool is set (cleanupTool in .planning/acp-limits.json)';
    onStart();
    const {trees,builds,media,bytes:removed,kept}=await (execute??runKeeper)(root,tool);
    const count=n=>Number.isSafeInteger(n)&&n>=0;
    if (![trees,builds,media,removed].every(count)||trees>1||builds>4||media>256||
        !kept||typeof kept!=='object'||Array.isArray(kept)||Object.keys(kept).length>32||
        Object.entries(kept).some(([k,n])=>!/^[a-z-]{1,24}$/.test(k)||!count(n))) throw Error('Invalid cleanup receipt');
    const after=bytes();
    const reasons=Object.entries(kept).map(([k,n])=>k+' '+n).join(', ')||'none';
    return (after<58*GiB?'ALARM ':'')+'DISK '+gb(before)+' to '+gb(after)+' GiB free, removed '+
      trees+' tree(s), '+builds+' build(s), '+media+' media, '+gb(removed)+' GiB files, kept '+reasons;
  } catch (e) {
    // Neither child output nor paths belong in a wake.
    return 'ALARM DISK '+(before===undefined?'measurement failed':gb(before)+' GiB free, cleanup failed'+
      (e?.killed?' (timeout)':Number.isInteger(e?.code)?' (exit '+e.code+')':''))+', inspect the log of your cleanup tool';
  }
}

export async function watchRounds(args, {root, thread, check, send, retire, observe, idle, inbox, gate, disk, supervisorPid, recovery=false, foreground=false, handoff, sleep = delay, log = console.log, report, expectedId}) {
  const [mode, key] = args;
  const replace = mode === '--arm' && key === '--replace-17680' && args.length === 2;
  const automatic = mode === '--round' && foreground && typeof report==='function';
  const ack = (mode === '--ack' || automatic) && keyPattern.test(key) && args.length === 2;
  const finish = mode === '--finish' && args.length === 1;
  if (foreground && replace) throw Error('Replacement requires a supervisor');
  if (!replace && !ack && !finish && !(mode === '--arm' && args.length === 1))
    throw Error('Usage: round-wake.mjs --arm [--replace-17680] | --ack EXACT_DELIVERED_KEY | --finish');
  const dir = join(root,'.deploy-temp','receipt-notices');
  const lanes = join(root,'.planning/workstreams/dev/lanes');
  const lock = join(dir,'capacity-watch.lock'), file = join(dir,'round-wake.json');
  const get = () => existsSync(file) ? JSON.parse(read(file)) : null;
  const clear = async () => {
    const live = await capacity(['--pending'],{root,thread,signal:guardedSignal});
    if (live !== 'No outstanding capacity signal') throw Error('Unconfirmed legacy pickup '+live);
  };
  check(root,thread);
  await clear();
  const owner = digest(thread);
  let active = get(), monitor, transferred=false;
  if (automatic && !outstanding(active??{},key)) return 'STALE. No matching queued key.';
  if (expectedId && active?.id!==expectedId) throw Error('Watcher changed before renewal');
  const summary = s => 'WAKE armed until '+localHm(s.armedUntil)+' local time, PID '+s.pid+', due '+localHm(s.due)+
    ', on time '+s.onTime+', pending '+(s.pending ?? 'clear');
  const renewPath = id => join(dir,'renew-'+id+'.json');
  if (finish && (!existsSync(lock) || !(active?.activity?.weeklyStopUntil>Date.now()) ||
      active.pending || active.awaiting?.length)) throw Error('Weekly stop unavailable or pickup pending');
  if (existsSync(lock) && active) {
    if (active.owner !== owner || active.id !== lockId(lock) || !Number.isSafeInteger(active.armedUntil) ||
        active.armedUntil <= Date.now() || !Number.isSafeInteger(active.heartbeat) ||
        !Number.isSafeInteger(active.pid) || active.pid<=0 ||
        active.heartbeat > Date.now() || Date.now()-active.heartbeat > minute) throw Error('Ambiguous watcher');
    process.kill(active.pid,0);
    if (replace) {
      // Subscribe before the swap, but do not publish or send until exclusive acquisition.
      const cutoff=verifyTransfer(active,dir,lock);
      const activity=structuredClone(active.activity);
      monitor=await observe(root,thread,activity);
      try {
        // Subscribe first. Check metadata readability without consuming any new edge.
        monitor.sample();
        retire(cutoff);
        await clear();
        const latest=get();
        if (latest.owner!==owner || latest.id!==active.id || latest.pid!==active.pid)
          throw Error('Watcher changed during transfer');
        verifyTransfer(latest,dir,lock);
        active=restoreTransfer(latest,activity);
        renameSync(lock,join(dir,'ended-v5-'+active.id+'.lock'));
        transferred=true;
      } catch (error) { monitor.close(); throw error; }
    }
  } else if (replace) throw Error('Legacy lock or idle state unverified');
  if (existsSync(lock) && active && !transferred) {
    const requestAt = Date.now();
    let batch;
    if (ack) {
      const target=outstanding(active,key);
      if (!target?.queuedAt || timestamp(join(dir,key+'.claim')) !== target.firedAt) throw Error('No matching queued key');
      if (automatic) {
        batch=target.batch;
        if (!Number.isSafeInteger(target.queuedAt) || target.queuedAt<target.firedAt || target.queuedAt>requestAt ||
            Number(key.split('-')[1])!==target.firedAt || typeof batch?.full!=='boolean' || typeof batch.safetyOnly!=='boolean' ||
            !Array.isArray(batch.slots) || (!batch.full && !batch.safetyOnly && !batch.slots.length))
          throw Error('Unverified queued delivery');
        slotSummary(batch.slots);
      }
      try { writeFileSync(join(dir,key+'.ack'),stamp(Date.now()),{flag:'wx'}); }
      catch (error) {
        if (automatic && error.code==='EEXIST') return 'STALE. Pickup already claimed.';
        throw error;
      }
    } else {
      if (expectedId && active.activity?.weeklyStopUntil>Date.now()) return weeklyNotice;
      publish(renewPath(active.id),{owner,at:requestAt,...(finish?{finish:true}:{})});
    }
    // Return only after the running watcher itself has persisted the pickup or renewal.
    const expiry = Date.now()+15000;
    while (Date.now() < expiry) {
      await sleep(200);
      const current = get();
      if (active.id !== current?.id || current.owner !== owner) throw Error('Watcher changed');
      if (finish) {
        if (current.armedUntil<=Date.now() && !existsSync(lock)) return 'Weekly limit reached. Watcher stopped.';
        continue;
      }
      if (ack ? !outstanding(current,key) : current.renewedAt >= requestAt) {
        if ((automatic || expectedId) && (lockId(lock)!==active.id || current.pid!==active.pid ||
            !(current.armedUntil>Date.now()))) throw Error('Watcher changed during pickup');
        if (automatic) {
          if (active.pending===key && current.lastAck!==key) throw Error('Pickup unconfirmed. Reconcile manually.');
          return completeDelivery({root,thread,check,sleep,report},active.id,batch);
        }
        const quiet=ack && active.pending===key && active.batch?.safetyOnly && !current.urgent &&
          !current.pending && !current.slotQueue?.length && !current.slotBacklog?.length;
        // A pre-upgrade watcher still instructs the coordinator to skip a
        // literal QUIET pickup. Never return that obsolete signal.
        return (ack ? 'Pickup acknowledged '+key+'. ' : '')+
          (quiet?'Safety check. ':'')+(ack&&active.pending===key&&active.batch?.full?dispatch+' '+handback:'')+summary(current);
      }
    }
    throw Error('Watcher response unconfirmed. Reconcile manually.');
  }
  if (ack || (active?.pending && (!active.queuedAt || active.owner!==owner)))
    throw Error('No matching live pickup. Reconcile manually.');
  // The detached host may exit between the CLI liveness check and renewal.
  // Never take over its lease in the coordinator's foreground command.
  if (foreground || finish) throw Error('Supervisor unavailable. Reconcile the watcher before re-arming.');
  if (recovery && (active?.owner!==owner || !(active.armedUntil>Date.now()))) throw Error('Recovery lease expired');
  mkdirSync(lock);
  const start = Date.now(), id = lockId(lock);
  const verifyLock = () => { if (lockId(lock) !== id) throw Error('Watch lock changed'); };
  const state = {due:start+interval,onTime:0,onTimeAt:[],pending:null,ready:[],activity:{},awaiting:[],
    ...(active?.owner===owner ? active : {}),pid:process.pid,id,owner,armedUntil:start+limit,heartbeat:start,renewedAt:start};
  state.supervisorPid=supervisorPid;
  state.shiftVersion=supervisorPid?1:0;
  const shiftFile=join(dir,'shift-request.json');
  let seenRequest;
  if (recovery) {
    // A restart is not an owner renewal or a new turn. Keep the idle cursor.
    state.renewedAt=active.renewedAt;
    state.armedUntil=active.armedUntil;
    state.restarts=(active.restarts??0)+1;
    state.restartedAt=start;
  }
  // Keep actual deliveries and their ACKs across recovery, but retire old
  // unsent slot advisories. Only explicitly supplied legacy adapters use them.
  if (!handoff) { state.slotBacklog=[]; state.slotQueue=[]; }
  state.slotBacklog??=[];
  let last = start, previousLog;
  let run=null;
  state.diskDue??=state.due;
  let diskResult=state.diskStarted?'ALARM DISK interrupted cleanup, verify its receipt':undefined;
  try {
    await clear();
    idle??=await coordinatorIdle(thread);
    monitor??=await observe?.(root,thread,state.activity);
    for (;;) {
      const now = Date.now();
      if (now < last || now-last > minute+poll) throw Error('Stale round timer');
      last = now;
      if (now >= state.armedUntil) return 'Three-hour limit reached. Reconcile before re-arming.';
      verifyLock();
      assertActiveHandover(root,start);
      const renewal = renewPath(id);
      if (existsSync(renewal)) {
        let request;
        try { request=JSON.parse(read(renewal)); } catch { /* An unreadable renewal can never extend a lease. */ }
        if (request?.owner===owner && Number.isSafeInteger(request.at) && request.at<=Date.now() && request.at > state.renewedAt) {
          if (request.finish && state.activity.weeklyStopUntil>now && !state.pending && !state.awaiting.length) {
            state.armedUntil=now;
            publish(file,state);
            return 'Weekly limit reached. Watcher stopped.';
          }
          state.renewedAt = request.at;
          state.armedUntil = request.at + limit;
        }
      }
      const named={};
      const invalid=[];
      const ready = edges(lanes,named,invalid);
      state.invalidLanes=invalid;
      // Remember an already handled release across a transient parse error.
      // A broken record must neither create nor replay a direct handoff.
      for (const id of invalid) if (state.named?.[id]) named[id]=state.named[id];
      const direct=Object.entries(named).filter(([lane,to])=>state.named && state.named[lane]!==to)
        .map(([lane,to])=>lane+' to '+to).join(', ');
      state.named=named;
      const releases=state.activity.releases??0, finishes=state.activity.finishes??0;
      const changed=monitor?.sample();
      const freed=(state.activity.releases??0)>releases;
      if (handoff && (freed || direct)) {
        state.slotQueue??=[];
        state.slotQueue.push({id:'SLOT-'+now+'-'+(state.activity.releases??0),at:now,direct});
        publish(file,state);
      }
      if (handoff && state.slotQueue?.length) {
        const event=state.slotQueue[0];
        event.previous=state.slotAdvisory??(state.lastSlot?.outcome!=='occupied'?state.lastSlot?.lane:undefined);
        check(root,thread);
        verifyLock();
        const outcome=handoff(root,thread,event);
        if (outcome==='slot buffered' && !state.slotBacklog.some(item=>item.id===event.id)) {
          state.slotBacklog.push({id:event.id,lane:event.lane,direct:event.direct});
        }
        if (outcome!=='waiting') {
          state.lastSlot={...state.slotQueue.shift(),outcome};
          if (outcome!=='occupied') state.slotAdvisory=event.lane;
        }
      }
      if ((changed && (!freed || (state.activity.finishes??0)>finishes)) || ready.some(edge=>!state.ready.includes(edge))) state.urgentAt=now;
      const covered=reportedAt(root,thread,now);
      if (diskResult!==undefined) {
        state.diskStarted=0;
        state.diskLine=diskResult;
        diskResult=undefined;
        if (state.diskLine) log(state.diskLine);
        if (state.diskLine.startsWith('ALARM ')) state.urgentAt=now;
      }
      if (!state.diskStarted && now>=state.diskDue) {
        state.diskDue+=interval*(1+Math.floor((now-state.diskDue)/interval));
        diskRound(root,disk,()=>{
          state.diskStarted=now;
          publish(file,state); // persist only actual starts, never replay after interruption
        }).then(line=>{diskResult=line;});
      }
      const workerUrgent=state.urgentAt ? state.urgentAt>covered : !state.inboxAt && !!state.urgent;
      pollInbox(root,state,now,inbox);
      if (state.inboxAt<=covered) state.inboxAt=0;
      state.urgent=workerUrgent || !!state.inboxAt;
      if (!state.urgent) state.urgentAt=0;
      state.ready = ready;
      state.awaiting = state.awaiting.filter(item=>{
        const file=join(dir,item.pending+'.ack');
        if (!existsSync(file)) return true;
        const picked=timestamp(file);
        if (picked<item.queuedAt) throw Error('Invalid earlier pickup');
        state.pickedAt=Math.max(state.pickedAt??0,picked);
        return false;
      });
      if (state.pending) {
        const path = join(dir,state.pending);
        if (timestamp(path+'.claim') !== state.firedAt) throw Error('Claim changed');
        if (existsSync(path+'.ack')) {
          const picked = timestamp(path+'.ack');
          if (picked < state.queuedAt) throw Error('Invalid pickup');
          state.pickedAt=Math.max(state.pickedAt??0,picked);
          if (picked > (state.scheduled || state.firedAt) + minute) {
            state.onTime = 0;
            state.onTimeAt = [];
          } else if (state.scheduled) {
            state.onTime++;
            state.onTimeAt = [...state.onTimeAt,picked].slice(-2);
          }
          state.lastAck = state.pending;
          state.pending = null;
        }
        if (state.pending && state.scheduled && now-state.scheduled>minute) {
          state.onTime = 0;
          state.onTimeAt = [];
        }
      }
      // Only a completed owner-visible report can cover a pending full round.
      // Slot handoffs continue independently. All chat alerts share one key and one idle check.
      const window=5*minute;
      const lastRound=Math.max(covered,state.lastFull??Math.max(state.firedAt??0,state.queuedAt??0));
      if (covered>=state.due) {
        state.due+=interval*(1+Math.floor((covered-state.due)/interval));
        state.onTime=0;
        state.onTimeAt=[];
      }
      // Only a final idle read can accept a quiet result. A failed or
      // interrupted check leaves the persisted wake in place until delivery.
      if (state.gateWake && state.gateWake!==state.due) state.gateWake=0;
      if (run?.done) {
        if (run.due!==state.due) {
          log('Safety check superseded for '+localHm(run.due)+' local time');
          run=null;
        } else if (run.code!==3) run=null;
      }
      const timed=now>=state.due;
      const full=timed || state.urgent;
      const allowed=!full || (now-lastRound>=window && (timed || state.due-now>=window));
      const after=Math.max(state.renewedAt,state.pickedAt??0,state.queuedAt??0);
      if (!state.pending && !state.awaiting.length && !state.slotQueue?.length &&
          (full || state.slotBacklog.length) && allowed && idle(now,after)) {
        check(root,thread);
        await clear();
        verifyLock();
        const firedAt=Date.now();
        if (firedAt>=state.armedUntil) throw Error('Watch expired');
        if (idle(firedAt,after)) { // user activity during verification wins
          const wakeRequired=state.gateWake===state.due && run?.due!==state.due;
          const gateNow=!!gate && timed && !state.urgent && !state.deferredInbox && !state.slotBacklog.length &&
            !wakeRequired && !idle.aborted?.() && state.armedUntil-firedAt>60*minute;
          if (gateNow) {
            if (!run) {
              const r=run={due:state.due,launchedAt:firedAt,done:false};
              const settle=code=>{r.code=code;r.done=true;};
              // tick-watch may save a fingerprint before we see its exit.
              // A restart loses run, so it must wake without checking again.
              state.gateWake=r.due;
              publish(file,state);
              log('Safety check for '+localHm(r.due)+' local time');
              try { Promise.resolve(gate(root)).then(settle,()=>settle(1)); } catch { settle(1); }
            } else if (run.done && run.code===3 && run.due===state.due) {
              // An idle wait can span another deadline. Check that one afresh.
              state.due+=interval*(1+Math.floor((run.launchedAt-state.due)/interval));
              state.gateWake=0;
              state.onTime=0;
              state.onTimeAt=[];
              run=null;
              log('Safety check quiet, next due '+localHm(state.due)+' local time');
            }
          } else {
            const next='ROUND-'+firedAt+'-'+randomUUID().slice(-12);
            const batch={full,slots:state.slotBacklog,safetyOnly:timed && !state.urgent && !state.slotBacklog.length};
            const scheduled=timed ? state.due : null;
            if (timed) {
              if (firedAt-state.due>minute) {state.onTime=0;state.onTimeAt=[];}
              state.due+=interval*(1+Math.floor((firedAt-state.due)/interval));
            }
            writeFileSync(join(dir,next+'.claim'),stamp(firedAt),{flag:'wx'});
            Object.assign(state,{urgent:false,urgentAt:0,inboxAt:0,gateWake:0,pending:next,scheduled,firedAt,queuedAt:null,
              lastFull:full?firedAt:lastRound,slotBacklog:[],batch});
            publish(file,state);
            send(root,thread,next,batch);
            state.queuedAt=Date.now();
            if (full) state.lastFull=state.queuedAt;
          }
        }
      }
      state.heartbeat = Date.now();
      publish(file,state);
      if (now === start || previousLog !== state.pending) log(summary(state));
      previousLog = state.pending;
      // Only a supervised source can release the dispatch lease. A bad or
      // stale offer must never delay the next timer or stop this watcher.
      if (supervisorPid && existsSync(shiftFile)) {
        let next;
        try {
          const signature=digest(read(shiftFile,1024));
          if (seenRequest!==signature) {
            seenRequest=signature;
            next=await requestedShift(root,state,Date.now());
          }
        } catch { log('Shift declined. Keep the existing coordinator.'); }
        if (next) {
          check(root,thread);
          await clear();
          verifyLock();
          const retired=retiredLaneIds(root,state),at=Date.now();
          let settled=!existsSync(renewal);
          if (!settled) try {
            const last=JSON.parse(read(renewal));
            settled=last.owner===owner && last.at===state.renewedAt && !last.finish;
          } catch { /* a concurrent or invalid renewal wins */ }
          if (settled && at<state.armedUntil && quietBoundary(state,at,retired) &&
              idle(at,after) && !idle.aborted?.()) {
            publish(file,next);
            return 'Shift recorded. Source dispatcher released.';
          }
        }
      }
      await sleep(Math.max(1,Math.min(poll,state.armedUntil-Date.now())));
    }
  } finally { monitor?.close(); verifyLock(); rmdirSync(lock); }
}

export function launchRoot(path) {
  const root=process.env.ACP_MAIN_REPO||'<REPO>'; // private path replaced: set ACP_MAIN_REPO
  const installed=join(root,'scripts/codex-acp/round-wake.mjs');
  const staged=join(root,'.deploy-temp/wake-bundle-1633/scripts/codex-acp/round-wake.mjs');
  if (![installed,staged].includes(path) || realpathSync.native(path)!==path)
    throw Error('Run only the verified watcher from local dev');
  if (path===staged) {
    for (const name of ['round-events','round-report','capacity-watch','watch-receipt','delivery-alarm']) {
      const current=join(dirname(installed),name+'.mjs');
      const copy=join(dirname(staged),name+'.mjs');
      if (digest(read(current))!==digest(read(copy))) throw Error('Stale watcher dependency '+name);
    }
  }
  return root;
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  try {
    const root = launchRoot(script);
    const args=process.argv.slice(2),thread=coordinator(process.env);
    const supervised=process.env.ACP_WAKE_PARENT===String(process.ppid);
    const dir=join(root,'.deploy-temp','receipt-notices');
    let start=!supervised && args.length===1 && args[0]==='--arm';
    if (start && existsSync(join(dir,'capacity-watch.lock'))) {
      const current=JSON.parse(read(join(dir,'round-wake.json')));
      if (!Number.isSafeInteger(current.pid) || current.pid<=0) throw Error('Invalid watcher PID');
      try { process.kill(current.pid,0); start=false; }
      catch (error) { if (error.code!=='ESRCH') throw error; }
    }
    if (start) {
      verify(root,thread);
      const row=await armDetached(root,thread);
      console.log('WAKE armed until '+localHm(row.armedUntil)+' local time, PID '+row.pid+', supervisor '+row.supervisorPid+', heartbeat confirmed');
    } else {
      console.log(await watchRounds(args, {
        root,thread,check:verify,send:enqueue,retire:endLegacy,observe,inbox:scanInbox,gate:safetyGate,
        supervisorPid:supervised?process.ppid:undefined,foreground:!supervised,
        recovery:supervised && process.env.ACP_WAKE_RECOVERY==='1'
      }));
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
