#!/usr/bin/env node
// scripts/framework/install-context-guard.mjs - GSD-ACP acp.41: adds (or with --remove, removes) the context-guard hook in the user's
// Claude Code settings, ~/.claude/settings.json, so it works in every project and worktree of this machine. Run by the owner only.
//   node install-context-guard.mjs            add it
//   node install-context-guard.mjs --remove   take it out again
//   node install-context-guard.mjs --status   say whether it is there; changes nothing
//   --settings FILE                           another settings file
// It merges: one PostToolUse entry is added, everything else stays. It keeps a backup beside the file, refuses a file that is not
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
const script = path.join(here, 'context-guard.mjs').replace(/\\/g, '/');
// No shell: with "args" Claude Code starts node itself, which is faster and needs no quoting.
const hook = { type: 'command', command: 'node', args: [script], timeout: 10 };
const ours = (h) => [h?.command, ...(Array.isArray(h?.args) ? h.args : [])].some((s) => /[\\/]context-guard\.mjs\b/.test(String(s)));

const exists = fs.existsSync(settingsPath);
const raw = exists ? fs.readFileSync(settingsPath, 'utf8') : '{}';
let j;
try { j = JSON.parse(raw); } catch (e) { say(`${settingsPath} is not valid JSON (${e.message}); nothing changed`, 1); }
const isObject = (x) => x && typeof x === 'object' && !Array.isArray(x);
const list = j?.hooks?.PostToolUse ?? [];
if (!isObject(j) || (j.hooks !== undefined && !isObject(j.hooks)) || !Array.isArray(list) || list.some((m) => !isObject(m) || !Array.isArray(m.hooks))) {
  say(`${settingsPath} has a shape this installer does not know; nothing changed`, 1);
}
const found = list.flatMap((m) => m.hooks).filter(ours);

if (args.includes('--status')) say(found.length ? `installed: ${found.map((h) => [h.command, ...(h.args ?? [])].join(' ')).join('; ')}` : 'not installed', 0);
const remove = args.includes('--remove');
if (remove && !found.length) say('not installed; nothing changed', 0);
if (!remove) {
  if (!fs.existsSync(script)) say(`missing ${script}; nothing changed`, 1);
  let dir = here;
  while (!fs.existsSync(path.join(dir, '.git')) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  const git = path.join(dir, '.git');
  if (fs.existsSync(git) && fs.statSync(git).isFile()) say(`${dir} is a linked worktree; run the installer of the main checkout. Nothing changed`, 1);
  if (found.length === 1 && JSON.stringify(found[0]) === JSON.stringify(hook)) say('already installed; nothing changed', 0);
}

const next = list.map((m) => ({ ...m, hooks: m.hooks.filter((h) => !ours(h)) })).filter((m, i) => m.hooks.length || !list[i].hooks.length);
if (!remove) next.push({ hooks: [hook] });
if (next.length) j.hooks = { ...j.hooks, PostToolUse: next };
else {
  delete j.hooks.PostToolUse;
  if (!Object.keys(j.hooks).length) delete j.hooks;
}
if (exists) {
  const backup = `${settingsPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.writeFileSync(backup, raw, { flag: 'wx' });
  console.log(`backup: ${backup}`);
}
fs.writeFileSync(settingsPath, `${JSON.stringify(j, null, 2)}\n`);
console.log(remove ? 'removed the context guard' : `added the context guard: PostToolUse, every tool, node ${script}`);
console.log('New Claude Code sessions use the change; reopen a running session to be sure.');
if (!remove) console.log('Then set "since" of the lesson hand-over-before-heavy in .planning/LESSONS.json to this moment.');
