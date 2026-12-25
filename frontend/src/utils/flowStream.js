// Only the Authorization header carries credentials. Each connection starts with a full snapshot.
export function subscribe(path, authorization, receive, state) {
  let stopped=false, timer, controller, watchdog, attempt=0;
  async function connect(){
    controller=new AbortController();
    const pulse=()=>{clearTimeout(watchdog);watchdog=setTimeout(()=>controller.abort(),25000);};
    pulse();
    try {
      const response=await fetch('/api/flow/'+path,{headers:{Authorization:authorization},signal:controller.signal,cache:'no-store'});
      if(stopped)return;
      if([401,403,404].includes(response.status)){state('denied');return;}
      if(!response.ok || !response.body)throw Error();
      const reader=response.body.getReader(),decoder=new TextDecoder();
      let buffer='', latest=-1;
      while(!stopped){
        const {done,value}=await reader.read();
        if(done)break;
        pulse();
        buffer+=decoder.decode(value,{stream:true});
        if(buffer.length>65536)throw Error();
        const parts=buffer.split('\n\n');
        buffer=parts.pop();
        for(const part of parts){
          const line=part.split('\n').find(l=>l.startsWith('data: '));
          if(!line || stopped)continue;
          const event=JSON.parse(line.slice(6));
          if(event.type==='ended'){state('ended');return;}
          if(event.id<latest || (event.id===latest && event.type!=='refresh'))continue;
          latest=event.id;attempt=0;
          state('live');receive(event);
        }
      }
    } catch { /* Snapshot polling remains available. */ }
    finally {clearTimeout(watchdog);controller.abort();}
    if(!stopped){
      state('offline');
      timer=setTimeout(connect,Math.min(30000,2000*2**attempt++));
    }
  }
  connect();
  return ()=>{stopped=true;clearTimeout(timer);clearTimeout(watchdog);controller?.abort();};
}
