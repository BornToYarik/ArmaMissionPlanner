import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../arma-planner-ui/public/planner/wog/vendor/three.module.js';
import {visibilityGroups} from '../arma-planner-ui/public/planner/visibility-groups.mjs';

test('sight draw merging preserves all original triangles and separate alpha slots',()=>{
 const g=new T.BoxGeometry(2,4,8),opaque=new T.MeshBasicMaterial(),alpha=new T.MeshBasicMaterial({alphaTest:.5}),hidden=new T.MeshBasicMaterial({visible:false});
 const all=visibilityGroups(g,Array(6).fill(opaque));assert.equal(all.materials,opaque);assert.equal(all.geometry.attributes.position,g.attributes.position);assert.deepEqual(Array.from(all.geometry.index.array),Array.from(g.index.array));assert.equal(all.geometry.groups.length,1);
 const mixed=visibilityGroups(g,[opaque,alpha,opaque,hidden,alpha,opaque]);assert.equal(mixed.materials.length,2);assert.equal(mixed.geometry.index.count,30);assert.equal(mixed.geometry.groups.length,2);
 assert.deepEqual(Array.from(mixed.geometry.index.array),[0,2,5,1,4].flatMap(slot=>Array.from(g.index.array.slice(slot*6,slot*6+6))));
 assert.equal(visibilityGroups(g,[opaque,alpha,opaque,hidden,alpha,opaque]),mixed);
});
