// FIX TRACKER for the 30-minute Codex check (monitor kit v7). Follows each agreed fix until it is MEASURED done.
// The table FIX below is an example (the token fixes of one report); replace its rows with the fixes you agreed.
// node fixwatch.mjs MEASURES.json STATE.json   (MEASURES.json is written by tokloops.mjs, 4th argument)
// Prints one status line per fix and a FIX-CHANGE line whenever a status changes (the tick-watch wake rule).
// Status: DONE = target met in 2 checks in a row; REGRESSED = was DONE, now fails; IMPROVING = 30%+ better than the first
// measure; OPEN = not yet; NO DATA = nothing to measure in this window (no rounds, no helpers). A fix is never DONE on a promise.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const [mFile, sFile] = process.argv.slice(2)
const m = JSON.parse(fs.readFileSync(mFile, 'utf8'))
const st = fs.existsSync(sFile) ? JSON.parse(fs.readFileSync(sFile, 'utf8')) : { fixes: {} }
const med = a => { if (!a?.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.floor((b.length - 1) / 2)] }
let myNotes = null
try { myNotes = execFileSync('git', ['log', '--since', `${m.minutes} minutes ago`, '--diff-filter=A', '--name-only', '--format=', '--', 'Claude out/'], { encoding: 'utf8' }).split('\n').filter(f => new RegExp(process.env.ACP_NOTE_PATTERN || 'CLAUDE-TO-CODEX').test(f)).length } catch {}
const c = m.coord, h = m.helpers, rounds = c?.roundSteps?.length || 0
const other = (m.others || []).filter(o => !o.wakeMsgs).reduce((s, o) => s + o.share, 0)
// [id, name, measure (lower is better), target, unit, who acts]
const FIX = [
  ['G', 'overall weekly pace (2 h)', m.weekly ? +m.weekly.pace.toFixed(2) : null, 1.4, 'pts/h', 'all fixes'],
  ['1', 'false WAKE NOT ARMED / missing heartbeat line in round reports', rounds ? c.notArmed : null, 0, 'rounds', 'Codex'],
  ['2', 'round report size in the chat (median)', c?.roundOut?.length ? med(c.roundOut) : null, 3000, 'chars', 'Codex'],
  ['3', 'quiet round ends in 3 steps (median steps)', rounds ? med(c.roundSteps) : null, 4, 'steps', 'Codex'],
  ['4', 'main chat delegates status work', c ? +(c.perHour / 1e6).toFixed(1) : null, 10, 'M/h', 'Codex'],
  ['5', 'Claude notes per check', myNotes, 1, 'notes', 'Claude'],
  ['6', 'helpers over the 300k hand-off', h?.n ? h.over300.length : null, 0, 'helpers', 'Codex'],
  ['7', 'continued helpers starting over 60k', h?.n ? h.startOver60.length : null, 0, 'helpers', 'Codex'],
  ['8', 'most re-reads of one file by one thread', c || h?.n ? Math.max(c?.maxReread || 0, h?.maxReread || 0) : null, 4, 'reads', 'Codex'],
  ['9', 'personal chat share of tokens', +(other * 100).toFixed(0), null, '%', "the owner's choice"],
  ['10', 'main chat restart size after compaction', c?.floor != null ? Math.round(c.floor / 1000) : null, 60, 'k', 'Codex'],
]
const hm = new Date(m.at + (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3).toISOString().slice(11, 16)
console.log(`== FIX TRACKER ${hm} local (DONE = target met in 2 checks in a row) ==`)
const changes = []
// A check counts toward DONE only when its window is new (25+ minutes after the last counted one); a restart's repeat run only displays.
const counts = !st.lastCounted || m.at - st.lastCounted >= 25 * 60e3
if (counts) st.lastCounted = m.at
if (!counts) console.log('(repeat window: shown only, not counted toward DONE)')
for (const [id, name, v, target, unit, who] of FIX) {
  const f = st.fixes[id] ??= { first: null, okRow: 0, status: 'OPEN', history: [] }
  let status
  if (target == null) status = 'INFO'
  else if (v == null) status = f.status === 'DONE' ? 'DONE' : 'NO DATA'
  else {
    if (f.first == null) f.first = v
    if (counts) f.okRow = v <= target ? f.okRow + 1 : 0
    if (f.okRow >= 2) status = 'DONE'
    else if (f.status === 'DONE' && v > target) status = 'REGRESSED'
    else if (f.status === 'DONE') status = 'DONE'
    else if (f.first > 0 && v <= f.first * 0.7) status = 'IMPROVING'
    else status = 'OPEN'
    if (counts) f.history = [...f.history, [m.at, v]].slice(-48)
  }
  if (target != null && status !== 'NO DATA' && status !== f.status) changes.push(`FIX-CHANGE ${id} ${name}: ${f.status} -> ${status}`)
  if (status !== 'NO DATA') f.status = status
  console.log(`FIX ${id.padEnd(2)} ${status.padEnd(9)} ${name} | now ${v ?? '-'} ${unit}, target ${target == null ? '-' : '<= ' + target}, first ${f.first ?? '-'} | ${who}`)
}
const open = FIX.filter(([id]) => !['DONE', 'INFO'].includes(st.fixes[id].status)).map(([id]) => id)
console.log(`FIX SUMMARY done ${FIX.length - 1 - open.length}/${FIX.length - 1}, open: ${open.join(', ') || 'none'}`)
for (const x of changes) console.log(x)
fs.writeFileSync(sFile, JSON.stringify(st, null, 1))
