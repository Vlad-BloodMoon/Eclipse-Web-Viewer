import base64
import http.server
import threading
import time
import unittest
import uuid
from types import SimpleNamespace
from xml.sax.saxutils import escape

from event_queue import EventQueue, RegionDiscovery, parse_queue, poll_body, MAX_QUEUE

def xml_value(value):
    if isinstance(value, bytes): return '<binary encoding="base64">'+base64.b64encode(value).decode()+'</binary>'
    if type(value) is int: return '<integer>'+str(value)+'</integer>'
    if isinstance(value, str): return '<string>'+escape(value)+'</string>'
    if isinstance(value, dict): return '<map>'+''.join('<key>'+escape(k)+'</key>'+xml_value(v) for k,v in value.items())+'</map>'
    if isinstance(value, list): return '<array>'+''.join(map(xml_value,value))+'</array>'
    raise TypeError(value)

def response(ident, *events):
    return ('<?xml version="1.0"?><llsd>'+xml_value({'events':list(events),'id':ident})+'</llsd>').encode()

def enable(x=0xf0000200,y=0x80000000,ip=b'\xcb\x00\x71\x09',port=9001,width=256,height=512):
    return {'message':'EnableSimulator','body':{'SimulatorInfo':[{'Handle':((x<<32)|y).to_bytes(8,'big'),'IP':ip,'Port':port,'RegionSizeX':width,'RegionSizeY':height}]}}

def config():
    return SimpleNamespace(sim_ips={'203.0.113.8','203.0.113.9'},port_ranges=[(9000,9010)],allow_http=False,caps_origins=set(),login_uri='https://grid.example/')

class EventQueueTests(unittest.TestCase):
    def setUp(self):
        self.agent=uuid.uuid4()
        self.seed={'message':'EstablishAgentCommunication','body':{'agent-id':str(self.agent),'sim-ip-and-port':'203.0.113.9:9001','seed-capability':'https://203.0.113.9:9001/CAPS/secret'}}
    def test_real_wire_format_and_registry(self):
        ident, events=parse_queue(response(7,enable(),self.seed))
        self.assertEqual(ident,7)
        self.assertIsInstance(events[0]['body']['SimulatorInfo'][0]['Port'],int)
        discovery=RegionDiscovery(config(),self.agent,('203.0.113.8',9000))
        for event in events: self.assertTrue(discovery.consume(event))
        self.assertEqual(discovery.snapshot(),{'announced':1,'correlated':1,'rejected':0,'transitions':0})
        r=next(iter(discovery.regions.values()))
        self.assertEqual(r.key,'f000020080000000')
        self.assertEqual((r.width,r.height),(256,512))
        self.assertNotIn('secret',repr(discovery.snapshot()))
        self.assertFalse(discovery.consume(events[0]))
    def test_reject_unannounced_and_untrusted(self):
        d=RegionDiscovery(config(),self.agent,('203.0.113.8',9000))
        d.consume(self.seed)
        d.consume(enable(ip=b'\x7f\x00\x00\x01'))
        self.assertEqual(d.snapshot()['rejected'],2)
        d.consume(enable())
        d.consume(enable(x=0xf0000300))
        d.consume({'message':'EstablishAgentCommunication','body':{**self.seed['body'],'seed-capability':'https://127.0.0.1/admin'}})
        self.assertEqual(d.snapshot(),{'announced':1,'correlated':0,'rejected':4,'transitions':0})
    def test_llsd_rejection(self):
        for bad in (b'<!DOCTYPE llsd><llsd/>',b'<llsd><array/></llsd>',response(1,{'message':'foo'}),b'x'*(MAX_QUEUE+1),
                    b'<llsd><map><key>id</key><integer>1</integer><key>id</key><integer>2</integer></map></llsd>'):
            with self.assertRaises((ValueError,TypeError)):parse_queue(bad)
        self.assertIn(b'<undef/>',poll_body(None))
        self.assertIn(b'<integer>7</integer>',poll_body(7))
    def test_http_poll_ack_replay_and_normal_empty(self):
        calls=[]; events=[]; states=[]
        payload=response(7,enable(),self.seed)
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self,*args): pass
            def do_POST(self):
                calls.append(self.rfile.read(int(self.headers['Content-Length'])))
                status,body=[(200,payload),(200,payload),(502,b''),(404,b'')][len(calls)-1]
                self.send_response(status);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        cfg=config();cfg.caps_origins={('http','127.0.0.1',server.server_port)}
        eq=EventQueue(cfg,'http://127.0.0.1:'+str(server.server_port)+'/eq',threading.Event(),events.append,states.append)
        worker=threading.Thread(target=eq.run,daemon=True);worker.start()
        try:
            worker.join(6)
            self.assertFalse(worker.is_alive())
            self.assertEqual(len(events),2)
            self.assertEqual(len(calls),4)
            self.assertIn(b'<undef/>',calls[0])
            self.assertTrue(all(b'<integer>7</integer>' in body for body in calls[1:]))
            self.assertEqual(states[-1],'unavailable')
        finally: eq.close();server.shutdown();server.server_close()
    def test_cancel_long_poll(self):
        entered=threading.Event(); release=threading.Event()
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_POST(self):
                entered.set(); release.wait(5)
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        cfg=config();cfg.caps_origins={('http','127.0.0.1',server.server_port)}
        eq=EventQueue(cfg,'http://127.0.0.1:'+str(server.server_port)+'/eq',threading.Event(),lambda _:None,lambda _:None)
        worker=threading.Thread(target=eq.run,daemon=True);worker.start()
        try:
            self.assertTrue(entered.wait(2));eq.close();worker.join(2)
            self.assertFalse(worker.is_alive())
        finally:release.set();eq.close();server.shutdown();server.server_close()

if __name__=='__main__':unittest.main()
