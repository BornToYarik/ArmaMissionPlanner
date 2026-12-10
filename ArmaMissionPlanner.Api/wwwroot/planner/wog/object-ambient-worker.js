import {bakeObjectAmbient} from './object-ambient-bake.js?v=2';
// Small derived lighting buffers only, not copies of models/textures. IndexedDB
// reuse across replays is optional; denied storage never blocks model loading.
const memory=new Map(),limit=16*1024*1024;let bytes=0,dbPromise;
const database=()=>dbPromise??=new Promise(resolve=>{try{const r=indexedDB.open('wog-object-ambient-v2',1);r.onupgradeneeded=()=>r.result.createObjectStore('values');r.onsuccess=()=>resolve(r.result);r.onerror=()=>resolve(null);}catch{resolve(null);}});
async function cached(key){const db=await database();if(!db)return null;return new Promise(resolve=>{try{const r=db.transaction('values').objectStore('values').get(key);r.onsuccess=()=>resolve(r.result?.data||null);r.onerror=()=>resolve(null);}catch{resolve(null);}});}
async function save(key,data){const db=await database();if(!db)return;try{
 const tx=db.transaction('values','readwrite'),s=tx.objectStore('values');s.put({data,time:Date.now()},key);
 const rows=[],r=s.openCursor();let total=0;r.onsuccess=()=>{const c=r.result;if(c){total+=c.value.data.byteLength;rows.push([c.key,c.value.time,c.value.data.byteLength]);c.continue();}else for(const [k,,size]of rows.sort((a,b)=>a[1]-b[1])){if(total<=limit)break;s.delete(k);total-=size;}};
}catch{/* Optional derived-data cache. */}}
async function digest(input){const parts=[input.positions,input.normals,input.indices,input.opaque],length=parts.reduce((n,a)=>n+a.byteLength,0),all=new Uint8Array(length+16);let offset=16;const sizes=new DataView(all.buffer);for(const [i,p]of parts.entries()){sizes.setUint32(i*4,p.byteLength,true);all.set(new Uint8Array(p.buffer,p.byteOffset,p.byteLength),offset);offset+=p.byteLength;}return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',all)),b=>b.toString(16).padStart(2,'0')).join('');}
let chain=Promise.resolve();
self.onmessage=({data:{id,input}})=>{chain=chain.then(async()=>{try{
 const start=performance.now(),key=await digest(input);let value=memory.get(key)||await cached(key),reused=!!value;
 if(!value){value=bakeObjectAmbient(input);save(key,value);}
 if(!memory.has(key)){memory.set(key,value);bytes+=value.byteLength;while(bytes>limit&&memory.size>1){const oldest=memory.keys().next().value;bytes-=memory.get(oldest).byteLength;memory.delete(oldest);}}
 const result=value.slice();self.postMessage({id,values:result,reused,ms:performance.now()-start},[result.buffer]);
}catch(error){self.postMessage({id,error:String(error.message||error)});}});};
