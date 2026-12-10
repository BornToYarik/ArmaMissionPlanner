// Temporary materials are released after transitions; shared assets stay intact.
export class MeshReveal{
 constructor(duration=550,{dither=false}={}){this.duration=duration;this.dither=dither;this.active=new Map();this.pool=new WeakMap();}
 acquire(material){
  const list=this.pool.get(material),copy=list?.pop()||material.clone();
  copy.opacity=material.opacity;copy.alphaTest=material.alphaTest;
  if(this.dither&&!material.transparent){
   // Complementary screen coverage keeps solid surfaces solid during a LOD
   // replacement. Alpha blending exposes interiors and briefly darkens overlaps.
   const coverage=copy.userData.revealCoverage??={value:1},outgoing=copy.userData.revealOutgoing??={value:0};
   copy.userData.revealSource=material;copy.transparent=false;copy.depthWrite=material.depthWrite;
   copy.customProgramCacheKey=()=>material.customProgramCacheKey()+'-scenery-coverage-v1';
   copy.onBeforeCompile=function(shader,renderer){
    material.onBeforeCompile.call(this,shader,renderer);
    shader.uniforms.revealCoverage=coverage;shader.uniforms.revealOutgoing=outgoing;
    shader.fragmentShader='uniform float revealCoverage;uniform float revealOutgoing;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>',`#include <alphatest_fragment>
     float coverageNoise=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
     if(revealOutgoing>.5 ? coverageNoise<1.-revealCoverage : coverageNoise>=revealCoverage)discard;`);
   };
  }else{copy.onBeforeCompile=material.onBeforeCompile;copy.customProgramCacheKey=material.customProgramCacheKey;copy.transparent=true;copy.depthWrite=false;if(!material.transparent)copy.forceSinglePass=true;}
  return copy;
 }
 recycle(source,copy){let list=this.pool.get(source);if(!list){list=[];this.pool.set(source,list);}if(list.length<8)list.push(copy);else copy.dispose();}
 add(mesh,now=performance.now()){this.transition(mesh,1,null,now);}
 hide(mesh,done,now=performance.now()){this.transition(mesh,0,done,now);}
 transition(mesh,target,done,now){
  let state=this.active.get(mesh);
  if(state?.target===target){if(done)state.done=done;return;}
  if(!mesh.material||!mesh.parent){done?.();return;}
  if(state)this.apply(state,now);
  else{
   const original=mesh.material,source=Array.isArray(original)?original:[original],materials=source.map(m=>this.acquire(m));
   state={original,source,materials,cutouts:source.map(m=>m.alphaTest),opacities:source.map(m=>m.opacity),amount:target===1?0:1,outgoing:target===0};
   mesh.material=Array.isArray(original)?materials:materials[0];this.active.set(mesh,state);
  }
  state.from=state.amount;state.target=target;state.start=now;state.done=done;state.duration=Math.max(1,this.duration*Math.abs(target-state.from));this.apply(state,now);
 }
 apply(state,now){
  const fraction=Math.max(0,Math.min(1,(now-state.start)/state.duration)),ease=fraction*fraction*(3-2*fraction);
  state.amount=state.from+(state.target-state.from)*ease;
  for(const [i,material]of state.materials.entries()){
   if(material.userData.revealCoverage){material.userData.revealCoverage.value=state.amount;material.userData.revealOutgoing.value=state.outgoing?1:0;}
   else{material.opacity=state.opacities[i]*state.amount;material.alphaTest=state.cutouts[i]*Math.max(.000001,state.amount);}
  }
  return fraction===1;
 }
 release(mesh){const state=this.active.get(mesh);if(!state)return;mesh.material=state.original;for(let i=0;i<state.materials.length;i++)this.recycle(state.source[i],state.materials[i]);this.active.delete(mesh);}
 tick(now){let ready=0;for(const [mesh,state]of this.active){if(this.apply(state,now)||!mesh.parent){this.release(mesh);state.done?.();if(state.target===1&&mesh.parent&&mesh.visible)ready++;}}return ready;}
}
