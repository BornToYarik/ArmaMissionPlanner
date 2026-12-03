export type MapUnitIcon='man'|'car'|'truck'|'apc'|'tank'|'heli'|'plane'|'sea'|'parachute'|'static-weapon'|'static-mortar'|'crate';
export function isSupplyOrPropClass(vehicleClass='',sourceModel=''){
 const s=`${vehicleClass} ${sourceModel}`.toLowerCase();
 return /(?:^|_)(?:ammobox|crate|box|supplycrate|supply|cargonet|slingload|storagebladder|flexibletank|barrel|barrels|canister|pallet|sack|medbox|weaponsbox|launchersbox|ordnancebox|itemsbox|uniformsbox|supportbox|medicalgarbage|containmentarea)(?:_|\d|$)/i.test(s);
}
export function isPurePropOrWreckClass(vehicleClass='',sourceModel=''){
 const s=`${vehicleClass} ${sourceModel}`.toLowerCase();
 return /^(?:land_|misc_|fort_|wall_|sign_|fence|bagfence|bagbunker|sandbag|camonet|roadcone|roadbarrier|hedgehog|czechhedgehog|dragonteeth|cncbarrier|concrete|trench|crater|dirthump|dirtmound|helper|clutter|lamp|powerlines|tree|bush|rock|bluntrock|sharprock|ace_concertinawire|razorwire|wirefence|ace_wheel|ace_track|apex_|arrowdesk|banner_|flag_|flagcarrier|flagpole|bwa3_flag|rhs_flag|lop_flag|bloodpool|bloodsplatter|portablehelipad|helipad|helih|fireplace|campfire|garbage|junk|tyre|tire|wooden|plank|ruins|target|shootingmat|mapboard|whiteboard|noticeboard|watertank|usertexture|ammocrate_nointeractive|mash|tent|shelters)/i.test(s)||/wreck/i.test(s);
}
// Classify the symbol only; movement/capacity still come from Arma configuration.
export function unitMapIcon(unit:{mobility:string;vehicleClass?:string;name?:string},sourceModel=''):MapUnitIcon{
 if(unit.mobility==='foot')return 'man';
 if(unit.mobility==='supply')return 'crate';
 const s=`${unit.vehicleClass||''} ${unit.name||''} ${sourceModel}`.toLowerCase();
 if(/parachute|парашют/.test(s))return 'parachute';
 if(isSupplyOrPropClass(unit.vehicleClass,sourceModel))return 'crate';
 if(/boat|ship|rubber|rhib|zodiac|катер|лодка/.test(s)||unit.mobility==='water')return 'sea';
 if(unit.mobility==='air')return /heli|mi[_ -]?(?:2|6|8|17|18|24|26|28|35)(?=\D|$)|ka.?[25][02]|uh.?[16]|ah.?[16]|ch.?[345]|huey|chinook|blackhawk|pawnee|hummingbird|littlebird|orca|ghosthawk|huron|hellcat|taru|м[иі]-|вертол[её]т/.test(s)?'heli':'plane';
 if(unit.mobility==='static'||/(?:^|_)(?:dshk|kord|nsv|ags|mk19|m2static|zu[_-]?23|igla|stinger|metis|kornet|fagot|konkurs|tow|spg[_-]?9|2b14|2b25|2b9|2s12|m252|m224|l16|d30|m119|zu23|mortar|staticweapon)/i.test(s))return /mortar|2b14|2b25|2b9|2s12|m252|m224|l16|мином[её]т|поднос|васил[её]к/.test(s)?'static-mortar':'static-weapon';
 if(/bmp|bmd|btr|brdm|mt.?lb|m113|m1126|m1127|m2a[23]|m3a[23]|m6a2|stryker|lav.?25|aav|fv432|fv510|warrior|бмп|бмд|бтр/.test(s))return 'apc';
 if(unit.mobility==='tracked'||/tank|abrams|leopard|challenger|t.?72|t.?80|t.?90|т-[5789]|танк/.test(s))return 'tank';
 if(/truck|ural|gaz.?66|kamaz|kraz|z[ií]l.?13|v3s|mtvr|hemtt|m9[23][359]|m108[34]|ural|газ.?66|урал|камаз|прага|грузов/.test(s))return 'truck';
 return 'car';
}
export function normalizedHeading(value?:number){return Number.isFinite(value)?((value!%360)+360)%360:0;}
