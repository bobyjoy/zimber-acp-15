/*
 * From main dev, at first landing preparation: node scripts/codex-acp/sweep-run.mjs --prepare <lane>
 * Then: node scripts/codex-acp/sweep-run.mjs --dry|--run <lane> <full SHA> <sweep-plan input.json>
 * --run and --dev both use verified whole configs. Only --dev may select whole-set ids.
 * Observe a background batch once: --watch <printed batch directory>
 * Only the main PC assignment runs here. Send the other assignment through the second PC tooling.
 * A local id is a Vitest config suffix, or a + separated group of whole configs.
 */
import {execFileSync, spawnSync} from 'node:child_process'
import {appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync,
  writeFileSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {sweepPlan} from './sweep-plan.mjs'
import {appLanes} from './delivery-alarm.mjs'
import {admission} from './lane-admission.mjs'
import {certify,firstFailure,inputKey,reuse,watchBatch} from './sweep-green.mjs'
import {frameworkFile} from './layout.mjs'
import {createRequire} from 'node:module'
const {diskPlan, peakKey} = createRequire(import.meta.url)(frameworkFile('heavy-memory.cjs'))

const {stageHeap} = createRequire(import.meta.url)(frameworkFile('heavy-run.cjs'))

const file = fileURLToPath(import.meta.url)
const root = resolve(dirname(file), '../..')
const bash = process.env.ACP_BASH || 'C:/Program Files/Git/bin/bash.exe'
const gate = frameworkFile('gate-slot.sh').replaceAll('\\', '/')
const json = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding:'utf8', windowsHide:true}).trim()

export function localGroups(input, scripts, mode='--run', focus=[]) {
  const {mainPc, secondPc} = sweepPlan(input)
  if (focus.length) {
    if (mode!=='--dev' || focus.some(id=>!mainPc.sets.includes(id))) throw Error('Expected local development sets')
    mainPc.sets = mainPc.sets.filter(id=>focus.includes(id))
  }
  const names = mainPc.sets.flatMap(id => id.split('+'))
  const all = [...names, ...secondPc.sets.flatMap(id => id.split('+'))]
  if (new Set(all).size !== all.length) throw Error('Overlapping groups')
  if (names.includes('blueprints') && names.at(-1) !== 'blueprints') {
    // Move the entire group to the end without splitting its members.
    const group = mainPc.sets.find(id => id.split('+').includes('blueprints'))
    if (group.split('+').at(-1) !== 'blueprints') throw Error('Keep full Blueprints last')
    mainPc.sets.splice(mainPc.sets.indexOf(group), 1)
    mainPc.sets.push(group)
  }
  const commands = mainPc.sets.flatMap(id => id.split('+').map(name => {
    const seconds = input.sets.find(set=>set.id===id).mainPcSeconds
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw Error('Expected a config suffix')
    const config = 'vitest.' + name + '.config.ts'
    // The source project's configs without an npm script (list your own here and in heavy-memory.cjs).
    if (name === 'owner-fixes' || name === 'user-media') return {id, seconds, name, config, type:'vitest:'+name,
      args:['node','node_modules/vitest/vitest.mjs','run','--config',config]}
    const type = 'test:' + name.replace(/^blueprints-/, 'blueprints:')
    if (scripts[type] !== 'vitest run --config ' + config || scripts['pre'+type] || scripts['post'+type])
      throw Error('Expected original Vitest script for ' + name)
    return {id, seconds, name, config, type, args:['npm.cmd','run',type,'--']}
  }))
  return {commands, secondPc:secondPc.sets}
}

// Refuse variables that switch tests into recording, golden-update, paid-eval or real-service modes.
// The provider key names below are the source project's; list your own.
export function testEnv(env) {
  const unsafe = /^(GATE_SLOTS_.*|BASH_ENV|NODE_OPTIONS|npm_config_offline|WRITE_GOLDEN|GOLDEN_.*_WRITE|UPDATE_GOLDEN|.*_UPDATE_GOLDENS|RECORD.*|.*_RECORD|.*_CAPTURE|.*_EVALS?|.*_EVAL_.*|.*_REAL)$/i
  if (Object.keys(env).some(k => unsafe.test(k) && env[k])) throw Error('Unsafe test or gate overrides')
  const {CODEX_TOOL_CALL_ID, ...effective} = env
  return {...effective, TEST_MODE:'true', NODE_ENV:'test', OPENROUTER_API_KEY:'test',
    OPENAI_API_KEY:'test', FAL_KEY:'test', FAL_API_KEY:'test', NO_COLOR:'1'}
}

