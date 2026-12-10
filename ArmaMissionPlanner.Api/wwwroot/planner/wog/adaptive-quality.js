export const QUALITY_PROFILES=[
 {name:'High',range:'high',pixelRatio:1.5,shadows:true},
 {name:'Balanced',range:'medium',pixelRatio:1.25,shadows:true},
 {name:'Low',range:'balanced',pixelRatio:1,shadows:false}
];
export class AdaptiveQuality{
 constructor(){this.level=0;this.low=0;this.high=0;this.cooldown=2;}
 sample(fps,seconds,blocked=false){
  if(blocked||!Number.isFinite(fps)||seconds>3){this.low=this.high=0;return false;}
  this.cooldown=Math.max(0,this.cooldown-seconds);
  this.low=fps<58?this.low+seconds:0;this.high=fps>64?this.high+seconds:0;
  if(this.cooldown)return false;
  const next=this.low>=2.4?Math.min(2,this.level+1):this.high>=24?Math.max(0,this.level-1):this.level;
  if(next===this.level)return false;
  this.level=next;this.low=this.high=0;this.cooldown=5;return true;
 }
}
