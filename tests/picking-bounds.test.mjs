import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../arma-planner-ui/public/planner/wog/vendor/three.module.js';
import {pickCandidates} from '../arma-planner-ui/public/planner/observation-surface.mjs';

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
