export function voiceFor(voices,lang){
  const local=voices.filter(v=>v.localService && v.lang.toLowerCase().split(/[-_]/)[0]===lang);
  return local.find(v=>v.lang.toLowerCase()===lang+'-in')||local[0];
}
export function message(number,room,lang){
  const digits=number.replace('-', ' ').split('').join(' ');
  return lang==='ta' ? 'வரிசை எண் '+digits+', தயவுசெய்து ஆலோசனை அறை '+room+'க்கு செல்லவும்.'
    : 'Queue number '+digits+', please proceed to consultation room '+room+'.';
}
export function announcer(synth,make,onError){
  let last=null,enabled=false,latest=-1,config={};
  function play(item){
    if(!enabled || !item || !synth)return;
    // Keep at most one call (two language utterances), including repeated button presses.
    synth.cancel();
    const languages=config.mode==='both'?['ta','en']:[config.mode];
    for(const lang of languages){
      const voice=voiceFor(synth.getVoices(),lang);
      if(!voice){onError(lang);continue;}
      try {
        const speech=make(message(item.current,item.room,lang));
        speech.voice=voice;speech.lang=voice.lang;speech.volume=config.volume;
        speech.onerror=e=>{if(!['canceled','interrupted'].includes(e.error))onError(lang);};
        synth.speak(speech);
      } catch { onError(lang); }
    }
  }
  return {
    configure(options){config=options;enabled=options.enabled;if(!enabled)synth?.cancel();},
    receive(event){
      if(event.id<=latest)return;
      latest=event.id;
      const item=event.data,previous=last;
      last=item.call?item:null;
      if(!last){if(previous && enabled)synth?.cancel();return;}
      if(previous?.call.id===item.call.id || event.type!=='queue.changed')return;
      play(last);
    },
    repeat(){play(last);},test(room){play({current:'A-000',room});},
    clear(){last=null;latest=-1;synth?.cancel();}
  };
}
