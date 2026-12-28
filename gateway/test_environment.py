import io, unittest
from xml.sax.saxutils import escape
from PIL import Image
from environment import environment_snapshot, parse_llsd
from assets import parse_caps, texture_png

def llsd(value):
    if isinstance(value,dict): return '<map>'+''.join('<key>'+escape(k)+'</key>'+llsd(v) for k,v in value.items())+'</map>'
    if isinstance(value,list): return '<array>'+''.join(llsd(v) for v in value)+'</array>'
    if isinstance(value,(int,float)): return '<real>'+str(value)+'</real>'
    return '<string>'+escape(value)+'</string>'

def packet(value): return ('<llsd>'+llsd(value)+'</llsd>').encode()

class EnvironmentTests(unittest.TestCase):
    def test_eep_snapshot(self):
        day={'frames':{'water':{'type':'water','water_fog_color':[.1,.2,.3]},'dawn':{'type':'sky','blue_horizon':[.4,.5,.6],'sun_rotation':[0,0,0,1]},'noon':{'type':'sky','blue_horizon':[.6,.7,.8],'blue_density':[.2,.3,.4]}},
             'tracks':[[{'key_keyframe':0,'key_name':'water'}],[{'key_keyframe':0,'key_name':'dawn'},{'key_keyframe':.5,'key_name':'noon'}]]}
        env={'environment':{'day_cycle':day,'day_length':100,'day_offset':0}}
        result=environment_snapshot(packet(env),now=0)
        self.assertEqual(result['horizon'],[.4,.5,.6]);self.assertEqual(result['water'],[.1,.2,.3]);self.assertEqual(result['sun'],[1,0,0])
        self.assertEqual(environment_snapshot(packet(env),now=50)['density'],[.2,.3,.4])
        self.assertIsNone(environment_snapshot(packet({'environment':{}})))
    def test_legacy_and_limits(self):
        self.assertEqual(environment_snapshot(packet([{},[],{'sky':{'blue_density':[.2,.3,.4]}},{'waterFogColor':[.2,.4,.6]}]))['water'],[.2,.4,.6])
        with self.assertRaises(ValueError):parse_llsd(b'<!DOCTYPE x><llsd><map/></llsd>')
        with self.assertRaises(ValueError):parse_llsd(b'x'*(1024*1024+1))
        self.assertIn('ExtEnvironment',parse_caps(packet({'ExtEnvironment':'https://example.test/env'})))
    def test_sculpt_rgb_is_not_alpha_premultiplied(self):
        raw=io.BytesIO();Image.new('RGBA',(8,8),(80,140,200,0)).save(raw,format='PNG')
        with Image.open(io.BytesIO(texture_png(raw.getvalue(),sculpt=True))) as image:
            self.assertEqual(image.mode,'RGB');self.assertEqual(image.getpixel((0,0)),(80,140,200))
        with Image.open(io.BytesIO(texture_png(raw.getvalue()))) as image: self.assertEqual(image.getpixel((0,0))[3],0)

class AssetFallbackTests(unittest.TestCase):
    def test_alternate_caps_once(self):
        from assets import Assets
        from types import SimpleNamespace
        from unittest.mock import patch
        from urllib.error import HTTPError
        raw=io.BytesIO();Image.new('RGBA',(8,8),(80,140,200,255)).save(raw,format='PNG')
        conf=SimpleNamespace(asset_cache=None,login_uri='https://example.test')
        a=Assets(conf,None);a.ready=True;a.caps={'GetTexture':'https://example.test/texture','ViewerAsset':'https://example.test/asset'}
        denied=HTTPError('https://example.test/texture',404,'missing',None,None)
        with patch('assets.bounded_asset_get',side_effect=[denied,raw.getvalue()]) as get:
            self.assertTrue(a.get('texture','1'*32));self.assertEqual(get.call_count,2);self.assertIn('/asset?',get.call_args.args[1])
        self.assertEqual(a.metrics()['fallbackRecovered'],1)
        with patch('assets.bounded_asset_get',side_effect=HTTPError('https://example.test/texture',403,'denied',None,None)) as get:
            with self.assertRaises(Exception):a.get('texture','2'*32)
            self.assertEqual(get.call_count,1)
