import * as THREE from './vendor/three.module.js';

export function validateSurfaceLayout(data,size){
 if(data?.version!==1||data.size!==size||!Number.isInteger(data.resolution)||data.resolution<1||data.resolution>2048||
  !Array.isArray(data.surfaces)||data.surfaces.length>63||typeof data.ids!=='string')throw Error('Invalid terrain surface layout');
 const raw=atob(data.ids),bytes=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 if(bytes.length!==data.resolution**2||bytes.some(id=>id>data.surfaces.length))throw Error('Invalid terrain surface indices');
 for(const surface of data.surfaces){
  const image=surface.image;
  if(!Number.isFinite(surface.period)||surface.period<=0||!image||!/^maps\/ground-surfaces\/[a-f0-9]{64}\.webp$/.test(image.file)||
   !Array.isArray(image.mean)||image.mean.length!==3||!image.mean.every(x=>Number.isFinite(x)&&x>=0&&x<=1))throw Error('Invalid ground surface texture');
 }
 return bytes;
}

const fragment=`
uniform highp sampler2D surfaceIds;
uniform highp sampler2DArray surfaceAlbedos;
uniform vec4 surfaceInfo[64];
uniform float surfaceFade[64];
uniform float surfaceEnabled,surfaceWorldSize,surfaceResolution;
vec3 surfaceGrainAt(ivec2 cell,vec2 world,vec2 dx,vec2 dy){
 int id=int(texelFetch(surfaceIds,clamp(cell,ivec2(0),ivec2(int(surfaceResolution)-1)),0).r*255.+.5);
 vec4 info=surfaceInfo[id];if(id==0||info.w<=0.)return vec3(1.);
 // Integrate sub-pixel grain instead of sharpening it as the ground recedes.
 // A modest wider footprint retains centimetre-scale features near the eye.
 vec3 tex=textureGrad(surfaceAlbedos,vec3(world*vec2(1.,-1.)/info.w,float(id)),dx*1.5/info.w,dy*1.5/info.w).rgb;
 // Preserve the satellite's geographic colour; restore the actual material's
 // local detail in linear light. Different surfaces never share a guessed grain.
 // Normalising dark albedos used to amplify noise up to 2.4 times. A smooth
 // bounded contrast curve retains variation without black/bright speckles.
 vec3 delta=tex/max(info.rgb,vec3(.008))-1.;
 vec3 detail=1.+.65*delta/(1.+abs(delta));
 return mix(vec3(1.),detail,surfaceFade[id]);
}
vec3 surfaceGroundColor(vec3 color,vec2 world){
 if(surfaceEnabled<.5)return color;
 float fade=(1.-smoothstep(45.,180.,length(nativeGroundWorld-cameraPosition)))*surfaceEnabled;
 if(fade<=0.)return color;
 vec2 p=vec2(world.x+surfaceWorldSize*.5,surfaceWorldSize*.5-world.y)/surfaceWorldSize*surfaceResolution-.5;
 ivec2 cell=ivec2(floor(p));vec2 f=smoothstep(vec2(0.),vec2(1.),fract(p));
 vec2 dx=dFdx(world*vec2(1.,-1.)),dy=dFdy(world*vec2(1.,-1.));
 vec3 grain=mix(mix(surfaceGrainAt(cell,world,dx,dy),surfaceGrainAt(cell+ivec2(1,0),world,dx,dy),f.x),
                mix(surfaceGrainAt(cell+ivec2(0,1),world,dx,dy),surfaceGrainAt(cell+ivec2(1,1),world,dx,dy),f.x),f.y);
 return color*mix(vec3(1.),grain,.65*fade);
}
`;

