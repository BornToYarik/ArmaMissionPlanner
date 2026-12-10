import {TerrainSurfaces} from './terrain-surfaces.js';
import * as THREE from './vendor/three.module.js';

const GRID=4,COUNT=GRID*GRID,FADE=650;
export function groundDetailMean(texture){
 // Native ground colour is often dark green/brown, not neutral grey. Using
 // sample*2 then clamping made almost every texel the same .65 multiplier.
 // Normalise only luminance, retaining the satellite's actual surface colour.
 if(!texture?.image)return .5;
 if(texture.userData.groundMean!==undefined)return texture.userData.groundMean;
 const canvas=new OffscreenCanvas(64,64),context=canvas.getContext('2d',{willReadFrequently:true});
 context.drawImage(texture.image,0,0,64,64);const pixels=context.getImageData(0,0,64,64).data;let total=0;
 for(let i=0;i<pixels.length;i+=4)total+=pixels[i]*.2126+pixels[i+1]*.7152+pixels[i+2]*.0722;
 return texture.userData.groundMean=Math.max(.02,total/(64*64*255));
}
export const groundDetailGLSL=`
uniform float groundDetailAverage,groundDetailEnhanced;
// Enhanced views use mapped native surfaces instead of a generic high-pass
// detail layer, keeping each area's actual ground material.
vec3 groundGrain(vec3 sampleColor,vec3 broadColor){return groundDetailEnhanced<.5?clamp(sampleColor*2.,vec3(.65),vec3(1.35)):vec3(1.);}

`;
export const satelliteSlot=(x,y)=>((y%GRID+GRID)%GRID)*GRID+(x%GRID+GRID)%GRID;
export function validateSatelliteLayout(data,size){
 if(data?.version!==1||data.size!==size||!Number.isFinite(data.tileSize)||data.tileSize<=0||
  !Number.isFinite(data.step)||data.step<=0||!Number.isFinite(data.border)||data.border<0||
  Math.abs(data.tileSize-data.step-2*data.border)>.02||
  !Array.isArray(data.origin)||data.origin.length!==2||!data.origin.every(Number.isFinite)||
  !Number.isInteger(data.columns)||!Number.isInteger(data.rows)||data.columns<1||data.rows<1||data.columns*data.rows>20000||
  !Array.isArray(data.tiles)||data.tiles.length!==data.columns*data.rows||
  !data.tiles.every(x=>x===null||/^[a-f0-9]{64}$/.test(x))||![4,64,128,256,512,1024].includes(data.resolution)||
  (data.localTiles!==undefined&&(!Array.isArray(data.localTiles)||!data.localTiles.every(x=>/^[a-f0-9]{64}$/.test(x)))))throw Error('Invalid terrain texture layout');
 return data;
}
export function satelliteWindow(data,position,target){
 // Prefer the looked-at ground, but never abandon the ground directly under
 // a nearby camera when the orbit target lies far beyond the visible scene.
 const dx=target.x-position.x,dz=target.z-position.z,d=Math.hypot(dx,dz),reach=Math.min(d,data.step*.35),scale=d?reach/d:0;
 const x=position.x+dx*scale+data.size/2,y=position.z+dz*scale+data.size/2;
 const cx=Math.floor((x-data.origin[0])/data.step),cy=Math.floor((y-data.origin[1])/data.step),result=[];
 for(let row=cy-1;row<=cy+2;row++)for(let col=cx-1;col<=cx+2;col++){
  if(col<0||row<0||col>=data.columns||row>=data.rows)continue;
  const hash=data.tiles[row*data.columns+col];if(!hash)continue;
  result.push({col,row,hash,slot:satelliteSlot(col,row),distance:Math.hypot(data.origin[0]+(col+.5)*data.step-x,data.origin[1]+(row+.5)*data.step-y)});
 }
 return result.sort((a,b)=>a.distance-b.distance);
}

