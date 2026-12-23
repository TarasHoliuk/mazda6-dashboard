"""Run in the existing a52-lab/full environment. Only use private config."""
import base64, hashlib, json, os, secrets, sys, time, urllib.request
from pathlib import Path
from io import BytesIO
from PIL import Image,ImageOps

config=Path.home()/'.vidmitka-device'
def setup(url,key):
    os.umask(0o077)
    token=secrets.token_hex(32)
    pair=secrets.token_hex(16)
    with config.open('x') as f:
        json.dump(dict(url=url,key=key,token=token),f)
    print(hashlib.sha256(token.encode()).hexdigest(),hashlib.sha256(pair.encode()).hexdigest(),pair)

def read(photo):
    with Image.open(BytesIO(base64.b64decode(photo,validate=True))) as img:
        if img.format not in ('JPEG','PNG','WEBP') or min(img.size)<96 or max(img.size)>2400:
            raise ValueError()
        return ImageOps.exif_transpose(img).convert('L')

def uah(kop):
    return None if kop is None else kop/100

def process(mode,photos):
    from receipts import extract
    if mode!='visit':
        f=extract(read(photos[0]),mode)
        if 'arithmetic' in f['flags'] or f['nonfuel_kop'] and f['nonfuel_kop']<0:
            raise ValueError()
        note='Перевірте тип пального, літри та суму.'
        if f['paid_fuel_kop'] is None:
            note='Талони. Перевірте, чи була нова оплата. Не дублюйте покупку талонів.'
        elif f['nonfuel_kop']:
            note+=f" Інші товари на {uah(f['nonfuel_kop']):.2f} ₴ виключені."
        if f['before_kop'] is None:note+=' Ціну до знижки не підтверджено.'
        return dict(kind='fuel',station=f['brand'] or '',fuel_type=f['fuel_ocr'],
                    liters=f['ml']/1000,paid=uah(f['paid_fuel_kop']),gross_uah=uah(f['before_kop']),
                    date=f['date'],note=note)
    from visits import parse,event,vision
    docs=[]
    for i,p in enumerate(photos,1):
        im=read(p)
        if im.width>im.height:im=im.transpose(Image.Transpose.ROTATE_90)
        d,pending=parse(im,i)
        for idx,crop in pending[:2]:
            try:
                retry=vision(crop)
                if retry and len(retry)<=500:d['rows'][idx]['retry']=retry
            except Exception:pass
        docs.append(d)
    v=event(list(range(1,len(docs)+1)),docs)
    warnings='Звірте назви, кількість, артикули й дату. Перевірте наявні візити.'
    if not v['totals_match']:warnings+=' Підсумки не підтверджено. Вкажіть суму вручну.'
    if any(not d['rows'] and not d['notes'] for d in docs):warnings+=' Додаткову сторінку не розпізнано. Перевірте рекомендації з фото.'
    if 'conflicting_notes' in v['review']:warnings+=' Рекомендації відрізняються між фото.'
    def item(r):
        code=r.get('article_candidate') or r.get('code_candidate')
        name=r['name'] or ''
        return dict(name=(name+' '+code if code and code not in name else name), amount_uah=uah(r['amount_kop']))
    return dict(kind='visit',date=v['date'] or '',odometer_km=v['km'],note=warnings,
        comments=[v['comment']] if v['comment'] else [],paid=uah(v['total_kop']) if v['totals_match'] else None,
        visit=dict(service=v['service'] or '',labor=[item(r) for r in v['works']],
        parts=[dict(**item(r),quantity=r.get('quantity'),unit='шт.',unit_price_uah=uah(r.get('unit_price_kop'))) for r in v['parts']]))

def local_answer(job):
    if job['mode']=='chat':
        from chat import interpret
        return interpret(job['text'])
    if job['mode']=='auto':
        from documents import analyze
        return analyze(job['photos'],job.get('explanation') or '',read,process)
    answer=process(job['mode'],job['photos'])
    if job.get('explanation'):
        from intent import hints
        answer['hint']=hints(job['explanation'])
    return answer


def log_state(stage, code=''):
    # Bounded, local diagnostics. No owner, job IDs, prompts, URLs or response bodies.
    try:
        path=Path.home()/'.vidmitka-codex'/'queue.log'
        if path.exists() and path.stat().st_size>16000:
            path.replace(path.with_suffix('.previous'))
        with path.open('a') as f:
            print(time.strftime('%Y-%m-%dT%H:%M:%S%z'),stage,code,file=f)
    except OSError:
        pass


def run():
    from providers import process_job
    import cover
    import fcntl
    lock=config.open()
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    c=json.load(lock)
    def rpc(endpoint="ai_work",**params):
        req=urllib.request.Request(c['url']+'/rest/v1/rpc/'+endpoint,
            data=json.dumps(dict(token=c['token'],**params)).encode(),
            headers={'apikey':c['key'],'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=30) as res:return json.load(res)
    import wakeup
    wakeup.recover()
    signal=wakeup.start(c)
    delay=5
    previous=0
    log_state('start')
    while True:
        try:
            phase='poll'
            job=rpc("assistant_work")
            now=wakeup.elapsed()
            if not previous or now-previous>60 or delay>5:
                log_state('online',round(now-previous) if previous else 0)
            previous=now
            delay=5
            if not job:
                signal.wait(25)
                continue
            phase='acquire'
            with wakeup.processing():
                try:
                    if job['mode']=='chat' and job['text'].startswith(cover.PREFIX):
                        phase='generate'
                        log_state('cover-start')
                        cover.started(c,job['id'])
                        preview=cover.generate(job['text'])
                        phase='preview'
                        answer=cover.deliver(c,job['id'],preview)
                        del preview
                        log_state('preview-sent')
                    else:
                        phase='process'
                        answer=process_job(job)
                except Exception as error:
                    log_state(phase+'-error',getattr(error,'code',type(error).__name__))
                    answer={'error':'unavailable' if job['mode']=='chat' else 'unreadable'}
                # Failure delivering a result must not invoke another provider.
                endpoint='assistant_work' if job['mode']=='chat' else 'ai_work'
                phase='reply'
                rpc(endpoint,j=job['id'],ticket=job['ticket'],answer=answer)
                if job['mode']=='chat' and job['text'].startswith(cover.PREFIX):
                    log_state('cover-reply',round(wakeup.elapsed()-now))
                del job,answer
        except Exception as error:
            log_state(phase+'-error',getattr(error,'code',type(error).__name__))
            signal.wait(delay)
            delay=min(delay*2,30)

if __name__=='__main__':
    if len(sys.argv)==4 and sys.argv[1]=='setup':setup(*sys.argv[2:])
    elif sys.argv[1:]==['local']:
        import contextlib
        with contextlib.redirect_stdout(sys.stderr):
            answer=local_answer(json.load(sys.stdin))
        print(json.dumps(answer,allow_nan=False))
    else:run()
