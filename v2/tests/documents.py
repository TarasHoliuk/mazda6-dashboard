"""Offline routing tests, no phone or private documents required."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from documents import plan, category

def group(texts, message='', ids=None):
    return plan(texts, message, [dict(type='unknown',group=str(i)) for i in (ids or range(1,len(texts)+1))])

a='Акт робіт СТО БРС 10.06.2026'
b='Акт надання послуг 12.08.2026'
c='Рекомендації'
d='UKRNAFTA Акції Сплачено'
assert group([a,c,d])==[([0,1],'visit'),([2],'ukrnafta')]
assert group([a,c,b,c],'Перші два з БРС, ще два з НІКО',[1,1,3,3])==[([0,1],'visit'),([2,3],'visit')]
assert len(group([a,b],'Один візит',[1,1]))==2
assert len(group([a,c],'Кожне окремо',[1,1]))==2
assert group([a,c],'Разом')==[([0,1],'visit')]
assert category('Бензин 95','unknown')=='paper'
assert category('Витрачено OKKO','unknown')=='fishka'
assert category('','visit')=='unknown'
print('PASS document types, dates, grouping, separation')
assert group([a,c,b,c],'Перші два до останнього візиту БРС. Другі два це новий візит НІКО.',[1,1,1,1])==[([0,1],'visit'),([2,3],'visit')]
assert group([a,c,b,c],'',[1,1,1,1])==[([0,1],'visit'),([2,3],'visit')]
