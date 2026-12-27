// Order 18. Foreground only. No wake, promotion, plan, commit, or dispatch.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import {freemem, homedir} from 'node:os';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateRawSync,gzipSync,inflateRawSync} from 'node:zlib';
import {checkpointReport, requireDev} from './capacity-watch.mjs';
import {countDelivery, repositories} from './delivery-alarm.mjs';
import {assertActiveHandover} from './watch-receipt.mjs';
import {collectLanes} from './round-lanes.mjs';
import {homeArrival,landingSummary} from './landing-time.mjs';
const {default:heavyPriority}=await import((await import('./layout.mjs')).frameworkUrl('heavy-priority.cjs'));
import {acceptanceReport,readyEvidence} from './acceptance.mjs';
import {outcomes} from './outcomes.mjs';
import {capacityAlert,secondPcAlert} from './capacity-alert.mjs';
import {latestRule,orderSnapshot} from './order-status.mjs';
import {appIds,appProgress,engineLanded,landingOrder,limits,phaseLines} from './phase-progress.mjs';
import {groupAssignments,localClaims,oldComputer,staffing} from './lane-activity.mjs';
import {contextLine,sampleCall,sampleWeekly,sessionCache,usageLine} from './weekly-usage.mjs';
import {activityLines,coordinatorLine,countActivity,purposeLine} from './round-efficiency.mjs';
import {jobAlert,legacyGuards,outstanding as jobIssues} from './heavy-jobs.mjs';

export const start = Date.parse('2026-12-13T10:43:53Z'), hour = 3600000;
const sha = s => createHash('sha256').update(s).digest('hex');
export const marker = 'Order 18 · Step 2';
export const groupStart=Date.parse('2026-12-13T15:05:05Z');
const byteLimit=200000;
const unknown = '?';
const format = ms => new Date(ms + 3*hour).toISOString().slice(11,19);
const compact = line => line.replace(/[\s\p{Cc}\p{Cf}]+/gu,' ').trim();

