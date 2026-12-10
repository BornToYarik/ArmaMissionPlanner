// Navigation grids are immutable snapshots of the mission terrain/scenery.
// A new PlanningScene owns a new cache. Failed/incomplete snapshots are retried.
export class RegionCache {
 constructor(limit=3){this.limit=limit;this.entries=[];}
 async get(bounds,step,build){
  let entry=this.entries.find(e=>e.step<=step&&e.bounds[0]<=bounds[0]&&e.bounds[1]<=bounds[1]&&e.bounds[2]>=bounds[2]&&e.bounds[3]>=bounds[3]);
  if(entry){this.entries.splice(this.entries.indexOf(entry),1);this.entries.push(entry);return entry.pending;}
  entry={bounds:[...bounds],step};entry.pending=Promise.resolve().then(build).then(grid=>{if(grid.missing)this.entries=this.entries.filter(e=>e!==entry);return grid;},error=>{this.entries=this.entries.filter(e=>e!==entry);throw error;});this.entries.push(entry);while(this.entries.length>this.limit)this.entries.shift();return entry.pending;
 }
}
