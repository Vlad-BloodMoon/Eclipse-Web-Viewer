"""Eclipse Gateway: local development or opt-in bounded HTTPS relay."""
import argparse, base64, collections, hashlib, http.server, ipaddress, json, math
import os, pathlib, re, secrets, socket, struct, sys, threading, time, urllib.error, urllib.parse, urllib.request, uuid, xmlrpc.client, xml.etree.ElementTree as ET
import lludp as udp
from relay import Admission
from event_queue import EventQueue, RegionDiscovery
from regions import Region
from neighbor_circuits import NeighborCircuits
from assets import Assets,AssetError,AssetBusy,AssetTimeout,CONCURRENT_ASSETS,RAW_CONCURRENT_ASSETS,warm_texture_decoder,texture_alpha,origin as cap_origin

MAX_RESPONSE=2*1024*1024
MAX_REGION=2048
MAX_EVENTS=4096
VERSION='world-alpha-23'

class GatewayError(Exception): pass

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None

GRID_INFO_LIMIT=64*1024

def grid_info_url(login_uri):
    # Discovery is restricted to the configured login origin, not user input.
    u=urllib.parse.urlsplit(login_uri)
    return urllib.parse.urlunsplit((u.scheme,u.netloc,'/get_grid_info','',''))

def parse_grid_info(raw):
    if len(raw)>GRID_INFO_LIMIT: raise ValueError('Grid info too large')
    xml=raw.decode('utf-8-sig')
    if '<!DOCTYPE' in xml.upper() or '<!ENTITY' in xml.upper(): raise ValueError('Invalid grid info')
    root=ET.fromstring(xml)
    if root.tag!='gridinfo': raise ValueError('Invalid grid info root')
    result={}
    for key in ('gridname','gridnick','welcome','register','password','help','about'):
        value=(root.findtext(key) or '').strip()
        if not value or len(value)>2048 or any(ord(c)<32 or ord(c)==127 for c in value): continue
        if key in ('gridname','gridnick'):
            result[key]=value[:128]
            continue
        try:
            u=urllib.parse.urlsplit(value)
            if u.scheme!='https' or not u.hostname or u.username is not None or u.password is not None or '\\' in value: continue
            if u.port is not None and not 1<=u.port<=65535: continue
        except ValueError: continue
        result[key]=value
    return result

def fetch_grid_info(login_uri):
    opener=urllib.request.build_opener(NoRedirect(),urllib.request.ProxyHandler({}))
    request=urllib.request.Request(grid_info_url(login_uri),headers={'User-Agent':'Eclipse-Web-Viewer/'+VERSION,'Accept':'application/xml, text/xml'})
    with opener.open(request,timeout=3) as response:
        return parse_grid_info(response.read(GRID_INFO_LIMIT+1))

class GridInfoCache:
    def __init__(self,login_uri):
        self.login_uri=login_uri
        self.lock=threading.Lock()
        self.value={}
        self.expires=0
    def get(self):
        if time.monotonic()<self.expires: return self.value
        if not self.lock.acquire(blocking=False): return self.value
        try:
            if time.monotonic()>=self.expires:
                try: self.value=fetch_grid_info(self.login_uri)
                except (OSError,ValueError,ET.ParseError): pass
                finally: self.expires=time.monotonic()+300
            return self.value
        finally: self.lock.release()

def dimension(value):
    n=int(value)
    if n<256 or n>MAX_REGION or n%256: raise GatewayError('Unsupported region dimensions.')
    return n

