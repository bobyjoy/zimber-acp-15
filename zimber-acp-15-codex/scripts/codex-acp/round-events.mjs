// Read-only local lifecycle counters. No transcript parsing, commands, or child processes.
import {createHash} from 'node:crypto';
import {closeSync,lstatSync,openSync,readFileSync,readSync,readdirSync,realpathSync,watch} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {rolloutPath} from './round-report.mjs';

const hash = id => createHash('sha256').update(id).digest('hex').slice(0,24);
const slot = /^slot-[1-4]$/;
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

// Match only the record envelope up to the lifecycle tag. Keep the final partial
// record for the next sample. Never deserialize payloads or retain their bytes.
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
    let cursor=before ?? (initial ? st.size : 0);
    if (cursor>st.size) cursor=st.size; // never replay compacted history
    if (cursor<st.size) {
      let fd;
      try {
        fd=openSync(path,'r');
        const bytes=Buffer.allocUnsafe(Math.min(65536,st.size-cursor));
        let offset=cursor, head=Buffer.alloc(0);
        while (offset<st.size) {
          const n=readSync(fd,bytes,0,Math.min(bytes.length,st.size-offset),offset);
          if (!n) break;
          for (let i=0,end;i<n;i=end+1) {
            end=bytes.subarray(0,n).indexOf(10,i);
            const stop=end<0?n:end;
            if (head.length<144) head=Buffer.concat([head,bytes.subarray(i,Math.min(stop,i+144-head.length))]);
            if (end<0) break;
            const match=terminal.exec(head.toString('latin1'));
            if (match) {
              const at=Date.parse(match[1]);
              if (at>=Math.max(state.since,row.created_at_ms??0) && at<=now) count++;
            }
            cursor=offset+end+1;
            head=Buffer.alloc(0);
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
  state.slots??={}; // restoreTransfer also accepts pre-self-service snapshots.
  const base=join(home,'.codex/sessions');
  let next=0, rows;
  return {
    sample() {
      const now=Date.now();
      if (now>=next) {
        rows=workers(db,thread,groups(root));
        next=now+2000;
      }
      const n=completions(rows,base,state,now);
      state.finishes=(state.finishes??0)+n;
      return n>0;
    },
    close() { db.close(); }
  };
}
