"""Read-only, bounded LLSD environment snapshot. No asset URLs or arbitrary
server-provided fields are forwarded into the browser."""
import math, re, time, uuid, xml.etree.ElementTree as ET

MAX_ENV=1024*1024

def parse_llsd(data):
    if len(data)>MAX_ENV or b'<!DOCTYPE' in data.upper() or b'<!ENTITY' in data.upper(): raise ValueError('Invalid environment LLSD')
    root=ET.fromstring(data)
    if root.tag!='llsd' or len(root)!=1: raise ValueError('Invalid environment root')
    count=0
    def read(node,depth=0):
        nonlocal count
        count+=1
        if depth>20 or count>20000: raise ValueError('Environment LLSD limits')
        if node.tag=='map':
            children=list(node)
            if len(children)%2 or any(k.tag!='key' for k in children[::2]): raise ValueError('Invalid environment map')
            return {(k.text or ''):read(v,depth+1) for k,v in zip(children[::2],children[1::2])}
        if node.tag=='array': return [read(n,depth+1) for n in node]
        if node.tag in ('real','integer'):
            n=float(node.text or 0)
            if not math.isfinite(n): raise ValueError('Invalid environment number')
            return n
        if node.tag=='boolean':
            value=(node.text or '').strip().lower()
            if value not in ('','0','1','true','false'): raise ValueError('Invalid LLSD boolean')
            return value in ('1','true')
        if node.tag in ('string','uuid'): return node.text or ''
        return None
    return read(root[0])