def authenticate(config, data):
    first=str(data.get('first','')).strip(); last=str(data.get('last','')).strip()
    password=data.get('password','')
    start=str(data.get('start','last')).strip()
    if not (first and last and len(first)<=64 and len(last)<=64 and isinstance(password,str) and 1<=len(password)<=256):
        raise GatewayError('Enter your avatar first name, last name and password.')
    if start=='region':
        region=data.get('startRegion','')
        if not isinstance(region,str) or not 1<=len(region.strip())<=128 or any(c in region for c in '&:/\\\r\n\0'):
            raise GatewayError('Enter a local region name without URI delimiters.')
        start='uri:'+region.strip()+'&128&128&25'
    elif start not in ('last','home'): raise GatewayError('Choose last location, home or a local region.');
    if config.insecure and data.get('allowInsecure') is not True:
        raise GatewayError('HTTP grid login is unencrypted. Explicit consent is required.')
    # OpenSimulator's legacy login uses a password-equivalent MD5 hash, not
    # a transport-security mechanism. Never log the password or hash.
    hashed='$1$'+hashlib.md5(password.encode('utf-8'),usedforsecurity=False).hexdigest()
    params={'first':first,'last':last,'passwd':hashed,'start':start,
        'channel':'Eclipse Web Viewer','version':VERSION,'platform':'win',
        'mac':'','id0':'','agree_to_tos':False,'read_critical':False,
        'last_exec_event':0,'options':[]}
    body=xmlrpc.client.dumps((params,),methodname='login_to_simulator',allow_none=False).encode()
    opener=urllib.request.build_opener(NoRedirect(),urllib.request.ProxyHandler({}))
    request=urllib.request.Request(config.login_uri,body,{'Content-Type':'text/xml','User-Agent':'Eclipse-Web-Viewer/'+VERSION})
    try:
        with opener.open(request,timeout=12) as res:
            content=res.read(MAX_RESPONSE+1)
        if len(content)>MAX_RESPONSE or b'<!DOCTYPE' in content.upper() or b'<!ENTITY' in content.upper():
            raise GatewayError('Grid login response rejected.')
        result=xmlrpc.client.loads(content)[0][0]
    except GatewayError: raise
    except Exception: raise GatewayError('Grid login request failed or returned invalid XML-RPC.') from None
    if not isinstance(result,dict) or str(result.get('login','')).lower() not in ('true','1'):
        raise GatewayError('Grid refused login. Check credentials, location or grid restrictions.')
    try:
        ip=str(ipaddress.IPv4Address(result['sim_ip']))
        port=int(result['sim_port'])
        agent=uuid.UUID(str(result['agent_id'])); session=uuid.UUID(str(result['session_id']))
        code=int(result['circuit_code']) & 0xffffffff
        width=dimension(result.get('region_size_x',256)); height=dimension(result.get('region_size_y',256))
        if agent.int==0 or session.int==0 or code==0: raise ValueError()
    except GatewayError: raise
    except Exception: raise GatewayError('Grid returned missing or invalid circuit information.') from None
    if ip not in config.sim_ips or not any(lo<=port<=hi for lo,hi in config.port_ranges):
        raise GatewayError('Grid returned a simulator outside the configured IP/port allowlist. No UDP connection was made.')
    assets=Assets(config,result.get('seed_capability',''),agent)
    assets.root_region=None
    try:
        # OpenSim XML-RPC region_x/y are world meter coordinates, serialized
        # as signed Int32. Preserve the underlying U32 when necessary.
        x,y=result['region_x'],result['region_y']
        if type(x) is not int or type(y) is not int or not -(1<<31)<=x<(1<<32) or not -(1<<31)<=y<(1<<32):raise ValueError()
        assets.root_region=Region(((x&0xffffffff)<<32)|(y&0xffffffff),(ip,port),width,height)
    except (KeyError,ValueError):pass # root login still works, no speculative neighbor offset
    return (ip,port),agent,session,code,width,height,assets

