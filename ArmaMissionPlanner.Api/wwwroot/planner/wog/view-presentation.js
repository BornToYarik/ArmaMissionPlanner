// World east is +X and world north is -Z after the OCAP -> Three transform.
export function viewAzimuth(camera,target){
 const dx=target.x-camera.x,north=camera.z-target.z;
 return (Math.atan2(dx,north)*180/Math.PI+360)%360;
}
// Screen-space anchors stay legible as their models shrink. No world displacement.
export function anchorRadius(distance,dead=false){
 const scale=Math.max(0,Math.min(1,Math.log2(1+Math.max(0,distance)/250)/5));
 return (3.2+2.4*scale)*(dead?.85:1);
}
// A close near plane is needed only near the surface or the followed subject.
// Preserve near-camera aircraft while recovering depth precision in overview.
export function cameraNear(clearance,focusDistance){
 return Math.max(.3,Math.min(1000,Math.max(0,clearance)*.05,Math.max(0,focusDistance)*.05));
}

const smooth=(a,b,value)=>{const x=Math.max(0,Math.min(1,(value-a)/(b-a)));return x*x*(3-2*x);};
// Ground-level horizon views compress thousands of metres into one label row.
// Fixed world distances avoid flicker when a different farthest unit enters view.
export function labelDepthStrength(clearance,verticalView){
 if(!Number.isFinite(clearance)||!Number.isFinite(verticalView))return 0;
 return (1-smooth(12,100,clearance))*(1-smooth(.2,.65,Math.abs(verticalView)));
}
export function labelDepthOpacity(distance,strength,emphasized=false){
 if(emphasized||!Number.isFinite(distance))return 1;
 return 1-.9*Math.max(0,Math.min(1,strength))*smooth(80,1000,distance);
}
