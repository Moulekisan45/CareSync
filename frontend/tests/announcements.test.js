import test from 'node:test';
import assert from 'node:assert/strict';
import {announcer,voiceFor} from '../src/utils/announcements.js';
test('local speech respects language, mute, repeats, order and reconnect snapshots',()=>{
  const spoken=[],errors=[],voices=[{lang:'en-IN',localService:true},{lang:'ta-IN',localService:false}];
  assert.equal(voiceFor(voices,'ta'),undefined);
  const audio=announcer({getVoices:()=>voices,cancel(){},speak:u=>spoken.push(u)},text=>({text}),l=>errors.push(l));
  const emit=(id,type='queue.changed')=>audio.receive({id,type,data:{current:'A-00'+id,room:3,call:{id}}});
  emit(1);
  audio.configure({enabled:true,mode:'ta',volume:1});emit(2);
  assert.deepEqual(errors,['ta']);assert.equal(spoken.length,0);
  voices.push({lang:'ta-IN',localService:true});
  audio.configure({enabled:true,mode:'both',volume:.5});
  emit(3);emit(3);emit(1);emit(4,'snapshot');
  assert.deepEqual(spoken.map(s=>s.lang),['ta-IN','en-IN']);
  assert.match(spoken[0].text,/வரிசை எண்/);assert.match(spoken[1].text,/room 3/);
  audio.repeat();assert.equal(spoken.length,4);
  audio.configure({enabled:false});emit(5);audio.repeat();assert.equal(spoken.length,4);
});

test('speech stays bounded, handles failed voices and stops obsolete calls',()=>{
  const pending=[],errors=[];
  const synth={
    getVoices:()=>[{lang:'en-IN',localService:true},{lang:'ta-IN',localService:true}],
    cancel(){pending.length=0;},
    speak(u){pending.push(u);}
  };
  const audio=announcer(synth,text=>({text}),lang=>errors.push(lang));
  audio.configure({enabled:true,mode:'both',volume:0.4});
  const emit=(id,current)=>audio.receive({id,type:'queue.changed',data:{current,room:2,call:current?{id}:null}});
  emit(1,'A-002');
  for(let n=0;n<10;n++)audio.repeat();
  assert.deepEqual(pending.map(x=>x.lang),['ta-IN','en-IN']);
  emit(2,'B-003');
  assert.equal(pending.length,2);
  assert.match(pending[1].text,/B +0 0 3/);
  assert.equal(pending[1].volume,0.4);
  pending[0].onerror({error:'synthesis-failed'});
  assert.deepEqual(errors,['ta']);
  emit(3,null);
  assert.equal(pending.length,0);
  synth.speak=()=>{throw Error('Mock voice failure');};
  audio.configure({enabled:true,mode:'en',volume:1});
  emit(4,'A-004');
  assert.deepEqual(errors,['ta','en']);
});
