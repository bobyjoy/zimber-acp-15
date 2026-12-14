#!/usr/bin/env node
// scripts/framework/outline.mjs — a file's outline with line ranges (phase 189, acp.4).
//
// Prints one line per entry, "start-end  level  kind  name", so a big file is read by its outline
// first and then by narrow ranges (read-contract section 10). Kinds: preamble, function, class,
// export (an exported const, let or var that is not a function), heading (markdown), banner
// (a comment rule such as "/* ── name ── */" or "// ── name").
// The level is the indentation column of the entry's first character for code (0 = top level) and
// the # count for markdown. An entry ends the line before the next entry at the same or an outer
// level, the last one at the file's end; lines before the first entry are the preamble. So the
// top-level entries tile the file with no gap, and each nested entry lies inside its parent.
// Node 22 ESM, only node:fs, node:path, node:os and node:process.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';

const USAGE = 'usage: node scripts/framework/outline.mjs FILE | --self-test | --help';

const HELP = `${USAGE}

  FILE          print the outline of FILE (.md and .markdown as markdown, anything else as code):
                one line per entry, "start-end  level  kind  name"
  --self-test   write a code and a markdown fixture to the OS temp dir, assert every entry,
                level and range, delete them

Exit 0 on success, 1 when the self-test fails, 2 on bad arguments or an unreadable FILE.`;

/** Lines as an editor shows them: a final newline does not start a line. */
export function splitLines(text) {
  if (text.length === 0) return [];
  const parts = text.split(/\r?\n/);
  if (parts[parts.length - 1] === '') parts.pop();
  return parts;
}

const ID = '[A-Za-z_$][\\w$]*';
const FUNCTION_DECL = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s*\\*?\\s*(${ID})\\s*[(<]`);
const FUNCTION_DEFAULT = /^export\s+default\s+(?:async\s+)?function\b/;
const CLASS_DECL = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:abstract\\s+)?class\\s+(${ID})`);
const CLASS_DEFAULT = /^export\s+default\s+class\b/;
const BINDING = new RegExp(`^(export\\s+)?(const|let|var)\\s+(${ID})\\s*(?::[^=]+)?=(?!=)\\s*(.*)$`);
const BANNER = /^(?:\/\*+|\/\/+)\s*(?:[─═━]{2,}|-{4,}|={4,})/;
const RULE_CHARS = /[─═━]+|-{4,}|={4,}/g;
const NAME_CAP = 80;

/** A name on one line: rule characters and comment marks gone, spaces collapsed, at most 80 characters. */
function cleanName(s) {
  const t = s.replace(/\*\/\s*$/, '').replace(RULE_CHARS, ' ').replace(/^\s*(?:\/\*+|\/\/+|\*+)/, '')
    .replace(/\s+/g, ' ').trim();
  return t.length > NAME_CAP ? `${t.slice(0, NAME_CAP - 1)}…` : t;
}

/** True when text (starting at an opening parenthesis) closes it and an arrow follows. */
function parenThenArrow(text) {
  let depth = 0;
  let quote = null;
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (quote) {
      if (c === '\\') k++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return /^\s*(?::[^=;{}]*)?=>/.test(text.slice(k + 1));
  }
  return false;
}

/** True when the right-hand side of a binding (with the lines after it) is a function. */
function isFunctionValue(rest, following) {
  if (/^(?:async\s+)?function\b/.test(rest)) return true;
  if (new RegExp(`^(?:async\\s+)?${ID}\\s*=>`).test(rest)) return true;
  const m = rest.match(/^(?:async\s+)?(?:<[^>]*>\s*)?\(/);
  if (!m) return false;
  return parenThenArrow([rest.slice(m[0].length - 1), ...following].join('\n'));
}

/** Code: the raw entries { start, level, kind, name } in line order. */
export function scanCode(lines) {
  const found = [];
  let inBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const level = raw.length - raw.trimStart().length;
    const t = raw.trimStart();
    if (inBlock) {
      if (t.includes('*/')) inBlock = false;
      continue;
    }
    if (BANNER.test(t)) {
      let name = cleanName(t);
      const next = lines[i + 1] ?? '';
      if (!name && /^\s*(?:\*(?!\/)|\/\/)/.test(next) && !BANNER.test(next.trimStart())) name = cleanName(next);
      if (name) found.push({ start: i + 1, level, kind: 'banner', name });
    }
    if (t.startsWith('/*')) {
      if (!t.slice(2).includes('*/')) inBlock = true;
      continue;
    }
    if (t.startsWith('//')) continue;
    let m = t.match(FUNCTION_DECL);
    if (m) { found.push({ start: i + 1, level, kind: 'function', name: m[1] }); continue; }
    if (FUNCTION_DEFAULT.test(t)) { found.push({ start: i + 1, level, kind: 'function', name: 'default' }); continue; }
    m = t.match(CLASS_DECL);
    if (m) { found.push({ start: i + 1, level, kind: 'class', name: m[1] }); continue; }
    if (CLASS_DEFAULT.test(t)) { found.push({ start: i + 1, level, kind: 'class', name: 'default' }); continue; }
    m = t.match(BINDING);
    if (m) {
      if (isFunctionValue(m[4].trim(), lines.slice(i + 1, i + 21))) found.push({ start: i + 1, level, kind: 'function', name: m[3] });
      else if (m[1]) found.push({ start: i + 1, level, kind: 'export', name: m[3] });
    }
  }
  return found;
}

