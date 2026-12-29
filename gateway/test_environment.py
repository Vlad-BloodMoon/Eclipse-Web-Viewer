import unittest, xml.etree.ElementTree as ET
from environment import environment_snapshot

def llsd(value):
    def item(v):
        if isinstance(v,dict):
            e=ET.Element('map')
            for k,val in v.items(): ET.SubElement(e,'key').text=k; e.append(item(val))
        elif isinstance(v,list):
            e=ET.Element('array')
            for val in v:e.append(item(val))
        else:
            e=ET.Element('real' if isinstance(v,(float,int)) else 'string');e.text=str(v)
        return e
    root=ET.Element('llsd');root.append(item(value));return ET.tostring(root)

class EnvironmentTests(unittest.TestCase):
    def test_cycle(self):
        uid='12345678-1234-1234-1234-123456789abc'
        frames={'a':{'type':'sky','ambient':[.1,.2,.3],'sun_rotation':[0,0,0,2],'cloud_id':uid,'private':'not copied'},
                'b':{'type':'sky','ambient':[.7,.8,.9],'cloud_id':'http://invalid.local'},
                'w':{'type':'water','water_fog_color':[0,.2,.3],'wave1_direction':[1,-1],'normal_map':uid}}
        def k(t,n):return {'key_keyframe':t,'key_name':n}
        payload={'environment':{'day_length':100,'day_offset':10,'track_altitudes':[3000,1000,2000],
             'day_cycle':{'frames':frames,'tracks':[[k(0,'w')],[k(.75,'b'),k(.25,'a')],[],[k(0,'b')],[k(0,'w')]]}}}
        out=environment_snapshot(llsd(payload),now=15)
        c=out['cycle'];self.assertEqual(c['phase'],.25);self.assertEqual(c['altitudes'],[1000,2000,3000])
        self.assertEqual(c['tracks'][1][0][1]['sun_rotation'],[0,0,0,1])
        self.assertNotIn('private',c['tracks'][1][0][1]);self.assertNotIn('cloud_id',c['tracks'][1][1][1])
        self.assertEqual(c['tracks'][0][0][1]['wave1'],[1,-1]);self.assertEqual(c['tracks'][4],[])
        self.assertEqual(out['sun'],[1,0,0])
    def test_legacy(self):
        out=environment_snapshot(llsd([{},[],{'sky':{'sun_angle':0,'east_angle':0,'ambient':[.2,.3,.4]}},{'waterFogColor':[.1,.2,.3],'wave1Dir':[1,2]}]))
        self.assertEqual(out['wave1'],[1,2]);self.assertEqual(out['sun'],[1,0,0])
    def test_empty_invalid(self):
        self.assertIsNone(environment_snapshot(llsd({'environment':{'day_cycle':{'frames':{},'tracks':[]}}})))
        with self.assertRaises(ValueError):environment_snapshot(b'<!DOCTYPE llsd><llsd/>')
