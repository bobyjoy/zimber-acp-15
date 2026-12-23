'use strict'

// Original detached runs only. A matching build supplies inputs, never a check result.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { replaceFile } = require('./heavy-memory.cjs')
const digest = data => createHash('sha256').update(data).digest('hex')
const check = ok => { if (!ok) throw Error('Incomplete landing evidence') }
function bytes(file) {
  const stat = fs.lstatSync(file)
  check(stat.isFile() && stat.size && fs.realpathSync.native(file) === path.resolve(file))
  return fs.readFileSync(file)
}

// Examples from the source project: two lanes each had one tracked, full walk script, and realScreens()
// checks the evidence files those scripts write. Register your own walks and checks here.
// These two tracked, full walks save evidence of the changed screens. A dry
// login, a control, a single device or the separate paid routes never qualify.
function supported({ mode, lane, extra }) {
  return mode === 'types' || (mode === 'walk' &&
    ((lane === '626' && extra === 'scripts/e2e-autotest/walk-overview.mjs') ||
     (lane === '617' && extra === 'scripts/e2e-autotest/walk-feature.mjs')))
}

// acp.28: the types check's own Next setup rewrites next-env.d.ts to one of Next's standard forms before tsc reads it,
// so any standard form is the same input for the types key. Anything else stays keyed by its bytes.
function standardNextEnv(text) {
  const ok = new Set(['/// <reference types="next" />','/// <reference types="next/image-types/global" />',
    '/// <reference types="next/navigation-types/compat/navigation" />',
    'import "./.next/types/routes.d.ts";','import "./.next/dev/types/routes.d.ts";'])
  const lines = text.replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>l.trim())
    .filter(l=>l && !(l.startsWith('//') && !l.startsWith('///')))
  return new Set(lines).size === lines.length && lines.every(l=>ok.has(l)) &&
    lines.includes('/// <reference types="next" />') &&
    lines.filter(l=>l.startsWith('import ')).length <= 1
}

function stageKey(job, head, env, build, command) {
  if (!supported(job) || !build) return null
  const { cwd, mode, lane, extra, protectedInput } = job
  try {
    const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
      cwd, encoding:'utf8', windowsHide:true, timeout:15000, maxBuffer:32*1024*1024, stdio:['ignore','pipe','ignore'] })
    // verifyCheckout also checks any protected dirty files against their pinned hashes.
    const tree = git('rev-parse',head+'^{tree}').trim()
    check(/^[0-9a-f]{40}$/.test(tree) && git('rev-parse','HEAD').trim() === head)
    check(git('ls-files','-v','--stage','-z').split('\0').every(row=>!row || /^H 100(?:644|755) /.test(row)))
    const local = ['node_modules/.package-lock.json','node_modules/next/package.json',
      'node_modules/typescript/lib/typescript.js','node_modules/next/dist/lib/typescript/runTypeCheck.js']
    const others = git('ls-files','--others','-z','--','.',':(exclude)node_modules/**',
      ':(exclude)**/node_modules/**',':(exclude).deploy-temp/**',':(exclude).next/**').split('\0')
    for (const name of others) {
      if (!name || /^(?:\.deploy-temp-npmci\.log|(?:ai-profile|search-profile-ai)-debug\.log|tsconfig\.tsbuildinfo)$/.test(name)) continue
      check(/^(?:\.planning\/.+\.md|next-env\.d\.ts|\.env(?:\.production)?(?:\.local)?)$/.test(name))
      if (mode === 'types' && name === 'next-env.d.ts' && standardNextEnv(fs.readFileSync(path.join(cwd,name),'utf8'))) continue
      local.push(name)
    }
    // Both generated roots are included by the real tsconfig.
    if (mode === 'types') for (const dir of ['.next/types','.next/dev/types']) {
      const root = path.join(cwd, dir)
      if (!fs.existsSync(root)) continue
      for (const name of fs.readdirSync(root,{ recursive:true }).sort()) {
        const stat = fs.lstatSync(path.join(root,name))
        if (!stat.isDirectory()) local.push(path.join(dir,name))
      }
    }
    const tools = [__filename, process.execPath, command[0], ...['heavy-detached.cjs','heavy-run.cjs',
      'heavy-memory.cjs','gate-slot.sh','heavy-ticket.cjs','heavy-priority.cjs','heavy-run.ps1',
      ...(mode==='types' ? ['next-16-typecheck.cjs'] :
        ['../e2e-autotest/walk-requests.mjs','../../.env.local'])].map(name=>path.resolve(__dirname,name))]
    const files = [...local.map(name=>path.join(cwd,name)),...tools].map(name=>[name,digest(bytes(name))])
    const names = Object.keys(env).filter(k=>!/^(?:ACP_WALK_EVIDENCE|ACP_COMMAND|CODEX_TOOL_CALL_ID)$/i.test(k)).sort()
    return digest(JSON.stringify([tree, cwd, protectedInput, mode, lane, extra, build, command, files,
      process.versions, process.platform, process.arch, names.map(k=>[k,env[k]])]))
  } catch { return null }
}

