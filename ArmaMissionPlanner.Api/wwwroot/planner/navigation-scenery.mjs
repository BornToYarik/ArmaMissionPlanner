// Road surfaces are mission objects too. Their mesh footprint must not become
// an impassable wall. Keep road barriers and every other solid obstacle.
export function navigationSurface(unit,sourceModel=''){
 const cls=String(unit?.vehicleClass||'').toLowerCase();
 const source=String(sourceModel).replaceAll('\\','/').toLowerCase();
 return /(?:^|_)(?:road_(?:asf|ces|kos|grav|dirt)|runway|taxiway|helipad(?:empty)?|helih)(?:_|\d|$)/.test(cls)
  || /(?:^|\/)(?:roads|roads2|roads_f)\//.test(source);
}
