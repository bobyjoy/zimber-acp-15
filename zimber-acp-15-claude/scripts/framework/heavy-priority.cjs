'use strict'
const { execFileSync } = require('node:child_process')
const { lstatSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } = require('node:fs')
const { basename, dirname, isAbsolute, join, resolve } = require('node:path')
const { holder, START_TTL_MS } = require('./heavy-memory.cjs')

// A priority head that does not take a free slot gives the order back to
// arrival: a stall, such as a copy that orders by arrival alone (another
// tree's frozen gate) and the main checkout's copy each waiting for the
// other's head. The clock runs only while nothing holds the slot: it starts
// at the last time a live holder was seen (a dead holder's slot counts as free
// from then; never earlier than the head's ticket), and with no such record at
// the first look that found the slot free (freeSince), never at the ticket
// time: a hold nobody observed must not count as a stall. So a long healthy job
// (a Scenarios group over an hour) never voids priority. Holders are judged
// by the gate's own readers (heavy-memory.cjs holder: the ledger's live jobs,
// gate-slot.sh's slot owners, START_SLACK_MS). Every priority copy reads and
// writes the same record (HELD), so they agree on the moment it trips.
const BREAKER_MS = 10 * 60000
// One status file in the main checkout's .deploy-temp, overwritten on every
// ordering: why each waiting lane was or was not ranked. Never stderr.
const STATUS = 'heavy-priority-status.json'
// The last time a live holder of the slots was seen, beside the status file.
const HELD = 'heavy-priority-held.json'

// The owner's off switch: "acp_off" in dev's COMMITTED .planning/config.json, read only
// through git (a branch's own copy never counts), as lint-plan.mjs does. [] on any failure.
function acpOff(root) {
  try {
    const list = JSON.parse(git(root,['show','dev:.planning/config.json'],4000)).acp_off
    return Array.isArray(list) ? list : []
  } catch { return [] }
}

function remaining(row) {
  const {beforeLanding, beforeRelease} = row ?? {}
  if (!Array.isArray(beforeLanding) || !Array.isArray(beforeRelease)) return
  const checks = [...beforeLanding,...beforeRelease]
  if (checks.every(v => typeof v === 'string' && v && v === v.trim() && !/[\p{Cc}\p{Cf}]/u.test(v)) &&
      new Set(checks).size === checks.length) return beforeLanding.length
}

// kept.ms: how long an answer of git (its own refusal too, never a timeout or a git that could not start) is used again. 0, as in every program that
// looks once: never. The program in which the head waits (heavy-ticket.cjs run) sets 30 s: it works the order out twice at every poll.
const kept = { ms:0, at:0, answers:new Map() }
function git(cwd, args, timeout = 1500) {
  const key = JSON.stringify([cwd,args])
  if (!(Date.now() - kept.at < kept.ms)) { kept.answers.clear(); kept.at = Date.now() }
  let answer = kept.answers.get(key)
  if (!answer) {
    try { answer = { out:execFileSync('git',['--no-optional-locks',...args],{cwd,timeout,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}) } }
    catch (error) { answer = { error } }
    if (kept.ms && (!answer.error || [1,128].includes(answer.error.status))) kept.answers.set(key,answer)
  }
  if (answer.error) throw answer.error
  return answer.out
}
const fields = out => out.split(/\r?\n/).filter(Boolean).map(line => line.split('\t'))
const format = '--format=%(refname)%09%(objectname)%09%(worktreepath)'
// A plain branch name: never an option, a range, a pattern or a lock file.
const branchName = v => typeof v === 'string' && /^[\w.-]+(\/[\w.-]+)*$/.test(v) && !v.startsWith('-') &&
  !/\.\.|\.lock$|\.$/.test(v)
// A tree is a full path or a bare short id (801, engine); a relative path is neither.
const shortTree = v => /^\w[\w.-]*$/.test(v) && !/\.\./.test(v)
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

// A short tree names the one registered worktree whose folder is that name or
// ends with -name, as sweep-run maps 801 to ...-801. None or two give no
// verified distance. A full path is compared as it is.
function place(tree, repo, lists) {
  if (/[\\/]/.test(tree)) return isAbsolute(tree) ? resolve(tree) : undefined
  if (!shortTree(tree)) return
  if (!lists.has(repo)) {
    let list = []
    try {
      list = git(repo,['worktree','list','--porcelain']).split(/\r?\n/)
        .filter(line => line.startsWith('worktree ')).map(line => resolve(line.slice(9)))
    } catch { /* no verified distance */ }
    lists.set(repo,list)
  }
  const hits = lists.get(repo).filter(path => basename(path) === tree || basename(path).endsWith('-'+tree))
  if (hits.length === 1) return hits[0]
}

