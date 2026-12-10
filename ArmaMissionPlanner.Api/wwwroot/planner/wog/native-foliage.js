import {nativeFoliageProfiles} from './native-foliage-profiles.js';

export function needsNativeFoliageResponse(meta,data,index){
 if(!data.localNative||!['tree','bush'].includes(meta.category))return false;
 const source=(data.sourceModel||'').replaceAll('/','\\').toLowerCase(),profile=nativeFoliageProfiles[source];
 const material=data.materials?.[index],digest=material?.texture?.match(/\/([a-f0-9]{64})\.(?:webp|png)(?:\?|$)/)?.[1];
 return !!(profile&&profile[0]===data.sourceLod&&digest&&profile[1][index]===digest&&material.alphaTest>0);
}
export function applyNativeFoliageResponse(material){
 if(material.userData.nativeFoliageResponse)return;
 material.userData.nativeFoliageResponse=true;
 const compile=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.customProgramCacheKey=()=>key+'-native-treeadv-colour-v1';
 material.onBeforeCompile=function(shader,renderer){
  compile.call(this,shader,renderer);
  // Match the existing far-LOD TreeAdv compatibility response. Keep texture
  // identity, adaptive resolution, alpha cutout, normals and scene light intact.
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',
   '#include <map_fragment>\n#ifdef USE_MAP\n diffuseColor.rgb=sRGBTransferOETF(vec4(diffuseColor.rgb,1.)).rgb;\n#endif');
 };
}