// Use one group for the entire sweep so ACCEPT includes gaps between individual commands.
// Only the measured interval counts as work. The queue ticket can predate admission.
export function chain(commands, group, run, record, mode='--run', hit=()=>false) {
  let failed = false
  for (const command of commands) {
    // A verified original counts for coverage. Never charge old work to this ACCEPT window.
    if (hit(command)) continue
    const {exit, peak, resumeOwed, queued, start, end, passed, success, job} = run(command)
    if (exit === 75 && job?.disk?.reason) throw Error(job.disk.reason)
    if (!(queued > 0 && start >= queued && end >= start && end <= Date.now()))
      throw Error('Missing execution times for ' + command.name)
    if (mode!=='--dev') record({kind:'sweep', group, queued, start, end})
    if (!peak?.bytes || peak.stopped || resumeOwed || ![0,1].includes(exit) ||
        !(passed > 0) || success !== (exit === 0)) throw Error('Incomplete or stopped suite ' + command.name)
    if (exit) failed = true
  }
  return failed ? 1 : 0
}

// This run's job and peak in the gate ledger, matched by label. A run with a worker count (the sweep's
// --maxWorkers=1) records its peak under its own key, job.peakKey (heavy-memory.cjs peakKey).
// The key comes from the command (the gate's own peakKey and stageHeap), never from ledger.last: another job's
// finish can overwrite last between this gate's exit and the read.
export function ledgerRun(ledger, type, label, command = []) {
  const job = ledger.last?.label === label ? ledger.last : null
  const key = peakKey(type, stageHeap(type, command))
  return {job, peak: ledger.peaks?.[key]?.label === label ? ledger.peaks[key] : null}
}

// Check before replacing any pointer. A hit or an already completed group
// needs no new reservation. The gate checks live space again after queueing.
export function checkSweepDisk(type, options) {
  const {reason} = diskPlan(root, type, options)
  if (reason) throw Error(reason)
}

