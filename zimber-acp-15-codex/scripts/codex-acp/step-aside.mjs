// Admission policy only. These observations cannot certify or veto a merge.
const hour=3600000, limit=70_000_000
export const dayStart=now=>Math.floor((now+3*hour)/(24*hour))*24*hour-3*hour
const sameDay=(a,b)=>dayStart(a)===dayStart(b)
const stamp=t=>new Date(t+3*hour).toISOString().slice(5,16).replace('T',' ')
// A history row cannot assert a verified result by writing a JSON flag.

// A pass is progress once per check and input. Skip cached and control runs,
// partial results, and newer copies of the same proof.
export function lastGreen(rows,now) {
  const first=new Map()
  for(const row of rows) {
    if(!row.check||row.active||row.kind==='compare'||row.outcome!=='passed'||
        !(row.end>0&&row.end<=now)) continue
    first.set(row.check,Math.min(first.get(row.check)??Infinity,row.end))
  }
  return Math.max(dayStart(now),...first.values())
}

// Snapshot actual contenders once. Admission, an active gate, or a ready
// candidate is evidence of proximity. A backlog entry alone is not.
export function contenders(id,landing,data) {
  const {claims,remote}=data
  const testing=new Set([...claims?.waiting??[],...claims?.busy??[],
    ...(remote?.running??[]).map(r=>r.lane)])
  return Object.keys(landing).filter(lane=>{
    const peer=landing[lane]
    return lane!==id&&!peer.closed&&!peer.aside?.waiting&&
      (testing.has(lane)||peer.first||data.statuses?.[lane]?.mergeReady)
  })
}

// Replay completed events, never the number of reports. Legacy diagnoses
// are retained, but two notes against the same failure buy only one return.
export function stepAside({first,now,rows,previous,landing={},ahead=[],tokens,green,slow}) {
  const events=rows.filter(r=>r.end>0&&r.end<=now&&!r.active).sort((a,b)=>a.end-b.end)
  const work=events.filter(r=>r.end>=first&&r.kind!=='compare')
  const walks=work.filter(r=>r.kind==='walk')
  const triggers=[[first+3*hour,'3h'],[walks[2]?.end,'3 walks']]
  const failures=events.filter(r=>r.kind!=='compare'&&(r.outcome==='failed'||r.outcome==='guard-stop'||
    r.kind==='walk'&&!r.outcome))
  let state=previous
  function open(until) {
    if(state?.waiting) return
    const since=state?.returned??0
    const fresh=triggers.filter(([t])=>t>since&&t<=until)
    if(state) {
      const failure=failures.find(r=>r.end>since&&r.end<=until)
      if(failure) fresh.push([failure.end,(failure.mode??failure.kind)+' failed'])
    }
    // Another wake or a few more tokens never spends the same budget twice.
    const base=state?.green===green&&state?.spent>=limit?state.spent:0
    if(until===now&&tokens>=base+limit) fresh.push([now,'70M without new pass'])
    if(!fresh.length) return
    const at=Math.min(...fresh.map(([t])=>t))
    state={since:at,n:state&&sameDay(state.since,at)?state.n+1:1,waiting:true,
      reason:fresh.map(([,reason])=>reason).join('+'),ahead,green,spent:until===now?tokens:0,slow}
  }
  function resolve(until) {
    if(!state?.waiting||!state.causeAt) return
    const vote=events.find(r=>r.kind==='approve'&&r.causeAt===state.causeAt&&
      r.end>state.causeAt&&r.end<=until&&r.reviewer)
    const cause=events.find(r=>r.kind==='cause'&&r.end===state.causeAt)
    const retry=events.find(r=>r.kind==='self-check'&&r.causeAt===state.causeAt&&r.end>state.causeAt&&
      r.end<=until&&r.worker&&r.worker===cause?.author&&r.failedAt===state.since&&
      [r.proofHash,r.checkerHash,r.sampleHash].every(hash=>/^[a-f0-9]{64}$/.test(hash))&&
      failures.some(f=>f.end===state.since&&f.kind==='walk'&&f.outcome==='failed'&&f.job===r.job)&&
      !failures.some(f=>f.end>state.since&&f.end<=r.end))
    const clear=state.ahead.every(lane=>landing[lane]?.closed)
    const landed=clear?Math.max(state.causeAt,...state.ahead.map(lane=>landing[lane].arrival?.at??now)):Infinity
    if(vote||landed<=until) state={...state,waiting:false,returned:vote?.end??landed,via:vote?'independent yes':'ahead landed'}
    else if(retry) state={...state,waiting:false,returned:retry.end,via:'worker self-check',worker:retry.worker}
  }
  for(const note of events) {
    if(note.kind==='cause') resolve(note.end)
    if(note.kind!=='cause'||!note.cause||!note.change||note.end<=(state?.returned??0)||note.end<state?.since||
      state?.waiting&&state.causeAt) continue
    if(note.episode) {
      // The CLI can observe a new trigger before the reporter does.
      if(note.episode.since<=(state?.returned??0)||note.episode.since>note.end) continue
      state=note.episode
    } else open(note.end)
    if(!state?.waiting||state.since>note.end) continue
    state={...state,causeAt:note.end}
    if(!note.episode||state.n===1) state={...state,waiting:false,returned:note.end,via:'plan'}
  }
  resolve(now)
  open(now)
  if(!state) return
  const progressed=green>state.returned&&green>dayStart(now)
  return {...state,slow:state.slow||slow,yield:state.waiting||state.yield!==false&&!progressed}
}

export function dispatch(id,aside,sessions) {
  if(!aside?.waiting) return 'normal'
  if(aside.causeAt) return 'no new workers'
  const claimed=aside.claimed||sessions?.some(s=>s.status!=='idle'&&
    (s.assignment!=null?String(s.assignment)===id:new RegExp('(^|[^0-9])'+id+'([^0-9]|$)').test(s.name)))
  return claimed?'existing worker diagnoses, no new workers':'one diagnosis only'
}

export function asideLine(id,aside,landing,sessions) {
  const remaining=aside.ahead.filter(lane=>!landing[lane]?.closed)
  const next=aside.waiting?(aside.causeAt?'':'cause + changed plan')+
    (aside.n>1?(aside.causeAt?'':' then ')+
      (remaining.length?'independent yes or land '+remaining.join(','):'auto (none ahead)'):'')+
    ', '+dispatch(id,aside,sessions):'returned '+stamp(aside.returned)+' '+aside.via
  return 'STEP ASIDE '+id+' #'+aside.n+' since '+stamp(aside.since)+' local time '+
    (aside.slow?'LOW CHANGE! ':'')+aside.reason+' '+(aside.waiting?'STOP ':'')+next+
    (aside.yield?', yield to closer':'')
}

// A dedicated fresh reviewer cannot be the worker who logged the change, a
// prior contributor or a reused lane session. Check index metadata only.
export function independentReviewer(db,thread,id,cause,now) {
  const reviewer=db.prepare('SELECT agent_path,git_branch,created_at_ms FROM threads WHERE id=?').get(thread)
  if(!reviewer||thread===cause.author||reviewer.git_branch!=='dev'||
    !/^\/root\/aside_review_[a-z0-9_]+$/.test(reviewer.agent_path)||
    new RegExp('(^|[^0-9])'+id+'([^0-9]|$)').test(reviewer.agent_path)||
    !(reviewer.created_at_ms>cause.end&&reviewer.created_at_ms<=now))
    throw Error('Use an uninvolved new /root/aside_review_<name> on dev after the changed plan')
  return thread
}
