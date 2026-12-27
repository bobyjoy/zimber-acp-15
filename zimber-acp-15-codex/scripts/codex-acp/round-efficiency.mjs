// Rolling counters over the same validated, incremental buffers as round-report.
// Never evaluate commands. Match only a fixed wake prefix on user envelopes.
// Ignore all tool output, conversation text and unknown paths.
// The cache contains only timestamps, counts and numeric file/category identifiers.
import {createHash} from 'node:crypto';
import {lstatSync,openSync,readSync,closeSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';

const require=createRequire(import.meta.url);
const windowMs=30*60_000, minimum=300_000;
const labels=['agents','test tooling','read own scripts','status/evidence','read project','run tests','edit code','git','unknown'];
const [agents,tooling,own,status,project,tests,edit,git,unknown]=labels.keys();

export function activityLine(minutes,row,miss={}) {
  const prefix='INPUT '+minutes+'m team+G1/G2 ';
  const valid=n=>Number.isSafeInteger(n)&&n>=0;
  if (!row||![row.total,row.waits,row.cells,row.stdin,row.rereads].every(valid)) return prefix+'unavailable';
  const {total,coord,work,calls,wakes,models,waits,cells,stdin,rereads,starts,followups,dispatchInput}=row;
  const verdict=(pass,key)=>{
    if (!pass) miss[key]=true;
    return pass?' OK':' MISS';
  };
  const ratio=(n,target,pass)=>!row.missing&&total&&Number.isFinite(n)&&n>=0&&n<=total
    ?(100*n/total).toFixed(1)+'% '+target+verdict(pass,'input'):'unavailable';
  const average=valid(calls)&&valid(wakes)&&wakes>0&&calls>=wakes
    ?calls+'/'+wakes+'='+Number((calls/wakes).toFixed(2))+' target 1'+verdict(calls===wakes,'wake'):'unavailable';
  const mean=!row.missing&&valid(coord)&&coord>0&&coord<=total&&valid(row.coordCalls)&&row.coordCalls>0
    ?Math.round(coord/row.coordCalls)+' <100k'+verdict(coord<100000*row.coordCalls,'context'):'unavailable';
  const peak=valid(row.maxSteps)&&row.maxSteps>0&&valid(wakes)&&wakes>0&&valid(models)
    ?' | peak wake steps '+row.maxSteps+' ≤8'+verdict(row.maxSteps<=8,'long'):'';
  if (cells||stdin||waits||rereads) miss.repeat=true;
  const dispatch=valid(coord)&&valid(starts)&&valid(followups)
    ?'starts='+starts+' followups='+followups+' est. '+(!row.missing&&coord&&coord<=total&&
      Number.isFinite(dispatchInput)&&dispatchInput>=0&&dispatchInput<=coord
      ?(100*dispatchInput/coord).toFixed(1)+'% of coord input':'unavailable'):'unavailable';
  return prefix+(row.missing?'tokens unavailable':total+' tokens')+' | coord '+ratio(coord,'<25%',coord*4<total)+
    ' | coord dispatch '+dispatch+
    ' | coord input/step '+mean+
    ' | tests/edits/project reads est. '+ratio(work,'>50%',work*2>total)+
    ' | watcher tool calls/complete auto wake '+average+
    (valid(models)&&models>0&&valid(wakes)&&wakes>0?' (turn model calls '+models+'/'+wakes+')':'')+peak+
    ' | polls='+ (cells+stdin)+' (cell='+cells+' stdin='+stdin+') waits<5m='+waits+' unchanged rereads='+rereads;
}

// Keep one decision on the existing two lines, even when both windows miss.
export function activityLines(rows) {
  const miss={};
  const lines=[activityLine(30,rows?.[0],miss),activityLine(60,rows?.[1],miss)];
  const actions=[];
  if (miss.input) actions.push('Fill eligible slots on both machines. One named owner per topic through execution, verification, save and result/blocker. Keep independent gates. No admin/status helpers. Follow up only for missing input or result');
  if (miss.wake) actions.push('Use one --round call per wake');
  if (miss.context||miss.long) actions.push('Batch Git and second PC checks, delegate long work. Quiet rounds end in ≤3 steps');
  if (miss.repeat) actions.push('Wait once or use watcher, read changes only');
  if (actions.length) lines[1]+=' | ACT NOW — '+actions.join('. ')+'.';
  return lines;
}

// A pickup can be one tool call followed by dozens of model steps. Compare
// completed wakes separately from the whole hour (which includes typed turns).
export function coordinatorLine(row,recent=[]) {
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  const known=!row?.missing&&positive(row?.coord)&&positive(row.coordCalls)&&positive(row.total)&&row.coord<=row.total;
  const hour=known?(100*row.coord/row.total).toFixed(1)+'% of input, '+Math.round(row.coord/row.coordCalls)+'/step':'usage UNKNOWN';
  const samples=recent.slice(-10);
  const steps=samples.map(w=>w[3]).sort((a,b)=>a-b),n=steps.length,last=samples.at(-1);
  const median=n&&steps.every(positive)?(steps[(n-1)>>1]+steps[n>>1])/2:'?';
  const wake=last?'last '+(positive(last[3])?last[3]:'?')+' steps, '+(positive(last[4])?last[4]:'?')+
    ' input, median '+median+' steps ('+n+')':'no completed wake measured';
  const cost=!known||row.coord*4>=row.total||row.coord>=100000*row.coordCalls;
  return 'COORD 60m '+hour+'. '+wake+'.'+
    (last?.[3]>15?' ALARM above 15 steps.':last?.[3]>8?' MISS above 8 steps.':'')+
    (last&&(!positive(last[4])||median==='?')?' ALARM incomplete wake counts.':'')+
    (cost?' ALARM hand over work now. Move only at a verified quiet boundary.':'');
}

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
function wrapped(input,action) {
  if (!/\b(?:exec_command|write_stdin|wait(?:_cell|_agent)?|clock__sleep|apply_patch)\b/.test(input)) return;
  const ts=require('typescript');
  const source=ts.createSourceFile('input.js',input,ts.ScriptTarget.Latest,false,ts.ScriptKind.JS);
  const values=new Map();
  function literal(n) {
    if (!n) return;
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isNumericLiteral(n)) return Number(n.text);
    if (n.kind===ts.SyntaxKind.TrueKeyword||n.kind===ts.SyntaxKind.FalseKeyword) return n.kind===ts.SyntaxKind.TrueKeyword;
    if (ts.isIdentifier(n)) return values.get(n.text);
    if (ts.isTaggedTemplateExpression(n) && n.tag.getText(source)==='String.raw' &&
        ts.isNoSubstitutionTemplateLiteral(n.template)) return n.template.rawText;
  }
  function visit(n) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) values.set(n.name.text,literal(n.initializer));
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.arguments[0] &&
        ['tools','functions'].includes(n.expression.expression.getText(source))) {
      const name=n.expression.name.text,arg=n.arguments[0];
      if (name==='apply_patch') action(name,{input:literal(arg)??''});
      else if (ts.isObjectLiteralExpression(arg)) {
        const opts=Object.create(null);
        for (const prop of arg.properties) {
          const key=prop.name?.text;
          if (!key) { opts.chars=undefined; continue; } // spread, unknown input
          opts[key]=literal(prop.initializer??prop.name);
        }
        action(name,opts);
      }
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
      // Disjoint queries and slices are not rereads of the same content.
      const suffix=line.slice(match.index+match[0].length).split(';')[0];
      const scope=search||/-(?:TotalCount|First|Tail|Last|Skip|Index)\b/i.test(match[2])||suffix.startsWith('|')
        ?match[0].trim()+suffix:'';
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
        if (word) read(word,workdir,scope);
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
// Count outer calls doing watcher work, not unrelated work dispatched during
// the same turn. One wrapper may perform several operations. Require a key
// matching the user envelope and a completed cycle, including legacy arms.
const inbox=1,ack=2,report=4,arm=8,round=16;
function wakeActions(cmd,key) {
  let flags=0;
  for (const match of cmd.replaceAll('\\','/').matchAll(/(?:^|[;|&\r\n])\s*node(?:\.exe)?\s+(?:--no-warnings\s+)?["']?(?:[A-Za-z]:\/(?:[^"';|&\r\n]+\/)?|\.\/)?scripts\/(check-collaboration-inbox\.js|codex-acp\/round-(?:publish|report|wake)\.mjs)["']?\s+([^;|&\r\n]*)/g)) {
    const [,path,args]=match;
    const delivered=/^(codex --round|--ack) (ROUND-\d{13}-[a-f0-9]{12})\s*$/.exec(args);
    const matched=delivered&&id(delivered[2])===key?delivered[1]:undefined;
    if (path.startsWith('check-')) {
      if (/^codex\s*$/.test(args)) flags|=inbox;
      else if (matched==='codex --round') flags|=round;
    } else if (path.endsWith('wake.mjs')) {
      if (/^--arm\s*$/.test(args)) flags|=arm;
      else if (matched==='--ack') flags|=ack;
    } else if (/^--(?:snapshot|report)\b/.test(args)) flags|=report;
  }
  return flags;
}

// Older sessions emit event_msg/user_message. Queue delivery can instead
// appear only as the first input_text of a response_item user message.
function autoTurn(m,kind,at,head) {
  if (kind==='user_message') {
    const key=/(?:\{"type":"user_message","message":"|"role":"user","content":\[\{"type":"input_text","text":")ACP (?:round wake |wake\. [^"]{0,180}scripts\/check-collaboration-inbox\.js codex --round )(ROUND-\d{13}-[a-f0-9]{12})(?=[. "])/.exec(head)?.[1];
    if (m.turn===undefined) m.turn=key?[at,id(key),0,0,0,0]:null;
    else if (key&&id(key)!==m.turn?.[1]) m.turn=null;
  } else {
    if (kind==='task_complete'&&m.turn) {
      const flags=m.turn[4];
      if ((flags&round)||(flags&(inbox|ack|arm))===(inbox|ack|arm)) {
        const entry=[...m.turn.slice(0,4),m.turn[5]];
        m.wakes.push(entry);
        // A replay of a consumed key must not replace the first measurement.
        if (!m.recent?.some(w=>w[1]===entry[1])) m.recent=[...(m.recent??[]),entry].slice(-10);
      }
    }
    delete m.turn;
  }
}

function emptyWindow() {
  return {total:0,coord:0,coordCalls:0,work:0,calls:0,wakes:0,models:0,maxSteps:0,waits:0,cells:0,stdin:0,rereads:0,
    starts:0,followups:0,dispatchInput:0};
}

export function countActivity(files,now,root) {
  const starts=[now-windowMs,now-2*windowMs], since=starts[1], purposes=labels.map(()=>0);
  const activity=starts.map(emptyWindow),versions=new Map(),seen=new Set();
  let coordinators=0,recent;
  for (const [file,source] of files) {
    if (seen.has(file)) continue;
    seen.add(file);
    const {cursor,coordinator}=source;
    if (coordinator) coordinators++;
    let data=source.data,history=0;
    // Once per old cursor, seed both windows and replace the old counters.
    // Rebuild only the tail, even for an hours-long coordinator session.
    const rebuild=!cursor.efficiency?.wakes||(coordinator&&!cursor.efficiency.auto);
    if (rebuild && !cursor.partial && cursor.offset && cursor.birth!==undefined) {
      const consumed=data.lastIndexOf(10)+1;
      const before=cursor.offset-consumed;
      if (before>0) {
        const prior=migrate(file,before,since);
        history=prior.length;
        data=Buffer.concat([prior,data]);
      }
    }
    if (rebuild) cursor.efficiency={events:[],reads:[],steps:[],wakes:[],batch:[0,0],auto:1};
    const m=cursor.efficiency, last=new Map(m.reads);
    for (const name of ['steps','events','wakes']) m[name]=m[name].filter(([at])=>at>since&&at<=now);
    const calls=(cursor.calls??[]).filter(([at])=>at>since&&at<=now);
    const pending=new Map(),legacy=[];
    for (const call of calls) {
      if (call[2]!=null&&!history) continue;
      if (call[3]===undefined) legacy.push(call);
      else pending.set(history+call[3],call);
    }
    let old=0;
    for(let i=0,end; i<data.length; i=end+1) {
      end=data.indexOf(10,i);
      if (end<0) break;
      const head=data.toString('latin1',i,Math.min(end,i+256));
      const kind=/"type":"event_msg","payload":\{"type":"(task_started|task_complete|turn_aborted|user_message|token_count)"/.exec(head)?.[1]??
        (coordinator&&/"type":"response_item","payload":\{"type":"message",(?:"id":[^,]+,)?"role":"user",/.test(head)?'user_message':undefined);
      if (!kind&&!/"type":"response_item","payload":\{"type":"(?:function_call|custom_tool_call)"/.test(head)) continue;
      const at=Date.parse(/^\{"timestamp":"([^"]+)"/.exec(head)?.[1]);
      if (!(at>since&&at<=now)) continue;
      if (kind==='token_count') {
        // Only new cumulative totals accepted by sampleCall measure input.
        // Old cached tuples lack offsets. Match those in rollout order once.
        const migrating=i<history&&legacy[old]?.[0]===at&&legacy[old][1]===
          Number(/"last_token_usage":\{[^{}]*?"input_tokens":(\d+)(?:,|\})/.exec(data.toString('latin1',i,Math.min(end,i+2048)))?.[1]);
        const call=pending.get(i)??(migrating?legacy[old++]:undefined);
        if (!call||call[0]!==at) continue;
        // Split a call's input across its emitted tool invocations. Final text
        // and unclassified work stay in the denominator with zero credit.
        const [steps,work]=m.batch;
        call.splice(2,2,steps?call[1]*work/steps:0);
        // Same per-step estimate as work. Attach only to observed dispatches.
        if (coordinator) for (let j=Math.max(0,m.steps.length-steps);j<m.steps.length;j++) {
          if (m.steps[j][2]) m.steps[j][3]=call[1]/steps;
        }
        if (m.turn) { m.turn[3]++; m.turn[5]+=call[1]; }
        m.batch=[0,0];
        continue;
      }
      if (kind) {
        if (coordinator) autoTurn(m,kind,at,kind==='user_message'?data.toString('latin1',i,Math.min(end,i+512)):head);
        m.batch=[0,0];
        continue;
      }
      let waits=0,cells=0,stdin=0,purpose=unknown,actions=0,dispatch=0;
      const repeats=[];
      function record(raw,workdir,scope='') {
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
        const hash=id(key+'\0'+scope), previous=last.get(hash);
        if (previous>since && previous<=at && modified<=previous) repeats.push(previous);
        last.set(hash,at);
      }
      function action(name,args) {
        if (name==='exec_command'&&typeof args.cmd==='string') {
          if (m.turn) actions|=wakeActions(args.cmd,m.turn[1]);
          if (purpose===unknown) purpose=classify(args.cmd);
          if (!args.workdir||typeof args.workdir==='string') waits+=shell(args.cmd,args.workdir,record);
        } else if (name==='apply_patch') purpose=classify(args.input??'',true);
        else if (name==='wait'||name==='wait_cell') {
          if ('cell_id' in args&&args.terminate!==true) cells++;
          if (purpose===unknown) purpose=status;
        } else if (name==='write_stdin') {
          if ('session_id' in args&&(!('chars' in args)||args.chars==='')) stdin++;
          if (purpose===unknown) purpose=status;
        } else if (name==='clock__sleep'||name==='sleep') waits+=short(args.duration_ms);
        else if (name==='wait_agent') waits+=short(args.timeout_ms??30000);
      }
      try {
        if (end-i>2*1024*1024) throw Error('Oversized tool invocation');
        const call=JSON.parse(data.toString('utf8',i,end)).payload;
        const name=call.name?.replace(/^(?:functions|clock|collaboration)\./,'');
        if (name==='exec') {
          wrapped(call.input,action);
          // Session-local shell helpers may take a literal command argument.
          // Match it for purpose only, never for file reads or wait counts.
          if (purpose===unknown) purpose=classify(call.input);
        } else {
          if (['spawn_agent','wait_agent','interrupt_agent','send_message','followup_task','list_agents'].includes(name)) purpose=agents;
          if (name==='spawn_agent') dispatch=1;
          if (name==='followup_task') dispatch=2;
          if (name==='apply_patch') action(name,call);
          else if (['exec_command','write_stdin','wait','wait_cell','clock__sleep','sleep','wait_agent'].includes(name))
            action(name,(typeof call.arguments==='string'?JSON.parse(call.arguments):call.arguments)??{});
        }
      } catch { purpose=unknown; }
      if (m.turn&&actions) {
        m.turn[2]++;
        m.turn[4]|=actions;
      }
      m.steps.push(coordinator&&purpose===agents?[at,purpose,dispatch]:[at,purpose]);
      m.batch[0]++;
      if ([tests,edit,project].includes(purpose)) m.batch[1]++;
      if (waits||cells||stdin||repeats.length) m.events.push([at,waits,cells,stdin,...repeats]);
    }
    if (coordinator) recent=m.recent;
    m.reads=[...last].filter(([,at])=>at>since && at<=now);
    for (const [,purpose] of m.steps) purposes[purpose]++;
    for (const [index,start] of starts.entries()) {
      const row=activity[index];
      if (cursor.missingInputAt>start&&cursor.missingInputAt<=now) row.missing=true;
      for (const [at,input,work] of calls) {
        if (at<=start) continue;
        row.total+=input;
        if (coordinator) { row.coord+=input; row.coordCalls++; }
        row.work+=work??NaN;
      }
      for (const [at,waits,cells,stdin,...repeats] of m.events) {
        if (at<=start) continue;
        row.waits+=waits;
        row.cells+=cells;
        row.stdin+=stdin;
        row.rereads+=repeats.filter(previous=>previous>start).length;
      }
      if (coordinator) {
        for (const [at,purpose,dispatch,share] of m.steps) {
          if (at<=start||purpose!==agents) continue;
          // Legacy steps cannot distinguish starts from waits. Let them age
          // out naturally without rereading the log or claiming zero starts.
          if (dispatch===undefined) row.starts=row.followups=NaN;
          if (dispatch===1) row.starts++;
          if (dispatch===2) row.followups++;
          if (dispatch) row.dispatchInput+=share??NaN;
        }
        const keys=new Set();
        for (const [at,key,count,models] of m.wakes) {
          if (at<=start||keys.has(key)) continue;
          keys.add(key);
          row.wakes++;
          row.calls+=count||NaN;
          row.models+=models||NaN;
          row.maxSteps=Math.max(row.maxSteps,models);
        }
      }
    }
  }
  if (coordinators!==1) for (const row of activity) row.coord=row.calls=row.wakes=null;
  return {efficiency:[activity[0].waits,activity[0].rereads],purposes,activity:seen.size?activity:undefined,
    recentWakes:coordinators===1?recent:undefined};
}
