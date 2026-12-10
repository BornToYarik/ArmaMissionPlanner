import {waterTerrainCatalog} from './water-terrain-catalog.js';

const waterFiles=new Set(Object.values(waterTerrainCatalog).flatMap(w=>w.models));
export const isWaterModel=meta=>meta?.surfaceWater===true||waterFiles.has(meta?.file);
export async function loadWaterTerrain(world){
 const entry=waterTerrainCatalog[world];if(!entry?.file)return null;
 const response=await fetch(entry.file);if(!response.ok)throw Error('Water banks: '+response.status);
 return response.json();
}
function baseHeight(t,x,y){
 const n=t.resolution,ix=Math.min(n-2,Math.floor(x)),iy=Math.min(n-2,Math.floor(y)),u=x-ix,v=y-iy,k=iy*n+ix;
 const [a,b,c,d]=[t.heights[k],t.heights[k+1],t.heights[k+n],t.heights[k+n+1]];
 return u+v<=1?a+(b-a)*u+(c-a)*v:d+(c-d)*(1-u)+(b-d)*(1-v);
}
// Keep the coarse grid everywhere except the native banks of inland water.
// Shared edge vertices stitch the two resolutions without cracks or skirts.
export function terrainSurface(t,refinement,deform=(_x,_y,h)=>h){
 const n=t.resolution,m=n-1,size=t.worldSize,half=size/2,step=size/m,positions=[],uvs=[],indices=[],cells=new Map();
 const valid=refinement?.resolution===n&&refinement.worldSize===size;
 const k=valid?refinement.subdivisions:1,patches=new Map(valid?refinement.cells:[]),extra=new Map();
 const has=(x,y)=>x>=0&&y>=0&&x<m&&y<m&&patches.has(y*m+x);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){positions.push(x*step-half,t.heights[y*n+x],half-y*step);uvs.push(x/m,y/m);}
 const vertex=(x,y,cx,cy)=>{
  if(Number.isInteger(x)&&Number.isInteger(y))return y*n+x;
  const key=Math.round(y*k)*(m*k+1)+Math.round(x*k);if(extra.has(key))return extra.get(key);
  const edgeX=Number.isInteger(x)&&(!has(x-1,Math.floor(y))||!has(x,Math.floor(y)));
  const edgeY=Number.isInteger(y)&&(!has(Math.floor(x),y-1)||!has(Math.floor(x),y));
  const heights=patches.get(cy*m+cx);
  let height=baseHeight(t,x,y);
  if(heights&&!edgeX&&!edgeY)height=deform(x*step,y*step,heights[Math.round((y-cy)*k)*(k+1)+Math.round((x-cx)*k)]);
  const id=positions.length/3;positions.push(x*step-half,height,half-y*step);uvs.push(x/m,y/m);extra.set(key,id);return id;
 };
 for(let y=0;y<m;y++)for(let x=0;x<m;x++){
  const start=indices.length,a=y*n+x;
  if(has(x,y)){
   for(let j=0;j<k;j++)for(let i=0;i<k;i++){
    const [a,b,c,d]=[[i,j],[i+1,j],[i,j+1],[i+1,j+1]].map(([u,v])=>vertex(x+u/k,y+v/k,x,y));
    indices.push(a,b,c,b,d,c);
   }
  }else if(has(x,y-1)||has(x+1,y)||has(x,y+1)||has(x-1,y)){
   const rim=[];
   for(const [dx,dy,vx,vy,split]of [[0,0,1,0,has(x,y-1)],[1,0,0,1,has(x+1,y)],[1,1,-1,0,has(x,y+1)],[0,1,0,-1,has(x-1,y)]]){
    const count=split?k:1;for(let i=0;i<count;i++)rim.push(vertex(x+dx+vx*i/count,y+dy+vy*i/count,x,y));
   }
   const center=vertex(x+.5,y+.5,x,y);
   for(let i=0;i<rim.length;i++)indices.push(center,rim[i],rim[(i+1)%rim.length]);
  }else{indices.push(a,a+1,a+n,a+1,a+n+1,a+n);continue;}
  cells.set(y*m+x,[start,indices.length-start]);
 }
 const surface={positions:new Float32Array(positions),uvs:new Float32Array(uvs),indices:new Uint32Array(indices),cells,refinedCells:new Set(patches.keys()),subdivisions:k,columns:n,rows:n};
 t.surface=cells.size?surface:null;return surface;
}
// Interpolate the same triangles that are rendered, including transition cells.
export function refinedSample(t,x,y){
 const s=t.surface;if(!s)return null;
 const m=t.resolution-1,gx=Math.max(0,Math.min(m,x/t.worldSize*m)),gy=Math.max(0,Math.min(m,y/t.worldSize*m));
 const cell=Math.min(m-1,Math.floor(gy))*m+Math.min(m-1,Math.floor(gx)),range=s.cells.get(cell);if(!range)return null;
 const px=gx/m*t.worldSize-t.worldSize/2,pz=t.worldSize/2-gy/m*t.worldSize,p=s.positions;
 let start=range[0],end=start+range[1];
 if(s.refinedCells.has(cell)){
  const k=s.subdivisions,cx=cell%m,cy=Math.floor(cell/m),sx=Math.min(k-1,Math.floor((gx-cx)*k)),sy=Math.min(k-1,Math.floor((gy-cy)*k));
  start+=(sy*k+sx)*6;end=start+6;
 }
 for(let i=start;i<end;i+=3){
  const ids=[s.indices[i],s.indices[i+1],s.indices[i+2]],[a,b,c]=ids.map(id=>id*3);
  const ax=p[a]-p[c],az=p[a+2]-p[c+2],bx=p[b]-p[c],bz=p[b+2]-p[c+2],dx=px-p[c],dz=pz-p[c+2],den=ax*bz-az*bx;
  if(Math.abs(den)<1e-12)continue;
  const u=(dx*bz-dz*bx)/den,v=(ax*dz-az*dx)/den,w=1-u-v;
  // Vertex buffers are float32. At a fine-cell edge (especially on maps with
  // fractional dimensions), rounding can put the query just outside both
  // selected triangles. Never fall back to the much higher coarse riverbed.
  const tolerance=Math.max(1e-6,m*s.subdivisions*2**-23);
  if(Math.min(u,v,w)>=-tolerance)return {ids,weights:[u,v,w],height:p[a+1]*u+p[b+1]*v+p[c+1]*w};
 }
 return null;
}
