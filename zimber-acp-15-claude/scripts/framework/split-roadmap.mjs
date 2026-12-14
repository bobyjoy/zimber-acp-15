#!/usr/bin/env node
// scripts/framework/split-roadmap.mjs — GSD-ACP roadmap split (phase 189).
//
// Partitions a ROADMAP.md at every H2 into three files:
//   the roadmap INDEX (preamble, milestone one-liners, Current milestone, the Notes bullets),
//   the STREAM roadmap (the H2 sections of the live phases, under a generated frontmatter),
//   the MILESTONE file (everything else: long one-liners in full, the moved detail, closed phases).
// Every input line lands in exactly one output; the accounting line proves it, and the
// script exits 1 when it does not sum. --dry-run writes nothing.
// Node 22 ESM, only node:fs, node:path and node:process. Not a git hook.
// Contract: .claude/get-shit-done/references/read-contract.md section 2.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/**
 * A milestone one-liner: a top-level bullet whose bold title is not "vN.N Phase N".
 * The plan's /^\- \S+ \*\*v\d+(\.\d+)? [^P]/ misses the two un-versioned milestone rows
 * ("**Codex parallel-track**", "**Maintenance**") and would also drop a future milestone whose
 * name starts with P; this form keeps the plan's exclusion ("**v8.2 Phase 142") and nothing more.
 */
export const MILESTONE_ONE_LINER = /^- \S+ \*\*(?!v\d+(?:\.\d+)? Phase\b)/;
export const PHASE_HEADING = /PHASES?\s+(\d+(?:\.\d+)?)/;
export const TRUNCATION_SUFFIX = ' … (full text: milestone file)';
export const DEFAULT_MAX_LINE = 240;

const USAGE =
  'usage: node scripts/framework/split-roadmap.mjs --in FILE --live 185,186,... ' +
  '[--index OUT --stream OUT --milestone OUT] [--dry-run] [--max-line 240] [--force] ' +
  '[--workstream ID] [--branch NAME]';

const HELP = `${USAGE}

  --in FILE          the roadmap to split (read whole before anything is written)
  --live LIST        comma-separated live phase numbers; an H2 whose heading matches
                     /PHASES?\\s+(\\d+(\\.\\d+)?)/ with a listed number goes to the stream file
  --index OUT        the roadmap index (may be the --in path itself)
  --stream OUT       the stream roadmap, e.g. .planning/workstreams/dev/ROADMAP.md
  --milestone OUT    the milestone file, e.g. .planning/milestones/<name>-ROADMAP.md
  --dry-run          print the table and the accounting, write nothing
                     (the three OUT paths are then optional)
  --max-line N       a milestone one-liner longer than N characters goes whole to the
                     milestone file and the index gets a copy cut to N ending
                     "${TRUNCATION_SUFFIX}" (default ${DEFAULT_MAX_LINE})
  --force            overwrite an existing --stream or --milestone file (the index may
                     always be overwritten, it is normally the input)
  --workstream ID    the stream frontmatter's workstream (default: the directory above
                     --stream when it sits under workstreams/, else the branch)
  --branch NAME      the stream frontmatter's branch (default: read from .git/HEAD)
  An OUT of /dev/null or nul is discarded.

Routing: the preamble, "## Current milestone" and the "## Milestones" one-liners go to
the index; the rest of "## Milestones" to the milestone file under "## Detail moved from
the index"; "## Notes" top-level bullets to the index, the rest to the milestone file
under "## From the Notes section"; a live PHASE section to the stream file; every other
section to the milestone file. Blank and indented lines follow the line before them.
Exit 0 when the accounting sums, 1 when it does not, 2 on bad arguments or I/O refusal.`;

const cp = (s) => [...s].length;
const cut = (s, n) => [...s].slice(0, n).join('');
const toPosix = (p) => p.split(path.sep).join('/');
const isDiscard = (p) => p === '/dev/null' || p.toLowerCase() === 'nul';

function normNum(s) {
  const [i, f] = String(s).trim().split('.');
  const int = String(Number(i));
  return f === undefined ? int : `${int}.${f}`;
}

