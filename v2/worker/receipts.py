from core import *
from decimal import Decimal,ROUND_HALF_UP
import datetime
def fuel_parse(lines,source):
 def money(x):return int(Decimal(x.replace(' ','').replace(',','.'))*100)
 def price(c):return str((Decimal(c)*10/ml).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)) if c is not None else None
 def number(v):return re.search(r'\d[\d ]*[.,]\d{1,3}|\d[\d ]*',v)[0]
 def lit(v):return int(Decimal(number(v).replace(',','.'))*1000)
 s='\n'.join(v for x,y,v,c in lines)
 date=re.search(r'\b(\d\d[./-]\d\d[./-](?:20\d\d|\d\d))\b',s)[1]
 day,month,year=re.split(r'[./-]',date)
 iso=datetime.date(int(year)+(2000 if len(year)==2 else 0),int(month),int(day)).isoformat()
 brand='UKRNAFTA' if source=='ukrnafta' else ('WOG' if 'ВОГ' in s else 'OKKO' if 'ОККО' in s or 'OKKO' in s else None)
 x,y,f,c=next(a for a in lines if re.match('Бензин|ПАЛИВО ДИЗ|[AА]95',a[2],re.I))
 discount=gross=paid=other=None
 flags=[]
 if source=='paper':
  nearby=[(l,v) for l,j,v,_ in lines if abs(j-y)<85 and re.search(r'\d+[.,]\d\d',v)]
  from itertools import permutations
  candidates=set()
  for ((xl,vl),(xp,vp),(xt,vt)) in permutations(nearby,3):
   if any(re.search("Л[ІI]",v) for _,v in nearby) and not re.search("Л[ІI]",vl):continue
   if not any(re.search("Л[ІI]",v) for _,v in nearby) and xl>=xp:continue
   if lit(vl)*money(number(vp))==money(number(vt))*1000:
    candidates.add((lit(vl),money(number(vt))))
  if len(candidates)!=1: raise ValueError('ambiguous')
  ml,amount=candidates.pop()
  if 'ТАЛОНИ' in s:flags.append('voucher_no_new_spend_assumed')
  else:paid=amount;flags.append('prepayment')
  flags+=['two_digit_year','check_fuel_spelling']
  transaction=amount
 else:
  def value(label):
   a,b,*_=next(row for row in lines if row[1]>y and re.search(label,row[2]))
   return money(number(next(v for x,j,v,c in lines if x>a and abs(b-j)<10 and re.search(r'\d',v))))
  ml=lit(next(v for x,j,v,c in lines if j>y and re.fullmatch(r'\d+[.]\d+',v)))
  amount=value('[СC][уy][мm][аa]')
  if source=='fishka':
   paid=amount
   a,b,*_=next(row for row in lines if 'Витрачено' in row[2])
   transaction=money(number(next(v for x,j,v,c in lines if j>b and abs(a-x)<60 and re.match('^\\d',v))))
   other=transaction-amount
   if other:
    flags.append('exclude_nonfuel')
    if not any(re.fullmatch('[0-9]+[.,][0-9]+',v) and money(v)==other for x,j,v,c in lines if j<y):flags.append('other_not_verified')
  else:
   gross=amount;discount=value('Акції');paid=value('Сплачено');transaction=paid
   if gross-discount!=paid or gross!=value('Загалом'):flags.append('arithmetic')
 if gross is None:flags.append('gross_unknown')
 return dict(source_hint=source,brand=brand,date=iso,fuel_ocr=f,ml=ml,transaction_kop=transaction,nonfuel_kop=other,fuel_value_kop=amount if gross is None else paid,paid_fuel_kop=paid,discount_kop=discount,before_kop=gross,before_uah_l=price(gross),after_uah_l=price(paid),document_uah_l=price(amount) if source=='paper' else None,flags=flags)
def lines(raw):
 ratio=min(1,1536/max(raw.size))
 raw=raw.resize(tuple(round(x*ratio/32)*32 for x in raw.size))
 bb=boxes(raw)
 results=[]
 for b in bb:
  l,r,y,k,h=b
  if r-l<h*1.2:continue
  q=crop(raw,b)
  if np.median(np.asarray(q))<105:q=ImageOps.invert(q)
  v,conf=rec(ImageOps.autocontrast(q))
  if not v or re.search(r'(?:\d[\s-]?){8,}|картк|оператор|касир|фіскал|адрес|област|вул\.|район|м\. |чек №',v,re.I):continue
  results.append([l,round(y),v,conf])
 return results

def extract(raw,source):
 return fuel_parse(lines(raw),source)
