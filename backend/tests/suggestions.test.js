const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rank,distance}=require('../services/hospitalSuggestions');
const {fixture}=require('./helpers/flowFixture');
const {addDaysToDateStr}=require('../utils/time');
test('preferences, missing data, ties and straight line distances',()=>{
  const rows=[{id:1,early:500,wait:null,distance:null,capacity:1},{id:2,early:540,wait:5,distance:10,capacity:4}];
  for(const sort of ['recommended','distance','wait'])assert.equal(rank(rows,sort)[0].id,2);
  assert.equal(rank(rows,'early')[0].id,1);
  assert.equal(rank(rows,'recommended',{early:100,distance:0,capacity:0,wait:0})[0].id,1);
  assert.equal(rank([{...rows[0],id:3},rows[0]])[0].id,1);
  assert.throws(()=>rank(rows,'recommended',{early:-1}));
  assert.equal(Math.round(distance({lat:0,lon:0},{lat:0,lon:1})),111);
});
test('suggestions filter actual online times without exposing location or reserving visits',async t=>{
  const f=await fixture(t),date=addDaysToDateStr(f.date,2);
  const find=(options={},actor=f.patient)=>f.post('/flow/suggestions',actor,{date,specialty:'General Medicine',...options});
  const result=await find();
  assert.equal(result.status,200);
  const row=result.data[0];
  assert.equal(row.wait,null);assert.equal(row.id,f.h);
  assert.equal((await find({specialty:'ENT'})).data.length,0);
  assert.equal((await find({maxKm:5})).status,400);
  assert.equal((await find({district:'Unknown'})).data.length,0);
  assert.equal((await find({},f.staff)).status,403);
  assert.equal((await find({origin:{lat:20,lon:75},maxKm:3})).data.length,0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM appointments').get().n,0);
  const visit={doctor_id:row.doctor_id,time_slot:row.time,appointment_date:date};
  const booking=await f.post('/appointments',f.patient,visit);
  assert.equal(booking.status,201,JSON.stringify(booking.data));
  assert.equal((await find({time:row.time})).data.length,0);
  assert.notEqual((await f.post('/appointments',f.patient,visit)).status,201);
});

test('single-factor scores, valid radius, free-only filter and closure use live clinic data',async t=>{
  const f=await fixture(t),date=addDaysToDateStr(f.date,3);
  const rows=[{id:1,early:550,capacity:3,wait:7,distance:4},{id:2,early:545,capacity:1,wait:18,distance:1}];
  for(const [factor,id] of Object.entries({capacity:1,wait:1,distance:2,early:2})){
    const weights={early:0,distance:0,capacity:0,wait:0};
    weights[factor]=1;
    assert.equal(rank([...rows],'recommended',weights)[0].id,id);
  }
  const find=options=>f.post('/flow/suggestions',f.patient,{date,specialty:'General Medicine',...options});
  f.db.prepare('INSERT INTO demo_locations VALUES(?,?,?)').run(f.h,13,80);
  const origin={lat:13.01,lon:80};
  const nearby=await find({origin,maxKm:2});
  assert.equal(nearby.status,200);
  assert.equal(nearby.data[0].distance,1.1);
  assert.doesNotMatch(JSON.stringify(nearby.data),/"lat"|"lon"|patient_id|user_id|13\.01/);
  assert.deepEqual((await find({origin,maxKm:1})).data,[]);
  for(const input of [{date:[]},{origin:{lat:95,lon:42}},{time:'25:00'},{weights:{early:0,capacity:0,distance:0,wait:0}}])
    assert.equal((await find(input)).status,400);
  f.db.prepare('UPDATE doctor_profiles SET consultation_fee=100 WHERE id=?').run(f.doc);
  assert.deepEqual((await find({free:true})).data,[]);
  f.db.prepare('UPDATE hospitals SET is_active=0 WHERE id=?').run(f.h);
  assert.deepEqual((await find({})).data,[]);
});
