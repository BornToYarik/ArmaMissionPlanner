import test from 'node:test';
import assert from 'node:assert/strict';
import {navigationSurface} from '../arma-planner-ui/public/planner/navigation-scenery.mjs';

test('mission asphalt is passable, road barriers and walls remain obstacles',()=>{
 for(const vehicleClass of ['CUP_A1_Road_asf10_100','CUP_A1_Road_ces10_100','Land_HelipadEmpty_F'])assert.equal(navigationSurface({vehicleClass}),true);
 assert.equal(navigationSurface({vehicleClass:'ModRoad'},'ca\\roads2\\asf1_10_100.p3d'),true);
 for(const vehicleClass of ['RoadBarrier_F','Land_CncBarrier_F','Land_HBarrierWall6_F','rhs_gaz66_msv'])assert.equal(navigationSurface({vehicleClass}),false);
});
