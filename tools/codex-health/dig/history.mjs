// Per 4-hour block since FROM: weekly % (start->end, per reset window), input tokens, cached, steps, threads active, top-level vs helper input, M per point.
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const FROM = Date.parse(process.argv[2]), BLK = 4 * 3600e3, TZ = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const rows = db.prepare('select id, rollout_path, agent_nickname, source, model, reasoning_effort from threads where updated_at_ms >= ?').all(FROM)
const B = {}; const get = t => B[Math.floor(t / BLK)] ??= { inp: 0, top: 0, child: 0, steps: 0, threads: new Set(), pct: [], ctxSum: 0, plans: new Set() }
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', ''); if (!fs.existsSync(p)) continue
  const isChild = /parent_thread_id/.test(String(r.source || ''))
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.includes('token_count')) continue
    let o; try { o = JSON.parse(line) } catch { continue }
    const ts = Date.parse(o.timestamp || ''); if (!(ts >= FROM)) continue
    const pl = o.payload || {}; const u = pl.info?.last_token_usage; const b = get(ts)
    if (u) { const x = u.input_tokens || 0; b.inp += x; b.steps++; b.ctxSum += x; isChild ? b.child += x : b.top += x; b.threads.add(r.id) }
    const rlim = pl.rate_limits?.primary; if (rlim) { b.pct.push([ts, rlim.used_percent, rlim.resets_at, rlim.window_minutes]); if (pl.rate_limits.plan_type) b.plans.add(pl.rate_limits.plan_type) }
  }
}
console.log('block start local    | weekly % start->end (reset)   | input   top   helpers | steps avg-ctx threads | M per point')
for (const k of Object.keys(B).map(Number).sort((a, b) => a - b)) {
  const b = B[k]; b.pct.sort((x, y) => x[0] - y[0])
  let d = 0, desc = '-'
  if (b.pct.length) { const f = b.pct[0], l = b.pct.at(-1); d = f[2] === l[2] ? l[1] - f[1] : NaN; desc = `${f[1]}->${l[1]}${f[2] !== l[2] ? ' RESET' : ''} (win ${l[3]}m, reset ${new Date(l[2] * 1000 + TZ).toISOString().slice(5, 13)})` }
  console.log(new Date(k * BLK + TZ).toISOString().slice(5, 16).replace('T', ' '), '|', desc.padEnd(42), '|', (b.inp / 1e6).toFixed(0).padStart(5) + 'M', (b.top / 1e6).toFixed(0).padStart(5), (b.child / 1e6).toFixed(0).padStart(5), '|', String(b.steps).padStart(5), Math.round(b.ctxSum / Math.max(1, b.steps) / 1000) + 'k', String(b.threads.size).padStart(3), '|', d > 0 ? (b.inp / 1e6 / d).toFixed(0) : '-', [...b.plans].join(','))
}
