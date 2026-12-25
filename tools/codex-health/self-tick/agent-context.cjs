// Prints the last-call context of every subagent transcript written in the last 40 minutes. Over 300k (the hand-off limit) it says so; OVER, which wakes the
// coordinator, comes only past 450k: a helper that is about to finish must not wake anybody.
const fs=require('fs'),path=require('path');
const root=process.env.ACP_CLAUDE_PROJECTS||path.join(require('os').homedir(),'.claude','projects');const now=Date.now();
for(const proj of fs.readdirSync(root)){
  const pd=path.join(root,proj);let sessions=[];try{sessions=fs.readdirSync(pd);}catch{continue;}
  for(const s of sessions){const sd=path.join(pd,s,'subagents');let files=[];try{files=fs.readdirSync(sd).filter(f=>f.endsWith('.jsonl'));}catch{continue;}
    for(const f of files){const fp=path.join(sd,f);const st=fs.statSync(fp);if(now-st.mtimeMs>40*60000)continue;
      try{const m=JSON.parse(fs.readFileSync(fp.replace(/\.jsonl$/,'.meta.json'),'utf8'));if(m.finished)continue;}catch{}
      const L=fs.readFileSync(fp,'utf8').trim().split('\n');let u;
      for(let i=L.length-1;i>=0&&!u;i--){try{const o=JSON.parse(L[i]);u=o.message&&o.message.usage;}catch{}}
      const k=u?Math.round(((u.input_tokens||0)+(u.cache_read_input_tokens||0)+(u.cache_creation_input_tokens||0))/1000):0;
      console.log(`   ${k>450?'OVER ':k>=300?'over 300k ':''}${proj.replace('c--','')} ${f.replace('agent-','').replace('.jsonl','')} ${k}k (written ${Math.round((now-st.mtimeMs)/60000)} min ago)`);}}}
