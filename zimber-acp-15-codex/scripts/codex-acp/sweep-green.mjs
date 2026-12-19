// Both sweep modes reference the original guarded run. Never reissue its receipt.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {appendFileSync, lstatSync, readFileSync, realpathSync, watch} from 'node:fs'
import {join, resolve} from 'node:path'
import {stripVTControlCharacters} from 'node:util'
import {appVersion} from './lane-admission.mjs'

const digest = value => createHash('sha256').update(value).digest('hex')
function regular(path) {
  const stat = lstatSync(path)
  if (!stat.isFile() || !stat.size || realpathSync.native(path) !== resolve(path)) throw Error('Indirect or empty file')
  return readFileSync(path)
}

// Shell bookkeeping (the folder a chain was started from, nesting depth, last command) cannot change
// a result; keyed, it voided every earlier pass whenever a chain was relaunched from another shell.
// Session ids, pids, sockets and tokens of the editor and agent change per session: the name is keyed
// (its presence may change tool behaviour), never the value.
export function keyedEnv(env) {
  return Object.keys(env).filter(key=>!/^(?:PWD|OLDPWD|_|SHLVL)$/i.test(key)).sort()
    .map(key=>[key,/^(?:CLAUDE|VSCODE_)/i.test(key)?'*':env[key]])
}

export function inputKey({cwd,sha,env,tools,definition}) {
  try {
    const git = (...args) => execFileSync('git',['--no-replace-objects',...args],{
      cwd,encoding:'utf8',timeout:15000,maxBuffer:16*1024*1024,windowsHide:true,stdio:['ignore','pipe','ignore']})
    // Include every tracked blob, even tests that inspect text outside their import graph.
    const tree = git('rev-parse',sha+'^{tree}').trim()
    if (!/^[a-f0-9]{40}$/.test(tree) || git('rev-parse','HEAD').trim() !== sha ||
        git('status','--porcelain','--untracked-files=no') ||
        git('ls-files','-v','--stage','-z').split('\0').some(row=>row && !/^H 100(?:644|755) /.test(row))) return null
    // Include ignored files too. Only known outputs and installed packages live outside Git.
    const others = git('ls-files','--others','-z','--','.',':(exclude)node_modules/**',
      ':(exclude)**/node_modules/**',':(exclude).deploy-temp/**',':(exclude).next/**').split('\0').filter(Boolean)
    const files = ['node_modules/.package-lock.json','node_modules/vitest/vitest.mjs']
    for (const name of others) {
      if (/^(?:\.deploy-temp-npmci\.log|(?:ai-profile|search-profile-ai)-debug\.log|tsconfig\.tsbuildinfo)$/.test(name)) continue
      if (!/^(?:\.planning\/.+\.md|next-env\.d\.ts|\.deploy-temp-npm-ci\.log)$/.test(name)) return null
      files.push(name)
    }
    const user = env.USERPROFILE || env.HOME
    const configs = [user && join(user,'.npmrc'),env.npm_config_userconfig,env.npm_config_globalconfig,
      env.NPM_CONFIG_USERCONFIG,env.NPM_CONFIG_GLOBALCONFIG].filter(Boolean)
    const local = [...files.map(name=>join(cwd,name)),...tools].map(path=>[path,digest(regular(path))])
    for (const path of configs) {
      try { local.push([path,digest(regular(path))]) }
      catch (error) {
        if (error.code !== 'ENOENT') return null
        local.push([path,null])
      }
    }
    return digest(JSON.stringify([appVersion(cwd,sha),tree,cwd,definition,local,process.execPath,
      process.versions,process.platform,process.arch,keyedEnv(env)]))
  } catch { return null }
}

// Before launching ANY attempt, replace the pointer with the new batch name alone.
// A crash or failure therefore cannot resurrect an older green. Competing appends miss.
function evidence(cwd,base) {
  const parts = ['-receipt.json','.json','.log'].map(ext=>regular(join(cwd,base+ext)))
  return {receipt:JSON.parse(parts[0]),report:JSON.parse(parts[1]),hash:digest(parts.map(digest).join(''))}
}

function completeReport(d) {
  if (!Array.isArray(d.testResults) || !d.testResults.length || !Number.isSafeInteger(d.numTodoTests) ||
      d.numPendingTestSuites !== 0 || !Number.isSafeInteger(d.numTotalTestSuites) ||
      d.numPassedTestSuites !== d.numTotalTestSuites || d.numTotalTestSuites < d.testResults.length) return false
  const files = new Set()
  let passed=0, skipped=0, todo=0
  for (const file of d.testResults) {
    if (!file.name || files.has(file.name) || file.status !== 'passed' || !Array.isArray(file.assertionResults)) return false
    files.add(file.name)
    for (const test of file.assertionResults) {
      if (test.status==='passed') passed++
      else if (test.status==='skipped') skipped++
      else if (test.status==='todo') todo++
      else return false
    }
  }
  return passed===d.numPassedTests && skipped===d.numPendingTests && todo===d.numTodoTests
}

