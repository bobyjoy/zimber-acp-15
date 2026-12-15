// Hidden, lease-bound Windows host. It never queues messages or acknowledges them.
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const script=fileURLToPath(import.meta.url);
const target='scripts/codex-acp/round-wake.mjs';
const supervisor='scripts/codex-acp/round-supervisor.mjs';
// Private path replaced by a constant: set ACP_MAIN_REPO to your main checkout.
const home=process.env.ACP_MAIN_REPO||'<REPO>';
const notices=root=>join(root,'.deploy-temp','receipt-notices');
const lock=root=>join(notices(root),'capacity-watch.lock');
const owner=thread=>createHash('sha256').update(thread).digest('hex');
function state(root) {
  const file=join(notices(root),'round-wake.json');
  if (!existsSync(file)) return null;
  const st=lstatSync(file);
  if (!st.isFile() || st.nlink!==1 || st.size>65536 || realpathSync.native(file)!==file)
    throw Error('Unsafe watcher state');
  return JSON.parse(readFileSync(file,'utf8'));
}
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid<=0) throw Error('Invalid PID');
  try { process.kill(pid,0); return true; }
  catch (e) { if (e.code==='ESRCH') return false; throw e; }
}

// Pending means either delivery is in flight or an ACK is outstanding.
// Only the latter has a persisted send time and can survive a restart.
function deliveryKnown(row) {
  return !row.pending || Number.isSafeInteger(row.queuedAt) && row.queuedAt>0 &&
    row.queuedAt<=row.heartbeat && row.queuedAt>=row.firedAt;
}

export function stalledWatcher(row,thread,pid,now=Date.now()) {
  return row?.pid===pid && Number.isSafeInteger(pid) && pid>0 &&
    row.supervisorPid===process.pid && row.owner===owner(thread) &&
    Number.isSafeInteger(row.heartbeat) && now-row.heartbeat>90000 && deliveryKnown(row);
}

// Retire only a verifiably abandoned lock. Never erase the queue, receipts,
// schedule, cursor, or a claim whose delivery may have been interrupted.
export function retireOrphan(root,thread,expected,live=alive) {
  const path=lock(root);
  if (!existsSync(path)) return;
  const current=state(root), st=lstatSync(path,{bigint:true});
  if (current?.owner!==owner(thread) || current.pid!==expected ||
      live(expected) || current.id!==st.ino.toString() || !st.isDirectory() ||
      st.isSymbolicLink() || readdirSync(path).length || !deliveryKnown(current))
    throw Error('Unconfirmed watcher ownership or delivery');
  renameSync(path,join(notices(root),'ended-'+current.id+'-'+expected+'.lock'));
}

export async function supervise(root,thread,run,sleep=delay) {
  let failed=0;
  const previous=state(root);
  if (previous?.supervisorPid && previous.supervisorPid!==process.pid && alive(previous.supervisorPid))
    throw Error('Another supervisor is present');
  if (existsSync(lock(root))) retireOrphan(root,thread,previous?.pid);
  for (;;) {
    const result=await run(failed>0);
    const current=state(root);
    if (result.code===0 && (!result.pid || current?.pid!==result.pid || current.armedUntil<=Date.now())) return;
    if (current?.owner!==owner(thread) || current.pid!==result.pid ||
        current.supervisorPid!==process.pid || !(current.armedUntil>Date.now()) ||
        !deliveryKnown(current)) throw Error('Restart not safe');
    retireOrphan(root,thread,result.pid);
    if (result.elapsed>60000) failed=0;
    // Back off without starting a second delivery or extending the lease.
    await sleep(Math.min(60000,1000*2**Math.min(failed++,6)));
    if (Date.now()>=current.armedUntil || existsSync(lock(root))) return;
  }
}

function runWatcher(root,thread,cli,recovery) {
  return new Promise((resolve,reject)=>{
    const began=Date.now();
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toLowerCase()!=='path'));
    const child=spawn(process.execPath,['--no-warnings',target,'--arm'],{
      windowsHide:true,cwd:root,stdio:'ignore',env:{...env,
        CODEX_THREAD_ID:thread,CODEX_SESSION_ID:thread,ACP_WAKE_PARENT:String(process.pid),
        ACP_WAKE_RECOVERY:recovery?'1':'0',Path:[dirname(cli),dirname(process.execPath),
          'C:\\Program Files\\Git\\cmd',process.env.Path].join(';')}});
    // The ChildProcess handle belongs to this launch, never a PID found in a file.
    const monitor=setInterval(()=>{
      try {
        if (stalledWatcher(state(root),thread,child.pid)) child.kill();
      } catch { /* An unreadable state is not authority to terminate a process. */ }
    },15000);
    child.once('error',e=>{clearInterval(monitor);reject(e);});
    child.once('exit',code=>{clearInterval(monitor);resolve({code,pid:child.pid,elapsed:Date.now()-began});});
  });
}

// WMI starts the hidden host outside the invoking tool's Windows job.
// Pass only the coordinator identifier and the local CLI path, never secrets.
export async function armDetached(root,thread) {
  if (root!==home || realpathSync.native(script)!==join(root,supervisor) ||
      !/^[0-9a-f-]{36}$/i.test(thread)) throw Error('Unverified supervisor launch');
  const prior=state(root);
  if (prior?.owner && prior.owner!==owner(thread)) throw Error('Watcher owner changed');
  if (prior?.pid && alive(prior.pid)) throw Error('Watcher still present');
  const cli=execFileSync('where.exe',['codex.exe'],{windowsHide:true,encoding:'utf8',timeout:5000}).split(/\r?\n/)[0];
  if (!/\\codex\.exe$/i.test(cli) || !existsSync(cli)) throw Error('No coordinator CLI');
  const args=[process.execPath,supervisor,thread,Buffer.from(cli).toString('hex')];
  const command='"'+args[0]+'" --no-warnings '+args.slice(1).join(' ');
  const ps=[
    "$ErrorActionPreference='Stop'",
    "$startup=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}",
    "$r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$env:ACP_COMMAND;CurrentDirectory=$env:ACP_ROOT;ProcessStartupInformation=$startup}",
    "if($r.ReturnValue -ne 0){throw 'Cannot launch supervisor'}",
    "$r.ProcessId"
  ].join('\n');
  const pid=Number(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',ps],
    {env:{...process.env,ACP_COMMAND:command,ACP_ROOT:root},encoding:'utf8',timeout:15000,windowsHide:true}));
  const deadline=Date.now()+20000;
  let first;
  while (Date.now()<deadline && alive(pid)) {
    await delay(350);
    const row=state(root);
    if (row?.supervisorPid===pid && row.owner===owner(thread) && alive(row.pid)) {
      first??=row.heartbeat;
      if (row.heartbeat>first && Date.now()-row.heartbeat<5000) return row;
    }
  }
  throw Error('Detached heartbeat unconfirmed');
}

if (process.argv[1] && resolve(process.argv[1])===script) {
  const [thread,encoded]=process.argv.slice(2);
  if (process.cwd()!==home || realpathSync.native(script)!==join(home,supervisor) ||
      !/^[0-9a-f-]{36}$/i.test(thread) || !/^[0-9a-f]+$/.test(encoded))
    throw Error('Unverified supervisor');
  const cli=Buffer.from(encoded,'hex').toString('utf8');
  if (!/\\codex\.exe$/i.test(cli) || !existsSync(cli)) throw Error('CLI missing');
  await supervise(home,thread,recovery=>runWatcher(home,thread,cli,recovery));
}