// The first reason a card cannot be ranked from its own fields, else ''.
function invalid(row, id) {
  if (!row || typeof row !== 'object') return 'card is not a JSON object'
  if (row.lane !== id) return 'card lane is not '+id
  if (!remaining(row)) return 'no beforeLanding check left, or a malformed check list'
  if (typeof row.sha !== 'string' || !/^[a-f0-9]{40}$/.test(row.sha)) return 'sha is not a full commit id'
  if (typeof row.tree !== 'string' || !(isAbsolute(row.tree) || shortTree(row.tree)))
    return 'tree is neither a full path nor a bare short id'
  if (row.repo !== undefined && !(typeof row.repo === 'string' && isAbsolute(row.repo) && branchName(row.branch) &&
      branchName(row.home))) return 'repo needs a full path, a plain branch and a plain home'
  if (typeof row.time !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(row.time) || !(Date.parse(row.time) <= Date.now()))
    return 'time is not a zoned time in the past'
  return ''
}

// true: the sha is in the main checkout's branch ref; false: it is not (or that
// repository does not even know the object); undefined: cannot tell.
function inRef(root, ref, sha, memo) {
  const tip = tipOf(root, ref, memo)
  if (!tip) return
  try { git(root,['merge-base','--is-ancestor',sha,tip]); return true }
  catch (e) {
    if (e.status === 1) return false
    if (e.status !== 128) return
    try { git(root,['cat-file','-e',sha]) } catch (f) { if (f.status === 1) return false }
  }
}
const inDev = (root, sha, memo) => inRef(root, 'dev', sha, memo)
// A local branch's tip in the main checkout, '' when it has none; memo keys are full ref names.
function tipOf(root, ref, memo) {
  const key = 'refs/heads/' + ref
  if (!(key in memo)) { try { memo[key] = git(root,['rev-parse','--verify','-q',key]).trim() } catch { memo[key] = '' } }
  return memo[key]
}
// The repository's shared git folder, so a worktree path counts as the main checkout too.
function common(repo, memo) {
  if (!memo.has(repo)) {
    let dir
    try { dir = resolve(repo, git(repo,['rev-parse','--path-format=absolute','--git-common-dir']).trim()) } catch { /* unknown */ }
    memo.set(repo,dir)
  }
  return memo.get(repo)
}