function green({receipt:r,report:d}, {key,name,type,command}, base) {
  return key && r.developmentKey === key && r.name === name && /^[a-f0-9]{40}$/.test(r.sha) &&
    r.log === base+'.log' && JSON.stringify(r.command) === JSON.stringify(command) &&
    r.job?.label === command[2] && r.job.type === type && r.job.code === 0 &&
    r.peak?.label === command[2] && r.peak.bytes > 0 && r.peak.stopped === false && r.resumeOwed === false &&
    r.queued > 0 && r.start >= r.queued && r.end >= r.start && r.end <= Date.now() &&
    r.start === Date.parse(r.job.startedAt) && r.end === Date.parse(r.job.endedAt) &&
    d.startTime >= r.start && d.startTime <= r.end &&
    r.exit === 0 && r.success === true && d.success === true && r.failed === 0 &&
    d.numFailedTests === 0 && d.numFailedTestSuites === 0 &&
    Number.isSafeInteger(r.passed) && r.passed > 0 && r.passed === d.numPassedTests &&
    Number.isSafeInteger(r.skipped) && r.skipped >= 0 && r.skipped === d.numPendingTests &&
    d.numTotalTests === r.passed + r.skipped + d.numTodoTests && d.numTodoTests >= 0 &&
    completeReport(d)
}

export function certify(pointer, cwd, base, expected) {
  try {
    const proof = evidence(cwd,base)
    if (!green(proof,expected,base) || !base.endsWith('-batch-'+regular(pointer).toString()+'/'+expected.name)) return false
    appendFileSync(pointer,' '+proof.hash)
    return true
  } catch { return false }
}

export function reuse(pointer,cwd,{lane,name,key,type,invocation}) {
  if (!key) return null
  try {
    const index = regular(pointer).toString()
    const match = /^([a-f0-9]{10}-[a-z0-9]+) ([a-f0-9]{64})$/.exec(index)
    if (!match) return null
    const base = '.deploy-temp/'+lane+'-batch-'+match[1]+'/'+name
    const proof = evidence(cwd,base)
    const command = invocation(match[1],base)
    if (match[2] !== proof.hash || !green(proof,{key,name,type,command},base) ||
        !match[1].startsWith(proof.receipt.sha.slice(0,10)+'-') || regular(pointer).toString() !== index) return null
    return proof.receipt
  } catch { return null }
}

export function firstFailure(log,env) {
  const lines = stripVTControlCharacters(log).split(/\r?\n/)
  let line = lines.find(s=>/^\s*(?:FAIL\b|[×✗]\s|❯\s+.*\d+ failed|[\w.]*Error\b|fatal:|npm error\b|gate-slot: .*?(?:stop|cannot))/i.test(s))
  if (!line) return ''
  for (const [k,v] of Object.entries(env)) {
    if (v && v !== 'test' && /key|token|password|secret|auth|credential|url|proxy/i.test(k))
      line = line.replaceAll(v,'[redacted]')
  }
  return line.replace(/(?:bearer\s+|(?:token|secret|password|api[_-]?key)\s*[:=]\s*)\S+|(?:https?|postgres(?:ql)?):\/\/\S+|sk-[\w-]+/ig,'[redacted]')
}

// The observer owns no gate and never signals the runner. A hung job must be reconciled.
export function watchBatch(dir) {
  return new Promise((ok,fail)=>{
    let timer
    function finish(error,code) {
      clearTimeout(timer)
      listener.close()
      if (error) fail(error)
      else ok(code)
    }
    function check() {
      try {
        const {deadline,exit} = JSON.parse(readFileSync(join(dir,'progress.json')))
        if ([0,1,2].includes(exit)) return finish(null,exit)
        const ms = deadline-Date.now()
        if (!Number.isSafeInteger(ms) || ms<=0 || ms>2147483647)
          throw Error('Sweep overdue. Inspect the batch and gate before any retry.')
        clearTimeout(timer)
        timer = setTimeout(check,ms)
      } catch (error) { finish(error) }
    }
    const listener = watch(dir,(_,name)=>{ if (!name || name==='progress.json') check() })
    listener.on('error',finish)
    check()
  })
}
