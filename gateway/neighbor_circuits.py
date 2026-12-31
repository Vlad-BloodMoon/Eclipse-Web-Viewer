"""Child simulator circuits; all UDP sockets serviced by the root session loop.

This stage receives isolated region packets, but does not promote children to
root or send their packets through the root scene. No movement or LogoutRequest
is sent to children. Destination authorization and seed correlation are required.
"""
import base64
import collections
import concurrent.futures
import math
import select
import socket
import struct
import time

import lludp as udp
from assets import CAP_NAMES, MAX_CAPS, bounded_asset_get, checked_url, parse_caps

DISABLE_SIMULATOR = ('low', 152)
RETRY_SECONDS = 10

def child_capabilities(config, seed):
    body = ('<llsd><array>'+''.join('<string>'+n+'</string>' for n in CAP_NAMES if n!='EventQueueGet')+'</array></llsd>').encode()
    caps = parse_caps(bounded_asset_get(config,seed,deadline=12,limit=MAX_CAPS,body=body))
    trusted = {}
    for key, url in caps.items():
        try: trusted[key] = checked_url(config,url)
        except Exception: pass
    return trusted

class ChildCircuit:
    def __init__(self, parent, root, announcement, event, executor):
        self.parent, self.root, self.announcement = parent, root, announcement
        self.region = announcement.region
        self.offset = self.region.offset_from(root)
        self.event, self.executor = event, executor
        self.seq = 0
        self.pending = {}
        self.seen = collections.OrderedDict()
        self.misses = collections.OrderedDict()
        self.handshake = False
        self.water_level = None
        self.caps = None
        self.future = None
        self.closed = False
        self.announced_to_client = False
        self.disabled = False
        self.started = self.last_rx = time.monotonic()
        self.last_update = self.last_cache = 0
        self.throttle = None
        self.terrain_packets = self.object_packets = 0
        self.sock = socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
        try:
            self.sock.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,256*1024)
            self.sock.connect(self.region.address)
            self.sock.setblocking(False)
            self.send(udp.USE_CIRCUIT,udp.use_circuit(parent.code,parent.session,parent.agent),True)
        except BaseException:
            self.sock.close()
            raise

    def send(self,msg,body,reliable=False,zero=False):
        self.seq=(self.seq+1)&0xffffffff
        packet=udp.frame(msg,body,self.seq,reliable,zero)
        self.sock.send(packet)
        if reliable:self.pending[self.seq]=(packet,time.monotonic(),0,msg)

    def publish(self,kind,**data):
        self.event(kind,regionKey=self.region.key,**data)

    def acknowledge(self,seq):
        self.pending.pop(seq,None)

    def receive(self,packet):
        try: flags,seq,msg,body,acks=udp.parse(packet)
        except (ValueError,struct.error):return
        self.last_rx=time.monotonic()
        for ack in acks:self.acknowledge(ack)
        if flags&udp.RELIABLE:
            self.send(udp.PACKET_ACK,b'\x01'+struct.pack('<I',seq))
            if seq in self.seen:return
            self.seen[seq]=True
            if len(self.seen)>4096:self.seen.popitem(last=False)
        if msg==udp.PACKET_ACK:
            for ack in udp.ack_ids(body):self.acknowledge(ack)
        elif msg==udp.START_PING and body:self.send(udp.COMPLETE_PING,body[:1])
        elif msg==DISABLE_SIMULATOR:
            self.disabled=True
            self.close()
        elif msg==udp.HANDSHAKE and len(body)>=6:
            end=6+body[5]
            if end+21>len(body):return
            water=struct.unpack_from('<f',body,end+17)[0]
            water=water if math.isfinite(water) else None
            if not self.handshake:
                self.handshake=True
                name=body[6:end].rstrip(b'\0').decode('utf-8','replace')[:128]
                self.water_level=water
                self.send(udp.HANDSHAKE_REPLY,self.parent.agent.bytes+self.parent.session.bytes+struct.pack('<I',2),True,True)
                self.announced_to_client=True
                self.parent.assets.set_region_caps(self.region.key,None)
                self.publish('neighbor-region',name=name,offset=list(self.offset),width=self.region.width,height=self.region.height,
                             water=water,terrain=udp.region_terrain(body,end))
                self.future=self.executor.submit(child_capabilities,self.parent.assets.config,self.announcement.seed)
            elif self.water_level!=water:
                self.water_level=water
                self.publish('neighbor-water',water=water)
        elif not self.handshake:return
        elif msg==udp.LAYER_DATA:
            layer=udp.terrain_body(body)
            if layer:
                self.terrain_packets+=1
                self.publish('neighbor-terrain',layer=layer[0],data=base64.b64encode(layer[1]).decode('ascii'))
        elif msg in udp.OBJECT_MESSAGES:
            self.object_packets+=1
            self.publish('neighbor-objects',messageId=msg[1],data=base64.b64encode(body).decode('ascii'))
        elif msg==udp.OBJECT_CACHED:
            for ident in udp.cached_ids(body):
                if len(self.misses)<15000:self.misses[ident]=None
        # Ignore child agent movement, chat and logout messages. They must not
        # alter the root avatar state or duplicate root chat.

    def tick(self,now,view,bandwidth,heading):
        if self.closed:return
        if now-self.last_rx>30 or (not self.handshake and now-self.started>12):
            self.close();return
        for seq,(packet,when,retries,msg) in list(self.pending.items()):
            if now-when<2:continue
            if retries>=3:
                self.pending.pop(seq,None)
                if msg in (udp.USE_CIRCUIT,udp.HANDSHAKE_REPLY):
                    self.close();return
                continue
            self.sock.send(bytes([packet[0]|udp.RESENT])+packet[1:])
            self.pending[seq]=(packet,now,retries+1,msg)
        if self.future is not None and self.future.done():
            try:
                self.caps=self.future.result()
                self.parent.assets.set_region_caps(self.region.key,self.caps)
            except Exception:
                self.close();return
            finally:self.future=None
        if not self.handshake:return
        if self.throttle!=bandwidth:
            self.send(udp.THROTTLE,udp.agent_throttle(self.parent.code,self.parent.agent,self.parent.session,bandwidth),True,True)
            self.throttle=bandwidth
        if now-self.last_update>=1:
            eye,at,far=view
            adjusted=((eye[0]-self.offset[0],eye[1]-self.offset[1],eye[2]),at,far)
            self.send(udp.AGENT_UPDATE,udp.agent_update(self.parent.agent,self.parent.session,adjusted[0],0,heading,adjusted),zero=True)
            self.last_update=now
        if self.misses and now-self.last_cache>=.15 and len(self.pending)<64:
            ids=[self.misses.popitem(last=False)[0] for _ in range(min(96,len(self.misses)))]
            self.send(udp.REQUEST_OBJECTS,udp.request_objects(self.parent.agent,self.parent.session,ids),True,True)
            self.last_cache=now

    def close(self):
        if self.closed:return
        self.closed=True
        if self.future:self.future.cancel()
        self.sock.close()
        if self.announced_to_client:self.parent.assets.remove_region_caps(self.region.key)
        if self.announced_to_client:self.publish('neighbor-remove')


