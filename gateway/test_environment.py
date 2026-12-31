import unittest, xml.etree.ElementTree as ET
from environment import environment_snapshot, parse_settings_notation

def llsd(value):
    def item(v):
        if isinstance(v,dict):
            e=ET.Element('map')
            for k,val in v.items(): ET.SubElement(e,'key').text=k; e.append(item(val))
        elif isinstance(v,list):
            e=ET.Element('array')
            for val in v:e.append(item(val))
        elif isinstance(v,bool):
            e=ET.Element('boolean');e.text='true' if v else 'false'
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
    def test_nested_eep_haze(self):
        uid='12345678-1234-1234-1234-123456789abc'
        sky={'type':'sky','blue_horizon':[1,1,1],'legacy_haze':{'blue_horizon':[.2,.3,.4],'blue_density':[.1,.2,.6],'haze_density':.7,'density_multiplier':.0001,'distance_multiplier':.8,'private':'not copied'},'cloud_pos_density1':[1,.5,.9],'cloud_pos_density2':[.3,.7,.2],'max_y':1605,'sun_id':uid,'moon_id':uid,'glow':[5,.001,-.48]}
        out=environment_snapshot(llsd({'environment':{'day_cycle':{'frames':{'s':sky},'tracks':[[],[{'key_keyframe':0,'key_name':'s'}]]}}}))
        self.assertEqual(out['horizon'],[.2,.3,.4]);self.assertEqual(out['density'],[.1,.2,.6]);self.assertEqual(out['haze_density'],.7);self.assertEqual(out['distance_multiplier'],.8)
        self.assertEqual(out['cloud_density'],[1,.5,.9]);self.assertEqual(out['sun_id'],uid.replace('-',''));self.assertNotIn('private',out)
    def test_legacy_controls(self):
        sky={'haze_density':[.8,0,0,0],'haze_horizon':[1.5,0,0,0],
             'density_multiplier':[.25,0,0,0],'distance_multiplier':[25,0,0,0],
             'cloud_scroll_rate':[12.5,9],'enable_cloud_scroll':[True,False],
             'cloud_shadow':[.65,0,0,0],'cloud_scale':[.9,0,0,0],
             'max_y':[1605,0,0,0],'gamma':[1.2,0,0,0],'star_brightness':.8}
        out=environment_snapshot(llsd([{},[],{'sky':sky},{}]))
        self.assertEqual(out['cloud_scroll'],[2.5,0])
        self.assertEqual(out['haze_horizon'],1.5)
        self.assertEqual(out['haze_density'],.8)
        self.assertEqual(out['density_multiplier'],.25)
        self.assertEqual(out['distance_multiplier'],25)
        self.assertEqual(out['cloud_shadow'],.65)
        self.assertEqual(out['cloud_scale'],.9)
        self.assertEqual(out['max_y'],1605)
        self.assertEqual(out['gamma'],1.2)
        self.assertEqual(out['star_brightness'],200)
    def test_eep_nested_ambient(self):
        sky={'type':'sky','ambient':[.1,.2,.3],'legacy_haze':{'ambient':[.8,.7,.6]},
             'cloud_scroll_rate':[12.5,9],'star_brightness':.8}
        out=environment_snapshot(llsd({'environment':{'day_cycle':{'frames':{'s':sky},'tracks':[[],[{'key_keyframe':0,'key_name':'s'}]]}}}))
        self.assertEqual(out['ambient'],[.8,.7,.6])
        self.assertEqual(out['cloud_scroll'],[12.5,9])
        self.assertEqual(out['star_brightness'],.8)
    def test_empty_invalid(self):
        self.assertIsNone(environment_snapshot(llsd({'environment':{'day_cycle':{'frames':{},'tracks':[]}}})))
        with self.assertRaises(ValueError):environment_snapshot(b'<!DOCTYPE llsd><llsd/>')



    def test_authentic_default_settings_notation(self):
        fixture=b"<? llsd/notation ?>\n{'type':'daycycle','frames':{'sky':{'type':'sky','moon_scale':r20,'moon_brightness':r0.5,'moon_id':u12345678-1234-1234-1234-123456789abc,'sun_rotation':[r0,r0,r0,r1]},'water':{'type':'water','water_fog_density':r4}},'tracks':[[{'key_keyframe':r0,'key_name':'water'}],[{'key_keyframe':r0,'key_name':'sky'}]]}"
        out=environment_snapshot(fixture,now=0,default_asset=True)
        self.assertEqual(out['source'],'OpenSim default day cycle')
        self.assertEqual(out['moon_scale'],20)
        self.assertEqual(out['moon_id'],'12345678123412341234123456789abc')
        self.assertEqual(out['cycle']['length'],14400)
        with self.assertRaises(ValueError):parse_settings_notation(b"<? llsd/notation ?> "+b"["*21+b"r0"+b"]"*21)
        with self.assertRaises(ValueError):parse_settings_notation(b"<? llsd/notation ?> {'a':r0,'a':r1}")
        with self.assertRaises(ValueError):parse_settings_notation(b"<? llsd/notation ?> r1 trailing")
