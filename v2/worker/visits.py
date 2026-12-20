from core import *
import lab,base64
from decimal import Decimal
from datetime import date
from resource import getrusage,RUSAGE_SELF
def vision(im):
 buf=BytesIO()
 ImageOps.expand(im,12,255).save(buf,format='PNG')
 content=[dict(type='image_url',image_url=dict(url='data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode())),dict(type='text',text='Перепиши весь текст на фрагменті документа дослівно. Українська мова. Збережи цифри, латинські коди. Лише текст без пояснень.')]
 req=dict(model='local',temperature=0,max_tokens=75,chat_template_kwargs=dict(enable_thinking=False),messages=[dict(role='user',content=content)])
 c=lab.connect()
 try:
  c.request('POST','/v1/chat/completions',json.dumps(req),lab.auth())
  r=json.load(c.getresponse())['choices'][0]
  return r['message']['content'].strip() if r['finish_reason']=='stop' else None
 except Exception:return None
 finally:c.close()
def num(s):
 s=re.sub(r'грн|\s','',s.lower()).replace(',','.')
 return Decimal(s) if re.fullmatch(r'\d+(?:\.\d{1,2})?',s) else None
def kop(s):
 n=num(s)
 return int(n*100) if n is not None else None
def event(group,docs):
 pages=[docs[i-1] for i in group]
 main,=[d for d in pages if d['rows']]
 labels=' '.join(main['meta']).upper()
 km=re.search(r'(?:ПРОБІГ\s*:?\s*)(\d{5,7})',labels)
 stamp=re.search(r'TIMESTAMP (\d{4}-\d\d-\d\d)',labels)
 service='НІКО-ЗАХІД' if 'НІКО-ЗАХІД' in labels else 'СТО БРС' if 'СТО БРС' in labels else None
 flags=['confirm_names_and_codes','check_existing_visit']
 v=dict(photos=group,service=service,date=date.fromisoformat(stamp[1]).isoformat() if stamp else None,km=int(km[1]) if km else None,works=[],parts=[],review=flags)
 for k in ('date','km','service'):
  if v[k] is None:flags.append('missing_'+k)
 for j,r in enumerate(main['rows'],1):
  if r['kind'] not in ('part','work'):raise ValueError('unknown section')
  title=r.get('retry') or r['text']
  item=dict(name=title or None,amount_kop=kop(r['amount']))
  if 'retry' in r:item.update(first_read=r['text'],source='qwen');flags.append('verify_retry_'+str(j))
  if not title:flags.append('missing_name_'+str(j))
  if 'qty' in r:
   q=num(r['qty']);item['quantity']=float(q) if q is not None else None
  if 'unit' in r:
   u=kop(r['unit']);item['unit_price_kop']=u
   if q is not None and u is not None and q*u==item['amount_kop']:pass
   elif q is not None and u is not None and r['amount'].isdigit() and int(r['amount'])==q*u:
    item.update(amount_kop=int(q*u),separator_inferred=True,printed_ocr=r['amount'])
   else:flags.append('price_mismatch_'+str(j))
  if 'latin' in r:
   matches=re.findall(r'(?<!\S)(?=[A-Z0-9-]*[A-Z])(?=[A-Z0-9-]*[0-9])[A-Z0-9][A-Z0-9-]{4,}(?!\S)',r['latin'])
   item['article_candidate']=matches[0] if len(matches)==1 else None
  if 'code' in r:item['code_candidate']=r['code']
  v[r['kind']+'s'].append(item)
 for k in ('works','parts'):
  vals=[a['amount_kop'] for a in v[k]]
  v[k+'_kop']=sum(vals) if None not in vals else None
 w,p=v['works_kop'],v['parts_kop']
 total=None if None in (w,p) else w+p
 sums=main['summaries']
 if main['layout']=='wide':
  printed=[kop(s) for s in sums]
  matched=len(printed)==6 and printed[::2]==[p,w,total]
  actual=printed[4] if len(printed)==6 else None
 else:
  actual=next((kop(s) for label,s in sums if 'сього' in label.lower()),None)
  matched=actual==total
 v.update(total_kop=total,printed_total_kop=actual,totals_match=matched and actual is not None)
 if not v['totals_match']:flags.append('verify_totals')
 lists=[d for d in pages if d['notes']]
 v.update(comment=None,comment_photo=None)
 if lists:
  source=max(lists,key=lambda d:(not d['rows'],len(d['notes'])))
  for d in lists:
   if source==d:continue
   sims=[SequenceMatcher(None,a.lower(),b.lower()).ratio() for a,b in zip(source['notes'],d['notes'])]
   if len(d['notes'])!=len(source['notes']) or min(sims)<.55:
    flags.append('conflicting_notes');v['other_notes']=d['notes']
   else:v['duplicate_photo']=d['photo']
  v.update(comment='Рекомендації СТО\n'+'\n'.join(source['notes']),comment_photo=source['photo'])
 return v
