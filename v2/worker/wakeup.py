"""Realtime is only a hint. A valid leased job is required to take the CPU lock."""
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from urllib.parse import urlencode

TOPIC = 'realtime:vidmitka-queue-v1'


def listen(config, signal, ready=None):
    sys.path.insert(0, str(Path.home()/'.vidmitka-codex/ws17'))
    try:
        import websocket
    except ImportError:
        return
    url = config['url'].replace('https://', 'wss://') + '/realtime/v1/websocket?'
    url += urlencode({'apikey':config['key'], 'vsn':'1.0.0'})
    last = 0
    backoff = 5
    while True:
        ws = None
        try:
            ws = websocket.create_connection(url, timeout=12)
            def send(topic, event, payload, ref):
                ws.send(json.dumps(dict(topic=topic,event=event,payload=payload,ref=str(ref))))
            send(TOPIC,'phx_join',{'config':{'broadcast':{'self':False,'ack':False},
                 'presence':{'enabled':False},'postgres_changes':[], 'private':False}},1)
            beat = time.monotonic()
            ref = 1
            waiting = False
            while True:
                if time.monotonic()-beat>=20:
                    if waiting:
                        break
                    ref += 1
                    send('phoenix','heartbeat',{},ref)
                    waiting = True
                    beat = time.monotonic()
                try:
                    msg=json.loads(ws.recv())
                except websocket.WebSocketTimeoutException:
                    continue
                event=msg.get('event')
                payload=msg.get('payload') or {}
                if event in ('phx_error','phx_close') or (event=='phx_reply' and payload.get('status')!='ok'):
                    break
                if event=='phx_reply' and msg.get('ref')==str(ref):
                    waiting=False
                    backoff=5
                    if ready: ready.set()
                if (event=='broadcast' and msg.get('topic')==TOPIC and
                    payload.get('event')=='check' and time.monotonic()-last>=3):
                    last=time.monotonic()
                    signal.set()
        except Exception:
            pass
        finally:
            if ws:
                ws.shutdown()
        time.sleep(backoff)
        backoff=min(120,backoff*2)


def start(config):
    prepare()
    signal=threading.Event()
    threading.Thread(target=listen,args=(config,signal),daemon=True).start()
    return signal


def switch(active):
    try:
        return subprocess.run(['termux-wake-lock' if active else 'termux-wake-unlock'],
                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,timeout=6).returncode==0
    except (OSError,subprocess.TimeoutExpired):
        return False


marker=Path.home()/'.vidmitka-codex/processing'
def recover():
    if marker.exists() and switch(False):
        marker.unlink(missing_ok=True)


@contextmanager
def processing():
    marker.touch()
    try:
        acquire()
        yield
    finally:
        recover()
        prepare()


# Keep one idle command ready. Starting app_process after a radio wake can
# exceed Android's short wake window. EOF (worker exit) performs no action.
_prepared = None


def prepare():
    global _prepared
    helper=marker.parent/'prepare-wake.jar'
    if _prepared is not None or not helper.is_file():
        return
    apk=Path(os.environ['PREFIX'])/'libexec/termux-am/am.apk'
    if not apk.is_file():
        return
    env={k:v for k,v in os.environ.items() if k.startswith(('ANDROID_', 'TERMUX_')) or k in ('HOME','PATH','TMPDIR','PREFIX','EXTERNAL_STORAGE','BOOTCLASSPATH','DEX2OATBOOTCLASSPATH')}
    env['CLASSPATH']=str(helper)+':'+str(apk)
    try:
        _prepared=subprocess.Popen(['/system/bin/app_process','-Xnoimage-dex2oat','/','PrepareWake'],
            env=env,stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    except OSError:
        pass


def acquire():
    global _prepared
    proc,_prepared=_prepared,None
    if proc is not None:
        try:
            proc.communicate(b'\x01',timeout=5)
            if proc.returncode==0:
                return
        except (OSError,subprocess.TimeoutExpired):
            proc.kill()
            proc.wait()
    switch(True)