export class TerrainSurfaces{
 constructor(world,size,renderer,{mobile=false}={}){
  Object.assign(this,{world,size,renderer,mobile});this.disposed=false;this.loadedAt=new Map();
  this.ids=new THREE.DataTexture(new Uint8Array(1),1,1,THREE.RedFormat);this.ids.needsUpdate=true;
  this.texture=new THREE.DataArrayTexture(new Uint8Array(4),1,1,1);this.texture.needsUpdate=true;
  this.uniforms={surfaceIds:{value:this.ids},surfaceAlbedos:{value:this.texture},surfaceInfo:{value:Array.from({length:64},()=>new THREE.Vector4(1,1,1,0))},surfaceFade:{value:new Float32Array(64)},surfaceEnabled:{value:0},surfaceWorldSize:{value:size},surfaceResolution:{value:1}};
  this.stats={ready:0,total:0,bytes:0,gpuBytes:0,errors:0};
 }
 async load(){
  try{
   const response=await fetch(`terrain-surface-layout/${this.world}.json.gz?v=1`,{signal:AbortSignal.timeout(15000)});if(!response.ok)return;
   let bytes=await response.arrayBuffer();const sig=new Uint8Array(bytes);
   if(sig[0]===31&&sig[1]===139)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
   const layout=JSON.parse(new TextDecoder().decode(bytes)),ids=validateSurfaceLayout(layout,this.size);if(this.disposed)return;
   this.layout={...layout,ids:undefined};const n=this.mobile?256:512,count=layout.surfaces.length+1;
   this.ids.dispose();this.ids=new THREE.DataTexture(ids,layout.resolution,layout.resolution,THREE.RedFormat);this.ids.needsUpdate=true;this.uniforms.surfaceIds.value=this.ids;
   this.texture.dispose();this.texture=new THREE.DataArrayTexture(new Uint8Array(n*n*4*count).fill(255),n,n,count);
   Object.assign(this.texture,{colorSpace:THREE.SRGBColorSpace,minFilter:THREE.LinearMipmapLinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:true,
    wrapS:THREE.RepeatWrapping,wrapT:THREE.RepeatWrapping,anisotropy:Math.min(16,this.renderer.capabilities.getMaxAnisotropy())});
   this.texture.needsUpdate=true;this.uniforms.surfaceAlbedos.value=this.texture;this.uniforms.surfaceResolution.value=layout.resolution;
   this.stats.total=count-1;this.stats.gpuBytes=n*n*4*count*4/3+ids.byteLength;
   let next=0;
   await Promise.all(Array.from({length:this.mobile?2:4},async()=>{
    while(next<layout.surfaces.length&&!this.disposed){
     const i=next++,surface=layout.surfaces[i];
     try{
      let r;
      for(let attempt=0;attempt<2;attempt++){
       try{r=await fetch(surface.image.file,{signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Ground surface '+r.status);break;}
       catch(error){if(attempt||this.disposed)throw error;}
      }
      const blob=await r.blob(),bitmap=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
      if(this.disposed){bitmap.close();return;}
      const canvas=new OffscreenCanvas(n,n),context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(bitmap,0,0,n,n);bitmap.close();
      this.texture.image.data.set(context.getImageData(0,0,n,n).data,(i+1)*n*n*4);this.texture.addLayerUpdate(i+1);this.texture.needsUpdate=true;
      this.uniforms.surfaceInfo.value[i+1].set(...surface.image.mean,surface.period);this.loadedAt.set(i+1,performance.now());this.readyAt??=performance.now();this.stats.ready++;this.stats.bytes+=blob.size;
     }catch(error){this.stats.errors++;this.error=String(error);}
     this.onProgress?.();
    }
   }));
   if(!this.disposed)this.onProgress?.();
  }catch(error){this.error=String(error);}
 }
 attach(shader){
  Object.assign(shader.uniforms,this.uniforms);
  shader.fragmentShader=shader.fragmentShader.replace('vec3 nativeGroundColor(',fragment+'\nvec3 nativeGroundColor(');
  shader.fragmentShader=shader.fragmentShader.replace('#include <alphamap_fragment>','#include <alphamap_fragment>\ndiffuseColor.rgb=surfaceGroundColor(diffuseColor.rgb,nativeGroundWorld.xz);');
  // Albedo is not a height field: deriving normals from its colour created
  // gritty lighting and false ridges. Keep the actual terrain normals.
 }
 tick(now){
  this.uniforms.surfaceEnabled.value=this.readyAt===undefined||this.enabled===false?0:1;
  for(const [id,at] of this.loadedAt)this.uniforms.surfaceFade.value[id]=Math.max(0,Math.min(1,(now-at)/650));
 }
 dispose(){this.disposed=true;this.ids.dispose();this.texture.dispose();}
}
