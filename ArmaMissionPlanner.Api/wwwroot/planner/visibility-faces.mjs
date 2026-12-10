import * as T from './wog/vendor/three.module.js';
import {InstanceVisibility} from './wog/instance-visibility.js';

// Each cube direction keeps its own conservative frustum and compacted buffer.
// Sharing one buffer across opposing cameras invalidated it six times per move.
// Geometry, policy materials and the immutable full instance data stay shared.
export function visibilityFaces(root,batches){
 const byMesh=new Map([...batches.groups].map(([key,entry])=>[entry.mesh,[key,entry]]));
 return Array.from({length:6},()=>{
  const scene=new T.Scene(),groups=new Map(),owned=[];
  scene.matrixAutoUpdate=false;
  for(const source of root.children){
   const mesh=source.isInstancedMesh?new T.InstancedMesh(source.geometry,source.material,source.instanceMatrix.count):new T.Mesh(source.geometry,source.material);
   mesh.matrixAutoUpdate=false;mesh.matrix.copy(source.matrix);mesh.frustumCulled=source.frustumCulled;mesh.renderOrder=source.renderOrder;mesh.visible=source.visible;
   if(source.isInstancedMesh){mesh.count=source.count;mesh.instanceMatrix.array.set(source.instanceMatrix.array);mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.boundingSphere=source.boundingSphere?.clone()||null;owned.push(mesh);}
   const pair=byMesh.get(source);
   if(pair){const [key,entry]=pair;groups.set(key,{...entry,mesh,visibleIndices:new Int32Array(entry.capacity).fill(-1),cullDirty:true});}
   scene.add(mesh);
  }
  scene.updateMatrixWorld(true);scene.matrixWorldAutoUpdate=false;
  return {scene,groups,visibility:new InstanceVisibility(),dispose(){for(const mesh of owned)mesh.dispose();}};
 });
}
