// stray-programs.mjs (acp.56): names the programs of ours that nobody waits for; memory-holders.mjs prints its lines in the self tick.
// Named is a program whose command line names a folder of ours (acp-limits.json ourFolders, or a test folder in /tmp), that belongs to no run of the
// small line and no job of the queue, and that
//   used 0.8 of a core or more for 30 minutes or longer, or
//   stands alone: the program that started it has ended, and the folder its command line names first is gone.
// It only names one. Nothing here stops a program: the reader looks at the id, the start and the command first.
// Why: a test deleted the folder of a gate-slot.sh that still waited. It used a whole core for 8.5 hours, and the tick said only "processor 96%".
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { posix } from 'node:path'
import { frameworkUrl } from './layout.mjs'
const { scrub } = await import(frameworkUrl('handover.mjs'))

const MINUTE = 60000
// aloneMin: a test that has just deleted its folder still ends its programs. windowMin: two looks closer together say nothing about a program's share.
export const RULE = { share: 0.8, busyMin: 30, aloneMin: 10, windowMin: 5, most: 4, length: 120 }
const slash = (s) => s.replaceAll('\\', '/')

/** Pure: which programs have been busy, and what to remember for the next look. was: { id: [start, busy since, last look, processor time then] }.
 * At its first look a program is judged by its whole life. */
export function busy(rows, was, now, rule = RULE) {
  const next = {}, hot = new Map()
  for (const p of rows) {
    if (p.ended || !p.pid || !p.at || p.cpu === undefined) continue
    const old = was[p.pid]?.[0] === p.at ? was[p.pid] : [p.at, p.at, p.at, 0]
    const [, since, looked, cpu] = old, share = (p.cpu - cpu) / Math.max(1, now - looked), on = share >= rule.share
    next[p.pid] = now - looked < rule.windowMin * MINUTE && old === was[p.pid] ? old : [p.at, on ? since : now, now, p.cpu]
    if (on && now - since >= rule.busyMin * MINUTE) hot.set(p.pid, { share, minutes: Math.round((now - since) / MINUTE) })
  }
  return { hot, next }
}

/** Finds the first folder of ours in a command line. folders: names such as "My App"; a tree beside it has dashes and a number. */
export function finder(folders, temp = tmpdir()) {
  const plain = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), names = folders.map((f) => plain(f).replaceAll(' ', '[ -]')).join('|')
  // The editor's own helpers keep a file in the same temporary folder.
  const ours = new RegExp(`(?<![\\w.:-])(?:${names && `(?:[a-z]:|/[a-z])/+(?:${names})[\\w-]*|`}(?:/tmp|${plain(slash(temp))})/+(?!vscode)[\\w.-]+)`, 'i')
  return (command) => {
    const text = slash(command), m = ours.exec(text)
    if (!m) return null
    const quote = /["']/.exec(text[m.index - 1] ?? '')?.[0], from = m.index + m[0].length, rest = text.slice(from)
    const end = quote ? rest.indexOf(quote) : rest.search(/["'\s;|&)]/)
    const below = (end < 0 ? rest : rest.slice(0, end)).replace(/\/+$/, ''), top = m[0].replace(/^\/tmp(?=\/)/i, () => slash(temp)).replace(/^\/([a-z])(?=\/)/i, (_, d) => d.toUpperCase() + ':')
    return below ? posix.dirname(top + below) : top
  }
}

/** A command line as it may be printed: hidden first, cut then, because half a key is a key that no rule knows. */
export const shown = (command, length = RULE.length) => scrub(command.replace(/(-[\w-]*(?:key|token|secret|password|passwd)[\w-]*)["']?[= ]+\S+/gi, '$1 [redacted]')
  .replace(/(:\/\/)[^\s/@]+@/g, '$1[redacted]@')).replace(/\s+/g, ' ').trim().slice(0, length)

const day = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '')

/** Pure: the lines of one look. alone and hot belong to rows; commands: id to command line. A LOOK line holds nothing that moves (it would wake the
 * coordinator again at each look), and there is one for each program; its numbers stand on the last line. */
export function lines({ rows, hot, alone, commands, folderOf, exists = existsSync, rule = RULE }) {
  const found = []
  for (const p of rows) {
    const command = commands.get(p.pid), folder = command && folderOf(command)
    if (!folder) continue
    const gone = alone.has(p.pid) && !exists(folder), h = hot.get(p.pid)
    if (!gone && !h) continue
    const why = [h && 'busy without a pause', gone && 'its folder is gone'].filter(Boolean).join(', ')
    found.push({ text: `LOOK a program of ours on no list: ${p.pid} since ${day(p.at)}, ${why}: ${shown(command, rule.length)}`,
      number: `${p.pid} ${h ? `${h.share.toFixed(1)} of a core for ${h.minutes} min` : `${p.name}, no folder`}`, minutes: h?.minutes ?? 0 })
  }
  if (!found.length) return []
  found.sort((a, b) => b.minutes - a.minutes)
  const more = found.length - rule.most
  return [...found.slice(0, rule.most).map((f) => f.text), `on no list: ${found.slice(0, rule.most).map((f) => f.number).join('; ')}${more > 0 ? `; and ${more} more` : ''}`]
}

/** One look. rows: all programs; parentOf(p): the living program that started p; runs: the runs and jobs of now; file: what the last look remembered. */
export async function look({ rows, parentOf, runs, file, commandsOf, folders, now = Date.now(), exists }) {
  let was = {}
  try { was = JSON.parse(readFileSync(file, 'utf8')) } catch { /* the first look */ }
  const { hot, next } = busy(rows, was, now)
  try { writeFileSync(`${file}.${process.pid}`, JSON.stringify(next)); renameSync(`${file}.${process.pid}`, file) } catch { /* another look writes it now */ }
  const start = new Map(rows.map((r) => [r.pid, r.at])), listed = new Set(runs.filter((r) => start.get(r.pid) <= r.at).map((r) => r.pid))
  const onList = (p) => { for (let q = p, n = 0; q && n < 99; q = parentOf(q), n++) if (listed.has(q.pid)) return true; return false }
  const alone = new Set(rows.filter((p) => !p.ended && p.pid && p.at && now - p.at >= RULE.aloneMin * MINUTE && !parentOf(p)).map((p) => p.pid))
  const asked = rows.filter((p) => (hot.has(p.pid) || alone.has(p.pid)) && !onList(p))
  if (!asked.length) return []
  return lines({ rows: asked, hot, alone, commands: await commandsOf(asked.map((p) => p.pid)), folderOf: finder(folders), exists })
}
