// For the self tick: writing work could run and does not. Printed by left-runs.cjs, which the tick runs already; on its own: node scripts/codex-acp/idle-hands.cjs
// Fewer than 4 helpers write, a peer chat that worked today rests, and the plan tracker has checked plans that need no paid check.
// Settings: ACP_CLAUDE_PROJECTS (default ~/.claude/projects).
// Why: a landing ran, two helpers wrote, both peer chats stood still, no line said so, and the owner saw it first.
// The first line holds nothing that moves but the number of the half hour: the watcher knows a line for hours, and so it hears this one again after 30 minutes
// and not before. The numbers stand on the second line.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const MINUTE = 60000, RULE = { least: 4, alive: 10 * MINUTE, rests: 20 * MINUTE, today: 24 * 60 * MINUTE, tail: 3e5 }
const WRITES = /"name":"(?:Edit|Write|NotebookEdit)"|git commit/
const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] } }
const mtime = (p) => { try { return fs.statSync(p).mtimeMs } catch { return 0 } }
function tail(file) {
  try {
    const { size } = fs.statSync(file), length = Math.min(size, RULE.tail), bytes = Buffer.alloc(length), fd = fs.openSync(file, 'r')
    try { fs.readSync(fd, bytes, 0, length, size - length) } finally { fs.closeSync(fd) }
    return bytes.toString('utf8')
  } catch { return '' }
}

/** projects: ~/.claude/projects; home: this checkout's folder there. Chats of temporary folders are none. */
function chats({ projects, home, now }) {
  const out = []
  for (const project of list(projects)) {
    if (!project.isDirectory() || /-Temp-/i.test(project.name)) continue
    const dir = path.join(projects, project.name), inside = list(dir)
    const last = Math.max(0, ...inside.filter((e) => e.name.endsWith('.jsonl')).map((e) => mtime(path.join(dir, e.name))))
    if (now - last > RULE.today) continue
    const alive = inside.filter((e) => e.isDirectory()).flatMap((e) => list(path.join(dir, e.name, 'subagents')).filter((f) => f.name.endsWith('.jsonl')).map((f) => path.join(dir, e.name, 'subagents', f.name)))
      .filter((f) => now - mtime(f) < RULE.alive)
      .filter((f) => { try { return !JSON.parse(fs.readFileSync(f.replace(/\.jsonl$/, '.meta.json'), 'utf8')).finished } catch { return true } })
    out.push({ name: project.name, own: project.name.toLowerCase() === home.toLowerCase(), last, alive: alive.length, writing: alive.filter((f) => WRITES.test(tail(f))).length })
  }
  return out
}
/** Pure: the plans of the tracker that are checked and whose row names no paid run and no step of the owner. */
const openPlans = (tracker) => tracker.split('\n').filter((l) => !/\bpaid\b|\bowner\b/i.test(l)).map((l) => l.split('|')).filter((c) => c[4]?.trim() === 'PLANNED AND CHECKED').map((c) => c[2].trim().split(',')[0])

function idleHands({ projects, home, tracker, now = Date.now() }) {
  const all = chats({ projects, home, now }), writing = all.reduce((n, c) => n + c.writing, 0)
  const rests = all.filter((c) => !c.own && !c.alive && now - c.last > RULE.rests)
  if (writing >= RULE.least || !rests.length) return ''
  let plans = []
  try { plans = openPlans(fs.readFileSync(tracker, 'utf8')) } catch { /* no tracker here */ }
  if (!plans.length) return ''
  return `LOW LOAD: fewer than ${RULE.least} helpers write and a peer chat rests, while checked plans wait; start one or say why not [half hour ${Math.floor(now / (30 * MINUTE)) % 48}]\n` +
    `writing work: ${writing} helpers write; ${rests.map((c) => `${c.name} rests ${Math.round((now - c.last) / MINUTE)} min`).join(', ')}; ${plans.length} checked plans without a paid check, first ${plans.slice(0, 3).join(', ')}`
}

function here(root = path.resolve(__dirname, '../..')) {
  return idleHands({ projects: process.env.ACP_CLAUDE_PROJECTS || path.join(os.homedir(), '.claude', 'projects'), home: root.replace(/[^A-Za-z0-9]/g, '-'), tracker: path.join(root, '.planning/PLAN-TRACKER.md') })
}
if (require.main === module) { const said = here(); if (said) console.log(said) }
module.exports = { idleHands, openPlans, here }
