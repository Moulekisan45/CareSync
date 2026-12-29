// Run independently with Node 22. No external services or existing database.
process.env.NODE_ENV='test';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {fixture}=require('../tests/helpers/flowFixture');
const {signToken}=require('../tests/helpers/testEnv');
const {duration,project,median,estimate}=require('../services/waitEstimate');
const {addDaysToDateStr}=require('../utils/time');
const {getDB,initializeDatabase,closeDB}=require('../db/database');
const {connectionCount,stopStreams}=require('../services/flowStream');
const {suggest}=require('../services/hospitalSuggestions');
const {directory}=require('../services/directory');
const clean=[];
const round=n=>+n.toFixed(3);
async function bench(label,fn,trials=30,warmup=5){
  const values=[];
  for(let i=-warmup;i<trials;i++){
    const begin=performance.now();
    await fn();
    if(i>=0)values.push(performance.now()-begin);
  }
  console.log(label,'max',round(Math.max(...values)),'n median p95',trials,round(median(values)),round(values.sort((a,b)=>a-b)[Math.ceil(.95*trials)-1]));
}
function evaluate(f){
  const profile=f.db.prepare('SELECT * FROM doctor_profiles WHERE id=?').get(f.doc);
  const errors=[],simple=[];
  const lengths=require('./wait-evaluation.cjs').original();
  for(let i=0;i<60;i++){
    const now=Date.parse(f.date+'T10:00:00+05:30')-(60-i)*3600000;
    const ahead=i%6+1;
    const actual=lengths.slice(i,i+ahead).reduce((a,b)=>a+b,0);
    const hist=duration(f.db,profile,now);
    assert.equal(hist.basis,i<5?'configured':'doctor');
    for(const [store,model] of [[errors,hist],[simple,{typical:15,basis:'configured'}]]){
      const r=project({...model,now:600,close:1200,ahead});
      store.push([Math.abs(r.minutes-actual),Number(actual>=r.min&&actual<=r.max)]);
    }
    const visit=f.visit(f.user('patient'),addDaysToDateStr(f.date,-4));
    f.db.prepare("UPDATE appointments SET status='completed',actual_start_at=?,actual_end_at=? WHERE id=?")
      .run(new Date(now).toISOString(),new Date(now+lengths[i]*60000).toISOString(),visit);
  }
  for(const [key,rows] of Object.entries({history:errors,configured:simple,cold:errors.slice(0,5),shift:errors.slice(36)})){
    const mean=fn=>round(rows.reduce((s,row)=>s+fn(row),0)/rows.length);
    console.log(key,{mae:mean(r=>r[0]),median:median(rows.map(r=>r[0])),rmse:round(Math.sqrt(mean(r=>r[0]**2))),coverage:mean(r=>r[1])});
  }
}
async function run(){
  console.log(process.version,os.platform(),os.cpus()[0].model,'trials median p95 ms');
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'caresync-bench-'));
  try{
    const file=path.join(folder,'synthetic.db');
    execFileSync(process.execPath,[path.join(__dirname,'flow-demo.cjs')],{env:{...process.env,CARESYNC_DB_PATH:file},stdio:'pipe'});
    initializeDatabase(file);
    assert.equal(getDB().prepare('SELECT count(*) n FROM doctor_profiles').get().n,110);
    const date='2035-01-01';
    await bench('directory110',()=>assert.equal(directory({date}).length,110));
    await bench('ranking',()=>assert.ok(suggest({date,specialty:'General Medicine',origin:{lat:13,lon:80}}).length));
  }finally{closeDB();fs.rmSync(folder,{recursive:true,force:true});}
  const f=await fixture({after:fn=>clean.push(fn)});
  evaluate(f);
  let id,owner,pass;
  const patients=Array.from({length:105},()=>f.user('patient'));
  const visits=patients.map(p=>f.visit(p));
  let index=0;
  const issue=async()=>{
    owner=patients[index];id=visits[index++];
    const r=await f.post('/flow/passes/'+id,owner);
    assert.equal(r.status,200);
    pass=r.data.code;
    return pass;
  };
  const codes=[];
  await bench('issue',async()=>codes.push(await issue()));
  const confirm=code=>f.post('/flow/scan',f.staff,{code,confirm:true});
  await bench('confirm',async()=>assert.equal((await confirm(codes.shift())).status,201));
  for(let i=0;i<35;i++)codes.push(await issue());
  await bench('four-way',async()=>{
    const code=codes.shift();
    const results=await Promise.all(Array.from({length:4},()=>confirm(code)));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,200,200,201]);
    assert.equal(new Set(results.map(r=>r.data.number)).size,1);
  });
  for(let i=0;i<35;i++)assert.equal((await confirm(await issue())).status,201);
  assert.equal(f.db.prepare('SELECT count(*) n FROM opd_queue').get().n,105);
  const at=Date.parse(f.date+'T09:00:00+05:30');
  await bench('estimate',()=>assert.ok(estimate(f.db,f.doc,f.date,10,false,at).estimate));
  await bench('queue105',()=>assert.equal(require('../services/opdQueueService').getLiveQueueStatus(f.doc,f.date,owner,id).waiting_count,105));
  const {key}=(await f.post('/flow/displays',f.staff,{doctor_id:f.doc,room:2})).data;
  const readers=await Promise.all([0,1,2,3].map(async i=>{
    const res=await fetch(f.baseUrl+'/api/flow/'+(i<2?'screen/events':'live/'+f.doc+'?appointment_id='+visits[i]),{
      headers:{Authorization:i<2?'Display '+key:'Bearer '+signToken(patients[i])},signal:AbortSignal.timeout(30000)});
    assert.equal(res.status,200);
    const reader=res.body.getReader();await reader.read();return reader;
  }));
  const delay=require('node:perf_hooks').monitorEventLoopDelay({resolution:10});
  delay.enable();
  await bench('four streams',async()=>{
    f.db.exec('UPDATE opd_queue SET priority_score=priority_score+1 WHERE id=1');
    await Promise.all(readers.map(async r=>{
      let data='';
      while(!data.includes('queue.changed')){
        const {done,value}=await r.read();assert.ok(!done);
        data+=new TextDecoder().decode(value);
      }
    }));
  },10,2);
  delay.disable();
  console.log('stream interval max event loop delay ms',round(delay.max/1e6));
  await Promise.all(readers.map(r=>r.cancel()));
  await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(connectionCount(),0);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  console.log('peak RSS KiB',process.resourceUsage().maxRSS,'streams remaining',connectionCount());
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  stopStreams();for(const fn of clean)await fn();
});
