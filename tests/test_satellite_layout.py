import sys, unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'companion'))
from satellite_layout import native_layout

class SatelliteLayoutTests(unittest.TestCase):
    def test_split_folders_reused_ocean_and_north_origin(self):
        # A 2x2 world. Two materials deliberately reuse the same PAA; no
        # inference from texture numbering or directory count is possible.
        index={r'a3\map_test\test.wrp':{},r'a3\map_other\data\layers\s_000_000_lco.paa':{}}
        for i in range(3): index[fr'a3\map_test\data\layers\part{i}\s_000_000_lco.paa']={'id':i}
        for y in range(2):
            for x in range(2):
                i=min(2,y*2+x)
                key=fr'a3\map_test\data\layers\part{i}\p_{x:03}_{y:03}.rvmat'
                index[key]={'raw':('class Stage0 { texture="a3\\map_test\\data\\layers\\part'+str(i)+'\\s_000_000_lco.paa"; }; class TexGen3 { class uvTransform { aside[]={0.01,0,0}; pos[]={'+str((10-x*80)/100)+','+str((170-y*80)/100)+',0}; }; };').encode()}
        with patch('satellite_layout.read',side_effect=lambda e:e['raw']):
            layout=native_layout(index,{'wrp':r'a3\map_test\test.wrp','worldSize':160})
        self.assertEqual(len(layout['placements']),4)
        self.assertEqual(len(layout['tiles']),3)
        self.assertEqual(sorted(tuple(round(v,5) for v in p['dest']) for p in layout['placements']),
                         [(0,0,.5,.5),(0,.5,.5,1),(.5,0,1,.5),(.5,.5,1,1)])
        for p in layout['placements']:
            self.assertEqual([round(v,5) for v in p['src']],[.1,.1,.9,.9])
        self.assertTrue(all('map_other' not in k for k in layout['tiles']))

    def test_missing_layout_does_not_stretch_an_unrelated_map(self):
        with patch('satellite_layout.entries',return_value={}):
            layout=native_layout({r'a3\map_altis\s_001_001_lco.paa':{'archive':'x'}},
                                 {'wrp':r'a3\map_stratis\stratis.wrp','worldSize':8192})
        self.assertIsNone(layout)

if __name__=='__main__':unittest.main()
