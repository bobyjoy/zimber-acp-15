// Read-only local lifecycle counters. No transcript parsing, commands, or child processes.
import {createHash} from 'node:crypto';
import {closeSync,fstatSync,lstatSync,openSync,opendirSync,readFileSync,readSync,readdirSync,realpathSync,watch} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {rolloutPath} from './round-report.mjs';
import {sampleWeekly,weeklyStop} from './weekly-usage.mjs';

const hash = id => createHash('sha256').update(id).digest('hex').slice(0,24);
const slot = /^slot-[1-4]$/;
const jobName=/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})(\.running)?\.json$/;
const direct=path=>realpathSync.native(path).toLowerCase()===resolve(path).toLowerCase();
function jobRecord(path,id,running,now) {
  const st=lstatSync(path);
  if (!st.isFile() || st.nlink!==1 || st.size>2048 || !direct(path)) return;
  const fd=openSync(path,'r');
  let row;
  try {
    const opened=fstatSync(fd), bytes=Buffer.alloc(st.size);
    if (opened.ino!==st.ino || opened.size!==st.size || opened.nlink!==1 ||
        readSync(fd,bytes)!==bytes.length) return;
    row=JSON.parse(bytes.toString());
  } finally { closeSync(fd); }
  if (row?.id!==id || typeof row.lane!=='string' || !/^\d{3,4}$/.test(row.lane) ||
      typeof row.label!=='string' || !new RegExp('^'+row.lane+'-(split|generate|walk-build|types|walk)-[a-f0-9]{10}-'+id.slice(0,8)+'$').test(row.label)) return;
  const date=running?row.supervisorStartedAt:row.endedAt, at=Date.parse(date);
  if (!(at>0 && at<=now) || new Date(at).toISOString()!==date) return;
  if (running) {
    if (!Number.isSafeInteger(row.supervisorPid) || row.supervisorPid<=0) return;
    return {id,lane:row.lane,at,outcome:'interrupted',code:null};
  }
  const {code,outcome}=row;
  if (!Number.isInteger(code) || code< -2147483648 || code>4294967295 ||
      !['passed','failed','guard-stop','startup-failed'].includes(outcome) ||
      (code===0)!==(outcome==='passed') || (outcome==='guard-stop' && code!==125)) return;
  return {id,lane:row.lane,at,outcome,code};
}

// An unlocked, empty lease proves the exact supervisor is gone. A busy or
// unreadable file proves nothing. Recheck the terminal after observing unlock.
function interrupted(dir,id,DatabaseSync) {
  const file=join(dir,id+'.lease'), st=lstatSync(file);
  if (!st.isFile() || st.nlink!==1 || st.size!==0 || !direct(file)) return false;
  const db=new DatabaseSync(file,{readOnly:true});
  try { db.prepare('SELECT count(*) FROM sqlite_schema').get(); }
  finally { db.close(); }
  try { lstatSync(join(dir,id+'.json')); return false; }
  catch (error) { return error.code==='ENOENT'; }
}

