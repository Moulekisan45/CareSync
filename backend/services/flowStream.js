const {HttpError}=require('../middleware/errors');
const {getDB}=require('../db/database');
const {getHospitalTodayDateStr}=require('../utils/time');
const clients=new Set();

// Only committed revision numbers are visible between synchronous SQLite transactions.
function stream(res, scope, authorize, snapshot) {
  if(clients.size>=128 || [...clients].filter(c=>c.key===scope.key).length>=8)
    throw new HttpError(429,'Too many live connections.');
  const client={key:scope.key,end:()=>res.end()};
  let revision=null,last=0,timer;
  function close(){
    clearInterval(timer);
    clients.delete(client);
  }
  function tick(){
    try {
      if(scope.date!==getHospitalTodayDateStr() || !authorize()) return res.end('data: {"type":"ended"}\n\n');
      const row=getDB().prepare('SELECT revision FROM flow_revision WHERE doctor_id=? AND queue_date=?')
        .get(scope.doctor,scope.date);
      const id=row?.revision||0;
      const now=Date.now();
      if(id!==revision || now-last>=30000){
        const event={id,type:revision===null?'snapshot':id===revision?'refresh':'queue.changed',
          timestamp:new Date(now).toISOString(),data:snapshot()};
        if(!res.write('id: '+id+'\ndata: '+JSON.stringify(event)+'\n\n')) return res.end();
        revision=id;
        last=now;
      } else if((now-last)%10000<1000) res.write(': heartbeat\n\n');
    } catch (error) {
      // Revoked credentials must end the session instead of triggering offline retries.
      if([401,403,404].includes(error.statusCode ?? error.status))
        return res.end('data: {"type":"ended"}\n\n');
      res.end();
    }
  }
  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
  clients.add(client);
  res.once('close',close);
  timer=setInterval(tick,1000);
  timer.unref();
  tick();
}
function stopStreams(){for(const client of clients) client.end();}
module.exports={stream,stopStreams,connectionCount:()=>clients.size};
