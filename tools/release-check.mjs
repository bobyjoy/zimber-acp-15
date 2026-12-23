#!/usr/bin/env node
// release-check: nothing private leaves with a release. Run it over the whole tree AND over the new commits before every push:
//   node tools/release-check.mjs                     every tracked or new file of this repository
//   node tools/release-check.mjs --commits A..B      the added lines, file names, messages and identities of those commits
//   node tools/release-check.mjs --commits HEAD      the whole history up to HEAD
//   --words FILE   the private word list; else ACP_RELEASE_WORDS, else acp-release-words.txt in the folder beside the repository
//   --all          print every hit (default: the first 40)
// Exit 0 clean, 1 a hit, 2 the check could not be made (no word list, git failed): never read a 2 as clean.
// The names that must stay private are only in the word list, which lives outside the repository, so this file publishes none.
// Word list, one entry per line, # is a comment: a plain line matches in any case, and space, - and _ count as the same and may be
// missing; "cs:Name" matches that whole word in exactly that case; "re:PATTERN" is a regular expression, any case.
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..')
export const wordsFile=(root=ROOT,given)=>given || process.env.ACP_RELEASE_WORDS || join(root,'..','acp-release-words.txt')

export function readWords(text) {
  return text.split(/\r?\n/).map(l=>l.trim()).filter(l=>l && !l.startsWith('#')).map(l=>{
    if (l.startsWith('re:')) return RegExp(l.slice(3),'i')
    const plain=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
    if (l.startsWith('cs:')) return RegExp('(?<![\\w-])'+plain(l.slice(3))+'(?![\\w-])')
    return RegExp('(?<![a-z0-9])'+l.split(/[\s_-]+/).map(plain).join('[\\s_-]*')+'(?![a-z0-9])','i')
  })
}

