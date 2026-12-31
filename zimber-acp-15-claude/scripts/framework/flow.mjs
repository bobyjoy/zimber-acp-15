#!/usr/bin/env node
// flow.mjs (acp.71): join first. The measure of a day is plans JOINED into a home branch (dev or a track), never busy helpers.
//
//   node scripts/framework/flow.mjs [--line]                        joins, finished branches that wait, the verdict
//   node scripts/framework/flow.mjs --start=KIND [--plan=LANE]      asked BEFORE a helper starts: exit 0 start, 1 refused with the reason
//   ... --at=ISO                                                    the same answer as of an earlier moment (from the dates of the commits)
//
// KIND join, repair or test always starts. Any other start (plan, review, build, research) is refused
//   - while a finished branch waits and nothing joined for STALL_H hours, or more than MANY wait and nothing joined for an hour;
//   - for a lane that got nothing new since its last start: no commit, no test receipt, no other blocker (--plan). Three starts with the
//     same blocker: simplify the plan, ask, or drop it.
// A branch waits when it has work no home holds, was last written between QUIET_H hours and DAYS days ago, and its files differ from the
// home's. Why (measured): in ten hours half a week's tokens prepared plans while nothing joined; in the 12 hours after "join first" 23 joined.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdirSync,readFileSync,readdirSync,renameSync,statSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'

