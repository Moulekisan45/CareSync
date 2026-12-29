const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./helpers/flowFixture');
const {signToken}=require('./helpers/testEnv');

test('specialist staff cannot use reception privileges and verifier changes revoke sessions',async t=>{
  const f=await fixture(t), admin=f.user('admin',f.h);
  const user=f.user('staff',f.h);
  f.db.prepare("INSERT INTO care_staff VALUES(?,'laboratory',0)").run(user);
  const token=signToken(user);
  assert.equal((await f.request('GET','/auth/me',{token})).data.user.role,'laboratory');
  assert.equal((await f.post('/queue/check-in',user,{appointment_id:f.visit()})).status,403);
  const patch=id=>f.request('PATCH','/admin/users/'+user,{token:signToken(id),body:{verifier:true}});
  assert.equal((await patch(f.user('admin',f.other))).status,403);
  assert.equal((await patch(admin)).status,200);
  assert.equal((await f.request('GET','/auth/me',{token})).status,401);
  assert.equal((await f.request('GET','/auth/me',{token:signToken(user,{session_version:1})})).data.user.verifier,1);
});
