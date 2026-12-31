// Read local metadata and signed receipts. Compare diagnostic scripts only
// as bounded byte buffers. Never emit commands or job output.
import {lstatSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';

const minute=60000, hour=60*minute;
const recent=(now,at,limit)=>now>=at && now-at<limit;
function metadata(path,limit=4096) {
  const stat=lstatSync(path);
  if (!stat.isFile()||stat.nlink!==1||stat.size>limit) throw Error('Invalid marker');
  return {text:readFileSync(path,'utf8').trim(),at:stat.mtimeMs};
}
const laneId=value=>/(?:^|[-_])(?:sync|lane|lead|phase)?(\d{3,4})(?=[-_.]|$)/i.exec(value)?.[1];
const preparation=/(?:^|[-_])(?:sync|proj(?:ection)?|transfer|prep(?:are)?|probe|handoff|admission|manifest|upload|download|inventory|stage|preflight|pack|status|monitor|evidence|outbox|diag|cancel)\d*(?=$|[-_])/i;

// Full-suite names carry a commit prefix instead of a lane. Only a complete
// signed projection or sync for the same full SHA establishes that mapping.
function syncedLane(dir,sent,head) {
  const lanes=new Set();
  for (const file of sent) {
    const match=/^\d{8}-\d{6}-acp-g2-(?:proj|sync)(\d{3,4})-([a-f0-9]{10})(?:-verify)?\.ps1$/.exec(file);
    if (!match||!head.startsWith(match[2])) continue;
    const path=join(dir,'results',file.slice(0,-4));
    try {
      if (metadata(path+'.exit',32).text!=='0') continue;
      const {text}=metadata(path+'.out.txt',65536);
      const sync=/^SYNC (\d{3,4}) sha=([a-f0-9]{40})\b/m.exec(text);
      if (sync?.[1]===match[1]&&sync[2]===head&&
          /^SYNC_EXIT=0 PID=\d+ STOPPED=True CHILDREN=0\b/m.test(text)&&
          text.endsWith('ACP-END '+file.slice(16,-4).replace(/-verify$/,''))) lanes.add(match[1]);
    } catch { /* incomplete sync */ }
  }
  if (lanes.size===1) return [...lanes][0];
}

// The wrapper can time out before its compiler exits. Only bind a later monitor
// to this exact sent job and PID. An expired monitor is not a compiler exit.
function compilerChild(dir,sent,key,now,online) {
  const {text}=metadata(join(dir,'results',key+'.out.txt'),1024*1024);
  const launch=/^START (\S+) sha=([a-f0-9]{40}) PID=([1-9]\d*)\b/m.exec(text);
  if (!launch||launch[1]!==key.slice(16)||!key.endsWith(launch[2].slice(0,10)+'-'+key.split('-').at(-1))||
      !/^Time budget expired, hold for live process check/m.test(text)) return;
  const [, ,head,pid]=launch, lane=syncedLane(dir,sent,head);
  const child={key,lane,suite:(lane??'?')+'/tsc PID='+pid,live:false};
  const monitor=[...sent].filter(f=>/^\d{8}-\d{6}-acp-g2-tsc-(?:live|evidence)-\d{6}\.ps1$/.test(f)&&
    f.startsWith(key.slice(0,9))&&f>key&&f.endsWith('-'+key.slice(9,15)+'.ps1')).sort().at(-1);
  if (!monitor) return child;
  try {
    const path=join(dir,'results',monitor.slice(0,-4));
    const exit=metadata(path+'.exit',32), report=metadata(path+'.out.txt',65536);
    if (/^ATTACHED PID=(\d+)\b/m.exec(report.text)?.[1]!==pid||report.at>exit.at) return child;
    if (/^STOPPED=True PID=(\d+) CHILDREN=0\b/m.exec(report.text)?.[1]===pid||
        /^COMPILER_EXIT=-?\d+ PID=(\d+) HANDLE=True\b/m.exec(report.text)?.[1]===pid) return;
    child.live=online&&exit.text==='running'&&recent(now,exit.at,3*minute)&&recent(now,report.at,3*minute)&&
      /^PROGRESS PID=(\d+) sample=\S+ CPU=[\d.]+ WS=\d+\b/m.exec(report.text)?.[1]===pid;
  } catch { /* No matching complete monitor receipt yet. */ }
  return child;
}

// Joint light jobs list lanes and SHA prefixes in matching order. Each lane
// runs its own suites and closes before the next lane starts.
const dispatchId=stem=>stem.replace(/^(?:acp|codex)-/,'');
const jointLight=/^((?:\d{3,4}-)+\d{3,4})-light-(.*)$/;
function jointStart([job,ids,suffix],text,written,exit) {
  const lanes=ids.split('-'), prefixes=suffix.split('-'), retry=prefixes.pop();
  if (new Set(lanes).size!==lanes.length||prefixes.length!==lanes.length||
      !/^r\d+$/.test(retry)||prefixes.some(p=>!/^[a-f0-9]{10}$/.test(p))) return;
  let index=0, head, latest, ended=false;
  for (const match of text.matchAll(/^(?:START \d|ACP-END )[^\r\n]*/gm)) {
    const line=match[0];
    if (index===lanes.length) {
      if (ended||line!=='ACP-END '+job+' exit='+exit) return;
      ended=true;
      continue;
    }
    const lane=lanes[index], prefix=prefixes[index], child=lane+'-light-'+prefix+'-'+retry;
    if (line.startsWith('ACP-END ')) {
      const end=/^ACP-END (\S+) HEAD=([a-f0-9]{40}) exit=(-?\d+)$/.exec(line);
      if (!head||end?.[1]!==child||end[2]!==head||exit==='0'&&end[3]!=='0') return;
      head=undefined;
      index++;
      continue;
    }
    const start=/^START (\S+) ([\w-]{1,80}) HEAD=([a-f0-9]{40})\b/.exec(line);
    if (!start||start[1]!==child||!start[3].startsWith(prefix)||head&&head!==start[3]) return;
    head=start[3];
    latest={lane,suite:lane+'/'+start[2],text:text.slice(match.index),written};
  }
  if (ended||exit==='running') return latest;
}

// A generic host START precedes admission even on sync and projection jobs.
// Match the same suite evidence for live work and completed tests.
function suiteStart(path,stem,at,exit) {
  const {text,at:written}=metadata(path+'.out.txt',1024*1024);
  if (written<at||written>exit.at) return;
  const dispatch=dispatchId(stem), joint=jointLight.exec(dispatch);
  if (joint) return jointStart(joint,text,written,exit.text);
  // One signed job can run several suites. Bind the entire batch to the
  // dispatched retry and commit. Earlier VITEST_EXIT lines end only their
  // own suite. The caller still requires a terminal receipt to start idle.
  let latest;
  for (const launch of text.matchAll(/^START ((\d{3,4})-[\w-]+-([a-f0-9]{10})-r\d+) ([\w-]{1,80}) HEAD=([a-f0-9]{40})\b/gm)) {
    const [,job,,prefix,,head]=launch;
    if (dispatch!==job||!head.startsWith(prefix)||latest&&head!==latest[5]) return;
    latest=launch;
  }
  if (latest) return {suite:latest[2]+'/'+latest[4],text:text.slice(latest.index),written};
  const suite=/^(?:ACP-)?START[ \t]+((?:acp-(?:g2-)?)?\d{3,4}-[\w-]+)[ \t]+(?:HEAD|SHA|TREE)=[a-f0-9]+\b/mi.exec(text)?.[1];
  const launch=/^START (acp-g2-full-([\w-]+)-([a-f0-9]{10})-r\d+) sha=([a-f0-9]{40}) PID=[1-9]\d*\b/m.exec(text);
  if (launch?.[1]===stem&&launch[4].startsWith(launch[3])) return {full:launch,text,written};
  if (suite&&!preparation.test(suite)&&(!laneId(stem)||laneId(suite)===laneId(stem))) return {suite,text,written};
}

// watch-receipt's 45-minute reconciliation deadline applies even if a stale
// "running" marker keeps refreshing. The status wrapper times out after 315s.
const statusJob=/^lane-status-\d+(?:-\d+)?$/;
const monitorJob=/^acp-g2-tsc-(?:live|evidence)-\d{6}$/;
const localStamp=at=>new Date(at+3*hour).toISOString().slice(0,19)+'+03:00';

// Only an unanswered read-only diagnostic can be superseded. Preserve every
// original receipt and never use a later answer to infer an earlier exit.
function completeDiagnostic(path,status,at,end) {
  const {text,at:written}=metadata(path+'.out.txt',1024*1024);
  if (written<at||written>end||lstatSync(path+'.err.txt',{throwIfNoEntry:false})?.size) return false;
  const lines=text.split(/\r?\n/);
  if (!status) return lines.length>2&&lines[0]==='REPO_EXISTS True'&&lines.at(-1)==='PROBE_DONE'&&
    lines.slice(1,-1).every(line=>/^REF [a-f0-9]{40} refs\/(?:heads|remotes|secondpc-in)\/\S+$/.test(line));
  const git=lines.indexOf('== git log -5');
  return lines.filter(line=>line.startsWith('== ')).join('|')==='== executor|== run.jsonl|== git log -5|== RAM'&&
    lines[0]==='== executor'&&/^ALIVE=(True|False) \(wrapper (True|False), claude (True|False)\)\s+exit-file:/.test(lines[1])&&
    git>lines.indexOf('== run.jsonl')+1&&git<lines.length-4&&
    lines.slice(git+1,-3).every(line=>/^[a-f0-9]{7,40} \d{4}-\d\d-\d\d /.test(line))&&
    /^dirty files: \d+$/.test(lines.at(-3))&&lines.at(-2)==='== RAM'&&/^RAM free [\d.,]+ of [\d.,]+ GB$/.test(lines.at(-1))&&
    !/^(?:ERR |fatal:|error:|stderr tail:)/im.test(text);
}

function diagnosticReplacement(dir,file,path,at,status,candidates) {
  if (['.out.txt','.err.txt'].some(ext=>lstatSync(path+ext,{throwIfNoEntry:false})?.size)) return;
  const bytes=readFileSync(join(dir,'jobs-sent',file));
  for (const other of candidates) {
    if (other.at<=at) continue;
    try {
      // Reuse a verified answer for earlier copies in this snapshot only.
      other.bytes??=readFileSync(join(dir,'jobs-sent',other.key+'.ps1'));
      if (!bytes.equals(other.bytes)) continue;
      other.complete??=completeDiagnostic(join(dir,'results',other.key),status,other.at,other.end);
      if (other.complete) return other.key;
    } catch { /* An incomplete answer cannot replace an outstanding call. */ }
  }
}

export function oldComputer(dir,now) {
  const unresolved=[], running=[], uncertain=new Set(), children=[];
  const diagnostics=new Map();
  let lastDispatch=0,lastEnd=0,pendingWork=0;
  let online=false,heartbeat='?';
  try {
    const beat=lstatSync(join(dir,'heartbeat-secondpc.txt'));
    const age=now-beat.mtimeMs;
    online=beat.isFile()&&recent(now,beat.mtimeMs,10*minute);
    if (beat.isFile()&&age>=0) heartbeat=online?Math.floor(age/minute)+'m':'stale';
  } catch { /* Missing heartbeat cannot erase outstanding receipts. */ }
  try {
    const sent=new Set(readdirSync(join(dir,'jobs-sent')));
    const queued=readdirSync(join(dir,'jobs'));
    // Newest first to skip old output reads once a terminal test is found.
    for (const file of [...new Set([...queued,...sent])].sort().reverse()) {
      if (!/^\d{8}-\d{6}-[\w-]+\.ps1$/.test(file)) continue;
      const key=file.slice(0,-4), path=join(dir,'results',key), stem=key.slice(16);
      const dispatched=sent.has(file), status=statusJob.test(stem), monitor=monitorJob.test(stem);
      const job=lstatSync(join(dir,dispatched?'jobs-sent':'jobs',file)), at=job.mtimeMs;
      if (!job.isFile()||job.nlink!==1||at>now) throw Error('Invalid dispatch');
      if (dispatched) lastDispatch=Math.max(lastDispatch,at);
      const diagnostic=dispatched&&job.size>0&&job.size<=65536&&/^lane-(?:status|probe)-(?!501\b)\d{3,4}(?:-\d\d)?$/.test(stem);
      // Status requests and preparation are dispatches, not test utilisation.
      const work=dispatched&&!status&&!monitor&&!preparation.test(stem);
      let exit;
      try {exit=metadata(path+'.exit',32);} catch (e) {if(e.code!=='ENOENT') throw e;}
      if (/^-?\d+$/.test(exit?.text)&&at<=exit.at&&exit.at<=now) {
        if (diagnostic&&exit.text==='0') {
          if (!diagnostics.has(stem)) diagnostics.set(stem,[]);
          diagnostics.get(stem).push({key,at,end:exit.at});
        }
        if (work&&exit.at>lastEnd) {
          try { if (suiteStart(path,stem,at,exit)) lastEnd=exit.at; }
          catch { /* No matching test evidence. */ }
        }
        if (exit.text!=='0'&&/^\d{8}-\d{6}-acp-g2-full-tsc-[a-f0-9]{10}-r\d+$/.test(key)&&
            sent.has(file)&&recent(now,exit.at,12*hour)) {
          const child=compilerChild(dir,sent,key,now,online);
          if (child?.live) running.push(child);
          else if (child) {children.push(child.suite);uncertain.add(child.lane??'?');}
        }
        continue;
      }
      const age=now-at,overdue=age>=(status?315000:45*minute);
      const record={key,minutes:Math.floor(age/minute),overdue,queued:!dispatched};
      unresolved.push(record);
      if (diagnostic&&overdue&&!exit&&diagnostics.has(stem)) {
        try {
          const replacement=diagnosticReplacement(dir,file,path,at,status,diagnostics.get(stem));
          if (replacement) record.supersededBy=replacement;
        } catch { /* Missing or changing evidence leaves the request overdue. */ }
      }
      if (work) pendingWork=Math.max(pendingWork,at);
      if (monitor||overdue) continue;
      const lane=laneId(stem);
      let started;
      // The hub verifies the HMAC on both the output and exit. It writes the output
      // first. Neither a sent script nor a refreshing "running" marker proves START.
      if (online&&work&&exit?.text==='running'&&recent(now,exit.at,3*minute)) {
        try {
          const output=suiteStart(path,stem,at,exit);
          if (output&&recent(now,output.written,3*minute)&&
            !/^(?:ACP-)?(?:END|STOP|HOLD)\b|\bSTOPPED\b(?!\s*=false)|\b\w*EXIT(?:_CODE)?=-?\d+\b/im.test(output.text)) started=output;
        } catch { /* missing, changing or oversized result */ }
      }
      const {suite,full}=started??{};
      if (full) {
        const id=syncedLane(dir,sent,full[4]);
        running.push({key,lane:id,suite:(id??'?')+'/'+full[2]});
      } else if (suite) running.push({key,lane:started.lane??lane??laneId(suite),suite});
      else {
        const joint=jointLight.exec(dispatchId(stem))?.[1];
        for (const id of joint?.split('-')??[lane??'?']) uncertain.add(id);
      }
    }
    const older=unresolved.filter(job=>job.minutes>=720).length;
    const superseded=unresolved.filter(job=>job.supersededBy).length;
    const overdue=unresolved.filter(job=>job.overdue&&!job.supersededBy).length;
    // Measure test inactivity from a terminal receipt, never from dispatch
    // time or the heartbeat. A newer ambiguous launch makes the gap unknown.
    const idleSince=online&&!running.length&&!children.length&&lastEnd>pendingWork?lastEnd:undefined;
    const idle=running.length?'0m':idleSince?Math.floor((now-idleSince)/minute)+'m':'?';
    running.sort((a,b)=>a.key.localeCompare(b.key));
    const summary='secondPC unresolved≤12h='+(unresolved.length-older)+' older='+older+' heartbeat='+heartbeat+
      ' last='+(lastDispatch?localStamp(lastDispatch):'?')+' test-idle='+idle+' overdue='+overdue+
      (overdue?' (check board)':'')+(superseded?' superseded='+superseded:'');
    return {summary,online,running,uncertain,children,unresolved,idleSince};
  } catch {return {summary:'secondPC unresolved=? heartbeat='+heartbeat+' last=? test-idle=? overdue=?',online:false,running:[],uncertain};}
}

function alive(pid) {
  try {process.kill(pid,0);return true;} catch {return false;}
}
export function localClaims(dir,now,isLive=alive) {
  const busy=new Set(), waiting=new Set(), uncertain=new Set();
  const result={busy,waiting,uncertain,tickets:[]};
  try {
    const slots=readdirSync(dir).filter(name=>/^slot-[1-4]$/.test(name));
    const queue=readdirSync(join(dir,'queue'));
    const held=new Set();
    for (const name of [...slots,...queue]) {
      const queued=!slots.includes(name);
      const {text,at}=metadata(queued?join(dir,'queue',name):join(dir,name,'owner'),16384);
      // acp.71: the ticket of a running job says only "gate-held ID": the slot whose owner line names that job answers for it.
      if (!queued) held.add(/ job=([a-f0-9-]{36})\s*$/.exec(text)?.[1]??name);
      else if (held.has(/^gate-held ([a-f0-9-]{36})\s*$/.exec(text)?.[1])) continue;
      const marker=/^(\S+) (?:pid=\d+ )?winpid=(\d+) start=(\S+)/.exec(text);
      const lane=laneId(marker?.[1]??'');
      if (!lane||!(Number(marker[2])>0)||!isLive(Number(marker[2]))||!(Date.parse(marker[3])<=now)||
          (queued&&(!name.endsWith('-'+marker[2])||!recent(now,at,17000)))) {
        uncertain.add(lane??'?');continue;
      }
      (queued?waiting:busy).add(lane);
      // Only a live v3 gate-slot ticket with a lane prefix proves elapsed
      // queue time. Its nanosecond filename follows the whole-second stamp.
      if (!queued||!marker[1].startsWith(lane+'-')||
          text!==marker[1]+' winpid='+marker[2]+' start='+marker[3]+' v=3') continue;
      const start=Number(/^(\d{13})\d{6}-\d+$/.exec(name)?.[1]);
      const stamped=Date.parse(marker[3]);
      if (start>=stamped&&start-stamped<2000&&start<=at&&
          new Date(stamped).toISOString().slice(0,19)+'Z'===marker[3])
        result.tickets.push({lane,start,end:now});
    }
  } catch {uncertain.add('?');}
  return result;
}

// G1 reuses sessions. Resolve aliases against explicit assignment records, never
// a numeric suffix on an old agent name or an unordered backlog.
export function groupAssignments(team,status,modified,now,group='G1') {
  const assigned=new Map();
  if (!recent(now,modified,hour)) return assigned;
  for (const line of status.split(/\r?\n/)) {
    const at=/^\d\d:\d\d:\d\d /.test(line)?Date.parse(new Date(modified+3*hour).toISOString().slice(0,10)+'T'+line.slice(0,8)+'+03:00'):Date.parse(line.split(' ',1)[0]);
    if (!recent(now,at,hour)) continue;
    if (group==='G2') {
      for (const [,alias,lane,event] of line.matchAll(/\bG2-(remote|checker|acceptance|coord) (\d{3,4}) (START|END)\b/g)) {
        if (event==='START') assigned.set(alias,lane);
        else if (assigned.get(alias)===lane) assigned.delete(alias);
      }
      continue;
    }
    if (/\bG1 (?:START|END)\b/.test(line)) assigned.clear();
    for (const m of line.matchAll(/\b([A-D]) \/root(?:\/[\w-]+)? (?:(?:sole|for) )?(\d{3,4})\b|\b(\d{3,4}) (?:G1-)?([A-D]) (START|END)\b|\b(?:G1-)?([A-D]) (\d{3,4}) (START|END)\b/g)) {
      const alias=m[1]??m[4]??m[6], lane=m[2]??m[3]??m[7];
      if ((m[5]??m[8])==='END') {
        if (assigned.get(alias)===lane) assigned.delete(alias);
      } else assigned.set(alias,lane);
    }
  }
  for (const session of team) {
    const alias=group==='G2'?session.name:session.name==='coord'?'A':/^g1_([a-d])_/i.exec(session.name)?.[1].toUpperCase();
    if (alias) session.assignment=assigned.get(alias);
  }
  return assigned;
}

// A lane can finish prep and release its worker while still explicitly waiting
// for the main PC. Staging alone and release/activation holds are insufficient.
function awaitingSlot({state='',next='',blocker='',decision='',mergeReady}) {
  const text=[state,next,blocker,decision].join(' ');
  if (mergeReady||/\b(?:slot (?:released|granted)|no longer waiting|not waiting|not queued)\b/i.test(text)) return false;
  if (/\b(?:waiting (?:for |on )?|queued (?:for )?)(?:the )?(?:big |test |main PC )*slot\b/i.test(text)) return true;
  if (!/\b\d{3,4} (?:exclusive|owns (?:main PC tests|landing window)|holds final tests)\b/i.test(text)) return false;
  return /\b(?:direct (?:\d{3,4} )?release|on release run|queued for exclusive|hand off (?:direct )?(?:\d{3,4} )?slot)\b/i.test(text)||
    (/\bstaged only\b/i.test(next)&&/\bexclusive\b/i.test(next));
}

export function staffing({phases,sessions,statuses,claims,remote},now) {
  const busy=[],waiting=[],nobody=[],unknown=[...(phases?.missing??['refs'])];
  const running=remote?.running??[];
  for (const {id,plans} of phases?.rows??[]) {
    const status=statuses?.[id], text=status?.state??'', at=Date.parse(status?.time);
    // Review and helper names are reused across lanes, e.g. review624 on a 629 projection.
    const team=sessions?.filter(s=>(s.assignment??/^lead[_-]?(\d+)$/i.exec(s.name)?.[1])===id);
    const active=team?.some(s=>s.status==='active');
    const fresh=recent(now,at,hour);
    const ended=/\b(?:END|STOP|parked|staged only|no active starts?|no open starts?)\b/i.test(text+' '+(status?.next??'').split('.')[0]);
    const retired=/^(?:(?:lead|lane)?\d+ |G1-[A-D] )?(?:END|STOP)\b|\b(?:parked|staged only|no (?:active|open) starts?)\b/i.test(text);
    if (claims?.busy.has(id)||running.some(job=>job.lane===id)) busy.push(id);
    else if (claims?.waiting.has(id)||(fresh&&awaitingSlot(status))) waiting.push(id);
    else if (active&&(!retired||team.some(s=>s.status==='active'&&s.started>at))) busy.push(id);
    else if (!team||!status||!claims||!remote?.online||
        [claims.uncertain,remote.uncertain].some(set=>set.has(id)||set.has('?'))||
        team.some(s=>s.status!=='idle')||(!ended&&!team.length)||(!fresh&&!team.length)) unknown.push(id);
    else nobody.push(id+(plans?.started.length?'['+plans.started.join(',')+']':''));
  }
  const list=a=>a.join(',')||'-';
  return 'APP BUSY '+list(busy)+' | WAITING test slot '+list(waiting)+' | NOBODY working '+list(nobody)+
    ' | UNKNOWN '+list(unknown)+' | secondPC RUNNING '+(remote?.online?running.length:'?')+
    (running.length?' '+running.map(({key,suite})=>key+(suite&&!key.includes(suite)?'['+suite+']':'')).join(','):'')+
    (remote?.children?.length?' UNKNOWN child '+remote.children.join(','):'');
}