class Session:
    def __init__(self, info):
        self.address,self.agent,self.session,self.code,self.width,self.height,self.assets=info
        self.key=secrets.token_urlsafe(32)
        self.lock=threading.Lock();self.event_ready=threading.Condition(self.lock);self.poll_slot=threading.Lock(); self.events=collections.deque(); self.layers_dropped=0; self.event_bytes=0
        self.event_limit=4*1024*1024 if getattr(self.assets.config,'public_origin',None) else 32*1024*1024
        self.neighbor_events=collections.deque();self.neighbor_bytes=0;self.neighbor_dropped=0;self.neighbor_limit=self.event_limit//2
        self.last_poll=time.monotonic(); self.stop=threading.Event()
        self.thread=None; self.closed=False
        self.discovery=RegionDiscovery(self.assets.config,self.agent,self.address)
        self.neighbors=NeighborCircuits(self,getattr(self.assets,"root_region",None))
        self.eq=None; self.eq_state="unavailable"; self.eq_thread=None
        self.seq=0; self.pending={}; self.seen=collections.OrderedDict()
        self.started=time.monotonic(); self.last_rx=self.started; self.last_update=0.
        self.chat=collections.deque(maxlen=8); self.cache_misses=collections.OrderedDict(); self.last_cache=0.; self.last_chat=0.
        self.running=False; self.sent_running=False; self.flying=False; self.controls=0; self.controls_until=0.; self.heading=0.; self.control_serial=-1; self.sent_controls=0; self.sent_heading=0.; self.followup=False; self.arrived=False
        self.water_level=None; self.view=None; self.handshake=False; self.movement=False; self.position=(self.width/2.,self.height/2.,25.)
        self.sock=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,1024*1024); self.sock.connect(self.address); self.sock.settimeout(.05)

    def event(self,kind,**data):
        event=dict(type=kind,**data)
        # Conservative estimate includes base64 payloads; limit memory per session.
        size=len(data['data'])+192 if kind in ('objects','terrain','neighbor-objects','neighbor-terrain') else len(json.dumps(event,ensure_ascii=True))+64
        if size>self.event_limit:return
        with self.lock:
            if kind.startswith('neighbor-'):
                if size>self.neighbor_limit:return
                while self.neighbor_events and (len(self.neighbor_events)>=MAX_EVENTS or self.neighbor_bytes+size>self.neighbor_limit):
                    _,old_size=self.neighbor_events.popleft();self.neighbor_bytes-=old_size;self.neighbor_dropped+=1
                self.neighbor_events.append((event,size));self.neighbor_bytes+=size;self.event_ready.notify_all();return
            while self.events and (len(self.events)>=MAX_EVENTS or self.event_bytes+size>self.event_limit):
                _,old_size=self.events.popleft();self.event_bytes-=old_size;self.layers_dropped+=1
            self.events.append((event,size));self.event_bytes+=size;self.event_ready.notify_all()

    def poll(self,wait=0):
        with self.event_ready:
            self.last_poll=time.monotonic()
            if wait and not self.events and not self.neighbor_events and not self.closed:self.event_ready.wait_for(lambda:self.events or self.neighbor_events or self.closed,timeout=wait)
            events=[];total=0
            while self.events and len(events)<512 and (not events or total+self.events[0][1]<=1024*1024):
                event,size=self.events.popleft();self.event_bytes-=size;total+=size;events.append(event)
            while self.neighbor_events and len(events)<512 and (not events or total+self.neighbor_events[0][1]<=1024*1024):
                event,size=self.neighbor_events.popleft();self.neighbor_bytes-=size;total+=size;events.append(event)
            return {'events':events,'closed':self.closed,'dropped':self.layers_dropped,'backlog':len(self.events),'cacheMisses':len(self.cache_misses),'regionDiscovery':{**self.discovery.snapshot(),**self.neighbors.snapshot(),'state':self.eq_state,'neighborDropped':self.neighbor_dropped}}

    def send(self,msg,body,reliable=False,zero=False):
        self.seq=(self.seq+1)&0xffffffff
        packet=udp.frame(msg,body,self.seq,reliable,zero)
        self.sock.send(packet)
        if reliable: self.pending[self.seq]=(packet,time.monotonic(),0,msg)
        return self.seq

    def negotiate_caps(self):
        try:
            names=self.assets.negotiate()
            self.event('caps',ready=True,names=names)
            with self.assets.lock: eq_url=self.assets.caps.get('EventQueueGet')
            if eq_url and not self.stop.is_set():
                self.eq=EventQueue(self.assets.config,eq_url,self.stop,self.discovery.consume,self.set_eq_state)
                self.eq_thread=threading.Thread(target=self.eq.run,daemon=True)
                self.eq_thread.start()
            environment=self.assets.environment()
            if environment:self.event('environment',settings=environment)
            if not self.stop.is_set():
                default=self.assets.default_environment()
                if not environment:self.event('environment',settings=default)
                self.event('default-environment',settings=default)
        except AssetError as exc:
            self.event('caps',ready=False,message=str(exc))
        except Exception:
            self.event('caps',ready=False,message='Seed capability negotiation failed; check the grid CAPS configuration.')

    def set_eq_state(self,state):
        self.eq_state=state

    def start_movement(self):
        if not self.movement:
            self.movement=True
            self.send(udp.MOVEMENT,udp.agent_movement(self.code,self.agent,self.session),True)
            self.send(udp.THROTTLE,udp.agent_throttle(self.code,self.agent,self.session,self.assets.config.bandwidth_kbps),True,True)
            self.event('status',message='Circuit established; entering region.')

    def ack(self, seq):
        entry=self.pending.pop(seq,None)
        if entry and entry[3]==udp.USE_CIRCUIT: self.start_movement()

    def receive(self, packet):
        try: flags,seq,msg,body,acks=udp.parse(packet)
        except (ValueError,struct.error): return
        self.last_rx=time.monotonic()
        for a in acks: self.ack(a)
        if flags & udp.RELIABLE:
            self.send(udp.PACKET_ACK,b'\x01'+struct.pack('<I',seq))
            if seq in self.seen: return
            self.seen[seq]=True
            if len(self.seen)>4096: self.seen.popitem(last=False)
        if msg==udp.PACKET_ACK:
            for a in udp.ack_ids(body): self.ack(a)
        elif msg==udp.START_PING and body:
            self.send(udp.COMPLETE_PING,body[:1])
        elif msg==udp.HANDSHAKE and len(body)>=6:
            name_len=body[5]; name_end=6+name_len
            if name_end+21>len(body): return
            name=body[6:name_end].rstrip(b'\0').decode('utf-8','replace')[:128]
            water=struct.unpack_from('<f',body,name_end+17)[0]
            water=water if math.isfinite(water) else None
            self.start_movement()
            if not self.handshake:
                self.handshake=True
                self.send(udp.HANDSHAKE_REPLY,self.agent.bytes+self.session.bytes+struct.pack('<I',2),True,True)
                terrain=udp.region_terrain(body,name_end)
                self.water_level=water
                self.event('region',name=name,water=water,terrain=terrain)
                threading.Thread(target=self.negotiate_caps,daemon=True).start()
            elif self.water_level!=water:
                self.water_level=water
                self.event('region-water',water=water)
        elif msg==udp.MOVEMENT_COMPLETE and len(body)>=44 and body[:32]==self.agent.bytes+self.session.bytes:
            pos=struct.unpack_from('<3f',body,32)
            if all(math.isfinite(v) for v in pos): self.position=pos
            if len(body)>=56:
                x,y,z=struct.unpack_from('<3f',body,44)
                if math.isfinite(x) and math.isfinite(y) and math.hypot(x,y)>.01: self.heading=math.atan2(y,x)
            self.arrived=True
            self.event('status',message='Agent movement confirmed by simulator.')
            self.event('position',position=list(self.position),heading=self.heading)
        elif msg==udp.LAYER_DATA:
            layer=udp.terrain_body(body)
            if layer:
                self.event('terrain',layer=layer[0],data=base64.b64encode(layer[1]).decode('ascii'))
        elif msg in udp.OBJECT_MESSAGES:
            self.event('objects',messageId=msg[1],data=base64.b64encode(body).decode('ascii'))
        elif msg==udp.OBJECT_CACHED:
            for id in udp.cached_ids(body):
                if len(self.cache_misses)<15000: self.cache_misses[id]=None
        elif msg==udp.CHAT_FROM_SIM:
            chat=udp.chat_message(body)
            if chat: self.event('chat',**chat)
        elif msg==udp.LOGOUT_REPLY:
            self.stop.set()

    def run(self):
        try:
            self.send(udp.USE_CIRCUIT,udp.use_circuit(self.code,self.session,self.agent),True)
            self.event('status',message='Grid login accepted; waiting for simulator circuit.')
            while not self.stop.is_set():
                now=time.monotonic()
                with self.lock: idle=now-self.last_poll
                if idle>30 or now-self.last_rx>30:
                    self.event('status',message='Session timed out.'); break
                for seq,(packet,when,retries,msg) in list(self.pending.items()):
                    if now-when<2.: continue
                    if retries>=3:
                        self.pending.pop(seq,None)
                        if msg in (udp.USE_CIRCUIT,udp.MOVEMENT,udp.HANDSHAKE_REPLY): raise GatewayError('Simulator did not acknowledge a required circuit message.')
                        continue
                    resent=bytes([packet[0]|udp.RESENT])+packet[1:]
                    self.sock.send(resent); self.pending[seq]=(packet,now,retries+1,msg)
                with self.lock:
                    controls=self.controls if now<self.controls_until else 0
                    heading=self.heading; view=self.view; running=self.running; flying=self.flying
                if self.arrived and running!=self.sent_running:
                    self.send(udp.SET_ALWAYS_RUN,udp.always_run(self.agent,self.session,running),True); self.sent_running=running
                controls=udp.movement_flags(controls,flying)
                if self.arrived and view:self.neighbors.tick(now,view,heading)
                changed=controls!=self.sent_controls or abs(math.sin((heading-self.sent_heading)/2.))>1e-5
                if self.handshake and (changed or self.followup or now-self.last_update>=(.08 if controls&63 else 1.)):
                    self.send(udp.AGENT_UPDATE,udp.agent_update(self.agent,self.session,self.position,controls,heading,view),zero=True)
                    self.last_update=now; self.sent_controls=controls; self.sent_heading=heading; self.followup=changed
                if self.handshake and self.cache_misses and now-self.last_cache>=.15 and len(self.pending)<64:
                    ids=[self.cache_misses.popitem(last=False)[0] for _ in range(min(96,len(self.cache_misses)))]
                    self.send(udp.REQUEST_OBJECTS,udp.request_objects(self.agent,self.session,ids),True,True)
                    self.last_cache=now
                with self.lock:
                    chat=self.chat.popleft() if self.chat and now-self.last_chat>=1. else None
                if chat is not None and self.handshake:
                    self.send(udp.CHAT_FROM_VIEWER,udp.send_chat(self.agent,self.session,chat),True,True)
                    self.last_chat=now
                try: packet=self.sock.recv(8192)
                except socket.timeout: continue
                self.receive(packet)
        except (OSError,GatewayError,struct.error):
            self.event('status',message='Simulator circuit ended or timed out.')
        finally:
            self.stop.set()
            if self.eq: self.eq.close()
            self.neighbors.close()
            self.assets.close()
            try: self.send(udp.LOGOUT,self.agent.bytes+self.session.bytes,True)
            except OSError: pass
            self.sock.close()
            self.event('status',message='Local session closed.')
            with self.event_ready: self.closed=True;self.event_ready.notify_all()

    def start(self):
        self.thread=threading.Thread(target=self.run,daemon=True); self.thread.start()

