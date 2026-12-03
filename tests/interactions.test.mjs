import test from 'node:test';
import assert from 'node:assert/strict';
import {RulerGesture,MultiRulerGesture,RadiusCircleGesture,compassBearing,formatAzimuth,selectIds,labelSelection} from '../arma-planner-ui/public/planner/interactions.mjs';

test('ruler previews, fixes both ends and does not drift after completing',()=>{
  const r=new RulerGesture(),a=[1,2,3],b=[5,6,7],c=[8,9,10];
  assert.deepEqual(r.move(a),[a,null]);r.click(a);
  assert.deepEqual(r.move(b),[a,b]);r.click(b);
  assert.deepEqual(r.move(c),[a,b]);assert.deepEqual(r.click(c),[c,null]);
});
test('multi-segment ruler computes chained distances, compass azimuth, deltaH, undo and finish',()=>{
  const mr=new MultiRulerGesture();
  mr.click([100,100,10]);
  mr.click([100,200,25]); // 100m due North (000 deg)
  const st=mr.click([200,200,25]); // 100m due East (090 deg)
  assert.equal(st.segments.length,2);
  assert.equal(Math.round(st.segments[0].distance2d),100);
  assert.equal(Math.round(st.segments[0].azimuth),0);
  assert.equal(Math.round(st.segments[0].deltaH),15);
  assert.equal(Math.round(st.segments[1].azimuth),90);
  assert.equal(Math.round(st.total2d),200);
  assert.equal(formatAzimuth(compassBearing([0,0],[100,100]),'ru'),'045° СВ');
  assert.equal(mr.undo().segments.length,1);
  assert.equal(mr.finish().finished,true);
});
test('radius circle gesture supports dragged radius and fixed radius',()=>{
  const cg=new RadiusCircleGesture();
  assert.equal(cg.click([500,500,0]).committed,null);
  assert.equal(Math.round(cg.move([800,900,0]).radius),500);
  const done=cg.click([800,900,0]);
  assert.equal(Math.round(done.committed.radius),500);
  const fixed=cg.click([100,200,0],1250);
  assert.equal(fixed.committed.radius,1250);
});
test('squad labels select all members, Shift adds or removes the whole selection',()=>{
  const units=[{id:1},{id:2},{id:3}],target={closest:()=>({dataset:{memberIds:'1,3'}})};
  const ids=labelSelection(target,units);assert.deepEqual(ids,[1,3]);
  const both=selectIds(new Set([2]),ids,true);assert.deepEqual([...both],[2,1,3]);
  assert.deepEqual([...selectIds(both,ids,true)],[2]);
  assert.deepEqual([...selectIds(both,[1])],[1]);
});
