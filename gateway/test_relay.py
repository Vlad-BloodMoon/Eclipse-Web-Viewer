import http.client,json,os,pathlib,tempfile,threading,unittest,uuid,types,io
from unittest.mock import patch
import gateway,assets
from relay import Admission
from PIL import Image

class DummySession:
    def __init__(self,info):
        self.key=uuid.uuid4().hex+uuid.uuid4().hex[:11];self.agent=uuid.uuid4()
        self.width=self.height=256;self.closed=False;self.stop=threading.Event()
        self.poll_slot=threading.Lock()
        self.assets=types.SimpleNamespace(disk_hits=0,metrics=lambda:{},config=types.SimpleNamespace(raw_textures=True),get=lambda k,i,region=None:info.encode())
        self.info=info
    def start(self):pass
    def poll(self,wait=0):return {'events':[{'type':'mock','name':self.info}],'closed':self.closed}

class RelayTests(unittest.TestCase):
    def config(self,limit=2):
        with patch.dict(os.environ,{'ECLIPSE_RELAY_KEY':'test-only-secret-'+'a'*32}):
            return gateway.parse_config(['--login-uri','http://127.0.0.1:8002/','--sim-ip','127.0.0.1','--public-origin','https://viewer.example','--max-sessions',str(limit),'--port','0'])
    def test_https_isolation_and_admission(self):
        cfg=self.config()
        self.assertIsNone(cfg.asset_cache);self.assertTrue(cfg.raw_textures)
        with tempfile.TemporaryDirectory() as d:
            server=gateway.Gateway(cfg,pathlib.Path(d));thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            def call(path,method='GET',data=None,token=None,**override):
                c=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=4)
                headers={'Host':'viewer.example','Origin':'https://viewer.example','X-Eclipse-Relay-Key':cfg.relay_key,'X-Forwarded-Proto':'https','X-Eclipse-Client-IP':'192.0.2.1','Content-Type':'application/json'}
                if token:headers['Authorization']='Bearer '+token
                headers.update(override);c.request(method,path,json.dumps(data) if data is not None else None,headers)
                r=c.getresponse();body=r.read();c.close()
                return r.status,body
            def login(name):return call('/api/login','POST',{'first':name,'last':'Mock','password':'test'})
            try:
                self.assertEqual(call('/api/config',**{'X-Eclipse-Relay-Key':'wrong'})[0],403)
                self.assertEqual(call('/api/config',**{'X-Forwarded-Proto':'http'})[0],403)
                self.assertEqual(call('/api/config',**{'Origin':'https://bad.example'})[0],403)
                self.assertEqual(call('/api/config',**{'Host':'bad.example'})[0],403)
                self.assertEqual(call('/api/config',**{'Sec-Fetch-Site':'cross-site'})[0],403)
                status,body=call('/api/config');self.assertEqual(status,200);self.assertEqual(json.loads(body)['assetConcurrency'],10);self.assertEqual(call('/')[0],404)
                self.assertEqual(call('/api/events')[0],401)
                with patch('gateway.authenticate',side_effect=lambda c,d:d['first']),patch('gateway.Session',DummySession):
                    c,a=login('Alice');self.assertEqual(c,200);a=json.loads(a)['key']
                    c,b=login('Bob');self.assertEqual(c,200);b=json.loads(b)['key'];self.assertNotEqual(a,b)
                    self.assertEqual(login('Claire')[0],503)
                    self.assertEqual(json.loads(call('/api/events',token=a)[1])['events'][0]['name'],'Alice')
                    self.assertEqual(json.loads(call('/api/events',token=b)[1])['events'][0]['name'],'Bob')
                    self.assertEqual(call('/api/asset/texture/'+uuid.uuid4().hex,token=a),(200,b'Alice'))
                    self.assertEqual(call('/api/asset/texture/'+uuid.uuid4().hex,token=b),(200,b'Bob'))
                    self.assertEqual(call('/api/logout','POST',token=a,**{'Origin':'https://bad.example'})[0],403)
                    self.assertEqual(call('/api/logout','POST',token=a)[0],200)
                    self.assertTrue(server.admission.get(a).stop.is_set());self.assertFalse(server.admission.get(b).stop.is_set())
                    server.admission.get(a).closed=True
                    self.assertEqual(login('Claire')[0],200)
                    self.assertEqual(call('/api/events',token=a)[0],401)
            finally:server.shutdown();server.server_close();thread.join(timeout=2)
    def test_public_refuses_remote_http_and_missing_proxy_key(self):
        with patch.dict(os.environ,{'ECLIPSE_RELAY_KEY':'x'*40}):
            with self.assertRaises(SystemExit):gateway.parse_config(['--login-uri','http://grid.example:8002/','--sim-ip','127.0.0.1','--allow-http','--public-origin','https://viewer.example'])
        with patch.dict(os.environ,{'ECLIPSE_RELAY_KEY':''}):
            with self.assertRaises(SystemExit):gateway.parse_config(['--login-uri','http://127.0.0.1:8002/','--sim-ip','127.0.0.1','--public-origin','https://viewer.example'])
    def test_raw_image_and_global_budget(self):
        cfg=self.config();ident=uuid.uuid4();a=assets.Assets(cfg,'',uuid.uuid4());a.caps={'GetTexture':'http://127.0.0.1:8002/get'};a.ready=True
        b=io.BytesIO();Image.new('RGBA',(8,8),(10,100,200,30)).save(b,format='JPEG2000')
        data=b.getvalue()
        with patch('assets.texture_png',side_effect=AssertionError('Server must never decode public textures')),patch('assets.bounded_asset_get',return_value=data):
            self.assertEqual(a.get('texture',ident.hex),data)
            self.assertEqual(a.get('sculpt',ident.hex),data)
            self.assertEqual(a.get('data',ident.hex),data)
            self.assertFalse(a.cache);self.assertEqual(a.metrics()['decodeMs'],0)
            for _ in range(assets.RAW_CONCURRENT_ASSETS):self.assertTrue(a.slots.acquire(blocking=False))
            try:
                with self.assertRaises(assets.AssetBusy):a.get('texture',ident.hex)
            finally:
                for _ in range(assets.RAW_CONCURRENT_ASSETS):a.slots.release()
            for _ in range(cfg.max_asset_transfers):self.assertTrue(cfg.asset_slots.acquire(blocking=False))
            try:
                with self.assertRaises(assets.AssetBusy):a.get('texture',ident.hex)
            finally:
                for _ in range(cfg.max_asset_transfers):cfg.asset_slots.release()
    def test_admission_global_and_per_ip(self):
        t=[0];a=Admission(50,lambda:t[0])
        for i in range(6):
            key=(str(i),'test');self.assertEqual(a.admit('192.0.2.1',key),200);a.release(key)
        self.assertEqual(a.admit('192.0.2.1',('new','test')),429)
        t[0]=61;self.assertEqual(a.admit('192.0.2.1',('new','test')),200)


