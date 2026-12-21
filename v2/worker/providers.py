"""Exactly one result per lease. Providers do not have write callbacks."""
import json
from pathlib import Path
import subprocess
import sys

from codex_bridge import BASE, codex


def control(*args):
    return subprocess.run(['bash', 'server.sh', *args], cwd=Path(__file__).resolve().parent.parent,
                          timeout=45, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode


def local(job):
    # OCR loads large ONNX models. Keep them in a short-lived child.
    managed=(BASE/'on-demand').exists()
    try:
        if managed and control('status'):
            try:
                control('start','qwen','2')
            except subprocess.TimeoutExpired:
                if job['mode']=='chat':
                    raise
        child=subprocess.run([sys.executable,'-B','phone.py','local'],
                             input=json.dumps(job).encode(),capture_output=True,
                             timeout=75 if job['mode']=='chat' else 440,check=True)
        return json.loads(child.stdout)
    finally:
        if managed:
            try:
                control('stop')
            except subprocess.TimeoutExpired:
                pass


def process_job(job):
    # Never pass device credentials, ticket or task ID into either provider.
    clean={k:job[k] for k in ('mode','text','photos','explanation') if k in job}
    if clean['mode'] in ('chat','auto') and (BASE/'enabled').is_file():
        try:
            return codex(clean)
        except Exception:
            # Includes no network, expired login, plan limits and invalid output.
            pass
    result=local(clean)
    if clean['mode']=='chat':
        result['provider']='local'
    for group in result.get('groups',[]):
        group['doc']['provider']='local'
    return result
