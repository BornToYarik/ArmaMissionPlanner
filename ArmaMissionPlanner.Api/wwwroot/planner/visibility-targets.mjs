import * as T from './wog/vendor/three.module.js';
const pools=new WeakMap(),owners=new WeakMap(),maxIdleBytes=64*1024*1024;
export function acquireVisibilityTarget(renderer,size){
 let pool=pools.get(renderer);if(!pool){pool={idle:[],bytes:0};pools.set(renderer,pool);}
 const i=pool.idle.findIndex(t=>t.width===size),target=i<0?new T.WebGLRenderTarget(size,size,{minFilter:T.LinearFilter,magFilter:T.LinearFilter,depthBuffer:false,generateMipmaps:false}):pool.idle.splice(i,1)[0];
 if(i>=0)pool.bytes-=size*size*4;owners.set(target,{pool,idle:false});return target;
}
export function releaseVisibilityTarget(target){
 if(!target)return;const owner=owners.get(target);if(!owner){target.dispose();return;}if(owner.idle)return;
 owner.idle=true;const {pool}=owner;pool.idle.push(target);pool.bytes+=target.width*target.height*4;
 while(pool.bytes>maxIdleBytes){const old=pool.idle.shift();pool.bytes-=old.width*old.height*4;owners.delete(old);old.dispose();}
}
export function releaseVisibilityResult(result){if(!result||result.pooled)return;releaseVisibilityTarget(result.target);releaseVisibilityTarget(result.nearTarget);}
