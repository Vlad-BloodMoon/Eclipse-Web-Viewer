"""Loopback synthetic benchmark, not an OpenSim production capacity claim.
Real relay session UDP threads, HTTP event polling, fake object bursts. No login,
real grid, TLS, CAPS asset download or graphics; staged sessions bypass login
rate limits only in this test. Run on a comparable host before deployment.
"""
import concurrent.futures,http.client,json,os,pathlib,socket,struct,sys,threading,time,types,uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'gateway'))
import gateway,lludp as udp
from assets import Assets
def rss():
    try:return int(next(s.split()[1] for s in open('/proc/self/status') if s.startswith('VmRSS:')))/1024
    except (OSError,StopIteration):return 0
def run(n,seconds=3):
    cfg=gateway.parse_config(['--login-uri','http://127.0.0.1:8002/','--sim-ip','127.0.0.1','--port','0','--public-origin','https://fixture.invalid','--max-sessions',str(n),'--max-http-requests','128'])
    server=gateway.Gateway(cfg,pathlib.Path('.'));st=threading.Thread(target=server.serve_forever,daemon=True);st.start()
    sock=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);sock.bind(('127.0.0.1',0));sock.settimeout(.05)
    stop=threading.Event();peers=set();seq=0
    def sim():
        nonlocal seq
        next_burst=time.monotonic()
        while not stop.is_set():
            try:
                packet,addr=sock.recvfrom(8192);peers.add(addr);flags,s,msg,body,ack=udp.parse(packet)
                if flags&udp.RELIABLE:
                    seq+=1;sock.sendto(udp.frame(udp.PACKET_ACK,b'\x01'+struct.pack('<I',s),seq,False,False),addr)
            except (socket.timeout,ValueError,struct.error):pass
            if time.monotonic()>=next_burst:
                next_burst=time.monotonic()+.2
                for addr in list(peers):
                    seq+=1;sock.sendto(udp.frame(('high',12),b'x'*4096,seq,False,False),addr)
    simthread=threading.Thread(target=sim,daemon=True);simthread.start()
    base_rss=rss();sessions=[]
    for i in range(n):
        agent=uuid.uuid4()
        s=gateway.Session((sock.getsockname(),agent,uuid.uuid4(),i+1,256,256,Assets(cfg,'',agent)))
        s.handshake=s.arrived=True;s.account=(str(i),'fixture');server.admission.sessions[s.key]=s;s.start();sessions.append(s)
    end=time.monotonic()+seconds;start=time.monotonic();cpu=time.process_time()
    def client(s):
        count=total=events=errors=0
        while time.monotonic()<end:
            try:
                c=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=4)
                c.request('GET','/api/events',headers={'Host':'fixture.invalid','Authorization':'Bearer '+s.key,'X-Eclipse-Relay-Key':cfg.relay_key,'X-Forwarded-Proto':'https','X-Eclipse-Client-IP':'192.0.2.1'})
                r=c.getresponse();data=r.read();c.close()
                if r.status!=200:errors+=1;continue
                count+=1;total+=len(data);events+=len(json.loads(data)['events']);time.sleep(.035)
            except (OSError,http.client.HTTPException):errors+=1
        return count,total,events,errors
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=n) as pool:out=list(pool.map(client,sessions))
        elapsed=time.monotonic()-start;used=(time.process_time()-cpu)/elapsed*100
        requests,bytes_,events,errors=map(sum,zip(*out))
        print(json.dumps({'clients':n,'elapsed_s':round(elapsed,2),'cpu_pct_one_core_including_mock_and_http_clients':round(used,1),'rss_delta_mib_including_mock_clients':round(rss()-base_rss,1),'requests':requests,'event_count':events,'response_mib':round(bytes_/1048576,2),'errors':errors,'dropped_events':sum(s.layers_dropped for s in sessions)},sort_keys=True),flush=True)
        if errors:raise SystemExit('Synthetic HTTP errors')
    finally:
        for s in sessions:s.stop.set()
        for s in sessions:s.thread.join(timeout=2)
        stop.set();simthread.join(timeout=1);sock.close();server.shutdown();server.server_close();st.join(timeout=2)
if __name__=='__main__':
    os.environ['ECLIPSE_RELAY_KEY']='synthetic-test-secret-'+'x'*40
    for n in (10,25,50):run(n)