// Inspect only structural prefixes, timestamps, numeric usage and record spans.
// No JSON deserialization of conversations, message bodies, or call arguments.
const prefix = /^\{"timestamp":"([\dT:.Z-]+)",(?:"ordinal":\d+,)?"type":"(compacted|event_msg|response_item)"/;
const event = /,"payload":\{"type":"(task_started|task_complete|turn_aborted|user_message|token_count|function_call_output|custom_tool_call_output|local_shell_call_output)"/y;
const kinds=['task_started','task_complete','user_message','function_call_output','custom_tool_call_output','local_shell_call_output'];
export function counters(data, from, to, lifecycle=[],meter,cursor={},points) {
  let {context,active,last}=cursor;
  const resets=(cursor.resets??[]).filter(([at])=>at>=from);
  const events=(cursor.events??[]).filter(([at])=>at>=from);
  let consumed=0;
  for (let i=0,end; i<data.length; i=end+1) {
    end=data.indexOf(10,i);
    if (end<0) break; // an event still being written
    consumed=end+1;
    const header=data.toString('latin1',i,Math.min(end,i+180));
    const head=prefix.exec(header);
    if (!head) continue;
    const at=Date.parse(head[1]);
    if (at>to) { consumed=i; break; }
    if (!Number.isFinite(at)) continue;
    if (head[2]==='compacted') {
      if (at>=from) resets.push([at,null]);
      context=undefined;
      continue;
    }
    event.lastIndex=head[0].length;
    const kind=event.exec(header)?.[1];
    if (!kind) continue;
    last=at;
    if (at>=from && kinds.includes(kind)) events.push([at,kinds.indexOf(kind),kind.endsWith('_output')?end+1-i:0]);
    if (kind==='user_message') continue;
    if (kind==='token_count') {
      const meta=data.toString('latin1',i,Math.min(end,i+2048));
      if (points && head[2]==='event_msg') {
        sampleWeekly(meta,at,points);
        // Tie each accepted model call to its exact event, including when a
        // limit refresh and several calls share the same millisecond.
        const call=sampleCall(meta,at,to,cursor);
        if (call) call.push(null,i);
      }
      const usage=/"last_token_usage":\{[\w":, ]*?"total_tokens":(\d+)/.exec(meta);
      if (usage) {
        context=Number(usage[1]);
        cursor.initial??=context;
        if (resets.at(-1)?.[1]===null) resets.at(-1)[1]=context;
      }
    } else if (kind.endsWith('_output')) {
      // Same numeric spans, fixed start. Subtracting rolling-hour values
      // would hide new reads every time an older event leaves the window.
      if (meter&&at>=start) cursor.total=(cursor.total??0)+end+1-i;
    } else active=kind==='task_started';
  }
  if (meter) meter.total+=cursor.total??0;
  Object.assign(cursor,{context,active,last,resets,events,offset:(cursor.offset??0)+consumed});
  let bytes=0;
  for (const [at,kind,size] of events) { lifecycle.push([at,kinds[kind]]); bytes+=size; }
  const compactions=resets.length;
  const restart=compactions ? resets.every(([,n])=>n!==null)?Math.max(...resets.map(([,n])=>n)):undefined : cursor.initial;
  return {active,context,restart,last,bytes,compactions};
}

export function asyncProof(root,leads,probe) {
  let final;
  for (const [at,type] of root) {
    if (type==='task_complete') final=at;
    if (type!=='user_message'||!final) continue;
    // A one-off marker narrows the check. It cannot itself prove lead activity.
    const found=leads.find(([time,kind,lane])=>time>final&&time<at&&(kind==='task_complete'||kind.endsWith('_output'))&&
      (!probe||(lane===probe.lane&&probe.at>final&&probe.at<at&&time>=probe.at&&time-probe.at<30000))&&
      !root.some(([stamp])=>stamp===time));
    if (found) return [final,found[0],at];
    final=undefined;
  }
}
function sessionRows(db,root) {
  const columns=db.prepare('PRAGMA table_info(threads)').all().map(row=>row.name);
  const creation=columns.includes('created_at_ms')?'created_at_ms':
    columns.includes('created_at')?'(created_at+1)*1000':'NULL'; // conservative if rounded to seconds
  return db.prepare(`WITH RECURSIVE team(id) AS (
      SELECT id FROM threads WHERE id=? AND agent_path IS NULL
      UNION SELECT child_thread_id FROM thread_spawn_edges JOIN team ON parent_thread_id=team.id
    ) SELECT id,agent_path,rollout_path,${creation} AS created FROM threads JOIN team USING (id)
      WHERE archived=0 ORDER BY agent_path,id`).all(root);
}
export function rolloutPath(file,dir) {
  // The threads DB can mix DOS and extended-length Windows paths. The JS
  // realpath walker treats the drive component of an extended path as a file.
  const resolved=realpathSync.native(file);
  if (!relative(dir,resolved).match(/^\d{4}[\\/]\d\d[\\/]\d\d[\\/]rollout-[\w-]+\.jsonl$/)) throw Error('Missing local metadata');
  return resolved;
}
export function sessionReader(dir,cache,now,coordinator) {
  const files=new Map();
  function read(path,current,id) {
    const file=rolloutPath(path,dir);
    // A worker can belong to both inventories. Its cursor already includes
    // this round's events. Keep the original bytes for the one efficiency pass.
    const seen=files.get(file);
    if (seen) return {data:Buffer.alloc(0),cursor:seen.cursor};
    const source=cache.read(file,sha(path).slice(0,20),current&&id===coordinator?now:undefined);
    if (current) {
      const stat=lstatSync(file);
      if (stat.nlink===1&&stat.mtimeMs>=now-hour) {
        const item={data:source.data,cursor:source.cursor};
        if (id&&id===coordinator) item.coordinator=true;
        files.set(file,item);
      }
    }
    return source;
  }
  return {files,read};
}
export function inventory(db,root,previous,from,now,read,probe,captureFirst=false) {
  const meter={total:0};
  const sessions=[], roots=[...new Set([...previous,root])], coordinator=[], leads=[];
  const first=captureFirst?{bytes:0,compactions:0}:undefined;
  let bytes=0, compactions=0, restart;
  for (const id of roots) {
    const team=sessionRows(db,id);
    if (!team.length || team[0].id!==id) throw Error('Unknown coordinator');
    for (const row of team) {
      const lead=row.id===id;
      if (id!==root && !lead) continue;
      let counter={},sum=0,count=0;
      const events=[];
      try {
        const source=read(row.rollout_path,id===root,row.id);
        const bytes=source.data??source;
        counter=counters(bytes,from,now,events,lead?meter:undefined,source.cursor,source.points);
        // A complete rolling window says nothing about lifetime reads or the opening hour.
        if (lead&&source.cursor?.partial) {
          meter.total=NaN;
          if (first) first.bytes=first.compactions=NaN;
        }
        for (const [at,input] of source.cursor?.calls??[]) {
          if (at>now-hour&&at<=now) { sum+=input; count++; }
        }
        if (lead&&first) {
          const initial=counters(bytes,start,start+hour);
          first.bytes+=initial.bytes;
          first.compactions+=initial.compactions;
          if (initial.compactions) first.restart=Math.max(first.restart??0,initial.restart);
        }
      } catch { if (lead&&first) first.bytes=first.compactions=NaN; }
      if (lead) {
        bytes+=counter.bytes;
        compactions+=counter.compactions;
        if (counter.compactions) restart=Math.max(restart??0,counter.restart);
        if (id===root) { coordinator.push(...events); }
        else continue;
      }
      const name=lead?'coord':row.agent_path?.split('/').pop();
      const role=lead?'coord':/^lead[-_]?\d/i.test(name)?'lead':/^group/i.test(name)?'group':
        /^merge/i.test(name)?'merge':/^plan/i.test(name)?'plan':'helper';
      const status=counter.active===false?'idle':counter.active && now-counter.last<hour?'active':'unknown';
      if (role==='lead') for (const [at,type] of events) leads.push([at,type,name.match(/\d+/)[0]]);
      const periods=[];
      for (const [at,kind] of events) {
        if (kind==='task_started') periods.push([at]);
        else if ((kind==='task_complete'||kind==='turn_aborted')&&periods.at(-1)?.length===1) periods.at(-1).push(at);
      }
      sessions.push({id:row.id,name:/^[a-z0-9_-]{1,32}$/i.test(name??'')?name:role,role,status,sum,count,periods,
        created:row.created>=from?row.created:undefined,
        started:events.findLast(([,event])=>event==='task_started')?.[0],
        context:counter.context,compactions:counter.compactions});
    }
  }
  return {sessions,roots,bytes,readTotal:meter.total,compactions,restart,first,proof:asyncProof(coordinator,leads,probe)};
}
// Codex thread id placeholder: set CODEX_GROUP_THREAD_ID to your own coordinator group thread.
const groupId=process.env.CODEX_GROUP_THREAD_ID||'00000000-0000-4000-8000-0000000000a1';
const group2Id=process.env.CODEX_GROUP2_THREAD_ID||'00000000-0000-4000-8000-0000000000a2';
export function secondGroup(team,status,modified,now) {
  const live=team.filter(s=>s.status==='active').length;
  const valid=modified>=groupStart&&modified<=now&&now-modified<hour;
  if(valid) groupAssignments(team,status,modified,now,'G2');
  const summary=valid?compact(status.trim().split(/\r?\n/).at(-1)).slice(0,320):'stale or unavailable';
  return 'G2 625/627/631 '+(team.length?live+'/'+team.length:'?')+' active | '+(summary||'?');
}
export function groupSummary(team,status,modified,now) {
  const valid=status.includes(groupId)&&modified<=now&&now-modified<hour;
  if(valid) groupAssignments(team,status,modified,now);
  const active=team.filter(s=>s.status==='active');
  const claims=[...new Set(active.map(s=>s.assignment??'?'))];
  return 'G1 '+(team.length?active.length+'/4 active':'activity unknown')+' | status '+
    (valid?format(modified)+' local time':'unknown or stale')+' | active assignments '+(valid&&team.length?claims.join(',')||'none':'?');
}
async function localSessions(previous,from,now,probe,captureFirst,root,encoded) {
  const dir=join(homedir(),'.codex'), id=process.env.CODEX_THREAD_ID;
  if (!/^[\da-f-]{36}$/i.test(id??'')) return {roots:previous};
  const roots=[...new Set([...previous,id])];
  try {
    const {DatabaseSync}=await import('node:sqlite');
    const db=new DatabaseSync(join(dir,'state_5.sqlite'),{readOnly:true});
    try {
      const cache=sessionCache(captureFirst?undefined:encoded);
      const {files,read}=sessionReader(join(dir,'sessions'),cache,now,id);
      const data=inventory(db,id,previous,from,now,read,probe,captureFirst);
      for (const [group,dirName] of [[groupId,'G1-1455'],[group2Id,'G2-1804']]) {
        if (id===group) continue;
        let team=[],status='',modified;
        try {
          team=inventory(db,group,[],from,now,read).sessions;
          const path=join(root,'.deploy-temp',dirName,'status.md'), stat=lstatSync(path);
          if (stat.isFile()&&stat.nlink===1&&stat.size<=65536) {
            status=readFileSync(path,'utf8');
            modified=stat.mtimeMs;
          }
        } catch { /* never infer a running group from an old handoff */ }
        if (group===groupId) data.group=groupSummary(team,status,modified,Date.now());
        else data.group2=secondGroup(team,status,modified,Date.now());
        data.sessions.push(...team.filter(s=>!data.sessions.some(other=>other.id===s.id)).map(s=>s.role==='coord'?{...s,name:dirName.slice(0,2),role:'group'}:
          group===groupId?s:{...s,name:'G2.'+s.name}));
      }
      try {
        Object.assign(data,countActivity(files,now,root));
      } catch { /* keep other counters when efficiency metadata is unavailable */ }
      return Object.assign(data,cache.finish(now));
    }
    finally { db.close(); }
  } catch { return {roots}; }
}

// countDelivery uses a fixed hour. For the opening partial hour reject future
// tips before using its exact same fix, deduplication and landing rules.
function saved(root,from,now) {
  try {
    const repos=repositories(root);
    if (now<from+hour) for (const [cwd,lanes] of repos) {
      const future=execFileSync('git',['--no-optional-locks','log','-1','--format=%ct',
        '--since=@'+(Math.floor(now/1000)+1),...['dev',...lanes].map(l=>'refs/heads/'+l),'--'],
        {cwd,windowsHide:true,timeout:10000,stdio:['ignore','pipe','pipe']});
      if (future.length) return;
    }
    return countDelivery(repos,from+hour).fixes;
  } catch { return undefined; }
}

export const lanes=[...appIds,'9326'];
const fields=['tree','sha','state','tests','next','blocker','decision','question','time'];
const fieldLimit=1200;
function jsonFile(path,limit=16384) {
  const stat=lstatSync(path);
  if (!stat.isFile()||stat.nlink!==1||stat.size>limit||realpathSync.native(path)!==path) throw Error('Invalid input');
  return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
}
// Watcher cursors can exceed a lane card. Match round-wake's own bounded read.
export function readWake(root) {
  try { return jsonFile(join(root,'.deploy-temp/receipt-notices/round-wake.json'),65536); }
  catch { return undefined; }
}
export function compileBoard(seed,read,now,holds,statuses,invalidLanes,ownerPreviews) {
  const lines=['# Dispatch board NOW | local dev','',
    'Generated from lane status files. Edit only your own lanes/<id>.json. Keep fields ≤'+fieldLimit+
      ' characters and link longer evidence. Inherited rows and previews have no live claim.','',
    '| Lane | Tree | Saved SHA | State | Tests | Next | Blocker | Decision | Question | Time | Merge-ready |',
    '|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const lane of lanes) {
    let status;
    try { status=read(lane); } catch (e) {
      if (e.code!=='ENOENT') {
        if (!invalidLanes || (!(e instanceof SyntaxError) && e.message!=='Invalid input')) throw e;
        status=null; // Never replace a broken live record with inherited data.
      }
    }
    if (status===undefined && seed[lane]) {
      status={...seed[lane],state:'Inherited · '+seed[lane].state,mergeReady:false};
    } else if (status?.lane!==lane || fields.some(k=>typeof status[k]!=='string') ||
      status.tree.length>fieldLimit||status.time.length>fieldLimit||
      typeof status.mergeReady!=='boolean'||!/^[a-f0-9]{7,40}$/i.test(status.sha)||
      !/(Z|[+-]\d\d:\d\d)$/.test(status.time)||!(Date.parse(status.time)<=(typeof now==='function'?now():now))) {
      if (!invalidLanes) throw Error('Incomplete lane '+lane);
      invalidLanes.push(lane);
      status={state:'Invalid lane status',blocker:'Confirm lane status before dispatch',mergeReady:false};
    } else {
      const long=fields.filter(k=>status[k].length>fieldLimit);
      if (long.length) {
        if (!invalidLanes) throw Error('Incomplete lane '+lane);
        invalidLanes.push(lane);
        // Display only. Never publish clipped text as a validated status,
        // capacity hold, decision or readiness signal.
        if (ownerPreviews) ownerPreviews[lane]={question:status.question,next:status.next,blocker:status.blocker};
        status={...status,mergeReady:false};
        for (const key of long) status[key]=Array.from(compact(status[key])).slice(0,220).join('')+'…';
        status.state='WARNING preview only · lanes/'+lane+'.json · '+long.join(',')+' >'+fieldLimit+' · '+status.state;
      } else {
        if (status.capacityHold) holds?.push(status);
        if (statuses) statuses[lane]=status;
      }
    }
    const cells=fields.map(k=>compact(status[k]??'').replaceAll('|','&#124;').replaceAll('<','&lt;')||'—');
    lines.push('| ['+lane+'](../../codex/leads/'+lane+'.md) | '+cells.join(' | ')+' | '+(status.mergeReady?'Yes':'No')+' |');
  }
  return lines.join('\n')+'\n';
}
// Inventory comes from the full generated board plus open refs, never the queue.
// Only an actual landing removes a row. A heartbeat cannot renew an old blocker.
export function recheckBoard({rows,phases,engineMerged,order,questions,statuses,previous={},now}) {
  const closed=new Set(phases.landed??[]);
  if (engineMerged) closed.add('9326');
  const open=new Set([...Object.keys(rows),...phases.rows.map(r=>r.id)].filter(id=>!closed.has(id)));
  const rule=latestRule(questions);
  const tests=new Set(phases.rows.filter(r=>r.followup).map(r=>r.id));
  const queue=order.filter(id=>open.has(id)&&!tests.has(id)), blockers={}, missing=[], stale=[], unknown=[];
  for (const id of open) {
    if (!queue.includes(id)&&!tests.has(id)) missing.push(id);
    const status=statuses[id];
    if (!status || !rows[id]) {unknown.push(id);continue;}
    const text=compact(status.blocker);
    if (/^(?:[-—–]|none\.?|n\/a)?$/i.test(text)) continue;
    const key=sha(text), prior=previous[id];
    const date=status.blockerCheckedAt??status.blockerAt??status.time;
    const time=typeof date==='string'&&/(?:Z|[+-]\d\d:\d\d)$/.test(date)?Date.parse(date):NaN;
    const checked=Number.isFinite(time)&&time<=now?time:null;
    const at=prior?.key===key && status.blockerCheckedAt==null && status.blockerAt==null
      ?prior.at:checked;
    blockers[id]={key,at};
    if (!Number.isFinite(at)||at>now) unknown.push(id);
    else if (rule&&at<rule.time) stale.push(id);
  }
  const list=ids=>ids.join(',')||'none';
  const line='BOARD CHECK | missing from merge order: '+list(missing)+
    ' | blockers before '+(rule?rule.label+' local time':'UNKNOWN RULE TIME')+': '+(rule?list(stale):'recheck all')+
    ' | unverified status/date: '+list(unknown);
  return {queue,blockers,line};
}

export function currentBoard(dev,now,holds,statuses={},invalidLanes=[],context={}) {
  const seed=jsonFile(join(dev,'lanes.bootstrap.json'));
  // Lane JSON is runtime state, never a prerequisite for a fresh checkout.
  for (const lane of lanes) seed[lane]??={state:'Unknown · no live status',blocker:'Confirm lane status before dispatch'};
  context.ownerPreviews={};
  const board=compileBoard(seed,lane=>jsonFile(join(dev,'lanes',lane+'.json')),now,holds,statuses,invalidLanes,context.ownerPreviews);
  const phases=appProgress(resolve(dev,'../../..'),statuses);
  const check=recheckBoard({rows:boardRows(board),phases,engineMerged:engineLanded(),order:landingOrder,
    questions:context.questions??readFileSync(join(dev,'OWNER-QUESTIONS.md'),'utf8'),statuses,
    previous:context.previous?.blockers,now:typeof now==='function'?now():now});
  context.phases={...phases,queue:check.queue};
  context.check=check;
  return board.replace(/^# .*$/m,title=>title+'\n\n'+check.line);
}
export function boardRows(board) {
  const rows={};
  for (const row of board.split(/\r?\n/)) {
    const key=/^\|\s*\[?(\d+)\b/.exec(row)?.[1];
    if (!key) continue;
    if (rows[key]) throw Error('Duplicate lane');
    rows[key]=compact(row.replace(/\[([\d]+)\]\([^)]+\)/g,'$1'));
  }
  if (!Object.keys(rows).length) throw Error('Missing lanes');
  return rows;
}

// Return only process IDs from the OS. A worker named wake is a helper,
// and a directory alone proves neither a live process nor a working timer.
function watchers() {
  try {
    const result=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      `$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Filter "Name='node.exe' AND CommandLine LIKE '%round-wake.mjs%'" | Where-Object { $_.CommandLine -match 'round-wake\\.mjs["\\s]+--arm(\\s|$)' } | Select-Object -ExpandProperty ProcessId`],
      {windowsHide:true,encoding:'utf8',timeout:5000,stdio:['ignore','pipe','pipe']}).trim();
    if (!result) return [];
    if (/^\d+(?:\s+\d+)*$/.test(result)) return result.split(/\s+/);
  } catch { /* unknown */ }
}
export const slotCount=names=>names.filter(s=>/^slot-[1-4]$/.test(s)).length;
export function resourceLine(freeBytes,slots,alert='') {
  const status='RAM free '+(freeBytes/2**30).toFixed(2)+' GiB | main PC locks '+(slots??unknown)+
    '/4 | parallel suites by measured peaks and free RAM, exclusive builds, signed-in walks and full lane type checks'+
    ' | guard floors for walks and full lane type checks 2 GiB, builds and suites 4 GiB';
  return [status,compact(alert)].filter(Boolean).join(' | ');
}
function heavyJobs(latest,now) {
  if (!Array.isArray(latest) || latest.length>32) return [];
  return latest.filter(j=>typeof j?.id==='string' && /^[a-f0-9-]{36}$/.test(j.id) &&
    typeof j.lane==='string' && /^\d{3,4}$/.test(j.lane) && Number.isSafeInteger(j.at) && j.at>0 && j.at<=now &&
    (j.outcome==='interrupted'?j.code===null:['passed','guard-stop','failed','startup-failed'].includes(j.outcome) &&
      Number.isInteger(j.code) && (j.code===0)===(j.outcome==='passed')));
}
// A lock snapshot cannot establish continuous idle time, readiness or priority.
// Check even with an empty queue. A release build can still be unsubmitted.
function heavyCheck(data,wake,now) {
  const {slots}=data.capacity??{}, {busy,waiting,uncertain}=data.claims??{};
  if (slots!==0) return '';
  if (busy?.size!==0||uncertain?.size!==0||!(waiting instanceof Set))
    return ' | HEAVY UNKNOWN — reconcile zero locks with claims before scheduling';
  const latest=data.wake?.activity?.heavy?.latest;
  const jobs=heavyJobs(latest,data.wakeSampledAt??now);
  const last=jobs.sort((a,b)=>b.at-a.at)[0];
  const age=wake.line.startsWith('WAKE armed')&&last&&last.code!==null&&jobs.length===latest.length
    ?Math.floor(((data.wakeSampledAt??now)-last.at)/60000):null;
  const lanes=[...waiting].filter(id=>/^\d{3,4}$/.test(id)).sort();
  const check=lanes.length?'verify queue '+lanes.join(',')+' and holds':'check next eligible build, walk or suite';
  return ' | HEAVY CHECK — zero locks, last recorded finish '+(age===null?'UNKNOWN':age+'m ago')+
    (age>=10?' (≥10m)':'')+'. '+check+' now. Verify owner, prerequisites and gate';
}
function heavyStatus(latest,now) {
  const jobs=heavyJobs(latest,now);
  const last=jobs[0];
  if (!last) return '';
  const green=jobs.filter(j=>j.outcome==='passed').length;
  const interrupted=jobs.filter(j=>j.outcome==='interrupted').length;
  return ' | heavy latest per lane green/failed/interrupted '+[green,jobs.length-green-interrupted,interrupted].join('/')+
    ' | '+last.lane+' '+last.id+' '+last.outcome+' code='+(last.code??'?')+
    (last.code===null?' started ':' ended ')+format(last.at)+' local time';
}
export function wakeStatus(record,pids,now,from,sampledAt=now,invalidLanes=[]) {
  const {pid,supervisorPid,armedUntil,heartbeat,onTime,onTimeAt,due}=record??{};
  const validPid=n=>Number.isSafeInteger(n)&&n>0;
  const timestamp=n=>Number.isSafeInteger(n)&&n>0&&n<=8640000000000000-3*hour;
  const age=timestamp(heartbeat)?sampledAt-heartbeat:NaN;
  const invalid=new Set([...invalidLanes,...(Array.isArray(record?.invalidLanes)?record.invalidLanes:[])]
    .filter(id=>['string','number'].includes(typeof id)&&/^\d{3,4}$/.test(id)).map(String));
  const details=' | PID '+(validPid(pid)?pid:unknown)+(validPid(supervisorPid)?' supervisor PID '+supervisorPid:'')+
    ' | heartbeat '+(timestamp(heartbeat)?new Date(heartbeat+3*hour).toISOString().slice(0,19).replace('T',' ')+' local time':unknown)+
    ' age='+(age>=0?Math.floor(age/1000)+'s':unknown)+(invalid.size?' | invalid lanes '+[...invalid].join(','):'')+
    heavyStatus(record?.activity?.heavy?.latest,sampledAt);
  const lease=(timestamp(armedUntil)?' until '+format(armedUntil).slice(0,5)+' local time':'')+
    (timestamp(due)?' due '+format(due).slice(0,5):'');
  // Session discovery may cross a 5s heartbeat. Check freshness at the read,
  // but never credit a pickup after the fixed round cutoff.
  if (!validPid(pid)||!pids?.includes(String(pid))||sampledAt<now||!(age>=0&&age<60000)||
      !timestamp(armedUntil)||armedUntil<=sampledAt) {
    const reason=age>=60000?'stale heartbeat':age<0?'future heartbeat':!Number.isFinite(age)?'missing heartbeat':
      !timestamp(armedUntil)||armedUntil<=sampledAt?'lease unavailable or expired':'unverified watcher';
    return {line:'WAKE NOT ARMED | DOWN ('+reason+') | lease'+(lease||' ?')+' | on-time=0'+details,credit:0};
  }
  // Only scheduled ACKs populate onTimeAt. Cross-check their deadlines against
  // the watcher's next 30-minute timer, including a scheduled pickup in flight.
  const times=Array.isArray(onTimeAt)?onTimeAt:[];
  const interval=hour/2, inFlight=record.pending&&record.scheduled?1:0;
  const valid=Number.isSafeInteger(onTime)&&onTime>0&&times.length===Math.min(onTime,2)&&
    timestamp(due)&&times.every((t,i)=>{
      const deadline=record.due-(times.length-i+inFlight)*interval;
      return Number.isSafeInteger(t)&&t>=deadline&&t<=deadline+60000&&t<=heartbeat;
    });
  const credit=valid?times.filter(t=>t>=from&&t<=now).length:0;
  return {line:'WAKE armed'+lease+' | on-time='+credit+' | HEALTHY'+details,credit};
}

// An old inventory cannot open a gate. Count only status-backed product refs
// outside local dev. Summary age does not establish whether a merge is running.
export function queueEvidence([cwd,branches],rows,now,run) {
  const git=run??((...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',
    timeout:5000,windowsHide:true,stdio:['ignore','pipe','pipe']}).trim());
  const refs=branches.filter(branch=>branch==='example/engine-branch-a'?rows['9326']:
    rows[/^([0-9]+)-/.exec(branch)?.[1]]).map(b=>'refs/heads/'+b);
  const current=git('for-each-ref','--format=%(refname)','refs/heads').split(/\r?\n/);
  if (!current.includes('refs/heads/dev')||!branches.every(b=>current.includes('refs/heads/'+b))) return {};
  if (!refs.length) return {visible:0};
  const tips=git('for-each-ref','--no-merged=refs/heads/dev','--format=%(objectname)',...refs);
  if (!tips) return {visible:0,older:0};
  const independent=git('merge-base','--independent',...tips.split(/\r?\n/)).split(/\r?\n/);
  const summaries=new Set();
  for (const tip of independent) {
    const added=git('diff','--diff-filter=A','--name-only','refs/heads/dev',tip,'--','.planning/phases/*/*-SUMMARY.md');
    for (const path of added.split(/\r?\n/)) if (path) summaries.add(path);
  }
  const old=git('log','--before=@'+Math.floor((now-48*hour)/1000),'--diff-filter=A','--format=','--name-only',
    ...independent,'--not','refs/heads/dev','--','.planning/phases/*/*-SUMMARY.md');
  return {visible:independent.length,older:new Set(old.split(/\r?\n/).filter(path=>summaries.has(path))).size};
}
export function queueLines(checkpoint,inventory,now,rows,lookup) {
  const max=limits;
  const waiting=inventory?.deliveryWaiting===true||inventory?.passedWaiting===true||
    Object.values(rows).some(row=>/\| Yes \|$|\b(?:built|saved|awaiting merge)\b/i.test(row));
  return checkpoint.split('\n').map(line=>{
    const name=/^PLAN GATE (app|sidea|sideb):/.exec(line)?.[1];
    if (!name) return line;
    if (!line.includes('refresh inventory')) return waiting?
      line.replaceAll('OPEN','CLOSED').replace(/; [^)]*\)$/,'; delivery first)'):line;
    const last=inventory?.[name],stamp=inventory?.at;
    let ref={};
    try { ref=lookup(name); } catch { /* missing ref evidence stays unknown */ }
    const prior=Number.isSafeInteger(stamp)&&stamp<=now&&[last?.open,last?.ready,last?.debt].every(v=>Number.isSafeInteger(v)&&v>=0)
      ?' | last '+format(stamp)+' local time open/ready/debt '+[last.open,last.ready,last.debt].join('/'):'';
    return 'PLAN GATE '+name+': CLOSED (status refs '+(ref.visible??'?')+'/'+max[name]+', ready=?, debt=?, >48h summaries='+
      (ref.older??'?')+', BUILD CLOSED; '+(waiting?'delivery first, ':'')+'stale or incomplete)'+prior;
  }).join('\n');
}
function lightWaiting({phases,statuses},now) {
  const rows=phases?.rows??[], queue=rows.filter(r=>(phases.queue??landingOrder).includes(r.id));
  const blocked=queue.length>0&&phases.open<=limits.app&&queue.every(({id,blocker})=>
    statuses?.[id]?.mergeReady===false&&blocker&&!/^(?:unknown|none)/i.test(blocker));
  const ready=[];
  for (const {id,plans,head} of rows) {
    const status=statuses?.[id];
    if (!status||status.mergeReady||!plans||head&&!head.startsWith(status.sha)||
      /^(?:owner|release|heavy)[ -]only\b/i.test(status.blocker)) continue;
    const eligible=n=>!plans.deferred.some(item=>item.split(' ')[0]===n);
    const spare=blocked&&plans.todo.some(n=>eligible(n)&&(id==='624'||id==='625'&&['03','04'].includes(n)||
      id==='631'&&['03d','04'].includes(n)));
    const age=now-Date.parse(status.time);
    const declared=age>=0&&age<hour&&plans.started.some(eligible)&&
      /(?:^|[.;|]\s*)light work ready\b/i.test(status.next);
    if (declared||spare) ready.push(id);
  }
  return ready;
}
function loadSummary(data,counts,now,previous,landing) {
  const {sessions}=data;
  const live=sessions?.filter(s=>s.status==='active');
  const roles=['coord','group','lead','helper','merge','plan'];
  const load=roles.map(role=>role+'='+(live?.filter(s=>s.role===role).length??unknown));
  load.push('watch='+ (data.watchers?.length??unknown)+(data.watchers?.length?' PID '+data.watchers.join(','):''));
  const short=name=>name.replace(/^lead(\d+)$/,'L$1').replace(/^review(\d+)$/,'R$1').replace(/^g1_([a-z])_(\d+)$/,'G1$1$2');
  const unique=sessions&&new Set(sessions.map(s=>short(s.name))).size===sessions.length;
  const busy=live?.filter(s=>!['coord','group'].includes(s.role)).length;
  // Keep the full staffing and landing inventory visible. Withhold routine
  // refill suggestions on both machines while only diagnosis is eligible.
  const eligible={...data,statuses:Object.fromEntries(Object.entries(data.statuses??{})
    .filter(([id])=>!landing[id]?.aside?.waiting))};
  const ready=lightWaiting(eligible,now);
  const averages=sessions?.filter(s=>s.count>0).map(s=>
    (unique?short(s.name):s.name)+'='+Math.round(s.sum/s.count)+'/'+s.count);
  const retired=sessions?.filter(s=>s.role!=='coord'&&s.status==='idle'&&s.context>100000&&s.count>0);
  const workers='CTX 60m avg input tokens/calls '+(averages?.length?averages.join(' ')+' others':'all')+
    ' n/a/0 | busy workers '+(busy??unknown)+' | light ready '+ready.length+' '+(ready.join(',')||'-')+
    (retired?.length?' | Fresh helper for new work after '+retired.map(s=>short(s.name)).join(','):'')+
    (busy<3&&ready.length?' | REFILL NOW':'');
  const contexts=['active','idle','unknown'].flatMap(status=>{
    const group=sessions?.filter(s=>s.status===status);
    return group?.length?['CTX '+status+' '+group.map(s=>
      (unique?short(s.name):s.name)+'='+(s.context??unknown)+'/'+(s.compactions??unknown)).join(' ')]:[];
  });
  const alert=secondPcAlert(eligible,now,previous);
  const pc=(data.remote?.summary??data.secondPC)?.replace('heartbeat=','beat=')??('secondPC='+(counts.secondpc??unknown));
  return ['LOAD '+load.join(' ')+' light='+(counts.light??unknown)+' '+pc+
    ' idle work='+(counts.idle??unknown)+(alert?' | '+alert:''), staffing(data,now), workers,
    ...contexts.length?contexts:['CTX unknown']];
}

