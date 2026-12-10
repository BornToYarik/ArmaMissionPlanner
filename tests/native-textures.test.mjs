import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeTextureInfo,nativeTextureDimensions} from '../arma-planner-ui/public/planner/native-texture-levels.mjs';
const path='/planner/models/local-textures/'+'a'.repeat(64)+'-2048x1024.png';
test('native texture levels retain the full original and its aspect ratio',()=>{
 const info=nativeTextureInfo(path);assert.deepEqual(info.levels.map(x=>x[0]),[128,256,512,1024,2048]);
 assert.deepEqual(info.levels.at(-1),[2048,path]);assert.deepEqual(nativeTextureDimensions(path,256),{resizeWidth:256,resizeHeight:128});
 assert.deepEqual(nativeTextureDimensions(path,4096),{resizeWidth:2048,resizeHeight:1024});
});
test('unrelated assets cannot become native texture levels',()=>{
 assert.equal(nativeTextureInfo('/planner/terrain/2048x1024.png'),null);
 assert.equal(nativeTextureInfo(path+'?arbitrary=1'),null);
});
