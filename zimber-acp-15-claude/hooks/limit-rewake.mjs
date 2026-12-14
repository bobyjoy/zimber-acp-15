#!/usr/bin/env node
// Wakes a Claude Code session after a usage limit resets .
// Registered as a StopFailure hook with "asyncRewake": true in <HOME>/.claude/settings.json.
// StopFailure fires when an API error ends a turn; its input carries `error` ("rate_limit") and
// `last_assistant_message` ("You've hit your session limit · resets 11:50pm (Etc/GMT-3)").
// This script sleeps in the background until the reset plus a margin, then exits 2: Claude Code then
// queues the stderr text to the model with priority "next", which starts a new turn (asyncRewake).
// Why not the built-in autoContinueAtUsageLimit: it only arms in an interactive terminal session;
// the VS Code extension runs Claude Code non-interactively (launchOptions.isInteractive() is false).
// Test mode: `node limit-rewake.mjs --self-test` (parser cases, no sleep, no wake).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Codex handover check . When Codex coordinates, no Claude session resumes:
// the main repository's dev holds .planning/HANDOVER-TO-CODEX.md with BOTH "Effective:" and "Owner's word:" filled in (not the
// placeholders in parentheses that scripts/framework/handover.mjs writes) and committed after .planning/HANDBACK-TO-CLAUDE.md
// (an absent handback counts as older). Read-only git with GIT_OPTIONAL_LOCKS=0. Any error means "cannot tell": wake as before,
// and the session's own rule (<HOME>/.claude/CLAUDE.md, the project CLAUDE.md "Codex handover" line) still applies.
// Private path replaced by a constant: set ACP_MAIN_REPO to your main checkout.
const MAIN_REPO = process.env.ACP_MAIN_REPO || '<REPO>';
const HANDOVER = '.planning/HANDOVER-TO-CODEX.md';
const HANDBACK = '.planning/HANDBACK-TO-CLAUDE.md';

