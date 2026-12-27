#!/usr/bin/env node
// scripts/framework/wait-guard.mjs - GSD-ACP acp.66: one waiting call per step for a helper (subagent).
// A helper's prompt cache lives 5 minutes and the calls of one step run one after another, so two waits in a step outlive it and the
// whole context is paid for again (measured on one night: 50 of 55 expired caches, 9.25 of 35.5 million tokens).
// A Claude Code PreToolUse hook for Bash: it refuses the second waiting call of one step with one sentence. Silent in every other case:
// a single wait, the main session (its cache lives an hour), a background call, a step it cannot read, any error (always exit 0).
// Install, remove, status: install-context-guard.mjs beside this file. Nothing is active before that.
// Hook input (https://code.claude.com/docs/en/hooks, read in December 2026): tool_name, tool_input.command, tool_use_id; agent_id is there only
// inside a subagent; transcript_path is the MAIN session's file (context-guard.mjs). The step itself comes from the helper's own
// transcript: the lines of one step share message.id. No state file, no network. wait-run.mjs uses the same reading for its time.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** From this many seconds on a sleep counts as a wait. */
export const LONG_SLEEP = 20;
const TAIL = 1024 * 1024;

const AT = String.raw`(?:^|[;&|(){\n]|\b(?:do|then|else|while|until|if)\s|\s-c\s+['"])\s*`; // where a shell command can begin
const SLEEP = new RegExp(`${AT}sleep\\s+(\\d+(?:\\.\\d+)?)([smh]?)(?![\\w.])`, 'g');
const LOOP = new RegExp(`${AT}(until|while|for)\\s([\\s\\S]*?)[;\\n]\\s*do\\s([\\s\\S]*?)[;&\\n]\\s*done\\b`, 'g');
const WAIT_RUN = /\bnode(?:\.exe)?["']?\s[^|;&\n]*wait-run\.mjs["']?\s[^|;&\n]*--(?:file|pid)\b/;
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g;

const seconds = (text) => [...text.matchAll(SLEEP)].reduce((s, m) => s + Number(m[1]) * ({ m: 60, h: 3600 }[m[2]] ?? 1), 0);

/** How often a for loop runs, when its head says so; else Infinity. */
function rounds(kind, head) {
  if (kind !== 'for') return Infinity;
  const seq = head.match(/\bin\s+(?:\$\(|`)\s*seq\s+(\d+)(?:\s+(\d+))?\s*(?:\)|`)\s*$/) ?? head.match(/\bin\s+\{(\d+)\.\.(\d+)\}\s*$/);
  if (seq) return seq[2] ? Number(seq[2]) - Number(seq[1]) + 1 : Number(seq[1]);
  const words = head.match(/\bin\s+([^$`*?{]+)$/);
  return words ? words[1].trim().split(/\s+/).length : Infinity;
}

/** True for a shell command that waits: wait-run, sleeps of 20 s or more together, a loop with a sleep that can last that long. */
export function isWait(command) {
  const c = String(command ?? '').replace(HEREDOC, ' ');
  if (WAIT_RUN.test(c) || seconds(c) >= LONG_SLEEP) return true;
  return [...c.matchAll(LOOP)].some(([, kind, head, body]) => {
    if (!/\bsleep\s+[\d$"]/.test(body)) return false;
    const each = seconds(`\n${body}`);
    return each === 0 || each * rounds(kind, head) >= LONG_SLEEP;
  });
}

/** True for a tool call (as the transcript or the hook gives it) that holds its step up by waiting. */
export const waits = (name, input) => name === 'Bash' && input?.run_in_background !== true && isWait(input?.command);

/**
 * The newest step of a transcript that has a call which `pick` accepts: { since, calls: [{ id, name, input, done }], at }, or null.
 * since = when the step's request went out (the record before its first line): from then on the cache runs out. Reads the end only.
 */
export function readStep(file, pick) {
  const size = fs.statSync(file).size; const from = Math.max(0, size - TAIL);
  const buf = Buffer.alloc(size - from); const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const steps = new Map(); const done = new Set(); let before = null;
  for (const line of buf.toString('utf8').split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const t = Date.parse(o?.timestamp ?? ''); const content = Array.isArray(o?.message?.content) ? o.message.content : [];
    if (o?.type === 'assistant' && o.message?.id) {
      if (!steps.has(o.message.id)) steps.set(o.message.id, { since: before ?? t, calls: [] });
      for (const b of content) if (b.type === 'tool_use') steps.get(o.message.id).calls.push({ id: b.id, name: b.name, input: b.input });
    } else {
      for (const b of content) if (b.type === 'tool_result') done.add(b.tool_use_id);
      if (Number.isFinite(t)) before = t;
    }
  }
  for (const s of [...steps.values()].reverse()) {
    for (const c of s.calls) c.done = done.has(c.id);
    const at = s.calls.findIndex(pick);
    if (at >= 0) return { ...s, at };
  }
  return null;
}

export const REFUSAL = 'Not started: this step already has a waiting call, and two waits in one step outlive your 5-minute cache, so in your next step ' +
  'wait for all your runs with one call, alone: node scripts/framework/wait-run.mjs --file EXIT-FILE-1 --file EXIT-FILE-2 (it returns at the ' +
  'first that ends; add --all to wait for every one).';

/** The refusal for one hook input, or null. */
export function guard(input) {
  const id = input?.agent_id;
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || !input.transcript_path || !input.tool_use_id || !waits(input.tool_name, input.tool_input)) return null;
  const step = readStep(path.join(input.transcript_path.replace(/\.jsonl$/, ''), 'subagents', `agent-${id}.jsonl`), (c) => c.id === input.tool_use_id);
  return step?.calls.slice(0, step.at).some((c) => waits(c.name, c.input)) ? REFUSAL : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const why = guard(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (why) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
  } catch { /* a guard never disturbs the work */ }
  process.exitCode = 0;
}