// Check the local unmerged ref AND its registered tree. A stale report, a
// second branch with the same phase number or a release job earns no turn.
// A card from another repository names that repository, its exact branch and
// the home branch it must not be merged into. No card whose sha is already in
// the main checkout's dev earns a turn, from any repository; a card naming the
// main repository itself is a lane branch (<lane>-...) whose home is dev or the
// branch of a track card whose own home is dev. A plain card (no repo)
// lands into its home (homeOf, absent = dev): a sha in its home earns no turn
// either. A track card (a track field) names its exact branch, with no <lane>- prefix rule.
function nearest(root, waiting, why) {
  const ids = [...new Set(waiting.map(t => t.id))]
  if (ids.length < 2) return
  const cards = new Map(), bad = new Map(), memo = {}
  for (const id of ids) {
    const { row, reason: unread } = readLane(root, id)
    const reason = unread || invalid(row,id)
    if (reason) bad.set(id,reason)
    else if (row.repo === undefined && !homeAllowed(root,homeOf(row),memo))
      bad.set(id,'home '+homeOf(row)+' is neither dev nor the branch of a track card whose home is dev')
    else if (row.repo === undefined && homeOf(row) !== 'dev' && !tipOf(root,homeOf(row),memo))
      bad.set(id,'home '+homeOf(row)+' has no local branch in the main checkout')
    else cards.set(id,{...row,left:remaining(row)})
  }
  for (const t of waiting) if (bad.has(t.id)) why(t,bad.get(t.id))
  if (!cards.size) return
  const refs = new Map()
  const plain = ids.filter(id => cards.has(id) && cards.get(id).repo === undefined)
  // A track card's own branch; any other plain card's <lane>-* branches.
  const own = id => cards.get(id).track && branchName(cards.get(id).branch) ? 'refs/heads/'+cards.get(id).branch : undefined
  const homes = new Map()
  for (const id of plain) homes.set(homeOf(cards.get(id)),[...(homes.get(homeOf(cards.get(id))) ?? []),id])
  for (const [home, group] of homes) {
    let out
    try { out = git(root,['for-each-ref','--no-merged=refs/heads/'+home,format,...group.map(id=>own(id) ?? 'refs/heads/'+id+'-*')]) }
    catch {
      for (const t of waiting) if (plain.includes(t.id)) why(t,'cannot list the unmerged lane branches of the main checkout'+
        (home === 'dev' ? '' : ' against '+home))
      return
    }
    for (const id of group) refs.set(id,fields(out).filter(([ref]) => own(id) ? ref === own(id) : ref.startsWith('refs/heads/'+id+'-')))
  }
  const lists = new Map(), roots = new Map()
  let best
  for (const t of waiting) {
    const row = cards.get(t.id)
    if (!row) continue
    if (t.entry?.closed) { why(t,'lane closed in the landing round'); continue }
    if (t.aside?.waiting || t.aside?.yield) { why(t,'lane stepped aside'); continue }
    if (t.pin && !row.sha.startsWith(t.pin)) { why(t,'ticket pins '+t.pin+', the card names another sha'); continue }
    if (row.left >= (best?.left ?? Infinity)) { why(t,'not checked: not nearer than lane '+best.id); continue }
    const dev = inDev(root,row.sha,memo)
    if (dev !== false) { why(t,dev ? 'sha is already in dev of the main checkout' : 'cannot check the sha against dev of the main checkout'); continue }
    const home = row.repo === undefined ? homeOf(row) : 'dev'
    const inHome = home === 'dev' ? false : inRef(root,home,row.sha,memo)
    if (inHome !== false) { why(t,inHome ? 'sha is already in its home '+home : 'cannot check the sha against its home '+home); continue }
    if (row.repo !== undefined) {
      const mine = common(row.repo,roots), main = common(root,roots)
      if (!mine || !main) { why(t,'repo or main checkout is not a readable git repository'); continue }
      if (same(mine,main) && !((row.track || row.branch.startsWith(t.id+'-')) && homeAllowed(root,row.home,memo))) {
        why(t,'a card naming the main repository needs branch '+t.id+'-... and home dev or a dev-homed track branch'); continue
      }
    }
    if (!refs.has(t.id)) {
      const ref = 'refs/heads/'+row.branch
      try { refs.set(t.id,fields(git(row.repo,['for-each-ref','--no-merged=refs/heads/'+row.home,format,ref])).filter(r => r[0] === ref)) }
      catch { refs.set(t.id,[]) }
    }
    const list = refs.get(t.id)
    const tips = list.filter(([,sha]) => row.sha === sha)
    const verified = tips.some(([,,tree]) => tree && place(row.tree,row.repo ?? root,lists) === resolve(tree))
    if (!list.length) why(t,'no unmerged branch for the card (missing, or merged into its home)')
    else if (!tips.length) why(t,'sha is not the tip of the unmerged branch')
    else if (!verified) why(t,'tree '+row.tree+' does not hold that branch')
    else {
      best = {...t,left:row.left}
      why(t,'verified: '+row.left+' landing checks left')
    }
  }
  return best
}

function atomic(file, value) {
  const tmp = file+'.'+process.pid+'-'+Math.random().toString(36).slice(2)+'.tmp'
  try { writeFileSync(tmp,JSON.stringify(value,null,1)+'\n'); renameSync(tmp,file) }
  catch { try { unlinkSync(tmp) } catch { /* nothing written */ } }
}
const publish = (root, status) => atomic(join(root,'.deploy-temp',STATUS),status)

