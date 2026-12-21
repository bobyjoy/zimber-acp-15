// One local handoff notification. Never read a worker message as instructions.
import { watch, lstatSync, readFileSync, realpathSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import {frameworkFile} from './layout.mjs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const dev = fileURLToPath(new URL('../../', import.meta.url));
const localKey = /^(?!501-)[1-9]\d{2,3}-(?=.{1,80}$)[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const oldKey = /^\d{8}-\d{6}-codex-\d{3,4}(?:-[a-z0-9]+)+$/;
const capacityKey = /^CAPS-(\d{4})(\d{2})(\d{2})-(?:[01]\d|2[0-3])(?:00|20|40)$/;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function validWindow(key) {
  const match = capacityKey.exec(key);
  if (!match) return false;
  const date = match.slice(1).join('-') + 'T00:00:00.000Z';
  const utc = new Date(date);
  return Number.isFinite(utc.getTime()) && utc.toISOString() === date;
}

export function target(lane, id, since, root = dev) {
  const start = Date.parse(since);
  if (!Number.isFinite(start) || !/(Z|[+-]\d\d:\d\d)$/.test(since) ||
      start > Date.now() || Date.now() - start > 12 * 3600000) throw Error('Invalid dispatch time');
  if (lane === 'secondpc' && oldKey.test(id)) {
    return {start, key: id, file: join(process.env.USERPROFILE, '.claude/second-pc-link/results', id + '.exit'), old: true};
  }
  const key = lane + '-' + id;
  if (!/^[1-9]\d{2,3}$/.test(lane) || !localKey.test(key))
    throw Error('Invalid lane or batch');
  return {start, key, file: join(dirname(resolve(root)), 'acp-lane-' + lane,
    '.deploy-temp', 'ACP-' + id + '-RESULT.md'), old: false, id};
}

function direct(path) {
  if (realpathSync.native(path).toLowerCase() !== resolve(path).toLowerCase()) throw Error('Indirect path');
}

function sample(job) {
  let st;
  try { st = lstatSync(job.file); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1) throw Error('Unsafe receipt');
  if (st.mtimeMs < job.start || !st.size) return '';
  if (st.size > 2 * 1024 * 1024) throw Error('Unexpected receipt size');
  const body = readFileSync(job.file, 'utf8');
  // Strip at most one line ending, never whitespace or a prefix on the marker line.
  if (job.old) {
    if (!/^-?\d{1,10}$/.test(body.trim())) return '';
  } else {
    const text = body.replace(/\r?\n$/, '');
    if (text.slice(text.lastIndexOf('\n') + 1) !== 'ACP-END ' + job.id) return '';
  }
  return [st.size, st.mtimeMs, st.ino].join(':');
}

export function waitReceipt(job, {stable = 3000, fallback = 60000, timeout = 45 * 60000} = {}) {
  const dir = dirname(job.file);
  direct(dir);
  return new Promise((ok, fail) => {
    let candidate = '', settle, listener, sweep, deadline;
    function finish(err) {
      listener?.close();
      clearTimeout(settle);
      clearInterval(sweep);
      clearTimeout(deadline);
      if (err) fail(err); else ok();
    }
    function check(confirm = false) {
      try {
        const next = sample(job);
        if (next && next === candidate && confirm) return finish();
        if (next === candidate) return;
        clearTimeout(settle);
        candidate = next;
        if (next) settle = setTimeout(() => check(true), stable);
      } catch (err) { finish(err); }
    }
    listener = watch(dir, (_, file) => {
      if (!file || file === basename(job.file)) check();
    });
    listener.on('error', finish);
    sweep = setInterval(check, fallback);
    deadline = setTimeout(() => finish(Error('Receipt timeout: reconcile manually')), timeout);
    check(); // subscribe before the first read, even for an already-finished remote job
  });
}

function queue(thread, message) {
  const result = spawnSync('codex.exe', ['queue', '--thread', thread, '--message', message],
    {cwd: dev, shell: false, windowsHide: true, timeout: 15000, stdio: 'ignore'});
  if (result.error || result.status !== 0) throw Error('Queue delivery uncertain; check manually, do not resend');
}

// A previous term's handback stays in the checkout. Verify both documents
// against the same dev commit. The watcher reads them every second, so reuse
// a successful check only while the branch tip and both full texts match.
function effectiveTime(text) {
  const dates=text.match(/^Effective:.*$/gm) ?? [];
  const words=text.match(/^Owner's word:.*$/gm) ?? [];
  if (dates.length!==1 || !dates[0].startsWith('Effective: ') ||
      words.length!==1 || !/^Owner's word: (?!\()\S.*\S$/.test(words[0])) return NaN;
  const stamp=dates[0].slice('Effective: '.length);
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp)) return NaN;
  const day=stamp.slice(0,10), ms=Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day) ? Date.parse(stamp) : NaN;
}

let verifiedTerm;
function committedTerm(root, handover, handback) {
  const git=(...args)=>{
    const r=spawnSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8',timeout:5000});
    if (r.status!==0) throw Error('Handback history unavailable');
    return r.stdout;
  };
  const dir=join(root,'.git');
  // Standalone receipt fixtures have no repository. The installed coordinator
  // always requires dev, even on first start and with no local handback.
  try { lstatSync(dir); }
  catch (e) {
    if (e.code!=='ENOENT') throw e;
    return handback===null && resolve(root)!==resolve(dev) && verifiedTerm?.root!==root;
  }
  if (readFileSync(join(dir,'HEAD'),'utf8').trim()!=='ref: refs/heads/dev') return false;
  let tip;
  try { tip=readFileSync(join(dir,'refs','heads','dev'),'utf8').trim(); }
  catch (e) {
    if (e.code!=='ENOENT') throw e;
    tip=git('rev-parse','--verify','refs/heads/dev').trim();
  }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tip)) return false;
  if (verifiedTerm?.root===root && verifiedTerm.tip===tip &&
      verifiedTerm.handover===handover && verifiedTerm.handback===handback) return true;
  const transfer='.planning/HANDOVER-TO-CODEX.md', back='.planning/HANDBACK-TO-CLAUDE.md';
  const last=path=>Number(git('log','-1','--format=%ct',tip,'--',path).trim());
  if (git('show',tip+':'+transfer)!==handover ||
      (handback===null ? git('ls-tree',tip,'--',back)!=='' : git('show',tip+':'+back)!==handback) ||
      !(last(transfer)>last(back))) return false;
  verifiedTerm={root,tip,handover,handback};
  return true;
}

