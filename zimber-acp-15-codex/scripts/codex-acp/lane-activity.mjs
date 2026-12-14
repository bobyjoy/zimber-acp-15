// Read only lane metadata and signed hub receipt markers. Never emit commands or job output.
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
const preparation=/(?:^|[-_])(?:sync|proj(?:ection)?|transfer|prep(?:are)?|probe|handoff|admission|manifest|upload|download|inventory|stage|preflight|pack)\d*(?=$|[-_])/i;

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

export function oldComputer(dir,now) {
  const jobs=new Set(), older=new Set(), running=[], uncertain=new Set(), children=[];
  try {
    const beat=lstatSync(join(dir,'heartbeat-secondpc.txt'));
    const age=now-beat.mtimeMs, online=beat.isFile()&&recent(now,beat.mtimeMs,10*minute);
    const sent=new Set(readdirSync(join(dir,'jobs-sent')));
    const queued=readdirSync(join(dir,'jobs'));
    for (const file of new Set([...queued,...sent])) {
      if (!/^\d{8}-\d{6}-[\w-]+\.ps1$/.test(file)) continue;
      const key=file.slice(0,-4), path=join(dir,'results',key);
      let exit;
      try {exit=metadata(path+'.exit',32);} catch (e) {if(e.code!=='ENOENT') throw e;}
      if (/^-?\d+$/.test(exit?.text)) {
        if (exit.text!=='0'&&/^\d{8}-\d{6}-acp-g2-full-tsc-[a-f0-9]{10}-r\d+$/.test(key)&&
            sent.has(file)&&recent(now,exit.at,12*hour)) {
          const child=compilerChild(dir,sent,key,now,online);
          if (child?.live) running.push(child);
          else if (child) {children.push(child.suite);uncertain.add(child.lane??'?');}
        }
        continue;
      }
      const at=lstatSync(join(dir,sent.has(file)?'jobs-sent':'jobs',file)).mtimeMs;
      if (!recent(now,at,12*hour)) {older.add(key); continue;}
      jobs.add(key);
      const stem=key.slice(16), lane=laneId(stem);
      if (/^acp-g2-tsc-(?:live|evidence)-\d{6}$/.test(stem)) continue;
      let started=false, suite, full;
      // The hub verifies the HMAC on both the output and exit. It writes the output
      // first. Neither a sent script nor a refreshing "running" marker proves START.
      if (online&&sent.has(file)&&exit?.text==='running'&&recent(now,exit.at,3*minute)) {
        try {
          const output=metadata(path+'.out.txt',1024*1024);
          // A generic host START precedes admission even on sync and projection jobs.
          suite=/^(?:ACP-)?START[ \t]+((?:acp-(?:g2-)?)?\d{3,4}-[\w-]+)[ \t]+(?:HEAD|SHA|TREE)=[a-f0-9]+\b/mi.exec(output.text)?.[1];
          const launch=/^START (acp-g2-full-([\w-]+)-([a-f0-9]{10})-r\d+) sha=([a-f0-9]{40}) PID=[1-9]\d*\b/m.exec(output.text);
          if (launch?.[1]===stem&&launch[4].startsWith(launch[3])) full=launch;
          started=(suite||full)&&!preparation.test(stem)&&!preparation.test(suite)&&
            recent(now,output.at,3*minute)&&output.at<=exit.at&&
            !/^(?:ACP-)?(?:END|STOP|HOLD)\b|\bSTOPPED\b(?!\s*=false)|\b\w*EXIT(?:_CODE)?=-?\d+\b/im.test(output.text);
        } catch { /* missing, changing or oversized result */ }
      }
      if (started&&full) {
        const id=syncedLane(dir,sent,full[4]);
        running.push({key,lane:id,suite:(id??'?')+'/'+full[2]});
      } else if (started&&(!lane||laneId(suite)===lane)) running.push({key,lane:lane??laneId(suite),suite});
      else uncertain.add(lane??'?');
    }
    const summary='secondPC unresolved≤12h='+jobs.size+' older='+older.size+' heartbeat='+
      (age<0?'?':online?Math.floor(age/minute)+'m':'stale');
    return {summary,online,running,uncertain,children};
  } catch {return {summary:'secondPC unresolved=? heartbeat=?',online:false,running:[],uncertain};}
}

function alive(pid) {
  try {process.kill(pid,0);return true;} catch {return false;}
}
export function localClaims(dir,now,isLive=alive) {
  const busy=new Set(), waiting=new Set(), uncertain=new Set();
  const result={busy,waiting,uncertain};
  try {
    const slots=readdirSync(dir).filter(name=>/^slot-[1-4]$/.test(name));
    const queue=readdirSync(join(dir,'queue'));
    for (const name of [...slots,...queue]) {
      const queued=!slots.includes(name);
      const {text,at}=metadata(queued?join(dir,'queue',name):join(dir,name,'owner'),16384);
      const marker=/^(\S+) (?:pid=\d+ )?winpid=(\d+) start=(\S+)/.exec(text);
      const lane=laneId(marker?.[1]??'');
      if (!lane||!(Number(marker[2])>0)||!isLive(Number(marker[2]))||!(Date.parse(marker[3])<=now)||
          (queued&&(!name.endsWith('-'+marker[2])||!recent(now,at,17000)))) {
        uncertain.add(lane??'?');continue;
      }
      (queued?waiting:busy).add(lane);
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
