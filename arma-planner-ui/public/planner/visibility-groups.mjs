import * as T from './wog/vendor/three.module.js';
const cache=new WeakMap();
// Color/texture slots often become the same opaque plane material for LOS.
// Join their draw calls, keeping every original triangle and alpha-tested slot.
export function visibilityGroups(geometry,materials){
 if(!Array.isArray(materials))return {geometry,materials};
 const key=materials.map(m=>m?.visible===false?'hidden':m?.uuid).join('|')+':'+geometry.drawRange.start+':'+geometry.drawRange.count;
 let entries=cache.get(geometry);if(!entries){entries=new Map();cache.set(geometry,entries);geometry.addEventListener('dispose',()=>{for(const r of entries.values())if(r.geometry!==geometry)r.geometry.dispose();entries.clear();});}
 if(entries.has(key))return entries.get(key);
 const groups=new Map(),length=geometry.index?.count??geometry.attributes.position.count,start=geometry.drawRange.start,end=Math.min(length,start+geometry.drawRange.count);
 for(const group of geometry.groups){const material=materials[group.materialIndex];if(!material||material.visible===false)continue;let indices=groups.get(material);if(!indices){indices=[];groups.set(material,indices);}for(let i=Math.max(start,group.start);i<Math.min(end,group.start+group.count);i++)indices.push(geometry.index?geometry.index.getX(i):i);}
 if(!groups.size){const result={geometry,materials};entries.set(key,result);return result;}
 const merged=new T.BufferGeometry();for(const [name,attribute]of Object.entries(geometry.attributes))merged.setAttribute(name,attribute);
 const indices=[],mats=[];for(const [material,part]of groups){merged.addGroup(indices.length,part.length,mats.length);for(const index of part)indices.push(index);mats.push(material);}merged.setIndex(indices);merged.boundingBox=geometry.boundingBox?.clone()||null;merged.boundingSphere=geometry.boundingSphere?.clone()||null;
 const result={geometry:merged,materials:mats.length===1?mats[0]:mats};entries.set(key,result);return result;
}
