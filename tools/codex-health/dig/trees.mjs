import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const FROM = Date.parse(process.argv[2])
// A tree is named by its path prefix; set ACP_TREE_PATTERN to a regular expression with one group (default: a drive and a folder).
const TREE_RE = new RegExp(process.env.ACP_TREE_PATTERN || '([A-Za-z]:/[\\w.-]+)', 'gi')
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const rows = db.prepare('select id, rollout_path, agent_nickname, cwd from threads where updated_at_ms >= ?').all(FROM)
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', ''); if (!fs.existsSync(p)) continue
  const trees = {}; let n = 0, commits = {}
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    let o; try { o = JSON.parse(line) } catch { continue }
    if (!(Date.parse(o.timestamp) >= FROM)) continue
    const pl = o.payload || {}
    if (o.type === 'response_item' && (pl.type === 'function_call' || pl.type === 'custom_tool_call')) {
      n++; const a = String(pl.input || pl.arguments || '').replace(/\\\\/g, '/')
      for (const m of a.matchAll(TREE_RE)) trees[m[1]] = (trees[m[1]] || 0) + 1
      if (/git (-C \S+ )?commit/.test(a)) for (const m of a.matchAll(TREE_RE)) commits[m[1]] = 1
    }
  }
  if (!n) continue
  const t = Object.entries(trees).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => k + ' x' + v).join(', ')
  console.log((r.agent_nickname || 'top-' + r.id.slice(0, 8)).padEnd(18), 'calls', String(n).padStart(4), '| cwd', String(r.cwd || '').replace(/^.*[\\/]/, '').padEnd(24), '| trees named:', t || '-', Object.keys(commits).length ? '| commits in: ' + Object.keys(commits).join(',') : '')
}