function realScreens(run, load) {
  check(load('walk.ok') === run.id && load('walk.stdin').includes('node '+run.extra+' </dev/null'))
  check(/signed in on .*yes/.test(load('seed.log')))
  const steps = load('steps.jsonl').trim().split(/\r?\n/).map(line=>JSON.parse(line))
  check(steps[0].head === run.head && steps[0].build === run.checkBuild.buildId && steps.at(-1).step === 'ports released')
  const info = JSON.parse(load('dev-after.json'))
  const apps = JSON.parse(load('apps-after.json')).data.apps
  check(info.mode==='dev' && info.function_count>0 && apps.length===1 && apps[0].connected===true &&
    apps[0].functionCount===info.function_count && apps[0].url==='http://localhost:'+run.app+'/api/inngest')
  load('teardown.json')
  if (run.lane==='626') {
    const report = JSON.parse(load('overview.json'))
    for (const device of ['desktop','phone']) {
      const r = report[device]
      check(r.completed===true && r.passed===true && r.network.passed===true && r.errors.length===0 &&
        r.first.passed===true && r.reads.length===2 && r.playback.time>0 && !r.playback.error)
      load(device+'-requests.json')
      for (const label of ['preview','expanded','playing','refreshed']) load(device+'-'+label+'.png')
    }
  } else {
    check(steps[0].phoneOnly===false && steps[0].canvasOnly===false && steps[0].serverHead===run.head)
    check(steps.some(s=>s.step==='screens complete' && s.failures===0 && s.captures>0))
    const requests = JSON.parse(load('requests.json')).filter(r=>r.library)
    const errors = JSON.parse(load('errors.json'))
    const verdict = JSON.parse(load('verdict.json'))
    check(requests.length===2 && errors.length===2 && verdict.failures.length===2)
    check(JSON.parse(load('playback.json')).issues.length===0)
    for (const device of ['desktop','phone']) {
      const request = requests.find(r=>r.device===device && r.visit===device+'-create')
      check(request.method==='GET' && request.status===503 && request.finished && !request.failure &&
        request.unavailable && request.noticeVisible && errors.some(e=>e.library && e.device===device) &&
        verdict.failures.some(f=>f.id===request.id && f.reason==='HTTP 503'))
      check(steps.filter(s=>s.step==='complete' && s.device===device).length>=6)
      for (const s of steps.filter(s=>s.step.startsWith(device+'-') && s.width>0)) load(s.step+'.png')
      check(steps.some(s=>s.step===device+'-create-flow' && s.width>0))
    }
    load('coverage.json')
  }
}

