import {closeSync,lstatSync,openSync,readSync} from 'node:fs';
import {deflateRawSync,inflateRawSync} from 'node:zlib';

const minute=60000, hour=60*minute;
export const weeklyStop=95;

// Rate-limit refreshes repeat the last model usage. A new cumulative total
// identifies a call within one rollout, even when two inputs have equal size.
// Retain the high-water mark beyond the window to reject old refreshes.
export function sampleCall(meta,at,now,cursor) {
  const total=Number(/"total_token_usage":\{[^{}]*?"total_tokens":(\d+)(?:,|\})/.exec(meta)?.[1]);
  if (!Number.isSafeInteger(total)||total<=(cursor.callTotal??0)) return;
  cursor.callTotal=total;
  if (at<=now-hour||at>now) return;
  // input_tokens already includes cached_input_tokens. Output is excluded.
  const input=Number(/"last_token_usage":\{[^{}]*?"input_tokens":(\d+)(?:,|\})/.exec(meta)?.[1]);
  if (Number.isSafeInteger(input)&&input>0) {
    const call=[at,input];
    (cursor.calls??=[]).push(call);
    return call;
  }
  cursor.missingInputAt=at;
}

export function contextLine({sum,count}={}) {
  const known=Number.isSafeInteger(count)&&count>0&&Number.isSafeInteger(sum)&&sum>0;
  return 'avg input='+(known?Math.round(sum/count):'?')+' tok/call ('+(known?count:0)+' calls/60m)';
}

// Called only for a token_count envelope. A weekly window can be the primary
// or the secondary limit. Keep conflicting windows visible to the stop guard.
export function weeklyWindows(meta,at) {
  const rates=meta.split('"rate_limits":{')[1];
  if (!rates || !/"limit_id":"codex"/.test(rates)) return [];
  const windows=[];
  for (const [,window] of rates.matchAll(/"(?:primary|secondary)":\{([^{}]*)\}/g)) {
    if (!/"window_minutes":10080(?:,|$)/.test(window)) continue;
    const used=Number(/"used_percent":(\d+(?:\.\d+)?)(?:,|$)/.exec(window)?.[1]);
    const reset=1000*Number(/"resets_at":(\d+)(?:,|$)/.exec(window)?.[1]);
    windows.push(used<=100 && Number.isSafeInteger(reset) && reset>at ? [at,used,reset] : null);
  }
  return windows;
}

// Keep the latest numeric observation per minute.
export function sampleWeekly(meta,at,points) {
  for (const point of weeklyWindows(meta,at)) {
    if (!point) continue;
    const slot=Math.floor(at/minute);
    if (!points.has(slot)||at>points.get(slot)[0]) points.set(slot,point);
  }
}

export function usageLine(points=[],now) {
  const samples=points.filter(([at])=>at<=now).sort((a,b)=>a[0]-b[0]);
  const latest=samples.at(-1), label='CODEX weekly ';
  if (!latest) return label+'unavailable | 60m unavailable';
  const [at,used,reset]=latest;
  if (reset<=now) return label+'unavailable | 60m reset';
  const gate=used>=weeklyStop
    ? ' | NO NEW WORK | Keep only the worker closest to merge. Others stop safely, commit finished paths and update cards. Review and land that work, write one short status note and stop.'
    : '';
  const age=Math.ceil((now-at)/minute);
  if (age>5) return label+used+'% used (stale '+age+'m) | 60m unavailable'+gate;
  const target=now-hour;
  const base=samples.filter(([time])=>Math.abs(time-target)<=5*minute)
    .sort(([a],[b])=>Math.abs(a-target)-Math.abs(b-target))[0];
  const changed=samples.some(([time,value,end])=>time>=(base?.[0]??target)&&(end!==reset||value>used));
  const span=base&&Math.round((at-base[0])/minute);
  const pace=changed?'reset':!base?'sparse':((used-base[1])*hour/(at-base[0])).toFixed(2)+' pp/h'+
    (span===60?'':' ('+span+'m sampled)');
  return label+used+'% used | 60m '+pace+gate;
}

// Part of the existing atomic round state. Store numeric counters, event
// times and byte positions only. Never save a partial line or session text.
export function sessionCache(encoded) {
  let prior={};
  if (encoded) {
    try { prior=JSON.parse(inflateRawSync(Buffer.from(encoded,'base64'),{maxOutputLength:2097152})); }
    catch { /* a lost cache starts a new measurement */ }
  }
  const files={},points=new Map(prior.points);
  function read(path,key,roundAt) {
    const stat=lstatSync(path);
    const large=stat.size>128*1024*1024;
    if (!stat.isFile()||large&&(!Number.isSafeInteger(roundAt)||stat.nlink!==1))
      throw Error('Missing local metadata');
    const saved=prior.files?.[key];
    const cursor=saved?.birth===stat.birthtimeMs&&saved.offset<=stat.size ? saved :
      {birth:stat.birthtimeMs,offset:0};
    // Long-lived coordinator only. Bound a cold read, then resume at the
    // absolute byte cursor. Require a pre-window cumulative counter to avoid
    // counting a rate refresh as a new call or publishing a truncated hour.
    const cold=large&&stat.size-cursor.offset>24*1024*1024;
    if (cold) cursor.offset=stat.size-24*1024*1024;
    let data=Buffer.alloc(stat.size-cursor.offset);
    if (data.length) {
      const fd=openSync(path,'r');
      try {
        for (let n=0;n<data.length;) {
          const count=readSync(fd,data,n,data.length-n,cursor.offset+n);
          if (!count) throw Error('Session shortened');
          n+=count;
        }
      } finally { closeSync(fd); }
    }
    if (cold) {
      let baseline=-1;
      for (let i=data.indexOf(10)+1,end; i>0&&i<data.length; i=end+1) {
        end=data.indexOf(10,i);
        if (end<0) break;
        const head=data.toString('latin1',i,Math.min(end,i+2048));
        const at=Date.parse(/^\{"timestamp":"([\dT:.Z-]+)",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"token_count"/.exec(head)?.[1]);
        if (at>roundAt-65*minute) break;
        if (Number.isFinite(at)&&/"total_token_usage":\{[^{}]*?"total_tokens":[1-9]\d*(?:,|\})/.test(head)) baseline=i;
      }
      if (baseline<0) throw Error('Incomplete coordinator window');
      data=data.subarray(baseline);
      files[key]={birth:stat.birthtimeMs,offset:stat.size-data.length,partial:true};
      return {data,cursor:files[key],points};
    }
    files[key]=cursor;
    return {data,cursor,points};
  }
  function finish(now) {
    const since=Math.floor((now-65*minute)/minute);
    let last=-Infinity;
    for (const slot of points.keys()) last=Math.max(last,slot);
    for (const slot of points.keys()) if (slot<since&&slot!==last) points.delete(slot);
    const contextCalls={sum:0,count:0};
    for (const cursor of Object.values(files)) {
      if (!cursor.calls) continue;
      cursor.calls=cursor.calls.filter(([at])=>at>now-hour&&at<=now);
      for (const [,input] of cursor.calls) {
        contextCalls.sum+=input;
        contextCalls.count++;
      }
    }
    const encoded=deflateRawSync(JSON.stringify({files,points:[...points]})).toString('base64');
    return {weekly:[...points.values()],contextCalls,sessionCache:encoded};
  }
  return {read,finish};
}
