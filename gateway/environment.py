"""Read-only, bounded LLSD environment snapshot. No asset URLs or arbitrary
server-provided fields are forwarded into the browser."""
import math, time, xml.etree.ElementTree as ET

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
        if node.tag in ('string','uuid'): return node.text or ''
        return None
    return read(root[0])

def vec(obj,key,n=3):
    v=obj.get(key)
    if not isinstance(v,list) or len(v)<n or any(type(x) not in (int,float) or not math.isfinite(x) or abs(x)>10000 for x in v[:n]): return None
    return v[:n]

def track_sample(track,frames,fraction,kind):
    keys=[]
    for entry in track if isinstance(track,list) else []:
        if not isinstance(entry,dict): continue
        t=entry.get('key_keyframe'); name=entry.get('key_name')
        frame=frames.get(name) if isinstance(name,str) else None
        if type(t) in (float,int) and isinstance(frame,dict) and frame.get('type')==kind: keys.append((t%1,frame))
    if not keys: return {}
    keys.sort(key=lambda x:x[0])
    # Pick the closest real frame, not arbitrary synthetic settings. Full
    # EEP interpolation, parcel and altitude tracks are subsequent work.
    return min(keys,key=lambda x:abs((x[0]-fraction+.5)%1-.5))[1]

def environment_snapshot(data,now=None):
    value=parse_llsd(data); sky={}; water={}; source=''
    if isinstance(value,dict) and isinstance(value.get('environment'),dict):
        env=value['environment']; cycle=env.get('day_cycle')
        if isinstance(cycle,dict):
            frames=cycle.get('frames'); tracks=cycle.get('tracks')
            if isinstance(frames,dict) and isinstance(tracks,list):
                length=env.get('day_length',14400);offset=env.get('day_offset',0)
                if type(length) not in (int,float) or not 1<=length<=864000: length=14400
                if type(offset) not in (int,float): offset=0
                fraction=((time.time() if now is None else now)+offset)%length/length
                water=track_sample(tracks[0],frames,fraction,'water') if tracks else {}
                sky=track_sample(tracks[1],frames,fraction,'sky') if len(tracks)>1 else {}
                source='EEP region frame'
    elif isinstance(value,list) and len(value)>=4 and isinstance(value[2],dict) and isinstance(value[3],dict):
        sky=next((v for v in value[2].values() if isinstance(v,dict)),{}); water=value[3];source='Legacy WindLight snapshot'
    result={}
    for name,obj,key in [('horizon',sky,'blue_horizon'),('density',sky,'blue_density'),('ambient',sky,'ambient'),('sunlight',sky,'sunlight_color'),('water',water,'water_fog_color' if 'water_fog_color' in water else 'waterFogColor')]:
        v=vec(obj,key)
        if v is not None: result[name]=v
    rot=vec(sky,'sun_rotation',4)
    if rot:
        x,y,z,w=rot;norm=math.hypot(*rot)
        if norm>.001:
            x,y,z,w=(v/norm for v in rot)
            result['sun']=[2*(x*x+w*w)-1,2*(x*z-y*w),-2*(x*y+z*w)]
    elif type(sky.get('sun_angle')) in (int,float) and type(sky.get('east_angle')) in (int,float):
        al=sky['sun_angle'];az=-sky['east_angle'];result['sun']=[math.cos(al)*math.cos(az),math.sin(al),-math.cos(al)*math.sin(az)]
    if not result: return None
    result['source']=source
    return result
