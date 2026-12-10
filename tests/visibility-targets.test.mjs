import test from 'node:test';
import assert from 'node:assert/strict';
import {acquireVisibilityTarget,releaseVisibilityTarget} from '../arma-planner-ui/public/planner/visibility-targets.mjs';

test('moving visibility reuses only released equal-size targets and bounds idle memory',()=>{
 const renderer={},a=acquireVisibilityTarget(renderer,2048),b=acquireVisibilityTarget(renderer,2048);
 assert.notEqual(a,b);releaseVisibilityTarget(a);releaseVisibilityTarget(a);
 assert.equal(acquireVisibilityTarget(renderer,2048),a);assert.notEqual(acquireVisibilityTarget(renderer,1536),b);
 const live=Array.from({length:6},()=>acquireVisibilityTarget(renderer,2048));let disposed=0;live.forEach(t=>t.addEventListener('dispose',()=>disposed++));live.forEach(releaseVisibilityTarget);
 assert.equal(disposed,2);assert.notEqual(acquireVisibilityTarget({},2048),live.at(-1));
});