function proof(job, evidence, id) {
  const hashes = []
  function load(name) {
    check(/^[\w.-]+$/.test(name))
    const data = bytes(path.join(evidence,name))
    hashes.push([name,digest(data)])
    return name.endsWith('.png') ? undefined : data.toString()
  }
  const run = JSON.parse(load('run.json')), result = JSON.parse(load('result.json'))
  const { gate, peak } = result
  check(supported(job) && job.checkKey && run.checkKey===job.checkKey && result.checkKey===job.checkKey &&
    JSON.stringify(run.command)===JSON.stringify(job.command.map(arg=>arg===job.label?run.label:arg)) &&
    JSON.stringify(run.checkBuild)===JSON.stringify(job.checkBuild) &&
    run.mode===job.mode && run.lane===job.lane && result.lane===job.lane && run.extra===job.extra && run.cwd===job.cwd &&
    /^[a-f0-9]{40}$/.test(run.head) && run.label===[run.lane,run.mode,run.head.slice(0,10),id.slice(0,8)].join('-') &&
    run.id===id && run.evidence===evidence && result.id===id && !run.reusedCheck && !result.reusedCheck &&
    result.mode===job.mode && result.label===run.label && result.code===0 && result.shellCode===0 &&
    result.outcome==='passed' && gate.label===run.label && gate.code===0 &&
    gate.type===(job.mode==='types'?'build-types':'signed-in-walk:next-start') &&
    peak.label===run.label && peak.bytes>0 && peak.stopped===false && result.resumeOwed===false &&
    Date.parse(result.startedAt)<=Date.parse(gate.startedAt) && Date.parse(gate.startedAt)<=Date.parse(gate.endedAt) &&
    Date.parse(gate.endedAt)<=Date.parse(result.endedAt) && Date.parse(result.endedAt)<=Date.now())
  check(JSON.parse(load('owner.json')).id===id && /exit 0\s*$/.test(load('admission.log')))
  const log = load('heavy.log')
  if (job.mode==='walk') realScreens(run,load)
  else {
    const diag = JSON.parse(log.match(/^\[types-diagnostics\] (\{.*\})\r?$/m)[1])
    const project = JSON.parse(log.match(/^\{"version":.*"result":\{.*\}\}\r?$/m)[0]).result
    check(diag.inputs>0 && diag.files>=diag.inputs && diag.inputs===project.inputFilesCount &&
      diag.files===project.totalFilesCount && result.reusedFrom===run.checkBuild.reusedFrom)
  }
  return digest(JSON.stringify(hashes))
}

// Each part keeps its own pointer. No part can replace or stand for the whole check.
const pointer = job=>path.join(job.cwd,'.deploy-temp','acp-'+job.lane+'-'+job.mode+
  (job.part ? '-part'+job.part.replace('/','of') : '')+'.jsonl')
function reuseCheck(job) {
  if (!job.checkKey) return null
  try {
    const text = bytes(pointer(job)).toString()
    const [source,hash,...rest] = text.split('\n')
    const { id,evidence } = JSON.parse(source)
    check(!rest.length && evidence.startsWith(path.join(job.cwd,'.deploy-temp')+path.sep) &&
      path.resolve(evidence)===evidence && hash===proof(job,evidence,id) && bytes(pointer(job)).toString()===text)
    return { id,evidence }
  } catch { return null }
}

// A newer launch replaces the pointer before it takes the gate. Competing
// appends, a crash or a failed check leave no usable older green.
const source = ({ id,evidence })=>JSON.stringify({ id,evidence })
function startCheck(job) {
  const tmp = path.join(job.evidence,'check.tmp')
  fs.writeFileSync(tmp,source(job),{ flag:'wx' })
  replaceFile(tmp,pointer(job))
}
function certifyCheck(job) {
  try {
    const hash = proof(job,job.evidence,job.id)
    check(bytes(pointer(job)).toString()===source(job))
    fs.appendFileSync(pointer(job),'\n'+hash)
    return true
  } catch { return false }
}

module.exports = { supported, stageKey, reuseCheck, startCheck, certifyCheck }
