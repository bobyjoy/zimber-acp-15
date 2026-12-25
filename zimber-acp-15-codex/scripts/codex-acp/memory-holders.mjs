// Who holds the memory of this PC? The watch looks at every program, not only at our own jobs, and adds up all programs of one run.
// Usage: node memory-holders.mjs   (quiet: one line; "HIGH LOAD: ..." wakes the coordinator, its numbers stand on the next line)
// Why: two VS Code TypeScript helpers grew to 3.3 GB each. The guard stopped a paid live run, and no queued job could start for over an
// hour, while every tool of ours reported only our own jobs. One editor setting gave 6 GB back.
// The same night one end run held 10 GB in 350 small browsers. This line then named the antivirus and a file sync whose memory was not in use:
// it looked at single programs, and at private bytes, of which 2.9 GB were 0.01 GB in real memory.
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

// needGb: the smallest queued job (about 2.2) plus the queue's own reserve (4). bigGb: one program that by itself keeps a job from starting.
// manyGb: the same for many small programs of one name (a normal editor holds 3 to 5 GB in 35 programs, with long chats open). over: a run of ours that holds this much more than it asked for.
export const RULE = { needGb: 6.5, bigGb: 2.5, manyGb: 4, over: 1.5, editorGb: 5.5 }
const BROWSER = /^(msedge|chrome|chrome-headless-shell)$/, OUTSIDE = 'a browser outside the line'
/** What is known to help, by program name. A program without a line here gets the general advice. */
export const HINTS = {
  Code: 'a full TypeScript helper (tsserver): VS Code user setting "js/ts.tsserver.useSyntaxServer": "always"; it works at once, without a restart',
  MsMpEng: 'the antivirus: exclude the project folders (the owner decides)',
  [OUTSIDE]: 'a script of ours opened it without a place in the line: find its helper by the command of that node, and let it start through light-run.mjs --need-gb=N',
}

/** Lines "pid|parent pid|start in ms|private bytes|working set|handles|name". The real memory of a program is the smaller of the two sizes: private bytes
 * may lie in the page file, a working set counts shared pages again in each program. No handles: it has ended and Windows has not cleared it yet. */
export const parse = (text) => text.trim().split(/\r?\n/).filter(Boolean).map((l) => {
  const [pid, ppid, at, priv, work, handles, ...name] = l.split('|')
  return { pid: Number(pid), ppid: Number(ppid), at: Number(at), gb: Math.min(Number(priv), Number(work)) / 2 ** 30, ended: Number(handles) === 0, name: name.join('|').replace(/\.exe$/i, '') }
})

/** The program that started p; none when it has ended. A child older than its parent has a parent id that was given to a later program. */
export const parentOf = (byId, p) => { const q = byId.get(p.ppid); return q && q !== p && q.at <= p.at ? q : undefined }
export const byPid = (rows) => new Map(rows.map((r) => [r.pid, r]))

/** Pure: every program that root started, itself included, by parent ids only. known keeps the members between two looks (id to start time), so that
 * a browser stays in the tree when the test program that opened it has ended. seen (id to the time a member was last seen) makes it strict: of an ended
 * member only the programs started before that time count, because Windows gives its id to a stranger, who has children too. Whoever stops programs needs it. */
export function treeOf(rows, root, known = new Map(), seen) {
  const byId = byPid(rows), kids = new Map(), mine = new Map()
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) || []), r])
  const todo = rows.filter((r) => (r.pid === root && !known.has(root)) || known.get(r.pid) === r.at || (!byId.has(r.ppid) && known.get(r.ppid) <= r.at && (!seen || r.at <= seen.get(r.ppid))))
  for (let r; (r = todo.pop());) {
    if (mine.has(r.pid)) continue
    mine.set(r.pid, r); known.set(r.pid, r.at)
    for (const k of kids.get(r.pid) || []) if (parentOf(byId, k)) todo.push(k)
  }
  return rows.filter((r) => mine.has(r.pid))
}

/** Pure: all programs added up, biggest first. A program belongs to the topmost run of ours above it, else to the programs of its own name; those whose
 * start program has ended stand apart (left), and so does each browser that a script of ours opened without a place in the line (outside): one of
 * 3.3 GB took the memory under the guard's limit, and three test groups of a landing were stopped. runs: { pid, label, askedGb, at }, at = when the run wrote its record: a program younger than that only took its id. */
