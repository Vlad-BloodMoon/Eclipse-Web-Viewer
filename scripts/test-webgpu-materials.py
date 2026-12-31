"""Run actual object shader in a local headless browser, no grid/credentials."""
import http.server, json, os, pathlib, shutil, subprocess, tempfile, threading, functools, sys, time
root=pathlib.Path(__file__).resolve().parents[1]
browser=os.environ.get('CHROME_BIN') or next((p for exe in ('google-chrome','chromium','chromium-browser') if (p:=shutil.which(exe))),None)
if not browser: raise SystemExit('WebGPU fixture NOT RUN: Chromium not installed')
done=threading.Event()
result={}
dense=None
if '--dense' in sys.argv:
    from dense_fixture import DenseFixture
    dense=DenseFixture()
class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if dense and dense.handle(self,'GET'):return
        if self.path=='/dist/index.html?dense=1' and dense:
            html=(root/'dist/index.html').read_text().replace('</head>',(root/'scripts/test-dense-viewer.html').read_text()+'</head>',1)
            b=html.encode();self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b);return
        if self.path=='/dist/index.html?startup=1' and '--startup' in sys.argv:
            html=(root/'dist/index.html').read_text().replace('</head>',(root/'scripts/test-viewer-startup.html').read_text()+'</head>',1)
            b=html.encode();self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b)
        else: super().do_GET()
    def do_POST(self):
        if dense and dense.handle(self,'POST'):return
        if self.path!='/fixture-result': self.send_error(404);return
        n=int(self.headers.get('Content-Length','0'))
        if not 0<n<=8192: self.send_error(400);return
        result.update(json.loads(self.rfile.read(n)))
        self.send_response(204);self.end_headers();done.set()
    def end_headers(self):
        if '--relay-client' in sys.argv:
            self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'nonce-eclipse-fixture'; worker-src 'self'; connect-src 'self'")
        super().end_headers()
    def log_message(self,*args): pass
with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(root))) as server, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile, tempfile.TemporaryFile() as logs:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    fixture='dist/index.html?dense=1' if dense else 'dist/index.html?startup=1' if '--startup' in sys.argv else 'scripts/test-relay-client.html' if '--relay-client' in sys.argv else 'scripts/test-webgpu-materials.html'
    url=f'http://127.0.0.1:{server.server_port}/{fixture}'
    proc=subprocess.Popen([browser,'--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-crash-reporter','--enable-logging=stderr','--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-features=Vulkan','--disable-vulkan-surface',f'--user-data-dir={profile}','--window-size=1280,720' if dense else '--window-size=1280,800',url],stdout=logs,stderr=logs)
    try:
        for _ in range(180 if dense else 90):
            if done.wait(1) or proc.poll() is not None: break
        if not result:
            logs.seek(0); print(logs.read()[-6000:].decode(errors='replace'))
            raise SystemExit('WebGPU fixture NOT RUN: browser exited or no result in 90s')
        print(result.get('message'))
        if result.get('ok') is not True:
            logs.seek(0); print(logs.read()[-12000:].decode(errors='replace'))
            raise SystemExit(1)
    finally:
        if proc.poll() is None:
            proc.terminate()
            try: proc.wait(timeout=5)
            except subprocess.TimeoutExpired: proc.kill();proc.wait()
        # Chromium helpers can briefly write disposable profile files after
        # the parent exits. Do not turn a verified shader result into a failed
        # test because of a temporary directory cleanup race.
        time.sleep(.25)