// Addresses: the noreply ones a commit carries, and domains nobody can own.
const MAIL=/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const MAIL_OK=/^(?:noreply@(?:anthropic|github)\.com|(?:\d+\+)?bobyjoy@users\.noreply\.github\.com|.*@(?:.*\.)?(?:example\.(?:com|org|net)|[\w-]+\.(?:invalid|example|test)))$/i
// Key shapes. MADE_UP lists the test values that only look like one; a new one is added here by hand, after a look.
const KEY=[
  /\bsk[-_](?:proj-|live[-_]|test[-_]|ant-|or-)?[A-Za-z0-9_-]{12,}/g, /\b[rp]k_(?:live|test)_\w{10,}/g, /\bwhsec_[A-Za-z0-9]{8,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bgithub_pat_\w{10,}/g, /\bxox[abprs]-[\w-]{10,}/g,
  /\bAIza[\w-]{20,}/g, /\bsbp_[a-f0-9]{20,}/g, /\beyJ[\w-]{10,}\.[\w-]{10,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /\bsignkey-(?:prod|test)-\w{10,}/g, /\bBearer\s+[\w.-]{16,}/g,
  /\b\w*(?:api_?key|secret|token|password)\w*["']?\s*[:=]\s*["'][A-Za-z0-9_/+-]{20,}["']/gi,
]
export const MADE_UP=[/^sk-(?:proj-)?abcdefghijkl/, /11AAAA/, /abcdefghij/, /1234567890/, /signkey-prod-0123456789abcdef/]
// Plan numbers. In rules, changelogs and comments a real plan, lane or phase number says nothing to a reader and tells about the
// source project. Examples there use NN-NN, 7xx, 90x or 99x; the content of test data is free.
const PLAN=/(?<![\w.\/#-])(?:[1-6]\d\d|8\d\d|9[1-8]\d|9[1-8]\d\d)-\d{2}[a-z]?(?![\w-]|\.\d)/
const PLACE=/\b(?:phases?|lanes?|plans?|rounds?|trees?|tracks?) (?:[1-6]\d\d|9[1-8]\d\d)\b(?![.:]\d| ?(?:MB|MiB|GiB|k|ms|s|lines|files|tests|minutes)\b)/i
// A diary date in a rule, a card or a comment: a rule holds on every day. Changelogs and release notes keep theirs.
const DIARY=/\b\d{1,2} (?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)(?:[a-z]*)?\b/
const DATED=/(?:^|\/)(?:CHANGELOG[^/]*|WHATS-NEW[^/]*|release-check[^/]*|research-[^/]*)$/
// Only these places exist in the package; anything else, and any folder an app keeps its own code in, is refused.
const PLACES=/^(?:README\.md|WHATS-NEW-IN-\d+\.md|\.gitignore|docs\/|exchange\/|tools\/|zimber-acp-15-(?:claude|codex)\/)/
const APP=/(?:^|\/)(?:src|app|pages|components|public|supabase|prisma|migrations|node_modules|\.next|\.deploy-temp|phases|todos|workstreams)\/|(?:^|\/)\.env(?:\.|$)|\.(?:tsx|jsx|sql|png|jpe?g|webp|mp4|mp3|wav|zip|log|pem|key)$|(?:^|\/)(?:package-lock\.json|settings\.json|settings\.local\.json)$/i
const HOME=/(?:[A-Za-z]:|\/[a-z])?[\\/]+(?:Users|home)[\\/]+(?!(?:You|<|\$|%|\.\.\.|x\b|me\b|name\b|:|\*|-|\)|list|single|create|\(|page))[A-Za-z][\w.-]*[\\/]/i

export function checkPath(path,words=[]) {
  const out=[]
  if (!PLACES.test(path)) out.push('a place the package does not have')
  if (APP.test(path)) out.push('an app folder or a file kind that is not framework')
  if (words.some(w=>w.test(path))) out.push('a private word in the file name')
  return out
}
// The prose of a file: every line of a text file, the comment part of a line of code.
export function proseOf(path,line) {
  if (/\.(?:md|txt)$/i.test(path)) return line
  if (/^\s*(?:\/\/|\/?\*|#(?!!))/.test(line)) return line
  return /(?:^|\s)(?:\/\/|#) (.*)$/.exec(line)?.[1] ?? ''
}
export function checkLine(path,line,words=[]) {
  const out=[]
  if (words.some(w=>w.test(line))) out.push('a private word')
  for (const m of line.match(MAIL) ?? []) if (!MAIL_OK.test(m)) out.push('an e-mail address')
  if (HOME.test(line)) out.push("a user's folder")
  for (const k of KEY) for (const m of line.match(k) ?? []) if (!MADE_UP.some(x=>x.test(m))) out.push('a key shape')
  const prose=proseOf(path,line)
  if (PLAN.test(prose) || PLACE.test(prose)) out.push('a plan number')
  if (!DATED.test(path) && DIARY.test(prose)) out.push('a diary date')
  return [...new Set(out)]
}

const git=(root,args)=>execFileSync('git',['--no-optional-locks','-c','core.quotepath=off',...args],{cwd:root,encoding:'utf8',maxBuffer:2**29,windowsHide:true,stdio:['ignore','pipe','pipe']})
export function checkTree(root,words) {
  const hits=[], files=git(root,['ls-files','-z','--cached','--others','--exclude-standard']).split('\0').filter(f=>f && existsSync(join(root,f)))
  for (const f of files) {
    for (const why of checkPath(f,words)) hits.push({at:f,why,text:''})
    const buffer=readFileSync(join(root,f))
    if (buffer.includes(0)) { hits.push({at:f,why:'a binary file, read by nobody',text:''}); continue }
    buffer.toString('utf8').split(/\r?\n/).forEach((line,i)=>{ for (const why of checkLine(f,line,words)) hits.push({at:f+':'+(i+1),why,text:line.trim()}) })
  }
  return {hits,looked:files.length+' files'}
}
export function checkCommits(root,range,words) {
  const hits=[], shas=git(root,['rev-list','--reverse',range]).split('\n').filter(Boolean)
  for (const sha of shas) {
    const at=sha.slice(0,7), [who,message]=git(root,['show','-s','--format=%an <%ae>%n%cn <%ce>%x00%B',sha]).split('\0')
    for (const line of who.split('\n')) for (const why of checkLine('identity.txt',line,words)) hits.push({at:at+' identity',why,text:line})
    for (const line of message.split('\n')) for (const why of checkLine('CHANGELOG.md',line,words)) hits.push({at:at+' message',why,text:line})
    let file='', n=0
    for (const line of git(root,['show','--format=','-U0','--no-ext-diff','--no-textconv','--no-renames',sha]).split(/\r?\n/)) {
      if (line.startsWith('+++ ')) { file=line.slice(4).replace(/^b\//,''); if (file!=='/dev/null') for (const why of checkPath(file,words)) hits.push({at:at+' '+file,why,text:''}); continue }
      const hunk=/^@@ -\S+ \+(\d+)/.exec(line)
      if (hunk) { n=Number(hunk[1]); continue }
      if (/^Binary files /.test(line)) hits.push({at:at+' '+file,why:'a binary file, read by nobody',text:line})
      if (line.startsWith('+')) { for (const why of checkLine(file,line.slice(1),words)) hits.push({at:at+' '+file+':'+n,why,text:line.slice(1).trim()}); n++ }
    }
  }
  return {hits,looked:shas.length+' commits'}
}

function cli(argv) {
  const opt={}
  for (let i=0;i<argv.length;i++) {
    if (argv[i]==='--all') opt.all=true
    else if (['--commits','--words'].includes(argv[i]) && argv[i+1]) opt[argv[i].slice(2)]=argv[++i]
    else { console.error('usage: node tools/release-check.mjs [--commits A..B] [--words FILE] [--all]'); return 2 }
  }
  const list=wordsFile(ROOT,opt.words)
  let words
  try { words=readWords(readFileSync(list,'utf8')) } catch { console.error('release-check: no private word list at '+list+'. Without it private names go unseen: not checked.'); return 2 }
  if (!words.length) { console.error('release-check: the word list '+list+' is empty: not checked.'); return 2 }
  let r
  try { r=opt.commits ? checkCommits(ROOT,opt.commits,words) : checkTree(ROOT,words) } catch (e) { console.error('release-check: '+String(e.stderr || e.message).trim()); return 2 }
  if (/^0 /.test(r.looked)) { console.error('release-check: nothing to look at ('+(opt.commits ?? ROOT)+'): not checked.'); return 2 }
  const by={}
  for (const h of r.hits) by[h.why]=(by[h.why] ?? 0)+1
  for (const h of opt.all ? r.hits : r.hits.slice(0,40)) console.log(h.at+' | '+h.why+(h.text ? ' | '+h.text.slice(0,180) : ''))
  console.log('release-check: '+r.looked+', '+words.length+' private words, '+r.hits.length+' hits'+(r.hits.length ? ' ('+Object.entries(by).map(([k,n])=>n+' '+k).join(', ')+')' : ''))
  return r.hits.length ? 1 : 0
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.exitCode=cli(process.argv.slice(2))