// Inherit receipts through the normal atomic watcher checkpoint. Include
// completions written before installation or during downtime on the first scan.
export function heavyEvents(root,state,DatabaseSync) {
  const dir=join(root,'.deploy-temp/heavy-completions');
  const receipt=(at,id)=>String(at).padStart(16,'0')+id;
  let cursor, floor;
  function close() { cursor?.closeSync(); cursor=undefined; }
  return {
    sample(now=Date.now()) {
      let n=0;
      try {
        if (!cursor) {
          if (!lstatSync(dir).isDirectory() || !direct(dir)) return 0;
          cursor=opendirSync(dir);
          floor=state.heavy?.through??'';
        }
        // Bound each pass even when a damaged producer leaves many files.
        for (let i=0;i<64;i++) {
          const entry=cursor.readSync();
          if (!entry) { close(); break; }
          const match=jobName.exec(entry.name);
          if (!match || !entry.isFile()) continue;
          const [,id,running]=match;
          if (state.heavy?.seen[id]) continue;
          try {
            const job=jobRecord(join(dir,entry.name),id,running,now);
            if (!job || receipt(job.at,id)<=floor || (running && !interrupted(dir,id,DatabaseSync))) continue;
            const h=state.heavy??={seen:{},latest:[]};
            h.seen[id]=job.at;
            // Retain a bounded overlap for out-of-order results, plus the
            // newest status per lane. Never let a late old failure replace it.
            const ids=Object.keys(h.seen);
            if (ids.length>256) {
              const oldest=ids.reduce((a,b)=>receipt(h.seen[a],a)<receipt(h.seen[b],b)?a:b);
              const cutoff=receipt(h.seen[oldest],oldest);
              if (!h.through || h.through<cutoff) h.through=cutoff;
              delete h.seen[oldest];
            }
            if (!h.latest.some(j=>j.lane===job.lane && j.at>job.at))
              h.latest=[job,...h.latest.filter(j=>j.lane!==job.lane)].sort((a,b)=>b.at-a.at).slice(0,32);
            n++;
          } catch { /* Missing, busy, indirect or malformed job. Retry on the next pass. */ }
        }
      } catch { close(); } // A missing marker directory is normal before first use.
      return n;
    },
    close
  };
}
function identity(path) {
  try {
    const stat=lstatSync(path,{bigint:true});
    if (stat.isSymbolicLink()) throw Error('Indirect slot');
    return [stat.ino,stat.birthtimeNs].join('-');
  } catch (e) { if (e.code==='ENOENT') return null; throw e; }
}

// On Windows both rename callbacks can arrive after a short slot has already
// disappeared. Preserve that release even if both periodic samples see free.
export function slots(dir,state,subscribe=watch) {
  let released=false, failure;
  const occupied=state.slots??={};
  const unseen=new Set();
  function inspect(name,event=false) {
    if (!slot.test(name)) return;
    const before=occupied[name], after=identity(join(dir,name));
    if (before && before!==after) released=true;
    // One delayed notification for an already empty slot is not a finish.
    // A create/delete pair between samples still represents a short run.
    if (event && !before && !after) {
      if (unseen.has(name)) released=true;
      unseen.add(name);
    } else if (after) unseen.delete(name);
    occupied[name]=after;
  }
  const listener=subscribe(dir,(kind,name)=>{
    if (kind!=='rename' || !name) return;
    try { inspect(name,true); } catch (error) { failure=error; }
  });
  listener.on('error',error=>{failure=error;});
  return {
    sample() {
      if (failure) throw failure;
      for (let i=1;i<=4;i++) inspect('slot-'+i);
      const changed=released;
      unseen.clear();
      released=false;
      return changed;
    },
    close:()=>listener.close()
  };
}

export function groups(root) {
  const temp=join(root,'.deploy-temp'), ids=[];
  for (const name of readdirSync(temp)) {
    const match=/^(G\d+)-\d{4}$/.exec(name);
    if (!match) continue;
    const path=join(temp,name,'resume.json');
    try {
      const st=lstatSync(path);
      if (!st.isFile() || st.nlink!==1 || st.size>8192 ||
          realpathSync.native(path).toLowerCase()!==resolve(path).toLowerCase()) continue;
      const row=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
      if (row.group===match[1] && /^[a-f\d-]{36}$/i.test(row.session)) ids.push(row.session);
    } catch { /* A bad group registration cannot add a worker. */ }
  }
  return ids;
}

// Only bind descendants of this coordinator, plus separately registered groups
// and their descendants. Never treat this coordinator's own turn as a worker.
export function workers(db,root,registered) {
  const rows=db.prepare('WITH RECURSIVE team(id) AS ('+
    ' SELECT id FROM threads WHERE id=? AND agent_path IS NULL'+
    ' UNION SELECT child_thread_id FROM thread_spawn_edges JOIN team ON parent_thread_id=team.id'+
    ') SELECT id,rollout_path,created_at_ms FROM threads JOIN team USING (id) WHERE id<>?');
  const members=new Map();
  for (const id of new Set([root,...registered]))
    for (const row of rows.all(id,root)) members.set(hash(row.id),row);
  return members;
}

