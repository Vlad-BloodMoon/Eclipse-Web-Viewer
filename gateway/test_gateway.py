import base64, hashlib, http.server, io, urllib.parse, http.client, json, pathlib, socket, struct, tempfile, threading, time, unittest, uuid
from xmlrpc.server import SimpleXMLRPCServer
import lludp as udp
import gateway
from PIL import Image
from assets import parse_caps, checked_url, AssetError, DiskCache, Assets

def patch_fixture():
    bits=[]
    def put(v,n):
        for byte in range((n+7)//8):
            k=min(n-byte*8,8)
            bits.extend((v>>(byte*8+bit))&1 for bit in reversed(range(k)))
    put(264,16);put(16,8);put(76,8)
    put(0x11,8);put(struct.unpack('<I',struct.pack('<f',25.))[0],32);put(0,16);put(0,10)
    put(2,2);put(97,8)
    data=bytearray((len(bits)+7)//8)
    for i,b in enumerate(bits):data[i//8]|=b<<(7-i%8)
    return bytes(data)

class Tests(unittest.TestCase):
    def test_grid_info_metadata(self):
        raw=b'<gridinfo><gridname>Example Grid</gridname><gridnick>example</gridnick><welcome>https://example.test/welcome?a=1&amp;b=2</welcome><register>http://example.test/signup</register><password>https://user@example.test/password</password><help>javascript:alert(1)</help><login>https://other.example.test/</login></gridinfo>'
        self.assertEqual(gateway.parse_grid_info(raw),{'gridname':'Example Grid','gridnick':'example','welcome':'https://example.test/welcome?a=1&b=2'})
        self.assertEqual(gateway.grid_info_url('http://127.0.0.1:8002/'), 'http://127.0.0.1:8002/get_grid_info')
        for invalid in (b'<gridinfo><!DOCTYPE a></gridinfo>',b'<!DOCTYPE gridinfo [<!ENTITY x "x">]><gridinfo/>',b'<wrong/>',b'x'*(gateway.GRID_INFO_LIMIT+1)):
            with self.assertRaises((ValueError,gateway.ET.ParseError)): gateway.parse_grid_info(invalid)
    def test_grid_info_cache(self):
        from unittest.mock import patch
        cache=gateway.GridInfoCache('http://127.0.0.1:8002/')
        with patch('gateway.fetch_grid_info',return_value={'gridname':'Example'}) as fetch:
            self.assertEqual(cache.get(),{'gridname':'Example'})
            self.assertEqual(cache.get(),{'gridname':'Example'})
            fetch.assert_called_once_with('http://127.0.0.1:8002/')
        cache.expires=0
        with patch('gateway.fetch_grid_info',side_effect=TimeoutError()):
            self.assertEqual(cache.get(),{'gridname':'Example'})

    def test_local_asset_cache(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as folder:
            a=DiskCache(folder,'grid-a|avatar-a')
            b=DiskCache(folder,'grid-a|avatar-b')
            ident=uuid.uuid4().hex; other=uuid.uuid4().hex
            a.put('mesh',ident,b'12345')
            self.assertEqual(DiskCache(folder,'grid-a|avatar-a').get('mesh',ident),b'12345')
            self.assertIsNone(b.get('mesh',ident))
            with patch('assets.DISK_LIMIT',6):
                a.put('texture',other,b'67890')
                self.assertEqual(a.get('texture',other),b'67890')
                self.assertIsNone(a.get('mesh',ident))
    def test_local_asset_response_aborted(self):
        from unittest.mock import Mock
        handler=Mock()
        handler.trusted.return_value=True
        handler.path='/api/asset/texture/'+uuid.uuid4().hex
        handler.authorized.return_value.closed=False
        handler.authorized.return_value.assets.get.return_value=b'fixture'
        handler.wfile.write.side_effect=ConnectionAbortedError(10053,'browser canceled')
        gateway.Handler.do_GET(handler)
        handler.reply.assert_not_called()
        handler.send_response.assert_called_once_with(200)
        # A connection abort while fetching the remote asset is still an error,
        # not mistaken for cancellation of the local outgoing response.
        handler.authorized.return_value.assets.get.side_effect=ConnectionAbortedError(10053,'remote canceled')
        gateway.Handler.do_GET(handler)
        handler.reply.assert_called_once_with(502,{'error':'Asset fetch failed.'})
    def test_stalled_asset_deadline(self):
        from assets import bounded_asset_get, AssetTimeout
        release=threading.Event()
        class Slow(http.server.BaseHTTPRequestHandler):
            def log_message(self,*args): pass
            def do_GET(self):
                self.send_response(200);self.send_header('Content-Length','100');self.end_headers()
                # Block much longer than the asserted client deadline so
                # normal scheduling jitter cannot make the test flaky.
                release.wait(5)
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Slow)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        url='http://127.0.0.1:'+str(server.server_port)
        cfg=gateway.parse_config(['--login-uri',url,'--sim-ip','127.0.0.1','--caps-origin',url,'--no-asset-cache'])
        try:
            start=time.monotonic()
            with self.assertRaises(AssetTimeout): bounded_asset_get(cfg,url+'/asset',deadline=.3)
            self.assertLess(time.monotonic()-start,2.0)
        finally: release.set();server.shutdown();server.server_close()
    def test_texture_alpha_preserved(self):
        from assets import texture_png, texture_alpha, warm_texture_decoder
        warm_texture_decoder()
        for opacity,expected in [(255,'opaque'),(128,'possible'),(0,'possible')]:
            raw=io.BytesIO();Image.new('RGBA',(8,8),(20,40,60,opacity)).save(raw,format='PNG')
            result=texture_png(raw.getvalue())
            self.assertEqual(texture_alpha(result),expected)
            self.assertEqual(Image.open(io.BytesIO(result)).convert('RGBA').getpixel((0,0)),(20,40,60,opacity))
    def test_packet_roundtrip_and_bounds(self):
        packet=udp.frame(udp.HANDSHAKE,b'\0'*1024,44,True,True)
        flags,seq,msg,body,acks=udp.parse(packet)
        self.assertEqual((flags,seq,msg,body,acks),(udp.ZERO|udp.RELIABLE,44,udp.HANDSHAKE,b'\0'*1024,[]))
        tail=bytes([packet[0]|udp.ACK])+packet[1:]+struct.pack('>II',5,9)+b'\x02'
        self.assertEqual(udp.parse(tail)[-1],[5,9])
        self.assertEqual(udp.ack_ids(b'\x02'+struct.pack('<II',5,9)),[5,9])
        for bad in [b'',b'\x80'+b'\0'*6,bytes([udp.ACK])+b'\0'*5+b'\xff',b'\x80'+b'\0'*5+b'\0'*600]:
            with self.assertRaises(ValueError):udp.parse(bad)

    def test_movement_packet(self):
        agent,session=uuid.uuid4(),uuid.uuid4()
        body=udp.agent_update(agent,session,(10.,20.,30.),5,1.0)
        self.assertEqual(body[:32],agent.bytes+session.bytes)
        self.assertEqual(struct.unpack_from('<I',body,len(body)-5)[0],5)
        self.assertAlmostEqual(struct.unpack_from('<f',body,40)[0],__import__('math').sin(.5),places=6)

    def test_throttle_and_camera(self):
        agent,session=uuid.uuid4(),uuid.uuid4()
        raw=udp.agent_throttle(23,agent,session)
        self.assertEqual(raw[:36],udp.agent_movement(23,agent,session))
        flags,size,*rates=struct.unpack_from('<IB7f',raw,36)
        self.assertEqual(size,28);self.assertAlmostEqual(sum(rates),1500000)
        self.assertAlmostEqual(rates[4],975000)
        view=((80.,90.,25.),(0.,1.,0.),96.)
        body=udp.agent_update(agent,session,(10.,20.,30.),0,0.,view)
        data=struct.unpack_from('<6fB12ffIB',body,32)
        self.assertEqual(data[7:10],view[0])
        self.assertEqual(data[10:13],view[1])
        self.assertEqual(data[13:16],(-1.,0.,0.))
        self.assertEqual(data[19],96.)
    def test_region_terrain_texture_fields(self):
        ids=[uuid.uuid4() for _ in range(4)]
        body=b'\0'*6+b'X'+b'\0'*(17+4+4+16+64)+b''.join(i.bytes for i in ids)+struct.pack('<8f',0,1,2,3,10,11,12,13)
        t=udp.region_terrain(body,7)
        self.assertEqual(t['textures'],[i.hex for i in ids]);self.assertEqual(t['start'],[0.,1.,2.,3.]);self.assertEqual(t['range'],[10.,11.,12.,13.])

    def test_world_messages(self):
        agent,session=uuid.uuid4(),uuid.uuid4()
        self.assertEqual(udp.cached_ids(b'\0'*10+b'\x01'+struct.pack('<III',7,2,0)),[7])
        self.assertEqual(udp.request_objects(agent,session,[7]),agent.bytes+session.bytes+b'\x01\0'+struct.pack('<I',7))
        name=b'Resident\0'; message=b'Hello\0'
        payload=bytes([len(name)])+name+agent.bytes+agent.bytes+bytes([1,1,1])+b'\0'*12+struct.pack('<H',len(message))+message
        self.assertEqual(udp.chat_message(payload),{'name':'Resident','message':'Hello'})
        self.assertEqual(udp.send_chat(agent,session,'Hello'),agent.bytes+session.bytes+struct.pack('<H',6)+message+struct.pack('<Bi',1,0))
        self.assertIsNone(udp.chat_message(payload[:-1]))

    def test_real_http_xmlrpc_udp_and_logout(self):
        agent,session=uuid.uuid4(),uuid.uuid4()
        sim=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);sim.bind(('127.0.0.1',0));sim.settimeout(.2)
        simport=sim.getsockname()[1];neighbor=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);neighbor.bind(('127.0.0.1',0));neighbor.settimeout(.2);neighbor_port=neighbor.getsockname()[1];child_seen=set();child_seeded=threading.Event();seeded=threading.Event(); asset_id=uuid.uuid4(); child_asset=uuid.uuid4(); denied_asset=uuid.uuid4(); route_hits=[]; seen=set();control_updates=[];run_updates=[];stop=threading.Event();errors=[]
        # Separate HTTP server models OpenSimulator CAPS; scene updates
        # are withheld until the seed request arrives, as in recent OpenSim.
        image=io.BytesIO(); Image.new('RGB',(16,16),(220,190,130)).save(image,format='JPEG2000')
        texture=image.getvalue()
        class CapsHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self,*a): pass
            def output(self,data,content='application/octet-stream'):
                self.send_response(200);self.send_header('Content-Type',content);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
            def do_POST(self):
                raw=self.rfile.read(int(self.headers['Content-Length']))
                if self.path=='/eq':
                    if b'<undef' in raw:
                        from test_event_queue import response
                        base='http://127.0.0.1:'+str(self.server.server_port)
                        events=[{'message':'EnableSimulator','body':{'SimulatorInfo':[{'Handle':((1024<<32)|2048).to_bytes(8,'big'),'IP':b'\x7f\x00\x00\x01','Port':neighbor_port,'RegionSizeX':512,'RegionSizeY':256}]}},
                                {'message':'EstablishAgentCommunication','body':{'agent-id':str(agent),'sim-ip-and-port':'127.0.0.1:'+str(neighbor_port),'seed-capability':base+'/child-secret'}}]
                        self.output(response(1,*events),'application/llsd+xml')
                    else:
                        self.send_response(502);self.send_header('Content-Length','0');self.end_headers()
                    return
                if self.path=='/child-secret':
                    child_seeded.set()
                    base='http://127.0.0.1:'+str(self.server.server_port)
                    self.output(('<llsd><map><key>GetMesh2</key><uri>'+base+'/child-mesh</uri></map></llsd>').encode(),'application/llsd+xml')
                    return
                if self.path!='/seed' or b'GetTexture' not in raw or b'GetMesh2' not in raw or b'EventQueueGet' not in raw:
                    self.send_error(400);return
                base='http://127.0.0.1:'+str(self.server.server_port)
                self.output(('<llsd><map><key>GetTexture</key><uri>'+base+'/texture</uri><key>GetMesh2</key><uri>'+base+'/mesh</uri><key>EventQueueGet</key><uri>'+base+'/eq</uri></map></llsd>').encode(),'application/llsd+xml')
                seeded.set()
            def do_GET(self):
                u=urllib.parse.urlsplit(self.path)
                q=urllib.parse.parse_qs(u.query)
                route_hits.append((u.path,q))
                if u.path=='/child-mesh' and q.get('mesh_id')==[str(child_asset)]:self.output(b'child mesh fixture')
                elif u.path=='/child-mesh' and q.get('mesh_id')==[str(denied_asset)]:self.send_error(403)
                elif u.path=='/texture' and q.get('texture_id')==[str(asset_id)]: self.output(texture)
                elif u.path=='/mesh' and q.get('mesh_id')==[str(asset_id)]: self.output(b'mesh fixture')
                else:self.send_error(404)
        caps=http.server.ThreadingHTTPServer(('127.0.0.1',0),CapsHandler)
        ct=threading.Thread(target=caps.serve_forever,daemon=True);ct.start()
        caporigin='http://127.0.0.1:'+str(caps.server_port)
        def mock_sim():
            seq=100
            def send(addr,msg,body,reliable=False,zero=False):
                nonlocal seq
                seq+=1;sim.sendto(udp.frame(msg,body,seq,reliable,zero),addr)
            try:
                while not stop.is_set():
                    try: data,addr=sim.recvfrom(8192)
                    except socket.timeout: continue
                    flags,s,msg,body,_=udp.parse(data)
                    seen.add(msg)
                    if flags&udp.RELIABLE:send(addr,udp.PACKET_ACK,b'\x01'+struct.pack('<I',s))
                    if msg==udp.USE_CIRCUIT:
                        assert body==struct.pack('<I',123)+session.bytes+agent.bytes
                        name=b'Mock Region\0'
                        handshake=struct.pack('<IBB',0,13,len(name))+name+uuid.uuid4().bytes+b'\0'+struct.pack('<f',20.)
                        send(addr,udp.HANDSHAKE,handshake,True,True)
                    elif msg==udp.MOVEMENT:
                        assert body==agent.bytes+session.bytes+struct.pack('<I',123)
                        send(addr,udp.MOVEMENT_COMPLETE,agent.bytes+session.bytes+struct.pack('<3f',128.,128.,25.),True)
                    elif msg==udp.HANDSHAKE_REPLY:
                        assert struct.unpack_from('<I',body,32)[0]==2
                        assert seeded.wait(3),'No seed negotiation; no initial scene'
                        fixture=patch_fixture()
                        send(addr,udp.LAYER_DATA,bytes([76])+struct.pack('<H',len(fixture))+fixture,True)
                        send(addr,('high',12),b'world fixture',True)
                        name=b'Mock Region\0'
                        handshake=struct.pack('<IBB',0,13,len(name))+name+uuid.uuid4().bytes+b'\0'+struct.pack('<f',18.)
                        send(addr,udp.HANDSHAKE,handshake,True,True)
                        send(addr,udp.OBJECT_CACHED,b'\x00'*10+b'\x01'+struct.pack('<III',7,2,0),True)
                    elif msg==udp.AGENT_UPDATE:
                        control_updates.append(struct.unpack_from('<I',body,len(body)-5)[0])
                    elif msg==udp.SET_ALWAYS_RUN:
                        self.assertEqual(body[:32],agent.bytes+session.bytes);run_updates.append(body[32])
                    elif msg==udp.REQUEST_OBJECTS:
                        assert body==udp.request_objects(agent,session,[7])
                    elif msg==udp.CHAT_FROM_VIEWER:
                        assert body==udp.send_chat(agent,session,'Hello')
                    elif msg==udp.LOGOUT:
                        assert body==agent.bytes+session.bytes
                        return
            except Exception as e:errors.append(str(e))
        thread=threading.Thread(target=mock_sim,daemon=True);thread.start()
        def mock_neighbor():
            seq=100
            def send(addr,msg,body,reliable=False):
                nonlocal seq
                seq+=1;neighbor.sendto(udp.frame(msg,body,seq,reliable),addr)
            try:
                while not stop.is_set():
                    try: data,addr=neighbor.recvfrom(65535)
                    except socket.timeout:continue
                    flags,s,msg,body,_=udp.parse(data)
                    child_seen.add(msg)
                    if flags&udp.RELIABLE:send(addr,udp.PACKET_ACK,b'\x01'+struct.pack('<I',s))
                    if msg==udp.USE_CIRCUIT:
                        assert body==struct.pack('<I',123)+session.bytes+agent.bytes
                        name=b'Neighbor Region\0'
                        handshake=struct.pack('<IBB',0,13,len(name))+name+uuid.uuid4().bytes+b'\0'+struct.pack('<f',22.)
                        send(addr,udp.HANDSHAKE,handshake,True)
                    elif msg==udp.HANDSHAKE_REPLY:
                        assert child_seeded.wait(3),'No neighbor seed negotiation'
                        fixture=patch_fixture()
                        send(addr,udp.LAYER_DATA,bytes([76])+struct.pack('<H',len(fixture))+fixture,True)
                        send(addr,('high',12),b'neighbor fixture',True)
                        name=b'Neighbor Region\0'
                        handshake=struct.pack('<IBB',0,13,len(name))+name+uuid.uuid4().bytes+b'\0'+struct.pack('<f',31.)
                        send(addr,udp.HANDSHAKE,handshake,True)
                        # Must not update root avatar position.
                        send(addr,udp.MOVEMENT_COMPLETE,agent.bytes+session.bytes+struct.pack('<3f',999.,999.,999.),True)
                    elif msg==udp.AGENT_UPDATE:
                        assert struct.unpack_from('<I',body,len(body)-5)[0]==0
                    elif msg in (udp.MOVEMENT,udp.LOGOUT):
                        raise AssertionError('Root-only packet to neighbor')
            except Exception as e:errors.append(str(e))
        child_thread=threading.Thread(target=mock_neighbor,daemon=True);child_thread.start()
        login=SimpleXMLRPCServer(('127.0.0.1',0),logRequests=False)
        def handle(params):
            assert params['first']=='Test' and params['last']=='Resident'
            assert params['start']=='uri:Mock Region&128&128&25'
            assert params['passwd']=='$1$'+hashlib.md5(b'synthetic-password').hexdigest()
            return dict(login='true',sim_ip='127.0.0.1',sim_port=simport,agent_id=str(agent),session_id=str(session),circuit_code=123,region_x=512,region_y=2048,region_size_x=512,region_size_y=256,seed_capability=caporigin+'/seed')
        login.register_function(handle,'login_to_simulator')
        lt=threading.Thread(target=login.serve_forever,daemon=True);lt.start()
        config=gateway.parse_config(['--no-asset-cache','--login-uri','http://127.0.0.1:'+str(login.server_address[1])+'/', '--sim-ip','127.0.0.1','--port-range',f'{simport}-{simport}','--port-range',f'{neighbor_port}-{neighbor_port}','--caps-origin',caporigin,'--port','0'])
        with tempfile.TemporaryDirectory() as temp:
            path=pathlib.Path(temp);(path/'index.html').write_text('test');config.asset_cache=path/'test-cache'
            server=gateway.Gateway(config,path)
            gt=threading.Thread(target=server.serve_forever,daemon=True);gt.start()
            def call(method,path,body=None,token=None,origin=None):
                connection=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)
                headers={'Origin':origin or server.origin}
                if token:headers['Authorization']='Bearer '+token
                if body is not None:headers['Content-Type']='application/json';body=json.dumps(body)
                connection.request(method,path,body,headers);res=connection.getresponse();data=json.loads(res.read());connection.close()
                return res.status,data
            try:
                self.assertEqual(call('GET','/api/events')[0],401)
                self.assertEqual(call('POST','/api/login',{},origin='https://unrelated.example')[0],403)
                status,result=call('POST','/api/login',{'first':'Test','last':'Resident','password':'synthetic-password','start':'region','startRegion':'Mock Region'})
                self.assertEqual(status,200,result)
                self.assertEqual((result['width'],result['height']),(512,256));token=result['key']
                deadline=time.monotonic()+5;events=[]
                while time.monotonic()<deadline:
                    _,response=call('GET','/api/events',token=token);events+=response['events']
                    if any(e['type']=='terrain' for e in events) and any(e['type']=='status' and 'movement confirmed' in e['message'] for e in events) and any(e['type']=='region-water' for e in events): break
                    time.sleep(.05)
                self.assertTrue(seeded.is_set())
                self.assertTrue(any(e['type']=='region' and e['name']=='Mock Region' and e['water']==20. for e in events),events)
                self.assertEqual(next(e for e in events if e['type']=='region-water')['water'],18.)
                terrain=next(e for e in events if e['type']=='terrain')
                self.assertEqual((terrain['layer'],base64.b64decode(terrain['data'])),(76,patch_fixture()))
                def asset(kind):
                    c=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)
                    c.request('GET','/api/asset/'+kind+'/'+asset_id.hex,headers={'Authorization':'Bearer '+token})
                    r=c.getresponse();data=r.read();c.close();self.assertEqual(r.status,200);return data
                deadline=time.monotonic()+3
                while time.monotonic()<deadline and not server.session.assets.ready: time.sleep(.05)
                self.assertTrue(server.session.assets.ready)
                deadline=time.monotonic()+3
                while time.monotonic()<deadline:
                    _,state=call('GET','/api/events',token=token)
                    if state['regionDiscovery']['correlated']==1: break
                    time.sleep(.05)
                self.assertEqual(state['regionDiscovery']['announced'],1)
                self.assertEqual(state['regionDiscovery']['correlated'],1)
                self.assertNotIn('child-secret',json.dumps(state))
                self.assertEqual(call('POST','/api/view',{'eye':[80,90,25],'at':[0,1,0],'far':64},token=token)[0],200)
                self.assertEqual(call('POST','/api/view',{'eye':[80,90,25],'at':[0,1,0],'far':1024},token=token)[0],200)
                neighbor_events=[];deadline=time.monotonic()+6
                while time.monotonic()<deadline:
                    _,state=call('GET','/api/events',token=token)
                    neighbor_events.extend(e for e in state['events'] if e['type'].startswith('neighbor-'))
                    if state['regionDiscovery']['ready']==1 and any(e['type']=='neighbor-objects' for e in neighbor_events) and any(e['type']=='neighbor-water' for e in neighbor_events):break
                    time.sleep(.05)
                self.assertTrue(child_seeded.is_set())
                self.assertEqual(state['regionDiscovery']['ready'],1)
                metadata=next(e for e in neighbor_events if e['type']=='neighbor-region')
                self.assertEqual(metadata['offset'],[512,0])
                self.assertEqual(metadata['name'],'Neighbor Region')
                self.assertEqual(metadata['water'],22.)
                self.assertEqual(next(e for e in neighbor_events if e['type']=='neighbor-water')['water'],31.)
                self.assertEqual(metadata['regionKey'],'0000040000000800')
                hint='?region='+metadata['regionKey']
                def routed(ident,suffix=hint):
                    c=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)
                    c.request('GET','/api/asset/mesh/'+ident.hex+suffix,headers={'Authorization':'Bearer '+token})
                    r=c.getresponse();data=r.read();c.close();return r.status,data
                self.assertEqual(routed(child_asset),(200,b'child mesh fixture'))
                self.assertEqual(routed(denied_asset)[0],502)
                self.assertFalse(any(path=='/mesh' and q.get('mesh_id')==[str(denied_asset)] for path,q in route_hits))
                self.assertEqual(routed(asset_id),(200,b'mesh fixture'))
                self.assertTrue(any(path=='/child-mesh' and q.get('mesh_id')==[str(asset_id)] for path,q in route_hits))
                self.assertEqual(routed(child_asset,'?region=1111111111111111')[0],422)
                self.assertEqual(routed(child_asset,'?region=http%3A%2F%2F127.0.0.1')[0],422)
                self.assertEqual(base64.b64decode(next(e for e in neighbor_events if e['type']=='neighbor-terrain')['data']),patch_fixture())
                self.assertEqual(base64.b64decode(next(e for e in neighbor_events if e['type']=='neighbor-objects')['data']),b'neighbor fixture')
                self.assertEqual(server.session.position,(128.,128.,25.))
                self.assertIn(udp.USE_CIRCUIT,child_seen)
                self.assertNotIn(udp.MOVEMENT,child_seen)
                self.assertEqual(call('POST','/api/view',{'eye':[80,90,25],'at':[0,1,0],'far':64},token=token)[0],200)
                deadline=time.monotonic()+3;removed=False
                while time.monotonic()<deadline:
                    _,state=call('GET','/api/events',token=token)
                    removed |= any(e['type']=='neighbor-remove' for e in state['events'])
                    if removed and state['regionDiscovery']['active']==0:break
                    time.sleep(.05)
                self.assertTrue(removed);self.assertEqual(state['regionDiscovery']['active'],0)
                self.assertEqual(routed(child_asset)[0],422)
                self.assertEqual(call('POST','/api/view',{'eye':[80,90,25],'at':[0,1,0],'far':1025},token=token)[0],400)
                self.assertEqual(Image.open(io.BytesIO(asset('texture'))).convert('RGBA').getpixel((0,0)),(220,190,130,255))
                self.assertEqual(asset('mesh'),b'mesh fixture');self.assertEqual(server.session.assets.metrics()['downloads'],3)
                next_assets=Assets(config,caporigin+'/seed',agent);next_assets.negotiate()
                for _ in range(4):self.assertTrue(next_assets.slots.acquire(blocking=False))
                try:self.assertEqual(next_assets.get('mesh',asset_id.hex),b'mesh fixture');self.assertEqual(next_assets.disk_hits,1)
                finally:
                    for _ in range(4):next_assets.slots.release()
                with self.assertRaises(AssetError): checked_url(config,'http://169.254.169.254/seed')
                with self.assertRaises(AssetError): parse_caps(b'<!DOCTYPE llsd><llsd/>')
                self.assertEqual(call('POST','/api/controls',{'flags':64,'serial':0,'heading':0},token=token)[0],400)
                self.assertEqual(call('POST','/api/controls',{'flags':5,'serial':1,'heading':0},token=token)[0],200)
                deadline=time.monotonic()+2
                while time.monotonic()<deadline and (5|udp.CONTROL_FAST_AT|udp.CONTROL_FAST_LEFT) not in control_updates: time.sleep(.05)
                self.assertIn(5|udp.CONTROL_FAST_AT|udp.CONTROL_FAST_LEFT,control_updates)
                deadline=time.monotonic()+2
                while time.monotonic()<deadline and (not control_updates or control_updates[-1]!=0): time.sleep(.05)
                self.assertEqual(control_updates[-1],0)
                self.assertEqual(call('POST','/api/controls',{'flags':16,'serial':2,'heading':0,'run':True,'fly':True},token=token)[0],200)
                deadline=time.monotonic()+2
                while time.monotonic()<deadline and (1 not in run_updates or (udp.CONTROL_FLY|udp.CONTROL_FAST_UP|16) not in control_updates):time.sleep(.03)
                self.assertIn(1,run_updates);self.assertIn(udp.CONTROL_FLY|udp.CONTROL_FAST_UP|16,control_updates)
                deadline=time.monotonic()+2
                while time.monotonic()<deadline and control_updates[-1]!=udp.CONTROL_FLY:time.sleep(.03)
                self.assertEqual(control_updates[-1],udp.CONTROL_FLY)
                self.assertEqual(call('POST','/api/controls',{'flags':0,'serial':3,'heading':0,'run':False,'fly':False},token=token)[0],200)
                deadline=time.monotonic()+2
                while time.monotonic()<deadline and (run_updates[-1]!=0 or control_updates[-1]!=0):time.sleep(.03)
                self.assertEqual(run_updates[-1],0);self.assertEqual(control_updates[-1],0)
                self.assertEqual(call('POST','/api/chat',{'message':'Hello'},token=token)[0],200)
                deadline=time.monotonic()+3
                while time.monotonic()<deadline and (udp.CHAT_FROM_VIEWER not in seen or udp.REQUEST_OBJECTS not in seen): time.sleep(.05)
                self.assertIn(udp.CHAT_FROM_VIEWER,seen)
                self.assertIn(udp.REQUEST_OBJECTS,seen)
                self.assertEqual(call('POST','/api/logout',token=token)[0],200)
                thread.join(timeout=3)
                self.assertIn(udp.LOGOUT,seen)
                self.assertNotIn(udp.LOGOUT,child_seen)
                server.session.eq_thread.join(timeout=2)
                self.assertFalse(server.session.eq_thread.is_alive())
                self.assertIn(udp.HANDSHAKE_REPLY,seen)
                self.assertFalse(errors,errors)
            finally:
                if server.session:server.session.stop.set();server.session.thread.join(timeout=3)
                server.shutdown();server.server_close();stop.set()
                thread.join(timeout=1);child_thread.join(timeout=1);neighbor.close();sim.close();login.shutdown();login.server_close();caps.shutdown();caps.server_close()

if __name__=='__main__': unittest.main()