const {cards,trackCards}=createRequire(import.meta.url)('./heavy-priority.cjs')
export const STALL_H=3, MANY=3, QUIET_H=1, DAYS=3
const HOUR=3600000
const PAPER=/^(?:\.planning|\.deploy-temp)\//
const git=(cwd,...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',windowsHide:true,maxBuffer:256*1024*1024,stdio:['ignore','pipe','pipe']}).trim()
const maybe=(...args)=>{ try { return git(...args) } catch { return undefined } }
const lines=text=>(text ?? '').split('\n').filter(Boolean)

/** Joins of the last days and the branches that wait: {homes, joins:[{t,home,subject}], waiting:[{branch,t,files}]}. */
export function flow(main,{now=Date.now(),at=false,homes=['dev',...trackCards(main).filter(c=>c.repo===undefined).map(c=>c.branch).filter(Boolean)]}={}) {
  const iso=new Date(now).toISOString(), tip=ref=>at ? maybe(main,'rev-list','-1','--first-parent','--before='+iso,'refs/heads/'+ref,'--') : maybe(main,'rev-parse','--verify','-q','refs/heads/'+ref)
  const tips=new Map([...new Set(homes)].map(h=>[h,tip(h)]).filter(([,sha])=>sha))
  const since='--since='+new Date(now-DAYS*24*HOUR).toISOString()
  const own=new Set([...tips.values()].flatMap(sha=>lines(git(main,'log','--first-parent',since,'--format=%H',sha,'--'))))
  const joins=[]
  for (const [home,sha] of tips) for (const row of lines(git(main,'log','--first-parent','--merges',since,'--format=%ct %P%x09%s',sha,'--'))) {
    const [,t,second,subject]=/^(\d+) \S+ (\S+).*?\t(.*)$/.exec(row) ?? []
    // A home that takes in another home joined no plan.
    if (second && !own.has(second)) joins.push({t:t*1000,home,subject})
  }
  // What a commit holds never changes: its own files and their contents are read once.
  const cache=join(main,'.deploy-temp','flow','branches.json'), kept=at ? {} : read(cache), used={}
  const held=[...tips.values()].map(sha=>new Map(lines(git(main,'ls-tree','-r','--full-tree',sha)).map(l=>{ const [meta,file]=l.split('\t'); return [file,meta.split(' ')[2]] })))
  const open=at ? [] : [...tips.keys()].flatMap(h=>['--no-merged','refs/heads/'+h])
  const dropped=new Set(cards(main).filter(c=>c.dropped).map(c=>c.branch)), waiting=[]
  for (const row of lines(git(main,'for-each-ref','--format=%(refname:lstrip=2) %(committerdate:unix) %(objectname)',...open,'refs/heads'))) {
    let [branch,t,sha]=row.split(' ')
    if (tips.has(branch) || dropped.has(branch) || now-t*1000>DAYS*24*HOUR) continue
    if (at) { sha=tip(branch); if (!sha) continue; t=git(main,'log','-1','--format=%ct',sha,'--') }
    if (now-t*1000>DAYS*24*HOUR || now-t*1000<QUIET_H*HOUR) continue
    const own=used[sha]=kept[sha] ?? contents(main,sha,[...tips.values()]), files=Object.entries(own)
    // The same content already stands in a home (it was committed again there): nothing waits.
    if (files.length && !held.some(h=>files.every(([file,blob])=>(h.get(file) ?? '')===blob))) waiting.push({branch,t:t*1000,files:files.length})
  }
  if (!at && Object.keys(used).some(sha=>!kept[sha])) write(cache,used)
  joins.sort((a,b)=>b.t-a.t); waiting.sort((a,b)=>a.t-b.t)
  return {homes:[...tips.keys()],joins,waiting}
}
/** The files a commit's own work touched, each with its content at that commit ('' = deleted). */
function contents(main,sha,homes) {
  const files=[...new Set(lines(maybe(main,'log','--no-merges','--name-only','--format=',sha,...homes.map(h=>'^'+h),'--')).filter(f=>!PAPER.test(f)))]
  const at=new Map()
  for (let i=0;i<files.length;i+=200) for (const l of lines(maybe(main,'ls-tree','--full-tree',sha,'--',...files.slice(i,i+200)))) at.set(l.split('\t')[1],l.split(/[ \t]/)[2])
  return Object.fromEntries(files.map(f=>[f,at.get(f) ?? '']))
}
const read=file=>{ try { return JSON.parse(readFileSync(file,'utf8')) } catch { return {} } }
function write(file,data) { mkdirSync(dirname(file),{recursive:true}); writeFileSync(file+'.'+process.pid,JSON.stringify(data)+'\n'); renameSync(file+'.'+process.pid,file) }

export function verdict({joins,waiting},now=Date.now()) {
  const idle=joins.length ? (now-joins[0].t)/HOUR : Infinity, n=waiting.length
  const today=joins.filter(j=>now-j.t<24*HOUR).length
  const stop=n>0 && (idle>=STALL_H || n>MANY && idle>=1)
  const last=idle===Infinity ? 'none in '+DAYS+' days' : idle.toFixed(1)+' h ago'
  const names=waiting.slice(-4).reverse().map(w=>w.branch).join(', ')+(n>4 ? ' +'+(n-4) : '')
  // The first line of an alarm has no numbers: the tick wakes the session once for it, not at every changed count.
  return {stop,text:(stop ? 'flow: JOIN FIRST. Start only a join, its repair or its missing test, or say which branch is dropped (its lane card: "dropped": "why")\n' : '')+
    'flow: '+(stop ? '' : 'ok ')+today+' joins in 24 h, the last '+last+', '+n+' finished branches wait'+(n ? ': '+names : '')}
}

/** Built lanes nobody owns from start to join, and coordinators who own lanes themselves. */
export function owners(main,waiting,all=cards(main)) {
  const names=new Set(waiting.map(w=>w.branch))
  return all.filter(c=>names.has(c.branch) && !c.joinedAt && (!c.owner || /^(?:main|coord\w*|claude|codex(?:-main)?|root)$/i.test(String(c.owner)))).map(c=>c.lane)
}

/** What a lane has now: a changed mark is a new fact. */
export function factOf(main,lane,all=cards(main)) {
  const card=all.find(c=>String(c.lane)===String(lane)) ?? {}, jobs=join(main,'.deploy-temp','heavy-completions')
  let receipts=[]
  try { receipts=readdirSync(jobs).filter(f=>f.endsWith('.json') && !f.endsWith('.running.json') && now14(join(jobs,f)))
    .filter(f=>{ try { return String(JSON.parse(readFileSync(join(jobs,f),'utf8')).lane)===String(lane) } catch { return false } }) } catch { /* no run yet */ }
  const tip=card.branch && maybe(main,'rev-parse','--verify','-q','refs/heads/'+card.branch)
  return {mark:createHash('sha1').update(JSON.stringify([tip,receipts.sort()])).digest('hex').slice(0,12),blocker:String(card.blocker || card.question || '').trim()}
}
const now14=file=>{ try { return Date.now()-statSync(file).mtimeMs<14*24*HOUR } catch { return false } }

/** May this lane get another helper? prior: its last starts [{t,mark,blocker}]. */
export function newFact(prior,fact) {
  const last=prior.at(-1)
  if (!last) return ''
  if (fact.blocker && prior.slice(-2).length===2 && prior.slice(-2).every(p=>p.blocker===fact.blocker)) return 'the same blocker a third time ('+fact.blocker.slice(0,90)+'): simplify the plan, ask, or drop it'
  if (last.mark===fact.mark && last.blocker===fact.blocker) return 'nothing new since its last helper: no commit, no test receipt, no other blocker'
  return ''
}

export const mainOf=cwd=>dirname(git(cwd,'rev-parse','--path-format=absolute','--git-common-dir'))

function cli(argv) {
  const opt=n=>argv.find(a=>a.startsWith('--'+n+'='))?.slice(n.length+3), kind=opt('start'), lane=opt('plan'), at=opt('at')
  if (argv.some(a=>!/^--(?:start|plan|at)=.+$|^--line$/.test(a)) || at && !Date.parse(at) || lane && !kind) {
    console.error('Usage: flow.mjs [--line] [--start=join|repair|test|plan|review|build|research [--plan=LANE]] [--at=ISO]'); return 2
  }
  const main=mainOf(process.cwd()), now=at ? Date.parse(at) : Date.now()
  const f=flow(main,{now,at:!!at}), v=verdict(f,now)
  if (!kind) {
    console.log(v.text)
    if (!at) { const none=owners(main,f.waiting); if (none.length) console.log('flow: no helper owns these from start to join: '+none.join(', ')) }
    if (!argv.includes('--line')) for (const w of f.waiting) console.log('  waits since '+new Date(w.t).toISOString().slice(0,16)+' '+w.branch+' ('+w.files+' files)')
    return v.stop ? 1 : 0
  }
  const file=join(main,'.deploy-temp','flow','starts.json')
  const starts=read(file)
  const free=/^(?:join|repair|test)$/.test(kind), fact=lane && factOf(main,lane)
  const why=free ? '' : v.stop ? v.text : lane ? newFact(starts[lane] ?? [],fact) : ''
  if (why) { console.log('START REFUSED: '+why); return 1 }
  if (lane && !at) {
    starts[lane]=[...(starts[lane] ?? []),{t:now,kind,...fact}].slice(-5)
    write(file,starts)
  }
  console.log('start ok')
  return 0
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.exitCode=cli(process.argv.slice(2))
