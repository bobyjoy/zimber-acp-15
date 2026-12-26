// pretest-list.mjs (acp.51): the standing job of an idle second PC. It lists the test files of a finished round for an early run there,
// so its reds are found and repaired before the round's one list runs on the main PC.
//   node scripts/codex-acp/pretest-list.mjs --tip=BRANCH --since=REF [--pins=TEXT] [--reds=DIR] [--whole=api,ui] [--skip=e2e] [--out=FILE]
// part1: the test files changed since REF (the tip of the last early run, or the round's home). part2: every other file of the configs
// named in --whole. Part1 also takes the tests that hold stored values, changed or not: --pins=TEXT, every test file whose text holds that
// marker of an earlier repair; --reds=DIR, every test file an earlier landing list named red (the RED lines of DIR/*.log). Both grow by
// themselves with each repair. One line per vitest config; the first config whose include holds a file takes it. Run it in a tree with
// node_modules (the package typescript reads the configs). --skip=NAME,NAME leaves configs out (runs that cost money, open a browser or do
// not fit the second computer); evals configs always are.
// Why: a second computer stood idle for hours while hundreds of test files of a finished round waited for exactly this run. And 11 tests of
// one round went red one by one in its landing list, all stored texts or field lists of code the round had changed; the files themselves had
// not changed, so no early list held them.
import {execFileSync} from 'node:child_process'
import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
// acp.64: a config's file list comes from the reader landing-carry takes it from, which also sees files added with .push(): an own reading
// of the text missed 24 of them in one config. A config it cannot load runs whole.
import {reachGlobs} from './sweep-readers.mjs'

const TEST=/\.test\.tsx?$/, SKIP=/^(?:evals|.*-eval)$/ // model runs that cost money
const fileOf=name=>name==='base' ? 'vitest.config.ts' : `vitest.${name}.config.ts`
// The test files named in the red lines of earlier lists.
export const redsOf=text=>[...text.matchAll(/^RED .*$/gm)].flatMap(m=>m[0].match(/[\w./@()[\]-]+\.test\.tsx?(?![\w.])/g) ?? [])
// configs: [{name, matches(file)}], files: every test file of the tip, changed: Set, whole: names of configs that run in full.
export function pretestLines(configs,files,changed,whole=[]) {
  const parts=[new Map(),new Map()]
  for (const file of files) {
    const config=configs.find(c=>c.matches(file))
    if (!config || !changed.has(file) && !whole.includes(config.name)) continue
    const part=parts[changed.has(file) ? 0 : 1]
    part.set(config.name,[...(part.get(config.name) ?? []),file])
  }
  return parts.flatMap((part,i)=>[...part].map(([name,list])=>`part${i+1} ${name} :: npx vitest run --config ${fileOf(name)} ${list.join(' ')}`))
}
function main(argv) {
  const arg=name=>argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3)
  const tip=arg('tip'), since=arg('since'), skip=(arg('skip') ?? '').split(',').filter(Boolean)
  if (!tip || !since) { console.error('Expected --tip=BRANCH --since=REF [--pins=TEXT] [--reds=DIR] [--whole=api,ui] [--skip=e2e] [--out=FILE]'); return 2 }
  const git=(...a)=>execFileSync('git',a,{encoding:'utf8',maxBuffer:1e8,windowsHide:true}).split('\n').filter(Boolean)
  const tree=git('ls-tree','-r','--name-only',tip)
  const configs=tree.map(f=>f==='vitest.config.ts' ? 'base' : f.match(/^vitest\.(.+)\.config\.ts$/)?.[1]).filter(name=>name && !SKIP.test(name) && !skip.includes(name)).map(name=>{
    try {
      const globs=reachGlobs(fileOf(name),execFileSync('git',['show',tip+':'+fileOf(name)],{encoding:'utf8',windowsHide:true}))
      return {name,matches:file=>globs.some(g=>g.test(file))}
    } catch (e) { return {name,refused:e.message,matches:()=>false} }
  })
  const held=text=>{ try { return git('grep','-lF','-e',text,tip).map(f=>f.slice(tip.length+1)) } catch (e) { if (e.status===1) return []; throw e } } // 1 = no file holds it
  const reds=arg('reds') ? readdirSync(arg('reds')).filter(f=>f.endsWith('.log')).flatMap(f=>redsOf(readFileSync(join(arg('reds'),f),'utf8'))) : []
  const first=new Set([...git('diff','--name-only',since,tip),...arg('pins') ? held(arg('pins')) : [],...reds])
  const lines=pretestLines(configs,tree.filter(f=>TEST.test(f)),first,(arg('whole') ?? '').split(',').filter(Boolean))
  for (const {name,refused} of configs) if (refused) {
    console.error('pretest-list: the file list of '+fileOf(name)+' cannot be loaded ('+refused+'): it runs whole')
    lines.push('part1 '+name+' :: npx vitest run --config '+fileOf(name))
  }
  if (arg('out')) writeFileSync(arg('out'),lines.join('\n')+'\n')
  for (const line of lines) console.log(line.split(' ::')[0]+': '+((line.match(/\.test\.tsx?(?= |$)/g) ?? []).length || 'all')+' files')
  return 0
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.exitCode=main(process.argv.slice(2))
