#!/usr/bin/env node
// scripts/framework/install-context-guard.mjs - GSD-ACP acp.41, both guards since acp.66: adds (or with --remove, removes) the hooks in
// the user's Claude Code settings, ~/.claude/settings.json, so they work in every project and worktree of this machine. Run by the owner only.
//   context-guard.mjs  after every tool: tells a helper its own size
//   wait-guard.mjs     before every Bash call: refuses a helper's second waiting call in one step
//   node install-context-guard.mjs            add both (one that is there already stays as it is)
//   node install-context-guard.mjs --remove   take both out again
//   node install-context-guard.mjs --status   say which are there; changes nothing
//   --settings FILE                           another settings file
// It merges: one entry for each guard is added, everything else stays. It keeps a backup beside the file, refuses a file that is not
// valid JSON or has another shape, and refuses to install from a linked worktree, whose folder goes away one day.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const say = (t, code) => { (code ? console.error : console.log)(t); process.exit(code); };
const args = process.argv.slice(2);
const at = args.indexOf('--settings');
const settingsPath = at >= 0 ? args[at + 1] : path.join(os.homedir(), '.claude', 'settings.json');
const odd = args.filter((a, i) => !['--remove', '--status', '--settings'].includes(a) && !(at >= 0 && i === at + 1));
if (odd.length || !settingsPath || (args.includes('--remove') && args.includes('--status'))) say('usage: install-context-guard.mjs [--remove | --status] [--settings FILE]', 2);

const here = path.dirname(fileURLToPath(import.meta.url));
const GUARDS = [
  { name: 'context guard', file: 'context-guard.mjs', event: 'PostToolUse', on: 'every tool' },
  { name: 'wait guard', file: 'wait-guard.mjs', event: 'PreToolUse', matcher: 'Bash', on: 'Bash' },
].map((g) => {
  const script = path.join(here, g.file).replace(/\\/g, '/');
  // No shell: with "args" Claude Code starts node itself, which is faster and needs no quoting.
  const entry = { ...(g.matcher && { matcher: g.matcher }), hooks: [{ type: 'command', command: 'node', args: [script], timeout: 10 }] };
  const ours = (h) => [h?.command, ...(Array.isArray(h?.args) ? h.args : [])].some((s) => new RegExp(`[\\\\/]${g.file.replace('.', '\\.')}\\b`).test(String(s)));
  return { ...g, script, entry, ours };
});

const exists = fs.existsSync(settingsPath);
const raw = exists ? fs.readFileSync(settingsPath, 'utf8') : '{}';
let j;
try { j = JSON.parse(raw); } catch (e) { say(`${settingsPath} is not valid JSON (${e.message}); nothing changed`, 1); }
const isObject = (x) => x && typeof x === 'object' && !Array.isArray(x);
const listOf = (g) => j?.hooks?.[g.event] ?? [];
if (!isObject(j) || (j.hooks !== undefined && !isObject(j.hooks)) ||
  GUARDS.some((g) => !Array.isArray(listOf(g)) || listOf(g).some((m) => !isObject(m) || !Array.isArray(m.hooks)))) {
  say(`${settingsPath} has a shape this installer does not know; nothing changed`, 1);
}
for (const g of GUARDS) {
  g.found = listOf(g).filter((m) => m.hooks.some(g.ours));
  // In place = exactly one entry with our hook, and it is the one this installer would write.
  g.inPlace = g.found.length === 1 && JSON.stringify(g.found[0]) === JSON.stringify(g.entry);
}

if (args.includes('--status')) {
  say(GUARDS.map((g) => `${g.name}: ${g.found.length ? `installed: ${g.found.flatMap((m) => m.hooks).filter(g.ours).map((h) => [h.command, ...(h.args ?? [])].join(' ')).join('; ')}` : 'not installed'}`).join('\n'), 0);
}
const remove = args.includes('--remove');
const todo = GUARDS.filter((g) => (remove ? g.found.length : !g.inPlace));
if (remove && !todo.length) say('not installed; nothing changed', 0);
if (!remove) {
  for (const g of GUARDS) if (!fs.existsSync(g.script)) say(`missing ${g.script}; nothing changed`, 1);
  let dir = here;
  while (!fs.existsSync(path.join(dir, '.git')) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  const git = path.join(dir, '.git');
  if (fs.existsSync(git) && fs.statSync(git).isFile()) say(`${dir} is a linked worktree; run the installer of the main checkout. Nothing changed`, 1);
  if (!todo.length) say('already installed; nothing changed', 0);
}

for (const g of todo) {
  const list = listOf(g);
  const next = list.map((m) => ({ ...m, hooks: m.hooks.filter((h) => !g.ours(h)) })).filter((m, i) => m.hooks.length || !list[i].hooks.length);
  if (!remove) next.push(g.entry);
  if (next.length) j.hooks = { ...j.hooks, [g.event]: next };
  else delete j.hooks[g.event];
}
if (j.hooks && !Object.keys(j.hooks).length) delete j.hooks;
if (exists) {
  const backup = `${settingsPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.writeFileSync(backup, raw, { flag: 'wx' });
  console.log(`backup: ${backup}`);
}
fs.writeFileSync(settingsPath, `${JSON.stringify(j, null, 2)}\n`);
for (const g of todo) console.log(remove ? `removed the ${g.name}` : `added the ${g.name}: ${g.event}, ${g.on}, node ${g.script}`);
console.log('New Claude Code sessions use the change; reopen a running session to be sure.');
