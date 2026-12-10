import * as THREE from './vendor/three.module.js';
import {originalDeadPose} from './man-dead-pose.js';
import {originalParachutePose} from './man-parachute-pose.js';
const folder='models/ftp-detail/';
export function deadPosePalette(bones){
 return posePalette(bones,originalDeadPose,'death');
}
export function parachutePosePalette(bones){
 return posePalette(bones,originalParachutePose,'parachute');
}
function posePalette(bones,pose,label){
 const rows=new Float32Array(bones.length*12);
 for(let i=0;i<bones.length;i++){
  const index=pose.bones.indexOf(bones[i].toLowerCase());
  if(index<0)throw Error('Missing Arma '+label+' bone: '+bones[i]);
  rows.set(pose.matrices.slice(index*12,index*12+12),i*12);
 }
 return rows;
}
export async function loadManMotion(){
 const [meta,buffer]=await Promise.all(['man-rtm.json','man-rtm.f32'].map(async name=>{
  const r=await fetch(folder+name);if(!r.ok)throw Error('Arma animation '+r.status);
  return name.endsWith('json')?r.json():r.arrayBuffer();
 }));
 const alive=new Float32Array(buffer),deadMatrices=deadPosePalette(meta.bones),suspendedMatrices=parachutePosePalette(meta.bones);
 if(alive.length!==meta.frames*meta.bones.length*12)throw Error('Incomplete Arma animation');
 const matrices=new Float32Array(alive.length+deadMatrices.length+suspendedMatrices.length);matrices.set(alive);matrices.set(deadMatrices,alive.length);matrices.set(suspendedMatrices,alive.length+deadMatrices.length);
 const texture=new THREE.DataTexture(matrices,meta.bones.length*3,meta.frames+2,THREE.RGBAFormat,THREE.FloatType);
 texture.needsUpdate=true;
 const sectors=['f','fr','r','br','b','bl','l','fl'];
 const clips=['idle',...['walk','run'].flatMap(g=>sectors.map(s=>g+'_'+s))].map(name=>meta.clips[name]);
 if(clips.some(c=>!c||!Number.isFinite(c.frequency)))throw Error('Incomplete directional animations');
 return {...meta,matrices,deadMatrices,suspendedMatrices,deadFrame:meta.frames,suspendedFrame:meta.frames+1,texture,states:clips};
}
// RTM deformation transforms the weighted OFP2_ManSkeleton bind coordinates
// into actor space. OCAP supplies world movement, including the root path.
export function infantryMotion(source,atlas){
 const rest=posedInfantry(source,atlas.matrices),dead=posedInfantry(source,atlas.deadMatrices,true);
 const suspended=parachuteInfantry(source,atlas);
 return {...source,restPositions:rest.positions,...suspended,restBounds:rest.bounds,
  deadPositions:dead.positions,deadBounds:dead.bounds};
}
// Skin the real uniform and attached equipment with the game's seated pilot
// pose. Use its hands as the attachment reference, independent of body/LOD.
function parachuteInfantry(source,atlas){
 const bones=atlas.bones||originalParachutePose.bones;
 const positions=posedInfantry(source,atlas.suspendedMatrices||parachutePosePalette(bones)).positions;
 let floor=Infinity;
 for(let i=1;i<positions.length;i+=3)floor=Math.min(floor,positions[i]);
 const hands=[[0,0,0,0],[0,0,0,0]];
 for(let i=0;i<positions.length/3;i++){
  positions[i*3+1]-=floor;
  for(let k=0;k<4;k++){
   const name=bones[source.skinIndices[i*4+k]]?.toLowerCase(),w=source.skinWeights[i*4+k];
   const side=name?.startsWith('lefthand')?0:name?.startsWith('righthand')?1:-1;
   if(side<0||!w)continue;
   for(let j=0;j<3;j++)hands[side][j]+=positions[i*3+j]*w;
   hands[side][3]+=w;
  }
 }
 const valid=hands.filter(h=>h[3]>0);
 const grip=valid.length?Array.from({length:3},(_,j)=>valid.reduce((sum,h)=>sum+h[j]/h[3],0)/valid.length):[0,1.4,0];
 return {suspendedPositions:positions,suspendedGrip:grip};
}
function posedInfantry(source,a,lying=false){
 const {positions,skinIndices,skinWeights,bindOffset}=source,rest=new Float32Array(positions.length);
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<positions.length;i+=3){
  const x=positions[i]+bindOffset[0],y=positions[i+1]+bindOffset[1],z=positions[i+2]+bindOffset[2];
  const j=i/3*4;
  let px=0,py=0,pz=0;
  for(let k=0;k<4;k++){
   const w=skinWeights[j+k];
   if(!w)continue;
   const n=12*skinIndices[j+k];
   px+=w*(a[n]*x+a[n+1]*y+a[n+2]*z+a[n+3]);
   py+=w*(a[n+4]*x+a[n+5]*y+a[n+6]*z+a[n+7]);
   pz+=w*(a[n+8]*x+a[n+9]*y+a[n+10]*z+a[n+11]);
  }
  // setModelPose rotates resting geometry by +90° around X. Undo that
  // here: the original RTM is already lying down in the actor's Y-up frame.
  if(lying){const up=py;py=pz;pz=-up;}
  rest[i]=px;rest[i+1]=py;rest[i+2]=pz;
  min[0]=Math.min(min[0],px);min[1]=Math.min(min[1],py);min[2]=Math.min(min[2],pz);
  max[0]=Math.max(max[0],px);max[1]=Math.max(max[1],py);max[2]=Math.max(max[2],pz);
 }
 return {positions:rest,bounds:{width:max[0]-min[0],length:max[1]-min[1],center:[(min[0]+max[0])/2,(min[1]+max[1])/2],back:max[2],thickness:max[2]-min[2]}};
}
export function motionUniforms(atlas,offset){
 return {rtmPalette:{value:atlas.texture},rtmOffset:{value:new THREE.Vector3(...offset)},rtmDeadFrame:{value:atlas.deadFrame},rtmSuspendedFrame:{value:atlas.suspendedFrame},
  rtmClips:{value:atlas.states.map(c=>new THREE.Vector2(c.start,c.count))}};
}
export const MAN_GLSL=`
attribute vec4 manBones,manWeights;
attribute vec2 actorMotion;
attribute float actorDirection;
attribute vec3 actorFireAim,actorRestPosition,actorRestNormal,actorSuspendedPosition;
uniform sampler2D rtmPalette;
uniform vec3 rtmOffset;
uniform vec2 rtmClips[17];
uniform int rtmDeadFrame,rtmSuspendedFrame;
mat4 poseMatrix(){
 vec2 clip=rtmClips[int(actorDirection+.5)];
 float count=clip.y,start=clip.x;
 float samplePhase=fract(actorMotion.x/6.283185307)*count;
 int f0=int(start+floor(samplePhase)),f1=int(start+mod(floor(samplePhase)+1.,count));
 if(actorMotion.y<0.&&actorMotion.y> -1.5){f0=rtmDeadFrame;f1=rtmDeadFrame;}
 if(actorMotion.y< -2.5){f0=rtmSuspendedFrame;f1=rtmSuspendedFrame;}
 vec4 rows[3];rows[0]=rows[1]=rows[2]=vec4(0.);
 for(int k=0;k<4;k++){
  float w=manWeights[k];if(w<=0.)continue;
  int bone=int(manBones[k]+.5)*3;
  for(int r=0;r<3;r++)rows[r]+=w*mix(texelFetch(rtmPalette,ivec2(bone+r,f0),0),
   texelFetch(rtmPalette,ivec2(bone+r,f1),0),fract(samplePhase));
 }
 return transpose(mat4(rows[0],rows[1],rows[2],vec4(0.,0.,0.,1.)));
}
vec3 manAim(vec3 v){
 float c=cos(actorFireAim.y),s=sin(actorFireAim.y);v=vec3(v.x,c*v.y-s*v.z,s*v.y+c*v.z);
 c=cos(actorFireAim.x);s=sin(actorFireAim.x);return vec3(c*v.x+s*v.z,v.y,-s*v.x+c*v.z);
}
vec3 runVertex(vec3 p){
 if(actorMotion.y<0.&&actorMotion.y> -1.5){vec3 v=(poseMatrix()*vec4(p+rtmOffset,1.)).xyz;return vec3(v.x,v.z,-v.y);}
 if(actorMotion.y<0.)return actorMotion.y< -2.5?actorSuspendedPosition:actorRestPosition;
 vec3 v=(poseMatrix()*vec4(p+rtmOffset,1.)).xyz,h=vec3(0.,.98,0.);
 return mix(v,h+manAim(v-h),smoothstep(.78,1.12,v.y));
}
vec3 runNormal(vec3 n,vec3 p){
 if(actorMotion.y<0.&&actorMotion.y> -1.5){vec3 v=mat3(poseMatrix())*n;return normalize(vec3(v.x,v.z,-v.y));}
 if(actorMotion.y< -2.5)return normalize(mat3(poseMatrix())*n);
 if(actorMotion.y<0.)return actorRestNormal;
 return normalize(mix(mat3(poseMatrix())*n,manAim(mat3(poseMatrix())*n),smoothstep(.78,1.12,p.y)));
}`;
