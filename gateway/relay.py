"""Small bounded admission controller for HTTPS reverse-proxy mode.

No grid credentials, tokens or asset content written to disk by this module.
A session limit and a separate global asset limit bound resource consumption.
"""
import collections, threading, time

class Admission:
    def __init__(self,max_sessions,clock=time.monotonic):
        self.limit=max_sessions; self.clock=clock; self.lock=threading.Lock()
        self.sessions={};self.reserved=0;self.attempts=collections.OrderedDict();self.accounts=collections.OrderedDict()
        self.global_attempts=collections.deque();self.pending_accounts=set()
    def prune(self):
        for key,s in list(self.sessions.items()):
            # A disconnected/expired circuit is no longer authorized.
            if s.closed:self.sessions.pop(key,None)
    def admit(self,ip,account):
        now=self.clock()
        with self.lock:
            self.prune()
            if len(self.sessions)+self.reserved>=self.limit:return 503
            if account in self.pending_accounts or any(s.account==account for s in self.sessions.values()):return 409
            while self.global_attempts and self.global_attempts[0]<=now-60:self.global_attempts.popleft()
            if len(self.global_attempts)>=30:return 429
            # Bounded cardinality, per-IP and per-account rate limits. Global
            # rate prevents bypass by rotating keys. No password is retained.
            for table,key,limit in ((self.attempts,ip,6),(self.accounts,account,5)):
                for old,q in list(table.items()):
                    if q[-1]<=now-60:table.pop(old,None)
                if key not in table and len(table)>=1024:return 429
                q=table.setdefault(key,collections.deque())
                while q and q[0]<=now-60:q.popleft()
                if len(q)>=limit:return 429
                q.append(now)
            self.global_attempts.append(now);self.reserved+=1;self.pending_accounts.add(account);return 200
    def release(self,account,session=None):
        with self.lock:
            self.reserved-=1;self.pending_accounts.discard(account)
            if session:
                session.account=account;self.sessions[session.key]=session
    def get(self,key):
        with self.lock:
            return self.sessions.get(key)
    def all(self):
        with self.lock:return list(self.sessions.values())
