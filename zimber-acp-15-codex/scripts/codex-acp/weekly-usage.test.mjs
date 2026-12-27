import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,mkdtempSync,writeFileSync,unlinkSync,rmdirSync,truncateSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sampleWeekly,sessionCache,usageLine} from './weekly-usage.mjs';
import {counters} from './round-report.mjs';
import {countActivity} from './round-efficiency.mjs';

const now=1800000000000,hour=3600000,reset=now+hour;
const limit={window_minutes:10080,used_percent:85,resets_at:reset/1000};
const token=(key,value,id='codex')=>JSON.stringify({timestamp:new Date(now).toISOString(),
  type:'event_msg',payload:{type:'token_count',rate_limits:{limit_id:id,[key]:value}}})+'\n';

test('only Codex weekly limits from token_count, latest timestamp across files',()=>{
  const points=new Map();
  for (const key of ['primary','secondary']) {
    sampleWeekly(token(key,limit),now,points);
    sampleWeekly(token(key,{...limit,used_percent:10}),now-1,points);
    assert.equal([...points.values()].at(0)[1],85);
    points.clear();
  }
  for (const value of [token('primary',limit,'other'),token('primary',{...limit,window_minutes:300}),
    token('primary',{...limit,used_percent:110})]) sampleWeekly(value,now,points);
  assert.equal(points.size,0);
});

test('weekly thresholds, honest gaps, stale observations and reset',()=>{
  const line=(n,ts=now,first=[now-hour,83,reset])=>usageLine([first,[ts,n,reset]],now);
  for (const n of [84.9,85,92,94.99]) assert.doesNotMatch(line(n),/NO NEW|SAVE/);
  assert.match(line(85),/85% used .*2.00 pp\/h/);
  for (const n of [95,95.01,100]) assert.match(line(n),/NO NEW WORK .*only the worker closest to merge.*commit finished paths and update cards.*short status note and stop/);
  assert.match(line(95,now-600000),/stale .*unavailable .*NO NEW WORK/);
  assert.match(line(1),/reset/);
  assert.match(line(92,now,[now-hour,82,now-1]),/reset/);
  assert.match(usageLine([[now,70,reset]],now),/sparse/);
  assert.match(usageLine([],now),/unavailable/);
  assert.match(usageLine([[now,99,reset]],reset),/unavailable .*reset$/);
});

test('one input per call across incremental reads, multiple sessions and rolling expiry',t=>{
  const dir=mkdtempSync(join(tmpdir(),'acp-inputs-')),file=join(dir,'a'),other=join(dir,'b');
  t.after(()=>{unlinkSync(file);unlinkSync(other);rmdirSync(dir);});
  const event=(at,total,input)=>JSON.stringify({timestamp:new Date(at).toISOString(),
    type:'event_msg',payload:{type:'token_count',info:{
      total_token_usage:{total_tokens:total},
      last_token_usage:{input_tokens:input,cached_input_tokens:42,total_tokens:999}}}})+'\n';
  writeFileSync(file,event(now-hour-1,1000,90)+event(now,1000,90)+event(now,2000,100));
  writeFileSync(other,event(now-1000,2000,400));
  let state;
  function read(at) {
    const cache=sessionCache(state?.sessionCache);
    for (const [path,id] of [[file,'1'],[other,'2']]) {
      const {data,cursor,points}=cache.read(path,id);
      counters(data,at-hour,at,[],undefined,cursor,points);
    }
    state=cache.finish(at);
    return state.contextCalls;
  }
  assert.deepEqual(read(now),{sum:500,count:2});
  appendFileSync(file,event(now+1,2000,100)+event(now+2,3000,100)+event(now+3,4000,undefined));
  assert.deepEqual(read(now+3),{sum:600,count:3});
  assert.deepEqual(read(now+hour+1),{sum:100,count:1});
  assert.deepEqual(read(now+hour+3),{sum:0,count:0});
});

test('a large coordinator log needs a bounded complete window, then resumes from the absolute cursor',t=>{
  const dir=mkdtempSync(join(tmpdir(),'acp-window-')),file=join(dir,'root');
  t.after(()=>{unlinkSync(file);rmdirSync(dir);});
  const event=(at,total)=>JSON.stringify({timestamp:new Date(at).toISOString(),ordinal:1,
    type:'event_msg',payload:{type:'token_count',info:{
      total_token_usage:{total_tokens:total},last_token_usage:{input_tokens:178000,total_tokens:180000}}}})+'\n';
  writeFileSync(file,'');
  truncateSync(file,128*1024*1024);
  appendFileSync(file,'\n');
  assert.throws(()=>sessionCache().read(file,'root'),/Missing local metadata/);
  assert.throws(()=>sessionCache().read(file,'root',now),/Incomplete coordinator window/);
  appendFileSync(file,event(now-66*60000,200000)+event(now-1000,200000)+event(now,400000));
  let state;
  for (const n of [1,2]) {
    const cache=sessionCache(state?.sessionCache);
    const {cursor,points,data}=cache.read(file,'root',now+n);
    assert.ok(cursor.partial);
    assert.ok(data.length<1024);
    counters(data,now+n-hour,now+n,[],undefined,cursor,points);
    assert.equal(cursor.offset,statSync(file).size);
    const {activity}=countActivity([[file,{cursor,data,coordinator:true}]],now+n,dir);
    assert.equal(activity[1].coordCalls,n);
    assert.equal(activity[1].coord,178000*n);
    state=cache.finish(now+n);
    if(n===1) appendFileSync(file,event(now+2,600000));
  }
});

test('published cursor reads only the new complete lines and preserves moving counts',t=>{
  const dir=mkdtempSync(join(tmpdir(),'acp-usage-')),file=join(dir,'fixture');
  t.after(()=>{unlinkSync(file);rmdirSync(dir);});
  const sample=token('primary',limit);
  const output=JSON.stringify({timestamp:new Date(now).toISOString(),type:'response_item',
    payload:{type:'function_call_output',output:sample}})+'\n';
  writeFileSync(file,output+sample.slice(0,8));
  let state;
  for (const [size,elapsed] of [[output.length+8,0],[sample.length,1],[0,hour+1]]) {
    const cache=sessionCache(state?.sessionCache);
    const {data,cursor,points}=cache.read(file,'01');
    assert.equal(data.length,size);
    const meter={total:0};
    const result=counters(data,now+elapsed-hour,now+elapsed,[],meter,cursor,points);
    assert.equal(meter.total,output.length);
    assert.equal(result.bytes,elapsed>hour?0:output.length);
    state=cache.finish(now+elapsed);
    assert.equal(state.weekly.length,elapsed?1:0);
    if (!elapsed) appendFileSync(file,sample.slice(8));
  }
});