// Only token counters need more than the event envelope. Read numeric quota
// metadata from the same stream and retain just the reset of a crossed limit.
const counter=/^\{"timestamp":"([\dT:.Z-]+)",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"token_count"/;
const terminal=/^\{"timestamp":"([\dT:.Z-]+)",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"(?:task_complete|turn_aborted)"/;
export function completions(rows,base,state,now) {
  const initial=!state.positions;
  const positions=state.positions??={};
  state.since??=now;
  let count=0;
  for (const [id,row] of rows) {
    let path, st;
    try {
      path=rolloutPath(row.rollout_path,base);
      st=lstatSync(path);
    } catch { continue; } // Skip a missing, invalid or unreadable worker path.
    const before=positions[id];
    let cursor=before ?? (initial || row.coordinator ? st.size : 0);
    if (cursor>st.size) cursor=st.size; // never replay compacted history
    if (cursor<st.size) {
      let fd;
      try {
        fd=openSync(path,'r');
        const bytes=Buffer.allocUnsafe(Math.min(65536,st.size-cursor));
        let offset=cursor, head=Buffer.alloc(0), metadata='';
        while (offset<st.size) {
          const n=readSync(fd,bytes,0,Math.min(bytes.length,st.size-offset),offset);
          if (!n) break;
          for (let i=0,end;i<n;i=end+1) {
            end=bytes.subarray(0,n).indexOf(10,i);
            const stop=end<0?n:end;
            const take=Math.min(stop-i,144-head.length);
            if (take) head=Buffer.concat([head,bytes.subarray(i,i+take)]);
            const token=counter.exec(head.toString('latin1'));
            if (token && metadata.length<8192)
              metadata+=bytes.toString('latin1',i+take,Math.min(stop,i+take+8192-metadata.length));
            if (end<0) break;
            const match=terminal.exec(head.toString('latin1'));
            if (token) {
              const at=Date.parse(token[1]);
              if (at>=state.since && at<=now) {
                const points=new Map();
                sampleWeekly(head.toString('latin1')+metadata,at,points);
                for (const [,used,reset] of points.values())
                  if (used>=weeklyStop && reset>now && reset>(state.weeklyStopUntil??0))
                    state.weeklyStopUntil=reset;
              }
            }
            if (match && !row.coordinator) {
              const at=Date.parse(match[1]);
              if (at>=Math.max(state.since,row.created_at_ms??0) && at<=now) count++;
            }
            cursor=offset+end+1;
            head=Buffer.alloc(0);
            metadata='';
          }
          offset+=n;
        }
      } catch { continue; }
      finally { if (fd!==undefined) closeSync(fd); }
    }
    positions[id]=cursor;
  }
  return count;
}

export async function observe(root,thread,state) {
  const home=homedir();
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(home,'.codex/state_5.sqlite'),{readOnly:true});
  const coordinator=db.prepare('SELECT rollout_path FROM threads WHERE id=? AND agent_path IS NULL').get(thread);
  const heavy=heavyEvents(root,state,DatabaseSync);
  state.slots??={}; // restoreTransfer also accepts pre-self-service snapshots.
  const base=join(home,'.codex/sessions');
  let next=0, rows;
  return {
    sample() {
      const now=Date.now();
      if (now>=next) {
        rows=workers(db,thread,groups(root));
        if (coordinator) rows.set(hash(thread),{...coordinator,coordinator:true});
        next=now+2000;
      }
      const previous=state.weeklyStopUntil;
      const n=completions(rows,base,state,now)+heavy.sample(now);
      state.finishes=(state.finishes??0)+n;
      return n>0 || previous!==state.weeklyStopUntil;
    },
    close() { heavy.close(); db.close(); }
  };
}
