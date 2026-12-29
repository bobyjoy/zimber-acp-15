// One coordinator. This selects the next decisions. It cannot grant claims or start a process.
// Input: the open plans of the branches (owner-report.mjs), the live helpers of the Codex logs (round-report.mjs) and the rows of
// .planning/codex/PARALLEL-WORK.md: | Item ids | Step | Area | Next safe action or reason |. A row U, B or S with a number is work without a plan.
// A helper named p701_02__what works on 701-02; any other name is bound with capacity-watch.mjs --bind NAME ITEM.
// Two items are helper places, not plans: RELEASE (the one lead that reviews, joins and tests) and LIVE-TEST (a paid or live test under way).
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {usageLine} from './weekly-usage.mjs'

const stages = ['release','review','resume','build','plan','test','check']
const idPattern = /^(?:\d{3,4}-\d+[a-z]?|[UBS]\d+(?:\.[a-z]+)?)$/
const age = 600000
const RELEASE='RELEASE', LIVE='LIVE-TEST'
export function readPolicy(root) {
  const rules = new Map()
  const document=readFileSync(join(root,'.planning/codex/PARALLEL-WORK.md'),'utf8')
  const reviewed=Date.parse(/^Holds reviewed (\S+)\. /m.exec(document)?.[1])
  for (const line of document.split(/\r?\n/)) {
    if (!line.startsWith('| ') || line.startsWith('| Item ')) continue
    const [ids,stage,area,reason] = line.slice(1,-1).split('|').map(s=>s.trim())
    for (const id of ids.split(' ')) {
      if (!idPattern.test(id) || rules.has(id) || ![...stages,'hold'].includes(stage) ||
          !/^[a-z0-9-]+$/.test(area) || !reason || reason.length>96) throw Error('Invalid parallel rule '+id)
      rules.set(id,{stage,area,reason,reviewed})
    }
  }
  if (!rules.size) throw Error('Missing work rules')
  let team={}
  try { team=JSON.parse(readFileSync(join(root,'.deploy-temp/parallel-team.json'),'utf8')) }
  catch(e) { if(e.code!=='ENOENT') throw e }
  if (!team.thread || team.thread!==process.env.CODEX_THREAD_ID) team={}
  return {rules,limit:team.limit,aliases:team.aliases??{}}
}

const helper = s=>!['coord','group'].includes(s.role)
const fresh = (at,now)=>Number.isSafeInteger(at)&&at<=now&&now-at<age
const token = id=>'p'+id.toLowerCase().replace(/[-.]/g,'_')+'__'
export function classifyWork(pending,{policy={},sessions=[],now=Date.now()}={}) {
  const rules=policy.rules??new Map()
  return pending.map(p=>{
    const rule=rules.get(p.id)
    const stage = p.state==='finished'||p.state==='draft' ? 'review' :
      p.state==='building' ? 'resume' : p.state==='open' ? 'build' : 'plan'
    const matches=sessions.filter(s=>helper(s) && s.status!=='idle' &&
      (s.name?.startsWith(token(p.id)) || policy.aliases?.[s.name]===p.id))
    const worker=matches.length===1 && matches[0].status==='active' && fresh(matches[0].lastCall,now)
      ? matches[0].name : undefined
    const uncertain=matches.length>0 && !worker
    const recheck=rule?.stage==='hold'&&!(rule.reviewed<=now&&now-rule.reviewed<86400000)
    const reason=uncertain?'Verify worker or machine handoff':rule?.reason??'Check scope, dependencies and ownership'
    const bucket=worker?'working':p.state==='building'||uncertain||rule?.stage==='resume'?'paused':
      p.state==='draft'?'open':p.state
    // Unknown scope gets a read-only triage decision. A finished plan never goes back to coding.
    const step=uncertain||rule?.stage==='hold'?'hold':!rule?'check':
      p.state==='finished'?'review':p.state==='draft'?(rule.stage==='plan'?'review':rule.stage):
      stage==='plan'?'plan':stage==='resume'&&rule.stage==='build'?'resume':rule.stage
    return {...p,worker,reason,bucket,step,area:rule?.area??p.id,reserved:matches.length>0,recheck}
  })
}

