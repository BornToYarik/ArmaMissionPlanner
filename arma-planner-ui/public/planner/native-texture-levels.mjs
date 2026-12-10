// Local PAA exports already name their immutable pixels and dimensions.
// Reuse the replay texture scheduler; only local image decoding differs.
export function nativeTextureInfo(path){
 const match=/\/models\/local-textures\/[a-f0-9]{64}-(\d+)x(\d+)\.png$/.exec(path);
 if(!match)return null;
 const width=+match[1],height=+match[2],maximum=Math.max(width,height),levels=[];
 if(!width||!height)return null;
 for(let size=128;size<maximum;size*=2)levels.push([size,path+'?plannerTextureSize='+size]);
 levels.push([maximum,path]);return {width,height,levels};
}
export function nativeTextureDimensions(path,size){
 const info=nativeTextureInfo(path);if(!info)return null;
 const scale=Math.min(1,size/Math.max(info.width,info.height));
 return {resizeWidth:Math.max(1,Math.round(info.width*scale)),resizeHeight:Math.max(1,Math.round(info.height*scale))};
}