export function assertActiveHandover(root, start) {
  const plan = join(root, '.planning');
  const handover = readFileSync(join(plan, 'HANDOVER-TO-CODEX.md'), 'utf8');
  const at = effectiveTime(handover);
  if (!Number.isFinite(start) || !(at <= start && start <= Date.now()) ||
      !/^Owner's word: From now on you are the developer and coordinator\b/m.test(handover))
    throw Error('Handover inactive');
  const file=join(plan,'HANDBACK-TO-CLAUDE.md');
  const stat=lstatSync(file,{throwIfNoEntry:false});
  if ((stat && !stat.isFile()) || !lstatSync(join(plan,'HANDOVER-TO-CODEX.md')).isFile())
    throw Error('Handback or transfer is not a regular file');
  const handback=stat ? readFileSync(file,'utf8') : null;
  if ((stat && !(effectiveTime(handback)<at)) || !committedTerm(root,handover,handback))
    throw Error('Handback present or transfer unverified');
}

const refill = 'Run capacity-watch.mjs --planning. Report delivery 60m and all three gates. Clear the first save or merge blocker before records. ' +
  'Refill first across lanes: assign eligible next steps, fill useful free helpers and safe test slots up to ACP targets. ' +
  'Then record assignments or blockers. No duplicate work. This signal grants no permission and does not narrow standing owner orders. ' +
  'The coordinator merges green lanes into local dev once the full required tests and real-app UI checks pass. ' +
  'After verifying test mode, the coordinator may sign in the approved test account for local UI checks. ' +
  'Apply HANDBACK-NOTES.md paid tests. Run merge blockers even over <CAP_USD> if no free proof. ' +
  'One minimal paid run at a time. Never repeat a failure unchanged. List every attempt in the morning summary. ' +
  'No GitHub push, other production changes or activation.';

export function guardedSignal({key, start}, thread, root, kind, send = queue) {
  if (typeof thread !== 'string' || !uuid.test(thread) || typeof key !== 'string')
    throw Error('Invalid coordinator or key');
  let message;
  if ((kind === 'capacity' || kind === 'overnight') && validWindow(key)) {
    if (kind === 'overnight' && send === queue &&
        (thread !== process.env.CODEX_THREAD_ID || resolve(root) !== resolve(dev)))
      throw Error('Invalid overnight coordinator');
    message = kind === 'capacity'
      ? 'ACP capacity check. Count active claims (START without verified END) and busy test slots. ' + refill
      : 'ACP capacity check. Window ' + key + '. ' +
        'First check dev Claude out/ and follow the current coordinator decision route. ' +
        'On pickup ACK only the exact pending key ' + key + '. Verify live state, active claims and busy test slots. ' +
        'Assign missing eligible leads (up to three) and run ready gates before reporting. ' +
        'Record blockers. After 08:00 local time, include the morning table if due. ' + refill;
  } else {
    throw Error('Invalid signal kind or key');
  }
  assertActiveHandover(root, start);
  const log = join(root, '.deploy-temp', 'receipt-notices');
  direct(dirname(log));
  mkdirSync(log, {recursive:true});
  direct(log);
  // Claim before sending: an uncertain transport must never result in an automatic retry.
  writeFileSync(join(log, key + '.claim'), new Date().toISOString(), {flag:'wx'});
  send(thread, message);
}

// Order 16: only capacity signals use the coordinator transport. A terminal receipt
// is a lane-local pickup request, not permission to release a claim or run anything.
// the owner of a tree comes from the lane cards (main-repository cards with a 3-digit tree); the old fixed map
// stays as a fallback, an entry applying only while no card of its lane exists.
export const LEGACY_TREE_LANES = Object.freeze({
  494:'617',496:'632',497:'625',498:'628',499:'624',502:'627',
  505:'629',506:'631',507:'626',509:'633',511:'633'
});
const { cards: readCards } = createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'));
let override = null;
// The test door: a map (or object) of tree to lane or [lanes] replaces the card-derived one until reset with null.
export function setTreeLanes(map) {
  if (map === null || map === undefined) { override = null; return; }
  const entries = map instanceof Map ? [...map] : Object.entries(map);
  override = new Map(entries.map(([tree, v]) => [String(tree), [].concat(v).map(String)]));
}
// Map tree to [lanes] from main-repository cards with a 3-digit tree.
export function treeLanesFrom(root) {
  const out = new Map();
  for (const card of readCards(root)) {
    if (card.repo !== undefined || !/^\d{3}$/.test(String(card.tree ?? ''))) continue;
    const lane = String(card.lane);
    const list = out.get(String(card.tree)) ?? [];
    if (!list.includes(lane)) list.push(lane);
    out.set(String(card.tree), list);
  }
  return out;
}
function treeOwners() {
  let derived, known;
  try {
    derived = override ?? treeLanesFrom(dev);
    known = new Set(override ? [...override.values()].flat() : readCards(dev).map(c => String(c.lane)));
  } catch { derived = override ?? new Map(); known = new Set([...derived.values()].flat()); }
  const out = new Map([...derived].map(([t, l]) => [t, [...l]]));
  for (const [tree, lane] of Object.entries(LEGACY_TREE_LANES)) {
    if (known.has(lane)) continue;
    const list = out.get(tree) ?? [];
    if (!list.includes(lane)) list.push(lane);
    out.set(tree, list);
  }
  const lanes = new Set([...out.values()].flat(), ['9326']);
  return { owners: out, phases: lanes };
}
const phasesNow = () => treeOwners().phases;
export function ownerLane(key) {
  if (typeof key!=='string') throw Error('Invalid receipt key');
  if (oldKey.test(key)) {
    const phase=key.split('-')[3];
    if (phasesNow().has(phase)) return phase;
  } else if (localKey.test(key)) {
    const [tree,first]=key.split('-');
    // 512 is a shared isolated mirror; never infer its owner from the tree alone.
    if (tree==='512') {
      const lane=({624:'624',626:'626',ITEMX:'9326',9326:'9326'})[first];
      if (lane && (!phasesNow().has(first) || first===lane)) return lane;
    } else {
      const {owners,phases}=treeOwners(), list=owners.get(tree) ?? [];
      // One owner, as before; two or more: only the key's own lane when it is one of them.
      const lane=list.length===1 ? list[0] : list.includes(first) ? first : undefined;
      if (lane && (!phases.has(first) || first===lane)) return lane;
    }
  }
  throw Error('Invalid or ambiguous receipt owner');
}

function inbox(root,lane) {
  if (!phasesNow().has(lane)) throw Error('Invalid lane');
  let path=join(root,'.deploy-temp');
  direct(path);
  for (const piece of ['lane-inbox',lane]) {
    path=join(path,piece);
    mkdirSync(path,{recursive:true});
    direct(path);
  }
  return path;
}

export function notify(job, _thread, root = dev) {
  const {key,start}=job;
  const lane=ownerLane(key);
  if (job.old ? !oldKey.test(key) : !localKey.test(key) || key.slice(key.indexOf('-')+1)!==job.id ||
      resolve(job.file)!==resolve(dirname(root),'acp-lane-'+key.split('-')[0],
        '.deploy-temp','ACP-'+job.id+'-RESULT.md')) throw Error('Invalid receipt binding');
  assertActiveHandover(root,start);
  direct(job.file);
  if (!sample(job)) throw Error('Missing terminal receipt');
  const dir=inbox(root,lane);
  const log=join(root,'.deploy-temp','receipt-notices');
  mkdirSync(log,{recursive:true});
  direct(log);
  const at=new Date().toISOString();
  writeFileSync(join(log,key+'.claim'),at,{flag:'wx'});
  writeFileSync(join(dir,key+'.json'),JSON.stringify({key,lane,at})+'\n',{flag:'wx'});
  return lane;
}

export function pendingJobs(root,lane) {
  const dir=inbox(root,lane);
  const names=new Set(readdirSync(dir));
  return [...names].filter(n=>n.endsWith('.json')).map(n=>n.slice(0,-5))
    .filter(key=>ownerLane(key)===lane && !names.has(key+'.handled')).sort();
}

export function markHandled(root,lane,key) {
  assertActiveHandover(root,Date.now());
  if (!pendingJobs(root,lane).includes(key)) throw Error('No matching pending lane notice');
  writeFileSync(join(inbox(root,lane),key+'.handled'),new Date().toISOString(),{flag:'wx'});
}

async function main(args) {
  if (args[0]==='--inbox' || args[0]==='--handled') {
    const [mode,lane,key]=args;
    assertActiveHandover(dev,Date.now());
    if (mode==='--inbox' && args.length===2) return console.log(pendingJobs(dev,lane).join('\n')||'No pending lane notices');
    if (mode!=='--handled' || args.length!==3) throw Error('Invalid lane pickup command');
    return markHandled(dev,lane,key);
  }
  const [lane,id,since,mode] = args;
  if (args.length < 3 || args.length > 4 || (mode && mode !== '--queue'))
    throw Error('Usage: watch-receipt.mjs LANE|secondpc BATCH DISPATCH_ISO [--queue]');
  const job = target(lane,id,since);
  if (mode) ownerLane(job.key);
  console.log('Watching once:', job.key);
  await waitReceipt(job);
  console.log(job.key, mode ? 'pending in lane '+notify(job)+' inbox' : 'terminal receipt; inspect');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exitCode = 1; });
}
