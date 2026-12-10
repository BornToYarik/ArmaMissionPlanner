import * as THREE from './vendor/three.module.js';
import {workBudget} from './work-budget.js';
const clock={value:0},queue=[],seen=new WeakSet();let worker,busy=false,nextId=0,idleUntil=0,wake;
const lastView=[];
export const objectAmbientStats={queued:0,ready:0,reused:0,failed:0,bytes:0,bakeMs:0};
export const objectAmbientStrength={value:1};
export function tickObjectAmbient(now,camera){
 clock.value=now*.001;
 if(camera){const p=camera.position,q=camera.quaternion,view=[p.x,p.y,p.z,q.x,q.y,q.z,q.w];
  if(lastView.length&&view.some((v,i)=>Math.abs(v-lastView[i])>.0001))idleUntil=now+400;
  lastView.splice(0,7,...view);
 }
}
export function objectAmbientMaterial(material,state,texture=null){
 const compile=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.userData.objectAmbient=state;
 material.customProgramCacheKey=()=>key+'-object-ambient-v1-'+!!texture+'-'+(objectAmbientStrength.value>0);
 material.onBeforeCompile=function(shader,renderer){
  compile.call(this,shader,renderer);
  // An opt-in diagnostics toggle permits a genuine same-scene GPU comparison
  // without the extra attribute/varying/lookup (requires needsUpdate).
  if(objectAmbientStrength.value<=0)return;
  shader.uniforms.objectAmbientClock=clock;shader.uniforms.objectAmbientReady=state;shader.uniforms.objectAmbientStrength=objectAmbientStrength;
  if(texture){
   shader.uniforms.objectAmbientMap={value:texture};shader.uniforms.objectAmbientWidth={value:texture.image.width};
   shader.vertexShader='uniform sampler2D objectAmbientMap;uniform int objectAmbientWidth;varying float objectAmbientVisibility;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nobjectAmbientVisibility=texelFetch(objectAmbientMap,ivec2(gl_VertexID%objectAmbientWidth,gl_VertexID/objectAmbientWidth),0).r;');
  }else shader.vertexShader='attribute float objectAmbient; varying float objectAmbientVisibility;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nobjectAmbientVisibility=objectAmbient;');
  shader.fragmentShader='varying float objectAmbientVisibility;uniform float objectAmbientClock,objectAmbientReady,objectAmbientStrength;\n'+shader.fragmentShader.replace('#include <aomap_fragment>',`#include <aomap_fragment>
   float objectAmbientMix=smoothstep(0.,.65,objectAmbientClock-objectAmbientReady);
   float objectVisibility=mix(1.,max(.32,objectAmbientVisibility),objectAmbientMix*.85*objectAmbientStrength);
   reflectedLight.indirectDiffuse*=objectVisibility;
   reflectedLight.indirectSpecular*=objectVisibility;`);
 };
}
// Installed once per geometry; copies/instances and camera movements reuse it.
// Initial geometry is immediately visible. Only the small derived attribute is
// uploaded later; no additional scene pass, texture or draw call is introduced.
export function prepareObjectAmbient(geometry,materials,{category='',enabled=true,priority=null}={}){
 if(!enabled||seen.has(geometry)||['tree','bush','grass','water'].includes(category)||!geometry.index)return;
 const position=geometry.getAttribute('position'),normal=geometry.getAttribute('normal');if(!position||!normal||position.count>500000)return;
 const list=Array.isArray(materials)?materials:[materials],solid=m=>m&&!m.transparent&&m.alphaTest===0;
 if(!list.some(solid))return;
 seen.add(geometry);
 const state={value:1e12};let values,texture;
 // Animated infantry already fills the device's 16 vertex-attribute slots.
 // A tiny vertex lookup avoids displacing its skin/pose/instance attributes.
 if(geometry.hasAttribute('actorSuspendedPosition')){
  const width=Math.min(1024,position.count),height=Math.ceil(position.count/width);
  texture=new THREE.DataTexture(new Uint8Array(width*height).fill(255),width,height,THREE.RedFormat);texture.needsUpdate=true;
 }else{values=new THREE.Uint8BufferAttribute(new Uint8Array(position.count).fill(255),1,true);geometry.setAttribute('objectAmbient',values);}
 for(const m of list)if(solid(m))objectAmbientMaterial(m,state,texture);
 const job={id:++nextId,geometry,values,texture,state,priority,disposed:false};geometry.addEventListener('dispose',()=>{job.disposed=true;texture?.dispose();if(job.counted)objectAmbientStats.bytes-=job.counted;});
 // Account for glass/cutout material groups: transparent cards are not walls.
 job.opaque=new Uint8Array(geometry.index.count/3).fill(geometry.groups.length?0:solid(list[0])?1:0);
 for(const g of geometry.groups)if(solid(list[g.materialIndex]))job.opaque.fill(1,Math.floor(g.start/3),Math.ceil((g.start+g.count)/3));
 queue.push(job);objectAmbientStats.queued=queue.length+(busy?1:0);drain();
}
async function drain(){
 if(busy||!queue.length)return;
 // Camera responsiveness takes priority over background lighting preparation.
 // Finish the bounded current job, then wait for the camera to settle.
 if(performance.now()<idleUntil){wake??=setTimeout(()=>{wake=null;drain();},100);return;}
 busy=true;
 let best=0,score=-Infinity;for(let i=0;i<queue.length;i++){const value=queue[i].priority?.()||0;if(value>score){best=i;score=value;}}const job=queue.splice(best,1)[0];
 if(job.disposed){busy=false;objectAmbientStats.queued=queue.length;drain();return;}
 try{
  if(!worker)worker=new Worker(new URL('./object-ambient-worker.js?v=2',import.meta.url),{type:'module'});
  const wait=workBudget(job.priority);if(wait)await wait;
  if(job.disposed)return;
  const input={positions:job.geometry.getAttribute('position').array.slice(),normals:job.geometry.getAttribute('normal').array.slice(),indices:Uint32Array.from(job.geometry.index.array),opaque:job.opaque};
  let timer;
  const result=await new Promise((resolve,reject)=>{
   const cleanup=()=>{clearTimeout(timer);worker.removeEventListener('message',message);worker.removeEventListener('error',error);};
   const message=e=>{if(e.data.id!==job.id)return;cleanup();e.data.error?reject(Error(e.data.error)):resolve(e.data);};
   const error=()=>{cleanup();reject(Error('Object ambient worker failed'));};
   worker.addEventListener('message',message);worker.addEventListener('error',error);timer=setTimeout(()=>{cleanup();reject(Error('Object ambient bake timed out'));},20000);
   worker.postMessage({id:job.id,input},Object.values(input).map(a=>a.buffer));
  });
  if(!job.disposed){const storage=job.texture?.image.data||job.values.array;storage.set(result.values);(job.texture||job.values).needsUpdate=true;job.state.value=performance.now()*.001;objectAmbientStats.ready++;job.counted=storage.byteLength;objectAmbientStats.bytes+=job.counted;objectAmbientStats.bakeMs+=result.ms;if(result.reused)objectAmbientStats.reused++;}
 }catch(error){objectAmbientStats.failed++;objectAmbientStats.lastError=error.message;worker?.terminate();worker=null;}
 finally{busy=false;objectAmbientStats.queued=queue.length;drain();}
}
