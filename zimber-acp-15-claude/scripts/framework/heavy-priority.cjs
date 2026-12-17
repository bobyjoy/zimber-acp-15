'use strict'
const { execFileSync } = require('node:child_process')
const { lstatSync, readdirSync, readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

function remaining(row) {
  const {beforeLanding, beforeRelease} = row ?? {}
  if (!Array.isArray(beforeLanding) || !Array.isArray(beforeRelease)) return
  const checks = [...beforeLanding,...beforeRelease]
  if (checks.every(v => typeof v === 'string' && v && v === v.trim() && !/[\p{Cc}\p{Cf}]/u.test(v)) &&
      new Set(checks).size === checks.length) return beforeLanding.length
}

// Check the local unmerged ref AND its registered tree. A stale report, a
// second branch with the same phase number or a release job earns no turn.
function nearest(root, waiting) {
  const ids = [...new Set(waiting.map(t => t.id))]
  if (ids.length < 2) return
  const cards = new Map()
  for (const id of ids) {
    try {
      const file = join(root,'.planning/workstreams/dev/lanes',id+'.json')
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16384) continue
      const row = JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
      const left = remaining(row)
      if (row.lane === id && left && typeof row.sha === 'string' && /^[a-f0-9]{40}$/.test(row.sha) &&
          typeof row.tree === 'string' && row.tree &&
          typeof row.time === 'string' && /(Z|[+-]\d\d:\d\d)$/.test(row.time) && Date.parse(row.time) <= Date.now())
        cards.set(id,{...row,left})
    } catch { /* no verified distance */ }
  }
  if (!cards.size) return
  let refs
  try {
    refs = execFileSync('git',['--no-optional-locks','for-each-ref','--no-merged=refs/heads/dev',
      '--format=%(refname)%09%(objectname)%09%(worktreepath)',...ids.map(id=>'refs/heads/'+id+'-*')],
      {cwd:root,timeout:1500,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']})
  } catch { return }
  let best
  for (const t of waiting) {
    const row = cards.get(t.id)
    if (!row || t.entry?.closed || t.aside?.waiting || t.aside?.yield || row.left >= (best?.left ?? Infinity) ||
        (t.pin && !row.sha.startsWith(t.pin))) continue
    const verified = refs.split(/\r?\n/).some(line => {
      const [ref,sha,tree] = line.split('\t')
      return tree && ref.startsWith('refs/heads/'+t.id+'-') && row.sha === sha && resolve(row.tree) === resolve(tree)
    })
    if (verified) best = {...t,left:row.left}
  }
  return best
}

// Order names only. Bash still owns liveness, ticket ageing and cleanup.
// The same function runs under the memory lock before admitting the head.
// Bound legacy step-aside when no exact-tip check counts are available.
const horizon = 30 * 60000
function queueOrder(dir, root = resolve(__dirname, '../..')) {
  const names = readdirSync(dir).sort()
  if (names.length < 2) return names
  const temp = join(root, '.deploy-temp')
  let landing
  try { landing = JSON.parse(readFileSync(join(temp, 'round-state.json'), 'utf8')).landing }
  catch { return names }
  if (!landing) return names
  const read = name => {
    let body
    try { body = readFileSync(join(dir, name), 'utf8') }
    catch { return { name } }
    if (/^gate-held [a-f0-9-]{36}\n$/.test(body)) return { name, held:true }
    const ticket = /^(\d{13})\d{6}-(\d+)$/.exec(name)
    const lane = /^(?:lane|lead|phase)?(\d{3,4})[-_]\S+ winpid=(\d+) start=\S+ v=3\s*$/i.exec(body)
    if (!ticket || !lane || ticket[2] !== lane[2]) return { name }
    const id = lane[1], entry = landing[id]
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
    const pin = /-([a-f0-9]{10,40})-/.exec(body)?.[1]
    return { name, id, entry, at:Number(ticket[1]), aside, pin }
  }
  const waiting = names.map(read).filter(t => !t.held)
  const first = waiting[0]
  // An unknown/part-written ticket is a barrier. Move only the winner.
  // A queued exclusive keeps the head while live suites finish, including
  // when a sequential launcher files another ticket between admissions.
  const barrier = waiting.findIndex(t => !t.id)
  const known = barrier < 0 ? waiting : waiting.slice(0,barrier)
  let closer = nearest(root,known)
  if (!closer && first?.aside?.yield && !first.entry?.closed)
    closer = known.find(t => t.id !== first.id && t.at <= first.at + horizon &&
      !t.entry?.closed && !t.aside?.waiting &&
      (first.aside.ahead?.includes(t.id) || !t.aside?.yield && (t.entry?.started || t.entry?.first)))
  if (!closer || closer.name === first.name) return names
  names.splice(names.indexOf(closer.name), 1)
  names.splice(names.indexOf(first.name), 0, closer.name)
  return names
}
module.exports = { queueOrder, remaining }
if (require.main === module) process.stdout.write(queueOrder(process.argv[2]).join('\n'))
