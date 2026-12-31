"""Loopback HTTP test data only: real gateway wire shapes, no external grid."""
import base64, io, json, struct, threading, time, urllib.parse, zlib, os
from PIL import Image

WELCOME=os.environ.get("ECLIPSE_FIXTURE_WELCOME")=="1"
N=846 if WELCOME else 800; MESHES=574 if WELCOME else 800; TEXTURES=N
SCULPTS=116 if WELCOME else 0
def ident(i):return i.to_bytes(16,'big')
def u32(i):return struct.pack('<I',i)
def vec(*v):return struct.pack('<3f',*v)
def blob(b,n):return len(b).to_bytes(n,'little')+b
def llsd(v):
    if isinstance(v,bytes):return b'b'+struct.pack('>I',len(v))+v
    if isinstance(v,bool):return b'1' if v else b'0'
    if isinstance(v,int):return b'i'+struct.pack('>i',v)
    if isinstance(v,float):return b'r'+struct.pack('>d',v)
    if isinstance(v,list):return b'['+struct.pack('>I',len(v))+b''.join(map(llsd,v))+b']'
    if isinstance(v,dict):return b'{'+struct.pack('>I',len(v))+b''.join(b'k'+struct.pack('>I',len(k))+k.encode()+llsd(x) for k,x in v.items())+b'}'
    raise TypeError(type(v))
def make_mesh():
    pos=[];normal=[];uv=[];indices=[]
    for y in range(17):
        for x in range(17):
            u=round(x*65535/16);v=round(y*65535/16)
            pos.extend((u,v,32768));normal.extend((32768,32768,65535));uv.extend((u,v))
    for y in range(16):
        for x in range(16):
            a=y*17+x;b=a+1;c=a+17;d=c+1;indices.extend((a,b,c,b,d,c))
    def us(v):return struct.pack('<'+'H'*len(v),*v)
    payload=zlib.compress(llsd([dict(NoGeometry=True),dict(Position=us(pos),Normal=us(normal),TexCoord0=us(uv),TriangleList=us(indices),PositionDomain=dict(Min=[-.5,-.5,-.5],Max=[.5,.5,.5]))]))
    return b'<?llsd/binary?>\n'+llsd(dict(high_lod=dict(offset=0,size=len(payload))))+payload
def make_texture(w=512):
    # Opaque RGB with spatial variation (not a single-pixel image).
    img=Image.frombytes('RGB',(w,w),bytes((v for y in range(w) for x in range(w) for v in ((x*13+y*3)%256,(x*7+y*11)%256,(x+y*17)%256))))
    out=io.BytesIO();img.save(out,format='JPEG2000');return out.getvalue()
