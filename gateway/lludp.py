"""Minimal LLUDP framing and circuit control for the local terrain preview.
Reference: public Firestorm/Second Life message_template.msg and Aurora packet.rs.
No rendering, assets or packet forwarding to arbitrary destinations.
"""
import struct, math

ZERO, RELIABLE, RESENT, ACK = 0x80, 0x40, 0x20, 0x10
USE_CIRCUIT = ('low', 3)
MOVEMENT = ('low', 249)
MOVEMENT_COMPLETE = ('low', 250)
HANDSHAKE = ('low', 148)
HANDSHAKE_REPLY = ('low', 149)
THROTTLE = ('low', 81)
SET_ALWAYS_RUN = ('low', 88)
CONTROL_FLY = 0x2000
CONTROL_FAST_AT, CONTROL_FAST_LEFT, CONTROL_FAST_UP = 0x400, 0x800, 0x1000

def movement_flags(directions,flying=False):
    flags=directions
    if directions&3: flags|=CONTROL_FAST_AT
    if directions&12: flags|=CONTROL_FAST_LEFT
    if directions&48: flags|=CONTROL_FAST_UP
    if flying: flags|=CONTROL_FLY
    return flags

def always_run(agent,session,enabled):
    return agent.bytes+session.bytes+bytes([int(enabled)])
LOGOUT = ('low', 252)
LOGOUT_REPLY = ('low', 253)
PACKET_ACK = ('low', 0xfffb)
START_PING, COMPLETE_PING = ('high', 1), ('high', 2)
AGENT_UPDATE, LAYER_DATA = ('high', 4), ('high', 11)

def encode_id(msg):
    kind, number = msg
    if kind == 'high': return bytes([number])
    if kind == 'medium': return bytes([255, number])
    if kind == 'low': return b'\xff\xff' + struct.pack('>H', number)
    raise ValueError('bad message id')

def zero_encode(data):
    out = bytearray()
    i = 0
    while i < len(data):
        if data[i]:
            out.append(data[i]); i += 1
        else:
            n = 1
            while i+n < len(data) and data[i+n] == 0 and n < 255: n += 1
            out.extend((0,n)); i += n
    return bytes(out)

def zero_decode(data):
    out = bytearray()
    i = 0
    while i < len(data):
        value = data[i]; i += 1
        if value:
            out.append(value)
        else:
            while True:
                if i == len(data): raise ValueError('truncated zero run')
                n = data[i]; i += 1
                out.extend(b'\0' * (n or 256))
                if len(out) > 65536: raise ValueError('expanded packet too large')
                if n: break
        if len(out)>65536: raise ValueError('expanded packet too large')
    return bytes(out)

def frame(msg, body, seq, reliable=False, zero=False):
    payload = encode_id(msg)+body
    flags = RELIABLE if reliable else 0
    if zero:
        encoded = zero_encode(payload)
        if len(encoded)<len(payload):
            payload=encoded; flags|=ZERO
    return bytes([flags])+struct.pack('>I',seq)+b'\0'+payload

def parse(packet):
    if len(packet)<7 or len(packet)>8192: raise ValueError('bad datagram size')
    flags=packet[0]; seq=struct.unpack_from('>I',packet,1)[0]; extra=packet[5]
    end=len(packet); acks=[]
    if flags & ACK:
        count=packet[-1]; start=end-1-4*count
        if start<7: raise ValueError('bad ack tail')
        acks=list(struct.unpack_from('>'+('I'*count),packet,start)); end=start
    data=packet[6:end]
    if flags & ZERO: data=zero_decode(data)
    if not data: raise ValueError('missing message id')
    if data[0]!=255: msg=('high',data[0]); n=1
    elif len(data)>=2 and data[1]!=255: msg=('medium',data[1]); n=2
    elif len(data)>=4: msg=('low',struct.unpack_from('>H',data,2)[0]); n=4
    else: raise ValueError('truncated message id')
    if n+extra>len(data): raise ValueError('bad extra header')
    return flags,seq,msg,data[n+extra:],acks

def ack_ids(body):
    if not body or len(body)!=1+body[0]*4: return []
    return list(struct.unpack_from('<'+('I'*body[0]),body,1))

def use_circuit(code, session, agent):
    return struct.pack('<I',code)+session.bytes+agent.bytes

def agent_movement(code, agent, session):
    return agent.bytes+session.bytes+struct.pack('<I',code)

def agent_throttle(code, agent, session, bandwidth_kbps=1500):
    # LLUDP bandwidth is in bits/s. HTTP CAPS carry textures and meshes,
    # leaving most of this ordinary viewer budget available to scene updates.
    total=bandwidth_kbps*1000.
    weights=(.12,.15,.01,.01,.65,.03,.03)
    return agent_movement(code,agent,session)+struct.pack('<IB7f',0,28,*(total*w for w in weights))

def agent_update(agent, session, position, controls=0, heading=0., view=None):
    a=math.cos(heading); b=math.sin(heading); q=math.sin(heading/2.)
    if math.cos(heading/2.)<0: q=-q
    center,at,far=view if view else (position,(a,b,0.),64.)
    # Camera left and up are orthonormal in simulator Z-up coordinates.
    norm=math.hypot(at[0],at[1])
    left=(-at[1]/norm,at[0]/norm,0.) if norm>.0001 else (-b,a,0.)
    up=(at[1]*left[2]-at[2]*left[1],at[2]*left[0]-at[0]*left[2],at[0]*left[1]-at[1]*left[0])
    return agent.bytes+session.bytes+struct.pack('<6fB12ffIB',0.,0.,q,0.,0.,q,0,*center,*at,*left,*up,far,controls,0)

def terrain_body(body):
    if len(body)<3: return None
    size=struct.unpack_from('<H',body,1)[0]
    if body[0] not in (ord('L'),ord('M')) or size!=len(body)-3: return None
    return body[0],body[3:]

OBJECT_MESSAGES={('high',12),('high',13),('high',15),('high',16)}
OBJECT_CACHED=('high',14)
REQUEST_OBJECTS=('medium',3)
CHAT_FROM_SIM=('low',139)
CHAT_FROM_VIEWER=('low',80)

def cached_ids(body):
    if len(body)<11 or len(body)!=11+body[10]*12: return []
    return [struct.unpack_from('<I',body,11+i*12)[0] for i in range(body[10])]

def request_objects(agent,session,ids):
    return agent.bytes+session.bytes+bytes([len(ids)])+b''.join(b'\0'+struct.pack('<I',i) for i in ids)

def chat_message(body):
    if not body: return None
    n=body[0]; p=1+n
    if len(body)<p+49: return None
    if body[p+34]==0: return None # not audible
    size=struct.unpack_from('<H',body,p+47)[0]
    if p+49+size!=len(body): return None
    return {'name':body[1:p].rstrip(b'\0').decode('utf-8','replace'),
            'message':body[p+49:].rstrip(b'\0').decode('utf-8','replace')[:2048]}

def send_chat(agent,session,message):
    raw=message.encode('utf-8')+b'\0'
    return agent.bytes+session.bytes+struct.pack('<H',len(raw))+raw+struct.pack('<Bi',1,0)

def region_terrain(body,name_end):
    # water + billable + cache id + four obsolete base textures
    p=name_end+17+4+4+16+64
    if len(body)<p+96: return None
    ids=[body[p+i*16:p+(i+1)*16].hex() for i in range(4)]
    values=struct.unpack_from('<8f',body,p+64)
    if not all(math.isfinite(x) for x in values): return None
    return {'textures':ids,'start':list(values[:4]),'range':list(values[4:])}


