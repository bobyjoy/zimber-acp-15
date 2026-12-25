// run-beside.mjs: one command with its output in a log file, or several commands beside each other for a caller that runs in one synchronous line
// (landing-carry.mjs --lines). A command that may not hold the caller up runs in a worker thread: the worker waits in spawnSync, the caller waits for
// whichever command ends first. Every command still goes through the gate or the small line, which book the memory with their own measurements.
import {spawnSync} from 'node:child_process'
import {closeSync,openSync} from 'node:fs'
import {Worker,isMainThread,workerData} from 'node:worker_threads'

// The one spawn of a gate command: output to the log file; a .cmd or .bat goes through cmd.exe (acp.27).
export function spawnLogged(command,{cwd,log,env}) {
  const fd=openSync(log,'w')
  const viaShell=process.platform==='win32' && /\.(?:cmd|bat)$/i.test(command[0])
  try {
    return viaShell
      ? spawnSync([/[\\/\s]/.test(command[0]) ? '"'+command[0]+'"' : command[0],...command.slice(1)].join(' '),{cwd,env,windowsHide:true,stdio:['ignore',fd,fd],shell:true})
      : spawnSync(command[0],command.slice(1),{cwd,env,windowsHide:true,stdio:['ignore',fd,fd]})
  }
  finally { closeSync(fd) }
}

// box: [state, exit code]; bell: rung at every end. A worker that does not come up in five minutes counts as a run with
// no exit code, which is red, never a pass.
const NONE=-1, STARTED=1, DONE=2, COME_UP_MS=5*60*1000
export function besideExec({env=process.env}={}) {
  const bell=new Int32Array(new SharedArrayBuffer(4))
  return {
    start(command,{cwd,log,env:own=env}) {
      const box=new Int32Array(new SharedArrayBuffer(8)), at=Date.now()
      new Worker(new URL(import.meta.url),{workerData:{beside:{command,cwd,log,env:{...own},box,bell}}}).unref()
      const lost=()=>Atomics.load(box,0)===0 && Date.now()-at>COME_UP_MS
      return {done:()=>Atomics.load(box,0)===DONE || lost(),
        result:()=>({status:Atomics.load(box,0)!==DONE || Atomics.load(box,1)===NONE ? null : Atomics.load(box,1)})}
    },
    // The first job that has ended, or undefined after ms.
    wait(jobs,ms=Infinity) {
      for (const until=Date.now()+ms;;) {
        const rung=Atomics.load(bell,0), ended=jobs.find(j=>j.done())
        if (ended) return ended
        const left=until-Date.now()
        if (left<=0) return
        Atomics.wait(bell,0,rung,Math.min(left,5000))
      }
    },
  }
}
if (!isMainThread && workerData?.beside) {
  const {command,cwd,log,env,box,bell}=workerData.beside
  Atomics.store(box,0,STARTED)
  let status
  try { status=spawnLogged(command,{cwd,log,env}).status } catch { /* no log file, no run */ }
  Atomics.store(box,1,Number.isInteger(status) ? status : NONE)
  Atomics.store(box,0,DONE)
  Atomics.add(bell,0,1)
  Atomics.notify(bell,0)
}