function parseArgs(argv) {
  const o = { dryRun: false, force: false, maxLine: DEFAULT_MAX_LINE };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--in') o.in = next();
    else if (a === '--live') o.live = next();
    else if (a === '--index') o.index = next();
    else if (a === '--stream') o.stream = next();
    else if (a === '--milestone') o.milestone = next();
    else if (a === '--workstream') o.workstream = next();
    else if (a === '--branch') o.branch = next();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--force') o.force = true;
    else if (a === '--max-line') {
      const v = next();
      if (!/^\d+$/.test(v)) throw new Error('--max-line must be an integer');
      o.maxLine = Number(v);
    } else throw new Error(`unknown argument ${a}`);
  }
  if (o.help) return o;
  if (!o.in) throw new Error('--in is required');
  if (!o.live) throw new Error('--live is required');
  const live = o.live.split(',').map((s) => s.trim()).filter(Boolean);
  if (live.length === 0 || live.some((s) => !/^\d+(\.\d+)?$/.test(s))) {
    throw new Error('--live takes comma-separated phase numbers, e.g. 185,186,188.1');
  }
  o.liveSet = new Set(live.map(normNum));
  o.liveList = live;
  if (o.maxLine < cp(TRUNCATION_SUFFIX) + 20) throw new Error(`--max-line must be at least ${cp(TRUNCATION_SUFFIX) + 20}`);
  if (!o.dryRun) {
    for (const k of ['index', 'stream', 'milestone']) if (!o[k]) throw new Error(`--${k} is required unless --dry-run`);
    const real = ['index', 'stream', 'milestone'].map((k) => o[k]).filter((p) => !isDiscard(p)).map((p) => path.resolve(p));
    if (new Set(real).size !== real.length) throw new Error('--index, --stream and --milestone must be different paths');
  }
  return o;
}

/** The branch from .git/HEAD (a worktree's .git file is followed); null when detached or absent. */
export function readBranch(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    const dotgit = path.join(dir, '.git');
    if (fs.existsSync(dotgit)) {
      let gitdir = dotgit;
      if (fs.statSync(dotgit).isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotgit, 'utf8'));
        if (!m) return null;
        gitdir = path.resolve(dir, m[1].trim());
      }
      const head = path.join(gitdir, 'HEAD');
      if (!fs.existsSync(head)) return null;
      const m = /^ref: refs\/heads\/(.+)$/m.exec(fs.readFileSync(head, 'utf8'));
      return m ? m[1].trim() : null;
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * The split itself, pure: text in, three outputs and the accounting out.
 * Returns { eol, inputCount, sections, dest, out: { index, stream, milestone }, generated, truncated }.
 */