// How long the slots have stood free while a ticket of time `since` waited:
// 0 while a live holder holds them, or when that cannot be told. A holder
// confirmed within START_TTL_MS (the gate's own start-probe cadence) still
// counts, so the PowerShell start probe runs at most that often; a holder that
// ends or dies is free from its last confirmation, never later.
function freeFor(root, slots, since) {
  const file = join(root,'.deploy-temp',HELD), now = Date.now()
  let seen, first
  try {
    const record = JSON.parse(readFileSync(file,'utf8'))
    if (typeof record.slots === 'string' && same(resolve(record.slots),resolve(slots))) {
      if (Number.isFinite(record.heldAt)) seen = record
      else if (Number.isFinite(record.freeSince)) first = record.freeSince
    }
  } catch { /* none yet */ }
  if (seen && now >= seen.heldAt && now - seen.heldAt < START_TTL_MS) return {ms:0, by:seen.by}
  let by
  try { by = holder(root,slots) } catch (e) { return {ms:0, by:'cannot read the slot holders ('+(e?.message ?? e)+')'} }
  if (by) {
    atomic(file,{slots:resolve(slots),heldAt:now,at:new Date(now).toISOString(),by})
    return {ms:0, by}
  }
  if (seen) return {ms:now - Math.max(since, seen.heldAt)}
  // No holder was ever seen for these slots: the clock starts at the first look, recorded for every copy.
  if (first === undefined || first > now) {
    first = now
    atomic(file,{slots:resolve(slots),freeSince:now,at:new Date(now).toISOString()})
  }
  return {ms:now - Math.max(since, first)}
}

// acp.28: a track-land run (the source project's scripts/codex-acp/track-land.mjs --run, not in this package) files one gate ticket per row, labelled
// <lane>-reach-<sha10>-<row>, and runs the rows of its plan (<tree>/.deploy-temp/track-land-<sha10>/plan.json, the tree
// from the lane card by treeOf) one at a time, in plan order. Rows left: the rows that run (mode files or whole) from the
// ticket's own row to the end. A row a rerun reuses writes no row file and a node:test row writes no JSON, so the ticket's
// place in the plan, not a count of row files, says how many rows are behind it.
const TRACK_TICKET = /^(\d{3,4})-reach-([a-f0-9]{10})-(\S+)$/
const PLAN_MAX = 8 * 1024 * 1024
function rowsLeft(root, t, lists) {
  const [, id, sha10, row] = TRACK_TICKET.exec(t.label)
  const card = readCard(root, id)
  if (!card) return { reason: 'track-land: no lane card' }
  const tree = treeOf(card, root, lists)
  if (!tree) return { reason: 'track-land: the tree of card '+id+' is not found' }
  const file = join(tree, '.deploy-temp', 'track-land-'+sha10, 'plan.json')
  let plan
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > PLAN_MAX) return { reason: 'track-land: plan.json is not a plain file under 8 MiB' }
    plan = JSON.parse(readFileSync(file, 'utf8'))
  } catch { return { reason: 'track-land: no readable plan '+file.replaceAll('\\', '/') } }
  if (plan?.lane !== id || typeof plan.sha !== 'string' || !plan.sha.startsWith(sha10) || !Array.isArray(plan.configs))
    return { reason: 'track-land: the plan is for another lane or sha, or lists no rows' }
  const runs = plan.configs.filter(c => c?.mode === 'files' || c?.mode === 'whole')
  const at = runs.findIndex(c => c.name === row)
  if (at < 0) return { reason: 'track-land: row '+row+' is not a row of the plan' }
  return { left: runs.length - at, of: runs.length, since: Date.parse(plan.at) }
}
// Ranks only when no lane was verified by its card (nearest) or the legacy step-aside: those keep their precedence, the
// daily landing's verified card included. The track-land run with the fewest rows left wins, then the earlier ticket; a
// run that cannot be ranked counts as the farthest. The winner moves before the first track-land ticket and before the
// first ticket that arrived after its run started (at in plan.json; seen: 38 rows, filed one at a time, each joined the
// end of the queue), never before a ticket that waited before the run and never past a ticket of the landing lane (a card
// whose track is landing).
function trackNearest(root, known, why) {
  const lists = new Map(), landing = new Map()
  const isLanding = id => {
    if (!landing.has(id)) {
      const track = readCard(root, id)?.track
      landing.set(id, typeof track === 'string' && track.trim().toLowerCase() === 'landing')
    }
    return landing.get(id)
  }
  const isTrack = t => TRACK_TICKET.test(t.label ?? '')
  let best
  for (const t of known.filter(isTrack)) {
    let r
    try { r = rowsLeft(root, t, lists) } catch (e) { r = { reason: 'track-land: cannot read the run ('+(e?.message ?? e)+')' } }
    if (r.reason) { why(t, r.reason); continue }
    why(t, 'track-land: '+r.left+' of '+r.of+' rows left')
    if (r.left < (best?.left ?? Infinity)) best = { ...t, left: r.left, since: r.since }
  }
  if (!best) return
  const at = known.findIndex(t => t.name === best.name)
  let after = -1
  for (let i = 0; i < at; i++) if (isLanding(known[i].id)) after = i
  return { winner: best, anchor: known.find((t, i) => i > after && i <= at && (isTrack(t) || t.at > best.since)) }
}

