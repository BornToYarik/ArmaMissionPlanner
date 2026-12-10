import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../arma-planner-ui/public/planner/wog/vendor/three.module.js';
import {pickCandidates,pickObservationSurface,observationLevels} from '../arma-planner-ui/public/planner/observation-surface.mjs';

test('pick broadphase follows moved instances and count changes',()=>{
 const mesh=new T.InstancedMesh(new T.BoxGeometry(2,2,2),new T.MeshBasicMaterial(),2);
 mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(0,0,0));
 mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(20,0,0));mesh.count=1;mesh.instanceMatrix.needsUpdate=true;
 const ray=new T.Raycaster(new T.Vector3(20,10,0),new T.Vector3(0,-1,0));
 assert.deepEqual(pickCandidates(ray,[mesh]),[]);
 mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(20,0,0));mesh.instanceMatrix.needsUpdate=true;
 assert.deepEqual(pickCandidates(ray,[mesh]),[mesh]);
 mesh.setMatrixAt(0,new T.Matrix4());mesh.instanceMatrix.needsUpdate=true;
 assert.deepEqual(pickCandidates(ray,[mesh]),[]);
 mesh.count=2;assert.deepEqual(pickCandidates(ray,[mesh]),[mesh]);
 mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();
});

test('observer chooses real floors and roof from detailed instances, excluding low ceilings',()=>{
 const slabs=[0,3,4,7].map(y=>new T.BoxGeometry(8,.2,8).translate(0,y-.1,0)),positions=slabs.flatMap(g=>Array.from(g.toNonIndexed().attributes.position.array));
 const detailed=new T.BufferGeometry();detailed.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 const low=new T.BoxGeometry(8,7,8);low.translate(0,3.5,0);low.userData.visibilityModel={geometry:detailed,materials:new T.MeshBasicMaterial()};
 const m=new T.InstancedMesh(low,new T.MeshBasicMaterial(),1);m.userData.category='building';m.setMatrixAt(0,new T.Matrix4().makeTranslation(15,100,20));m.instanceMatrix.needsUpdate=true;m.updateMatrixWorld(true);
 const levels=observationLevels(new T.Vector3(15,100,20),[m],100,1.7);
 assert.equal(levels.length,3);[100,104,107].forEach((y,i)=>assert.ok(Math.abs(levels[i]-y)<1e-5));
 const ray=new T.Raycaster(new T.Vector3(15,120,20),new T.Vector3(0,-1,0));const hit=pickObservationSurface(ray,null,[m]);assert.ok(Math.abs(hit.point.y-107)<1e-5);
 // The display LOD is a sealed box; its faces must not hide the interior floor.
 assert.ok(levels.some(y=>Math.abs(y-104)<1e-5));
 assert.deepEqual(observationLevels(new T.Vector3(25,100,20),[m],100,1.7),[100]);
});

test('observer rejects narrow ledges and vertical facades',()=>{
 const m=new T.Mesh(new T.BoxGeometry(.2,4,6),new T.MeshBasicMaterial());m.position.y=2;m.userData.category='building';m.updateMatrixWorld(true);
 assert.deepEqual(observationLevels(new T.Vector3(0,0,0),[m],0),[0]);
 assert.equal(pickObservationSurface(new T.Raycaster(new T.Vector3(10,2,0),new T.Vector3(-1,0,0)),null,[m]),null);
});
