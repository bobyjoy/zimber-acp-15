#!/usr/bin/env node
// Adds (or with --remove, removes) the usage-limit wake hook in <HOME>/.claude/settings.json.
// Run by the owner: node "<HOME>\.claude\hooks\install-limit-hook.mjs"
// It backs up settings.json first, adds ONE StopFailure hook (matcher rate_limit) that runs limit-rewake.mjs
// in the background with asyncRewake, and prints the result. Nothing else in settings.json changes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
const script = path.join(os.homedir(), '.claude', 'hooks', 'limit-rewake.mjs').replace(/\\/g, '/');
const command = `node "${script}"`;
const remove = process.argv.includes('--remove');

if (!fs.existsSync(script)) { console.error(`missing ${script}; nothing changed`); process.exit(1); }
const raw = fs.readFileSync(settingsPath, 'utf8');
let j;
try { j = JSON.parse(raw); } catch (e) { console.error(`settings.json is not valid JSON (${e.message}); nothing changed`); process.exit(1); }

const backup = `${settingsPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
fs.writeFileSync(backup, raw);

j.hooks = j.hooks ?? {};
const list = (j.hooks.StopFailure ?? []).filter((m) => !(m.hooks ?? []).some((h) => h.command === command));
if (!remove) {
  list.push({ matcher: 'rate_limit', hooks: [{ type: 'command', command, asyncRewake: true, timeout: 21600 }] });
}
if (list.length) j.hooks.StopFailure = list; else delete j.hooks.StopFailure;
if (Object.keys(j.hooks).length === 0) delete j.hooks;
fs.writeFileSync(settingsPath, `${JSON.stringify(j, null, 2)}\n`);

console.log(`backup: ${backup}`);
console.log(remove ? 'removed the usage-limit wake hook' : 'added the usage-limit wake hook:');
console.log(JSON.stringify(j.hooks ?? {}, null, 2));
console.log('New Claude Code sessions use it at once; reopen a running session to be sure it has it.');
