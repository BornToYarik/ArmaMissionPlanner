import {assetJson as json} from './asset-loading.mjs';
import {mapLimited} from './wog/resource-cache.js';
import {RegionCache} from './navigation-cache.mjs';
import {cell} from './core.mjs';
import {footprint} from './navigation-obstacles.mjs';
import {gameplayObject} from './terrain-overlays.mjs';
import {navigationSurface} from './navigation-scenery.mjs';
import * as T from 'three';
const pause=()=>new Promise(r=>setTimeout(r,0));
export async function makeGrid(scene,bounds,step=null){
  const size=scene.terrain.worldSize,requested=step??2,span=Math.max(bounds[2]-bounds[0],bounds[3]-bounds[1]);
  const resolution=Math.max(requested,Math.ceil(Math.min(size,span)/1100));
  scene.navigationCache??=new RegionCache(3);
  return scene.navigationCache.get(bounds,resolution,()=>buildGrid(scene,bounds,step));
}
async function buildGrid(scene,bounds,step=null){
  const started=performance.now(),timings={},stamp=name=>{const now=performance.now();timings[name]=now-(stamp.last??started);stamp.last=now;};
  const size=scene.terrain.worldSize;step=step??2;
  const x=Math.max(0,Math.floor(bounds[0]/step)*step),y=Math.max(0,Math.floor(bounds[1]/step)*step);
  const xmax=Math.min(size,bounds[2]),ymax=Math.min(size,bounds[3]);
  step=Math.max(step,Math.ceil(Math.max(xmax-x,ymax-y)/1100));
  const nx=Math.ceil((xmax-x)/step)+1,ny=Math.ceil((ymax-y)/step)+1;
  const g={x,y,nx,ny,step,heights:new Float32Array(nx*ny),blocked:new Uint8Array(nx*ny),roads:new Uint8Array(nx*ny),missing:0,polygons:[],obstacleBins:new Map(),edgeMasks:new Uint8Array(nx*ny)};
  const polygons=[];
  const terrainMissing=await scene.nativeRegion(x,y,xmax,ymax);
  if(terrainMissing)throw Error('Подробный рельеф загружен не полностью. Повторите подготовку.');
  stamp('nativeTerrain');for(let j=0;j<ny;j++){for(let i=0;i<nx;i++)g.heights[j*nx+i]=scene.height(x+i*step,y+j*step);if(j%32===31)await pause();}stamp('heights');
  const env=scene.environment,span=env.world.tileSize;
  const tiles=[...new Map([...(env.buildingTiles||[]),...(env.world.chunks||[])].map(t=>[t.file,t])).values()].filter(t=>(t.x+1)*span>=x&&t.x*span<=xmax&&(t.y+1)*span>=y&&t.y*span<=ymax);
  const boundsCache=scene.navigationBounds??=new Map();
  const relevant=a=>['building','wall','rock'].includes(scene.catalog.models[a[0]]?.category)&&a[1]>=x-200&&a[1]<=xmax+200&&a[3]>=y-200&&a[3]<=ymax+200;
  const prepareRows=async rows=>{for(const a of rows){const meta=scene.catalog.models[a[0]];if(!relevant(a)||boundsCache.has(a[0]))continue;if(meta.bounds){boundsCache.set(a[0],meta.bounds);continue;}try{const m=await env.model(a[0]);m.geometry.computeBoundingBox();const b=m.geometry.boundingBox;boundsCache.set(a[0],[b.min.toArray(),b.max.toArray()]);}catch{g.missing++;}}};
  const blockRow=a=>{
    if(!relevant(a))return;
    const b=boundsCache.get(a[0]);if(!b)return;
    const points=[];
    for(const xx of [b[0][0],b[1][0]])for(const yy of [b[0][1],b[1][1]])for(const zz of [b[0][2],b[1][2]]){
      const wx=a[1]+a[4]*xx+a[5]*yy+a[6]*zz,wy=a[3]-a[10]*xx-a[11]*yy-a[12]*zz;
      points.push([wx,wy]);
    }
    const polygon=footprint(points);if(polygon.length>=3)polygons.push(polygon);
  };
  let done=0;await mapLimited(tiles,4,async tile=>{try{const rows=await env.tile(tile);await prepareRows(rows);for(const a of rows)blockRow(a);}catch{g.missing++;}scene.status(`Препятствия для маршрута: ${++done}/${tiles.length}`);await pause();});
  for(const rows of env.buildingCells?.values()||[]){await prepareRows(rows);for(const row of rows)blockRow(row);}
  // Mission scenery is already loaded and shares its bounds with selection.
  for(const mesh of [...scene.missionMeshes,...scene.actors.filter(m=>!gameplayObject(m.userData.unit))]){
    const u=mesh.userData.unit;
    if(navigationSurface(u,scene.nativeCatalog?.parameters?.[u?.vehicleClass?.toLowerCase()]?.sourceModel))continue;
    if(u?.missing){if(u.point[0]>=x&&u.point[0]<=xmax&&u.point[1]>=y&&u.point[1]<=ymax)g.missing++;continue;}
    mesh.updateMatrixWorld(true);mesh.geometry.computeBoundingBox();const b=mesh.geometry.boundingBox,points=[];
    for(const xx of [b.min.x,b.max.x])for(const yy of [b.min.y,b.max.y])for(const zz of [b.min.z,b.max.z]){const v=new T.Vector3(xx,yy,zz).applyMatrix4(mesh.matrixWorld);points.push([v.x+scene.half,scene.half-v.z]);}
    const poly=footprint(points);if(poly.some(p=>p[0]>=x-200&&p[0]<=xmax+200&&p[1]>=y-200&&p[1]<=ymax+200))polygons.push(poly);
  }
  stamp('obstacles');let roadMeta,base=`maps/roads/${scene.world}/`;
  try{roadMeta=await json(base+'index.json');}catch{base=`roads/${scene.world}/`;try{roadMeta=await json(base+'index.json');}catch{}}
  if(roadMeta){const ts=roadMeta.tileSize;await mapLimited(roadMeta.tiles.filter(t=>(t[0]+1)*ts>=x&&t[0]*ts<=xmax&&(t[1]+1)*ts>=y&&t[1]*ts<=ymax),4,async t=>{
    try{const key=base+t[2];scene.navigationRoads??=new Map();let pending=scene.navigationRoads.get(key);
      if(!pending){pending=(async()=>{const r=await fetch(key);if(!r.ok)throw Error('Дороги: '+r.status);const image=await createImageBitmap(await r.blob()),cv=new OffscreenCanvas(image.width,image.height),ctx=cv.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);const data=ctx.getImageData(0,0,image.width,image.height).data,pad=roadMeta.padding,scale=roadMeta.pixels/ts,points=[];
        for(let py=pad;py<image.height-pad;py+=2)for(let px=pad;px<image.width-pad;px+=2)if(data[(py*image.width+px)*4+3]>100)points.push(t[0]*ts+(px-pad)/scale,t[1]*ts+(py-pad)/scale);
        image.close();return new Float32Array(points);})();scene.navigationRoads.set(key,pending);pending.catch(()=>scene.navigationRoads.delete(key));}
      const points=await pending;for(let i=0;i<points.length;i+=2){const idx=cell(g,[points[i],points[i+1]]);if(idx>=0)g.roads[idx]=1;}await pause();
    }catch{g.missing++;}});
  }
  scene.status('Проверяю проходы между препятствиями…');
  stamp('roads');const result=await buildObstacleGrid(g,polygons);stamp('raster');result.timings=timings;return result;
}

// Rasterising thin walls used to occupy the UI thread for seconds. Search and
// obstacle preparation now use workers; drawing and marker input stay live.
export function buildObstacleGrid(grid,polygons){
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./navigation-grid-worker.mjs',import.meta.url),{type:'module'});
  worker.onmessage=({data})=>{worker.terminate();data.error?reject(Error(data.error)):resolve(data.grid);};
  worker.onerror=e=>{worker.terminate();reject(Error(e.message||'Ошибка подготовки препятствий'));};
  worker.postMessage({grid,polygons},[grid.heights.buffer,grid.blocked.buffer,grid.roads.buffer,grid.edgeMasks.buffer]);
 });
}
