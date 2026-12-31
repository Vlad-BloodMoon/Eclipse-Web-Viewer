"""Session-scoped CAPS transport and local JPEG2000 conversion.

OpenSimulator's seed capability is required before recent simulators send
initial scene data. Only the login-returned seed and the named asset
capabilities it returns may be contacted. No arbitrary URL proxy.
"""
from environment import environment_snapshot, MAX_ENV
import base64, struct, zlib, collections, hashlib, http.client, io, os, pathlib, re, socket, threading, time, urllib.error, urllib.parse, urllib.request, uuid, xml.etree.ElementTree as ET

MAX_ASSET=16*1024*1024
MAX_CAPS=256*1024
MAX_MATERIAL=256*1024
CONCURRENT_ASSETS=4
RAW_CONCURRENT_ASSETS=10
DISK_LIMIT=512*1024*1024
DISK_FILES=4096
CAP_NAMES=('GetTexture','GetMesh','GetMesh2','ViewerAsset','ExtEnvironment','EnvironmentSettings','RenderMaterials','EventQueueGet')
class AssetError(Exception): pass
class AssetBusy(AssetError): pass
class AssetTimeout(AssetError): pass
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None

def origin(url):
    u=urllib.parse.urlsplit(url)
    if u.scheme not in ('http','https') or not u.hostname or u.username or u.password or u.fragment:
        raise ValueError('Invalid capability URI')
    return (u.scheme,u.hostname.lower(),u.port or (443 if u.scheme=='https' else 80))

def checked_url(config,url):
    if not isinstance(url,str) or len(url)>4096: raise AssetError('Invalid capability URI.')
    try:
        proto,host,port=origin(url)
        if proto=='http' and not config.allow_http and host not in ('127.0.0.1','localhost'): raise ValueError()
        if (proto,host,port) not in config.caps_origins:
            # Only configured simulator IPs or the explicitly chosen login
            # hostname, on configured simulator ports. No arbitrary DNS host.
            if host not in config.sim_ips and host!=urllib.parse.urlsplit(config.login_uri).hostname.lower(): raise ValueError()
            if not any(lo<=port<=hi for lo,hi in config.port_ranges): raise ValueError()
        return url
    except (ValueError,TypeError):
        try: proto,host,port=origin(url); label=f'{proto}://{host}:{port}'
        except (ValueError,TypeError): label='invalid origin'
        raise AssetError('Capability origin rejected: '+label+'. Configure --caps-origin only if trusted.') from None

def read_limited(response,limit,deadline_at=None,sock=None):
    if response.headers.get('Content-Encoding','identity').lower()!='identity':
        raise AssetError('Unexpected compressed HTTP transport.')
    length=response.headers.get('Content-Length')
    if length is not None:
        length=int(length)
        if length<0 or length>limit: raise AssetError('Asset exceeds size limit.')
        if length==0:return b''
    out=bytearray(); end=min(time.monotonic()+15,deadline_at) if deadline_at is not None else time.monotonic()+15
    while True:
        remaining=end-time.monotonic()
        if remaining<=0: raise AssetTimeout('Asset transfer timed out.')
        if sock is not None and sock.fileno()>=0:
            # Windows may not interrupt an already-blocked recv on shutdown.
            # Give every actual read the remaining time as a socket timeout.
            sock.settimeout(min(7,remaining))
        read=getattr(response,'read1',response.read) if sock is not None else response.read
        chunk=read(min(65536,limit+1-len(out)))
        if not chunk:
            if length is not None and len(out)!=length: raise AssetError('Truncated asset response.')
            return bytes(out)
        out.extend(chunk)
        if len(out)>limit: raise AssetError('Asset exceeds size limit.')
        if length is not None and len(out)==length:return bytes(out)

class AssetConnectionPool:
    """Session-local idle CAPS connections; no credentials or cross-session reuse."""
    def __init__(self,max_idle=RAW_CONCURRENT_ASSETS,ttl=10):
        self.max_idle=max_idle;self.ttl=ttl;self.lock=threading.Lock();self.idle=[];self.closed=False
        self.opened=0;self.reused=0
    def take(self,key):
        with self.lock:
            now=time.monotonic();keep=[];found=None
            for origin_key,conn,stamp in self.idle:
                if now-stamp>self.ttl or not conn.sock:conn.close()
                elif origin_key==key and found is None:found=conn;self.reused+=1
                else:keep.append((origin_key,conn,stamp))
            self.idle=keep
            if found is None:self.opened+=1
            return found
    def put(self,key,conn):
        with self.lock:
            if self.closed or not conn.sock or len(self.idle)>=self.max_idle:conn.close()
            else:self.idle.append((key,conn,time.monotonic()))
    def close(self):
        with self.lock:
            self.closed=True
            for _,conn,_ in self.idle:conn.close()
            self.idle.clear()

