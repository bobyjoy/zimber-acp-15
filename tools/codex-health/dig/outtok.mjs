import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const FROM = Date.parse(process.argv[2]), TO = Date.parse(process.argv[3] || new Date().toISOString())
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const rows = db.prepare('select id, rollout_path, agent_nickname, source from threads where updated_at_ms >= ?').all(FROM)
const T = { inp: 0, cached: 0, out: 0, reas: 0, steps: 0 }; const per = []
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', ''); if (!fs.existsSync(p)) continue
  const t = { nick: r.agent_nickname || 'top-' + r.id.slice(0, 8), inp: 0, cached: 0, out: 0, reas: 0, steps: 0, eff: '' }
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    let o; try { o = JSON.parse(line) } catch { continue }
    const ts = Date.parse(o.timestamp || ''); const pl = o.payload || {}
    if (o.type === 'turn_context' && pl.effort) t.eff = pl.effort
    if (!(ts >= FROM && ts <= TO)) continue
    const u = pl.type === 'token_count' && pl.info?.last_token_usage; if (!u) continue
    t.steps++; t.inp += u.input_tokens || 0; t.cached += u.cached_input_tokens || 0; t.out += u.output_tokens || 0; t.reas += u.reasoning_output_tokens || 0
  }
  if (t.steps) { per.push(t); for (const k of ['inp', 'cached', 'out', 'reas', 'steps']) T[k] += t[k] }
}
const M = x => (x / 1e6).toFixed(2) + 'M'
console.log('ALL steps', T.steps, '| input', M(T.inp), 'cached', M(T.cached), 'uncached', M(T.inp - T.cached), '| output', M(T.out), 'of which reasoning', M(T.reas))
// API-style weights (assumption: cached input 0.1, fresh input 1, output 8 per token)
const w = { c: 0.1 * T.cached, u: T.inp - T.cached, o: 8 * T.out }; const s = w.c + w.u + w.o
console.log('cost-weighted shares (assumed 0.1 / 1 / 8): cached input', Math.round(w.c / s * 100) + '%, fresh input', Math.round(w.u / s * 100) + '%, output', Math.round(w.o / s * 100) + '%')
for (const t of per.sort((a, b) => b.out - a.out).slice(0, 14)) console.log(' ', t.nick.padEnd(18), (t.eff || '?').padEnd(6), 'steps', String(t.steps).padStart(4), '| in', M(t.inp).padStart(7), 'fresh', M(t.inp - t.cached).padStart(6), '| out', M(t.out).padStart(6), 'reasoning', M(t.reas).padStart(6), '| out/step', Math.round(t.out / t.steps))
