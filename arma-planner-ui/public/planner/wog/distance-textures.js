import * as THREE from './vendor/three.module.js';
import {sceneryTexture} from './scenery-texture.js';
import {createLimiter} from './resource-cache.js';
import {workBudget} from './work-budget.js';
import {nativeTextureInfo} from '../native-texture-levels.mjs';

export function textureLevel(levels, pixels){
 return levels.find(([size])=>size>=Math.max(128,pixels))||levels.at(-1);
}
export function texturePixels(radius,distance,height,fov){
 // Two texels per projected pixel leave room for UV islands and oblique views.
 return 2*radius*height/(Math.tan(fov*Math.PI/360)*Math.max(radius*.5,distance-radius));
}
export class DistanceTextures{
 constructor(){this.records=new Map();this.byTexture=new WeakMap();this.materialTextures=new WeakMap();this.network=createLimiter(12);this.upgrades=createLimiter(6);this.ready=Promise.resolve();this.catalog={};this.visible=new Map();this.nextScan=0;this.progress={done:0,total:0,percent:100,errors:0};this.reused=new Map();try{this.storage=globalThis.localStorage;for(const [key,size,time]of JSON.parse(this.storage?.getItem('wog-texture-detail-v1')||'[]').slice(-2048))if(typeof key==='string'&&Number.isFinite(size)&&size>0&&Date.now()-time<30*86400000)this.reused.set(key,[size,time]);}catch{}}
 remember(record){
  if((this.reused.get(record.key)?.[0]||0)>=record.current)return;
  this.reused.delete(record.key);this.reused.set(record.key,[record.current,Date.now()]);
  while(this.reused.size>2048)this.reused.delete(this.reused.keys().next().value);
  if(!this.saveTimer&&this.storage)this.saveTimer=setTimeout(()=>{this.saveTimer=null;try{this.storage.setItem('wog-texture-detail-v1',JSON.stringify([...this.reused].map(([key,[size,time]])=>[key,size,time])));}catch{}},500);
 }
 track(material,textures){const refs=[...new Set(textures)];this.materialTextures.set(material,refs);if(Object.hasOwn(material,'onBeforeCompile'))this.materialTextures.set(material.onBeforeCompile,refs);}
 configure(load){
  if(typeof load==='function'){this.deferred=load;return;}
  this.ready=Promise.resolve(load).then(data=>{if(data?.version===1)this.catalog=data.textures||{};}).catch(()=>{});
  return this.ready;
 }
 start(){if(this.deferred){const load=this.deferred;this.deferred=null;this.configure(Promise.resolve().then(load));}return this.ready;}
 key(url){try{return new URL(url,location.href).pathname;}catch{return null;}}
 async load(url,fallback=source=>sceneryTexture(source),priority=null){
  const key=this.key(url),native=key&&nativeTextureInfo(key);if(!key?.startsWith('/blobs/')&&!native)return fallback(url);
  await this.start();const info=native||this.catalog[key];
  if(!info?.levels?.length)return fallback(url);
  let record=this.records.get(key);
  if(!record){
   const levels=info.levels.filter(x=>Array.isArray(x)&&Number.isFinite(x[0])&&x[0]>0&&(native||/^\/blobs\/[a-f0-9]{2}\/[a-f0-9]{64}\.webp$/.test(x[1])||x[1]===key)).sort((a,b)=>a[0]-b[0]);
   if(!levels.length)return fallback(url);
   record={key,levels,load:fallback,refs:new Set(),current:0,desired:128,error:null};this.records.set(key,record);
   // The immutable URL is shared across replays. Reuse an already fetched
   // sharper image instead of stepping down after navigating to another match.
   const [size,source]=textureLevel(levels,native?128:this.reused.get(key)?.[0]||128);
   record.ready=this.network(async()=>{
    let base,actual=size;
    try{base=await fallback(source);}catch{base=await fallback(url);actual=levels.at(-1)[0];}
    record.base=base;record.source=base.source;record.current=actual;this.remember(record);return base;
   },priority).catch(error=>{if(this.records.get(key)===record)this.records.delete(key);throw error;});
  }
  const base=await record.ready,texture=base.clone();texture.source=record.source;texture.needsUpdate=true;
  record.refs.add(texture);this.byTexture.set(texture,record);
  texture.addEventListener('dispose',()=>{
   if(record.rebinding)return;
   record.refs.delete(texture);this.byTexture.delete(texture);
   if(!record.refs.size){record.base.dispose();if(this.records.get(key)===record)this.records.delete(key);this.visible.delete(record);this.notify();}
  });return texture;
 }
 request(record,extent,renderer){
  record.desired=Math.max(record.desired,extent);
  if(record.pending||record.current>=record.desired||record.error&&performance.now()<record.retryAt)return;
  record.pending=this.upgrades(async()=>{
   while(record.refs.size&&this.visible.has(record)&&record.current<record.desired){
    const [size,url]=textureLevel(record.levels,record.desired);let next,actual=size;
    try{next=await record.load(url);}catch{
     // An incomplete mip overlay must still display the original texture.
     next=await record.load(record.key);actual=record.levels.at(-1)[0];
    }
    if(!record.refs.size){next.dispose();return;}
    const wait=workBudget();if(wait)await wait;
    const old=record.base;record.base=next;
    // WebGL texStorage is immutable in size. Release the old GPU allocation,
    // retaining texture identity for material/uniform references, then upload
    // the new shared Source. Updating only image leaves the 128px allocation.
    record.rebinding=true;
    try{
     for(const texture of record.refs)texture.dispose();
     record.source=next.source;
     for(const texture of record.refs){texture.source=record.source;texture.needsUpdate=true;renderer.initTexture(texture);}
    }finally{record.rebinding=false;}
    record.current=actual;record.error=null;old.dispose();this.remember(record);this.notify();
   }
  },()=>this.visible.get(record)||0).catch(error=>{record.error=error;record.retryAt=performance.now()+3000;}).finally(()=>{record.pending=null;this.notify();});
 }
 notify(){
  let done=0,errors=0;for(const [record,needed]of this.visible){if(record.current>=needed)done++;else if(record.error)errors++;}
  const total=this.visible.size,progress={done,total,percent:total?Math.floor(done*100/total):100,errors};
  const previous=this.progress;this.progress=progress;
  if(previous.done!==done||previous.total!==total||previous.errors!==errors)this.onProgress?.(progress);
 }
 update(scene,camera,renderer,environment,time){
  if(time<this.nextScan||!this.records.size)return;this.nextScan=time+250;
  const dimensions=renderer.getDrawingBufferSize(new THREE.Vector2()),frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const sphere=new THREE.Sphere(),matrix=new THREE.Matrix4(),instance=new THREE.Matrix4(),groups=new Map([...environment?.shared.groups.values()||[]].map(e=>[e.mesh,e]));
  const visible=new Map();
  scene.traverseVisible(mesh=>{
   if(!mesh.geometry||!mesh.material)return;
   // Multi-layer Arma building materials read shader uniforms, not only map.
   const records=new Set([mesh.material].flat().flatMap(m=>[m.map,...this.materialTextures.get(m)||this.materialTextures.get(m.userData.revealSource)||this.materialTextures.get(m.onBeforeCompile)||[]]).map(t=>this.byTexture.get(t)).filter(Boolean));if(!records.size)return;
   if(!mesh.geometry.boundingSphere)mesh.geometry.computeBoundingSphere();
   const maximum=Math.max(...[...records].map(r=>r.levels.at(-1)[0]));let pixels=0;
   const sample=()=>{if(frustum.intersectsSphere(sphere))pixels=Math.max(pixels,texturePixels(sphere.radius,camera.position.distanceTo(sphere.center),dimensions.y,camera.getEffectiveFOV()));};
   const group=groups.get(mesh);
   if(group){
    for(let i=0;i<mesh.count&&pixels<maximum;i++){const j=group.visibleIndices[i]*4;if(j<0)continue;const b=group.instanceBounds;sphere.center.set(b[j],b[j+1],b[j+2]);sphere.radius=b[j+3];sample();}
   }else if(mesh.isInstancedMesh){
    for(let i=0;i<mesh.count&&pixels<maximum;i++){mesh.getMatrixAt(i,instance);matrix.multiplyMatrices(mesh.matrixWorld,instance);sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(matrix);sample();}
   }else{sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);sample();}
   if(!pixels)return;
   for(const record of records){const needed=textureLevel(record.levels,pixels)[0];visible.set(record,Math.max(visible.get(record)||0,needed));}
  });
  this.visible=visible;
  for(const [record,needed]of visible)this.request(record,needed,renderer);
  this.notify();
 }
}