/** Markdown: the headings outside the frontmatter and the fenced blocks. */
export function scanMarkdown(lines) {
  const found = [];
  let i = 0;
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    if (close > 0) i = close + 1;
  }
  let fence = null;
  for (; i < lines.length; i++) {
    const l = lines[i];
    const f = l.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && l.trim() === f[1]) fence = null;
      continue;
    }
    if (f) { fence = f[1]; continue; }
    const h = l.match(/^(#{1,6})(?:\s+(.*?))?\s*$/);
    if (h) {
      const name = (h[2] ?? '').replace(/\s+#+$/, '').replace(/^#+$/, '').replace(/\s+/g, ' ').trim();
      found.push({ start: i + 1, level: h[1].length, kind: 'heading', name: name || '-' });
    }
  }
  return found;
}

/** Closes the raw entries into ranges and adds the preamble. */
export function closeRanges(found, lineCount) {
  if (lineCount === 0) return [];
  const entries = [];
  const firstStart = found.length > 0 ? found[0].start : lineCount + 1;
  if (firstStart > 1) entries.push({ start: 1, end: firstStart - 1, level: 0, kind: 'preamble', name: '-' });
  const open = [];
  for (const f of found) {
    while (open.length > 0 && open[open.length - 1].level >= f.level) open.pop().end = f.start - 1;
    const e = { start: f.start, end: lineCount, level: f.level, kind: f.kind, name: f.name };
    entries.push(e);
    open.push(e);
  }
  return entries;
}

export function isMarkdownPath(filePath) {
  return /\.(md|markdown)$/i.test(filePath);
}

/** The outline of a text: entries in line order. */
export function outline(text, { markdown = false } = {}) {
  const lines = splitLines(text);
  const found = markdown ? scanMarkdown(lines) : scanCode(lines);
  return closeRanges(found, lines.length);
}

export function formatEntry(e) {
  return `${e.start}-${e.end}  ${e.level}  ${e.kind}  ${e.name}`;
}

/**
 * The shape the outline promises: the outermost entries tile 1..lineCount with no gap, and any two
 * entries are disjoint or nested (no partial overlap). Returns { outer, gaps, partial }.
 */
export function shape(entries, lineCount) {
  const sorted = [...entries].sort((a, b) => a.start - b.start || b.end - a.end);
  let partial = 0;
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      if (b.start > a.end) continue;
      if (b.end > a.end) partial++;
    }
  }
  const outer = sorted.filter((e) => !sorted.some((o) => o !== e && o.start <= e.start && o.end >= e.end));
  let gaps = 0;
  let next = 1;
  for (const e of outer) {
    if (e.start !== next) gaps++;
    next = e.end + 1;
  }
  if (lineCount > 0 && next !== lineCount + 1) gaps++;
  return { outer: outer.length, gaps, partial };
}

/**
 * The CLI. Returns the exit code; writes through out/err so the self-test can run it.
 * root resolves a relative FILE.
 */
export function main(argv, { root = process.cwd(), out = console.log, err = console.error } = {}) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { out(HELP); return 0; }
  if (argv.length === 1 && argv[0] === '--self-test') return selfTest(out, err);
  if (argv.length !== 1 || argv[0].startsWith('-')) {
    err(argv.length === 0 ? 'outline: no FILE' : `outline: bad arguments ${argv.join(' ')}`);
    err(USAGE);
    return 2;
  }
  const abs = path.resolve(root, argv[0]);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    err(`outline: no such file ${argv[0]}`);
    err(USAGE);
    return 2;
  }
  const text = fs.readFileSync(abs, 'utf8');
  for (const e of outline(text, { markdown: isMarkdownPath(abs) })) out(formatEntry(e));
  return 0;
}

