import * as THREE from 'three';
import {workBudget} from './work-budget.js';
// Prepare texture uploads and both opaque/fading programs before a new model
// enters the visible scene. compileAsync uses parallel compilation when present.
export class SceneryWarmup{
 constructor(renderer,scene,camera,target,reveal){Object.assign(this,{renderer,scene,camera,target,reveal});this.models=new WeakMap();this.textures=new WeakSet();}
 prepare(model,priority=null){
  if(this.models.has(model))return this.models.get(model);
  const pending=this.run(model,priority).catch(error=>{this.models.delete(model);throw error;});this.models.set(model,pending);return pending;
 }
 async prepareScene(textures=[]){
  for(const texture of textures)if(texture&&!this.textures.has(texture)){const wait=workBudget();if(wait)await wait;this.renderer.initTexture(texture);this.textures.add(texture);}
  const previous=this.renderer.getRenderTarget();let compilation;
  try{this.renderer.setRenderTarget(this.target);compilation=this.renderer.compileAsync(this.scene,this.camera);}finally{this.renderer.setRenderTarget(previous);}
  await compilation;
 }
 async run(model,priority){
  const materials=Array.isArray(model.materials)?model.materials:[model.materials];
  // Layered buildings also keep textures in shader uniforms, outside map.
  const textures=new Set([...materials.map(m=>m.map),...(model.textureRefs?.values()||[])]);
  for(const texture of textures)if(texture&&!this.textures.has(texture)){const wait=workBudget(priority);if(wait)await wait;this.renderer.initTexture(texture);this.textures.add(texture);}
  const fading=materials.map(m=>this.reveal.acquire(m)),group=new THREE.Group(),solid=new THREE.InstancedMesh(model.geometry,model.materials,1),fade=new THREE.InstancedMesh(model.geometry,Array.isArray(model.materials)?fading:fading[0],1);group.add(solid,fade);
  if(model.instanceColor){solid.setColorAt(0,new THREE.Color());fade.setColorAt(0,new THREE.Color());}
  const wait=workBudget(priority);if(wait)await wait;
  const previous=this.renderer.getRenderTarget();let compilation;
  try{
   // Actors render directly to the screen, scenery into the linear depth target.
   // Preparing the wrong output creates a second shader on the first visible draw.
   try{this.renderer.setRenderTarget(model.screen?null:this.target);compilation=this.renderer.compileAsync(group,this.camera,this.scene);}finally{this.renderer.setRenderTarget(previous);}
   await compilation;
   const upload=workBudget(priority);if(upload)await upload;
   this.upload(group,model.screen);
  }finally{for(let i=0;i<materials.length;i++)this.reveal.recycle(materials[i],fading[i]);solid.dispose();fade.dispose();}
 }
 upload(group,screen=false){
  // compileAsync prepares programs, but not vertex buffers. Upload those now,
  // spread across the loading budget, instead of on the first camera turn.
  // A tiny draw also primes the driver's deferred pipeline compilation.
  // Use the real scene's lights/fog to keep shader variants identical.
  const {renderer:r,scene,camera}=this,mask=camera.layers.mask,background=scene.background;
  const target=r.getRenderTarget(),clear=r.autoClear,lights=[];
  const scissor=screen?r.getScissor(new THREE.Vector4()):null,scissorTest=screen?r.getScissorTest():null;
  const geometry=group.children[0].geometry,groups=geometry.groups,range={...geometry.drawRange};
  scene.traverse(o=>{if(o.isLight){lights.push([o,o.layers.mask]);o.layers.enable(31);}});
  geometry.groups=groups.map(g=>({...g,count:Math.min(3,g.count)}));
  if(!groups.length)geometry.setDrawRange(range.start,Math.min(3,range.count));
  for(const mesh of group.children){mesh.count=1;mesh.frustumCulled=false;mesh.layers.set(31);}
  group.layers.set(31);scene.add(group);camera.layers.set(31);
  try{scene.background=null;r.autoClear=false;r.setRenderTarget(screen?null:this.target);if(screen){r.setScissor(0,0,0,0);r.setScissorTest(true);}r.render(scene,camera);}
  finally{geometry.groups=groups;geometry.setDrawRange(range.start,range.count);scene.remove(group);camera.layers.mask=mask;scene.background=background;for(const [light,layer]of lights)light.layers.mask=layer;r.autoClear=clear;if(screen){r.setScissor(scissor);r.setScissorTest(scissorTest);}r.setRenderTarget(target);}
 }
}
