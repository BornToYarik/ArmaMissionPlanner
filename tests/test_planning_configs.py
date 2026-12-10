import sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'companion'))
from configs import _build_class_table,_build_world_table,discover_pbos,merge,turret_seats,vehicle_fields,world_fields,stringtable,resolve_names
from vendor.mission_parser import text_sqm
from vendor.native_assets import native_model, source_for
class ConfigMergeTests(unittest.TestCase):
 def test_versioned_environment_keeps_exact_native_source(self):
  source=source_for({'file':'models/quality-24b394fc282c32f6.json'}, {})
  self.assertTrue(source.endswith('unfinished_building_01_f.p3d'),source)
  self.assertEqual(source_for({'file':'models/unrelated.json'},{}),'')
  self.assertEqual(source_for({'file':'models/quality-24b394fc282c32f6.json','sourceModel':'custom\\own.p3d'},{}),r'custom\own.p3d')
 def test_cargo_fields_survive_inheritance_and_names_resolve_from_stringtable(self):
  own=vehicle_fields({'ace_cargo_size':2,'ace_cargo_space':8,'ace_cargo_canLoad':0,'displayName':'$STR_GAZ'})
  self.assertEqual(merge({'ace_cargo_size':4},own)['ace_cargo_size'],2)
  self.assertEqual(own['ace_cargo_canload'],0)
  strings=stringtable('<Project><Key ID="STR_GAZ"><Original>GAZ-66</Original><Russian>ГАЗ-66</Russian></Key></Project>'.encode('utf8'))
  self.assertEqual(resolve_names('$STR_GAZ',strings),{'en':'GAZ-66','ru':'ГАЗ-66'})
 def test_plain_config_preserves_models_inheritance_and_declarations(self):
  d=text_sqm(b'class CfgVehicles { class House_F; class Land_Qalat: House_F { model="\\praa\\praa_buildings\\qalat.p3d"; }; delete OldHouse; };',config=True)['CfgVehicles']
  self.assertTrue(d['House_F']['__external'])
  self.assertEqual(d['Land_Qalat']['__inherit'],'House_F')
  self.assertEqual(d['Land_Qalat']['model'],r'\praa\praa_buildings\qalat.p3d')
  self.assertTrue(d['OldHouse']['__delete'])
 def test_empty_turrets_replaces_parent_seats(self):
  self.assertEqual(merge({'turrets':{'mainturret':{'__inherit':'NewTurret'}}},{'turrets':{'__inherit':''}})['turrets'],{'__inherit':''})
 def test_extending_turrets_keeps_parent_and_applies_delete(self):
  parent={'turrets':{'mainturret':{'__inherit':'NewTurret'},'oldseat':{}}}
  patch={'turrets':{'__inherit':'Turrets','oldseat':{'__delete':True},'gunner':{'__inherit':'MainTurret'}}}
  result=merge(parent,patch)['turrets'];self.assertIn('mainturret',result);self.assertIn('gunner',result);self.assertNotIn('oldseat',result)
 def test_forward_declarations_do_not_add_seats(self):
  self.assertEqual(merge({}, {'seat':{'__external':True}}),{})
 def test_templates_are_not_seats_but_nested_and_ffv_seats_are(self):
  self.assertEqual(turret_seats({'mainturret':{'__inherit':'NewTurret'}}),0)
  self.assertEqual(turret_seats({'gunner':{'gunneraction':'gunner','turrets':{'commander':{'proxyindex':1}}},'ffv':{'proxyindex':8,'ispersonturret':1},'disabled':{'proxyindex':2,'hasgunner':0}}),3)
 def test_non_empty_subclass_merges_without_wiping_parent_fields_and_urls_survive_comments(self):
  raw=b'class CfgWeapons { url="https://wogames.info/test"; path="\\my_mod\\"; class R { class WeaponSlotsInfo { mass=120; }; }; };'
  d=text_sqm(raw,config=True)['CfgWeapons']
  self.assertEqual(d['url'],'https://wogames.info/test')
  self.assertEqual(d['path'],'\\my_mod\\')
  merged=merge({'weaponslotsinfo':{'mass':120}},{'weaponslotsinfo':{'__inherit':'','allowedslots':[901]}})
  self.assertEqual(merged['weaponslotsinfo']['mass'],120)
 def test_thermal_wrapper_pbos_and_models_do_not_hijack_real_vehicle_p3d(self):
  base=vehicle_fields({'model':'\\Redd_Tank_Fuchs_1A4\\Redd_Tank_Fuchs_1A4_Jg.p3d','maxSpeed':105})
  ti_patch=vehicle_fields({'model':'\\better_ti_gradients\\models\\a\\a3d3f5e28cb33b799285.p3d'})
  bti_patch=vehicle_fields({'model':'bti056\\3531d9c7aa23\\rhsusf_m998_2dr.p3d'})
  self.assertNotIn('model',ti_patch)
  self.assertNotIn('model',bti_patch)
  self.assertEqual(merge(base,ti_patch)['model'],'\\Redd_Tank_Fuchs_1A4\\Redd_Tank_Fuchs_1A4_Jg.p3d')
  with tempfile.TemporaryDirectory() as td:
   p=Path(td)
   (p/'rhsusf_m113.pbo').write_bytes(b'x')
   (p/'better_ti_gradients.pbo').write_bytes(b'x')
   (p/'bti056_compat.pbo').write_bytes(b'x')
   (p/'jsrs_soundmod.pbo').write_bytes(b'x')
   names=[f.name for f in discover_pbos([p])]
   self.assertEqual(names,['rhsusf_m113.pbo'])
 def test_mission_native_model_preserves_forward_negative_z_without_180_flip(self):
  raw={
   'positions':[-0.5,0.0,-2.5, 0.5,0.0,-2.5, 0.0,1.0,2.0],
   'uvs':[0.0,0.0, 1.0,0.0, 0.5,1.0],
   'triangles':[[0,1,2,0]],
   'nativeMaterials':[{'texture':'models/local-textures/test.png','color':[1,1,1]}],
   'legacyOrigin':[0.0,0.0,0.0],
   'lod':1.0,
  }
  out=native_model(raw,{'sourceModel':'test.p3d','nativeOrigin':(0,0,0)},environment=False)
  self.assertEqual(out['positions'],[-0.5,0.0,-2.5, 0.5,0.0,-2.5, 0.0,1.0,2.0])
  self.assertEqual(out['indices'],[0,1,2])
  self.assertEqual(out['materials'][0]['texture'],'models/local-textures/test.png')
  # Static/Thing sandbags & trenches (CfgVehicles reversed=0 -> unreversed=True) rotate 180° around Y while keeping outward winding and local-textures path
  fort=native_model(raw,{'sourceModel':'bagfence.p3d','nativeOrigin':(0,0,0),'unreversed':True},environment=False)
  self.assertEqual(fort['positions'],[0.5,0.0,2.5, -0.5,0.0,2.5, 0.0,1.0,-2.0])
  self.assertEqual(fort['indices'],[0,1,2])
  self.assertEqual(fort['materials'][0]['texture'],'models/local-textures/test.png')
 def test_derived_modded_world_does_not_inherit_altis_city_names(self):
  ordered=[
   {'config':{'cfgworlds':{'altis':world_fields({'worldName':'a3\\map_altis\\altis.wrp','worldSize':30720,'Names':{'Pyrgos':{'name':'Pyrgos','position':[16800,12600]}}})}}},
   {'config':{'cfgworlds':{'rof_mok':world_fields({'__inherit':'altis','worldName':'rof_mok\\rof_mok\\rof_mok.wrp','mapSize':24576,'Names':{'Campbeltown':{'name':'Campbeltown','position':[14200,8300]}}})}}},
   {'config':{'cfgworlds':{'empty_custom':world_fields({'__inherit':'altis','worldName':'custom\\custom.wrp','mapSize':10240})}}},
  ]
  _,resolve_world=_build_world_table(ordered)
  mok_names=resolve_world('rof_mok').get('names',{})
  self.assertIn('campbeltown',mok_names)
  self.assertNotIn('pyrgos',mok_names)
  self.assertEqual(resolve_world('empty_custom').get('names',{}),{})
 def test_cfgvehicles_reversed_inheritance_separates_vehicles_from_fortifications(self):
  ordered=[
   {'config':{'cfgvehicles':{
    'all':vehicle_fields({'reversed':1}),
    'allvehicles':vehicle_fields({'__inherit':'all'}),
    'static':vehicle_fields({'__inherit':'all','reversed':0}),
    'wog_btr80':vehicle_fields({'__inherit':'allvehicles','model':'rhs_btr80.p3d'}),
    'land_bagfence_long_f':vehicle_fields({'__inherit':'static','model':'bagfence_long_f.p3d'}),
   }}}
  ]
  _,resolve=_build_class_table(ordered,'cfgvehicles')
  self.assertEqual(resolve('wog_btr80')['reversed'],1)
  self.assertEqual(resolve('land_bagfence_long_f')['reversed'],0)
if __name__=='__main__':unittest.main()