export function splitRoadmap(text, { liveSet, maxLine = DEFAULT_MAX_LINE, frontmatter = {}, inPath = '' }) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  const n = lines.length;
  const dest = new Array(n).fill(null); // 'index' | 'stream' | 'milestone'

  // Partition at every "## " line outside a code fence.
  const sections = [{ heading: '(preamble)', start: 0, kind: 'preamble' }];
  let fence = false;
  for (let i = 0; i < n; i++) {
    if (/^(```|~~~)/.test(lines[i])) fence = !fence;
    if (!fence && /^## /.test(lines[i])) sections.push({ heading: lines[i], start: i });
  }
  if (sections.length > 1 && sections[1].start === 0) sections.shift();
  sections.forEach((s, k) => { s.end = k + 1 < sections.length ? sections[k + 1].start : n; });

  const groups = { oneliners: [], detail: [], notes: [] }; // milestone-file groups, input line numbers
  const indexItems = []; // { line } from input or { text } generated, in input order
  const streamLines = [];
  const phaseLines = []; // non-live sections to the milestone file, in input order
  const truncated = [];

  for (const s of sections) {
    const h = s.heading;
    if (s.kind !== 'preamble') {
      if (/^## Milestones\s*$/.test(h)) s.kind = 'milestones';
      else if (/^## Current milestone\b/.test(h)) s.kind = 'current';
      else if (/^## Notes\s*$/.test(h)) s.kind = 'notes';
      else {
        const m = PHASE_HEADING.exec(h);
        s.phase = m ? normNum(m[1]) : null;
        s.kind = m && liveSet.has(s.phase) ? 'stream' : 'milestone';
      }
    }
    s.counts = { index: 0, stream: 0, milestone: 0 };
    let prev = null; // the previous line's route inside this section
    for (let i = s.start; i < s.end; i++) {
      const line = lines[i];
      let route;
      if (s.kind === 'preamble' || s.kind === 'current') route = 'index';
      else if (s.kind === 'stream') route = 'stream';
      else if (s.kind === 'milestone') route = 'phase';
      else if (i === s.start) route = 'index';
      else if (line.trim() === '') route = prev === 'oneliner-full' ? 'index' : prev; // the cut copy is in the index
      else if (/^\s/.test(line)) route = prev; // a continuation stays with its bullet
      else if (s.kind === 'milestones' && MILESTONE_ONE_LINER.test(line)) route = cp(line) > maxLine ? 'oneliner-full' : 'index';
      else if (s.kind === 'notes' && line.startsWith('- ')) route = 'index';
      else route = s.kind === 'milestones' ? 'detail' : 'notes';
      prev = route;

      if (route === 'index') { dest[i] = 'index'; indexItems.push({ line: i }); }
      else if (route === 'stream') { dest[i] = 'stream'; streamLines.push(i); }
      else if (route === 'phase') { dest[i] = 'milestone'; phaseLines.push(i); }
      else if (route === 'oneliner-full') {
        dest[i] = 'milestone';
        groups.oneliners.push(i);
        if (MILESTONE_ONE_LINER.test(line)) {
          const copy = cut(line, maxLine - cp(TRUNCATION_SUFFIX)).trimEnd() + TRUNCATION_SUFFIX;
          indexItems.push({ text: copy });
          truncated.push({ line: i + 1, chars: cp(line) });
        }
      } else { dest[i] = 'milestone'; groups[route].push(i); }
      s.counts[dest[i]]++;
    }
  }

  // The detail heading names the phase range its lines open with.
  const nums = [];
  for (const i of groups.detail) {
    const m = /^(?:- \S+ \*\*v\d+(?:\.\d+)? Phase (\d+(?:\.\d+)?)|\*\*(?:■ PHASE )?(\d+(?:\.\d+)?))/.exec(lines[i]);
    if (m) nums.push(Number(m[1] ?? m[2]));
  }
  const range = nums.length ? ` (phases ${Math.min(...nums)} to ${Math.max(...nums)})` : '';

  const generated = { index: 0, stream: 0, milestone: 0 };
  const out = { index: [], stream: [], milestone: [] };
  const gen = (file, t) => { out[file].push(t); generated[file]++; };
  const put = (file, i) => out[file].push(lines[i]);

  for (const it of indexItems) {
    if (it.text !== undefined) gen('index', it.text);
    else put('index', it.line);
  }
  if (out.index.length && out.index[out.index.length - 1].trim() !== '') gen('index', '');
  gen('index', '## Where the phase entries are');
  gen('index', '');
  gen('index', `- Live phases (${[...liveSet].join(', ')}): \`${frontmatter.streamPath ?? 'the stream roadmap'}\`.`);
  gen('index', `- Closed and parked phases, the long one-liners and the moved detail: \`${frontmatter.milestonePath ?? 'the milestone file'}\`.`);

  gen('stream', '---');
  gen('stream', `workstream: ${frontmatter.workstream ?? '?'}`);
  gen('stream', `branch: ${frontmatter.branch ?? '?'}`);
  gen('stream', `phases: [${frontmatter.phases ?? [...liveSet].join(', ')}]`);
  gen('stream', `archived_from: ${inPath}`);
  gen('stream', '---');
  gen('stream', '');
  for (const i of streamLines) put('stream', i);

  gen('milestone', `# Milestone archive — split from ${inPath} on ${frontmatter.date ?? new Date().toISOString().slice(0, 10)}`);
  gen('milestone', '');
  const block = (title, idxs) => {
    if (!idxs.length) return;
    if (out.milestone.length && out.milestone[out.milestone.length - 1].trim() !== '') gen('milestone', '');
    gen('milestone', title);
    gen('milestone', '');
    for (const i of idxs) put('milestone', i);
  };
  block('## Milestone one-liners (full text)', groups.oneliners);
  block(`## Detail moved from the index${range}`, groups.detail);
  block('## From the Notes section', groups.notes);
  if (phaseLines.length && out.milestone[out.milestone.length - 1].trim() !== '') gen('milestone', '');
  for (const i of phaseLines) put('milestone', i);

  return { eol, inputCount: n, sections, dest, out, generated, truncated };
}

// The discard test runs on the raw argument, before path.resolve: resolved, "nul" becomes
// C:\...\nul (a real file on Windows) and "/dev/null" becomes C:\dev\null (189-04 found both).
function writeOut(p, arr, eol, cwd) {
  if (isDiscard(p)) return;
  const abs = path.resolve(cwd, p);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, arr.join(eol) + eol);
}

