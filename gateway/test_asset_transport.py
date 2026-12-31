import http.server, threading, types, unittest
from assets import AssetConnectionPool, bounded_asset_get, AssetError

class KeepAliveServer(http.server.ThreadingHTTPServer):
    daemon_threads=True
    def __init__(self,*args):
        self.accepted=0
        super().__init__(*args)
    def get_request(self):
        result=super().get_request();self.accepted+=1;return result
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def log_message(self,*args):pass
    def do_GET(self):
        if self.path=='/close':
            self.send_response(200);self.send_header('Connection','close');self.close_connection=True
        else:
            self.send_response(200)
            if self.path=='/stale':self.close_connection=True
        data=b'asset payload'
        self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)

class TransportTests(unittest.TestCase):
    def test_connections_reused_without_sharing_sessions(self):
        srv=KeepAliveServer(('127.0.0.1',0),Handler)
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
        host,port=srv.server_address
        cfg=types.SimpleNamespace(allow_http=True,caps_origins={('http',host,port)})
        url=f'http://{host}:{port}'
        pool=AssetConnectionPool();other=AssetConnectionPool()
        try:
            for _ in range(30):self.assertEqual(bounded_asset_get(cfg,url+'/asset',pool=pool),b'asset payload')
            self.assertEqual(srv.accepted,1);self.assertEqual(pool.reused,29)
            bounded_asset_get(cfg,url+'/asset',pool=other);self.assertEqual(srv.accepted,2)
            bounded_asset_get(cfg,url+'/close',pool=pool)
            bounded_asset_get(cfg,url+'/asset',pool=pool);self.assertEqual(srv.accepted,3)
            bounded_asset_get(cfg,url+'/stale',pool=pool)
            self.assertEqual(bounded_asset_get(cfg,url+'/asset',pool=pool),b'asset payload')
            self.assertEqual(srv.accepted,4)
            with self.assertRaises(AssetError):bounded_asset_get(cfg,url+'/asset',limit=1,pool=pool)
            self.assertFalse(pool.idle)
        finally:
            pool.close();other.close();srv.shutdown();srv.server_close();thread.join()