// Order names only. Bash still owns liveness, ticket ageing and cleanup.
// The same function runs under the memory lock before admitting the head.
// Bound legacy step-aside when no exact-tip check counts are available.
const horizon = 30 * 60000
// slots: the gate folder holding slot-N (the queue's parent; a probe copy of
// the queue names the real one).
function queueOrder(dir, root = resolve(__dirname, '../..'), report = true, slots = dirname(resolve(dir))) {
  const names = readdirSync(dir).sort()
  const status = {at:new Date().toISOString(),queue:dir,order:'arrival',reason:'',tickets:[]}
  const done = (reason, order = names) => {
    status.reason = reason
    if (report) publish(root,status)
    return order
  }
  if (names.length < 2) return done('fewer than two tickets')
  const temp = join(root, '.deploy-temp')
  let landing
  try { landing = JSON.parse(readFileSync(join(temp, 'round-state.json'), 'utf8')).landing }
  catch { return done('no readable landing round in '+join(temp,'round-state.json')) }
  if (!landing) return done('no landing round in '+join(temp,'round-state.json'))
  // walk-pause switched off: a lane's step-aside never lowers its priority.
  const pauseOff = acpOff(root).includes('walk-pause')
  const read = name => {
    let body
    try { body = readFileSync(join(dir, name), 'utf8') }
    catch { return { name } }
    if (/^gate-held [a-f0-9-]{36}\n$/.test(body)) return { name, held:true }
    const ticket = /^(\d{13})\d{6}-(\d+)$/.exec(name)
    // Only the queue ticket (v=3) is ranked: Bash ages it out when its
    // waiter stops touching it. Any other format is a barrier, as Bash
    // never ages an older ticket out.
    const lane = /^((?:lane|lead|phase)?(\d{3,4})[-_]\S+) winpid=(\d+) start=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z v=3\s*$/i.exec(body)
    if (!ticket || !lane || ticket[2] !== lane[3]) return { name }
    const id = lane[2], entry = landing[id]
    let aside = entry?.aside
    // A worker can record a diagnosis between reports. Do not let the
    // immediate rejoin of that lane jump past a nearer contender.
    try {
      const log = readFileSync(join(temp, 'acceptance-'+id+'.jsonl'), 'utf8')
      for (const line of log.trim().split('\n')) {
        const note = JSON.parse(line)
        if (note.kind === 'cause' && note.episode?.since > (aside?.since ?? 0)) aside = note.episode
      }
    } catch { /* use the published snapshot */ }
    if (pauseOff) aside = undefined
    const pin = /-([a-f0-9]{10,40})-/.exec(lane[1])?.[1]
    return { name, id, label:lane[1], entry, at:Number(ticket[1]), aside, pin }
  }
  const waiting = names.map(read).filter(t => !t.held)
  const first = waiting[0]
  // An unknown/part-written ticket is a barrier. Move only the winner.
  // A queued exclusive keeps the head while live suites finish, including
  // when a sequential launcher files another ticket between admissions.
  const barrier = waiting.findIndex(t => !t.id)
  const known = barrier < 0 ? waiting : waiting.slice(0,barrier)
  const rows = new Map(waiting.map(t => [t.name,{name:t.name,lane:t.id ?? null,card:''}]))
  for (const [i, t] of waiting.entries()) {
    if (i === barrier) rows.get(t.name).card = 'barrier: not a v=3 queue ticket'
    else if (barrier >= 0 && i > barrier) rows.get(t.name).card = 'not ranked: behind a barrier'
  }
  status.tickets = [...rows.values()]
  let closer = nearest(root,known,(t,reason) => { rows.get(t.name).card = reason })
  if (!closer && first?.aside?.yield && !first.entry?.closed)
    closer = known.find(t => t.id !== first.id && t.at <= first.at + horizon &&
      !t.entry?.closed && !t.aside?.waiting &&
      (first.aside.ahead?.includes(t.id) || !t.aside?.yield && (t.entry?.started || t.entry?.first)))
  // acp.28: no lane verified by its card or by step-aside: the track-land runs rank among themselves.
  let anchor = first, track
  if (!closer) {
    try { track = trackNearest(root,known,(t,reason) => { rows.get(t.name).card = reason }) } catch { track = undefined }
    if (track) ({ winner: closer, anchor } = track)
  }
  if (!closer) return done('no lane verified nearer than the arrival head')
  if (closer.name === anchor.name) return done(track ? 'the track-land run with the fewest rows left already leads the track-land runs' :
    'the nearest lane is already the arrival head')
  const free = freeFor(root, slots, closer.at)
  status.slot = free.by ? 'held by '+free.by : 'free for '+Math.max(0, Math.floor(free.ms/1000))+' s'
  if (free.ms > BREAKER_MS)
    return done('breaker: '+closer.name+' (lane '+closer.id+') waited '+Math.floor(free.ms/60000)+
      ' min unadmitted with the slot free (limit '+BREAKER_MS/60000+' min); arrival order')
  names.splice(names.indexOf(closer.name), 1)
  names.splice(names.indexOf(anchor.name), 0, closer.name)
  status.order = 'priority'
  return done(track ? 'track-land run of lane '+closer.id+' ('+closer.name+', '+closer.left+' rows left) goes before '+anchor.name :
    'lane '+closer.id+' ('+closer.name+') goes before '+first.name, names)
}
module.exports = { queueOrder, remaining, acpOff, kept, BREAKER_MS, STATUS, HELD }