def packet(i):
    tex=ident(10000+i%TEXTURES)
    te=tex+b'\0'+b'\0'*4+b'\0' # default color white, alpha one
    extra=b'\x01'+struct.pack('<HI',0x30,17)+(ident(20000+i-N)+b'\x01' if i>=N else ident(1000+i%MESHES)+b'\x05')
    shape=bytes([16])+struct.pack('<HH',0,0)+bytes([100,100]+[0]*9)+bytes([1])+b'\0'*6
    data=ident(50000+i)+u32(i+1)+bytes([9,0])+b'\0'*6+vec(1.8,1.8,1.8)+vec(89+(i%40)*2,109+(i//40)*2,25.5)+vec(0,0,0)+u32(0)+b'\0'*16+extra+shape+blob(te,4)
    return u32(0)+blob(data,2)
def events():
    data=[dict(type='region',name='Dense fixture',water=20,terrain=None),dict(type='caps',ready=True,names=['GetMesh2','GetTexture']),dict(type='position',position=[128,128,26],heading=0),dict(type='terrain',layer=76,data='CAEQTBEAAMhBAAAAJhA=')]
    shared={'source':'Fixture shared EEP','sun_rotation':[0,0.70710678,0,0.70710678],'moon_rotation':[0,-0.70710678,0,0.70710678],'moon_scale':20,'moon_brightness':0.8,'cloud_shadow':0}
    default={'source':'OpenSim default day cycle','cycle':{'length':14400,'phase':0,'altitudes':[1000,2000,3000],'tracks':[[],[[0,{'sun_rotation':[0,0,0,1]}],[0.25,{'sun_rotation':[0,-0.70710678,0,0.70710678]}],[0.5,{'sun_rotation':[0,1,0,0]}],[0.75,{'sun_rotation':[0,0.70710678,0,0.70710678]}]],[],[],[]]}}
    data.extend([dict(type='environment',settings=shared),dict(type='default-environment',settings=default)])
    for start in range(0,N+SCULPTS,100):
        batch=[packet(i) for i in range(start,min(start+100,N+SCULPTS))]
        data.append(dict(type='objects',messageId=13,data=base64.b64encode(b'\0'*10+bytes([len(batch)])+b''.join(batch)).decode()))
    return data

class DenseFixture:
    def __init__(self):
        self.events=events();self.mesh=make_mesh();self.texture=make_texture();self.large=make_texture(1024) if WELCOME else None;self.sculpt=make_texture(128) if WELCOME else None
        self.lock=threading.Lock();self.sent=False;self.closed=False;self.calls=0;self.logins=0;self.bytes=0;self.active=0;self.peak=0;self.first100mesh=0;self.finished=0;self.control_history=[];self.last_view=None
    def handle(self,handler,method):
        path=urllib.parse.urlsplit(handler.path).path
        if not path.startswith('/dist/api/'):return False
        route=path.removeprefix('/dist/api/')
        def reply(data,status=200,ctype='application/json'):
            raw=json.dumps(data).encode() if ctype=='application/json' else data
            if WELCOME and ctype=='application/octet-stream':time.sleep(.05)
            handler.send_response(status);handler.send_header('Content-Type',ctype);handler.send_header('Content-Length',str(len(raw)));handler.end_headers()
            if WELCOME and ctype=='application/octet-stream':
                half=len(raw)//2;handler.wfile.write(raw[:half]);handler.wfile.flush();time.sleep(.072);handler.wfile.write(raw[half:])
            else:handler.wfile.write(raw)
        if method=='POST':
            n=int(handler.headers.get('Content-Length','0'));body=handler.rfile.read(n)
            if route=='login':
                with self.lock:self.sent=False;self.closed=False;self.logins+=1
                reply(dict(key='local-fixture',width=256,height=256,agent='a'*32))
            elif route=='logout':
                with self.lock:self.closed=True
                reply({})
            elif route in ('view','controls'):
                payload=json.loads(body)
                with self.lock:
                    if route=='controls':self.control_history=(self.control_history+[payload])[-32:]
                    else:self.last_view=payload
                reply({})
            else:reply({},404)
        elif route=='config':
            if WELCOME:time.sleep(.4)
            reply(dict(gateway='world-alpha-21',loginUri='http://fixture.invalid:8002/',insecure=False,publicRelay=True,rawTextures=True,assetConcurrency=10 if WELCOME else 6,bandwidthKbps=1500))
        elif route=='grid-info':reply(dict(gridname='Dense fixture'))
        elif route=='events':
            with self.lock:
                result=[] if self.sent or self.closed else self.events;self.sent=True;closed=self.closed;calls=self.calls
            if not result:time.sleep(.03)
            reply(dict(events=result,closed=closed,backlog=0,dropped=0,cacheMisses=0,assetMetrics=dict(downloads=calls,attempts=calls,downloadBytes=self.bytes)))
        elif route=='fixture-stats':
            with self.lock:reply(dict(calls=self.calls,bytes=self.bytes,logins=self.logins,objects=N,meshes=MESHES,textures=TEXTURES,sculpts=SCULPTS,peak=self.peak,first100mesh=self.first100mesh,controls=self.control_history,view=self.last_view))
        elif route.startswith('asset/'):
            parts=route.split('/')
            if len(parts)!=3 or parts[1] not in ('mesh','texture','sculpt'):reply({},404);return True
            kind=parts[1]; ident=int(parts[2],16)
            raw=self.mesh if kind=='mesh' else self.sculpt if kind=='sculpt' and WELCOME else self.large if WELCOME and ident%4==0 else self.texture
            with self.lock:self.calls+=1;self.bytes+=len(raw);self.active+=1;self.peak=max(self.peak,self.active)
            try:reply(raw,ctype='application/octet-stream')
            finally:
                with self.lock:
                    self.active-=1;self.finished+=1
                    if self.finished<=100 and kind=='mesh':self.first100mesh+=1
        else:reply({},404)
        return True
