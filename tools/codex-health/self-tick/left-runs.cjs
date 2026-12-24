// Names the runs started with "light-run.mjs --leave=LOG" that have ended, so that the coordinator reads each result once.
// LEFT_RUNS_FILE (default ~/.claude/light-runs/left.txt) holds one log path a line; a run has ended when LOG.exit is there.
// Told for 40 minutes after its end (longer than the 30 minutes between two ticks), then its line goes. A run that wrote nothing for 24 hours is dropped too.
const fs = require('fs'), os = require('os'), path = require('path')
const f = process.env.LEFT_RUNS_FILE || path.join(os.homedir(), '.claude', 'light-runs', 'left.txt')
const age = (p) => { try { return Date.now() - fs.statSync(p).mtimeMs } catch { return Infinity } }
let was = ''
try { was = fs.readFileSync(f, 'utf8') } catch { process.exit(0) }
const keep = [], told = []
for (const log of new Set(was.split(/\r?\n/).filter(Boolean))) {
  const end = `${log}.exit`
  if (!fs.existsSync(end)) { if (age(log) < 24 * 3600e3) keep.push(log); continue }
  if (age(end) >= 40 * 60e3) continue
  keep.push(log)
  told.push(`${log} exit ${fs.readFileSync(end, 'utf8').trim()}`)
}
const now = keep.length ? `${keep.join('\n')}\n` : ''
if (now !== was) fs.writeFileSync(f, now)
if (told.length) console.log(`LOOK left runs ended: ${told.slice(0, 4).join('; ')}${told.length > 4 ? `; and ${told.length - 4} more` : ''}`)
