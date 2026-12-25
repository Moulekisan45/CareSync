import {useEffect,useState,useMemo} from 'react';
import {subscribe} from '../utils/flowStream';
import {announcer,voiceFor} from '../utils/announcements';

export default function QueueDisplay(){
  const [key,setKey]=useState(''),[data,setData]=useState(null),[status,setStatus]=useState('connecting');
  const [mode,setMode]=useState('both'),[enabled,setEnabled]=useState(false),[volume,setVolume]=useState(.8);
  const [voices,setVoices]=useState([]),[failed,setFailed]=useState('');
  const synth=window.speechSynthesis;
  const audio=useMemo(()=>announcer(synth,text=>new SpeechSynthesisUtterance(text),setFailed),[synth]);
  useEffect(()=>{
    const update=()=>setVoices(synth?.getVoices()||[]);
    update();synth?.addEventListener('voiceschanged',update);
    return ()=>synth?.removeEventListener('voiceschanged',update);
  },[synth]);
  useEffect(()=>{audio.configure({enabled,volume,mode});},[enabled,volume,mode,audio]);
  useEffect(()=>{
    if(!key)return;
    let live=false,closed=false,expires;
    const controller=new AbortController();
    const auth='Display '+key;
    const reset=()=>{closed=true;setKey('');setData(null);setStatus('denied');setEnabled(false);audio.clear();};
    function show(item){
      setData(item);
      clearTimeout(expires);expires=setTimeout(reset,Math.max(0,item.expires-Date.now()));
    }
    async function poll(){
      if(live||closed)return;
      try{
        const r=await fetch('/api/flow/screen',{headers:{Authorization:auth},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
        if(closed||live)return;
        if(r.status===403)return reset();
        if(!r.ok)throw Error();
        const item=await r.json();
        if(!live&&!closed){show(item);setStatus('polling');}
      }catch{if(!closed&&!live)setStatus('offline');}
    }
    const stop=subscribe('screen/events',auth,event=>{show(event.data);audio.receive(event);},s=>{
      live=s==='live';setStatus(s);
      if(s==='denied'||s==='ended')reset();
      if(s==='offline'){audio.clear();poll();}
    });
    const timer=setInterval(poll,10000);
    return ()=>{closed=true;controller.abort();stop();clearInterval(timer);clearTimeout(expires);audio.clear();};
  },[key,audio]);
  if(!key)return <main className="page-wrap"><form className="card mx-auto max-w-md space-y-4" onSubmit={e=>{
    e.preventDefault();setStatus('connecting');setKey(e.target.elements.pair.value.trim());
  }}>
    <h1 className="text-xl font-bold">Waiting area · காத்திருப்புப் பகுதி</h1>
    {status==='denied' && <p role="alert">Access ended. Pair again. · மீண்டும் இணைக்கவும்.</p>}
    <label className="block">Display code · திரைக் குறியீடு<input className="input-field" type="password" autoComplete="off" name="pair" required pattern="[A-Za-z0-9_-]{43}"/></label>
    <button className="btn-primary">Connect · இணைக்கவும்</button>
  </form></main>;
  const disconnect=<button className="btn-secondary" onClick={()=>{setKey('');setData(null);setEnabled(false);}}>Disconnect · துண்டிக்கவும்</button>;
  const states={open:'Open · செயல்படுகிறது',closed:'Closed · மூடப்பட்டுள்ளது',paused:'Paused · நிறுத்தப்பட்டுள்ளது',break:'Break · இடைவேளை',unavailable:'Unavailable · கிடைக்கவில்லை'};
  return <main className="min-h-screen bg-slate-950 text-white p-5 md:p-10 space-y-6 break-words">
    <p role="status">{{live:'Live · நேரலை',connecting:'Connecting · இணைக்கிறது',offline:'Offline · பழைய தகவல்',polling:'Periodic updates · அவ்வப்போது புதுப்பிப்பு'}[status]}</p>
    {!data && disconnect}
    {data && <>
      <h1 className="!text-white text-2xl md:text-4xl font-bold">{data.hospital} · {data.department}</h1>
      <p className="text-xl md:text-3xl">Room / அறை {data.room} · {states[data.state]} · {data.date}</p>
      <section className="text-center py-6 bg-teal-950 rounded-xl">
        <h2 className="!text-white text-2xl md:text-4xl">Now serving · தற்போது அழைக்கப்பட்ட எண்</h2>
        <p aria-live="polite" className="text-teal-200 font-bold text-[clamp(2rem,9vw,10rem)]">{data.current||'—'}</p>
      </section>
      <div className="grid md:grid-cols-2 gap-4 text-xl md:text-3xl">
        <p>Next · அடுத்து<br/>{data.upcoming.join(' · ')||'—'}</p>
        <p>Recent · சமீபத்தில் அழைத்தவை<br/>{data.recent.join(' · ')||'—'}</p>
      </div>
      <p>Updated · புதுப்பித்த நேரம் {new Date(data.updated_at).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>
      <div className="card text-slate-900 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" onClick={()=>{setFailed('');setEnabled(!enabled);}}>{enabled?'Mute · நிறுத்து':'Enable audio · ஒலி இயக்கவும்'}</button>
          <label>Language · மொழி<select className="input-field" value={mode} onChange={e=>setMode(e.target.value)}>
            <option value="ta">தமிழ்</option><option value="en">English</option><option value="both">தமிழ் → English</option>
          </select></label>
          <label>Volume · ஒலி அளவு<input className="block h-11" type="range" min="0" max="1" step=".05" value={volume} onChange={e=>setVolume(+e.target.value)}/></label>
          <button className="btn-secondary" disabled={!enabled} onClick={()=>audio.test(data.room)}>Test · சோதனை</button>
          <button className="btn-secondary" disabled={!enabled||!data.current||status!=='live'} onClick={()=>audio.repeat()}>Repeat · மீண்டும்</button>
          {document.fullscreenEnabled && <button className="btn-secondary" onClick={()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()}>Full screen · முழுத்திரை</button>}
          {disconnect}
        </div>
        {!voiceFor(voices,'ta') && <p>Tamil audio unavailable · தமிழ் குரல் கிடைக்கவில்லை</p>}
        {!voiceFor(voices,'en') && <p>English audio unavailable · ஆங்கிலக் குரல் கிடைக்கவில்லை</p>}
        {failed && <p role="alert">Audio unavailable · ஒலி கிடைக்கவில்லை ({failed})</p>}
      </div>
    </>}
  </main>;
}