def bounded_asset_get(config,target,deadline=12,limit=MAX_ASSET,body=None,pool=None):
    """No redirects or proxies; trusted origin and bounded response on every
    request. Reuse an idle connection only after a fully consumed response.
    Retry one stale keep-alive GET within the original time budget."""
    u=urllib.parse.urlsplit(checked_url(config,target))
    key=origin(target);proto,host,port=key;end=time.monotonic()+deadline
    for attempt in range(2):
        remaining=end-time.monotonic()
        if remaining<=0:raise AssetTimeout('Asset deadline exceeded.')
        conn=pool.take(key) if pool else None
        reused=conn is not None
        if not reused:conn=(http.client.HTTPSConnection if proto=='https' else http.client.HTTPConnection)(host,port,timeout=min(7,remaining))
        timer=None;expired=threading.Event();reusable=False;retry=False
        try:
            if conn.sock is None:conn.connect()
            sock=conn.sock;remaining=end-time.monotonic()
            if remaining<=0:raise AssetTimeout('Asset deadline exceeded.')
            sock.settimeout(min(7,remaining))
            def expire():
                expired.set()
                try:sock.shutdown(socket.SHUT_RDWR)
                except OSError:pass
            timer=threading.Timer(remaining,expire);timer.daemon=True;timer.start()
            path=urllib.parse.urlunsplit(('', '',u.path or '/',u.query,''))
            headers={'Accept-Encoding':'identity','Connection':'keep-alive' if pool else 'close'}
            if body is not None:headers['Content-Type']='application/llsd+xml'
            conn.request('POST' if body is not None else 'GET',path,body=body,headers=headers)
            with conn.getresponse() as response:
                if response.status not in (200,206):raise urllib.error.HTTPError(target,response.status,'Asset HTTP status',None,None)
                data=read_limited(response,limit,deadline_at=end,sock=sock)
                reusable=bool(pool and not response.will_close and response.isclosed() and conn.sock)
            if expired.is_set():raise AssetTimeout('Asset deadline exceeded.')
            return data
        except (AssetError,TimeoutError,ConnectionError,http.client.HTTPException) as exc:
            if expired.is_set() or isinstance(exc,TimeoutError):raise AssetTimeout('Asset deadline exceeded.') from None
            if reused and not attempt and body is None and isinstance(exc,(ConnectionError,http.client.RemoteDisconnected)):
                retry=True
            else:raise
        finally:
            # Join before handing the socket to another request: a pending
            # deadline callback must never shut down a subsequent transfer.
            if timer:timer.cancel();timer.join()
            if reusable and not expired.is_set() and not retry:pool.put(key,conn)
            else:conn.close()
    raise AssetError('Asset transfer failed.')

def material_request(ident):
    # Read-only RenderMaterials POST: binary LLSD array of binary UUIDs,
    # zlib inside XML LLSD. Never use PUT or the unbounded all-materials GET.
    raw=b'['+struct.pack('>i',1)+b'b'+struct.pack('>i',16)+ident.bytes+b']'
    return b'<llsd><map><key>Zipped</key><binary encoding="base64">'+base64.b64encode(zlib.compress(raw))+b'</binary></map></llsd>'

def material_response(raw):
    if len(raw)>MAX_MATERIAL or b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise AssetError('Invalid material response.')
    try:
        root=ET.fromstring(raw)
        if root.tag!='llsd' or len(root)!=1 or root[0].tag!='map': raise ValueError()
        fields=list(root[0])
        if len(fields)!=2 or fields[0].tag!='key' or fields[0].text!='Zipped' or fields[1].tag!='binary': raise ValueError()
        data=base64.b64decode(''.join((fields[1].text or '').split()),validate=True)
        if not data or len(data)>MAX_MATERIAL: raise ValueError()
        # Browser checks decompressed size and matches UUID to response.
        return data
    except (ValueError,ET.ParseError) as exc: raise AssetError('Invalid material response.') from exc

def parse_caps(data):
    if len(data)>MAX_CAPS or b'<!DOCTYPE' in data.upper() or b'<!ENTITY' in data.upper():
        raise AssetError('Invalid CAPS response.')
    root=ET.fromstring(data)
    if root.tag!='llsd' or len(root)!=1 or root[0].tag!='map': raise AssetError('Invalid CAPS response.')
    fields=list(root[0]); result={}
    if len(fields)%2: raise AssetError('Invalid CAPS map.')
    for key,value in zip(fields[::2],fields[1::2]):
        if key.tag=='key' and key.text in CAP_NAMES and value.tag in ('string','uri') and value.text:
            result[key.text]=value.text
    return result

