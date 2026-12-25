// Original targets are unchanged. Adjacent forecasts can share outcomes, so split on
// consultation index and exclude forecasts whose outcomes straddle a boundary.
const {median,project}=require('../services/waitEstimate');
const assert=require('node:assert/strict');
const sum=a=>a.reduce((s,x)=>s+x,0);
const mean=a=>sum(a)/a.length;
const original=()=>Array.from({length:68},(_,i)=>[10,11,12,8,9,16,20,12][i%8]+(i>=36?6:0));
const methods={
  configured:(_,base)=>base,
  mean:a=>mean(a),
  median:a=>median(a),
  trimmed:(a,base,trim)=>{
    const skip=Math.floor(a.length*trim);
    return mean([...a].sort((x,y)=>x-y).slice(skip,a.length-skip));
  },
  ewma:(a,base,alpha)=>a.reduce((avg,x)=>avg+alpha*(x-avg)),
  doctor:(a,base,window)=>mean(a.slice(-window)),
  department:(a,base,k,department)=>mean(department),
  hybrid:(a,base,k)=>(sum(a)+k*base)/(a.length+k)
};
const grid={trimmed:[.1,.2],ewma:[.1,.25,.5],doctor:[5,10,20],hybrid:[5,15,30,60]};
function predict(row,name,param){
  const {history,department,base}=row;
  const samples=name==='department'?department:history;
  const typical=samples.length<5?base:methods[name](history,base,param,department);
  // Same margin and rounding for every candidate. This isolates duration selection.
  return project({...row.context,typical,basis:'configured'});
}
function replay(series,base,begin,end,limit,disturbed=false){
  const cases=[];
  for(let i=begin;i<end;i++){
    const ahead=i%6+1;
    if(i+ahead>limit)continue;
    const department=series.flatMap((s,d)=>s.slice(0,i).map((v,j)=>({j,d,v})))
      .sort((a,b)=>a.j-b.j||a.d-b.d).slice(-60).map(x=>x.v);
    for(const s of series){
      const history=s.slice(Math.max(0,i-60),i);
      const actual=sum(s.slice(i,i+ahead));
      const context={now:600,close:1200,ahead};
      const row={i,base,history,department,context,actual};
      cases.push(row);
      if(disturbed){
        // Known break 10:30-10:45, delayed start floor 10:40. Independent target calculation.
        cases.push({...row,context:{...context,breaks:[[630,645]],delay:40},actual:Math.max(45,actual+15),kind:'break'});
        // Three minutes already served on an active case, plus one unannounced priority insertion.
        if(i+ahead+2<=limit)cases.push({...row,context:{...context,elapsed:3},
          actual:sum(s.slice(i,i+ahead+2))-3,kind:'interruption'});
      }
    }
  }
  return cases;
}
function stats(rows,name,param){
  const errors=[],widths=[],hits=[];
  for(const row of rows){
    const {minutes,min,max}=predict(row,name,param);
    errors.push(Math.abs(minutes-row.actual));
    widths.push(max-min);hits.push(Number(row.actual>=min&&row.actual<=max));
  }
  errors.sort((a,b)=>a-b);
  return [mean(errors),median(errors),Math.sqrt(mean(errors.map(x=>x*x))),errors[Math.ceil(.9*errors.length)-1],100*mean(hits),mean(widths)];
}
function train(series){
  const validation=replay(series,15,24,42,42);
  const params={};
  for(const [key,values] of Object.entries(grid)){
    const scores=values.map(v=>[v,stats(validation,key,v)[0]]);
    params[key]=scores.sort((a,b)=>a[1]-b[1])[0][0];
  }
  return {params,validation};
}
function secondary(){
  // Separate repeatability check, fixed before evaluation. Three clinicians in one department.
  let seed=20261225;
  function draw(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;}
  return [12,15,18].map(center=>Array.from({length:68},()=>center+Math.floor(draw()*11)-5));
}
function run(validationOnly){
  const s=original();
  const {params,validation}=train([s.slice(0,42)]);
  const names=Object.keys(methods);
  const print=(label,rows,cols=6)=>{
    console.log(label,rows.length);
    for(const name of names)console.log(name,stats(rows,name,params[name]).slice(0,cols).map(x=>x.toFixed(3)).join(' '));
  };
  console.log('params',params,'MAE MdAE RMSE P90 coverage% width');
  print('validation',validation);
  if(validationOnly)return;
  const full=replay([s],15,0,60,68);
  assert.equal(stats(full,'configured')[0],10.7);
  assert.equal(stats(full,'median')[0],13.55);
  const test=replay([s],15,42,60,68,true);
  const plain=test.filter(x=>!x.kind);
  print('held',plain);
  print('full',full);
  print('before',full.slice(0,36),1);
  print('after',full.slice(36),1);
  print('cold',full.slice(0,5),1);
  print('busy',plain.filter(r=>r.context.ahead>=4),1);
  for(const k of ['break','interruption'])print(k,test.filter(r=>r.kind===k),1);
  print('independent',replay(secondary(),15,42,60,68));
  for(const start of [0,36]){
    const lengths=s.slice(start,start?60:36);
    console.log({start,mean:mean(lengths),median:median(lengths),min:Math.min(...lengths),max:Math.max(...lengths)});
  }
  console.log('history medians at 36/42/59', [36,42,59].map(i=>median(s.slice(0,i))));
  for(const name of names){
    const times=[];
    for(let trial=-5;trial<30;trial++){
      let checksum=0;
      const start=performance.now();
      for(let k=0;k<100;k++)for(const row of plain)checksum+=predict(row,name,params[name]).minutes;
      const us=(performance.now()-start)*1000/(100*plain.length);
      assert.ok(checksum>0);
      if(trial>=0)times.push(us);
    }
    console.log(name,'microseconds',median(times).toFixed(3),times.sort((a,b)=>a-b)[28].toFixed(3));
  }
}
if(require.main===module)run(process.argv.includes('--validation-only'));
module.exports={train,original,replay,predict,stats};
