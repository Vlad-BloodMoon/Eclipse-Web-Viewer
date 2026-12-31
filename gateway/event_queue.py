"""Authenticated, bounded OpenSim EventQueueGet transport and region discovery.

Only the validated EventQueueGet capability is polled. Announcements are
metadata, not permission to open sockets. Seed URLs remain on the relay.
"""
import base64
import collections
import http.client
import re
import socket
import threading
import time
import urllib.parse
import xml.etree.ElementTree as ET

from assets import checked_url, origin, read_limited, AssetError
from regions import parse_enable_simulator, correlate_seed

MAX_QUEUE = 1024 * 1024
MAX_NEIGHBORS = 128
POLL_TIMEOUT = 65  # OpenSim normally returns 502 after 58 seconds without events.


def parse_queue(raw):
    """Preserve binary IP/handle and integer types; bound untrusted XML."""
    if len(raw) > MAX_QUEUE:
        raise ValueError('Event queue too large')
    xml = raw.decode('utf-8-sig')
    if '<!DOCTYPE' in xml.upper() or '<!ENTITY' in xml.upper():
        raise ValueError('Invalid event queue XML')
    root = ET.fromstring(xml)
    if root.tag != 'llsd' or len(root) != 1:
        raise ValueError('Invalid event queue root')
    count = 0

    def read(node, depth=0):
        nonlocal count
        count += 1
        if depth > 24 or count > 30000:
            raise ValueError('Event queue XML limits')
        tag = node.tag
        if tag == 'map':
            fields = list(node)
            if len(fields) % 2:
                raise ValueError('Invalid LLSD map')
            result = {}
            for k, v in zip(fields[::2], fields[1::2]):
                if k.tag != 'key' or not k.text or k.text in result:
                    raise ValueError('Invalid LLSD key')
                result[k.text] = read(v, depth+1)
            return result
        if tag == 'array':
            return [read(n, depth+1) for n in node]
        if len(node):
            raise ValueError('Invalid LLSD scalar')
        value = node.text or ''
        if tag == 'integer':
            if not re.fullmatch(r'-?[0-9]{1,10}', value.strip() or '0'):
                raise ValueError('Invalid LLSD integer')
            return int(value or '0')
        if tag == 'binary':
            if node.attrib.get('encoding', 'base64') != 'base64':
                raise ValueError('Invalid LLSD binary encoding')
            return base64.b64decode(''.join(value.split()), validate=True)
        if tag in ('string', 'uuid', 'uri', 'date'):
            return value
        if tag in ('real', 'boolean', 'undef'):
            return None  # not used by current discovery; never interpret as int
        raise ValueError('Unknown LLSD element')

    data = read(root[0])
    if not isinstance(data, dict) or type(data.get('id')) is not int or not -(1<<31) <= data['id'] < (1<<31):
        raise ValueError('Invalid event queue ID')
    events = data.get('events')
    if not isinstance(events, list) or len(events) > 1024:
        raise ValueError('Invalid event queue events')
    for event in events:
        if not isinstance(event, dict) or not isinstance(event.get('message'), str) or not isinstance(event.get('body'), dict):
            raise ValueError('Invalid event queue event')
    return data['id'], events


def poll_body(ack):
    field = '<undef/>' if ack is None else '<integer>'+str(ack)+'</integer>'
    return ('<llsd><map><key>ack</key>'+field+'<key>done</key><boolean>false</boolean></map></llsd>').encode()