// The one card reader. A card is .planning/workstreams/dev/lanes/<id>.json: a plain file
// of at most 16 KiB with one link, JSON. readLane gives {row} or the refusal nearest() says.
const LANES = '.planning/workstreams/dev/lanes'
function readLane(root, id) {
  const file = join(root, LANES, id + '.json')
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16384) return { reason: 'card is not a plain file under 16 KiB' }
    return { row: JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) }
  } catch (e) { return { reason: e.code === 'ENOENT' ? 'no lane card' : 'card unreadable' } }
}
// The card of lane id, or null on any failure (a card whose lane field is another id included).
function readCard(root, id) {
  const { row } = readLane(root, id)
  return row && typeof row === 'object' && !Array.isArray(row) && row.lane === id ? row : null
}
// Every card readCard accepts, sorted by id (numeric order).
function cards(root) {
  let names = []
  try { names = readdirSync(join(root, LANES)) } catch { return [] }
  return names.map(name => /^(\w[\w-]*)\.json$/.exec(name)?.[1]).filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(id => readCard(root, id)).filter(Boolean)
}
// The branch the lane lands into: a plain branch name, else dev (absent or unsafe).
function homeOf(card) {
  const home = card?.home
  return branchName(home) && /^[\w./-]+$/.test(home) ? home : 'dev'
}
// The lane's tree as a full path with forward slashes: a 3-digit id is the main repository's lane
// folder <lane parent>/acp-lane-<id> (ACP_LANE_PARENT, default the main checkout's parent, as sweep-run maps it);
// a full path as it is; another short id by place() in the card's repository (git worktree list). null when unresolved.
function treeOf(card, root, lists = new Map()) {
  const tree = card?.tree
  if (typeof tree !== 'string' || !tree) return null
  if (card.repo === undefined && /^\d{3}$/.test(tree))
    return resolve(process.env.ACP_LANE_PARENT || dirname(resolve(root)), 'acp-lane-' + tree).replaceAll('\\', '/')
  const repo = typeof card.repo === 'string' && isAbsolute(card.repo) ? card.repo : root
  const at = place(tree, repo, lists)
  return at ? at.replaceAll('\\', '/') : null
}
// The track cards: a non-empty string track field.
function trackCards(root) {
  return cards(root).filter(card => typeof card.track === 'string' && card.track.trim() !== '')
}
// A home a main-repository card may name: dev, or the branch of a track card whose own home is dev.
function homeAllowed(root, home, memo) {
  if (home === 'dev') return true
  memo.tracks ??= trackCards(root)
  return memo.tracks.some(card => card.branch === home && homeOf(card) === 'dev')
}
Object.assign(module.exports, { readCard, cards, homeOf, treeOf, trackCards })
// Last, after every const above is set (a CLI run reads LANES).
if (require.main === module) process.stdout.write(queueOrder(process.argv[2]).join('\n'))