export function main(argv, { out = console.log, err = console.error, cwd = process.cwd() } = {}) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    err(`split-roadmap: ${e.message}`);
    err(USAGE);
    return 2;
  }
  if (o.help) { out(HELP); return 0; }
  const inAbs = path.resolve(cwd, o.in);
  if (!fs.existsSync(inAbs)) { err(`split-roadmap: no such file ${o.in}`); return 2; }
  if (!o.dryRun && !o.force) {
    for (const k of ['stream', 'milestone']) {
      if (!isDiscard(o[k]) && fs.existsSync(path.resolve(cwd, o[k]))) {
        err(`split-roadmap: ${o[k]} exists; pass --force to overwrite it`);
        return 2;
      }
    }
  }
  const branch = o.branch ?? readBranch(cwd) ?? '?';
  let workstream = o.workstream;
  if (!workstream && o.stream && !isDiscard(o.stream)) {
    const parts = toPosix(path.normalize(o.stream)).split('/');
    if (parts[parts.length - 3] === 'workstreams') workstream = parts[parts.length - 2];
  }
  workstream ??= branch;
  const text = fs.readFileSync(inAbs, 'utf8');
  const r = splitRoadmap(text, {
    liveSet: o.liveSet,
    maxLine: o.maxLine,
    inPath: toPosix(o.in),
    frontmatter: {
      workstream, branch, phases: o.liveList.join(', '),
      streamPath: o.stream && !isDiscard(o.stream) ? toPosix(o.stream) : undefined,
      milestonePath: o.milestone && !isDiscard(o.milestone) ? toPosix(o.milestone) : undefined,
    },
  });

  for (const s of r.sections) {
    const c = s.counts;
    const used = ['index', 'stream', 'milestone'].filter((k) => c[k] > 0);
    const where = used.length === 1 ? used[0] : used.map((k) => `${k} ${c[k]}`).join(' + ');
    const total = c.index + c.stream + c.milestone;
    out(`${cut(s.heading, 70).padEnd(70)} | ${where.padEnd(24)} | ${total}`);
  }
  for (const t of r.truncated) out(`truncated in the index: line ${t.line} (${t.chars} characters), whole in the milestone file`);
  const a = r.dest.filter((d) => d === 'index').length;
  const b = r.dest.filter((d) => d === 'stream').length;
  const c = r.dest.filter((d) => d === 'milestone').length;
  const unassigned = r.dest.filter((d) => d === null).length;
  const listed = r.out.index.length - r.generated.index + r.out.stream.length - r.generated.stream
    + r.out.milestone.length - r.generated.milestone;
  out(`input ${r.inputCount} = index-from-input ${a} + stream ${b} + milestone ${c} (+ ${r.generated.index} generated index lines)`);
  out(`generated: stream ${r.generated.stream} (frontmatter), milestone ${r.generated.milestone} (title and headings); ` +
    `outputs: index ${r.out.index.length}, stream ${r.out.stream.length}, milestone ${r.out.milestone.length} lines`);
  const sums = a + b + c === r.inputCount && unassigned === 0 && listed === r.inputCount;
  if (!sums) {
    err(`split-roadmap: the accounting does not sum (unassigned ${unassigned}, written from input ${listed})`);
    return 1;
  }
  if (o.dryRun) { out('dry run: nothing written'); return 0; }
  writeOut(o.stream, r.out.stream, r.eol, cwd);
  writeOut(o.milestone, r.out.milestone, r.eol, cwd);
  writeOut(o.index, r.out.index, r.eol, cwd);
  out(`wrote ${[o.index, o.stream, o.milestone].filter((p) => !isDiscard(p)).join(', ')}`);
  return 0;
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = import.meta.filename ?? '';
if (invoked && (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self)) {
  process.exitCode = main(process.argv.slice(2));
}