class Gateway(http.server.ThreadingHTTPServer):
    daemon_threads=True
    request_queue_size=64
    def process_request(self,request,address):
        if not self.http_slots.acquire(blocking=False):
            self.shutdown_request(request);return
        try:super().process_request(request,address)
        except BaseException:self.http_slots.release();raise
    def process_request_thread(self,request,address):
        try:super().process_request_thread(request,address)
        finally:self.http_slots.release()
    def get_request(self):
        sock,address=super().get_request();sock.settimeout(10);return sock,address
    def handle_error(self,request,client_address):
        if isinstance(sys.exc_info()[1],(BrokenPipeError,ConnectionAbortedError,ConnectionResetError)):
            return # browser canceled a local request or disconnected
        if self.public:
            print('Relay request failed ('+type(sys.exc_info()[1]).__name__+').',file=sys.stderr,flush=True);return
        super().handle_error(request,client_address)
    def __init__(self,config,web_dir):
        self.config=config; self.web_dir=web_dir; self.grid_info=GridInfoCache(config.login_uri)
        self.session=None; self.session_lock=threading.Lock()
        self.public=bool(config.public_origin);self.admission=Admission(config.max_sessions);self.http_slots=threading.BoundedSemaphore(config.max_http_requests)
        super().__init__(('127.0.0.1',config.port),Handler)
        self.origin=config.public_origin or f'http://127.0.0.1:{self.server_port}'
        self.host=urllib.parse.urlsplit(self.origin).netloc

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map={**http.server.SimpleHTTPRequestHandler.extensions_map,'.wasm':'application/wasm','.mjs':'text/javascript'}
    def __init__(self,*args,**kwargs):
        server=args[2]
        super().__init__(*args,directory=str(server.web_dir),**kwargs)
    def log_message(self,*args): pass # no request body, tokens or access log
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        super().end_headers()
    def list_directory(self,path): self.send_error(404); return None
    def reply(self,status,data):
        body=json.dumps(data,ensure_ascii=True,allow_nan=False).encode()
        self.send_response(status); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
    def trusted(self,post=False):
        if self.headers.get('Host')!=self.server.host:return False
        if self.server.public:
            key=self.headers.get('X-Eclipse-Relay-Key','')
            if not secrets.compare_digest(key,self.server.config.relay_key):return False
            if self.headers.get('X-Forwarded-Proto')!='https':return False
            try:ipaddress.ip_address(self.headers.get('X-Eclipse-Client-IP',''))
            except ValueError:return False
            if self.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none'):return False
        origin=self.headers.get('Origin')
        if post and origin!=self.server.origin: return False
        if origin is not None and origin!=self.server.origin: return False
        return True
    def authorized(self):
        header=self.headers.get('Authorization','')
        if not header.startswith('Bearer ') or len(header)!=50:return None
        if self.server.public:return self.server.admission.get(header[7:])
        s=self.server.session
        return s if s and secrets.compare_digest(header,'Bearer '+s.key) else None
    def do_HEAD(self):
        if not self.trusted() or self.server.public:self.send_error(403);return
        super().do_HEAD()
    def do_GET(self):
        if not self.trusted(): self.reply(403,{'error':'Local gateway only.'}); return
        if self.path=='/api/config':
            self.reply(200,{'gateway':VERSION,'loginUri':self.server.config.login_uri,'insecure':self.server.config.insecure,'assetConcurrency':min(self.server.config.max_asset_transfers,RAW_CONCURRENT_ASSETS if self.server.config.raw_textures else CONCURRENT_ASSETS),'bandwidthKbps':self.server.config.bandwidth_kbps,'assetCache':bool(self.server.config.asset_cache),'publicRelay':self.server.public,'rawTextures':self.server.config.raw_textures}); return
        if self.path=='/api/grid-info':
            self.reply(200,self.server.grid_info.get());return
        if self.path=='/api/events':
            session=self.authorized()
            if not session: self.reply(401,{'error':'No session.'}); return
            if not session.poll_slot.acquire(blocking=False):self.reply(429,{'error':'Event poll already active.'});return
            try:
                data=session.poll(wait=1.5 if self.server.public else 0);data["diskCacheHits"]=session.assets.disk_hits;data["assetMetrics"]=session.assets.metrics()
            finally:session.poll_slot.release()
            self.reply(200,data);return
        if self.path.startswith('/api/asset/'):
            session=self.authorized()
            if not session or session.closed: self.reply(401,{'error':'No session.'}); return
            try:
                parsed=urllib.parse.urlsplit(self.path)
                _,_,_,kind,ident=parsed.path.split('/')
                query=urllib.parse.parse_qs(parsed.query,strict_parsing=True)
                region=query.get('region',[None])
                if set(query)-{'region'} or len(region)!=1 or region[0] is not None and not re.fullmatch(r'[a-f0-9]{16}',region[0]):raise ValueError('Invalid route hint')
                data=session.assets.get(kind,ident,region[0])
            except AssetTimeout: self.reply(504,{'error':'Grid asset deadline exceeded.'})
            except AssetBusy: self.reply(503,{'error':'Asset loader busy; retry.'})
            except urllib.error.HTTPError as exc: self.reply(404 if exc.code in (404,410) else 502,{'error':'Grid asset fetch failed.'})
            except (ValueError,AssetError): self.reply(422,{'error':'Asset unavailable or rejected.'})
            except Exception: self.reply(502,{'error':'Asset fetch failed.'})
            else:
                try:
                    self.send_response(200); self.send_header('Content-Type','image/png' if kind in ('texture','sculpt','data') and not session.assets.config.raw_textures else 'application/octet-stream'); self.send_header('Content-Length',str(len(data)));
                    if kind=='texture' and not session.assets.config.raw_textures: self.send_header('X-Texture-Alpha',texture_alpha(data))
                    self.end_headers(); self.wfile.write(data)
                except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError): pass
            return
        if self.path.startswith('/api/'): self.reply(404,{'error':'Unknown endpoint.'}); return
        if self.server.public:self.reply(404,{'error':'Unknown endpoint.'});return
        super().do_GET()
    def do_POST(self):
        if not self.trusted(True): self.reply(403,{'error':'Local gateway only.'}); return
        if self.headers.get('Transfer-Encoding') or len(self.headers.get_all('Content-Length',[]))>1:
            self.reply(400,{'error':'Invalid request framing.'});return
        if self.path=='/api/logout':
            session=self.authorized()
            if not session: self.reply(401,{'error':'No session.'}); return
            session.stop.set(); self.reply(200,{'ok':True}); return
        if self.path=='/api/controls':
            session=self.authorized()
            if not session or session.closed or not session.arrived: self.reply(401,{'error':'No arrived session.'}); return
            try:
                n=int(self.headers.get('Content-Length','0'))
                if not 0<n<=1024 or self.headers.get_content_type()!='application/json': raise ValueError()
                data=json.loads(self.rfile.read(n)); flags=data['flags']; serial=data['serial']; heading=data['heading']; running=data.get('run',False); flying=data.get('fly',False)
                if type(running) is not bool or type(flying) is not bool or type(flags) is not int or flags<0 or flags&~63 or type(serial) is not int or not 0<=serial<=2**53-1 or type(heading) not in (int,float) or not math.isfinite(heading) or abs(heading)>100: raise ValueError()
            except (ValueError,TypeError,KeyError,UnicodeError): self.reply(400,{'error':'Invalid controls.'}); return
            with session.lock:
                if serial>session.control_serial:
                    session.control_serial=serial; session.controls=flags; session.running=running; session.flying=flying; session.heading=heading; session.controls_until=time.monotonic()+.65
            self.reply(200,{'ok':True}); return
        if self.path=='/api/view':
            session=self.authorized()
            if not session or session.closed or not session.arrived: self.reply(401,{'error':'No arrived session.'}); return
            try:
                n=int(self.headers.get('Content-Length','0'))
                if not 0<n<=1024 or self.headers.get_content_type()!='application/json': raise ValueError()
                data=json.loads(self.rfile.read(n)); eye=data['eye']; at=data['at']; far=data['far']
                if not all(isinstance(v,list) and len(v)==3 and all(type(x) in (float,int) and math.isfinite(x) and abs(x)<10000 for x in v) for v in (eye,at)): raise ValueError()
                if type(far) not in (int,float) or not math.isfinite(far) or not 32<=far<=1024: raise ValueError()
                length=math.hypot(*at)
                if not .9<=length<=1.1: raise ValueError()
                at=tuple(x/length for x in at)
            except (ValueError,TypeError,KeyError,UnicodeError): self.reply(400,{'error':'Invalid camera.'}); return
            with session.lock: session.view=(tuple(eye),at,float(far))
            self.reply(200,{'ok':True}); return
        if self.path=='/api/chat':
            session=self.authorized()
            if not session or session.closed or not session.handshake: self.reply(401,{'error':'No connected session.'}); return
            try:
                n=int(self.headers.get('Content-Length','0'))
                if not 0<n<=4096 or self.headers.get_content_type()!='application/json': raise ValueError()
                message=json.loads(self.rfile.read(n))['message']
                if not isinstance(message,str) or not message.strip() or '\0' in message or len(message.encode('utf-8'))>1023: raise ValueError()
            except (ValueError,TypeError,KeyError,UnicodeError): self.reply(400,{'error':'Invalid chat message.'}); return
            with session.lock:
                if len(session.chat)>=8: self.reply(429,{'error':'Chat queue full.'}); return
                session.chat.append(message)
            self.reply(200,{'ok':True}); return
        if self.path!='/api/login': self.reply(404,{'error':'Unknown endpoint.'}); return
        try:
            n=int(self.headers.get('Content-Length','0'))
            if not 0<n<=4096 or self.headers.get_content_type()!='application/json': raise ValueError()
            data=json.loads(self.rfile.read(n))
            if not isinstance(data,dict): raise ValueError()
        except (ValueError,UnicodeError): self.reply(400,{'error':'Invalid login request.'}); return
        if self.server.public:
            first,last=data.get('first'),data.get('last')
            if not isinstance(first,str) or not isinstance(last,str) or not first.strip() or not last.strip() or max(len(first),len(last))>64:
                self.reply(400,{'error':'Invalid login name.'});return
            # Reserve atomically, but do not hold locks while calling OpenSim.
            account=(first.strip().casefold(),last.strip().casefold())
            ip=str(ipaddress.ip_address(self.headers['X-Eclipse-Client-IP']))
            code=self.server.admission.admit(ip,account)
            if code!=200:self.reply(code,{'error':'Viewer login busy or limited; retry later.'});return
            session=None
            try:
                info=authenticate(self.server.config,data)
                session=Session(info);session.start()
            except GatewayError as exc:self.reply(400,{'error':str(exc)})
            except OSError:
                if session:session.stop.set();session.sock.close();session=None
                self.reply(502,{'error':'Unable to open simulator UDP circuit.'})
            finally:self.server.admission.release(account,session)
            if session:self.reply(200,{'key':session.key,'width':session.width,'height':session.height,'agent':session.agent.hex})
            return
        with self.server.session_lock:
            if self.server.session and not self.server.session.closed:
                self.reply(409,{'error':'One test session already active.'}); return
            try:
                info=authenticate(self.server.config,data)
                session=Session(info); self.server.session=session; session.start()
                self.reply(200,{'key':session.key,'width':session.width,'height':session.height,'agent':session.agent.hex})
            except GatewayError as exc: self.reply(400,{'error':str(exc)})
            except OSError: self.reply(502,{'error':'Unable to open simulator UDP circuit.'})