class RegionDiscovery:
    """Bounded per-root-session metadata registry; never opens child circuits."""
    def __init__(self, config, agent, root_address):
        self.config, self.agent, self.root_address = config, agent, root_address
        self.regions = {}
        self.seeds = {}
        self.rejected = 0
        self.crossings = 0
        self.lock = threading.Lock()

    def allowed(self, address):
        ip, port = address
        return ip in self.config.sim_ips and any(lo <= port <= hi for lo, hi in self.config.port_ranges)

    def consume(self, event):
        name, body = event['message'], event['body']
        with self.lock:
            before = self.snapshot_unlocked()
            try:
                if name == 'EnableSimulator':
                    for r in parse_enable_simulator(body):
                        if r.address == self.root_address:
                            continue
                        prior = self.regions.get(r.key)
                        if (not self.allowed(r.address) or
                            (prior is not None and prior != r) or
                            any(other.key != r.key and other.address == r.address for other in self.regions.values()) or
                            (prior is None and len(self.regions) >= MAX_NEIGHBORS)):
                            self.rejected += 1
                            continue
                        self.regions[r.key] = r
                elif name == 'EstablishAgentCommunication':
                    result = correlate_seed(body, self.agent, self.regions.values(), self.allowed,
                                            lambda url: checked_url(self.config, url))
                    # A repeated notification may refresh a capability. Do not
                    # let a different endpoint overwrite an existing handle.
                    self.seeds[result.region.key] = result
                elif name in ('CrossedRegion', 'TeleportFinish'):
                    # Do not pretend to support a root transition yet.
                    self.crossings += 1
            except (ValueError, AssetError):
                self.rejected += 1
            return self.snapshot_unlocked() != before

    def snapshot_unlocked(self):
        return {'announced': len(self.regions), 'correlated': len(self.seeds),
                'rejected': self.rejected, 'transitions': self.crossings}

    def snapshot(self):
        with self.lock:
            return self.snapshot_unlocked()

    def correlated(self):
        with self.lock:
            return tuple(self.seeds.values())


class EventQueue:
    def __init__(self, config, url, stop, consume, status):
        self.config, self.url, self.stop = config, checked_url(config, url), stop
        self.consume, self.status = consume, status
        self.lock = threading.Lock()
        self.sock = None
        self.closed = threading.Event()
        self.ack = None
        self.seen = collections.OrderedDict()

    def close(self):
        self.closed.set()
        with self.lock:
            if self.sock is not None:
                try: self.sock.shutdown(socket.SHUT_RDWR)
                except OSError: pass

    def finished(self):
        return self.stop.is_set() or self.closed.is_set()

    def poll(self):
        target = checked_url(self.config, self.url)
        u = urllib.parse.urlsplit(target)
        scheme, host, port = origin(target)
        conn = (http.client.HTTPSConnection if scheme == 'https' else http.client.HTTPConnection)(host, port, timeout=7)
        timer = None
        try:
            conn.connect()
            sock = conn.sock
            with self.lock:
                if self.finished(): return None
                self.sock = sock
            def expire():
                try: sock.shutdown(socket.SHUT_RDWR)
                except OSError: pass
            timer = threading.Timer(POLL_TIMEOUT, expire)
            timer.daemon = True
            timer.start()
            sock.settimeout(POLL_TIMEOUT)
            path = urllib.parse.urlunsplit(('', '', u.path or '/', u.query, ''))
            conn.request('POST', path, body=poll_body(self.ack), headers={
                'Content-Type': 'application/llsd+xml', 'Accept': 'application/llsd+xml',
                'Accept-Encoding': 'identity', 'Connection': 'close'})
            with conn.getresponse() as response:
                if response.status in (204, 502): return None
                if response.status in (401, 403, 404, 410): return False
                if response.status != 200: raise AssetError('Event queue HTTP failure')
                raw = read_limited(response, MAX_QUEUE, time.monotonic()+15, sock)
            return parse_queue(raw)
        finally:
            if timer: timer.cancel()
            with self.lock: self.sock = None
            conn.close()

    def run(self):
        failures = 0
        while not self.finished():
            try:
                result = self.poll()
                if self.finished(): break
                if result is False:
                    self.status('unavailable')
                    break
                failures = 0
                self.status('active')
                if result is not None:
                    ident, events = result
                    if ident not in self.seen:
                        for event in events: self.consume(event)
                        self.seen[ident] = None
                        if len(self.seen) > 128: self.seen.popitem(last=False)
                    self.ack = ident
                # A normal empty long poll is immediate to reissue, but fast
                # empty responses or repeats must never spin against a server.
                if self.closed.wait(1 if result is None else .1): break
            except (OSError, ValueError, ET.ParseError, AssetError, http.client.HTTPException):
                if self.finished(): break
                failures += 1
                self.status('retrying')
                if self.closed.wait(min(30, 2 ** min(failures, 5))): break
