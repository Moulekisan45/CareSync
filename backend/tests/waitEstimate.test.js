const {test}=require('node:test');
const assert=require('node:assert/strict');
const {project,median}=require('../services/waitEstimate');
test('wait projection includes active remainder, interruptions, delays and closing',()=>{
  const args={typical:15,now:600,close:710,ahead:0};
  assert.equal(project(args).min,0);
  assert.equal(project({...args,ahead:2,elapsed:10,breaks:[[615,625]]}).minutes,45);
  assert.equal(project({...args,elapsed:30}).minutes,3);
  assert.equal(project({...args,delay:17}).minutes,17);
  const delayed=project({...args,delay:17,breaks:[[615,625]]});
  assert.deepEqual([delayed.min,delayed.minutes,delayed.max],[25,25,30]);
  assert.equal(project({...args,delay:17,breaks:[[615,625]],close:625}),null);
  assert.equal(project({...args,elapsed:NaN}),null);
  assert.equal(project({...args,ahead:9}),null);
  assert.equal(median([8,10,14,90]),12);
  for(let ahead=0;ahead<7;ahead++){
    const r=project({...args,ahead});
    assert.ok(r.min>=0 && r.min<=r.minutes && r.max>=r.minutes);
  }
});

test('only eligible local history affects estimates and department fallback stays hospital scoped',async t=>{
  const {fixture}=require('./helpers/flowFixture');
  const {duration,estimate}=require('../services/waitEstimate');
  const f=await fixture(t);
  const at=Date.parse(f.date+'T10:00:00+05:30');
  const doc=f.db.prepare('SELECT * FROM doctor_profiles WHERE id=?').get(f.doc);
  const add=(n,end=at-3600000)=>{
    f.db.prepare("UPDATE appointments SET status='completed',actual_start_at=?,actual_end_at=? WHERE id=?")
      .run(new Date(end-n*60000).toISOString(),new Date(end).toISOString(),f.visit(f.user('patient')));
  };
  for(const n of [1,-1,130,10,11,12,13])add(n);
  add(20,at+3600000);add(20,at-29*86400000);
  assert.equal(duration(f.db,doc,at).basis,'configured');
  add(19);
  assert.deepEqual(duration(f.db,doc,at),{basis:'doctor',typical:12});
  assert.equal(duration(f.db,{...doc,id:999},at).basis,'department');
  assert.equal(duration(f.db,{...doc,id:999,hospital_id:f.other},at).basis,'configured');
  assert.equal(estimate(f.db,f.doc,f.date,1,true,at).estimate,null);
  assert.equal(estimate(f.db,f.doc,f.date,1,false,at,0,duration).estimate.minutes,12+doc.buffer_mins);
  const live=estimate(f.db,f.doc,f.date,1,false,at).estimate;
  assert.equal(live.basis,'configured');
  assert.equal(live.minutes,doc.consultation_duration_mins+doc.buffer_mins);
  assert.equal(estimate(f.db,f.doc,f.date,1,false,at+86400000).estimate,null);
});

test('chronological comparison keeps the original targets and validation boundaries',()=>{
  const {original,train,replay,stats,predict}=require('../scripts/wait-evaluation.cjs');
  const series=original();
  const {params,validation}=train([series.slice(0,42)]);
  assert.equal(validation.length,15);
  for(const r of validation){
    assert.ok(r.i>=24 && r.i+r.context.ahead<=42);
    assert.deepEqual(r.history,series.slice(0,r.i));
  }
  const all=replay([series],15,0,60,68);
  assert.equal(stats(all,'median')[0],13.55);
  assert.equal(stats(all,'configured')[0],10.7);
  const changed=series.map((n,i)=>i>=42?n+5:n);
  assert.deepEqual(train([changed]).params,params);
  for(const name of ['mean','median','trimmed','doctor','department','ewma','hybrid']){
    const first=replay([changed],15,42,60,68)[0];
    assert.deepEqual(predict(first,name,params[name]),predict(all[42],name,params[name]));
    assert.equal(predict(all[0],name,params[name]).minutes,15);
  }
});
