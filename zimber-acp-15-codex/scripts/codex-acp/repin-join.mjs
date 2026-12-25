#!/usr/bin/env node
// repin-join (acp.53): after a merge of two rounds, takes anew every stored file id that the merge made out of date.
//   node scripts/codex-acp/repin-join.mjs LABEL [--write-conflicts] [--generated] [--dry] [--ref=REV ...]
// Run it in the root of the joined tree, after the merge and before anything that is generated from the files is built again.
// A stored id is a quoted git blob id (40 or 12 characters) that a pinned file had on HEAD, on MERGE_HEAD, on a side of one of the
// last 12 joins of this branch (an earlier join may have left an id of a version between two joins) or on a --ref.
// It becomes the id the file has now, with the note "LABEL, Was OLD". Ids in comment lines and in comments stay, and so does an id that
// records history (see recordsHistory): it is named, "history, left: FILE:LINE OLD (PINNED FILE)".
//   --write-conflicts  first takes OUR side of every conflict in every unmerged file but .json files: look at the list of
//                      unmerged files before, a conflict that is not about an id is decided the same way
//   --generated        also renews the ids of the generated files; without it they are only named ("LEFT generated")
//   --dry              prints what a run would print and writes nothing
//   --left=REF         only names what is left behind: a stored value that a change since REF replaced in one file and that still stands
//                      in another. Every run ends with these lines, and so do stored-copies.mjs and the start of landing-carry.mjs.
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

/** Pure: the value at `at` of lines[n] records history and is never renewed. Four signs, each about this one value, because a line may hold a live pin beside it:
 * its own constant or key is called BEFORE or AFTER; a comment right behind it, or the line above, OPENS with "history" (five live pins of 3D stand
 * under "... and its history line"); a `live:` value on the same line says which one follows the file; it stands in a list headed "before and after".
 * Why: measured, six ids were renewed at each join and put back by hand. */
