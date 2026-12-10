import * as THREE from 'three';

// Layer order, UV transforms and mask channels come from the embedded Arma RVMAT.
export async function applyBuildingLayers(material,layers,load){
 const uniforms={},samples=[],declarations=[],pattern=[];
 // Stage images are independent; the shared loader already bounds network work.
 const images=await Promise.all(layers.map((layer,i)=>layer.image?.texture?load('../'+layer.image.texture,i===4):null));
 for(const [i,layer] of layers.entries()){
  const [a,b,c,d,tx,ty]=layer.affine;
  uniforms['buildingUv'+i]={value:new THREE.Matrix3().set(a,c,tx,b,d,ty,0,0,1)};
  declarations.push('uniform mat3 buildingUv'+i+';');
  const uv=layer.uv?'buildingUV.zw':'buildingUV.xy';
  const image=layer.image?.texture;
  pattern.push([!!image,layer.uv]);
  const color=new THREE.Color();
  if(image){
   uniforms['buildingMap'+i]={value:images[i]};
   declarations.push('uniform sampler2D buildingMap'+i+';');
   samples.push('vec4 layer'+i+'=texture2D(buildingMap'+i+',(buildingUv'+i+'*vec3('+uv+',1.)).xy*vec2(1.,-1.)+vec2(0.,1.));');
   color.setRGB(...(layer.image.averageRgb||[.5,.5,.5]),THREE.SRGBColorSpace);
  }else{
   uniforms['buildingColor'+i]={value:new THREE.Vector4(...layer.rgba)};
   declarations.push('uniform vec4 buildingColor'+i+';');
   samples.push('vec4 layer'+i+'=buildingColor'+i+';');
   color.setRGB(...layer.rgba.slice(0,3));
  }
  if(i<4){uniforms['buildingAverage'+i]={value:color};declarations.push('uniform vec3 buildingAverage'+i+';');}
 }
 const compile=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.customProgramCacheKey=()=>key+'-building-multi-'+JSON.stringify(pattern);
 material.onBeforeCompile=shader=>{
  compile.call(material,shader);
  Object.assign(shader.uniforms,uniforms);
  shader.vertexShader='attribute vec2 buildingUv2;varying vec4 buildingUV;\n'+shader.vertexShader.replace('#include <uv_vertex>',
   '#include <uv_vertex>\nbuildingUV=vec4(uv.x,1.-uv.y,buildingUv2.x,1.-buildingUv2.y);');
  shader.fragmentShader='varying vec4 buildingUV;\n'+declarations.join('\n')+'\n'+shader.fragmentShader.replace('#include <map_fragment>',
   samples.join('\n')+`
   vec3 base=mix(mix(mix(layer0.rgb,layer1.rgb,layer4.r),layer2.rgb,layer4.g),layer3.rgb,layer4.b);
   vec3 average=mix(mix(mix(buildingAverage0,buildingAverage1,layer4.r),buildingAverage2,layer4.g),buildingAverage3,layer4.b);
   diffuseColor.rgb*=base*mix(vec3(1.),clamp(layer5.rgb/max(average,vec3(.001)),0.,2.),layer5.a);`);
 };
}
