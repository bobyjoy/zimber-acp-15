import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const FROM = Date.parse(process.argv[2])
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const rows = db.prepare('select id, rollout_path, agent_nickname, source, title, created_at_ms from threads where updated_at_ms >= ?').all(FROM)
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', ''); if (!fs.existsSync(p)) continue
  let first = null, firstTs = null, last = 0, n = 0, tok = 0, fork = 0, reads = {}, rr = 0, maxOut = 0, task = ''
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    let o; try { o = JSON.parse(line) } catch { continue }
    const pl = o.payload || {}; const ts = Date.parse(o.timestamp || '')
    if (pl.type === 'token_count' && pl.info?.last_token_usage) { const x = pl.info.last_token_usage.input_tokens || 0; if (first === null) { first = x; firstTs = ts } ; last = x; if (ts >= FROM) { n++; tok += x } }
    if (!task && o.type === 'response_item' && pl.type === 'message' && pl.role === 'user') task = JSON.stringify(pl.content).replace(/\\n|\s+/g, ' ').slice(0, 160)
    if (ts >= FROM && o.type === 'response_item' && (pl.type === 'function_call' || pl.type === 'custom_tool_call')) {
      const a = String(pl.input || pl.arguments || ''); for (const m of a.matchAll(/(?:Get-Content|cat|sed -n|Select-Object)[^`]*?([\w./:-]+\.(?:md|json|mjs|ts|cjs))/g)) { reads[m[1]] = (reads[m[1]] || 0) + 1 }
    }
  }
  if (!n) continue
  const rep = Object.entries(reads).filter(([, c]) => c > 2).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([f, c]) => f.split('/').pop() + ' x' + c).join(', ')
  console.log((r.agent_nickname || 'top-' + r.id.slice(0, 8)).padEnd(18), 'start ctx', String(Math.round(first / 1000)).padStart(4) + 'k', 'now', String(Math.round(last / 1000)).padStart(4) + 'k', '| calls', String(n).padStart(4), (tok / 1e6).toFixed(1).padStart(5) + 'M', '| created', new Date(r.created_at_ms).toISOString().slice(11, 16), '| reads>2:', rep || '-')
  console.log('    task:', task.slice(0, 150))
}
