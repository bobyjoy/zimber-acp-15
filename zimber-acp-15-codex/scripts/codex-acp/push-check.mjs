#!/usr/bin/env node
// Looks through every file version a push would send and says whether a secret or a file too big for GitHub is in it.
//   node scripts/codex-acp/push-check.mjs --from origin/dev --to dev [--env FILE ...]
// It never prints a value: only the name of the setting or of the pattern, the path and the blob id.
// It reads the blobs of the whole range, not the difference of the two ends: a key that was added and removed again is still sent.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const PATTERNS = [
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY/],
  ['Supabase access token', /\bsbp_[a-f0-9]{40}\b/],
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ['Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['Stripe webhook secret', /\bwhsec_[A-Za-z0-9]{24,}/],
  ['OpenRouter key', /\bsk-or-v1-[a-f0-9]{40,}/],
  // your own providers: add their key shapes here
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{30,}/],
  ['OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9]{40,}/],
  ['GitHub token', /\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}/],
  ['Google API key', /\bAIza[A-Za-z0-9_-]{35}\b/],
  ['AWS access key', /\bAKIA[A-Z0-9]{16}\b/],
  ['service role token', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]*(?:InNlcnZpY2Vfcm9sZS|JzZXJ2aWNlX3JvbGUi|c2VydmljZV9yb2xl)[A-Za-z0-9_-]*\./],
]
const SECRET_NAME = /KEY|SECRET|TOKEN|PASSWORD|PASS\b|PAT\b|CREDENTIAL|DATABASE_URL|_DSN/i

/** The values worth looking for: long enough to be a secret, and not public by their own name (a site key is in every browser). */
export function secretsOf(text, file = '') {
  const out = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    const value = m[2].trim().replace(/^(['"])(.*)\1$/, '$2')
    if (value.length >= 16 && SECRET_NAME.test(m[1]) && !/^NEXT_PUBLIC_|SITE_KEY|PUBLISHABLE|ANON_KEY/.test(m[1]) && !/^https?:\/\/[^:@]*$/.test(value)) out.push([m[1], value])
  }
  if (!out.length && file && !/=/.test(text) && text.trim().length >= 16 && !/\s/.test(text.trim())) out.push([file.split(/[\\/]/).pop(), text.trim()])
  return out
}

export function hitsOf(text, secrets) {
  const hits = PATTERNS.filter(([, re]) => re.test(text)).map(([n]) => n)
  for (const [name, value] of secrets) if (text.includes(value)) hits.push(`value of ${name}`)
  return hits
}

export async function main(argv) {
  const all = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []))
  const from = all('--from')[0], to = all('--to')[0] ?? 'dev'
  if (!from) { console.error('use: push-check.mjs --from origin/dev --to dev [--env FILE ...]'); return 2 }
  const git = (args, input) => execFileSync('git', args, { encoding: 'utf8', input, maxBuffer: 1 << 30, windowsHide: true })
  const secrets = all('--env').flatMap((f) => { if (!existsSync(f)) { console.log(`not found: ${f}`); return [] } return secretsOf(readFileSync(f, 'utf8'), f) })
  const names = new Map()
  for (const l of git(['rev-list', '--objects', `${from}..${to}`]).split('\n')) { const i = l.indexOf(' '); if (i > 0) names.set(l.slice(0, i), l.slice(i + 1)) }
  const blobs = git(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], [...names.keys()].join('\n') + '\n').split('\n')
    .map((l) => l.split(' ')).filter((p) => p[1] === 'blob').map(([id, , size]) => ({ id, size: +size }))
  const tooBig = blobs.filter((b) => b.size > 100 * 1024 * 1024), skipped = blobs.filter((b) => b.size > 8 * 1024 * 1024)
  const read = blobs.filter((b) => b.size <= 8 * 1024 * 1024 && b.size > 0)
  if (!names.size) { console.log(`nothing between ${from} and ${to}\nresult ok`); return 0 }
  const found = []
  const child = spawn('git', ['cat-file', '--batch'], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  child.stdin.on('error', () => {}); child.stdin.end(read.map((b) => b.id).join('\n') + '\n')
  let buf = Buffer.alloc(0), need = null, done = 0
  for await (const chunk of child.stdout) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    for (;;) {
      if (!need) { const nl = buf.indexOf(10); if (nl < 0) break; const [id, , size] = buf.toString('latin1', 0, nl).split(' '); need = { id, size: +size }; buf = buf.subarray(nl + 1) }
      if (buf.length < need.size + 1) break
      const hits = hitsOf(buf.toString('latin1', 0, need.size), secrets)
      if (hits.length) found.push({ ...need, path: names.get(need.id), hits })
      buf = buf.subarray(need.size + 1); need = null; done++
    }
  }
  console.log(`file versions read ${done} of ${read.length}; settings looked for ${secrets.length}, patterns ${PATTERNS.length}; not read (over 8 MB) ${skipped.length}`)
  for (const b of skipped) console.log(`NOT READ ${(b.size / 1048576).toFixed(0)} MB ${names.get(b.id)}`)
  for (const b of tooBig) console.log(`TOO BIG FOR GITHUB ${names.get(b.id)}`)
  for (const f of found) console.log(`FOUND ${f.hits.join(', ')} | ${f.path} | ${f.id.slice(0, 12)}`)
  const ok = done === read.length && !tooBig.length && !found.length
  console.log(ok ? 'result ok' : 'result STOP: look at each line before a push')
  return ok ? 0 : 1
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)))