function realGit(args) {
  const r = spawnSync('git', ['-C', MAIN_REPO, ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
  return { ok: r.status === 0, out: String(r.stdout ?? '') };
}

/** A header line "Name: value" is filled when its value is present and is not a placeholder in parentheses. */
function lineFilled(text, name) {
  const m = new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(text);
  const v = m ? m[1].trim() : '';
  return v !== '' && !v.startsWith('(');
}

/** The Effective: time as an instant when it starts with a date (and time), read as this PC's local time; else null. */
function effectiveAt(text) {
  const m = /^Effective:[ \t]*(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/m.exec(text);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 'codex' when Codex coordinates, 'claude' when it does not, 'unknown' when git cannot tell. Same rules as the texts
 *  (acp.13 N4, N5): a handback counts only with both its lines filled; an Effective: time still ahead means not yet. */
export function whoCoordinates(git = realGit, now = new Date()) {
  const show = git(['show', `dev:${HANDOVER}`]);
  if (!show.ok) {
    const exists = git(['cat-file', '-e', 'dev']);
    return exists.ok ? 'claude' : 'unknown'; // no handover file on a readable dev: Claude coordinates
  }
  if (!lineFilled(show.out, 'Effective') || !lineFilled(show.out, "Owner's word")) return 'claude';
  const at = effectiveAt(show.out);
  if (at && at.getTime() > now.getTime()) return 'claude'; // N5: not yet
  const tOver = git(['log', '-1', '--format=%ct', 'dev', '--', HANDOVER]);
  const over = Number(tOver.ok ? tOver.out.trim() || 0 : 0);
  if (!tOver.ok || !over) return 'unknown';
  const backShow = git(['show', `dev:${HANDBACK}`]);
  let back = 0;
  if (backShow.ok && lineFilled(backShow.out, 'Effective') && lineFilled(backShow.out, "Owner's word")) {
    const tBack = git(['log', '-1', '--format=%ct', 'dev', '--', HANDBACK]);
    if (!tBack.ok) return 'unknown';
    back = Number(tBack.out.trim() || 0); // N4: an unfilled handback does not count
  }
  return over > back ? 'codex' : 'claude';
}

const MARGIN_MS = 2 * 60 * 1000; // wake 2 minutes after the stated reset
const MAX_WAIT_MS = 5.5 * 60 * 60 * 1000; // session limits reset within 5 hours; a weekly limit is left alone
const LOG = path.join(os.homedir(), '.claude', 'hooks', 'limit-rewake.log');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function log(line) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); } catch { /* logging never blocks the wake */ }
}

/** Offset of a time zone from UTC at a given instant, in minutes (Etc/GMT-3: +180). */
function tzOffsetMin(timeZone, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** The reset instant named in the limit message, or null. "resets 11:50pm (Etc/GMT-3)", "resets Oct 1, 4pm (Etc/GMT-3)". */
export function parseReset(message, now = new Date()) {
  const m = /resets\s+(?:([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)]+)\)/i.exec(message ?? '');
  if (!m) return null;
  const [, mon, day, hStr, minStr, ampm, zone] = m;
  let hour = Number(hStr) % 12;
  if (ampm.toLowerCase() === 'pm') hour += 12;
  const minute = minStr ? Number(minStr) : 0;
  let off;
  try { off = tzOffsetMin(zone, now); } catch { return null; }
  // The zone's current local date, then the named wall time on that date (or the named date).
  const local = new Date(now.getTime() + off * 60000);
  let y = local.getUTCFullYear();
  let mo = local.getUTCMonth();
  let d = local.getUTCDate();
  if (mon) {
    const idx = MONTHS.indexOf(mon.toLowerCase());
    if (idx < 0) return null;
    mo = idx; d = Number(day);
    if (mo < local.getUTCMonth() - 6) y += 1;
  }
  let t = Date.UTC(y, mo, d, hour, minute) - off * 60000;
  if (!mon && t <= now.getTime()) t += 24 * 60 * 60 * 1000; // a wall time already past today means tomorrow
  return new Date(t);
}

function selfTest() {
  const now = new Date('2026-09-27T18:16:06Z'); // 21:16 in local
  const cases = [
    ["You've hit your session limit · resets 11:50pm (Etc/GMT-3)", '2026-09-27T20:50:00.000Z'],
    ["You've hit your session limit · resets 2:50am (Etc/GMT-3)", '2026-09-27T23:50:00.000Z'],
    ["You've hit your session limit · resets 9pm (Etc/GMT-3)", '2026-09-28T18:00:00.000Z'],
    ["You've hit your weekly limit · resets Oct 1, 4pm (Etc/GMT-3)", '2026-10-01T13:00:00.000Z'],
    ['API Error: Connection closed mid-response.', null],
  ];
  let fail = 0;
  for (const [msg, want] of cases) {
    const got = parseReset(msg, now);
    const g = got ? got.toISOString() : null;
    const ok = g === want;
    if (!ok) fail++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${JSON.stringify(msg).slice(0, 70)} -> ${g} (want ${want})`);
  }
  // The Codex handover check, on a fake git (no repository is read).
  const filled = "# Handover to Codex\n\nEffective: 2026-12-10 10:00 local\nOwner's word: \"hand it to Codex\"\n";
  const placeholders = "# Handover to Codex\n\nEffective: (time, filled when the owner gives his word)\nOwner's word: (his words, verbatim)\n";
  const halfFilled = "# Handover to Codex\n\nEffective: 2026-12-10 10:00 local\nOwner's word: (his words, verbatim)\n";
  const fake = (o) => (args) => {
    if (args[0] === 'show' && String(args[1]).endsWith(HANDBACK)) {
      return o.backShow === undefined ? (o.back ? { ok: true, out: filled } : { ok: false, out: '' }) : { ok: true, out: o.backShow };
    }
    if (args[0] === 'show') return o.show === undefined ? { ok: false, out: '' } : { ok: true, out: o.show };
    if (args[0] === 'cat-file') return { ok: o.dev !== false, out: '' };
    if (args[0] === 'log') return args.includes(HANDOVER) ? { ok: true, out: String(o.over ?? '') } : { ok: true, out: String(o.back ?? '') };
    return { ok: false, out: '' };
  };
  const whoCases = [
    ['filled, no handback', { show: filled, over: 200 }, 'codex'],
    ['filled, newer than the handback', { show: filled, over: 200, back: 100 }, 'codex'],
    ['filled, older than the handback', { show: filled, over: 100, back: 200 }, 'claude'],
    ['placeholders only', { show: placeholders, over: 200 }, 'claude'],
    ['one line filled', { show: halfFilled, over: 200 }, 'claude'],
    ['no handover file', {}, 'claude'],
    ['dev unreadable', { dev: false }, 'unknown'],
    ['N4: newer handback with placeholders does not count', { show: filled, over: 100, back: 200, backShow: placeholders }, 'codex'],
    ['N5: Effective time still ahead', { show: "Effective: 2099-01-01 10:00\nOwner's word: \"later\"\n", over: 200 }, 'claude'],
    ['N5: Effective time passed', { show: "Effective: 2026-01-01 10:00\nOwner's word: \"now\"\n", over: 200 }, 'codex'],
  ];
  for (const [name, o, want] of whoCases) {
    const got = whoCoordinates(fake(o), new Date('2026-12-11T12:00:00Z'));
    const ok = got === want;
    if (!ok) fail++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} handover: ${name} -> ${got} (want ${want})`);
  }
  console.log(fail ? `self-test: ${fail} failed` : 'self-test: all passed');
  return fail ? 1 : 0;
}

