// Read-only TOKEN LOOPS block for the 30-minute check (monitor kit v7). node tokloops.mjs [minutes=30] [coordinatorThreadIdPrefix] [measures.json]
// The coordinator's thread id (or its first characters) comes from the 2nd argument or CODEX_COORDINATOR_THREAD.
// Prints: totals and cost mix, weekly pace and ETA, coordinator rounds (trigger, steps, M), restart floor, coordinator purposes,
// helpers over 120k and their re-reads, top-level threads that are not the coordinator.
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const MIN = +(process.argv[2] || 30), COORD = process.argv[3] || process.env.CODEX_COORDINATOR_THREAD || '', JSON_OUT = process.argv[4] || ''
const NOW = Date.now(), FROM = NOW - MIN * 60e3, TZ = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3
const hm = t => new Date(t + TZ).toISOString().slice(11, 16), M = x => (x / 1e6).toFixed(1) + 'M'
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
if (!COORD) { console.log('usage: node tokloops.mjs [minutes] <coordinator thread id> [measures.json]  (or set CODEX_COORDINATOR_THREAD)'); process.exit(2) }
const rows = db.prepare('select id, rollout_path, agent_nickname, source from threads where updated_at_ms >= ?').all(FROM)
const PURP = [['wait/poll', /write_stdin|"cell_id"/], ['handover/todo docs', /HANDOVER|TODO|SCOPE-/], ['inbox/notes', /collaboration-inbox|Claude out|Codex out|Codex in|Claude in/],
  ['second PC', /secondpc|SECOND-PC|oldpc|OLD-PC/], ['rule docs', /ACP-FOR-CODEX|SESSION-COORDINATION|ACP-SETUP|COORDINATOR-START|WORKER-CARD|topic-index/],
  ['reading tool source', /(Get-Content|Select-String|git grep|rg -n)[^|]{0,80}scripts[\\/](codex-acp|framework)[\\/][\w.-]+\.(mjs|cjs|js)/],
  ['tracks/gate/receipts', /track-land|track-train|gate-slot|receipt/], ['agents', /^(spawn_agent|send_message|list_agents|followup_task|close_agent|wait_agent)$/], ['git', /\bgit\b/]]
