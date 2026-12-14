// Rolling counters over the same validated, incremental buffers as round-report.
// Never evaluate commands. Ignore message bodies, tool output and unknown paths.
// The cache contains only timestamps, counts and numeric file/category identifiers.
import {createHash} from 'node:crypto';
import {lstatSync,openSync,readSync,closeSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';

const require=createRequire(import.meta.url);
const windowMs=30*60_000, minimum=300_000;
const labels=['agents','test tooling','read own scripts','status/evidence','read project','run tests','edit code','git','unknown'];
const [agents,tooling,own,status,project,tests,edit,git,unknown]=labels.keys();

export function purposeLine(counts) {
  const prefix='PURPOSE 60m all threads, estimated tool steps';
  if (!Array.isArray(counts)||counts.length!==labels.length||
      !labels.every((_,i)=>Number.isSafeInteger(counts[i])&&counts[i]>=0)) return prefix+' unavailable';
  const total=counts.reduce((sum,n)=>sum+n,0);
  return prefix+' n='+total+(total?' | '+labels.map((label,i)=>
    label+' '+counts[i]+' ('+(100*counts[i]/total).toFixed(1)+'%)').join(' | '):'');
}

// Each outer tool invocation contributes one step. Prefer an explicit action
// over ancillary reads in the same shell batch. Never inspect agent messages.
function classify(cmd,patch=false) {
  const targets=patch?[...cmd.matchAll(/\*\*\* (?:Update|Add|Delete) File: ([^\r\n]+)/g)].map(m=>m[1]).join(' '):cmd;
  const text=targets.replaceAll('\\','/');
  const scripts=/\bscripts\/codex-acp\/|\.codex\/|\bcodex-(?:acp|collaboration)\b|\.deploy-temp\/\S+\.(?:[cm]?js|ps1|py)\b/i.test(text);
  const evidence=/\.planning\/|\.deploy-temp\/|\b(?:AGENTS|SKILL)\.md\b|\b(?:round-report|check-collaboration-inbox|capacity-watch|lane-admission)\b|\.log\b/i.test(text);
  const machinery=/\b(?:test[-_](?:runner|harness|slot|gate|watch|queue|plan|batch|launcher)|(?:run|watch|launch)[-_]tests?|vitest\.config|jest\.config)\b|\.deploy-temp\/\S*(?:gate|runner|vitest|harness|test)\S*\.(?:[cm]?js|ps1|py)\b/i.test(text);
  const writing=patch||/\b(?:Set-Content|Add-Content|Out-File|WriteAllText|writeFileSync|writeFile|apply_patch)\b/i.test(text);
  if (!patch && /\b(?:node(?:\.exe)?\s+--test\b|(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b|(?:vitest|jest|playwright)(?:\.cmd|\.mjs)?['"]?\s+(?:run\b|test\b|--))/i.test(text)) return tests;
  if (machinery) return tooling;
  if (writing) return evidence&&!scripts?status:edit;
  if (/(?:^|[;|&(='"`])\s*git(?:\.exe)?\s+/im.test(text)) return git;
  const reading=/\b(?:Get-Content|cat|gc|type|rg|Select-String|sls|head|tail|readFileSync|readFile|ReadAllText)\b/i.test(text);
  if (scripts&&reading) return own;
  if (evidence||/\b(?:Get-Process|Get-CimInstance|Get-PSDrive|Get-Date|Get-Job|whoami|write_stdin)\b/i.test(text)) return status;
  if (reading&&/\b(?:src|app|lib|tests?|scripts|components)\/|\.(?:[cm]?[jt]sx?|py|css|sql|vue|rs)\b/i.test(text)) return project;
  return unknown;
}
const short=ms=>Number(Number.isFinite(ms) && ms>0 && ms<minimum);
const id=value=>createHash('sha256').update(value).digest().readUIntBE(0,6);
const inside=(base,path)=>{
  const part=relative(base,path);
  return part!=='' && part!=='..' && !part.startsWith('..'+sep) && !isAbsolute(part);
};

// One-time migration from a byte cursor created before these two counters.
// Stop at the first block spanning the start of the window. Future reads use
// the normal cursor and never scan a previously counted interval.
function migrate(file,offset,cutoff) {
  const chunks=[];
  const fd=openSync(file,'r');
  try {
    while (offset>0) {
      const b=Buffer.alloc(Math.min(offset,256*1024));
      offset-=b.length;
      if (readSync(fd,b,0,b.length,offset)!==b.length) return Buffer.alloc(0);
      chunks.unshift(b);
      const first=b.indexOf(10)+1;
      const time=Date.parse(/^\{"timestamp":"([^"]+)"/.exec(b.toString('latin1',first,first+70))?.[1]);
      if (time<=cutoff) break;
    }
    return Buffer.concat(chunks);
  } finally { closeSync(fd); }
}

// The orchestrator wraps shell commands in JavaScript. Only literal strings
// and references to literal local constants are useful here. No eval or VM.
function wrapped(input,command) {
  if (!input.includes('exec_command')) return;
  const ts=require('typescript');
  const source=ts.createSourceFile('input.js',input,ts.ScriptTarget.Latest,false,ts.ScriptKind.JS);
  const values=new Map();
  function literal(n) {
    if (!n) return;
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isIdentifier(n)) return values.get(n.text);
    if (ts.isTaggedTemplateExpression(n) && n.tag.getText(source)==='String.raw' &&
        ts.isNoSubstitutionTemplateLiteral(n.template)) return n.template.rawText;
  }
  function visit(n) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) values.set(n.name.text,literal(n.initializer));
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text==='exec_command' && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
      const opts={};
      for (const prop of n.arguments[0].properties) {
        const key=prop.name?.text;
        if (key==='cmd' || key==='workdir') opts[key]=literal(prop.initializer??prop.name);
      }
      if (opts.cmd) command(opts);
    }
    ts.forEachChild(n,visit);
  }
  visit(source);
}

function shell(cmd,workdir,read) {
  let waits=0;
  const vars=new Map();
  // Only literal targets. A search over a folder is not a read of every file.
  const token=/"([^"\r\n]*)"|'([^'\r\n]*)'|[^\s,;()|]+/g;
  for (const line of cmd.split(/\r?\n/)) {
    const assignment=/^\s*\$(\w+)\s*=\s*['"]([^'"]+)['"]\s*(?:;|$)/.exec(line);
    if (assignment) vars.set(assignment[1],assignment[2]);
    for (const match of line.matchAll(/(?:^|[;(|{])\s*(?:\$\w+\s*=\s*)?(?:Start-Sleep|sleep)\s+(?:(-Milliseconds|-Seconds|-m|-s)\s+)?(\d+(?:\.\d+)?)\b/gi))
      waits+=short(Number(match[2])*(/^-m/i.test(match[1])?1:1000));
    for (const match of line.matchAll(/(?:^|[;(|{])\s*(?:\$\w+\s*=\s*)?(Get-Content|cat|gc|type|Select-String|sls|rg|head|tail|more)\s+([^;|)\r\n]+)/gi)) {
      const words=Array.from(match[2].matchAll(token),m=>m[1]??m[2]??m[0]);
      const search=/^(Select-String|sls|rg)$/i.test(match[1]);
      let path=false, pattern=search;
      for (let i=0;i<words.length;i++) {
        let word=words[i];
        if (/^-(?:Path|LiteralPath)$/i.test(word)) {path=true;continue;}
        if (/^-(?:Pattern|Encoding|TotalCount|First|Tail|Last|ReadCount|Delimiter|Context|Filter|n(?=\d)|g|C|A|B|m)$/i.test(word)) {
          if (/^-Pattern$/i.test(word)) pattern=false;
          path=false; i++; continue;
        }
        if (word.startsWith('-')) {path=false;continue;}
        if (pattern && !path) {pattern=false;continue;}
        if (word.startsWith('$')) word=vars.get(word.slice(1));
        if (word) read(word,workdir);
      }
    }
    for(const match of line.matchAll(/(?:\breadFile(?:Sync)?|\bReadAll(?:Bytes|Lines|Text))\(\s*['"]([^'"\n]+)['"]/gi))
      read(match[1],workdir);
  }
  return waits;
}

export function countEfficiency(files,now,root) {
  return countActivity(files,now,root).efficiency;
}
export function countActivity(files,now,root) {
  const cutoff=now-windowMs;
  const since=now-2*windowMs, purposes=labels.map(()=>0);
  const totals=[0,0],seen=new Set(),versions=new Map();
  for (const [file,source] of files) {
    if (seen.has(file)) continue;
    seen.add(file);
    const {cursor}=source;
    let data=source.data;
    let history=0;
    if (!cursor.efficiency?.steps && cursor.offset && cursor.birth!==undefined) {
      const consumed=data.lastIndexOf(10)+1;
      const before=cursor.offset-consumed;
      if (before>0) {
        try {
          const prior=migrate(file,before,since);
          if (cursor.efficiency) history=prior.length;
          data=Buffer.concat([prior,data]);
        }
        catch { /* The active append remains usable after a rotation. */ }
      }
    }
    const m=cursor.efficiency??={events:[],reads:[]};
    m.steps=(m.steps??[]).filter(([at])=>at>since && at<=now);
    const last=new Map(m.reads);
    m.events=m.events.filter(([at])=>at>cutoff && at<=now);
    for(let i=0,end; i<data.length; i=end+1) {
      end=data.indexOf(10,i);
      if (end<0) break;
      const head=data.toString('latin1',i,Math.min(end,i+256));
      if (!head.includes('"type":"response_item"') ||
          !/"payload":\{"type":"(?:function_call|custom_tool_call)"/.test(head)) continue;
      const at=Date.parse(/"timestamp":"([^"]+)"/.exec(head)?.[1]);
      if (!(at>since && at<=now) || end-i>2*1024*1024) continue;
      const recent=at>cutoff&&i>=history;
      let waits=0,reads=0,purpose=unknown;
      function record(raw,workdir) {
        if (typeof raw!=='string' || /[$*?\0<>|]/.test(raw) || /^[/\\]{2}/.test(raw)) return;
        const path=resolve(root,workdir||'.',raw);
        const key=process.platform==='win32'?path.toLowerCase():path;
        if (!inside(root,path) && !/^acp-lane-\d+[\\/]/i.test(relative(dirname(root),path))) return;
        if (!versions.has(key)) {
          let modified;
          try {
            const stat=lstatSync(path);
            if (stat.isFile()) modified=Math.max(stat.birthtimeMs,stat.mtimeMs);
          } catch { /* No file evidence, no count. */ }
          versions.set(key,modified);
        }
        const modified=versions.get(key);
        if (!(modified<=at)) return;
        const hash=id(key), previous=last.get(hash);
        if (previous>cutoff && previous<=at && modified<=previous) reads++;
        last.set(hash,at);
      }
      function command({cmd,workdir}) {
        if (typeof cmd!=='string') return;
        if (purpose===unknown) purpose=classify(cmd);
        if (recent && (!workdir || typeof workdir==='string')) waits+=shell(cmd,workdir,record);
      }
      try {
        const call=JSON.parse(data.toString('utf8',i,end)).payload;
        const name=call.name?.split('.').pop();
        if (name==='exec') {
          if (call.input.includes('tools.apply_patch(')) purpose=classify(call.input,true);
          wrapped(call.input,command);
          // Session-local shell helpers may take a literal command argument.
          // Match it for purpose only, never for file reads or wait counts.
          if (purpose===unknown) purpose=classify(call.input);
        } else if (name==='apply_patch') purpose=classify(call.input??'',true);
        else if (name==='write_stdin') purpose=status;
        else if (['spawn_agent','wait_agent','interrupt_agent','send_message','followup_task','list_agents'].includes(name)) purpose=agents;
        if (['sleep','wait_agent','exec_command'].includes(name)) {
          const args=typeof call.arguments==='string'?JSON.parse(call.arguments):call.arguments;
          if (name==='exec_command') command(args);
          else if (recent) waits+=short(name==='sleep'?args.duration_ms:(args.timeout_ms??30000));
        }
      } catch { continue; }
      m.steps.push([at,purpose]);
      if (waits || reads) m.events.push([at,waits,reads]);
    }
    m.reads=[...last].filter(([,at])=>at>cutoff && at<=now);
    for (const [,purpose] of m.steps) purposes[purpose]++;
    for (const [,waits,reads] of m.events) { totals[0]+=waits; totals[1]+=reads; }
  }
  return {efficiency:totals,purposes};
}
