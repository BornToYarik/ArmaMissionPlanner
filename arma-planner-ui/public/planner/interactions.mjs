// Shared state for mouse previews and committed measurements.
export class RulerGesture {
  constructor(){this.reset();}
  reset(){this.start=null;this.end=null;}
  move(point){return this.end?[this.start,this.end]:[this.start||point,this.start?point:null];}
  click(point){
    if(this.end)this.reset();
    if(!this.start)this.start=[...point];else this.end=[...point];
    return [this.start,this.end];
  }
}

export function compassBearing(a,b){
  if(!a||!b)return 0;
  const deg=Math.atan2(b[0]-a[0],b[1]-a[1])*180/Math.PI;
  return ((deg%360)+360)%360;
}

const CARDINALS_RU=['С','СВ','В','ЮВ','Ю','ЮЗ','З','СЗ'];
const CARDINALS_EN=['N','NE','E','SE','S','SW','W','NW'];
export function cardinalLabel(deg,lang='ru'){
  const idx=Math.round((((deg%360)+360)%360)/45)%8;
  return (lang==='en'?CARDINALS_EN:CARDINALS_RU)[idx];
}

export function formatAzimuth(deg,lang='ru'){
  const norm=Math.round(((deg%360)+360)%360)%360;
  return String(norm).padStart(3,'0')+'° '+cardinalLabel(norm,lang);
}

export function formatDistance(meters){
  if(!Number.isFinite(meters))return '0 м';
  return meters>=1000?(meters/1000).toFixed(2)+' км':meters.toFixed(1)+' м';
}

export function segmentMetrics(a,b){
  const d2d=Math.hypot(b[0]-a[0],b[1]-a[1]);
  const dh=(Number.isFinite(b[2])&&Number.isFinite(a[2]))?(b[2]-a[2]):0;
  const d3d=Math.hypot(d2d,dh);
  const azimuth=compassBearing(a,b);
  return {from:a,to:b,distance2d:d2d,distance3d:d3d,deltaH:dh,azimuth};
}

// Multi-segment polyline ruler (like Google Maps) with azimuth and cumulative total.
export class MultiRulerGesture {
  constructor(){this.reset();}
  reset(){this.points=[];this.cursor=null;this.finished=false;return this.state();}
  click(point){
    if(!point)return this.state();
    if(this.finished){this.points=[];this.finished=false;}
    const last=this.points.at(-1);
    if(!last||Math.hypot(point[0]-last[0],point[1]-last[1])>0.25)this.points.push([...point]);
    this.cursor=null;
    return this.state();
  }
  move(point){
    if(!point)return this.state();
    this.cursor=this.finished?null:[...point];
    return this.state();
  }
  undo(){
    if(this.finished){this.finished=false;return this.state();}
    this.points.pop();
    return this.state();
  }
  finish(){
    if(this.points.length>=2){this.finished=true;this.cursor=null;}
    return this.state();
  }
  state(){
    const chain=this.cursor&&!this.finished&&this.points.length?[...this.points,this.cursor]:[...this.points];
    const segments=[];
    let total2d=0,total3d=0;
    for(let i=1;i<chain.length;i++){
      const m=segmentMetrics(chain[i-1],chain[i]);
      total2d+=m.distance2d;total3d+=m.distance3d;
      segments.push({...m,index:i,cumulative2d:total2d,cumulative3d:total3d,preview:Boolean(this.cursor&&!this.finished&&i===chain.length-1)});
    }
    return {points:[...this.points],cursor:this.cursor,chain,segments,total2d,total3d,finished:this.finished};
  }
}

// Center + radius circle drawing gesture (with optional fixed radius override).
export class RadiusCircleGesture {
  constructor(){this.reset();}
  reset(){this.center=null;this.edge=null;return null;}
  move(point){
    if(!this.center||!point)return null;
    this.edge=[...point];
    const radius=Math.hypot(point[0]-this.center[0],point[1]-this.center[1]);
    return {x:this.center[0],y:this.center[1],z:this.center[2]||0,radius,azimuth:compassBearing(this.center,point),edge:[...point]};
  }
  click(point,fixedRadius=0){
    if(!point)return {committed:null,preview:null};
    if(fixedRadius>0){
      const c={x:point[0],y:point[1],z:point[2]||0,radius:fixedRadius};
      this.reset();
      return {committed:c,preview:null};
    }
    if(!this.center){
      this.center=[...point];this.edge=[...point];
      return {committed:null,preview:{x:point[0],y:point[1],z:point[2]||0,radius:0,azimuth:0}};
    }
    const radius=Math.hypot(point[0]-this.center[0],point[1]-this.center[1]);
    const committed=radius>=1?{x:this.center[0],y:this.center[1],z:this.center[2]||0,radius}:null;
    this.reset();
    return {committed,preview:null};
  }
}

export function labelSelection(target,units){
  const node=target.closest?.('[data-member-ids],[data-member-id],[data-unitid]');
  if(!node)return [];
  const ids=(node.dataset.memberIds??node.dataset.memberId??node.dataset.unitid).split(',');
  return units.filter(u=>ids.includes(String(u.id))).map(u=>u.id);
}

export function selectIds(current,ids,additive=false){
  const result=new Set(additive?current:[]);
  const remove=additive&&ids.length>0&&ids.every(id=>result.has(id));
  for(const id of ids)if(remove)result.delete(id);else result.add(id);
  return result;
}
