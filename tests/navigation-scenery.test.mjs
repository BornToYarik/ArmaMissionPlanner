import test from 'node:test';
import assert from 'node:assert/strict';
import {navigationSurface} from '../arma-planner-ui/public/planner/navigation-scenery.mjs';

test('mission asphalt is passable, road barriers and walls remain obstacles',()=>{
 for(const vehicleClass of ['CUP_A1_Road_asf10_100','CUP_A1_Road_ces10_100','Land_HelipadEmpty_F'])assert.equal(navigationSurface({vehicleClass}),true);
 assert.equal(navigationSurface({vehicleClass:'ModRoad'},'ca\\roads2\\asf1_10_100.p3d'),true);
 for(const vehicleClass of ['RoadBarrier_F','Land_CncBarrier_F','Land_HBarrierWall6_F','rhs_gaz66_msv'])assert.equal(navigationSurface({vehicleClass}),false);
});

import {addObstacle,segmentClear} from '../arma-planner-ui/public/planner/navigation-obstacles.mjs';
import {route,profiles} from '../arma-planner-ui/public/planner/core.mjs';
test('tracked route resolves a four-metre gate missed by the old terrain-sized grid',()=>{
 const grid=step=>{const nx=Math.floor(60/step)+1,g={x:0,y:0,nx,ny:nx,step,heights:new Float32Array(nx*nx).fill(10),blocked:new Uint8Array(nx*nx),roads:new Uint8Array(nx*nx).fill(1),polygons:[],obstacleBins:new Map()};
  addObstacle(g,[[29,0],[31,0],[31,25],[29,25]]);addObstacle(g,[[29,29],[31,29],[31,60],[29,60]]);return g;};
 const a=[10,20,10],b=[50,40,10];assert.throws(()=>route(grid(7.5),a,b,[profiles.tracked]),/маршрут не найден/);
 const g=grid(2),r=route(g,a,b,[profiles.tracked]);assert.ok(Number.isFinite(r.seconds));for(let i=1;i<r.points.length;i++)assert.ok(segmentClear(g,r.points[i-1],r.points[i]));
 assert.throws(()=>route(g,a,[30,12,10],[profiles.tracked]),/Конечная точка внутри препятствия/);
});
