#!/usr/bin/env node
// scripts/framework/context-guard.mjs - GSD-ACP acp.41: tells a helper (subagent) its own context size, which it cannot see itself.
// A Claude Code PostToolUse hook. When a helper's context first passes `first` tokens, and again at every further `step`, one short
// text is added to its next step. Silent in every other case: the main session, a quiet agent type, any error (always exit 0).
// Install, remove, status: install-context-guard.mjs beside this file. Nothing is active before that.
// Limits: the project's .planning/acp-limits.json, key "contextGuard" { first, step, quiet: [agent types] }, or false = off.
// Hook input (Claude Code 2.1.354): agent_id and agent_type are there only inside a subagent; transcript_path is the MAIN session's
// file, and the helper's own is <that path without .jsonl>/subagents/agent-<agent_id>.jsonl.
// Reads the end of that one file; writes one small state file per helper in the temp folder; no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULTS = { first: 300000, step: 40000, quiet: ['gsd-plan-checker'] };
export const stateDir = () => path.join(os.tmpdir(), 'acp-context-guard');

/** The limits of the first folder that has a limits file; null = switched off. A wrong value falls back to its default. */
export function limitsOf(dirs) {
  let own;
  for (const d of dirs.filter(Boolean)) {
    try { own = JSON.parse(fs.readFileSync(path.join(d, '.planning', 'acp-limits.json'), 'utf8')).contextGuard; break; } catch { /* the next folder */ }
  }
  if (own === false) return null;
  const n = (k) => (Number.isFinite(own?.[k]) && own[k] > 0 ? own[k] : DEFAULTS[k]);
  return { first: n('first'), step: n('step'), quiet: Array.isArray(own?.quiet) ? own.quiet : DEFAULTS.quiet };
}

/** 0 below the limit, 1 from `first`, 2 from `first + step`, and so on. */
export const levelOf = (ctx, { first, step }) => (ctx < first ? 0 : 1 + Math.floor((ctx - first) / step));

export function textFor(ctx, { first }) {
  const k = (n) => `${Math.round(n / 1000)}k`;
  return `Size note from this project's context guard: your context is now ${k(ctx)} tokens; the limit for a helper here is ${k(first)}. ` +
    'What the project asks at this size: hand back only if more than about 40 calls are left and your first code commit is made. Then finish ' +
    'the step you are in, commit, write your card, hand back; take no new reads; the report starts with FRESH-NEEDED. Otherwise finish ' +
    'your task here, commit and keep the card after every step.';
}

/**
 * True for the one call that may tell this level. Each claim is one appended line "level context token", so two hooks that run at the
 * same time (parallel tool calls) settle it by the order of the lines. A context less than half of the last told one means the helper
 * was compacted: a line "0" starts the count again.
 */
export function claim(file, level, ctx, token = `${process.pid}-${Date.now()}-${Math.random()}`) {
  const lines = () => {
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const all = raw.split('\n').filter(Boolean).map((l) => l.split(' '));
    return all.slice(all.findLastIndex((l) => l[0] === '0') + 1);
  };
  const told = lines();
  if (told.length && ctx < Number(told.at(-1)[1]) / 2) fs.appendFileSync(file, `0 ${ctx} ${token}\n`);
  else if (told.some((l) => Number(l[0]) >= level)) return false;
  if (level < 1) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${level} ${ctx} ${token}\n`);
  return lines().find((l) => Number(l[0]) >= level)?.[2] === token;
}

/** The text for one hook input, or null. */
export async function guard(input, { state = stateDir(), projectDir = process.env.CLAUDE_PROJECT_DIR } = {}) {
  const id = input?.agent_id;
  // After its hand-back a helper takes no further step; a note there would only use up the level.
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || !input.transcript_path || input.tool_name === 'SubagentHandback') return null;
  const limits = limitsOf([projectDir, input.cwd]);
  if (!limits || limits.quiet.includes(input.agent_type)) return null;
  const { lastContext } = await import('./usage.mjs');
  const ctx = lastContext(path.join(input.transcript_path.replace(/\.jsonl$/, ''), 'subagents', `agent-${id}.jsonl`));
  if (ctx === null) return null;
  return claim(path.join(state, `${id}.txt`), levelOf(ctx, limits), ctx) ? textFor(ctx, limits) : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const text = await guard(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }));
  } catch { /* a guard never disturbs the work */ }
  process.exitCode = 0;
}