def parse_config(argv=None):
    parser=argparse.ArgumentParser(description='Eclipse world gateway (local by default)')
    parser.add_argument('--login-uri',required=True)
    parser.add_argument('--sim-ip',action='append',required=True)
    parser.add_argument('--port-range',action='append',default=None,help='Allowed UDP range; default 8000-8100 and 9000-9100')
    parser.add_argument('--allow-http',action='store_true',help='Allow insecure HTTP login only for testing')
    parser.add_argument('--caps-origin',action='append',default=[],help='Additional trusted HTTP(S) capability origin, e.g. https://assets.example.org')
    parser.add_argument('--bandwidth-kbps',type=int,default=1500,help='Requested LLUDP budget, 256–3000 kbit/s; server limits still apply')
    parser.add_argument('--no-asset-cache',action='store_true',help='Disable persistent local asset cache')
    parser.add_argument('--port',type=int,default=8765)
    parser.add_argument('--web-dir',type=pathlib.Path,default=None)
    parser.add_argument('--public-origin',help='Opt-in HTTPS origin behind trusted loopback reverse proxy')
    parser.add_argument('--max-sessions',type=int,default=5)
    parser.add_argument('--max-http-requests',type=int,default=64)
    parser.add_argument('--max-asset-transfers',type=int,default=12)
    config=parser.parse_args(argv)
    config.raw_textures=bool(config.public_origin)
    config.relay_key=os.environ.get('ECLIPSE_RELAY_KEY','')
    if not 1<=config.max_sessions<=50 or not 8<=config.max_http_requests<=256 or not 1<=config.max_asset_transfers<=32:parser.error('Invalid relay limits.')
    config.asset_slots=threading.BoundedSemaphore(config.max_asset_transfers)
    if config.public_origin:
        u=urllib.parse.urlsplit(config.public_origin)
        if u.scheme!='https' or not u.hostname or u.username or u.password or u.path or u.query or u.fragment:parser.error('Public origin must be an HTTPS origin without path.')
        if len(config.relay_key)<32 or not config.relay_key.isascii():parser.error('Set ECLIPSE_RELAY_KEY to a secret of at least 32 ASCII characters.')
        config.no_asset_cache=True
    if not 256<=config.bandwidth_kbps<=3000: parser.error("Bandwidth must be 256–3000 kbit/s.")
    config.asset_cache=None if config.no_asset_cache else pathlib.Path(os.environ.get("LOCALAPPDATA") or pathlib.Path.home()/".cache")/"EclipseWebViewer"/"assets-v1"
    try:
        uri=urllib.parse.urlsplit(config.login_uri)
        if uri.scheme not in ('https','http') or not uri.hostname or uri.username or uri.password or uri.query or uri.fragment: raise ValueError()
        if uri.port is not None and not 1<=uri.port<=65535: raise ValueError()
        config.insecure=uri.scheme=='http' and uri.hostname not in ('127.0.0.1','localhost')
        if config.public_origin and config.insecure:parser.error('Public relay refuses remote plaintext grid login. Configure HTTPS or a local loopback login endpoint.')
        if config.insecure and not config.allow_http: parser.error('HTTP grid login is insecure; HTTPS is preferred. Use --allow-http only if you accept the risk.')
        config.sim_ips={str(ipaddress.IPv4Address(ip)) for ip in config.sim_ip}
        config.caps_origins={cap_origin(value) for value in config.caps_origin}
        config.port_ranges=[]
        for value in (config.port_range or ['8000-8100','9000-9100']):
            lo,hi=map(int,value.split('-'))
            if not 1<=lo<=hi<=65535: raise ValueError()
            config.port_ranges.append((lo,hi))
    except (ValueError,TypeError): parser.error('Invalid URI, simulator IP or port range.')
    return config

def main():
    config=parse_config()
    base=pathlib.Path(sys.executable).parent/'web' if getattr(sys,'frozen',False) else pathlib.Path(__file__).resolve().parent.parent/'dist'
    web_dir=config.web_dir or base
    if not config.public_origin and not (web_dir/'index.html').is_file(): raise SystemExit('Web files missing; build the viewer or extract the full archive.')
    if not config.raw_textures:
        print('Initializing local texture decoder (first start may take a moment)...',flush=True)
        warm_texture_decoder()
    server=Gateway(config,web_dir)
    print(('HTTPS relay behind trusted proxy: ' if server.public else 'Local viewer: ')+server.origin+'/',flush=True)
    if config.insecure: print('WARNING: Grid login uses HTTP; password hash can be intercepted and reused.',flush=True)
    print('Ctrl+C to stop the gateway.',flush=True)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally:
        sessions=server.admission.all() if server.public else ([server.session] if server.session else [])
        for session in sessions:session.stop.set()
        for session in sessions:
            if session.thread:session.thread.join(timeout=3)
        server.server_close()

if __name__=='__main__': main()






