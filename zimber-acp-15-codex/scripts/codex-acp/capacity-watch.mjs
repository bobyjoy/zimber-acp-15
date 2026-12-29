// Foreground coordinator command. No scheduler, background launch or automatic re-arm.
import {lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {assertActiveHandover, guardedSignal} from './watch-receipt.mjs';
import {countDelivery, deliveryReport, repositories} from './delivery-alarm.mjs';
import {createRequire} from 'node:module';
import {workReport} from './owner-report.mjs';
import {selectWork} from './parallel-work.mjs';

// track-train is loaded inside a try (a synchronous require of an ES module): a load failure prints TRACKS: UNKNOWN and the report goes on.
function trackLines(root, now) {
  try { return createRequire(import.meta.url)('./track-train.mjs').trackLines(root, now); }
  catch { return ['TRACKS: UNKNOWN']; }
}

const minute = 60_000, interval = 20 * minute, limit = 180 * minute;
const checkpoint = 30 * minute;
export function schedule(root,now,data) {
  try {
    const {work,nameless,limit,omitted,aliases}=workReport(root,now,data.sessions);
    return {work,limit,nameless,omitted,aliases};
  } catch (e) {
    return {error:'ALARM INVENTORY SUSPECT — rebuild failed, verify local refs, scope and holds'};
  }
}

export function checkpointReport(root, now=Date.now(), repos=repositories(root), inventory, tracks=undefined) {
  let outcome;
  try {
    const extra=tracks??trackLines(root,now);
    outcome=deliveryReport(countDelivery(repos,now),undefined,now,extra);
  } catch { outcome='DELIVERY 60m: UNKNOWN (check local refs before claiming progress)'; }
  if (!inventory) inventory=schedule(root,now,{});
  if (inventory.error) return outcome+'\n'+inventory.error;
  if (!inventory.work) return outcome;
  const {work,nameless}=inventory;
  const line='PLAN/BUILD live | '+['working','paused','finished','open','unplanned'].map(
    bucket=>bucket+'='+work.filter(w=>w.bucket===bucket).length).join(' ');
  return outcome+'\n'+line+(nameless?.length?' | UNKNOWN tracks '+nameless.join(','):'')+
    (inventory.omitted?.length?' | older inactive refs excluded '+inventory.omitted.length+' (--omitted)':'');
}

function configure(root,args) {
  const thread=process.env.CODEX_THREAD_ID;
  if (!uuid.test(thread)) throw Error('Missing coordinator thread');
  const path=join(root,'.deploy-temp','parallel-team.json');
  direct(dirname(path));
  let team={thread,aliases:{}};
  if (lstatSync(path,{throwIfNoEntry:false})) {
    direct(path);
    const stat=lstatSync(path);
    if (!stat.isFile()||stat.nlink!==1||stat.size>65536) throw Error('Unsafe team file');
    const old=JSON.parse(readFileSync(path,'utf8'));
    if (old.thread===thread) team=old;
  }
  if (args[0]==='--slots'&&args.length===2&&/^[1-9]\d?$/.test(args[1])&&+args[1]<=64) team.limit=+args[1];
  else if (args[0]==='--bind'&&args.length===3&&/^[a-z0-9][a-z0-9_-]{0,31}$/.test(args[1])&&
    /^[A-Z0-9][a-zA-Z0-9.-]{0,31}$/.test(args[2])) team.aliases[args[1]]=args[2];
  else throw Error('Use --slots N or --bind NAME ITEM');
  writeFileSync(path,JSON.stringify(team));
  console.log('Recorded for this coordinator only. No dispatch.');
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
  if (['--slots','--bind'].includes(args[0])) return configure(root,args);
  if (args.length===1 && args[0]==='--omitted') return console.log(workReport(root,Date.now()).omitted.join('\n'));
  if (args.length===1 && args[0]==='--planning') {
    const {currentTeam}=await import('./round-report.mjs');
    const now=Date.now(), data=await currentTeam(root,now), inv=schedule(root,now,data);
    console.log(checkpointReport(root,now,repositories(root),inv));
    if (inv.error) {process.exitCode=1;return;}
    const r=selectWork(inv.work,{...data,limit:inv.limit,aliases:inv.aliases,now});
    console.log(r.status,r.decision,r.next);
    for(const row of inv.work) console.log(row.id,row.bucket,row.worker??row.step,row.reason);
    if(r.reasons.length) console.log('Excluded',r.reasons.join(' | '));
    return;
  }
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