const shader=`
uniform highp sampler2DArray nativeSatellite;
uniform vec4 nativeSlots[16];
uniform vec4 nativeLayout;
uniform vec2 nativeOrigin;
uniform float nativeEnabled,nativeRange;
varying vec3 nativeGroundWorld;
int nativeSlot(vec2 c){vec2 s=mod(c,4.);return int(s.y)*4+int(s.x);}
float nativeReady(vec2 c){vec4 s=nativeSlots[nativeSlot(c)];return all(lessThan(abs(s.xy-c),vec2(.1)))?s.z:0.;}
vec3 nativeGroundColor(vec3 coarse,vec2 world){
 vec2 dx=dFdx(world)/nativeLayout.x,dy=dFdy(world)/nativeLayout.x;
 if(nativeEnabled<.5)return coarse;
 float distanceToEye=length(nativeGroundWorld-cameraPosition);
 float strength=1.-smoothstep(nativeRange*.6,nativeRange,distanceToEye);
 if(strength<=0.)return coarse;
 vec2 p=world+nativeLayout.w*.5,cell=floor((p-nativeOrigin)/nativeLayout.y);
 int slot=nativeSlot(cell);vec4 state=nativeSlots[slot];
 if(any(greaterThan(abs(state.xy-cell),vec2(.1)))||state.z<=0.)return coarse;
 vec2 within=p-nativeOrigin-cell*nativeLayout.y;
 // Smooth the frontier against a neighbour which has not arrived yet.
 vec2 edge=smoothstep(vec2(0.),vec2(16.),within);
 vec2 other=smoothstep(vec2(0.),vec2(16.),vec2(nativeLayout.y)-within);
 strength*=min(min(mix(nativeReady(cell-vec2(1.,0.)),state.z,edge.x),mix(nativeReady(cell-vec2(0.,1.)),state.z,edge.y)),
               min(mix(nativeReady(cell+vec2(1.,0.)),state.z,other.x),mix(nativeReady(cell+vec2(0.,1.)),state.z,other.y)));
 vec2 uv=(within+nativeLayout.z)/nativeLayout.x;
 return mix(coarse,textureGrad(nativeSatellite,vec3(uv,float(slot)),dx,dy).rgb,strength);
}`;

