// Foreground coordinator command. No scheduler, background launch or automatic re-arm.
import {lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {assertActiveHandover, guardedSignal} from './watch-receipt.mjs';
import {countDelivery, deliveryReport, repositories} from './delivery-alarm.mjs';
import {createRequire} from 'node:module';
import {appProgress,limits} from './phase-progress.mjs';

// track-train is loaded inside a try (a synchronous require of an ES module): a load failure prints TRACKS: UNKNOWN and the report goes on.
function trackLines(root, now) {
  try { return createRequire(import.meta.url)('./track-train.mjs').trackLines(root, now); }
  catch { return ['TRACKS: UNKNOWN']; }
}

const minute = 60_000, interval = 20 * minute, limit = 180 * minute;
// Supplied by the coordinator after checking actual lanes/claims. A receipt is not a lane.
const checkpoint = 30 * minute;
export function planningReport(state, now = Date.now()) {
  const age = Number.isSafeInteger(state?.at) ? now - state.at : Infinity;
  return Object.entries(limits).map(([name,max])=>{
    const {open,ready,debt,next} = state?.[name] ?? {};
    const prefix = 'PLAN GATE ' + name + ': ';
    if (age < 0 || age >= checkpoint ||
        typeof state.deliveryWaiting !== 'boolean' ||
        ![open,ready,debt].every(n=>Number.isSafeInteger(n) && n>=0) ||
        (next!==null && (typeof next!=='string' || !/^[A-Z0-9][A-Z0-9.-]{0,47}$/.test(next))))
      return prefix+'CLOSED (?/'+max+', BUILD CLOSED; refresh inventory)';
    const waiting=state.deliveryWaiting||state.passedWaiting===true;
    const room = open < max && !waiting;
    // A read-only count cannot reserve a landing or prove it is still unused.
    // App gates cover new phases only. Workers inside an open phase continue.
    const automatic = name!=='app' && room;
    const plan = automatic && !ready && !debt && next!==null;
    const why = waiting ? 'delivery first' : open>=max ? 'at capacity' :
      ready ? 'checked work waiting' : debt ? 'merge debt' : next ? 'next: '+next : 'no eligible item';
    const manual = name==='app' && room && (ready || (!debt && next!==null))
      ? '; coordinator only: verify unused dev merge left <'+max+', record in dispatch history: SHA + one named 3–4 plan phase'
      : '';
    return prefix+(plan?'OPEN':'CLOSED')+' ('+open+'/'+max+', ready='+ready+', debt='+debt+
      ', BUILD '+(automatic && ready?'OPEN':'CLOSED')+'; '+why+manual+')';
  }).join('\n');
}

export function checkpointReport(root, now=Date.now(), repos=repositories(root), phases=appProgress(root), tracks=undefined) {
  let state;
  try {
    const file = join(root,'.deploy-temp','planning-gate.json');
    direct(file);
    const stat = lstatSync(file);
    if (stat.isFile() && stat.nlink===1 && stat.size<=4096)
      state = JSON.parse(readFileSync(file,'utf8'));
  } catch { /* Missing or partial inventory never admits new work. */ }
  let outcome;
  try {
    let extra=tracks;
    if (extra===undefined) { try { extra=trackLines(root,now); } catch { extra=[]; } }
    outcome=deliveryReport(countDelivery(repos,now),state,now,extra);
  }
  catch { outcome='DELIVERY 60m: UNKNOWN (check local refs before claiming progress)'; }
  if (state) state={...state,app:{...state.app,open:phases.open},
    deliveryWaiting:phases.built?true:state.deliveryWaiting};
  return outcome+'\n'+planningReport(state,now);
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const marker = /^(CAPS-\d{8}-(?:[01]\d|2[0-3])(?:00|20|40))\.(claim|ack|retired)$/;

function windowKey(ms) {
  const iso = new Date(Math.floor(ms / interval) * interval).toISOString();
  return 'CAPS-' + iso.slice(0,10).replaceAll('-','') + '-' + iso.slice(11,16).replace(':','');
}

function direct(dir) {
  if (realpathSync.native(dir).toLowerCase() !== resolve(dir).toLowerCase())
    throw Error('Indirect capacity path');
}

// Inspect filenames only. A receipt claim, its contents or a queued message is not an ACK.
function outstanding(dir, expected) {
  direct(dir);
  const claims = new Set(), resolutions = [];
  for (const name of readdirSync(dir)) {
    if (!/^CAPS-/i.test(name)) continue;
    const match = marker.exec(name);
    const stat = lstatSync(join(dir,name));
    if (!match || !stat.isFile() || stat.nlink !== 1 || !stat.size) throw Error('Unsafe capacity marker');
    if (match[2] === 'claim') claims.add(match[1]);
    else resolutions.push(match[1]);
  }
  if (expected && !claims.has(expected)) throw Error('Capacity claim lost: ' + expected);
  for (const key of resolutions) if (!claims.delete(key)) throw Error('Unmatched or duplicate resolution');
  if (claims.size > 1) throw Error('Conflicting capacity claims; reconcile manually');
  if (expected && claims.size && !claims.has(expected)) throw Error('Capacity claim changed');
  return [...claims][0];
}

function requirePickup(dir) {
  const key = outstanding(dir);
  if (key) throw Error('Unconfirmed capacity pickup: ' + key + '; reconcile manually');
}

export async function capacity(args, {root, thread, signal, now = Date.now, sleep = delay}) {
  const [mode, key] = args;
  const overnight = mode === '--overnight-until';
  if (!(args.length === 1 && (mode === '--watch' || mode === '--pending')) &&
      !(args.length === 2 && overnight && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(key)) &&
      !(args.length === 2 && ['--ack','--retire'].includes(mode) && marker.test(key + '.ack')))
    throw Error('Usage: capacity-watch.mjs --watch | --overnight-until ISO_WITH_ZONE | --pending | --ack KEY | --retire KEY');
  if (typeof thread !== 'string' || !uuid.test(thread) || typeof signal !== 'function')
    throw Error('No current coordinator');
  const start = now();
  const end = overnight ? Date.parse(key) : start + limit;
  if (!(end > start && end <= start + 12 * 60 * minute)) throw Error('Invalid capacity deadline');
  assertActiveHandover(root,start);
  const dir = join(root,'.deploy-temp','receipt-notices');
  direct(dirname(dir));
  mkdirSync(dir,{recursive:true});
  direct(dir);
  if (mode === '--pending') return outstanding(dir) ?? 'No outstanding capacity signal';
  const lock = join(dir,'capacity-watch.lock');
  if (mode === '--ack' || mode === '--retire') {
    // ACK must work during a watch. Retirement is explicit, offline and never ACKs a window.
    const retire = mode === '--retire';
    const resolving = join(dir,'capacity-resolution.lock');
    mkdirSync(resolving);
    try {
      if (retire) mkdirSync(lock);
      try {
        if (outstanding(dir) !== key) throw Error('No matching outstanding capacity signal');
        if (retire) {
          const claim = join(dir,key+'.claim');
          const stamp = lstatSync(claim).size===24 ? readFileSync(claim,'utf8') : '';
          const at = Date.parse(stamp);
          if (!Number.isFinite(at) || new Date(at).toISOString()!==stamp ||
              windowKey(at)!==key || start-at<3*interval) throw Error('Not a verified stale notification');
        }
        writeFileSync(join(dir,key+(retire?'.retired':'.ack')),new Date(start).toISOString(),{flag:'wx'});
        return (retire ? 'Retired as undelivered: ' : 'Pickup acknowledged: ') + key;
      } finally { if (retire) rmdirSync(lock); }
    } finally { rmdirSync(resolving); }
  }

  // Only the process that acquired this empty directory may release it. Never steal stale locks.
  mkdirSync(lock);
  try {
    // A prior queue attempt is neither a failure to retry nor proof of pickup.
    // Keep checking the exact claim without sending while it is outstanding.
    let pending = overnight ? outstanding(dir) : requirePickup(dir);
    for (let due = Math.min(start + interval, end); ; due = Math.min(due + interval, end)) {
      const remaining = due - now();
      if (remaining <= 0 || remaining > interval) throw Error('Stale capacity timer; review manually');
      await sleep(remaining);
      let current = now();
      // Timers can wake a few milliseconds early. Never send before the intended window.
      if (current < due && current >= due - 50) {
        await sleep(due - current + 5);
        current = now();
      }
      assertActiveHandover(root,start);
      if (current < due || current - due > minute) throw Error('Stale capacity timer; review manually');
      if (overnight) {
        const waiting = outstanding(dir,pending);
        if (waiting && waiting !== pending) throw Error('Unexpected capacity claim');
        pending = waiting;
      } else requirePickup(dir);
      if (current >= end) break;
      if (pending) continue;
      const next = windowKey(current);
      await signal({key:next, start},thread,root,overnight ? 'overnight' : 'capacity');
      if (overnight) pending = next;
    }
    if (overnight) return 'Overnight deadline reached; pickup: ' + (pending ?? 'clear');
    return 'Three-hour limit reached; review capacity before re-arming';
  } finally {
    direct(dir);
    rmdirSync(lock);
  }
}

const script = fileURLToPath(import.meta.url);
// Private path replaced by a constant: set ACP_DEV_ROOT to your main checkout.
const DEV_ROOT = process.env.ACP_DEV_ROOT || '<REPO>';
export function requireDev(root,cwd) {
  if (root.toLowerCase() !== DEV_ROOT.toLowerCase() || cwd.toLowerCase() !== root.toLowerCase())
    throw Error('Run only from the local dev checkout');
}
async function main() {
  const root = resolve(dirname(script),'../..');
  requireDev(root,process.cwd());
  const args=process.argv.slice(2);
  if (args.length===1 && args[0]==='--planning') return console.log(checkpointReport(root));
  // Keep the 20-minute receipt/ACK protocol independent of the 30-minute progress check.
  const watching=args[0]==='--watch' || args[0]==='--overnight-until';
  const timer=watching ? setInterval(()=>console.log(checkpointReport(root)),checkpoint) : undefined;
  try {
    console.log(await capacity(args,{root,thread:process.env.CODEX_THREAD_ID,signal:guardedSignal}));
  } finally { clearInterval(timer); }
}
if (process.argv[1] && resolve(process.argv[1]) === script) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}
