'use strict'
const { readdirSync, readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

// Order names only. Bash still owns liveness, ticket ageing and cleanup.
// The same function runs under the memory lock before admitting the head.
// Limit overtaking to a fixed cohort, so later arrivals cannot starve a fix.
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
    return { name, id, entry, at:Number(ticket[1]), aside }
  }
  const waiting = names.map(read).filter(t => !t.held)
  const first = waiting[0]
  if (!first?.aside?.yield || first.entry?.closed) return names
  const closer = waiting.find(t => t.id && t.id !== first.id && t.at <= first.at + horizon &&
    !t.entry?.closed && !t.aside?.waiting &&
    (first.aside.ahead?.includes(t.id) || !t.aside?.yield && (t.entry?.started || t.entry?.first)))
  if (!closer) return names
  names.splice(names.indexOf(closer.name), 1)
  names.splice(names.indexOf(first.name), 0, closer.name)
  return names
}
module.exports = { queueOrder }
if (require.main === module) process.stdout.write(queueOrder(process.argv[2]).join('\n'))
