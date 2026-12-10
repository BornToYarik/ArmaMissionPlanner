import * as T from './wog/vendor/three.module.js';

// Roofs are picked from the displayed geometry, including placed instances.
// A vertical facade is not a place on which an observer can stand.
export function standingSurface(hit){
 if(!hit?.face)return false;
 const matrix=hit.object.matrixWorld.clone();
 if(hit.instanceId!==undefined){const instance=new T.Matrix4();hit.object.getMatrixAt(hit.instanceId,instance);matrix.multiply(instance);}
 const normal=hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(matrix));
 return normal.y>=.55;
}
export function pickObservationSurface(ray,terrain,meshes){
 const candidates=pickCandidates(ray,meshes.filter(m=>m.geometry&&m.userData.category==='building'));
 for(const mesh of candidates)mesh.updateMatrixWorld(true);
 const roof=ray.intersectObjects(candidates,false).find(standingSurface);
 return roof&&(!terrain||roof.distance<terrain.distance)?roof:terrain;
}

const pickBounds=new WeakMap(),hitPoint=new T.Vector3();
export function pickCandidates(ray,meshes){
 return meshes.filter(mesh=>{
  mesh.updateMatrixWorld(true);
  let cached=pickBounds.get(mesh);const matrix=mesh.matrixWorld.elements,version=mesh.instanceMatrix?.version||0,count=mesh.count;
  if(!cached||cached.geometry!==mesh.geometry||cached.version!==version||cached.count!==count||matrix.some((v,i)=>v!==cached.matrix[i])){
   if(mesh.isInstancedMesh){if(!mesh.boundingBox||cached?.version!==version||cached?.count!==count||cached?.geometry!==mesh.geometry)mesh.computeBoundingBox();}else if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
   cached={geometry:mesh.geometry,version,count,matrix:[...matrix],box:(mesh.isInstancedMesh?mesh.boundingBox:mesh.geometry.boundingBox).clone().applyMatrix4(mesh.matrixWorld)};pickBounds.set(mesh,cached);
  }
  return ray.ray.intersectBox(cached.box,hitPoint)!==null;
 });
}