def parse_settings_notation(data):
    """Bounded LLSD notation subset for OpenSim's built-in settings asset.
    Reject unsupported representations, duplicate keys and trailing data.
    """
    if len(data)>MAX_ENV: raise ValueError('Settings size')
    source=data.decode('utf-8-sig')
    header='<? llsd/notation ?>'
    if not source.startswith(header): raise ValueError('Settings notation header')
    pos=len(header);count=0
    number=re.compile(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?')
    ident=re.compile(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}')
    def space():
        nonlocal pos
        while pos<len(source) and source[pos].isspace():pos+=1
    def take(char):
        nonlocal pos
        space()
        if pos<len(source) and source[pos]==char:pos+=1;return True
        return False
    def require(char):
        if not take(char):raise ValueError('Settings delimiter')
    def string():
        nonlocal pos
        space()
        if pos>=len(source) or source[pos] not in ("'",'"'):raise ValueError('Settings string')
        quote=source[pos];pos+=1;out=[]
        while pos<len(source):
            ch=source[pos];pos+=1
            if ch==quote:return ''.join(out)
            if ch=='\\':
                if pos>=len(source):break
                ch=source[pos];pos+=1
                if ch not in ("'",'"','\\','n','r','t'):raise ValueError('Settings escape')
                ch={'n':'\n','r':'\r','t':'\t'}.get(ch,ch)
            out.append(ch)
        raise ValueError('Settings unclosed string')
    def read(depth=0):
        nonlocal pos,count
        count+=1
        if depth>20 or count>20000:raise ValueError('Settings limits')
        space()
        if pos>=len(source):raise ValueError('Settings truncated')
        if take('{'):
            result={}
            if take('}'):return result
            while True:
                k=string();require(':')
                if k in result:raise ValueError('Settings duplicate key')
                result[k]=read(depth+1)
                if take('}'):return result
                require(',')
        if take('['):
            result=[]
            if take(']'):return result
            while True:
                result.append(read(depth+1))
                if take(']'):return result
                require(',')
        ch=source[pos]
        if ch in ("'",'"'):return string()
        if ch=='!':pos+=1;return None
        if ch in ('r','i'):
            pos+=1;m=number.match(source,pos)
            if not m:raise ValueError('Settings number')
            pos=m.end();v=float(m.group())
            if not math.isfinite(v):raise ValueError('Settings number')
            return v
        if ch=='u':
            pos+=1;m=ident.match(source,pos)
            if not m:raise ValueError('Settings UUID')
            pos=m.end();return m.group()
        for token,value in (('true',True),('false',False),('1',True),('0',False)):
            if source.startswith(token,pos):pos+=len(token);return value
        raise ValueError('Unsupported settings notation')
    value=read();space()
    if pos!=len(source):raise ValueError('Settings trailing data')
    return value

def vec(obj,key,n=3):
    v=obj.get(key)
    if not isinstance(v,list) or len(v)<n or any(type(x) not in (int,float) or not math.isfinite(x) or abs(x)>10000 for x in v[:n]): return None
    return v[:n]

# Only known renderer fields are copied. UUIDs are validated, never URLs.
SKY_VECTORS={'horizon':('blue_horizon',3),'density':('blue_density',3),'ambient':('ambient',3),
    'sunlight':('sunlight_color',3),'sun_rotation':('sun_rotation',4),'moon_rotation':('moon_rotation',4),
    'cloud_color':('cloud_color',3),'cloud_density':('cloud_pos_density1',3),
    'cloud_detail':('cloud_pos_density2',3),'cloud_scroll':('cloud_scroll_rate',2),'glow':('glow',3)}
SKY_SCALARS=('cloud_scale','cloud_shadow','cloud_variance','haze_horizon','haze_density',
    'density_multiplier','distance_multiplier','max_y','gamma','sun_scale','moon_scale','moon_brightness','star_brightness','moisture_level','ice_level','droplet_radius')
WATER_VECTORS={'water':('water_fog_color',3),'normal_scale':('normal_scale',3),
    'wave1':('wave1_direction',2),'wave2':('wave2_direction',2)}
WATER_SCALARS=('water_fog_density','fresnel_scale','fresnel_offset','scale_above','scale_below')

def finite(v,low=-10000,high=10000):
    return type(v) in (float,int) and math.isfinite(v) and low<=v<=high

def asset_id(v):
    try:
        u=uuid.UUID(v)
        return u.hex if u.int else None
    except (ValueError,TypeError,AttributeError): return None

def clean_frame(frame,kind,legacy=False):
    result={}
    if legacy and kind=='sky':
        # Legacy WindLight scalar controls were sometimes serialized as arrays.
        # EEP stores the controls as real values and scroll as signed velocity.
        frame=dict(frame)
        for key in ('density_multiplier','distance_multiplier','haze_density','haze_horizon','cloud_scale','cloud_shadow','gamma','max_y'):
            value=frame.get(key)
            if isinstance(value,list) and value and finite(value[0]): frame[key]=value[0]
        scroll=vec(frame,'cloud_scroll_rate',2)
        if scroll is not None:
            enabled=frame.get('enable_cloud_scroll')
            frame['cloud_scroll_rate']=[v-10 if not isinstance(enabled,list) or len(enabled)<2 or enabled[i] not in (False,0) else 0 for i,v in enumerate(scroll)]
        if finite(frame.get('star_brightness'),0,2): frame['star_brightness']*=250
    if kind=='sky' and isinstance(frame.get('legacy_haze'),dict):
        # Preserve the pre-Alpha14 flat/default palette for regression comparison.
        result['compat_haze']=True
        for name,key,default in [('horizon','blue_horizon',[.52,.75,.86]),('density','blue_density',[.18,.38,.68])]:
            result['compat_'+name]=vec(frame,key,3) or default
        for name,default in [('haze_horizon',.15),('haze_density',.12)]:
            result['compat_'+name]=frame[name] if finite(frame.get(name)) else default
        # EEP stores legacy atmospheric fields in this nested map. As in
        # viewers, a present nested setting takes precedence over flat values.
        frame=dict(frame)
        for key in ('ambient','blue_horizon','blue_density','haze_horizon','haze_density','density_multiplier','distance_multiplier'):
            if key in frame['legacy_haze']: frame[key]=frame['legacy_haze'][key]
    if kind=='water':
        frame=dict(frame)
        for key,alias in {'water_fog_color':'waterFogColor','water_fog_density':'waterFogDensity',
            'normal_map':'normalMap','normal_scale':'normScale','wave1_direction':'wave1Dir',
            'wave2_direction':'wave2Dir','fresnel_scale':'fresnelScale','fresnel_offset':'fresnelOffset'}.items():
            if key not in frame and alias in frame: frame[key]=frame[alias]
    vectors=SKY_VECTORS if kind=='sky' else WATER_VECTORS
    for name,(key,n) in vectors.items():
        v=vec(frame,key,n)
        if v is not None: result[name]=v
    for name in SKY_SCALARS if kind=='sky' else WATER_SCALARS:
        v=frame.get(name)
        if finite(v): result[name]=v
    for name in ('cloud_id','sun_id','moon_id') if kind=='sky' else ('normal_map',):
        v=asset_id(frame.get(name))
        if v: result[name]=v
    if kind=='sky':
        for name in ('sun_rotation','moon_rotation'):
            rot=result.get(name)
            if rot:
                norm=math.hypot(*rot)
                if norm>.001: result[name]=[v/norm for v in rot]
                else: del result[name]
        if 'sun_rotation' not in result and finite(frame.get('sun_angle')) and finite(frame.get('east_angle')):
            al=frame['sun_angle'];az=-frame['east_angle']
            result['sun']=[math.cos(al)*math.cos(az),math.sin(al),-math.cos(al)*math.sin(az)]
    elif 'water' not in result:
        v=vec(frame,'waterFogColor')
        if v is not None: result['water']=v
    return result

def clean_track(track,frames,kind):
    keys={}
    for entry in track[:128] if isinstance(track,list) else []:
        if not isinstance(entry,dict): continue
        t=entry.get('key_keyframe'); name=entry.get('key_name')
        frame=frames.get(name) if isinstance(name,str) else None
        if finite(t,0,1) and isinstance(frame,dict) and frame.get('type')==kind:
            clean=clean_frame(frame,kind)
            if clean: keys[t%1]=clean
    return [[t,keys[t]] for t in sorted(keys)]

def environment_snapshot(data,now=None,default_asset=False):
    value=parse_settings_notation(data) if default_asset and data.lstrip().startswith(b"<? llsd/notation ?>") else parse_llsd(data); result={}
    if default_asset:
        # Only the fixed OpenSim default day-cycle asset fetched through the
        # negotiated ViewerAsset capability is passed with this flag.
        if not isinstance(value,dict) or not isinstance(value.get('frames'),dict) or not isinstance(value.get('tracks'),list): return None
        value={'environment':{'day_cycle':value,'day_length':14400,'day_offset':57600}}
    if isinstance(value,dict) and isinstance(value.get('environment'),dict):
        env=value['environment']; cycle=env.get('day_cycle')
        if isinstance(cycle,dict):
            frames=cycle.get('frames'); tracks=cycle.get('tracks')
            if isinstance(frames,dict) and isinstance(tracks,list):
                length=env.get('day_length',14400);offset=env.get('day_offset',0)
                if not finite(length,1,864000): length=14400
                if not finite(offset,-86400000,86400000): offset=0
                fraction=((time.time() if now is None else now)+offset)%length/length
                cleaned=[clean_track(tracks[i],frames,'water' if i==0 else 'sky') if i<len(tracks) else [] for i in range(5)]
                alt=vec(env,'track_altitudes',3)
                if alt is None or any(x<0 for x in alt): alt=[1000,2000,3000]
                if any(cleaned):
                    result={'source':'OpenSim default day cycle' if default_asset else 'EEP region cycle','cycle':{'length':length,'phase':fraction,'tracks':cleaned,'altitudes':sorted(alt)}}
                    # Compatibility for older clients: nearest ground frames.
                    for track in cleaned[:2]:
                        if track: result.update(min(track,key=lambda x:abs((x[0]-fraction+.5)%1-.5))[1])
    elif isinstance(value,list) and len(value)>=4 and isinstance(value[2],dict) and isinstance(value[3],dict):
        sky=next((v for v in value[2].values() if isinstance(v,dict)),{})
        result={**clean_frame(sky,'sky',legacy=True),**clean_frame(value[3],'water')}
        if result: result['source']='Legacy WindLight snapshot'
    if not result: return None
    rot=result.get('sun_rotation')
    if rot:
        x,y,z,w=rot
        result['sun']=[2*(x*x+w*w)-1,2*(x*z-y*w),-2*(x*y+z*w)]
    return result



