// Bound the report's Git work independently of admission. Each worker walks
// its own fixed slice, even while the coordinator is doing synchronous I/O.
import {availableParallelism} from 'node:os';
import {Worker,workerData,parentPort} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {laneHome,laneReport,reportLane,reportRefs,reportSources} from './lane-admission.mjs';
import {frameworkFile} from './layout.mjs';
const {cards}=createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'));

const kind='acp-round-lanes';
if (workerData?.kind===kind) {
  const {jobs,until}=workerData;
  const catalogs=new Map();
  for (const [lane,[cwd,branch],prior] of jobs) {
    if (Date.now()>=until) break;
    try {
      if (!catalogs.has(cwd)) catalogs.set(cwd,cards(cwd));
      const home=laneHome(cwd,branch,catalogs.get(cwd));
      const row=reportLane(cwd,branch,home,until,prior);
      if (Date.now()<until) parentPort.postMessage([lane,row]);
    } catch { /* Missing, moved, ambiguous and timed-out refs stay unknown. */ }
  }
}

function slice(jobs,until,rows) {
  return new Promise(resolve=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{kind,jobs,until}});
    worker.on('message',([lane,row])=>rows.set(lane,row));
    worker.on('error',()=>{}); // Exit follows an error. Keep only completed rows.
    worker.once('exit',resolve);
  });
}

// Reserve the final 25 seconds of the 90-second collection for the remaining
// inventory, acceptance receipts and serialization. Never spawn per lane.
export async function collectLanes(start,prior={},mapping=reportSources(),work=slice,readRefs=reportRefs) {
  const until=start+65_000, rows=new Map(), counts={};
  const jobs=Array.from(mapping,([lane,source])=>[lane,source,prior?.[lane]]);
  const width=Math.min(jobs.length,3,Math.max(1,availableParallelism()-1));
  if (Date.now()<until) {
    await Promise.allSettled(Array.from({length:width},(_,i)=>
      work(jobs.filter((_,index)=>index%width===i),until,rows)));
  }
  const refs=new Map(), confirmBy=Math.min(start+70_000,Date.now()+3000);
  const result=laneReport(mapping,(cwd,branch,home,lane)=>{
    const row=rows.get(lane);
    if (!row||row.home!==home) throw Error('Lane not confirmed');
    if (!refs.has(cwd)) {
      refs.set(cwd,new Map());
      refs.set(cwd,readRefs(cwd,confirmBy));
    }
    const tips=refs.get(cwd);
    if (tips.get(branch)!==row.head||tips.get(home)!==row.dev) throw Error('Lane refs moved');
    counts[lane]=row.cache;
    return row;
  });
  const missing=Object.keys(result.files).filter(lane=>result.files[lane]===null);
  if (missing.length) result.line+=' | UNKNOWN '+missing.join(',')+' hold full tests and landing';
  return {...result,counts,unknown:missing.length>0};
}
