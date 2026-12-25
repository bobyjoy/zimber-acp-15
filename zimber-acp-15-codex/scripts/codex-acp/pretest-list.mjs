// pretest-list.mjs (acp.51): the standing job of an idle second PC. It lists the test files of a finished round for an early run there,
// so its reds are found and repaired before the round's one list runs on the main PC.
//   node scripts/codex-acp/pretest-list.mjs --tip=BRANCH --since=REF [--whole=api,ui] [--skip=e2e] [--out=FILE]
// part1: the test files changed since REF (the tip of the last early run, or the round's home). part2: every other file of the configs
// named in --whole. One line per vitest config; the first config whose include holds a file takes it. Run it in a tree with node_modules.
// --skip=NAME,NAME leaves configs out (runs that cost money, open a browser or do not fit the second computer); evals configs always are.
// Why: a second computer stood idle for hours while hundreds of test files of a finished round waited for exactly this run.
import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'

const TEST=/\.test\.tsx?$/, SKIP=/^(?:evals|.*-eval)$/ // model runs that cost money
// Comment lines go first: a config may quote the include of another one in its head, and its files then stood under the wrong group.
export function includesOf(text) {
  return [...text.replace(/^\s*\/\/.*$/gm,'').matchAll(/include\s*:\s*\[([\s\S]*?)\]\s*,/g)].flatMap(m=>[...m[1].matchAll(/'([^'\n]+)'/g)].map(x=>x[1]))
}
const fileOf=name=>name==='base' ? 'vitest.config.ts' : `vitest.${name}.config.ts`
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
  if (!tip || !since) { console.error('Expected --tip=BRANCH --since=REF [--whole=api,ui] [--skip=e2e] [--out=FILE]'); return 2 }
  const git=(...a)=>execFileSync('git',a,{encoding:'utf8',maxBuffer:1e8,windowsHide:true}).split('\n').filter(Boolean)
  const match=createRequire(join(process.cwd(),'package.json'))('picomatch'), tree=git('ls-tree','-r','--name-only',tip)
  const configs=tree.map(f=>f==='vitest.config.ts' ? 'base' : f.match(/^vitest\.(.+)\.config\.ts$/)?.[1]).filter(name=>name && !SKIP.test(name) && !skip.includes(name)).map(name=>{
    const globs=includesOf(git('show',tip+':'+fileOf(name)).join('\n')).map(g=>match(g))
    return {name,matches:file=>globs.some(g=>g(file))}
  })
  const lines=pretestLines(configs,tree.filter(f=>TEST.test(f)),new Set(git('diff','--name-only',since,tip)),(arg('whole') ?? '').split(',').filter(Boolean))
  if (arg('out')) writeFileSync(arg('out'),lines.join('\n')+'\n')
  for (const line of lines) console.log(line.split(' ::')[0]+': '+(line.match(/\.test\.tsx?(?= |$)/g) ?? []).length+' files')
  return 0
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.exitCode=main(process.argv.slice(2))