export function selectWork(work,{sessions,limit,weekly,claims,statuses,landing,now=Date.now(),issues=[],aliases={},previous={}}) {
  const live=sessions?.filter(s=>helper(s)&&!s.otherPool&&s.status==='active')??[]
  const room=Number.isSafeInteger(limit)&&limit>0&&limit<=64&&Array.isArray(sessions)&&sessions.some(s=>s.role==='coord')
  const free=room?Math.max(0,limit-live.length):undefined
  const active=live.filter(s=>fresh(s.lastCall,now)).length
  const held=new Set(work.filter(w=>w.reserved).map(w=>w.area))
  const reasons=[], candidates=[], picks=[]
  const unbound=live.filter(s=>!aliases[s.name]&&!work.some(w=>s.name?.startsWith(token(w.id))))
  const releaseBusy=live.some(s=>aliases[s.name]===RELEASE)
  const liveTest=live.some(s=>aliases[s.name]===LIVE)
  const stop=usageLine(weekly,now).includes('NO NEW WORK')?'weekly stop':
    issues.some(j=>!j.lane)?'reconcile jobs':!room?'verify helper limit and live roster':
    unbound.length?'bind helpers '+unbound.map(s=>s.name).join(','):''
  for (const item of work) {
    const {id,area,step,phase}=item
    const gate=statuses?.[phase]
    const reason=item.reserved?item.worker??item.reason:step==='hold'?item.reason:
      step==='release'&&liveTest?'live test in progress':
      (step==='review'||step==='release')&&releaseBusy?'release lead active':
      held.has(area)?'area occupied':landing?.[phase]?.aside?.waiting?'diagnosis only':
      claims?.busy?.has(phase)||claims?.waiting?.has(phase)?'machine claim':
      issues.some(j=>String(j.lane)===phase)?'reconcile job':
      gate?.capacityHold||gate?.decision||gate?.question?'lane decision':''
    if (reason) reasons.push(id+' '+reason)
    else candidates.push(item)
  }
  // Release first, then spread independent work across stages before doubling up.
  const used=new Set(work.filter(w=>w.worker).map(w=>w.step))
  if (!stop) while (picks.length<free) {
    const available=candidates.filter(w=>!held.has(w.area)&&
      !(['release','review'].includes(w.step)&&(used.has('release')||used.has('review'))))
    if (!available.length) break
    const rank=w=>w.step==='release'?-1:
      stages.indexOf(w.step)+(used.has(w.step)?stages.length:0)
    const next=available.sort((a,b)=>rank(a)-rank(b))[0]
    picks.push(next)
    used.add(next.step)
    held.add(next.area)
  }
  const counts=stages.map(step=>step+'='+candidates.filter(w=>w.step===step).length).join(' ')
  const status='helpers '+active+' working, '+(room?live.length+'/'+limit+' occupied':'unknown')+' | '+counts
  const expired=work.filter(w=>w.recheck).map(w=>w.id)
  const missed=picks.filter(w=>previous.refill?.includes(w.id))
  const newStart=sessions?.some(s=>helper(s)&&!s.otherPool&&s.started>previous.at&&s.started<=now)
  const why=stop || (free&&!candidates.length?'INVENTORY SUSPECT — '+(reasons.join(' / ')||'empty inventory'):'') ||
    (missed.length&&!newStart?'unfilled '+missed.map(w=>w.id).join(',')+' — assign or document blocker':'') ||
    (expired.length?'verify holds '+expired.join(','):'')
  const decision=why?'ALARM '+why:live.length>active?'verify waiting helpers and release idle slots':''
  const next=picks.map(w=>w.step+' '+w.id+' ['+w.area+'] '+w.reason).join(' / ')
  return {picks,reasons,candidates,free,active,status,decision,next}
}