// Group shared paths by their affected lanes. Qualify identical basenames
// even if one of those paths belongs to an unchanged lane.
function conflictDelta(files={},previous={}) {
  const hashes={}, names=new Map(), paths=new Map(), groups=new Map();
  for (const [lane,list] of Object.entries(files)) {
    hashes[lane]=sha(JSON.stringify(list));
    for (const path of list??[]) {
      const base=path.split('/').pop();
      if (!names.has(base)) names.set(base,new Set());
      names.get(base).add(path);
      if (!paths.has(path)) paths.set(path,[]);
      paths.get(path).push(lane);
    }
    if (previous[lane]!==hashes[lane]&&!list?.length&&(previous[lane]||!list))
      groups.set(lane,[list?'none':'?']);
  }
  for (const [path,lanes] of paths) {
    if (!lanes.some(l=>hashes[l]!==previous[l])) continue;
    const key=lanes.join('+'),base=path.split('/').pop();
    if (!groups.has(key)) groups.set(key,[]);
    const label=names.get(base).size>1?path:base;
    groups.get(key).push(/^[\w./-]+$/.test(label)?label:compact(JSON.stringify(label)));
  }
  return {hashes,text:[...groups].map(([key,labels])=>key+'='+labels.join(' ')).join(' | ')};
}

