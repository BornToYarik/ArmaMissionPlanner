// Object-space ambient visibility, independent of camera/depth-buffer state.
// Used in a worker (and by the offline baker/tests), never in the render loop.
export function bakeObjectAmbient({positions:p,normals:n,indices:ix,opaque},samples=24){
 const count=p.length/3,out=new Uint8Array(count).fill(255);
 if(!count||!ix.length)return out;
 const triangles=[],centres=[];
 let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<p.length;i+=3)for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],p[i+a]);hi[a]=Math.max(hi[a],p[i+a]);}
 const extent=Math.max(...hi.map((v,a)=>v-lo[a]));
 if(!Number.isFinite(extent)||extent<1e-5)return out;
 // The radius scales with the whole model: ceilings behind the camera also
 // occlude interior surfaces. This is a fixed reference-pose ambient bake,
 // not a dynamic directional shadow cast by moving limbs or turrets.
 const radius=Math.max(.15,extent*.6),bias=Math.max(.002,extent*.0001);
 for(let i=0;i<ix.length;i+=3){
  if(opaque&&!opaque[i/3])continue;
  const a=ix[i]*3,b=ix[i+1]*3,c=ix[i+2]*3;
  const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2],vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2];
  if(Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)<1e-10)continue;
  triangles.push(i);centres.push([(p[a]+p[b]+p[c])/3,(p[a+1]+p[b+1]+p[c+1])/3,(p[a+2]+p[b+2]+p[c+2])/3]);
 }
 if(!triangles.length)return out;
 const nodes=[],order=triangles.map((_,i)=>i);
 function build(start,end){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],cl=[Infinity,Infinity,Infinity],ch=[-Infinity,-Infinity,-Infinity];
  for(let k=start;k<end;k++){const id=order[k],t=triangles[id];for(let a=0;a<3;a++){cl[a]=Math.min(cl[a],centres[id][a]);ch[a]=Math.max(ch[a],centres[id][a]);for(let j=0;j<3;j++){const v=p[ix[t+j]*3+a];min[a]=Math.min(min[a],v);max[a]=Math.max(max[a],v);}}}
  const id=nodes.length,node={min,max,start,end,left:-1,right:-1};nodes.push(node);
  if(end-start>12){const spans=ch.map((v,a)=>v-cl[a]),axis=spans.indexOf(Math.max(...spans));
   const sorted=order.slice(start,end).sort((a,b)=>centres[a][axis]-centres[b][axis]);for(let k=0;k<sorted.length;k++)order[start+k]=sorted[k];
   const middle=(start+end)>>1;node.left=build(start,middle);node.right=build(middle,end);
  }return id;
 }
 build(0,triangles.length);
 function hit(ox,oy,oz,dx,dy,dz){
  const stack=[0];let nearest=radius;
  while(stack.length){const node=nodes[stack.pop()];let near=0,far=nearest;
   for(let a=0;a<3;a++){const o=a===0?ox:a===1?oy:oz,d=a===0?dx:a===1?dy:dz;
    if(Math.abs(d)<1e-10){if(o<node.min[a]||o>node.max[a]){far=-1;break;}}
    else{let t0=(node.min[a]-o)/d,t1=(node.max[a]-o)/d;if(t0>t1)[t0,t1]=[t1,t0];near=Math.max(near,t0);far=Math.min(far,t1);}
   }
   if(near>far)continue;
   if(node.left>=0){stack.push(node.left,node.right);continue;}
   for(let k=node.start;k<node.end;k++){
    const t=triangles[order[k]],a=ix[t]*3,b=ix[t+1]*3,c=ix[t+2]*3;
    const ex=p[b]-p[a],ey=p[b+1]-p[a+1],ez=p[b+2]-p[a+2],fx=p[c]-p[a],fy=p[c+1]-p[a+1],fz=p[c+2]-p[a+2];
    const hx=dy*fz-dz*fy,hy=dz*fx-dx*fz,hz=dx*fy-dy*fx,det=ex*hx+ey*hy+ez*hz;if(Math.abs(det)<1e-10)continue;
    const sx=ox-p[a],sy=oy-p[a+1],sz=oz-p[a+2],u=(sx*hx+sy*hy+sz*hz)/det;if(u<0||u>1)continue;
    const qx=sy*ez-sz*ey,qy=sz*ex-sx*ez,qz=sx*ey-sy*ex,v=(dx*qx+dy*qy+dz*qz)/det;if(v<0||u+v>1)continue;
    const distance=(fx*qx+fy*qy+fz*qz)/det;if(distance>bias*.5&&distance<nearest)nearest=distance;
   }
  }return nearest;
 }
 const rays=Array.from({length:samples},(_,i)=>{const z=Math.sqrt(1-(i+.5)/samples),r=Math.sqrt((i+.5)/samples),a=i*2.399963229728653;return [r*Math.cos(a),r*Math.sin(a),z];});
 // UV seams/material splits often duplicate vertices; reuse equal spatial
 // samples and normals without smoothing across a hard edge.
 // Bound ray work by spatial/normal representatives, not triangle density.
 // Every source triangle remains an occluder. Dense visual LODs must not add
 // tens of seconds of baking or compete with the renderer's main thread.
 let cell=Math.max(.004,extent/96),groups;
 const vertexKeys=new Array(count);
 do{groups=new Map();for(let v=0;v<count;v++){const j=v*3,length=Math.hypot(n[j],n[j+1],n[j+2])||1;
  const key=[Math.round(p[j]/cell),Math.round(p[j+1]/cell),Math.round(p[j+2]/cell),Math.round(n[j]/length*6),Math.round(n[j+1]/length*6),Math.round(n[j+2]/length*6)].join(',');
  vertexKeys[v]=key;if(!groups.has(key))groups.set(key,v);
 }cell*=1.5;}while(groups.size>3072);
 const memo=new Map();
 for(let v=0;v<count;v++){
  const j=v*3,x=p[j],y=p[j+1],z=p[j+2],length=Math.hypot(n[j],n[j+1],n[j+2]);if(length<.1)continue;
  const nx=n[j]/length,ny=n[j+1]/length,nz=n[j+2]/length,key=vertexKeys[v];
  if(memo.has(key)){out[v]=memo.get(key);continue;}
  let tx=Math.abs(ny)<.9?nz:0,ty=Math.abs(ny)<.9?0:-nz,tz=Math.abs(ny)<.9?-nx:ny;const tl=Math.hypot(tx,ty,tz);tx/=tl;ty/=tl;tz/=tl;
  const bx=ny*tz-nz*ty,by=nz*tx-nx*tz,bz=nx*ty-ny*tx;let blocked=0;
  for(const [a,b,c]of rays){const d=hit(x+nx*bias,y+ny*bias,z+nz*bias,tx*a+bx*b+nx*c,ty*a+by*b+ny*c,tz*a+bz*b+nz*c);blocked+=1-Math.min(1,d/radius)**2;}
  const value=Math.round(255*Math.max(.2,1-blocked/samples));out[v]=value;memo.set(key,value);
 }
 return out;
}