export function holders(rows, runs = []) {
  const byId = byPid(rows), all = new Map()
  const runOf = new Map(runs.filter((r) => byId.get(r.pid)?.at <= r.at).map((r) => [r.pid, r]))
  for (const p of rows) {
    let run, top = p, script
    for (let q = p, n = 0; q && n < 99; q = parentOf(byId, q), n++) { top = q; run = runOf.get(q.pid) ?? run; if (q.name === 'node') script = q }
    const outside = !run && script && BROWSER.test(p.name)
    const left = !run && top.name === p.name, key = run ? run.pid : outside ? `outside ${script.pid}` : `${p.name} ${left}`
    const t = all.get(key) || { name: outside ? OUTSIDE : p.name, pid: p.pid, gb: 0, maxGb: 0, count: 0, ended: 0, left, label: run?.label, askedGb: run?.askedGb, ...(outside && { by: script.pid }) }
    if (p.gb > t.maxGb) Object.assign(t, { maxGb: p.gb, pid: p.pid })
    t.gb += p.gb; t.count += 1; if (p.ended) t.ended += 1
    all.set(key, t)
  }
  return [...all.values()].sort((a, b) => b.gb - a.gb)
}

/** Pure: free memory and the biggest holders. The first line of an alarm holds no number that moves, or the watch would take it for news at each look. */
export function verdict({ freeGb, top, rule = RULE }) {
  const name = (t) => (t.label ? `our run "${t.label}"` : t.name)
  const size = (t) => (t.count > 1 || t.label ? ` ${t.gb.toFixed(1)} GB in ${t.count} programs` : ` ${t.pid} ${t.gb.toFixed(1)} GB`)
  const say = (t) => name(t) + size(t) + (t.label ? `, asked for ${t.askedGb ? `${t.askedGb.toFixed(1)} GB` : 'an unknown size'}` : t.by ? `, started by node ${t.by}` : t.count > 1 && !t.left ? `, the biggest ${t.pid} ${t.maxGb.toFixed(1)} GB` : '') +
    (t.ended ? `, ${t.ended} have ended and are not cleared yet` : '') + (t.left && t.count > 1 ? ', the program that started them has ended' : '')
  const alarm = (t) => (t.label ? t.gb >= rule.bigGb && !(t.gb <= rule.over * t.askedGb) : (t.by ? t.gb : t.maxGb ?? t.gb) >= rule.bigGb || t.gb >= (t.name === 'Code' ? rule.editorGb ?? rule.manyGb : rule.manyGb))
  const big = top.filter(alarm), numbers = `memory ${freeGb.toFixed(1)} GB free, biggest: ${[...new Set([...top.slice(0, 3), ...big.slice(0, 3)])].map(say).join('; ')}`
  if (freeGb >= rule.needGb || !big.length) return numbers
  const help = (t) => (t.label ? 'a run of ours over its size: start nothing beside it until it ends, and find out why it grew'
    : HINTS[t.name] || `find out what ${t.name} does for the work, and who may close or shrink it`)
  const names = [...new Set(big.map(name))].sort()
  return `HIGH LOAD: ${names.join(', ')} ${names.length > 1 ? 'hold' : 'holds'} the memory the queue needs. ${[...new Set(big.map(help))].sort().join('; ')}\n${numbers}`
}

/** Our own runs that hold a place now: small runs (light-run.mjs writes the command, what it asked for and its folder) and jobs of the queue. */
export function runsNow({ places, record }) {
  const runs = []
  for (const f of existsSync(places) ? readdirSync(places) : []) {
    const m = /^(?:long-)?(\d+)\.txt$/.exec(f)
    if (!m) continue
    try {
      const file = join(places, f), [command, ...more] = readFileSync(file, 'utf8').split('\n'), asked = /^asked (\d+(?:\.\d+)?) GB in (.+)$/m.exec(more.join('\n')), root = /^root (\d+)$/m.exec(more.join('\n'))
      runs.push({ pid: Number(m[1]), label: command.slice(0, 90) + (asked ? ` in ${basename(asked[2])}` : ''), askedGb: asked ? Number(asked[1]) : undefined, at: statSync(file).mtimeMs, ...(root && { root: Number(root[1]) }) })
    } catch { /* the run has just ended */ }
  }
  try {
    const d = JSON.parse(readFileSync(record, 'utf8'))
    for (const j of [d.active, ...(d.peers || [])]) if (j?.pid) runs.push({ pid: j.pid, label: j.label, askedGb: j.need / 2 ** 30, at: Date.parse(j.startedAt) })
  } catch { /* no queue here, or its record is being written */ }
  return runs
}

const LIST = "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,PrivatePageCount,WorkingSetSize,HandleCount,Name | ForEach-Object { '{0}|{1}|{2}|{3}|{4}|{5}|{6}' -f " +
  "$_.ProcessId,$_.ParentProcessId,$(if ($_.CreationDate) { [long]($_.CreationDate.ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds } else { 0 }),$_.PrivatePageCount,$_.WorkingSetSize,$_.HandleCount,$_.Name }"
