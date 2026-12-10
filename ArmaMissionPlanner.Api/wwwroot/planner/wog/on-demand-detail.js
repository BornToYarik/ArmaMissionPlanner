// Cold assets are scheduled by visible scene requests. Readiness checks share
// one small request instead of competing with terrain and replay chunks.
import {unpackMesh} from './asset-codec.js';
const waiting=new Map(),ready=new Set(),unavailable=new Map();
const checking=new Map();
function markReady(url){
 const job=waiting.get(url);
 waiting.delete(url);ready.add(url);
 for(const fn of job?.listeners??[])Promise.resolve().then(fn).catch(console.warn);
}
export async function primeCachedDetails(urls){
 const keys=new Map();
 for(const url of urls){
  const key=/\/variants\/([0-9a-f]{24}\/high)\.json\?demand=1$/.exec(url)?.[1];
  if(key&&!ready.has(url))keys.set(key,url);
 }
 const ids=[...keys.keys()];
 try{
  for(let i=0;i<ids.length;i+=40){
   const batch=ids.slice(i,i+40),urls=batch.map(key=>keys.get(key));
   const check=(async()=>{
    const response=await fetch('models/ftp-detail/cached?keys='+batch.join(','),{cache:'no-store',signal:AbortSignal.timeout(2000)});
    if(!response.ok)return;
    for(const [key,state] of Object.entries(await response.json()))if(state===200&&keys.has(key))markReady(keys.get(key));
   })().catch(()=>{});
   for(const url of urls)checking.set(url,check);
   try{await check;}finally{for(const url of urls)if(checking.get(url)===check)checking.delete(url);}
  }
 }catch{/* Normal visible-model requests still check readiness. */}
}
export function detailUnavailable(url){
 return (unavailable.get(url)||0)>Date.now()||waiting.get(url)?.status===424;
}
let timer=null;
function arm(delay){
 if(timer===null&&waiting.size)timer=setTimeout(poll,delay);
}
async function poll(){
 const now=Date.now();
 const due=[];
 for(const [url,job] of waiting){
  const previous=job.near??0;
  job.near=job.priority();
  if(job.near<0){waiting.delete(url);continue;}
  // A pan can move a queued background asset directly in front of the camera.
  if(job.next>now&&!(job.near>previous&&job.status!==424))continue;
  due.push([url,job]);
 }
 const batch=due.sort((a,b)=>b[1].near-a[1].near).slice(0,32);
 try{
  if(!batch.length)return;
  const keys=batch.map(([,job])=>job.key);
  const near=batch.filter(([,job])=>job.near).map(([,job])=>job.key);
  const query=new URLSearchParams({keys:keys.join(',')});
  if(near.length)query.set('near',near.join(','));
  const focus=batch.filter(([,job])=>job.near>=4).map(([,job])=>job.key);
  if(focus.length)query.set('focus',focus.join(','));
  const target=batch.filter(([,job])=>job.near>=5).map(([,job])=>job.key);
  if(target.length)query.set('target',target.join(','));
  const response=await fetch('models/ftp-detail/status?'+query,{cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('Asset status unavailable');
  const states=await response.json();
  for(const [url,job] of batch){
   if(waiting.get(url)!==job)continue;
   const status=states[job.key];
   job.status=status;
   if(status===200){
    markReady(url);
   }else if(status===404){
    waiting.delete(url);unavailable.set(url,Date.now()+120000);
   }else{
    job.next=Date.now()+(status===424?120000:job.near>=3?900:status===429?6000:2500);
    waiting.delete(url);waiting.set(url,job);
   }
  }
 }catch{
  for(const [,job] of batch)job.next=Date.now()+8000;
 }finally{
  timer=null;arm(450);
 }
}
function pending(url,onReady,priority){
 const key=/\/variants\/([0-9a-f]{24}\/(?:low|medium|high))\.json/.exec(url)?.[1];
 if(key&&!(unavailable.get(url)>Date.now())){
  let job=waiting.get(url);
  if(!job){job={key,listeners:new Set(),next:0,priority};waiting.set(url,job);}
  job.listeners.add(onReady);arm(100);
 }
 throw Error('Model not ready');
}
export async function requestedDetail(url,onReady,priority=()=>false){
 const remote=url.endsWith('?demand=1');
 // A prepared model need not download a low-detail substitute while its
 // already-running readiness response is in flight. The check is time-bounded.
 if(remote&&!ready.has(url)&&checking.has(url))await checking.get(url);
 if(remote&&!ready.has(url))return pending(url,onReady,priority);
 const response=await fetch(remote?url+'&format=mesh1':url,{signal:AbortSignal.timeout(15000)});
 if(remote&&(response.status===202||response.status===429)){
  ready.delete(url);
  return pending(url,onReady,priority);
 }
 if(!response.ok)throw Error('Model unavailable: '+response.status);
 // Published content-addressed meshes are immediately readable and never
 // participate in the conversion queue. Both delivery paths use WGM1.
 if(response.headers.get('content-type')?.startsWith('application/octet-stream'))return unpackMesh(await response.arrayBuffer());
 return response.json();
}
