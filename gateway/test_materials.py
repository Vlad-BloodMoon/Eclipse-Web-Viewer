import base64, types, unittest, uuid, zlib, struct
from unittest.mock import patch
from urllib.parse import urlsplit, parse_qs
from assets import Assets, AssetError, material_request, material_response, parse_caps, MAX_MATERIAL

class MaterialTests(unittest.TestCase):
    def setUp(self):
        self.id=uuid.UUID('11111111-2222-3333-4444-555555555555')
        self.config=types.SimpleNamespace(asset_cache=None)
        self.assets=Assets(self.config,'http://127.0.0.1:8000/seed')
        self.assets.ready=True
        self.assets.caps={'RenderMaterials':'http://127.0.0.1:8000/materials','ViewerAsset':'http://127.0.0.1:8000/asset?cap=abc'}
    def envelope(self,data):
        return b'<llsd><map><key>Zipped</key><binary encoding="base64">'+base64.b64encode(data)+b'</binary></map></llsd>'
    def test_request_format(self):
        import xml.etree.ElementTree as ET
        binary=zlib.decompress(base64.b64decode(ET.fromstring(material_request(self.id)).find('.//binary').text))
        self.assertEqual(binary,b'['+struct.pack('>i',1)+b'b'+struct.pack('>i',16)+self.id.bytes+b']')
    def test_legacy_readonly_cap_and_cache(self):
        compressed=zlib.compress(b'[\x00\x00\x00\x00]')
        with patch('assets.bounded_asset_get',return_value=self.envelope(compressed)) as get:
            self.assertEqual(self.assets.get('legacy',self.id.hex),compressed)
            self.assertEqual(self.assets.get('legacy',self.id.hex),compressed)
            get.assert_called_once()
            self.assertEqual(get.call_args.args,(self.config,self.assets.caps['RenderMaterials']))
            args=dict(get.call_args.kwargs);self.assertGreater(args['deadline'],0);self.assertLessEqual(args.pop('deadline'),12)
            self.assertEqual(args,{'limit':MAX_MATERIAL,'body':material_request(self.id)})
    def test_material_on_viewer_asset(self):
        with patch('assets.bounded_asset_get',return_value=b'asset') as get:
            self.assertEqual(self.assets.get('pbr',self.id.hex),b'asset')
            _,url=get.call_args.args
            self.assertEqual(parse_qs(urlsplit(url).query),{'cap':['abc'],'material_id':[str(self.id)]})
            args=dict(get.call_args.kwargs);self.assertGreater(args['deadline'],0);self.assertLessEqual(args.pop('deadline'),12)
            self.assertEqual(args,{'limit':MAX_MATERIAL})
    def test_no_fallback_to_ungranted_caps(self):
        self.assets.caps.pop('RenderMaterials')
        with patch('assets.bounded_asset_get') as get:
            with self.assertRaises(AssetError): self.assets.get('legacy',self.id.hex)
            get.assert_not_called()
    def test_reject_invalid_xml_and_encoding(self):
        for raw in (b'<!DOCTYPE llsd><llsd/>',b'<llsd><map><key>Wrong</key><binary>YWJj</binary></map></llsd>',b'<llsd><map><key>Zipped</key><binary>@@</binary></map></llsd>',b'x'*(MAX_MATERIAL+1)):
            with self.assertRaises(AssetError): material_response(raw)
    def test_negotiate_only_named_cap(self):
        data=b'<llsd><map><key>RenderMaterials</key><uri>http://127.0.0.1:8000/materials</uri><key>Other</key><uri>http://example.org/</uri></map></llsd>'
        self.assertEqual(parse_caps(data),{'RenderMaterials':'http://127.0.0.1:8000/materials'})


    def test_numeric_texture_channels_preserved_at_zero_alpha(self):
        import io
        from PIL import Image
        from assets import texture_png
        raw=io.BytesIO()
        Image.new('RGBA',(2048,2),(220,80,40,0)).save(raw,format='PNG')
        out=Image.open(io.BytesIO(texture_png(raw.getvalue(),data_map=True)))
        self.assertEqual(out.size,(1024,1))
        self.assertEqual(out.getpixel((0,0)),(220,80,40,0))