// The same list as one block of memory from one system call (NtQuerySystemInformation 5, as heavy-run.ps1; the .NET of Windows has it, so nothing is compiled):
// first the address of the block, then the block. Measured with 760 programs, processor time: 0.33 s, nearly all of it the start of PowerShell;
// LIST takes 0.55 s and about 0.15 s more in the service that answers it.
const BLOCK = "$n=[uri].Assembly.GetType('Microsoft.Win32.NativeMethods').GetMethod('NtQuerySystemInformation',[Reflection.BindingFlags]'Static,Public,NonPublic');$m=[Runtime.InteropServices.Marshal];" +
  "for($k=4MB;$k -le 64MB;$k*=2){$p=$m::AllocHGlobal([int]$k);$a=@(5,$p,[int]$k,0);if($n.Invoke($null,$a) -eq 0){$b=New-Object byte[] $a[3];$m::Copy($p,$b,0,$b.Length);" +
  "$o=[Console]::OpenStandardOutput();$o.Write([BitConverter]::GetBytes($p.ToInt64()),0,8);$o.Write($b,0,$b.Length);$o.Flush();exit 0};$m::FreeHGlobal($p)};exit 1"
/** That block as rows like those of parse, with the processor time in ms (cpu). Pure (64-bit places of SYSTEM_PROCESS_INFORMATION). */
export function parseRaw(buf) {
  const base = buf.readBigInt64LE(0), d = buf.subarray(8), rows = []
  for (let at = 0, next = 1; next; at += next) {
    const n = (o) => Number(d.readBigInt64LE(at + o)), name = Number(d.readBigInt64LE(at + 64) - base), len = d.readUInt16LE(at + 56)
    next = d.readUInt32LE(at)
    rows.push({ pid: n(80), ppid: n(88), at: Math.max(0, Math.floor(n(32) / 1e4) - 11644473600000), gb: Math.min(n(200), n(144)) / 2 ** 30, cpu: Math.round((n(40) + n(48)) / 1e4), ended: d.readUInt32LE(at + 96) === 0,
      name: len ? d.toString('utf16le', name, name + len).replace(/\.exe$/i, '') : '' })
  }
  return rows
}
const ask = async (command) => {
  const going = promisify(execFile)('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'buffer', windowsHide: true, timeout: 30000, maxBuffer: 2 ** 27 })
  // On a full processor its start took 1.8 s, and 0.8 s a step above the test runs (ten each); whoever stops a run cannot wait.
  try { os.setPriority(going.child.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL) } catch { /* it did not start: the next line says why */ }
  return (await going).stdout
}
/** All programs of this PC in one call (about a second). */
export async function readPrograms(question = ask) {
  if (process.platform !== 'win32') return []
  try { return parseRaw(await question(BLOCK)) } catch { return parse((await question(LIST)).toString('utf8')) }
}
/** The command lines of these programs: id to text. Asked only by the self tick (stray-programs.mjs): the list above does not hold them. */
export async function commandsOf(pids, question = ask) {
  const said = (await question("[Console]::OutputEncoding=[Text.Encoding]::UTF8;$w=@(" + pids.map(Number).join(',') + ");Get-CimInstance Win32_Process -Property ProcessId,CommandLine | " +
    "Where-Object { $w -contains $_.ProcessId } | ForEach-Object { '{0}|{1}' -f $_.ProcessId,($_.CommandLine -replace '\\s+',' ') }")).toString('utf8')
  return new Map([...said.matchAll(/^(\d+)\|(.*?)\r?$/gm)].map((m) => [Number(m[1]), m[2]]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const shared = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: 'utf8', windowsHide: true }).trim()
    const places = join(process.env.LIGHT_RUN_HOME || join(os.homedir(), '.claude'), 'light-runs')
    const runs = runsNow({ places, record: join(dirname(shared), '.planning', 'workstreams', 'dev', 'HEAVY-PAUSES.json') }), rows = await readPrograms(), byId = byPid(rows)
    console.log(verdict({ freeGb: os.freemem() / 2 ** 30, top: holders(rows, runs) }))
    const { look } = await import('./stray-programs.mjs')
    let folders = [basename(dirname(shared))]
    try { folders = JSON.parse(readFileSync(new URL('../../.planning/acp-limits.json', import.meta.url), 'utf8')).ourFolders ?? folders } catch { /* no settings here */ }
    for (const line of await look({ rows, parentOf: (p) => parentOf(byId, p), runs, file: join(places, 'busy-programs.json'), commandsOf, folders })) console.log(line)
  } catch (e) { console.log(`memory holders: not read (${String(e.message).split('\n')[0].slice(0, 120)})`) }
}
