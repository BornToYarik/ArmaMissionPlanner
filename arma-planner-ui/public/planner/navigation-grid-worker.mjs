import {addObstacle} from './navigation-obstacles.mjs';
self.onmessage=({data:{grid,polygons}})=>{try{
 const seen=new Set();for(const polygon of polygons){const key=polygon.map(p=>p.map(v=>v.toFixed(3)).join(',')).join(';');if(!seen.has(key)){seen.add(key);addObstacle(grid,polygon);}}
 postMessage({grid},[grid.heights.buffer,grid.blocked.buffer,grid.roads.buffer,grid.edgeMasks.buffer]);
}catch(e){postMessage({error:e.message});}};
