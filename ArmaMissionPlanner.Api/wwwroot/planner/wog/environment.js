import {isWaterModel} from './water-terrain.js';
import {applyBuildingLayers} from './building-layers.js';
import {repairedEnvironmentFile,repairedEnvironmentPack,repairedEnvironmentTexturePack} from './environment-material-repairs.js';
import {environmentProgress} from './loading-progress.js';
import {workBudget,meshNormals,sceneryCommit,sceneryLoading} from './work-budget.js';
import {terrainObjectHidden} from './mission-context-math.js';
import {sceneryMaterial} from './scene-lighting.js';
import {prepareObjectAmbient} from './object-ambient.js';
import {needsNativeFoliageResponse,applyNativeFoliageResponse} from './native-foliage.js';
import {sceneryTexture} from './scenery-texture.js';
import {nativeTextureDimensions,nativeTextureInfo} from '../native-texture-levels.mjs';
import {decodeBrotli,packedAssetUrl} from './brotli-transport.js';
import {EnvironmentBatches} from './environment-batches.js';
import {detailCellKey,sceneryDetailPlan} from './scenery-detail-range.js';
import {t} from './i18n.js';
import {environmentCheckpoint} from './load-profile.js';
import {MeshReveal} from './mesh-reveal.js';
import {unpackPlacements} from './asset-codec.js';
import {requestedDetail} from './on-demand-detail.js';
import {cachedRequest,mapLimited,createLimiter,textureCacheKey} from './resource-cache.js';
import {mapObjectRange,natureObjectRange} from './map-object-range.js';
import * as THREE from 'three';
// Small images can share an HTTP/2 connection. Keep a bound independent from
// model decoding and GPU commits so one slow image cannot idle those stages.
const network=createLimiter(12);
const resource=(url,type,cache='default',priority=null)=>network(async()=>{url=packedAssetUrl(url);const r=await fetch(url,{cache,signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error(t('Environment: ')+r.status+' '+url);if(url.split('?')[0].endsWith('.brdata')){const decoded=await decodeBrotli(await r.arrayBuffer());return type==='json'?JSON.parse(new TextDecoder().decode(decoded)):decoded.slice().buffer;}return r[type]();},priority);
const read=(url,cache)=>resource(url,'json',cache);
const root='environment/';
const sharedCatalog=new Map();
const fullCatalog=()=>cachedRequest(sharedCatalog,root,()=>read(root+'catalog.json'));
async function readPack(url){
 const raw=await resource(root+url,'arrayBuffer'),signature=new Uint8Array(raw,0,Math.min(2,raw.byteLength));
 const bytes=signature[0]===31&&signature[1]===139?await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():raw;
 return {data:JSON.parse(new TextDecoder().decode(bytes)),bytes:bytes.byteLength};
}
export class Environment {
 constructor(scene,catalog,world,half,height){this.reveal=new MeshReveal(850,{dither:true});this.shared=new EnvironmentBatches(scene);this.retiring=new Map();this.height=height;this.scene=scene;this.catalog=catalog;this.world=catalog.worlds[world];this.half=half;this.geometry=new Map();this.textures=new Map();this.tiles=new Map();this.buildings=[];this.nature=[];this.enabled=true;this.vegetation=true;this.lastKey='';this.generation=0;this.stats={buildings:0,nature:0,loading:false};}
 modelPriority(id,detail){return 200-Math.min(this.modelDistances?.get(id)??100000,this.modelDistances?.get(id+':high')??100000);}
 prioritizeModel(id,detail,rows){
  const point=this.cameraPosition;if(!point)return;
  this.modelDistances??=new Map();const key=detail?id+':high':id;
  let nearest=this.modelDistances.get(key)??Infinity;
  for(const row of rows)nearest=Math.min(nearest,Math.hypot(row[1]-this.half-point.x,this.half-row[3]-point.z));
  this.modelDistances.set(key,nearest);
 }
 rememberModelPriorities(job,rows){
  this.modelPriorityBounds??=new Map();if(this.modelPriorityBounds.has(job.id))return;
  const bounds=new Map();
  for(const row of rows){const detail=!!job.detail&&(!job.detailCells||job.detailCells.has(detailCellKey(row))),key=detail?row[0]+':high':row[0],x=row[1],y=row[3];if(!Number.isFinite(x)||!Number.isFinite(y))continue;
   const b=bounds.get(key)||[x,y,x,y];b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x);b[3]=Math.max(b[3],y);bounds.set(key,b);
  }
  this.modelPriorityBounds.set(job.id,bounds);this.refreshModelPriorities();
 }
 refreshModelPriorities(){
  this.modelDistances=new Map();const point=this.cameraPosition;if(!point)return;
  const x=point.x+this.half,y=this.half-point.z;
  for(const [id,bounds]of this.modelPriorityBounds||[]){
   if(!this.wanted?.has(id)){this.modelPriorityBounds.delete(id);continue;}
   for(const [key,b]of bounds){const distance=Math.hypot(Math.max(b[0]-x,0,x-b[2]),Math.max(b[1]-y,0,y-b[3]));this.modelDistances.set(key,Math.min(distance,this.modelDistances.get(key)??Infinity));}
  }
 }
 async model(id,detail=false){
  const key=detail?id+':high':id,value=await cachedRequest(this.geometry,key,()=>this.readModel(id,detail));
  this.modelRecords??=new Map();this.modelRecords.set(key,{...this.modelRecords.get(key),value,detail,used:performance.now()});this.modelCacheDirty=true;
  return value;
 }
 trimDetailedModels(limit=256*1024*1024){
  if(!this.modelCacheDirty||this.stats.loading||!this.modelRecords)return;
  this.modelCacheDirty=false;
  const live=new Set(this.scene.children.map(mesh=>mesh.geometry)),refs=new Map();let bytes=0,pinnedBytes=0;
  const geometryBytes=g=>Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0)+(g.index?.array.byteLength||0);
  const textureBytes=t=>(t.image?.width||1)*(t.image?.height||1)*16/3;
  const pinnedTextures=new Set();
  for(const record of this.modelRecords.values()){
   const {value}=record,size=geometryBytes(value.geometry),pinned=!record.detail||live.has(value.geometry);
   bytes+=size;if(pinned){pinnedBytes+=size;record.used=performance.now();}
   for(const texture of new Set(value.textureRefs?.values())){refs.set(texture,(refs.get(texture)||0)+1);if(pinned)pinnedTextures.add(texture);}
  }
  for(const texture of refs.keys()){const size=textureBytes(texture);bytes+=size;if(pinnedTextures.has(texture))pinnedBytes+=size;}
  // The working scene is mandatory. Applying the spare-cache limit to it
  // evicted every offscreen detailed model whenever the scene alone exceeded
  // 256 MB, forcing decoding and GPU preparation again on a camera reversal.
  const distance=record=>record.anchor&&this.cameraPosition?Math.hypot(record.anchor[0]-this.half-this.cameraPosition.x,this.half-record.anchor[1]-this.cameraPosition.z):Infinity;
  for(const [key,record] of [...this.modelRecords].sort((a,b)=>distance(b[1])-distance(a[1])||a[1].used-b[1].used)){
   if(bytes-pinnedBytes<=limit)break;
   const {value}=record;if(!record.detail||live.has(value.geometry))continue;
   bytes-=geometryBytes(value.geometry);value.geometry.dispose();
   for(const material of [value.materials].flat())material?.dispose();
   for(const texture of new Set(value.textureRefs?.values())){
    refs.set(texture,refs.get(texture)-1);
    if(refs.get(texture)===0){bytes-=textureBytes(texture);texture.dispose();for(const [key,t] of value.textureRefs)if(t===texture)this.textures.delete(key);}
   }
   this.modelRecords.delete(key);this.geometry.delete(key);
  }
  this.stats.modelMemoryBytes=Math.round(bytes);this.stats.modelCacheBytes=Math.round(bytes-pinnedBytes);
 }

 async setDetailLibrary(world,enabled){
  this.detailEnabled=enabled;this.lastKey='';
  this.detailLoading??=read(root+'ftp-detail/'+encodeURIComponent(world)+'.json?v=materials-2').then(data=>{this.detailModels=data.models||{};this.lastKey='';}).catch(()=>{this.detailLoading=null;});
  return this.detailLoading;
 }
 async modelMetadata(id){
  const local=this.catalog.models[id];
  if(local)return local;
  const shared=await fullCatalog();
  const meta=shared.models[id];
  if(!meta)throw Error(t('Invalid environment model index: ')+id);
  if(!this.sharedPacksLoaded){
   this.catalog.texturePacks={...shared.texturePacks,...this.catalog.texturePacks};
   this.sharedPacksLoaded=true;
  }
  return this.catalog.models[id]??=meta;
 }
 async readModel(id,detail=false,visibility=false){
  const meta=this.catalog.models[id]||await this.modelMetadata(id);
  const surfaceWater=isWaterModel(meta),priority=()=>this.modelPriority(id,detail);
  const yieldBefore=workBudget(priority);if(yieldBefore)await yieldBefore;
  const repaired=meta.localNative||visibility?null:repairedEnvironmentFile(meta);
  const file=visibility?meta.visibilityFile:repaired||meta.file,pack=visibility?null:repaired?repairedEnvironmentPack(repaired):meta.pack;
  const detailUrl=detail&&!surfaceWater&&!visibility?meta.detailFile||this.detailModels?.[meta.file]:null;
  let d;
  // A transient failure must be retried, not cached forever as a high-LOD fallback.
  if(detailUrl&&!detailUrl.startsWith('/blobs/'))d=await read(root+detailUrl);
  if(detailUrl?.startsWith('/blobs/'))d=await network(()=>requestedDetail(detailUrl,()=>{}),priority);
  try{d??=pack?(await this.pack(pack))[file]:await read(root+file);}catch(error){
   // Local packages may lack an optional server-side repair. The original
   // model is still valid; one missing repair must not drop an entire tile.
   if(!repaired)throw error;d=meta.pack?(await this.pack(meta.pack))[meta.file]:await read(root+meta.file);
  }
  const g=new THREE.BufferGeometry(),textureRefs=new Map(),solidFoliage=visibility&&['tree','bush'].includes(meta.category);let created=[];
  try{
   const wait=workBudget(priority);if(wait)await wait;
   g.setAttribute('position',new THREE.Float32BufferAttribute(d.positions,3));g.setIndex(d.indices);if(d.uv2)g.setAttribute('buildingUv2',new THREE.Float32BufferAttribute(d.uv2,2));if(d.uvs)g.setAttribute('uv',new THREE.Float32BufferAttribute(d.uvs,2));if(!visibility)g.setAttribute('normal',new THREE.BufferAttribute(await meshNormals(g.attributes.position.array,g.index.array,priority),3));for(const group of d.groups||[])g.addGroup(group.start,group.count,group.materialIndex);
   const loadTexture=async(name,mask=false,clamp=false)=>{const key=[textureCacheKey(name),mask,clamp].join('|');const texture=await cachedRequest(this.textures,key,async()=>{
    if(this.textureDetails&&!visibility&&!mask&&(/(?:^|\/)blobs\//.test(name)||nativeTextureInfo(new URL(root+name,document.baseURI).pathname))){
     const texture=await this.textureDetails.load(new URL(root+name,document.baseURI).href,async url=>{const parsed=new URL(url,location.href),size=Number(parsed.searchParams.get('plannerTextureSize'));parsed.searchParams.delete('plannerTextureSize');return sceneryTexture(await resource(parsed.href,'blob','default',priority),size?nativeTextureDimensions(parsed.pathname,size):null);},priority);
     texture.colorSpace=mask?THREE.NoColorSpace:THREE.SRGBColorSpace;
     texture.anisotropy=4;texture.wrapS=texture.wrapT=clamp?THREE.ClampToEdgeWrapping:THREE.RepeatWrapping;return texture;
    }
    const pack=repairedEnvironmentTexturePack(name)||this.catalog.texturePacks?.[name];
    let source;
    if(this.catalog.directTexturePacks?.[pack])try{source=await resource(root+name,'blob','default',priority);}catch{/* Older deployment: use its complete pack. */}
    source??=pack?(await this.pack(pack))[name]:await resource(root+name,'blob','default',priority);
     const texture=await sceneryTexture(source);
     texture.colorSpace=mask?THREE.NoColorSpace:THREE.SRGBColorSpace;
     texture.anisotropy=4;texture.wrapS=texture.wrapT=clamp?THREE.ClampToEdgeWrapping:THREE.RepeatWrapping;return texture;
   });textureRefs.set(key,texture);return texture;};
   // A model can have dozens of materials. Discover all texture dependencies
   // before the material workers: otherwise three materials at a time create
   // a long request waterfall even when geometry is already cached.
   const dependencies=new Map(),addTexture=(name,mask=false,clamp=false)=>{if(name)dependencies.set([textureCacheKey(name),mask,clamp].join('|'),[name,mask,clamp]);};
   if(!surfaceWater)for(const m of d.materials||[]){if(!solidFoliage&&(!visibility||m.alphaTest>0))addTexture(m.texture,false,!!m.bake);if(!visibility)for(const [i,layer]of (m.layers||[]).entries())if(layer.image?.texture)addTexture('../'+layer.image.texture,i===4);}
   const textures=await Promise.allSettled([...dependencies.values()].map(args=>loadTexture(...args)));
   const failed=textures.find(r=>r.status==='rejected');if(failed)throw failed.reason;
   created=await mapLimited(d.materials||[{}],3,async(m,index)=>{
    const map=!surfaceWater&&!solidFoliage&&m.texture&&(!visibility||m.alphaTest>0)?await loadTexture(m.texture,false,!!m.bake):null;
    if(visibility)return new THREE.MeshBasicMaterial({map,alphaTest:m.alphaTest||0,transparent:!!m.transparent});
    // Native ground decals share the terrain plane. Their depth layer must be
    // ahead of the detailed terrain's -1 bias, also when nearing the horizon.
    // Single-pass transparency avoids drawing both sides of a flat decal.
    const layer=meta.groundDecal|| (meta.missionDecal?2:0);
    const softDecal=!!layer&&((m.alphaTest||0)>0||m.transparent);
    const material=surfaceWater?sceneryMaterial({color:0x547d8c,side:THREE.DoubleSide}):sceneryMaterial({map,color:m.color||0xffffff,alphaTest:softDecal?.005:m.alphaTest||0,transparent:softDecal||!!m.transparent,depthWrite:softDecal?false:m.depthWrite!==false,polygonOffset:!!m.polygonOffset||!!layer,polygonOffsetFactor:layer?-4*layer:m.polygonOffsetFactor||0,polygonOffsetUnits:layer?-4*layer:m.polygonOffsetUnits||0,side:m.doubleSided?THREE.DoubleSide:THREE.FrontSide},!!this.scene.userData.replayEnhancedLighting);
    if(m.layers&&!surfaceWater){const layers=[];await applyBuildingLayers(material,m.layers,async(...args)=>{const texture=await loadTexture(...args);layers.push(texture);return texture;});this.textureDetails?.track(material,layers);}
    if(needsNativeFoliageResponse(meta,d,index))applyNativeFoliageResponse(material);
    if(layer)material.forceSinglePass=true;
    return material;
   });
   const materials=d.groups?.length?created:created[0];
   if(!visibility)prepareObjectAmbient(g,materials,{category:meta.category,enabled:!!this.scene.userData.objectAmbientEnabled&&!surfaceWater&&!meta.groundDecal&&!meta.missionDecal,priority});
   const model={geometry:g,materials,meta,detail:!!detailUrl,source:d.sourceModel,textureRefs};
   if(!visibility&&meta.visibilityFile&&detailUrl!==meta.visibilityFile){
    g.userData.visibilityLoader=async()=>{if(g.userData.visibilityModel)return;this.visibilityGeometry??=new Map();g.userData.visibilityModel=await cachedRequest(this.visibilityGeometry,id,()=>this.readModel(id,false,true));};
   }
   return model;
  }catch(error){g.dispose();for(const material of created)material.dispose();throw error;}
 }
 async pack(file){
  this.packs??=new Map();this.pendingPacks??=new Map();
  if(this.packs.has(file)){const value=this.packs.get(file);this.packs.delete(file);this.packs.set(file,value);return value.data;}
  return cachedRequest(this.pendingPacks,file,async()=>{const value=await readPack(file);this.packs.set(file,value);this.packBytes=(this.packBytes||0)+value.bytes;while(this.packBytes>32*1024*1024&&this.packs.size>1){const oldest=this.packs.keys().next().value;this.packBytes-=this.packs.get(oldest).bytes;this.packs.delete(oldest);}this.pendingPacks.delete(file);return value.data;});
 }
 async makeBatches(instances,onReady=null,detail=false,detailCells=null,reuse=[]){
  const groups=new Map();
  for(const a of instances){const high=!!detail&&(!detailCells||detailCells.has(detailCellKey(a))),key=a[0]+':'+high;if(!groups.has(key))groups.set(key,{id:a[0],rows:[],high});groups.get(key).rows.push(a);}
  for(const g of groups.values())this.prioritizeModel(g.id,g.high,g.rows);
  const point=this.cameraPosition;
  const distance=rows=>point?rows.reduce((best,a)=>Math.min(best,Math.hypot(a[1]-this.half-point.x,this.half-a[3]-point.z)),Infinity):0;
  const byModel=new Map();
  for(const group of groups.values()){if(!byModel.has(group.id))byModel.set(group.id,[]);byModel.get(group.id).push(group);}
  const ordered=[...byModel.values()].map(parts=>({parts,distance:Math.min(...parts.map(g=>distance(g.rows)))})).sort((a,b)=>a.distance-b.distance);
  const discard=mesh=>{if(!mesh.parent&&!this.shared.owners.has(mesh)&&!reuse.includes(mesh)){this.reveal.release(mesh);mesh.dispose();}};
  // Prepare both sides of a LOD split together: the distant base portion
  // must not sit at the back of the queue holding up its cached near portion.
  const results=await mapLimited(ordered,5,({parts})=>mapLimited(parts,2,async({id,rows,high})=>{
   const previous=reuse.find(mesh=>mesh.userData.modelRequestDetail===high&&mesh.userData.rows?.length===rows.length&&rows.every((row,i)=>row===mesh.userData.rows[i]));
   if(previous){onReady?.(previous);return previous;}
   const model=await this.model(id,high),record=this.modelRecords?.get(high?id+':high':id);
   if(record&&point){const nearest=rows.reduce((best,row)=>Math.hypot(row[1]-this.half-point.x,this.half-row[3]-point.z)<Math.hypot(best[1]-this.half-point.x,this.half-best[3]-point.z)?row:best);const oldDistance=record.anchor?Math.hypot(record.anchor[0]-this.half-point.x,this.half-record.anchor[1]-point.z):Infinity;if(distance([nearest])<oldDistance)record.anchor=[nearest[1],nearest[3]];}
   const priority=()=>this.modelPriority(id,high);await this.prepareModel?.(model,priority);await sceneryCommit(priority);const pause=workBudget(priority);if(pause)await pause;
   const mesh=new THREE.InstancedMesh(model.geometry,model.materials,rows.length),mat=new THREE.Matrix4();
   rows.forEach((a,i)=>{mat.set(a[4],a[5],a[6],a[1]-this.half,a[7],a[8],a[9],a[2]+(Number.isFinite(a[13])&&!isWaterModel(model.meta)&&!this.preserveASL?.(a[1],a[3])?this.height(a[1],a[3])-a[13]:0),a[10],a[11],a[12],this.half-a[3],0,0,0,1);mesh.setMatrixAt(i,mat);});
   mesh.matrixAutoUpdate=false;mesh.userData.rows=rows;mesh.userData.modelDetail=!!model.detail;mesh.userData.modelRequestDetail=high;mesh.userData.surfaceWater=isWaterModel(model.meta);
   mesh.userData.groundBounds=rows.reduce((b,a)=>[Math.min(b[0],a[1]),Math.min(b[1],a[3]),Math.max(b[2],a[1]),Math.max(b[3],a[3])],[Infinity,Infinity,-Infinity,-Infinity]);
   mesh.computeBoundingSphere();mesh.userData.category=model.meta.category;mesh.renderOrder=model.meta.groundDecal||(model.meta.missionDecal?2:0);this.decorate?.(mesh);onReady?.(mesh);return mesh;
  },discard),parts=>parts.forEach(discard));
  return results.flat();
 }

 addMissionObjects(rows){this.missionCells=new Map();this.missionEnabled=true;for(const row of rows){const key='mission:'+Math.floor(row[1]/512)+':'+Math.floor(row[3]/512);if(!this.missionCells.has(key))this.missionCells.set(key,[]);this.missionCells.get(key).push(row);}this.lastKey='';}
 setMissionObjects(enabled){this.missionEnabled=enabled;this.lastKey='';}
 async loadBuildings(){
  this.buildingCells=new Map();
  if(this.world.buildingChunks){
   this.buildingTiles=this.world.buildingChunks;
   this.stats.buildings=this.buildingTiles.reduce((n,tile)=>n+tile.instances,0);
  }else{
   const d=await read(root+this.world.buildings);
   for(const row of d.instances.filter(a=>!terrainObjectHidden(a,this.catalog.models[a[0]]?.category,this.hideAreas,this.nativeTerrainTypes,this.terrainReplacementSources))){const key=Math.floor(row[1]/512)+':'+Math.floor(row[3]/512);if(!this.buildingCells.has(key))this.buildingCells.set(key,[]);this.buildingCells.get(key).push(row);}
   this.stats.buildings=d.instances.length;
  }
  this.buildingBatches=new Map();this.natureBatches=new Map();this.failures=0;
 }
 async tilePack(file){
  this.tilePackCache??=new Map();this.tilePackPending??=new Map();
  if(this.tilePackCache.has(file)){const b=this.tilePackCache.get(file);this.tilePackCache.delete(file);this.tilePackCache.set(file,b);return b;}
  return cachedRequest(this.tilePackPending,file,async()=>{const b=await resource(root+file,'arrayBuffer');this.tilePackCache.set(file,b);this.tilePackBytes=(this.tilePackBytes||0)+b.byteLength;while(this.tilePackBytes>8*1024*1024&&this.tilePackCache.size>1){const k=this.tilePackCache.keys().next().value;this.tilePackBytes-=this.tilePackCache.get(k).byteLength;this.tilePackCache.delete(k);}this.tilePackPending.delete(file);return b;});
 }
 async tile(tileInfo){return cachedRequest(this.tiles,tileInfo.file,async()=>{
  const url=root+tileInfo.file+(this.world.assetVersion?'?v='+this.world.assetVersion:''),raw=tileInfo.pack?(await decodeBrotli((await this.tilePack(tileInfo.pack)).slice(tileInfo.offset,tileInfo.offset+tileInfo.length))).slice().buffer:await resource(url,'arrayBuffer'),signature=new Uint8Array(raw,0,Math.min(2,raw.byteLength)),buffer=signature[0]===31&&signature[1]===139?await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():raw;
  const decoded=unpackPlacements(buffer),v=new DataView(decoded.buffer,decoded.byteOffset,decoded.byteLength),n=v.getUint32(0,true),rows=[];if(decoded.byteLength!==4+n*this.catalog.binaryRecordBytes)throw Error('Invalid environment tile: '+url);
  for(let i=0,o=4;i<n;i++,o+=this.catalog.binaryRecordBytes){if(i%256===0){const wait=workBudget();if(wait)await wait;}const a=[v.getUint16(o,true)];for(let k=0;k<13;k++)a.push(v.getFloat32(o+2+k*4,true));if(!terrainObjectHidden(a,this.catalog.models[a[0]]?.category,this.hideAreas,this.nativeTerrainTypes,this.terrainReplacementSources))rows.push(a);}return rows;
 });}
 retry(){this.failedJobs?.clear();this.lastKey='';this.stats.error=null;}
 async update(target,distance,quality){
  this.failedJobs??=new Map();this.activeJobs??=new Set();this.cameraPosition={x:target.x,z:target.z};
  const size=this.world.tileSize,x=target.x+this.half,y=this.half-target.z,radius=this.observerRange??natureObjectRange(this.world,quality),buildingRadius=this.observerRange??mapObjectRange(this.world);
  const key=[Math.floor(x/32),Math.floor(y/32),Math.floor((target.y||0)/32),this.focus&&Math.floor(this.focus.x/128),this.focus&&Math.floor(this.focus.z/128),radius,this.vegetation,this.enabled,this.detailEnabled,!!this.detailModels].join(':');
  const retryDue=[...this.failedJobs.values()].some(f=>f.attempts<3&&performance.now()>=f.retryAt);
  if(key===this.lastKey&&!retryDue)return this.pending;this.lastKey=key;this.modelDistances=new Map();
  const jobs=[],distanceTo=(cx,cy,cell)=>Math.hypot((cx+.5)*cell-x,(cy+.5)*cell-y);
  // Keep a small loaded rim so reversing a zoom does not unload and rebuild
  // the same tiles. New tiles still enter at the original drawing distance.
  const storedKeys=new Map([this.buildingBatches,this.natureBatches].map(store=>[store,new Map([...store.keys()].map(key=>[key.split('|')[0],key]))]));
  const retain=(store,key)=>storedKeys.get(store).has(key)?256:0;
  if(this.missionEnabled)for(const [key,rows]of this.missionCells||[]){const [,cx,cy]=key.split(':').map(Number),distance=distanceTo(cx,cy,512);if(distance<buildingRadius+363+retain(this.buildingBatches,key))jobs.push({id:'b:'+key,key,rows,distance,store:this.buildingBatches,nature:false});}
  if(this.enabled)for(const [key,rows]of this.buildingCells){const [cx,cy]=key.split(':').map(Number),distance=distanceTo(cx,cy,512);if(distance<buildingRadius+363+retain(this.buildingBatches,key))jobs.push({id:'b:'+key,key,rows,distance,store:this.buildingBatches,nature:false});}
  if(this.enabled)for(const tile of this.buildingTiles||[]){const distance=distanceTo(tile.x,tile.y,size);if(distance<buildingRadius+size*.71+retain(this.buildingBatches,tile.file))jobs.push({id:'b:'+tile.file,key:tile.file,tile,distance,store:this.buildingBatches,nature:false});}
  if(this.vegetation)for(const tile of this.world.chunks){const distance=distanceTo(tile.x,tile.y,size);if(distance<radius+size*.71+retain(this.natureBatches,tile.file))jobs.push({id:'n:'+tile.file,key:tile.file,tile,distance,store:this.natureBatches,nature:true});}
  // Prepared detail is distance-limited. Far scenery keeps its lightweight
  // batches; changing LOD preserves the previous batch until its replacement
  // has finished, including textures and GPU preparation.
  for(const job of jobs){
   if(!this.detailModels)continue;
   const previous=storedKeys.get(job.store).get(job.key);
   const cell=job.tile?size:512,[cx,cy]=job.tile?[job.tile.x,job.tile.y]:job.key.split(':').slice(-2).map(Number);
   const plan=this.detailEnabled&&Math.abs((target.y||0)-this.height(x,y))<650
    ?sceneryDetailPlan(cx,cy,cell,x,y,job.nature,previous?.split('|')[1]):{key:'base',cells:null};
   job.detail=plan.key!=='base';job.detailCells=plan.cells;
   job.baseKey=job.key;job.key+='|'+plan.key;
   job.id=(job.nature?'n:':'b:')+job.key;
   if(previous&&previous!==job.key)job.replaces=previous;
  }
  const replacementKeys=new Set(jobs.filter(j=>j.replaces).map(j=>(j.nature?'n:':'b:')+j.replaces));
  // Replace queued work during downloads; both layers share proximity priority.
  this.wanted=new Set(jobs.map(job=>job.id));this.refreshModelPriorities();
  for(const [id,entry]of this.retiring)if(this.wanted.has(id)&&!this.activeJobs.has(id)){
   this.retiring.delete(id);entry.store.set(entry.key,entry.meshes);
   for(const mesh of entry.meshes){mesh.visible=true;this.reveal.add(mesh);}
  }
  for(const job of jobs)if(job.replaces&&job.store.has(job.key)&&job.store.has(job.replaces)){
   this.retire((job.nature?'n:':'b:')+job.replaces,job.replaces,job.store.get(job.replaces).filter(mesh=>!job.store.get(job.key).includes(mesh)),job.store,false);job.store.delete(job.replaces);
  }
  for(const [store,prefix]of [[this.buildingBatches,'b:'],[this.natureBatches,'n:']])for(const [key,meshes]of store)if(!this.wanted.has(prefix+key)&&!replacementKeys.has(prefix+key)){
   this.retire(prefix+key,key,meshes,store);store.delete(key);this.tiles.delete(key.split('|')[0]);
  }
  for(const id of this.failedJobs.keys())if(!this.wanted.has(id))this.failedJobs.delete(id);
  const priority=job=>{
   if(!this.focus)return job.distance;
   const cell=job.tile?size:512,[cx,cy]=job.tile?[job.tile.x,job.tile.y]:(job.baseKey||job.key).split(':').slice(-2).map(Number);
   // At an overview angle the ground under the camera is mostly off screen.
   // Prepare the looked-at area first while retaining the same complete range.
   return Math.hypot((cx+.5)*cell-this.half-this.focus.x,this.half-(cy+.5)*cell-this.focus.z)+job.distance*.15;
  };
  this.jobs=jobs.filter(job=>{const failure=this.failedJobs.get(job.id);return !job.store.has(job.key)&&!this.activeJobs.has(job.id)&&(!failure||failure.attempts<3&&performance.now()>=failure.retryAt);}).sort((a,b)=>priority(a)-priority(b));
  this.prefetchTilePacks();
  this.prefetchModels();
  this.syncBatches();if(this.stats.loading)return this.pending;
  this.stats.loading=true;sceneryLoading(true);environmentCheckpoint('start');
  this.firstViewReady??=new Promise(resolve=>{this.firstViewResolve=resolve;});
  this.pending=Promise.all(Array.from({length:this.tileWorkers||4},()=>this.loadNext())).finally(()=>{this.stats.loading=false;sceneryLoading(false);this.firstViewResolve?.();this.firstViewResolve=null;this.syncBatches();environmentCheckpoint('ready',{tiles:this.buildingBatches.size+this.natureBatches.size,models:this.geometry.size,failures:this.failedJobs.size});});
  return this.pending;
 }
 retire(id,key,meshes,store,recover=true){
  if(!meshes.length)return;
  // A partial LOD replacement no longer owns the unchanged batches. Do not
  // revive that subset as a complete tile when the camera reverses direction.
  if(!recover)id+=':replacement:'+(this.retiredGeneration=(this.retiredGeneration||0)+1);
  const entry={id,key,meshes,store,left:meshes.length,pending:new Set(meshes)};this.retiring.set(id,entry);
  this.retirementQueue??=[];for(const mesh of meshes)this.retirementQueue.push({entry,mesh});
 }
 tick(now){
  // A fast zoom can retire thousands of instances at once. Keep pending
  // sources in their shared batches and start only a few fades per frame.
  const deadline=performance.now()+.4;let started=0;
  while(this.retirementQueue?.length&&started<8&&performance.now()<deadline){
   const {entry,mesh}=this.retirementQueue.shift();if(this.retiring.get(entry.id)!==entry)continue;
   entry.pending.delete(mesh);started++;this.shared.release(mesh);
   this.reveal.hide(mesh,()=>{
    if(this.retiring.get(entry.id)!==entry)return;
    // A tile retires over several frames. Keep completed parts recoverable
    // until the final fade ends: a camera reversal can revive the whole tile.
    mesh.visible=false;
    if(--entry.left===0){
     for(const part of entry.meshes){this.scene.remove(part);part.dispose();}
     this.modelCacheDirty=true;this.retiring.delete(entry.id);
    }
   },now);
  }
  if(this.reveal.tick(now))this.shared.dirty=true;
  if(this.shared.dirty)this.shared.sync([...this.buildings,...this.nature,...[...this.retiring.values()].flatMap(entry=>[...(entry.pending||[])])],this.reveal.active);
  if(now-(this.lastModelTrim||0)>2000){this.lastModelTrim=now;this.trimDetailedModels();}
 }
 syncBatches(){
  this.stats.progress=environmentProgress(this.wanted,this.buildingBatches,this.natureBatches,this.activeJobs,this.failedJobs);this.onProgress?.(this.stats.progress);
  this.shared.dirty=true;
  this.buildings=[...this.buildingBatches.values()].flat();this.nature=[...this.natureBatches.values()].flat();
  this.stats.nature=this.nature.reduce((n,mesh)=>n+mesh.count,0);this.stats.error=this.failedJobs?.values().next().value?.message||null;
 }
 prefetchTilePacks(){
  // Read a few upcoming placement bundles while the current tiles spend their
  // frame budget building GPU batches. Cache/network bounds still apply;
  // a camera move replaces the look-ahead list.
  const packs=new Set();
  for(const job of this.jobs){
   if(job.tile?.pack)packs.add(job.tile.pack);
   if(packs.size===3)break;
  }
  for(const pack of packs)this.tilePack(pack).catch(()=>{});
 }
 prefetchModels(){
  if(!this.prefetchEnabled)return;
  this.preloadedJobs??=new Set();this.modelPrefetch??=createLimiter(6);this.tilePrefetch??=createLimiter(4);
  for(const id of this.preloadedJobs)if(!this.wanted.has(id))this.preloadedJobs.delete(id);
  // Once the first tile is visible, discover the entire requested view without
  // waiting for GPU commits. Placement decoding and unique model reads have
  // independent bounds; neither stage changes visibility or drawing distance.
  for(const job of this.firstTileReady?this.jobs:this.jobs.slice(0,8)){
   if(this.preloadedJobs.has(job.id))continue;this.preloadedJobs.add(job.id);
   this.tilePrefetch(async()=>{
    if(!this.wanted.has(job.id)){this.preloadedJobs.delete(job.id);return;}
    const rows=job.rows||await this.tile(job.tile);
    if(!this.wanted.has(job.id)){
     this.preloadedJobs.delete(job.id);if(job.tile&&!this.activeJobs?.has(job.id))this.tiles.delete(job.tile.file);return;
    }
    this.rememberModelPriorities(job,rows);
    const models=new Map();
    for(const row of rows){const detail=!!job.detail&&(!job.detailCells||job.detailCells.has(detailCellKey(row)));this.prioritizeModel(row[0],detail,[row]);models.set(row[0]+':'+detail,{id:row[0],detail});}
    for(const {id,detail} of models.values())this.prefetchModel(id,job,detail);
   }).catch(()=>{this.preloadedJobs.delete(job.id);});
  }
 }
 prefetchModel(id,job,detail=job.detail){
  const key=detail?id+':high':id;
  if(this.geometry.has(key))return;
  this.prefetchedModels??=new Map();
  const queued=this.prefetchedModels.get(key);
  if(queued){queued.jobs.add(job.id);return;}
  const entry={jobs:new Set([job.id])};this.prefetchedModels.set(key,entry);
  this.modelPrefetch(()=>{
   if([...entry.jobs].some(id=>this.wanted.has(id)))return this.model(id,detail);
  },()=>this.modelPriority(id,detail)).catch(()=>{for(const id of entry.jobs)this.preloadedJobs.delete(id);}).finally(()=>{
   if(this.prefetchedModels.get(key)===entry)this.prefetchedModels.delete(key);
  });
 }
 async loadNext(){
  while(this.jobs.length){
   const job=this.jobs.shift(),partial=[];this.activeJobs.add(job.id);
   this.prefetchTilePacks();
   this.prefetchModels();
   try{
    const reused=job.replaces?job.store.get(job.replaces)||[]:[];
    const rows=job.rows||await this.tile(job.tile),counts=new Map(),ready=new Map();
    this.rememberModelPriorities(job,rows);
    for(const row of rows)counts.set(row[0],(counts.get(row[0])||0)+1);
    let meshes=await this.makeBatches(rows,mesh=>{
     if(!this.wanted.has(job.id))return;
     if(job.replaces){
      // Commit complete model groups, not a whole 512 m tile. A slow texture
      // on another house must not hold back a ready/cached nearby building.
      // Both near/far portions of one model must be ready before retiring it.
      const previous=job.store.get(job.replaces),id=mesh.userData.rows?.[0]?.[0];
      if(!previous||previous!==reused||id===undefined)return;
      if(!ready.has(id))ready.set(id,[]);const parts=ready.get(id);parts.push(mesh);
      if(parts.reduce((n,m)=>n+m.userData.rows.length,0)!==counts.get(id))return;
      const old=previous.filter(m=>m.userData.rows?.[0]?.[0]===id);
      const removed=old.filter(m=>!parts.includes(m));
      if(!removed.length&&parts.every(m=>old.includes(m)))return;
      this.retire(job.id+':model:'+id,job.replaces,removed,job.store,false);
      for(let i=previous.length-1;i>=0;i--)if(old.includes(previous[i]))previous.splice(i,1);
      previous.push(...parts);this.alignMeshes(parts);
      for(const part of parts)if(!part.parent&&!this.shared.owners.has(part)){part.visible=job.nature?this.vegetation:this.enabled;this.scene.add(part);this.reveal.add(part);}
      this.syncBatches();return;
     }
     this.alignMeshes([mesh]);partial.push(mesh);job.store.set(job.key,partial);mesh.visible=job.nature?this.vegetation:this.enabled;this.scene.add(mesh);this.reveal.add(mesh);environmentCheckpoint('first-object');
    },job.detail,job.detailCells,reused);
    // The camera can leave and return while a replacement downloads. Its old
    // tile may already have retired; never adopt buffers with pending disposal.
    if(this.wanted.has(job.id)&&reused.length&&job.store.get(job.replaces)!==reused){
     for(const mesh of meshes)if(!reused.includes(mesh)){this.reveal.release(mesh);mesh.dispose();}
     meshes=await this.makeBatches(job.rows||await this.tile(job.tile),null,job.detail,job.detailCells);
    }
    if(this.wanted.has(job.id)){
     if(job.replaces&&job.store.has(job.replaces)){
      this.retire((job.nature?'n:':'b:')+job.replaces,job.replaces,job.store.get(job.replaces).filter(mesh=>!meshes.includes(mesh)),job.store,false);job.store.delete(job.replaces);
     }
     if(this.retiring.has(job.id)){this.retiring.delete(job.id);for(const mesh of meshes)if(mesh.parent===this.scene)this.reveal.add(mesh);}
     this.alignMeshes(meshes);job.store.set(job.key,meshes);for(const mesh of meshes){if(this.shared.owners.has(mesh))continue;mesh.visible=job.nature?this.vegetation:this.enabled;if(mesh.parent!==this.scene){this.scene.add(mesh);this.reveal.add(mesh);}}
     this.failedJobs.delete(job.id);environmentCheckpoint('first-tile');
     this.firstViewResolve?.();this.firstViewResolve=null;
     if(!this.firstTileReady){this.firstTileReady=true;this.prefetchModels();}
    }else{for(const mesh of meshes)if(!mesh.parent&&!this.shared.owners.has(mesh)){this.reveal.release(mesh);mesh.dispose();}if(job.tile)this.tiles.delete(job.baseKey||job.key);}
   }catch(error){
    if(this.retiring.get(job.id)?.meshes===partial)this.retiring.delete(job.id);
    for(const mesh of partial){this.shared.release(mesh);this.reveal.release(mesh);this.scene.remove(mesh);mesh.dispose();}if(job.store.get(job.key)===partial)job.store.delete(job.key);
    if(this.wanted.has(job.id)){const attempts=(this.failedJobs.get(job.id)?.attempts||0)+1;this.failedJobs.set(job.id,{attempts,retryAt:performance.now()+1000*attempts,message:error.message});console.warn(error);}
   }finally{this.activeJobs.delete(job.id);this.syncBatches();}
  }
 }

 async prepareGround(detail){
  const prepared=new Map(),region=detail.patch.box;
  for(const mesh of [...this.buildings,...this.nature]){
   const rows=mesh.userData.rows,b=mesh.userData.groundBounds;if(!rows||b&&(b[0]>region[2]||b[2]<region[0]||b[1]>region[3]||b[3]<region[1]))continue;
   const from=new Float32Array(rows.length),to=new Float32Array(rows.length);
   for(let i=0;i<rows.length;i++){
    if(i%128===0){const wait=workBudget();if(wait)await wait;}
    const a=rows[i],fixed=mesh.userData.surfaceWater||!Number.isFinite(a[13])||this.preserveASL?.(a[1],a[3]);from[i]=a[2]+(fixed?0:detail.height(a[1],a[3],0)-a[13]);to[i]=a[2]+(fixed?0:detail.height(a[1],a[3],1)-a[13]);
   }
   prepared.set(mesh,{box:detail.patch.box,from,to});
  }
  return prepared;
 }
 alignMeshes(meshes,regions=null,settled=true,detail=null){
  for(const mesh of meshes){
   const rows=mesh.userData.rows;if(!rows)continue;
   const bounds=mesh.userData.groundBounds;
   if(regions&&bounds&&!regions.some(b=>bounds[0]<=b[2]&&bounds[2]>=b[0]&&bounds[1]<=b[3]&&bounds[3]>=b[1]))continue;
   let changed=false,maxDelta=0;
   let transition=mesh.userData.heightTransition;
   if(detail?.preparedGround?.has(mesh)){transition=detail.preparedGround.get(mesh);mesh.userData.heightTransition=transition;detail.preparedGround.delete(mesh);}
   if(detail?.patch&&transition?.box!==detail.patch.box){
    const from=new Float32Array(rows.length),to=new Float32Array(rows.length);
    for(let i=0;i<rows.length;i++){const a=rows[i],fixed=!Number.isFinite(a[13])||this.preserveASL?.(a[1],a[3]);from[i]=a[2]+(fixed?0:detail.height(a[1],a[3],0)-a[13]);to[i]=a[2]+(fixed?0:detail.height(a[1],a[3],1)-a[13]);}
    transition=mesh.userData.heightTransition={box:detail.patch.box,from,to};
   }
   for(let i=0;i<rows.length;i++){
    const a=rows[i];if(!Number.isFinite(a[13]))continue;
    if(regions&&!detail?.patch&&!regions.some(b=>a[1]>=b[0]&&a[1]<=b[2]&&a[3]>=b[1]&&a[3]<=b[3]))continue;
    const y=detail?.patch?transition.from[i]+(transition.to[i]-transition.from[i])*detail.blend.value:a[2]+(mesh.userData.surfaceWater||this.preserveASL?.(a[1],a[3])?0:this.height(a[1],a[3])-a[13]),offset=i*16+13;
    const delta=Math.abs(mesh.instanceMatrix.array[offset]-y);if(delta<.0001)continue;
    maxDelta=Math.max(maxDelta,delta);mesh.instanceMatrix.array[offset]=y;changed=true;
   }
   if(changed||settled){
    if(settled||!mesh.boundingSphere)mesh.computeBoundingSphere();else mesh.boundingSphere.radius+=maxDelta;
    if(changed)mesh.instanceMatrix.needsUpdate=true;
    this.shared.updateMatrices(mesh,maxDelta,settled,true);
   }
  }
 }
 alignGround(regions=null,settled=true,detail=null){this.alignMeshes(this.buildings,regions,settled,detail);this.alignMeshes(this.nature,regions,settled,detail);}

 setBuildings(v){this.enabled=v;this.lastKey='';this.setLayer(this.buildings,v);}
 setNature(v){this.vegetation=v;this.lastKey='';this.setLayer(this.nature,v);}
 setLayer(meshes,visible){this.shared.dirty=true;for(const mesh of meshes){this.shared.release(mesh);if(visible){mesh.visible=true;this.reveal.add(mesh);}else this.reveal.hide(mesh,()=>{mesh.visible=false;});}}
}
export async function loadEnvironmentCatalog(world){
 const file=encodeURIComponent(world)+'.json';
 return read(root+'worlds/'+file,'no-cache').catch(async error=>{
  const shared=await fullCatalog();if(!shared.worlds[world])throw error;
  return {...shared,models:{...shared.models}};
 });
}