function main([mode, lane, sha, plan, ...extra]) {
  if (mode==='--watch' && lane && !sha) return watchBatch(lane)
  const dev = mode==='--dev'
  const branch = appLanes.find(name => name.split('-')[0] === lane)
  if (!branch || (!dev && extra.length) || (mode === '--prepare' ? sha !== undefined :
      !['--dry','--run','--dev'].includes(mode) || !/^[0-9a-f]{40}$/.test(sha) || !plan))
    throw Error('Expected --prepare <lane>, --watch <dir> or --dry|--run|--dev <lane> <full SHA> <plan.json>')
  if (git(root,'branch','--show-current') !== 'dev') throw Error('Use the main dev script')
  const temp = join(root,'.deploy-temp')
  const record = row => appendFileSync(join(temp,'acceptance-'+lane+'.jsonl'), JSON.stringify(row)+'\n')
  const start = Date.now()
  if (mode === '--prepare') {
    mkdirSync(temp,{recursive:true})
    record({kind:'start',end:start,source:'Landing preparation for '+branch})
    return 0
  }
  const board = join(root,'.planning/workstreams/dev')
  const card = json(join(board,'lanes',lane+'.json'))
  const tree = /^(?:.*[\\/]acp-lane-)?(\d{3})$/i.exec(card.tree)?.[1]
  if (!tree || tree === '501' || String(card.lane) !== lane) throw Error('Check assigned tree')
  // Lane worktrees sit next to the main checkout unless ACP_LANE_PARENT names their folder.
  const cwd = join(process.env.ACP_LANE_PARENT || dirname(root), 'acp-lane-' + tree).replaceAll('\\', '/')
  const verify = () => {
    if (git(cwd,'branch','--show-current') !== branch || git(cwd,'rev-parse','HEAD') !== sha ||
        git(cwd,'status','--porcelain','--untracked-files=no')) throw Error('Expected clean assigned SHA')
    if (['.env','.env.local','.env.test','.env.test.local'].some(n => existsSync(join(cwd,n))))
      throw Error('Use a test checkout without app credentials')
  }
  const env = testEnv(process.env)
  verify()
  if (!admission(root,branch,sha).ok) throw Error('Lane admission failed')
  const {commands,secondPc} = localGroups(json(plan), json(join(cwd,'package.json')).scripts,mode,extra)
  console.log({mode,mainPc:commands.map(c => c.name),secondPc})
  for (const path of [bash,gate,join(cwd,'node_modules/vitest/vitest.mjs'),
    ...commands.map(c => join(cwd,c.config))]) if (!existsSync(path)) throw Error('Missing '+path)
  if (mode === '--dry') {
    for (const {type} of commands) checkSweepDisk(type)
    return 0
  }
  if (!commands.length) throw Error('No main PC assignment')
  const group = sha.slice(0,10)+'-'+start.toString(36)
  const dir = '.deploy-temp/'+lane+'-batch-'+group
  const batch = join(cwd,dir)
  mkdirSync(join(cwd,'.deploy-temp'),{recursive:true})
  mkdirSync(batch)
  mkdirSync(temp,{recursive:true})
  if (!dev) record({kind:'start',end:start,source:'Local suite preparation '+group})
  const invocation = ({args,name}) => (id,base) => [bash,gate,lane+'-'+name+'-'+id,...args,
    '--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000','--reporter=default','--reporter=json',
    '--outputFile.json='+base+'.json']
  const pointer = name=>join(cwd,'.deploy-temp','sweep-dev-'+lane+'-'+name)
  const keyFor = c=>inputKey({cwd,sha,env,definition:[c.id,c.type,invocation(c)('batch','output')],
    tools:[file,join(dirname(file),'sweep-green.mjs'),bash,gate,join(dirname(gate),'heavy-run.cjs'),
      ...['heavy-memory.cjs','heavy-ticket.cjs','heavy-priority.cjs','heavy-run.ps1'].map(name=>join(dirname(gate),name)),
      join(dirname(process.execPath),'npm.cmd'),
      join(dirname(process.execPath),'node_modules/npm/package.json'),process.execPath,
      join(cwd,'node_modules/.bin/vitest.cmd'),join(cwd,'node_modules/vitest/package.json'),
      join(cwd,'node_modules/vitest/dist/cli.js')]})
  const progress = row=>{
    writeFileSync(join(batch,'progress.tmp'),JSON.stringify(row))
    renameSync(join(batch,'progress.tmp'),join(batch,'progress.json'))
  }
  const begin = ({id,seconds})=>progress({id,deadline:Date.now()+seconds*2000})
  begin(commands[0])
  console.log('Batch',batch)
  const hit = c=>{
    begin(c)
    verify()
    c.key = keyFor(c)
    const prior = reuse(pointer(c.name),cwd,{lane,...c,invocation:invocation(c)})
    if (!prior) return false
    verify()
    const source = prior.log.replace(/\.log$/,'-receipt.json')
    appendFileSync(join(batch,'reused.jsonl'),JSON.stringify({name:c.name,sha,originalSha:prior.sha,source})+'\n')
    console.log('Reused full config',prior.sha,prior.name,prior.exit,prior.passed,prior.failed,
      prior.skipped,join(cwd,prior.log),join(cwd,source))
    return true
  }
  function run(c) {
    const {name,type,key} = c
    verify()
    checkSweepDisk(type)
    const base = dir+'/'+name
    const log = base+'.log'
    const command = invocation(c)(group,base)
    const label = command[2]
    const attempt = join(batch,name+'-attempt.tmp')
    writeFileSync(attempt,group,{flag:'wx'})
    renameSync(attempt,pointer(name))
    const fd = openSync(join(cwd,log),'wx')
    const queued = Date.now()
    let result
    try {
      result = spawnSync(bash,command.slice(1),{cwd,env,windowsHide:true,stdio:['ignore',fd,fd]})
    } finally { closeSync(fd) }
    if (result.status !== 0) console.error(firstFailure(readFileSync(join(cwd,log),'utf8'),env),join(cwd,log))
    const ledger = json(join(board,'HEAVY-PAUSES.json'))
    const {job, peak} = ledgerRun(ledger, type, label, command)
    const resumeOwed = ledger.pauses.some(p => p.by === label && !p.resumedAt)
    const report = join(cwd,base+'.json')
    const data = existsSync(report) ? json(report) : {}
    const receipt = {sha,name,command,log,exit:result.status,peak,job,resumeOwed,queued,
      start:Date.parse(job?.startedAt) || data.startTime, end:Date.parse(job?.endedAt ?? peak?.time),
      passed:data.numPassedTests,failed:data.numFailedTests,skipped:data.numPendingTests,success:data.success}
    receipt.developmentKey = key && keyFor(c)===key ? key : null
    writeFileSync(join(cwd,base+'-receipt.json'),JSON.stringify(receipt)+'\n',{flag:'wx'})
    console.log(name,receipt.exit,receipt.passed,receipt.failed,receipt.skipped,log)
    if (result.error) throw result.error
    verify()
    if (receipt.developmentKey) certify(pointer(name),cwd,base,{key,name,type,command})
    return receipt
  }
  let exit = 2
  try { return exit = chain(commands,group,run,record,mode,hit) }
  finally { progress({exit}) }
}

if (process.argv[1] && resolve(process.argv[1]) === file) {
  try { process.exitCode = await main(process.argv.slice(2)) }
  catch (error) { console.error(error.message); process.exitCode = 2 }
}