async function main() {
  if (process.argv.includes('--self-test')) process.exit(selfTest());
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input = {};
  try { input = JSON.parse(raw); } catch { log('no JSON on stdin; nothing to do'); process.exit(0); }
  const error = String(input.error ?? '');
  const msg = String(input.last_assistant_message ?? '');
  const session = String(input.session_id ?? 'unknown').replace(/[^A-Za-z0-9_-]/g, '');
  if (error !== 'rate_limit') { log(`session ${session}: error ${error}, not a usage limit; nothing to do`); process.exit(0); }
  const reset = parseReset(msg);
  if (!reset) { log(`session ${session}: no reset time in ${JSON.stringify(msg.slice(0, 120))}; nothing to do`); process.exit(0); }
  const wait = reset.getTime() + MARGIN_MS - Date.now();
  if (wait > MAX_WAIT_MS) { log(`session ${session}: reset ${reset.toISOString()} is more than 5.5 h away (a weekly limit?); not waiting`); process.exit(0); }
  // One sleeper per session and reset: a limit often ends two turns in a row.
  const lock = path.join(os.tmpdir(), `claude-limit-rewake-${session}-${reset.getTime()}.lock`);
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); } catch { log(`session ${session}: a sleeper for ${reset.toISOString()} already exists; exiting`); process.exit(0); }
  log(`session ${session}: limit (${msg.slice(0, 90)}); sleeping ${Math.round(Math.max(wait, 0) / 1000)} s until ${new Date(reset.getTime() + MARGIN_MS).toISOString()}`);
  await new Promise((r) => setTimeout(r, Math.max(wait, 0)));
  try { fs.unlinkSync(lock); } catch { /* already gone */ }
  let who = 'unknown';
  try { who = whoCoordinates(); } catch { who = 'unknown'; }
  if (who === 'codex') {
    log(`session ${session}: Codex coordinates (${HANDOVER} filled and newer than the handback on dev); not waking`);
    process.exit(0);
  }
  log(`session ${session}: waking the session (coordinator check: ${who})`);
  process.stderr.write(
    'please continue. The usage limit that stopped this session has reset (it said: ' + msg.slice(0, 120) + '). ' +
    'First check the Codex handover (the project CLAUDE.md "Codex handover" line; the hook read: ' + who + '). ' +
    'Resume the interrupted work now, as <HOME>/.claude/CLAUDE.md says under "When a usage limit stops the work": ' +
    'read the failed task notifications and the progress cards, continue each stopped agent or start a fresh one from its card, ' +
    'then tell the owner in one line what you resumed. Never a paid call, deploy, push or data write without the owner\'s word.\n',
  );
  process.exit(2);
}

main().catch((e) => { log(`crashed: ${e?.message ?? e}`); process.exit(0); });