export class TerrainTextures{
 constructor(world,size,renderer,{mobile=false}={}){
  this.surfaces=new TerrainSurfaces(world,size,renderer,{mobile});this.world=world;this.size=size;this.renderer=renderer;this.mobile=mobile;this.slots=Array.from({length:COUNT},()=>({}));this.pending=0;this.wanted=[];this.failed=new Map();this.disposed=false;this.surfaces.onProgress=()=>this.pump();
  // A tiny placeholder keeps one shader variant throughout loading.
  this.texture=new THREE.DataArrayTexture(new Uint8Array(4*COUNT),1,1,COUNT);this.texture.colorSpace=THREE.SRGBColorSpace;this.texture.needsUpdate=true;
  this.uniforms={nativeSatellite:{value:this.texture},nativeSlots:{value:Array.from({length:COUNT},()=>new THREE.Vector4(-1e6,-1e6,0,0))},nativeLayout:{value:new THREE.Vector4(1,1,0,size)},nativeOrigin:{value:new THREE.Vector2()},nativeEnabled:{value:0},nativeRange:{value:700}};
  this.stats={ready:0,total:0,loading:0,errors:0,bytes:0,gpuBytes:0};
 }
 async load(){
  try{
   const response=await fetch(`terrain-texture-layout/${this.world}.json.gz?v=1`,{signal:AbortSignal.timeout(15000)});if(!response.ok)return;
   let bytes=await response.arrayBuffer();const signature=new Uint8Array(bytes);
   if(signature[0]===31&&signature[1]===139)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
   const data=validateSatelliteLayout(JSON.parse(new TextDecoder().decode(bytes)),this.size);if(this.disposed)return;
   this.layout=data;this.localTiles=new Set(data.localTiles||[]);const resolution=Math.min(this.mobile?256:1024,data.resolution);this.resolution=resolution;
   this.texture.dispose();this.texture=new THREE.DataArrayTexture(new Uint8Array(resolution*resolution*4*COUNT),resolution,resolution,COUNT);
   Object.assign(this.texture,{colorSpace:THREE.SRGBColorSpace,minFilter:THREE.LinearMipmapLinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:true,anisotropy:Math.min(8,this.renderer.capabilities.getMaxAnisotropy())});
   this.texture.needsUpdate=true;this.uniforms.nativeSatellite.value=this.texture;
   this.uniforms.nativeLayout.value.set(data.tileSize,data.step,data.border,data.size);this.uniforms.nativeOrigin.value.fromArray(data.origin);
   this.uniforms.nativeRange.value=Math.min(1200,data.step*1.25);
   this.stats.gpuBytes=resolution*resolution*4*COUNT*4/3;
  }catch(error){this.error=String(error);console.warn('Native ground texture unavailable',error);}
 }
 attach(materialShader,{margin=false}={}){
  Object.assign(materialShader.uniforms,this.uniforms);
  materialShader.vertexShader='varying vec3 nativeGroundWorld;\n'+materialShader.vertexShader;
  materialShader.vertexShader=materialShader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nnativeGroundWorld=(modelMatrix*vec4(transformed,1.)).xyz;');
  materialShader.fragmentShader=shader+'\n'+materialShader.fragmentShader;
  materialShader.fragmentShader=margin?materialShader.fragmentShader.replace('// native satellite continuation','edge=nativeGroundColor(edge,clamp(nativeGroundWorld.xz,vec2(-nativeLayout.w*.5+.001),vec2(nativeLayout.w*.5-.001)));'):
   materialShader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\n#ifdef USE_MAP\ndiffuseColor.rgb=nativeGroundColor(diffuseColor.rgb,nativeGroundWorld.xz);\n#endif');
  this.surfaces.attach(materialShader);
 }
 update(position,target,enabled=true){
  this.uniforms.nativeEnabled.value=enabled&&this.layout?1:0;
  this.surfaces.enabled=enabled;
  if(enabled&&!this.surfaces.started&&Math.abs(position.y-target.y)<240){this.surfaces.started=true;this.surfaces.load();}
  if(!this.layout||!enabled||this.disposed)return;
  this.wanted=satelliteWindow(this.layout,position,target);
  // At overview height the original map already supplies all screen pixels.
  if(Math.abs(position.y-target.y)>this.uniforms.nativeRange.value*1.2)this.wanted=[];
  this.pump();
 }
 pump(){
  if(this.disposed)return;
  for(const item of this.wanted){
   if(this.pending>=(this.mobile?2:4))break;
   const old=this.slots[item.slot];
   if(old.key===item.col+':'+item.row||old.loading||(this.failed.get(item.hash)||0)>performance.now())continue;
   const entry={...item,key:item.col+':'+item.row,loading:true};this.slots[item.slot]=entry;
   this.uniforms.nativeSlots.value[item.slot].set(item.col,item.row,0,0);
   this.pending++;this.fetchTile(entry).finally(()=>{entry.loading=false;this.pending--;this.pump();});
  }
  this.stats.total=this.wanted.length+this.surfaces.stats.total;this.stats.ready=this.surfaces.stats.ready+this.wanted.filter(x=>this.slots[x.slot].key===x.col+':'+x.row&&this.slots[x.slot].ready!==undefined).length;
  this.stats.loading=this.pending;this.stats.errors=this.surfaces.stats.errors+this.wanted.filter(x=>(this.failed.get(x.hash)||0)>performance.now()).length;
  const progressKey=[this.stats.ready,this.stats.total,this.stats.errors].join(':');
  if(this.progressKey!==progressKey){this.progressKey=progressKey;this.onProgress?.();}
 }
 async fetchTile(entry){
  try{
   const url=this.localTiles?.has(entry.hash)?`maps/native-satellite/${entry.hash}.webp`:`/blobs/${entry.hash.slice(0,2)}/${entry.hash}.webp`;
   const response=await fetch(url,{signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error('Terrain tile '+response.status);
   const blob=await response.blob();const bitmap=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
   if(this.disposed){bitmap.close();return;}
   const n=this.resolution,canvas=new OffscreenCanvas(n,n),context=canvas.getContext('2d',{willReadFrequently:true});
   context.drawImage(bitmap,0,0,n,n);bitmap.close();
   this.texture.image.data.set(context.getImageData(0,0,n,n).data,entry.slot*n*n*4);this.texture.addLayerUpdate(entry.slot);this.texture.needsUpdate=true;
   entry.ready=performance.now();this.stats.bytes+=blob.size;this.failed.delete(entry.hash);
  }catch(error){entry.key=null;this.failed.set(entry.hash,performance.now()+30000);this.error=String(error);}
 }
 tick(time){this.surfaces.tick(time);for(let i=0;i<COUNT;i++){const slot=this.slots[i];if(slot.ready!==undefined)this.uniforms.nativeSlots.value[i].z=Math.min(1,Math.max(0,(time-slot.ready)/FADE));}}
 dispose(){this.disposed=true;this.surfaces.dispose();this.texture.dispose();}
}
