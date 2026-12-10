// Placement files can cover 512+ metres. Select detail inside them in smaller
// stable regions, so a nearby tree is not gated by its file's distant centre.
export const DETAIL_CELL_SIZE=128;
export const detailCellKey=row=>Math.floor(row[1]/DETAIL_CELL_SIZE)+':'+Math.floor(row[3]/DETAIL_CELL_SIZE);
export function sceneryDetailPlan(cx,cy,size,x,y,nature,previous='base'){
 const cells=new Set(),old=new Set(previous.startsWith('high:')?previous.slice(5).split(','):[]);
 const minX=Math.floor(cx*size/DETAIL_CELL_SIZE),minY=Math.floor(cy*size/DETAIL_CELL_SIZE);
 const maxX=Math.ceil((cx+1)*size/DETAIL_CELL_SIZE),maxY=Math.ceil((cy+1)*size/DETAIL_CELL_SIZE);
 for(let c=minX;c<maxX;c++)for(let r=minY;r<maxY;r++){
  const key=c+':'+r,dx=Math.max(c*DETAIL_CELL_SIZE-x,0,x-(c+1)*DETAIL_CELL_SIZE),dy=Math.max(r*DETAIL_CELL_SIZE-y,0,y-(r+1)*DETAIL_CELL_SIZE);
  const range=(nature?180:450)+(previous==='high'||old.has(key)?100:0);
  if(Math.hypot(dx,dy)<range)cells.add(key);
 }
 return {cells,key:cells.size===0?'base':cells.size===(maxX-minX)*(maxY-minY)?'high':'high:'+[...cells].join(',')};
}