class NeighborCircuits:
    def __init__(self,parent,root):
        self.parent,self.root=parent,root
        self.children={}
        self.retry={}
        self.disabled={}
        self.executor=None
        self.last_scan=0
        self.terrain_packets=self.object_packets=0
        self.active_count=self.ready_count=0
        self.report_terrain=self.report_objects=0

    def scan(self,now,view):
        if not self.root:return
        eye,_,far=view
        x,y=self.root.x+eye[0],self.root.y+eye[1]
        announced=self.parent.discovery.correlated()
        def outside_root(r):
            return (r.x>=self.root.x+self.root.width or r.x+r.width<=self.root.x or
                    r.y>=self.root.y+self.root.height or r.y+r.height<=self.root.y)
        wanted={a.region.key:a for a in announced if outside_root(a.region) and a.region.visible_from(x,y,far)}
        for key in list(self.children):
            c=self.children[key]
            if key not in wanted or wanted[key]!=c.announcement:
                self.remove(key)
        for key in list(self.disabled):
            # Let an updated seed or a new entry into view re-enable it.
            if key not in wanted or self.disabled[key]!=wanted[key]:self.disabled.pop(key,None)
        for key,announcement in wanted.items():
            if key in self.children or key in self.disabled or now<self.retry.get(key,0):continue
            if not self.parent.discovery.allowed(announcement.region.address):continue
            if self.executor is None:self.executor=concurrent.futures.ThreadPoolExecutor(max_workers=2,thread_name_prefix='neighbor-caps')
            try:self.children[key]=ChildCircuit(self.parent,self.root,announcement,self.parent.event,self.executor)
            except OSError:self.retry[key]=now+RETRY_SECONDS
        # Keep retry metadata bounded to the live discovery set.
        self.retry={key:t for key,t in self.retry.items() if key in wanted and t>now}

    def remove(self,key):
        c=self.children.pop(key)
        self.terrain_packets+=c.terrain_packets
        self.object_packets+=c.object_packets
        c.close()

    def tick(self,now,view,heading):
        if not self.root or not view:return
        if now-self.last_scan>=.25:
            self.last_scan=now
            self.scan(now,view)
        # Shared child allowance <= half of configured LLUDP budget. The root
        # retains its existing allocation at this internal stage.
        bandwidth=max(1,self.parent.assets.config.bandwidth_kbps//(2*max(1,len(self.children))))
        for key,c in list(self.children.items()):
            try:c.tick(now,view,bandwidth,heading)
            except (OSError,ValueError,struct.error):c.close()
            if c.closed:
                if c.disabled:self.disabled[key]=c.announcement
                else:self.retry[key]=now+RETRY_SECONDS
                self.remove(key)
        sockets={c.sock:c for c in self.children.values() if not c.closed}
        if sockets:
            try:readable=select.select(list(sockets),[],[],0)[0]
            except (OSError,ValueError):readable=[]
            # Fair bounded work per root loop; no UDP thread per region.
            for sock in readable:
                c=sockets[sock]
                for _ in range(8):
                    if c.closed:break
                    try:c.receive(sock.recv(65535))
                    except BlockingIOError:break
                    except (OSError,ValueError,struct.error):c.close();break
        self.active_count=len(self.children)
        self.ready_count=sum(1 for c in self.children.values() if c.handshake and c.caps is not None and not c.closed)
        self.report()

    def snapshot(self):
        # Called from the HTTP polling thread. Only read immutable counters
        # published by root, never iterate the children map across threads.
        return {'active':self.active_count,'ready':self.ready_count,
                'neighborTerrainPackets':self.report_terrain,'neighborObjectPackets':self.report_objects}

    def report(self):
        self.report_terrain=self.terrain_packets+sum(c.terrain_packets for c in self.children.values())
        self.report_objects=self.object_packets+sum(c.object_packets for c in self.children.values())

    def close(self):
        for key in list(self.children):self.remove(key)
        self.active_count=self.ready_count=0
        self.report()
        if self.executor:self.executor.shutdown(wait=False,cancel_futures=True)