const T = { inp: 0, cached: 0, out: 0, steps: 0 }; let weekly = []; const lines = []
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', ''); if (!fs.existsSync(p)) continue
  const isChild = /parent_thread_id/.test(String(r.source || '')), isCoord = r.id.startsWith(COORD)
  const t = { nick: r.agent_nickname || (isChild ? 'worker-' : 'top-') + r.id.slice(0, 8), inp: 0, steps: 0, peak: 0, first: null, reads: {}, rounds: [], purp: {}, lastFloor: null, pendingFloor: false, lastCat: null, calls: {}, roundOut: [], notArmed: 0, wakeMsgs: 0 }
  let cur = null
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    if (isCoord && !line.includes('"timestamp":"')) continue
    let o; try { o = JSON.parse(line) } catch { continue }
    const ts = Date.parse(o.timestamp || ''); const pl = o.payload || {}
    if (pl.type === 'token_count' && pl.info?.last_token_usage) {
      const x = pl.info.last_token_usage.input_tokens || 0
      if (x === 0) { t.pendingFloor = true } else if (t.pendingFloor) { t.lastFloor = [ts, x]; t.pendingFloor = false }
      if (pl.rate_limits?.primary && ts >= FROM - 3 * 3600e3) weekly.push([ts, pl.rate_limits.primary.used_percent, pl.rate_limits.primary.resets_at])
      // Codex review 21 Dec 22:40: a usage refresh repeats the last call; count a step only when the cumulative input grows
      { const tot = pl.info.total_token_usage?.input_tokens; const grew = tot == null || t.prevTotal == null || tot > t.prevTotal; if (tot != null) t.prevTotal = tot; if (!grew) continue }
      if (ts < FROM) continue
      if (t.first === null) t.first = x
      t.steps++; t.inp += x; t.peak = Math.max(t.peak, x); T.steps++; T.inp += x; T.cached += pl.info.last_token_usage.cached_input_tokens || 0; T.out += pl.info.last_token_usage.output_tokens || 0
      if (cur) { cur.steps++; cur.tok += x } if (t.lastCat) { (t.purp[t.lastCat] ??= [0, 0]); t.purp[t.lastCat][1] += x }
      continue
    }
    if (ts < FROM) continue
    if (!isChild && o.type === 'response_item' && pl.type === 'message' && pl.role === 'user' && /ACP wake/.test(JSON.stringify(pl.content))) t.wakeMsgs++
    if (isCoord && o.type === 'response_item' && (pl.type === 'function_call_output' || pl.type === 'custom_tool_call_output')) { const a = t.calls[pl.call_id] || ''; if (/check-collaboration-inbox\.js[^\n]{0,40}--round/.test(a)) { const out = typeof pl.output === 'string' ? pl.output : JSON.stringify(pl.output); t.roundOut.push(out.length); if (/WAKE NOT ARMED|missing heartbeat/.test(out)) t.notArmed++ } }
    if (isCoord && o.type === 'response_item' && pl.type === 'message' && pl.role === 'user') { cur = { at: hm(ts), why: JSON.stringify(pl.content).replace(/\\n|\s+/g, ' ').replace(/^\[\{"type":"input_text","text":"/, '').slice(0, 60), steps: 0, tok: 0 }; t.rounds.push(cur) }
    if (o.type === 'response_item' && (pl.type === 'function_call' || pl.type === 'custom_tool_call')) {
      const a = String(pl.input || pl.arguments || '')
      if (isCoord && pl.call_id) t.calls[pl.call_id] = a.slice(0, 400)
      if (isCoord) { const c = (PURP.find(([, re]) => re.test(pl.name) || re.test(a)) || ['other'])[0]; t.lastCat = c; (t.purp[c] ??= [0, 0]); t.purp[c][0]++ }
      // a read is Get-Content, cat or sed -n of the file (a search or an edit naming it is not a read), counted once per call
      for (const f of new Set([...a.matchAll(/(?:Get-Content|\bcat |sed -n)[^|`]{0,40}?([\w.-]+\.(?:md|json|mjs|cjs|ts|tsx))/g)].map(m => m[1]))) t.reads[f] = (t.reads[f] || 0) + 1
    }
  }
  if (t.steps || t.lastFloor) lines.push({ t, isChild, isCoord })
}
const hrs = MIN / 60; const ALARMS = [], DETAIL = [], OVER = [], HRR = []
console.log(`== TOKEN LOOPS last ${MIN} min (${hm(FROM)}-${hm(NOW)} local) ==`)
const w = { c: 0.1 * T.cached, u: T.inp - T.cached, o: 8 * T.out }, s = w.c + w.u + w.o || 1
console.log(`TOTAL input ${M(T.inp)} (${M(T.inp / hrs)}/h) in ${T.steps} steps, cached ${Math.round(T.cached / (T.inp || 1) * 100)}%, output ${M(T.out)} | cost mix at 0.1/1/8: cached ${Math.round(w.c / s * 100)}%, fresh ${Math.round(w.u / s * 100)}%, output ${Math.round(w.o / s * 100)}%`)
weekly.sort((a, b) => a[0] - b[0]); if (weekly.length) { const [t1, p1, rs] = weekly.at(-1); const first = weekly.find(x => x[0] >= t1 - 2 * 3600e3) || weekly[0]; const pace = (p1 - first[1]) / Math.max(0.25, (t1 - first[0]) / 3600e3); const left = (rs * 1000 - t1) / 3600e3; const ok = (100 - p1) / left; if (pace > 2 * ok) ALARMS.push(`ALARM-TOKENS weekly pace ${pace.toFixed(1)} pts/h is over twice the lasting pace ${ok.toFixed(2)}`); console.log(`WEEKLY ${p1}% at ${hm(t1)} | pace ${pace.toFixed(1)} pts/h over the last ${((t1 - first[0]) / 3600e3).toFixed(1)} h | lasting pace ${ok.toFixed(2)} pts/h | reset ${new Date(rs * 1000 + TZ).toISOString().slice(5, 16).replace('T', ' ')} local | at this pace 100% in ${pace > 0 ? ((100 - p1) / pace).toFixed(0) + ' h' : 'never'}`) }
for (const { t, isChild, isCoord } of lines.sort((a, b) => b.t.inp - a.t.inp)) {
  if (isCoord) {
    console.log(`COORDINATOR ${M(t.inp)} (${Math.round(t.inp / (T.inp || 1) * 100)}% of all) ${t.steps} steps, avg ${Math.round(t.inp / Math.max(1, t.steps) / 1000)}k, peak ${Math.round(t.peak / 1000)}k | restart floor after last compaction ${t.lastFloor ? Math.round(t.lastFloor[1] / 1000) + 'k at ' + hm(t.lastFloor[0]) : 'none'} (fresh thread ~20k)`)
    console.log('  ROUNDS (start local, steps, input, trigger): ' + (t.rounds.map(r => `${r.at} ${r.steps}st ${M(r.tok)} "${r.why.slice(0, 38)}"`).join(' | ') || 'none'))
    const full = t.rounds.filter(r => r.steps > 8 && /^ACP wake/.test(r.why)).length; { const ow = t.rounds.filter(r => !/^ACP wake/.test(r.why)); if (ow.length) console.log(`  OWNER/NOTE TURNS in the main chat (not wake rounds): ${ow.length}, ${ow.reduce((a, r) => a + r.steps, 0)} steps, ${M(ow.reduce((a, r) => a + r.tok, 0))}`) } if (full >= 3) ALARMS.push(`ALARM-TOKENS coordinator ran ${full} full rounds in ${MIN} min`); if (t.lastFloor && t.lastFloor[1] > 60000) ALARMS.push(`ALARM-TOKENS coordinator restart floor ${Math.round(t.lastFloor[1] / 1000)}k (a fresh thread starts near 20k)`); { const rr5 = Object.entries(t.reads).filter(([, c]) => c >= 5); if (rr5.length) { ALARMS.push('ALARM-TOKENS the coordinator re-reads files 5 or more times'); DETAIL.push('  coordinator 5+ re-reads: ' + rr5.map(([f, c]) => f + ' x' + c).join(', ')) } } { const wk = t.rounds.filter(r => /^ACP wake/.test(r.why)).length; console.log(`  wake rounds ${wk}: full(>8 steps) ${full}, quiet(<=8) ${wk - full}`) }
    console.log('  PURPOSES: ' + Object.entries(t.purp).sort((a, b) => b[1][1] - a[1][1]).map(([k, v]) => `${k} ${v[0]}st ${M(v[1])}`).join(', '))
    const rr = Object.entries(t.reads).filter(([, c]) => c > 2).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([f, c]) => f + ' x' + c).join(', '); if (rr) console.log('  re-reads >2: ' + rr)
  } else if (isChild) {
    if (t.peak > 120000) { OVER.push(t.nick + ' ' + Math.round(t.peak / 1000) + 'k') } { const rr5 = Object.entries(t.reads).filter(([, c]) => c >= 5); if (rr5.length) HRR.push(t.nick + ': ' + rr5.map(([f, c]) => f + ' x' + c).join(', ')) } const rr = Object.entries(t.reads).filter(([, c]) => c > 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, c]) => f + ' x' + c).join(', ')
    console.log(`  helper ${t.nick.padEnd(18)} ${M(t.inp).padStart(6)} ${String(t.steps).padStart(3)} steps | start ${Math.round((t.first || 0) / 1000)}k peak ${Math.round(t.peak / 1000)}k${t.peak > 120000 ? ' OVER-120k' : ''}${rr ? ' | re-reads ' + rr : ''}`)
  } else console.log(`OTHER TOP-LEVEL THREAD ${t.nick} ${M(t.inp)} (${Math.round(t.inp / (T.inp || 1) * 100)}%) ${t.steps} steps, peak ${Math.round(t.peak / 1000)}k  <- not the coordinator; same weekly allowance`)
}
if (OVER.length) { ALARMS.push('ALARM-TOKENS helpers went over the 120k hand-off size'); DETAIL.push('  helpers over 120k: ' + OVER.join(', ')) }
if (HRR.length) { ALARMS.push('ALARM-TOKENS helpers re-read files 5 or more times'); for (const h of HRR) DETAIL.push('  helper 5+ re-reads ' + h) }
if (JSON_OUT) { const co = lines.find(l => l.isCoord)?.t, hs = lines.filter(l => l.isChild).map(l => l.t), others = lines.filter(l => !l.isChild && !l.isCoord).map(l => l.t)
  const wk = weekly.length ? (() => { const [t1, p1, rs] = weekly.at(-1); const f = weekly.find(x => x[0] >= t1 - 2 * 3600e3) || weekly[0]; return { pct: p1, pace: (p1 - f[1]) / Math.max(0.25, (t1 - f[0]) / 3600e3), lasting: (100 - p1) / ((rs * 1000 - t1) / 3600e3) } })() : null
  const maxRe = t => Math.max(0, ...Object.values(t.reads))
  fs.writeFileSync(JSON_OUT, JSON.stringify({ at: NOW, minutes: MIN, totalPerHour: T.inp / hrs, weekly: wk,
    coord: co ? { perHour: co.inp / hrs, share: co.inp / (T.inp || 1), roundSteps: co.rounds.filter(r => /^ACP wake/.test(r.why)).map(r => r.steps), ownerTurns: co.rounds.filter(r => !/^ACP wake/.test(r.why)).map(r => [r.steps, r.tok]), roundOut: co.roundOut, notArmed: co.notArmed, floor: co.lastFloor ? co.lastFloor[1] : null, maxReread: maxRe(co) } : null,
    helpers: { n: hs.length, over120: hs.filter(t => t.peak > 120000).map(t => t.nick), startOver60: hs.filter(t => (t.first || 0) > 60000).map(t => t.nick), maxReread: Math.max(0, ...hs.map(maxRe)) },
    others: others.map(t => ({ nick: t.nick, share: t.inp / (T.inp || 1), wakeMsgs: t.wakeMsgs })) })) }
for (const d of DETAIL) console.log(d)
for (const a of ALARMS) console.log(a.replace(/\d+(\.\d+)?( ?(pts\/h|k|min))?/g, 'N'))