def warm_texture_decoder():
    # Load the native OpenJPEG/Pillow plugins once, before the HTTP listener
    # accepts concurrent work (not four first imports inside asset requests).
    from PIL import Image,features,Jpeg2KImagePlugin,PngImagePlugin,JpegImagePlugin
    if not features.check('jpg_2000'): raise AssetError('JPEG2000 decoder missing.')
    # Exercise native codec paths once with a tiny synthetic image.
    fixture=io.BytesIO();Image.new('RGB',(8,8),(100,120,140)).save(fixture,format='JPEG2000')
    texture_png(fixture.getvalue())
    return Image

def texture_alpha(data):
    # Existing RGBA PNG cache files may contain transparency. New opaque
    # textures use RGB PNG and can skip the translucent rendering pass.
    return 'opaque' if data.startswith(b'\x89PNG\r\n\x1a\n') and len(data)>25 and data[25]==2 else 'possible'

def texture_png(data,sculpt=False,data_map=False):
    from PIL import Image
    with Image.open(io.BytesIO(data),formats=['JPEG2000','PNG','JPEG']) as image:
        if image.width<1 or image.height<1 or image.width*image.height>16*1024*1024:
            raise AssetError('Texture exceeds pixel limit.')
        if sculpt:
            # RGB encodes geometry, never premultiply it by an alpha channel.
            converted=image.convert('RGB')
            converted.thumbnail((128,128),Image.Resampling.NEAREST)
        elif data_map:
            # Material channels carry independent numerical data (including A).
            # Do not let Pillow premultiply RGB by specular/environment alpha.
            rgba=image.convert("RGBA"); factor=min(1.,1024/max(rgba.size))
            size=tuple(max(1,round(n*factor)) for n in rgba.size)
            converted=Image.merge("RGBA",tuple(ch.resize(size,Image.Resampling.LANCZOS) for ch in rgba.split()))
        else:
            image.thumbnail((1024,1024),Image.Resampling.LANCZOS)
            rgba=image.convert('RGBA')
            converted=rgba.convert('RGB') if rgba.getchannel('A').getextrema()==(255,255) else rgba
        converted.info.clear();out=io.BytesIO(); converted.save(out,format='PNG',compress_level=1)
        return out.getvalue()

class DiskCache:
    """Bounded local cache of immutable assets, isolated by grid and avatar.
    No credentials, capability URLs or session tokens are stored.
    """
    def __init__(self,root,scope):
        self.root=pathlib.Path(root); self.scope=hashlib.sha256(scope.encode()).hexdigest()
        self.lock=threading.Lock(); self.index=None; self.total=0
    def path(self,kind,ident):
        return self.root/(self.scope+'-'+kind+'-'+ident+'.bin')
    def load_index(self):
        if self.index is not None: return
        self.root.mkdir(parents=True,exist_ok=True,mode=0o700)
        files=[]
        for entry in self.root.iterdir():
            if re.fullmatch(r'[0-9a-f]{64}-(texture|data|mesh|sculpt|legacy|pbr)-[0-9a-f]{32}\.bin',entry.name):
                try:
                    st=entry.stat(); files.append((st.st_mtime_ns,entry,st.st_size))
                except OSError: pass
        self.index=collections.OrderedDict((entry,size) for _,entry,size in sorted(files))
        self.total=sum(self.index.values()); self.trim()
    def remember(self,path,size):
        self.total-=self.index.pop(path,0)
        self.index[path]=size; self.total+=size
    def trim(self):
        # Only the initial opening scans the directory. All later updates use
        # the in-memory LRU index; a disk error never blocks asset delivery.
        for path in list(self.index):
            if self.total<=DISK_LIMIT and len(self.index)<=DISK_FILES: break
            try: path.unlink(missing_ok=True)
            except OSError: continue
            self.total-=self.index.pop(path)
    def get(self,kind,ident):
        try:
            path=self.path(kind,ident)
            with self.lock:
                self.load_index()
                with path.open('rb') as f: data=f.read(MAX_ASSET+1)
                if not data or len(data)>MAX_ASSET: return None
                os.utime(path,None);self.remember(path,len(data))
                return data
        except OSError: return None
    def put(self,kind,ident,data):
        if not data or len(data)>MAX_ASSET: return
        try:
            with self.lock:
                self.load_index()
                path=self.path(kind,ident)
                temp=path.with_suffix('.'+uuid.uuid4().hex+'.tmp')
                try:
                    with temp.open('xb') as f: f.write(data)
                    os.replace(temp,path)
                finally: temp.unlink(missing_ok=True)
                self.remember(path,len(data)); self.trim()
        except OSError: pass