export function recordsHistory(lines, n, at) {
  const bare = (text) => text.replace(/\/\*.*?\*\//g, ''), above = (k) => lines[k] ?? ''
  const before = bare(lines[n].slice(0, at)), code = bare(lines[n]).split(/(?:^|\s)\/\/ /)[0]
  if (/\b\w*(?:BEFORE|AFTER)\w*\s*(?:(?::[^=]*)?=(?!=)[^=]*|:[^:=]*)$/.test(before)) return true
  if (/^(['"`])\w+\1[\s,;)\]}]*\/[/*]+\s*history\b/i.test(lines[n].slice(at)) || /^\s*(?:\/\/|\/?\*+)\s*history\b/i.test(above(n - 1))) return true
  if (/\blive:\s*(['"`])[0-9a-f]{12}/.test(code) && !/\blive:\s*$/.test(before)) return true
  let head = n - 1
  while (/^\s*(['"`])[0-9a-f]{12,40}\1,?\s*$/.test(above(head))) head--
  return !before.trim() && /^\s*(?:\/\/|\/?\*+).*\bbefore and after\b/i.test(above(head))
}
// The stored values of a line, without those in a comment ("Was OLD") and in a constant that says it keeps an old one.
const KEEPS = /\b\w*(?:BEFORE|OLD|WAS|PREV|FORMER)\w*\s*[:=]/
const live = (line) => (/^\s*(\/\/|\*|\/\*)/.test(line) || KEEPS.test(line) ? [] :
  [...line.split(/\/\*|(?:^|\s)\/\/ /)[0].matchAll(/(['"`])((?=\w*[a-f])(?=\w*\d)[0-9a-f]{12,64})\1/g)].map((m) => m[2]))
/** Pure: old -> new, for each place of a -U0 diff that swaps as many stored values as it takes away. */
export function swapped(diff) {
  const out = new Map()
  for (const part of diff.split(/^@@ .*$/m).slice(1)) {
    const of = (sign) => part.split('\n').filter((l) => l[0] === sign && !/^(---|\+\+\+) /.test(l)).flatMap((l) => live(l.slice(1)))
    const gone = of('-'), come = of('+')
    if (gone.length === come.length) gone.forEach((id, n) => { if (id !== come[n]) out.set(id, come[n]) })
  }
  return out
}
/** Where a value that a change since `base` replaced still stands (the files as they lie on the disk): "LEFT file:line OLD -> NEW".
 * Why: measured, two hashes were renewed in one test and not in another that held them too, and a landing's test run found it an hour in. */
export function leftBehind({ cwd = process.cwd(), base }) {
  const run = (args, input) => execFileSync('git', args, { cwd, input, maxBuffer: 1e9, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }).toString()
  const paths = ['src', 'test', 'knowledge'], moved = swapped(run(['diff', '-U0', '--no-color', '--no-ext-diff', '-G[0-9a-f]{12}', base, '--', ...paths]))
  if (!moved.size) return []
  let found = ''
  try { found = run(['grep', '-nFI', '-f', '-', '--', ...paths], [...moved.keys()].join('\n') + '\n') } catch (e) { if (e.status !== 1) throw e } // 1: it stands nowhere
  const texts = new Map(), linesOf = (p) => texts.get(p) ?? texts.set(p, readFileSync(resolve(cwd, p), 'utf8').split('\n')).get(p)
  // file ids only: a constant named AFTER with a hash of another kind may be the live one
  const record = (m, id) => (id.length === 12 || id.length === 40) && recordsHistory(linesOf(m[1]), m[2] - 1, m[3].indexOf(id) - 1)
  return found.split('\n').flatMap((row) => {
    const m = /^([^:]+):(\d+):(.*)$/.exec(row)
    return m ? live(m[3]).filter((id) => moved.has(id) && !record(m, id)).map((id) => `LEFT ${m[1]}:${m[2]} ${id.slice(0, 12)} -> ${moved.get(id).slice(0, 12)}`) : []
  })
}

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
  const sides = git('rev-list', '--merges', '--first-parent', '-n', '12', '--parents', 'HEAD').split(/\s+/).filter(Boolean)
  all.push(...refs, ...sides)
  const pinned = new RegExp(set.pinned), old = new Map()
  for (const ref of new Set(all)) for (const line of git('ls-tree', '-r', ref).split('\n')) {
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

  const out = [], name = (p) => p.split('/').pop()
  for (const file of [...others, ...first, ...gates]) {
    const text = read(file), moved = new Set(), left = new Set()
    const lines = text.split('\n'), next = lines.map((line, n) => SKIP.test(line) ? line : line.replace(ID, (whole, quote, id, offset) => {
      const before = line.slice(0, offset)
      if (before.lastIndexOf('/*') > before.lastIndexOf('*/') || /\/\/ /.test(before)) return whole
      const path = old.get(id.slice(0, 12))
      if (!path) return whole
      const now = idNow(path)
      if (!now || now.startsWith(id)) return whole
      if (recordsHistory(lines, n, offset)) { out.push(`history, left: ${name(file)}:${n + 1} ${id.slice(0, 12)} (${name(path)})`); return whole }
      if (isGenerated(path) && !generated) { left.add(path); return whole }
      moved.add(path)
      return `${quote}${now.slice(0, id.length)}${quote} /* ${label}, Was ${id.slice(0, 12)} */`
    })).join('\n')
    if (next !== text) write(file, next)
    if (moved.size || left.size) out.push([name(file), '<-', [...moved].map(name).join(' '), left.size ? 'LEFT generated' : ''].join(' '))
  }
  if (!dry) out.push(...leftBehind({ cwd, base: 'HEAD' }))
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), label = args.find((a) => !a.startsWith('--')), has = (f) => args.includes(f)
  const unknown = args.filter((a) => a.startsWith('--') && !['--write-conflicts', '--generated', '--dry'].includes(a) && !a.startsWith('--ref=') && !/^--left=./.test(a))
  const since = args.find((a) => a.startsWith('--left='))?.slice(7)
  if (since && args.length === 1) for (const line of leftBehind({ base: since })) console.log(line)
  else if (!label || since || unknown.length) {
    console.error('usage: node scripts/codex-acp/repin-join.mjs LABEL [--write-conflicts] [--generated] [--dry] [--ref=REV ...] | --left=REF')
    process.exitCode = 2
  } else {
    const lines = repin({ label, writeConflicts: has('--write-conflicts'), generated: has('--generated'), dry: has('--dry'),
      refs: args.filter((a) => a.startsWith('--ref=')).map((a) => a.slice(6)) })
    for (const line of lines) console.log(line)
  }
}