function qualifies({from,now,bytes,compactions,restart,fixes,wakes,loops}) {
  const restarted=compactions===0||(Number.isSafeInteger(restart)&&restart>0&&restart<60000);
  return now-from===hour&&Number.isSafeInteger(bytes)&&bytes>=0&&bytes<byteLimit&&
    Number.isInteger(compactions)&&compactions>=0&&compactions<=2&&restarted&&fixes>0&&wakes===2&&loops===0;
}
// A loop observation belongs to one exact measured hour. It never renews itself.
export function loopCount(record,from,now) {
  if (record?.from!==from||record.to!==now||now-from!==hour) return;
  const values=[record.unresolved,record.repeatedAdmissions];
  if (values.every(n=>Number.isSafeInteger(n)&&n>=0)) return Math.max(...values);
}
function compactGates(checkpoint) {
  const [raw,...gates]=checkpoint.split(/\r?\n/).map(compact);
  const delivery=raw.replace('60m: saved fixes=','60m fixes=').replace(', dev merges=',' dev merges=');
  const parts=gates.map(g=>/^PLAN GATE (app|sidea|sideb): CLOSED \(status refs ([?\d]+\/\d+), ready=\?, debt=\?, >48h summaries=([?\d]+), BUILD CLOSED; (delivery first, )?stale or incomplete\)(?: \| last ([\d:]+) local time open\/ready\/debt (\d+\/\d+\/\d+))?$/.exec(g));
  if (parts.length!==3||!parts.every(p=>p&&p[4]===parts[0][4]&&p[5]===parts[0][5])) return [delivery,...gates];
  const [, , , ,waiting,stamp]=parts[0];
  return [delivery,'PLAN/BUILD CLOSED stale'+(waiting?' delivery first':'')+' ready=? debt=? | refs >48h'+
    (stamp?' last open/ready/debt '+stamp+' local time':' last=?')+' | '+
    parts.map(([,name,refs,older,,,last])=>name+' '+refs+' '+older+(last?' '+last:'')).join(' ')];
}
// Live state also serves the watcher and landing readers. Keep their fields
// plain and within 64 KiB. Only private field digests may be compressed.
function priorFields(value) {
  if (typeof value!=='string') return value;
  try { return JSON.parse(inflateRawSync(Buffer.from(value,'base64'),{maxOutputLength:256*1024})); }
  catch { return undefined; } // Redisplay every lane on a lost baseline.
}
function fitBaseline(state,counts,sessionCache) {
  const hashes=JSON.stringify(state.fieldHashes);
  if (hashes.length>16*1024) state.fieldHashes=deflateRawSync(hashes).toString('base64');
  const fits=()=>Buffer.byteLength(JSON.stringify(state))<65536;
  if (!fits()) delete state.fieldHashes;
  if (counts) {
    state.lagCounts=counts;
    if (!fits()) delete state.lagCounts;
  }
  if (sessionCache) {
    state.sessionCache=sessionCache;
    if (!fits()) delete state.sessionCache;
  }
}
function laneDelta(key,row,previous,store) {
  const cells=row.split('|').slice(2,-1).map(s=>s.trim());
  if (cells.length!==fields.length+1) return row.split('|').map(cell=>cell.length>84?cell.slice(0,82)+'… ':cell).join('|');
  const labels=[...fields,'merge'];
  const digests=store[key]=cells.map(sha);
  const selected=[];
  // Keep the entire decision and question first. Never omit a cleared value.
  for (const i of [6,7,9,0,1,2,3,4,5,8]) {
    if (previous?.[i]===digests[i]||(!previous&&cells[i]==='—')) continue;
    const text=cells[i];
    selected.push(labels[i]+'='+(i===8&&Number.isFinite(Date.parse(text))?format(Date.parse(text))+' local time':
      [2,4,5].includes(i)&&text.length>84?text.slice(0,82)+'…':text));
  }
  return key+' '+selected.join(' | ');
}
// Inspect live requests before delta suppression. Oversized cards can prompt a
// manual check only. Never trust a clipped decision or expose its hidden tail.
function ownerAlert({statuses,phases,ownerPreviews},questions,open,night) {
  const idPattern=/\b\d{3,4}-[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*\b/g;
  const resolved=questions.split(/\r?\n/).filter(line=>/\b(?:ANSWERED|DEFERRED|CLOSED|APPROVED)\b/.test(line));
  const logged=new Set([open??'',...resolved].flatMap(line=>line.match(idPattern)??[]));
  // Old cards lacked IDs. Only a logged ID plus a lane-specific, literal topic
  // can cover their free-text route. A different question remains independent.
  const routes=[...questions.matchAll(/^<!-- owner-route:([\w-]+) \| (.+?) -->$/gm)]
    .filter(([,id])=>logged.has(id));
  const through=/\b(?:through|via|ask|escalate to|raise with|await(?:ing)?|wait(?:ing)? for) (?:the )?owner\b/i;
  const needs=/\bowner(?:'s|’s)?[ -](?:only|approval|action|decision|authorization|permission|sign-off)\b|\bonly (?:the )?owner can\b|\bdeploy only at owner-approved release\b/i;
  const settled=/\b(?:no owner|no longer|already (?:approved|asked)|approved by|not (?:required|needed)|do not ask|answered|deferred)\b/i;
  const pending=[];
  for (const [lane,card] of Object.entries({...ownerPreviews,...statuses})) {
    if (phases?.landed?.includes(lane)) continue;
    const add=text=>pending.push(lane+' '+(ownerPreviews?.[lane]?'verify oversized card before asking':text));
    const request=compact(card.question??'');
    if (request&&!/^(?:[-—–]|none\.?|n\/a)$/i.test(request)) {
      const id=request.match(idPattern)?.[0];
      if (!(id?logged.has(id):questions.includes(request))&&!/^(?:answered|closed|deferred)\b/i.test(request)) add(request);
      continue;
    }
    for (const field of [card.blocker,card.next]) {
      const text=compact(field??'');
      if (!text||routes.some(([,id,topic])=>id.startsWith(lane+'-')&&text.includes(topic))) continue;
      const signal=text.split(/(?<=[.!?;])\s+/).find(s=>(through.test(s)||needs.test(s))&&!settled.test(s));
      if (!signal||logged.has(signal.match(idPattern)?.[0])||questions.includes(signal)) continue;
      add(text);
      break;
    }
  }
  if (!pending.length) return '';
  const route=night?'NIGHT · coordinator decides and logs why, else packet to Claude. Hold six owner exceptions per HANDBACK-NOTES.md':
    'QUESTION FOR OWNER · ask in main chat this round with recommendation, deadline, impact and parallel work';
  return route+' · '+pending.join(' / ');
}
export function render({now,board,questions,notes,checkpoint,resources,data,counts={},fixes,previous={}}) {
  const from=Math.max(start,now-hour);
  const rows=boardRows(board), digests={}, changes=[],fieldHashes={};
  const pastFields=priorFields(previous.fieldHashes);
  for (const [key,row] of Object.entries(rows)) {
    digests[key]=sha(row);
    const delta=laneDelta(key,row,pastFields?.[key],fieldHashes);
    if (digests[key]!==previous.rows?.[key]||(!pastFields&&fieldHashes[key])) changes.push(delta);
  }
  for (const key of Object.keys(previous.rows??{})) if (!rows[key]) changes.push('Removed lane '+key);
  const open=/^## Open\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(questions)?.[1];
  const noteHashes=notes?.map(sha)??previous.noteHashes;
  const fresh=notes?.filter((_,i)=>!previous.noteHashes?.includes(noteHashes[i]));
  const repeated=(notes?.length??0)-(fresh?.length??0);
  const wake=wakeStatus(data.wake,data.watchers,now,from,data.wakeSampledAt,data.invalidLanes);
  // Preserve the exact opening hour even if no round lands on its boundary.
  // Post-boundary reads, fixes and ACKs belong only to the rolling window.
  let firstHour=previous.firstHour;
  if (!firstHour&&now>start+hour&&data.first&&Number.isSafeInteger(data.first.bytes)) {
    const firstWake=wakeStatus(data.wake,data.watchers,start+hour,start,data.wakeSampledAt??now);
    firstHour={...data.first,from:start,now:start+hour,wakes:firstWake.credit};
    firstHour.eligible=qualifies(firstHour);
  }
  const proof=previous.proof??data.proof;
  // Include already merged refs on first observation. Resolve their dev
  // reflog once, even when the reporter never saw an open lane.
  const observed={...previous.landing};
  for (const id of data.phases?.landed??[]) observed[id]??={};
  const landing=landingSummary(data,observed,now,data.arrival);
  for (const [id,v] of Object.entries(landing.state)) {
    if (v.first||previous.landing?.[id]?.closed) continue;
    const ready=readyEvidence(data.acceptanceRoot,id,data.statuses?.[id],v.arrival?.at??now);
    if (ready) v.first=ready;
  }
  const delivery=outcomes({...landing.state,...landing.history},data,previous.weeklyBase,now);
  let costs;
  if (data.acceptanceRoot) {
    try { costs=acceptanceReport(data.acceptanceRoot,data,landing.state,previous,now); }
    catch { costs='ACCEPT timing unavailable — check local event files'; }
  }
  const details=['OWNER '+(compact(open??'')||unknown),
    ...compactGates(checkpoint),'ASYNC '+(proof?'PASS '+proof.map(format).join('<')+' local time':'unproven'),
    ...loadSummary(data,counts,now,previous,landing.state), resources];
  const hashes=details.map(sha);
  const usage=usageLine(data.weekly,now)+' | '+contextLine(data.contextCalls);
  const pair=data.efficiency;
  const efficiency=Array.isArray(pair)&&pair.length===2&&[pair[0],pair[1]].every(n=>Number.isSafeInteger(n)&&n>=0)
    ?pair.join(' '):'0 0';
  // Read once per report, including QUIET and watcher downtime. A previous
  // delivery, unchanged lane card or green result cannot hide a missing job.
  const issues=data.acceptanceRoot?jobIssues(data.acceptanceRoot):[];
  if (data.acceptanceRoot) issues.push(...legacyGuards(data.acceptanceRoot,data.claims,issues));
  const alerts=jobAlert(issues);
  // An example of a one-night mode (one window, UTC+3). Set your own window or remove it.
  const morning=Date.parse('2026-12-16T08:00:00+03:00');
  const night=now>=Date.parse('2026-12-16T00:20:00+03:00')&&now<morning;
  const owner=ownerAlert(data,questions,open,night);
  const lines=[...(owner?[owner]:[]),wake.line+alerts+heavyCheck(data,wake,now)+' | '+coordinatorLine(data.activity?.[1],data.recentWakes),
    usage,efficiency,...activityLines(data.activity),
    purposeLine(data.purposes),data.acp??'ACP dev ? local time | dirty ? AGE UNKNOWN | uncovered ? | consolidate ?',...details.filter((line,i)=>line.startsWith('CTX ')||line.startsWith('LOAD ')||
    line.startsWith('APP BUSY ')||line.startsWith('DELIVERY ')||line.startsWith('PLAN/')||/^PLAN GATE \w+:/.test(line)||line===resources||
    !previous.details?.includes(hashes[i]))];
  // The first published morning round consumes this one-time reminder, even on QUIET.
  if (now>=morning&&now<morning+4*hour&&(previous.at??0)<morning)
    lines.push('08:00 local time SUMMARY DUE · report progress, merges, night decisions, owner holds and every paid attempt including failures per HANDBACK-NOTES.md');
  if (firstHour&&!previous.firstHour) lines.push('FIRST 60m '+format(start)+'–'+format(start+hour)+
    ' local time reads≤'+firstHour.bytes+' B compactions='+firstHour.compactions+
    ' restart='+(firstHour.compactions===0?'n/a':firstHour.restart??unknown)+
    ' fixes='+(firstHour.fixes??unknown)+' wakes='+firstHour.wakes+'/2');
  if (!previous.noteHashes||fresh?.length||fresh===undefined||repeated) lines.push('CLAUDE '+
    (fresh===undefined?unknown:fresh.map(compact).join(', ')||'none new')+(repeated?' ('+repeated+' unchanged pending)':''));
  if (data.group) lines.push(data.group.replace(' active | status ',' @').replace(' local time | active assignments ',' local time active '));
  if (data.group2) lines.push(data.group2);
  const pathDigest=data.lag?sha(data.lag.details):undefined;
  const conflicts=conflictDelta(data.lag?.files,previous.conflictHashes);
  if (data.lag&&(data.lag.unknown||pathDigest!==previous.pathDigest||!previous.conflictHashes)) lines.push(data.lag.line);
  if (conflicts.text) lines.push('CONFLICTS '+conflicts.text);
  const capacity=capacityAlert(data.capacity,data.remote?.summary??data.secondPC,open,now,previous);
  if (capacity.line) lines.push(capacity.line);
  const [title,...progress]=phaseLines(data.phases);
  if (data.check) lines.push(data.check.line);
  if (landing.line) lines.push(landing.line);
  if (costs) lines.push(costs);
  lines.push(title);
  const batch=Math.max(1,Math.ceil(progress.length/Math.max(1,38-lines.length)));
  for (let i=0;i<progress.length;i+=batch) lines.push(progress.slice(i,i+batch).join(' / '));
  const available=Math.max(1,39-lines.length);
  if (changes.length>available) {
    const size=Math.ceil(changes.length/available);
    for (let i=0;i<changes.length;i+=size) lines.push(changes.slice(i,i+size).join(' / '));
  } else lines.push(...changes.length?changes:['BOARD unchanged']);
  const measured=Number.isSafeInteger(data.bytes)&&data.bytes>=0&&Number.isSafeInteger(data.compactions)&&
    data.sessions?.some(s=>s.role==='coord'&&s.status==='active'&&s.context>0);
  const tracked=measured&&Number.isSafeInteger(data.readTotal)&&data.readTotal>=data.bytes&&data.roots?.length>0;
  const prior=previous.summary;
  const loops=loopCount(data.loopObservation,from,now);
  const verified=prior?.from>=groupStart&&prior.now===previous.at&&prior.now<now&&now-prior.now<=hour&&
    qualifies({...prior,loops:loopCount(data.loopObservation,prior.from,prior.now)});
  const comparable=tracked&&prior?.now===previous.at&&previous.at<now&&Number.isSafeInteger(prior?.total)&&
    data.readTotal>=prior.total&&JSON.stringify(data.roots)===JSON.stringify(previous.roots);
  let report='', stage, summary;
  for (let n=0;n<12;n++) {
    const size=Buffer.byteLength(report);
    const bytes=measured?data.bytes+size:undefined;
    const total=tracked?data.readTotal+size:undefined;
    const delta=comparable?total-prior.total:undefined;
    // Strict <200000 B. Equal-width labels keep the size calculation stable.
    const budget=measured?byteLimit-1-bytes:undefined;
    const balance=measured?(budget<0?'over=':'left=')+String(Math.abs(budget)).padStart(6):'left=?';
    const eligible=qualifies({from,now,bytes,compactions:data.compactions,restart:data.restart,fixes,wakes:wake.credit,loops});
    const nextOK=from>=groupStart&&eligible;
    stage=delivery.headline+' | '+marker+' '+format(from)+'–'+format(now)+' local time B/h≤'+String(bytes??unknown).padStart(6)+' ΔB='+(delta??unknown)+' '+balance+
      ' compacts='+(data.compactions??unknown)+' restart='+(data.compactions===0?'n/a':data.restart??unknown)+' fixes='+(fixes??unknown)+
      ' wakes='+wake.credit+'/2 loops='+(loops??'?')+' | G2 18:05:05 | +1 only ≥19:05:05 '+
      (nextOK?'PASS':'HOLD')+(verified?' prior '+format(prior.now)+' PASS':'');
    const next=[stage,...lines].join('\n')+'\n';
    if (next===report) {
      summary={from,now,bytes,total,delta,budget,compactions:data.compactions,restart:data.restart,fixes,wakes:wake.credit,loops,eligible,nextOK};
      break;
    }
    report=next;
  }
  if (!summary || report.trimEnd().split('\n').length>40) throw Error('Invalid round');
  const updated=board.includes(marker)?board.replace(/^(?:READY→LANDED .*? \| )?Order 18 · Step 2.*$/m,()=>stage):
    board.replace(/^# .*$/m,line=>line+(board.includes('\r\n')?'\r\n\r\n':'\n\n')+stage);
  if (!updated.includes(stage)) throw Error('Missing board heading');
  if (now===start+hour) firstHour=summary;
  const state={at:now,weeklyBase:delivery.base,acpSince:data.acpSince,landing:landing.state,capacity:capacity.state,blockers:data.check?.blockers,rows:digests,fieldHashes,noteHashes,details:hashes,pathDigest,conflictHashes:conflicts.hashes,proof,roots:data.roots,summary,firstHour,
    nextVerified:previous.nextVerified??(verified?{...prior,loops:0,eligible:true,nextOK:true}:summary.nextOK?summary:undefined),
    firstPass:previous.firstPass??(firstHour?.eligible?firstHour:summary.eligible?summary:undefined)};
  fitBaseline(state,data.lag?.counts,data.sessionCache);
  const outstanding=data.remote?.unresolved??[];
  const jobs=outstanding.length?'\n## Second PC unresolved jobs\n\n'+outstanding.map(({key,minutes,overdue,queued,supersededBy})=>
    '- `'+key+'` '+minutes+'m '+(queued?'queued':'sent')+(supersededBy?
      ' — SUPERSEDED by `'+supersededBy+'` (identical script, exit 0, complete output). Original exit unknown.':
      overdue?' — OVERDUE, check outcome':'')).join('\n')+'\n':'';
  return {report,state,updated:updated+jobs+(data.lag?'\n'+data.lag.details:''),baseline:previous.at??null};
}
export function options(args) {
  const counts={};
  for (const arg of args) {
    const match=/^--(light|secondpc|idle)=(\d{1,3})$/.exec(arg);
    if (!match || match[1] in counts) throw Error('Invalid inventory');
    counts[match[1]]=Number(match[2]);
  }
  return counts;
}

// Only the coordinator runs the real command. Never follow a packet link,
// forward an unbound body, write a receipt or persist a packet in round state.
export function pendingNotes(output,read) {
  const bindings=output.matchAll(/^  Expected review binding: Packet-SHA256: (Claude out\/[\w .-]+\.md) ([a-f0-9]{64})\r?$/gm);
  const result=[];
  let room=7500;
  for (const [,file,digest] of bindings) {
    let text='Packet-SHA256: '+file+' '+digest;
    const body=read(file);
    if (body && body.length<=Math.min(room,4096) && sha(body)===digest &&
        !/(?:-----BEGIN|Bearer\s|(?:password|token|key|secret)\s*[:=]\s*\S+)/i.test(body.toString())) {
      text+=' '+compact(body.toString());
      room-=body.length;
    } else text+=' [body withheld]';
    result.push(text);
  }
  const n=Number(/COLLABORATION INBOX: (\d+) pending/.exec(output)?.[1]??0);
  if (result.length!==n) result.push('Check unresolved inbox bindings');
  return result;
}

// A lane's arrival is read from the reflog of the branch it lands into: its card's home, else dev.
export function arrivalFor(root) {
  return (tip,id)=>{
    let home='dev';
    try {if (id!==undefined) {const card=heavyPriority.readCard(root,String(id));if (card) home=heavyPriority.homeOf(card);}} catch {}
    return homeArrival(root,tip,home);
  };
}
const script=fileURLToPath(import.meta.url);
export function target() {
  const root=resolve(dirname(script),'../..'), now=Date.now();
  requireDev(root,process.cwd());
  assertActiveHandover(root,now);
  if (execFileSync('git',['branch','--show-current'],{cwd:root,windowsHide:true,encoding:'utf8',
    timeout:5000,stdio:['ignore','pipe','pipe']}).trim()!=='dev') throw Error('Wrong branch');
  const dev=join(root,'.planning/workstreams/dev'), boardPath=join(dev,'DISPATCH-BOARD-NOW.md');
  const path=join(root,'.deploy-temp/round-state.json');
  try {
    if (realpathSync(dirname(path))!==dirname(path)) throw Error('Unsafe state directory');
  } catch (e) {
    if (e.code!=='ENOENT'||lstatSync(dirname(path),{throwIfNoEntry:false})) throw e;
  }
  let previous={};
  try { previous=jsonFile(path,65536); } catch (e) { if (e.code!=='ENOENT') throw e; }
  if (now<start || previous.at>now) throw Error('Clock inconsistent');
  return {root,dev,boardPath,path,previous,now};
}

export const snapshotBytes=256*1024;
export function encodeSnapshot(output) {
  const raw=Buffer.from(JSON.stringify(output));
  // Keep the original ASCII pipe for small reports. Never clip a warning,
  // decision or path list to fit the transport.
  return (raw.length>snapshotBytes*3/4?gzipSync(raw):raw).toString('base64');
}
async function main() {
  const args=process.argv.slice(2), snapshot=args[0]==='--snapshot';
  const counts=options(snapshot?args.slice(1):args);
  const {root,dev,previous,now}=target();
  const lag=collectLanes(now,previous.lagCounts);
  const from=Math.max(start,now-hour);
  let probe;
  try {
    const value=jsonFile(join(root,'.deploy-temp/order18-lead-probe.json'),1024);
    if (lanes.includes(value.lane)&&Number.isSafeInteger(value.at)&&value.at>=from&&value.at<=now) probe=value;
  } catch { /* optional one-off marker */ }
  const data=await localSessions(previous.roots??[],from,now,probe,!previous.firstHour&&now>start+hour,root,previous.sessionCache);
  data.watchers=watchers();
  data.remote=oldComputer(join(homedir(),'.claude/second-pc-link'),Date.now());
  data.wake=readWake(root);
  data.wakeSampledAt=Date.now();
  try { data.loopObservation=jsonFile(join(root,'.deploy-temp/order18-loops.json'),1024); } catch {}
  let slots, notes;
  data.claims=localClaims(join(homedir(),'.claude/gate-slots'),Date.now());
  try { slots=slotCount(readdirSync(join(homedir(),'.claude/gate-slots'))); } catch {}
  try {
    const dir=join(root,'Claude out');
    const output=execFileSync(process.execPath,['--no-warnings','scripts/check-collaboration-inbox.js','codex'],
      {cwd:root,windowsHide:true,encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe'],
        env:{...process.env,COLLABORATION_SCANNER_NO_AUDIT:'1',AI_CONTENT_COLLAB_ROOT:root,GIT_OPTIONAL_LOCKS:'0'}});
    const pending=pendingNotes(output,file=>{
      const path=join(root,file), stat=lstatSync(path);
      if (stat.isFile() && stat.nlink===1 && stat.size<=4096 && realpathSync(path)===path) return readFileSync(path);
    });
    notes=readdirSync(dir).filter(name=>/\.md$/i.test(name)).filter(name=>{
      const file=lstatSync(join(dir,name));
      return file.isFile() && !pending.some(s=>s.includes('/'+name+' ')) &&
        Math.max(file.birthtimeMs,file.mtimeMs)>(previous.at??start);
    }).sort().concat(pending);
  } catch {}
  const freeBytes=freemem();
  data.capacity={holds:[],freeBytes,slots};
  const {default:memory}=await import((await import('./layout.mjs')).frameworkUrl('heavy-memory.cjs'));
  const resources=resourceLine(freeBytes,slots,memory.pauseAlert(root));
  const fixes=saved(root,from,now);
  if (data.first) data.first.fixes=saved(root,start,start+hour);
  const statuses={};
  data.invalidLanes=[];
  const questions=readFileSync(join(dev,'OWNER-QUESTIONS.md'),'utf8'), context={questions,previous};
  const board=currentBoard(dev,Date.now,data.capacity.holds,statuses,data.invalidLanes,context);
  data.ownerPreviews=context.ownerPreviews;
  data.phases=context.phases;
  data.arrival=arrivalFor(root);
  data.acceptanceRoot=root;
  data.check=context.check;
  data.statuses=statuses;
  Object.assign(data,orderSnapshot(root,now,questions,previous.acpSince));
  const [app,sideb,sidea]=repositories(root), rows=boardRows(board);
  // Preserve the inventory without feeding preview text to gate heuristics.
  for (const lane of data.invalidLanes) rows[lane]='Invalid lane status';
  let gate;
  try { gate=jsonFile(join(root,'.deploy-temp/planning-gate.json'),4096); } catch {}
  const checkpoint=queueLines(checkpointReport(root,now,[app,sideb,sidea],data.phases),gate,now,rows,
    name=>{
      const evidence=queueEvidence({app,sideb,sidea}[name],rows,now);
      return name==='app'?{...evidence,visible:data.phases.open}:evidence;
    });
  data.lag=await lag;
  const output=render({now,board,questions,notes,checkpoint,resources,data,counts,fixes,previous});
  // ASCII survives Windows PowerShell native pipes. The publisher never rescans.
  process.stdout.write(snapshot?encodeSnapshot(output)+'\n':output.report);
}
if (process.argv[1] && resolve(process.argv[1])===script) main().catch(error=>{
  if (/^Incomplete lane \d+$/.test(error.message)) console.error(error.message);
  console.error('Step 2 HOLD. Round unavailable. Check dev, handover, clock, board, state and count flags.');
  process.exitCode=1;
});
