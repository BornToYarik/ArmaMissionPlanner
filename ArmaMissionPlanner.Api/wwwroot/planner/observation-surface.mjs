import * as T from './wog/vendor/three.module.js';
import {visibilitySource} from './visibility-depth.mjs';

// Pick actual floors/roofs from the loaded detailed model, including instances.
// A vertical facade is not a place on which an observer can stand.
export function standingSurface(hit){
 if(!hit?.face)return false;
 const matrix=hit.object.matrixWorld.clone();
 if(hit.instanceId!==undefined){const instance=new T.Matrix4();hit.object.getMatrixAt(hit.instanceId,instance);matrix.multiply(instance);}
 const normal=hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(matrix));
 return normal.y>=.55;
}
export function pickObservationSurface(ray,terrain,meshes){
 const candidates=pickCandidates(ray,buildingSurfaces(meshes));
 for(const mesh of candidates)mesh.updateMatrixWorld(true);
 const roof=ray.intersectObjects(candidates,false).find(standingSurface);
 return roof&&(!terrain||roof.distance<terrain.distance)?roof:terrain;
}

const surfaceCopies=new WeakMap(),surfaceMaterial=new T.MeshBasicMaterial({side:T.DoubleSide});
export function buildingSurfaces(meshes){return meshes.filter(m=>m.geometry&&m.userData.category==='building').map(source=>{
 const detailed=visibilitySource(source);let copy=surfaceCopies.get(source);
 if(!copy||copy.geometry!==detailed.geometry){copy=Object.create(detailed);copy.material=surfaceMaterial;copy.boundingBox=null;copy.boundingSphere=null;surfaceCopies.set(source,copy);}return copy;
});}

// A vertical column exposes interior floors hidden by the roof from above.
// Reject narrow trim and floors without room for the observer's eye height.
// These are support surfaces, not a claim that stairs/access exist in the model.
export function observationLevels(point,meshes,ground,eye=1.7){
 const candidates=buildingSurfaces(meshes),box=new T.Box3();let top=point.y+eye+1;
 for(const mesh of candidates){mesh.updateMatrixWorld(true);if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();if(mesh.isInstancedMesh){if(!mesh.boundingBox)mesh.computeBoundingBox();box.copy(mesh.boundingBox);}else box.copy(mesh.geometry.boundingBox);box.applyMatrix4(mesh.matrixWorld);if(point.x>=box.min.x&&point.x<=box.max.x&&point.z>=box.min.z&&point.z<=box.max.z)top=Math.max(top,box.max.y+1);}
 const ray=new T.Raycaster(new T.Vector3(point.x,top,point.z),new T.Vector3(0,-1,0)),near=pickCandidates(ray,candidates),hits=ray.intersectObjects(near,false);
 const levels=[ground],offsets=[[.18,0],[-.18,0],[0,.18],[0,-.18]];
 for(const hit of hits){const y=hit.point.y;if(!standingSurface(hit)||y<ground+.25||levels.some(z=>Math.abs(z-y)<.15))continue;
  if(hits.some(h=>h.point.y>y+.12&&h.point.y<y+eye+.08))continue;
  const supported=offsets.every(([dx,dz])=>{ray.set(new T.Vector3(point.x+dx,y+.12,point.z+dz),new T.Vector3(0,-1,0));ray.far=.3;return ray.intersectObjects(near,false).some(h=>standingSurface(h)&&Math.abs(h.point.y-y)<.12);});
  if(supported)levels.push(y);
 }
 return levels.sort((a,b)=>a-b);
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
