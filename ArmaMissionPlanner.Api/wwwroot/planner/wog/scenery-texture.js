import * as THREE from './vendor/three.module.js';

// Decode off the render thread, including the vertical flip that WebGL cannot
// apply to ImageBitmap. Preserve original pixels, dimensions and alpha.
export async function sceneryTexture(source,dimensions=null){
 const blob=source instanceof Blob?source:await fetch(source).then(r=>r.blob());
 if(typeof createImageBitmap==='function')try{
  const bitmap=await createImageBitmap(blob,{imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none',...dimensions?{...dimensions,resizeQuality:'high'}:{}});
  const texture=new THREE.Texture(bitmap);texture.flipY=false;texture.needsUpdate=true;
  texture.addEventListener('dispose',()=>bitmap.close());return texture;
 }catch{/* Keep the existing image path on browsers without bitmap decoding. */}
 const url=URL.createObjectURL(blob);
 try{return await new THREE.TextureLoader().loadAsync(url);}finally{URL.revokeObjectURL(url);}
}
