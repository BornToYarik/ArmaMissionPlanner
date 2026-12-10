// Share one small main-thread budget across concurrent asset preparations.
let deadline=0,scheduled=false,draining=false,loading=false,nextLoadingFrame=0;const waiting=[];
export function sceneryLoading(value){loading=value;}
// Stationary loading does not need hundreds of identical draws per second.
// Keep a 60 Hz preview; motion, playback and exports retain their normal rate.
export function sceneryFrame(now,busy){
 if(!busy||performance.now()<interactionUntil){nextLoadingFrame=0;return true;}
 if(now<nextLoadingFrame)return false;
 nextLoadingFrame=Math.max(now-1000/60,nextLoadingFrame)+1000/60;return true;
}
function nextFrame(){if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;deadline=performance.now()+(loading&&performance.now()>=interactionUntil?8:1.5);drain();});}
function drain(){
 draining=false;if(!waiting.length)return;
 if(performance.now()>=deadline){nextFrame();return;}
 draining=true;let best=0;for(let i=1;i<waiting.length;i++)if((waiting[i].priority?.()||0)>(waiting[best].priority?.()||0))best=i;waiting.splice(best,1)[0].resolve();
 // Let this caller's continuation spend its budget before admitting another.
 queueMicrotask(()=>queueMicrotask(drain));
}
export function workBudget(priority=null){
 if(typeof requestAnimationFrame!=='function')return null;
 if(!waiting.length&&!draining&&performance.now()<deadline)return null;
 return new Promise(resolve=>{waiting.push({resolve,priority});if(!draining)nextFrame();});
}
const commits=[];let commitScheduled=false,interactionUntil=0;
export function sceneryInteraction(){interactionUntil=performance.now()+1000;}
function commitFrame(){commitScheduled=false;const limit=performance.now()<interactionUntil?2:loading?32:12;for(let i=0;i<limit&&commits.length;i++){let best=0;for(let j=1;j<commits.length;j++)if((commits[j].priority?.()||0)>(commits[best].priority?.()||0))best=j;commits.splice(best,1)[0].resolve();}if(commits.length){commitScheduled=true;requestAnimationFrame(commitFrame);}}
// Texture/model downloads may finish together. Admit only two new scenery
// meshes per frame during camera interaction; initial loading can proceed faster.
export function sceneryCommit(priority=null){if(typeof requestAnimationFrame!=='function')return Promise.resolve();return new Promise(resolve=>{commits.push({resolve,priority});if(!commitScheduled){commitScheduled=true;requestAnimationFrame(commitFrame);}});}
export async function meshNormals(vertices,indices,priority=null){
 const normals=new Float32Array(vertices.length);
 for(let i=0;i<indices.length;i+=3){
  if(i%12288===0){const wait=workBudget(priority);if(wait)await wait;}
  const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
  const x=vertices[c]-vertices[b],y=vertices[c+1]-vertices[b+1],z=vertices[c+2]-vertices[b+2],u=vertices[a]-vertices[b],v=vertices[a+1]-vertices[b+1],w=vertices[a+2]-vertices[b+2];
  const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
  normals[a]+=nx;normals[a+1]+=ny;normals[a+2]+=nz;
  normals[b]+=nx;normals[b+1]+=ny;normals[b+2]+=nz;
  normals[c]+=nx;normals[c+1]+=ny;normals[c+2]+=nz;
 }
 for(let i=0;i<normals.length;i+=3){
  if(i%12288===0){const wait=workBudget(priority);if(wait)await wait;}
  const length=Math.hypot(normals[i],normals[i+1],normals[i+2])||1;normals[i]/=length;normals[i+1]/=length;normals[i+2]/=length;
 }
 return normals;
}