const JS_FIXTURE = [
  '// a fixture: three lines of preamble',
  "import fs from 'node:fs'",
  '',
  'export const LIMIT = 3',
  '',
  '/* ── helpers ── */',
  'function outer(a) {',
  '  const inner = (b) => b + 1',
  '  function deeper() {',
  '    return 2',
  '  }',
  '  return inner(a) + deeper()',
  '}',
  '',
  '/* ═══════════════',
  ' * THE CLASS SECTION',
  ' * function notAnEntry() {}',
  ' */',
  'export class Box {',
  '  constructor() {}',
  '}',
  '// function alsoNotAnEntry() {}',
  'export async function load(',
  '  file,',
  ') {',
  '  // ── step two',
  '  const parse = async (',
  '    text,',
  '  ) => text',
  "  const label = 'function inString() {}'",
  '  return parse(file) + label',
  '}',
  'const round = (n) => Math.round(n)',
  'let counter = 0',
  'const sum = (a) + counter',
  'export let state = { a: 1 }',
].join('\n') + '\n';

const JS_WANT = [
  '1-3  0  preamble  -',
  '4-5  0  export  LIMIT',
  '6-6  0  banner  helpers',
  '7-14  0  function  outer',
  '8-8  2  function  inner',
  '9-14  2  function  deeper',
  '15-18  0  banner  THE CLASS SECTION',
  '19-22  0  class  Box',
  '23-32  0  function  load',
  '26-26  2  banner  step two',
  '27-32  2  function  parse',
  '33-35  0  function  round',
  '36-36  0  export  state',
];

const MD_FIXTURE = [
  '---',
  'title: fixture',
  '# a yaml comment, not a heading',
  '---',
  '',
  '# Title',
  'intro',
  '## Part A',
  'text',
  '```',
  '# a code line, not a heading',
  '```',
  '### Detail',
  'more',
  '## Part B ##',
  'end',
].join('\n') + '\n';

const MD_WANT = [
  '1-5  0  preamble  -',
  '6-16  1  heading  Title',
  '8-14  2  heading  Part A',
  '13-14  3  heading  Detail',
  '15-16  2  heading  Part B',
];

function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outline-'));
  const failures = [];
  const expect = (label, cond, detail = '') => {
    if (cond) out(`pass ${label}`);
    else { failures.push(label); err(`FAIL ${label} ${detail}`); }
  };
  const run = (argv) => {
    const got = [];
    const code = main(argv, { root: tmp, out: (s) => got.push(s), err: (s) => got.push(s) });
    return { code, got };
  };
  const expectOutline = (label, file, want, lineCount) => {
    const r = run([file]);
    expect(`${label} exits 0`, r.code === 0, `exit ${r.code}`);
    for (let i = 0; i < Math.max(want.length, r.got.length); i++) {
      expect(`${label} entry ${i + 1} "${want[i] ?? '(none)'}"`, r.got[i] === want[i], `got "${r.got[i] ?? '(none)'}"`);
    }
    const entries = r.got.map((l) => {
      const [range, level, kind] = l.split('  ');
      const [start, end] = range.split('-').map(Number);
      return { start, end, level: Number(level), kind };
    });
    const s = shape(entries, lineCount);
    expect(`${label} outer entries tile 1-${lineCount}, 0 gaps`, s.gaps === 0 && s.outer > 0, JSON.stringify(s));
    expect(`${label} 0 partial overlaps`, s.partial === 0, JSON.stringify(s));
  };
  try {
    fs.writeFileSync(path.join(tmp, 'fixture.mjs'), JS_FIXTURE);
    fs.writeFileSync(path.join(tmp, 'crlf.mjs'), JS_FIXTURE.replace(/\n/g, '\r\n'));
    fs.writeFileSync(path.join(tmp, 'fixture.md'), MD_FIXTURE);
    fs.writeFileSync(path.join(tmp, 'empty.mjs'), '');
    expectOutline('code', 'fixture.mjs', JS_WANT, 36);
    expectOutline('code CRLF', 'crlf.mjs', JS_WANT, 36);
    expectOutline('markdown', 'fixture.md', MD_WANT, 16);

    let r = run(['empty.mjs']);
    expect('an empty file exits 0 with no entries', r.code === 0 && r.got.length === 0, r.got.join('|'));
    r = run([]);
    expect('no FILE exits 2 with the usage line', r.code === 2 && r.got.some((l) => l.startsWith('usage:')), r.got.join('|'));
    r = run(['--bogus']);
    expect('a bad argument exits 2', r.code === 2, r.got.join('|'));
    r = run(['missing.mjs']);
    expect('a missing FILE exits 2', r.code === 2 && r.got[0] === 'outline: no such file missing.mjs', r.got.join('|'));
    r = run(['fixture.mjs', 'fixture.md']);
    expect('two FILEs exit 2', r.code === 2, r.got.join('|'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  expect('fixtures deleted', !fs.existsSync(tmp));
  out(failures.length === 0 ? 'self-test: all passed' : `self-test: ${failures.length} failed`);
  return failures.length === 0 ? 0 : 1;
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = import.meta.filename ?? '';
if (invoked && (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self)) {
  process.exitCode = main(process.argv.slice(2));
}