class Assets:
    def __init__(self,config,seed,agent=None):
        self.config=config; self.seed=seed; self.caps={}; self.region_caps={}; self.ready=False; self.lock=threading.Lock()
        self.connections=AssetConnectionPool() if getattr(config,"raw_textures",False) else None
        self.slots=threading.BoundedSemaphore(min(getattr(config,"max_asset_transfers",RAW_CONCURRENT_ASSETS),RAW_CONCURRENT_ASSETS) if getattr(config,"raw_textures",False) else CONCURRENT_ASSETS); self.cache=collections.OrderedDict(); self.bytes=0
        self.disk=DiskCache(config.asset_cache,config.login_uri+"|"+str(agent)) if agent and getattr(config,"asset_cache",None) else None
        self.disk_hits=0; self.downloads=0; self.transfer_seconds=0.; self.decode_seconds=0.; self.download_bytes=0; self.attempts=0; self.fetch_errors=0; self.decode_count=0; self.decoding=0; self.busy=0; self.error_types=collections.Counter();self.fallback_attempts=0;self.fallback_recovered=0
        self.opener=urllib.request.build_opener(NoRedirect(),urllib.request.ProxyHandler({}))
    def close(self):
        if self.connections:self.connections.close()
    def metrics(self):
        with self.lock:
            return dict(attempts=self.attempts,errors=self.fetch_errors,downloads=self.downloads,transferMs=round(1000*self.transfer_seconds/max(1,self.downloads)),decodeMs=round(1000*self.decode_seconds/max(1,self.decode_count)),decoding=self.decoding,busy=self.busy,downloadBytes=self.download_bytes,errorTypes=dict(self.error_types),fallbackAttempts=self.fallback_attempts,fallbackRecovered=self.fallback_recovered,capsConnectionsOpened=self.connections.opened if self.connections else 0,capsConnectionsReused=self.connections.reused if self.connections else 0)
    def negotiate(self):
        if not self.seed: raise AssetError('Grid returned no seed capability.')
        url=checked_url(self.config,self.seed)
        body=('<llsd><array>'+''.join('<string>'+n+'</string>' for n in CAP_NAMES)+'</array></llsd>').encode()
        req=urllib.request.Request(url,body,{'Content-Type':'application/llsd+xml','Accept':'application/llsd+xml','Accept-Encoding':'identity'})
        with self.opener.open(req,timeout=10) as response:
            result=parse_caps(read_limited(response,MAX_CAPS))
        caps={}
        for name,value in result.items():
            try: caps[name]=checked_url(self.config,value)
            except AssetError: pass
        with self.lock:
            self.caps=caps; self.ready=True
        return sorted(caps)
    def environment(self):
        for name in ('ExtEnvironment','EnvironmentSettings'):
            with self.lock: cap=self.caps.get(name)
            if not cap: continue
            try:
                result=environment_snapshot(bounded_asset_get(self.config,cap,deadline=8,limit=MAX_ENV))
                if result: return result
            except Exception: pass
        return None

    def default_environment(self):
        # OpenSim EnvironmentModule's built-in More Daylight day-cycle UUID.
        # No client-controlled identifier or URL; use the negotiated cap only.
        with self.lock: cap=self.caps.get('ViewerAsset')
        if not cap:return None
        try:
            url=urllib.parse.urlsplit(cap)
            query=urllib.parse.parse_qsl(url.query,keep_blank_values=True)
            query.append(('settings_id','5646d39e-d3d7-6aff-ed71-30fc87d64a92'))
            target=urllib.parse.urlunsplit(url._replace(query=urllib.parse.urlencode(query)))
            raw=bounded_asset_get(self.config,target,deadline=8,limit=MAX_ENV)
            return environment_snapshot(raw,default_asset=True)
        except Exception:return None

    def set_region_caps(self,key,caps):
        with self.lock:
            self.region_caps[key]=None if caps is None else dict(caps)

    def remove_region_caps(self,key):
        with self.lock:self.region_caps.pop(key,None)

    def get(self,kind,id,region=None):
        if kind not in ('texture','data','mesh','sculpt','legacy','pbr'): raise AssetError('Unknown asset type.')
        ident=uuid.UUID(id)
        if not ident.int: raise AssetError('Null asset ID.')
        key=(kind,ident.hex)
        raw_mode=getattr(self.config,'raw_textures',False)
        with self.lock:
            if region is not None and region not in self.region_caps:raise AssetError('Unknown active region.')
            if key in self.cache:
                self.cache.move_to_end(key); return self.cache[key]
            if not self.ready: raise AssetError('CAPS not ready.')
            route_sets=[self.caps]
            if region is not None:
                child=self.region_caps[region]
                if child is None:raise AssetBusy('Region capabilities pending.')
                route_sets.insert(0,child)
            routes=[]
            for caps in route_sets:
                if kind=='legacy': candidates=[caps.get('RenderMaterials')]
                elif kind=='pbr': candidates=[caps.get('ViewerAsset')]
                else:
                    primary=caps.get('GetTexture') if kind in ('texture','sculpt','data') else caps.get('GetMesh2') or caps.get('GetMesh')
                    candidates=[primary,caps.get('ViewerAsset')]
                for endpoint in candidates:
                    if endpoint and endpoint not in routes:routes.append(endpoint)
        if not routes: raise AssetError('Grid did not grant this asset capability.')
        cached=self.disk.get(*key) if self.disk else None
        if cached is not None:
            with self.lock: self.disk_hits+=1
            return cached
        if not self.slots.acquire(blocking=False):
            with self.lock:self.busy+=1
            raise AssetBusy('Asset loader busy.')
        global_slots=getattr(self.config,'asset_slots',None)
        if global_slots and not global_slots.acquire(blocking=False):
            self.slots.release();raise AssetBusy('Relay asset loader busy.')
        try:
            start=time.monotonic()
            def download(endpoint):
                remaining=12-(time.monotonic()-start)
                if remaining<=0:raise AssetTimeout('Asset route deadline exceeded.')
                if kind=='legacy':
                    with self.lock:self.attempts+=1
                    return material_response(bounded_asset_get(self.config,endpoint,deadline=remaining,limit=MAX_MATERIAL,body=material_request(ident),**({"pool":self.connections} if self.connections else {})))
                url=urllib.parse.urlsplit(endpoint)
                query=urllib.parse.parse_qsl(url.query,keep_blank_values=True)
                query.append(('material_id' if kind=='pbr' else 'texture_id' if kind in ('texture','sculpt','data') else 'mesh_id',str(ident)))
                target=urllib.parse.urlunsplit(url._replace(query=urllib.parse.urlencode(query)))
                with self.lock:self.attempts+=1
                return bounded_asset_get(self.config,target,deadline=remaining,limit=MAX_MATERIAL if kind=='pbr' else MAX_ASSET,**({'pool':self.connections} if self.connections else {}))
            for i,endpoint in enumerate(routes):
                # Only a missing asset permits another granted route; denials,
                # timeouts, redirects and invalid responses never fall through.
                if i:
                    with self.lock:self.fallback_attempts+=1
                try:raw=download(endpoint)
                except urllib.error.HTTPError as exc:
                    if exc.code!=404 or i==len(routes)-1:raise
                else:
                    if i:
                        with self.lock:self.fallback_recovered+=1
                    break
            transferred=time.monotonic()
            with self.lock:
                self.downloads+=1; self.transfer_seconds+=transferred-start; self.download_bytes+=len(raw); self.decoding+=int(not raw_mode and kind in ('texture','sculpt','data'))
            try:
                data=texture_png(raw,sculpt=kind=='sculpt',data_map=kind=='data') if not raw_mode and kind in ('texture','sculpt','data') else raw
            finally:
                if not raw_mode and kind in ('texture','sculpt','data'):
                    with self.lock:
                        self.decoding-=1;self.decode_count+=1;self.decode_seconds+=time.monotonic()-transferred
            if len(data)>MAX_ASSET: raise AssetError('Converted asset exceeds size limit.')
            if raw_mode:return data
            with self.lock:
                if key not in self.cache:
                    self.cache[key]=data; self.bytes+=len(data)
                while self.bytes>96*1024*1024 or len(self.cache)>512:
                    _,old=self.cache.popitem(last=False); self.bytes-=len(old)
            if self.disk: self.disk.put(*key,data)
            return data
        except Exception as exc:
            reason=f'HTTP {exc.code}' if isinstance(exc,urllib.error.HTTPError) else 'timeout' if isinstance(exc,AssetTimeout) else 'asset validation' if isinstance(exc,AssetError) else 'decode/transport'
            with self.lock: self.fetch_errors+=1;self.error_types[kind+' '+reason]+=1
            raise
        finally:
            if global_slots:global_slots.release()
            self.slots.release()







