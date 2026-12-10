// Identical native textures have immutable digest/size/format filenames.
// The parent directory belongs to the model cache entry and can vary by class.
export function textureCacheKey(path){
 const native=/(?:^|\/)models\/ftp-detail\/ready\/[a-f0-9]{24}\/(?:high|medium|low)\/([a-f0-9]{64}-\d+x\d+\.(?:png|webp))$/.exec(path);
 return native?'native:'+native[1]:path;
}

export function cachedRequest(cache,key,load){
 if(!cache.has(key)){
  const request=Promise.resolve().then(load).catch(error=>{if(cache.get(key)===request)cache.delete(key);throw error;});
  cache.set(key,request);
 }
 return cache.get(key);
}
export async function mapLimited(values,limit,fn,dispose=item=>item?.dispose?.()){
 const results=new Array(values.length);let next=0,error;
 await Promise.all(Array.from({length:Math.min(limit,values.length)},async()=>{
  while(next<values.length&&!error){const i=next++;try{results[i]=await fn(values[i],i);}catch(e){error=e;}}
 }));
 if(error){for(const item of results)if(item)dispose(item);throw error;}
 return results;
}
export function createLimiter(limit){
 let active=0;const waiting=[];
 const start=()=>{while(active<limit&&waiting.length){let best=0,rank=-Infinity;for(let i=0;i<waiting.length;i++){const value=waiting[i].priority?.()||0;if(value>rank){rank=value;best=i;}}const [{load,resolve,reject}]=waiting.splice(best,1);active++;Promise.resolve().then(load).then(resolve,reject).finally(()=>{active--;start();});}};
 // Re-evaluate queued priorities at admission; a camera move must not wait
 // behind every detailed model that was scheduled at the opening position.
 return (load,priority=null)=>new Promise((resolve,reject)=>{waiting.push({load,resolve,reject,priority});start();});
}
