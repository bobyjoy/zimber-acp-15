#!/usr/bin/env node
// repin-join (acp.53): after a merge of two rounds, takes anew every stored file id that the merge made out of date.
//   node scripts/codex-acp/repin-join.mjs LABEL [--write-conflicts] [--generated] [--dry] [--ref=REV ...]
// Run it in the root of the joined tree, after the merge and before anything that is generated from the files is built again.
// A stored id is a quoted git blob id (40 or 12 characters) that a pinned file had on HEAD, on MERGE_HEAD or on a --ref.
// It becomes the id the file has now, with the note "LABEL, Was OLD". Ids in comment lines and in comments stay.
//   --write-conflicts  first takes OUR side of every conflict in every unmerged file but .json files: look at the list of
//                      unmerged files before, a conflict that is not about an id is decided the same way
//   --generated        also renews the ids of the generated files; without it they are only named ("LEFT generated")
//   --dry              prints what a run would print and writes nothing
// The project's names stand in .planning/acp-limits.json, "repin" (an example: acp-limits.example.json): pinned (pattern of the paths whose ids are stored), tests
// (pathspecs searched for 40-character ids), first (files taken before the gates), gateDir, firstInGates (pattern of the files
// of gateDir taken first), gates (pattern of the gate files, taken last), generated (parts of their paths). The order matters:
// a later file may hold the id of an earlier one. first, gateDir, firstInGates, gates and generated may be left out.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const CONFLICT = /^<<<<<<< [^\n]*\n([\s\S]*?)^=======\n[\s\S]*?^>>>>>>> [^\n]*\n/gm
const ID = /(['"`])([0-9a-f]{40}|[0-9a-f]{12})\1/g
// a comment line, a replay line (.replace(...)) and a line that computes the id itself are left alone
const SKIP = /^\s*(\/\/|\*|\.replace\()|gitBlobId\(live/

export function repin({ cwd = process.cwd(), label, writeConflicts = false, generated = false, refs = [], dry = false }) {
  const at = (p) => resolve(cwd, p)
  const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 1e9 }).toString()
  const set = JSON.parse(readFileSync(at('.planning/acp-limits.json'), 'utf8')).repin
  if (!set) throw new Error('repin-join: no "repin" setting in .planning/acp-limits.json')
  // what this run changed; a --dry run reads it back instead of the disk, so it counts like a real run
  const changed = new Map()
  const read = (p) => changed.get(p) ?? readFileSync(at(p), 'utf8')
  const write = (p, text) => { changed.set(p, text); if (!dry) writeFileSync(at(p), text) }

  const all = ['HEAD']
  if (existsSync(at(git('rev-parse', '--git-path', 'MERGE_HEAD').trim()))) all.push('MERGE_HEAD')
  all.push(...refs)
  const pinned = new RegExp(set.pinned), old = new Map()
  for (const ref of all) for (const line of git('ls-tree', '-r', ref).split('\n')) {
    const m = /^\d+ blob (\w+)\t(.*)/.exec(line)
    if (m && pinned.test(m[2])) old.set(m[1].slice(0, 12), m[2])
  }

  if (writeConflicts) for (const file of git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)) {
    if (file.endsWith('.json')) continue
    const text = read(file).replace(CONFLICT, (_, ours) => ours)
    if (/^(<<<<<<<|>>>>>>>)/m.test(text)) throw new Error('left in ' + file)
    write(file, text)
  }

  const idNow = (p) => {
    if (!existsSync(at(p))) return null
    const bytes = Buffer.from(read(p).replace(/\r\n/g, '\n'))
    return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
  }
  const isGenerated = (p) => (set.generated ?? []).some((part) => p.includes(part))
  const inGates = set.gateDir ? readdirSync(at(set.gateDir)) : []
  const first = [...(set.first ?? []), ...inGates.filter((f) => set.firstInGates && new RegExp(set.firstInGates).test(f) && f.endsWith('.ts')).map((f) => set.gateDir + f)]
  const gates = inGates.filter((f) => set.gates && new RegExp(set.gates).test(f)).sort().map((f) => set.gateDir + f)
  let found = ''
  try { found = git('grep', '-lE', '[0-9a-f]{40}', '--', ...set.tests) } catch (e) { if (e.status !== 1) throw e } // 1: none holds one
  const others = found.split('\n').filter((f) => f && !first.includes(f) && !gates.includes(f))

  const out = []
  for (const file of [...others, ...first, ...gates]) {
    const text = read(file), moved = new Set(), left = new Set()
    const next = text.split('\n').map((line) => SKIP.test(line) ? line : line.replace(ID, (whole, quote, id, offset) => {
      const before = line.slice(0, offset)
      if (before.lastIndexOf('/*') > before.lastIndexOf('*/') || /\/\/ /.test(before)) return whole
      const path = old.get(id.slice(0, 12))
      if (!path) return whole
      const now = idNow(path)
      if (!now || now.startsWith(id)) return whole
      if (isGenerated(path) && !generated) { left.add(path); return whole }
      moved.add(path)
      return `${quote}${now.slice(0, id.length)}${quote} /* ${label}, Was ${id.slice(0, 12)} */`
    })).join('\n')
    if (next !== text) write(file, next)
    const name = (p) => p.split('/').pop()
    if (moved.size || left.size) out.push([name(file), '<-', [...moved].map(name).join(' '), left.size ? 'LEFT generated' : ''].join(' '))
  }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), label = args.find((a) => !a.startsWith('--')), has = (f) => args.includes(f)
  const unknown = args.filter((a) => a.startsWith('--') && !['--write-conflicts', '--generated', '--dry'].includes(a) && !a.startsWith('--ref='))
  if (!label || unknown.length) {
    console.error('usage: node scripts/codex-acp/repin-join.mjs LABEL [--write-conflicts] [--generated] [--dry] [--ref=REV ...]')
    process.exitCode = 2
  } else {
    const lines = repin({ label, writeConflicts: has('--write-conflicts'), generated: has('--generated'), dry: has('--dry'),
      refs: args.filter((a) => a.startsWith('--ref=')).map((a) => a.slice(6)) })
    for (const line of lines) console.log(line)
  }
}
