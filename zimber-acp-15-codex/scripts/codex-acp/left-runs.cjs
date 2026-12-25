// Names the runs started with "light-run.mjs --leave=LOG" that have ended and that nobody has read, for the self tick.
//   node scripts/codex-acp/left-runs.cjs   one LOOK line, or nothing; then the line of idle-hands.cjs, so that the tick needs no step more
// ~/.claude/light-runs/left.txt holds one log path a line; a run has ended when LOG.exit is there. An end is told ONCE and its line goes with
// that: the list is the only memory, so no watcher, restart or newer copy of this file can tell it again (the watcher compares whole
// lines, so a line of four ends was new each time one of them came or went). At most 4 are named; the rest wait for the next look.
// An end over 2 hours old goes untold, and so does a run that wrote nothing for 24 hours. Not told: the runs of other chats (acp-limits.json, leftRunsOthers: a pattern of their folders), and the
// runs of a helper that is at work in that folder or worked there after the run ended: it reads the log itself (measured: half the lines were such runs).
// LEFT_RUNS_FILE names another list (default ~/.claude/light-runs/left.txt).
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const MINUTE = 60000, HOUR = 60 * MINUTE, AT_WORK = 6 * MINUTE, READ_AFTER = 20000, TAIL = 4e5
const slash = (p) => p.replace(/\\+/g, '/')
const mtime = (p) => { try { return fs.statSync(p).mtimeMs } catch { return 0 } }

/** The ends of the helper transcripts written in the last 3 hours: [{ at, text }]. SESSIONS: this checkout's folder under ~/.claude/projects. */
function transcripts(sessions, now) {
  const out = []
  let list = []
  try { list = fs.readdirSync(sessions, { withFileTypes: true }).filter((e) => e.isDirectory()) } catch { /* no transcripts here */ }
  for (const session of list) {
    const dir = path.join(sessions, session.name, 'subagents')
    let names = []
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')) } catch { continue }
    for (const file of names.map((n) => path.join(dir, n))) try {
      const { mtimeMs: at, size } = fs.statSync(file)
      if (now - at > 3 * HOUR) continue
      const length = Math.min(size, TAIL), bytes = Buffer.alloc(length), fd = fs.openSync(file, 'r')
      try { fs.readSync(fd, bytes, 0, length, size - length) } finally { fs.closeSync(fd) }
      out.push({ at, text: slash(bytes.toString('utf8')).toLowerCase() })
    } catch { /* a transcript being moved */ }
  }
  return out
}

function leftRuns({ file, sessions, others, root, now = Date.now() }) {
  let was = ''
  try { was = fs.readFileSync(file, 'utf8') } catch { return '' }
  const skip = others ? new RegExp(others, 'i') : null, keep = [], told = []
  let waiting = 0
  let tails
  // When a helper last worked in the tree of a log. The main checkout is named in every transcript, so it says nothing about a helper.
  // A log outside every tree (a scratch folder) is known by its last two folders: such runs woke the coordinator while their helper was at work.
  const lastWork = (log) => {
    const tree = /^(.*)\/\.deploy-temp\//.exec(slash(log))?.[1]
    if (tree?.toLowerCase() === slash(root).toLowerCase()) return 0
    const name = (tree ? tree.split('/').at(-1) : slash(path.dirname(log)).split('/').slice(-2).join('/')).toLowerCase()
    return Math.max(0, ...(tails ??= transcripts(sessions, now)).filter((t) => t.text.includes(name)).map((t) => t.at))
  }
  for (const log of new Set(was.split(/\r?\n/).filter(Boolean))) {
    const ended = mtime(log + '.exit')
    if (!ended) { if (now - mtime(log) < 24 * HOUR) keep.push(log); continue }
    if (skip?.test(log) || now - ended >= 2 * HOUR) continue
    const work = lastWork(log)
    if (now - work < AT_WORK) { keep.push(log); continue }
    if (ended < work - READ_AFTER) continue
    if (told.length >= 4) { keep.push(log); waiting++; continue }
    told.push(log + ' exit ' + fs.readFileSync(log + '.exit', 'utf8').trim())
  }
  // a run left while this look went on has put its line after what was read
  try { const is = fs.readFileSync(file, 'utf8'); if (is.startsWith(was)) keep.push(...is.slice(was.length).split(/\r?\n/).filter(Boolean)) } catch { /* the list went */ }
  const text = keep.length ? keep.join('\n') + '\n' : ''
  if (text !== was) fs.writeFileSync(file, text)
  return told.length ? 'LOOK left runs ended: ' + told.join('; ') + (waiting ? '; and ' + waiting + ' more' : '') : ''
}

if (require.main === module) {
  const root = path.resolve(__dirname, '../..'), home = process.env.LEFT_RUNS_HOME || path.join(os.homedir(), '.claude') // LEFT_RUNS_HOME: a try-out never takes lines of the real list
  let others
  try { others = JSON.parse(fs.readFileSync(path.join(root, '.planning/acp-limits.json'), 'utf8')).leftRunsOthers } catch { /* no settings: every run is told */ }
  const line = leftRuns({ file: process.env.LEFT_RUNS_FILE || path.join(home, 'light-runs', 'left.txt'), sessions: path.join(home, 'projects', root.replace(/[^A-Za-z0-9]/g, '-')), others, root })
  if (line) console.log(line)
  try { const idle = require('./idle-hands.cjs').here(root); if (idle) console.log(idle) } catch (e) { console.log('idle-hands: ' + e.message) }
}
module.exports = { leftRuns }
