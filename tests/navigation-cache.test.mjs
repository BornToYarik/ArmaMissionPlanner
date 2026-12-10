import test from 'node:test';
import assert from 'node:assert/strict';
import {RegionCache} from '../arma-planner-ui/public/planner/navigation-cache.mjs';
import {route,profiles} from '../arma-planner-ui/public/planner/core.mjs';
test('route preparation shares in-flight work and reuses a complete enclosing grid',async()=>{
 const cache=new RegionCache(2);let calls=0;const build=async()=>{calls++;return {missing:0};};
 const [a,b]=await Promise.all([cache.get([0,0,100,100],2,build),cache.get([10,10,90,90],2,build)]);assert.equal(a,b);assert.equal(calls,1);
 assert.equal(await cache.get([20,20,80,80],4,build),a);assert.equal(calls,1);
 await cache.get([20,20,80,80],1,build);assert.equal(calls,2);
});
test('incomplete and failed obstacle grids are not reused',async()=>{
 const cache=new RegionCache();let calls=0;const box=[0,0,10,10];
 await cache.get(box,2,()=>({missing:1}));await assert.rejects(cache.get(box,2,()=>{calls++;throw Error('offline');}));
 assert.equal((await cache.get(box,2,()=>{calls++;return {missing:0};})).missing,0);assert.equal(calls,2);
});
test('free route uses a longer road when that is faster, without forcing a slow road detour',()=>{
 const n=81,g={nx:n,ny:n,x:0,y:0,step:5,heights:new Float32Array(n*n).fill(10),blocked:new Uint8Array(n*n),roads:new Uint8Array(n*n)};
 for(let x=10;x<=70;x++)for(let y=18;y<=22;y++)g.roads[y*n+x]=1;
 const from=[50,150,10],to=[350,150,10],fast={...profiles.wheeled,road:30,offroad:3};
 const a=route(g,from,to,[fast],'free');assert.ok(a.points.some(p=>p[1]<=110));
 const b=route(g,from,to,[{...fast,road:3}],'free');assert.ok(b.points.every(p=>p[1]>=145));assert.ok(a.seconds<b.seconds);
});
