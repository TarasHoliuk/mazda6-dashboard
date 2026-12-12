'use strict';
const $ = id => document.getElementById(id);
const el = (tag, text) => { const node=document.createElement(tag); if(text!=null) node.textContent=text; return node; };
const fmt = n => n==null?'—':n.toLocaleString('uk-UA',{minimumFractionDigits:2,maximumFractionDigits:2});
const demo=[
 ['2025-02-04','Пальне','OKKO · А-95',1380,24,'Підтверджено','Навчальний приклад'],
 ['2025-02-12','СТО','Заміна оливи',690,null,'Підтверджено','Виконано'],
 ['2025-02-12','Запчастини','Оливний фільтр',260,null,'Підтверджено','Матеріали'],
 ['2025-03-08','Пальне','UKRNAFTA · А-95',1190,20,'Підтверджено','Навчальний приклад'],
 ['','СТО','Огляд підвіски',480,null,'На звірку','Заплановано']];
const columns=['Дата','Категорія','Позиція','Сума, грн','Літри','Статус','Джерело / примітка','АЗС','Нетто, грн/л','Тип ТО'];
const schema=['Дата','Категорія','Позиція','Сплачено або сума-кандидат, грн','Літри','Статус','Джерело / примітка'];
function parseCSV(source){
 const result=[]; let row=[], field='', quoted=false;
 source=source.replace(/^\uFEFF/,'');
 for(let i=0;i<source.length;i++){
  const c=source[i];
  if(c==='"' && quoted && source[i+1]==='"'){field+='"';i++;}
  else if(c==='"') quoted=!quoted;
  else if(!quoted && c===';'){row.push(field.trim());field='';}
  else if(!quoted && (c==='\n'||c==='\r')){if(c==='\r' && source[i+1]==='\n')i++;row.push(field.trim());if(row.some(Boolean))result.push(row);row=[];field='';}
  else field+=c;
 }
 if(quoted)throw Error('Незакриті лапки у CSV.');
 row.push(field.trim());if(row.some(Boolean))result.push(row);
 const headings=result.shift()||[];
 const indexes=schema.map(h=>headings.indexOf(h));
 if(indexes.includes(-1))throw Error('Перевірте заголовки та роздільник CSV (;).');
 return result.map((cells,i)=>{
  if(cells.length!==headings.length)throw Error('Невірна кількість полів у записі '+(i+1));
  const values=indexes.map(j=>cells[j]);
  for(const j of [3,4]){
   if(!values[j]){values[j]=null;continue;}
   const str=values[j].replace(/\s/g,'').replace(',','.');
   if(!/^[+-]?\d+(\.\d+)?$/.test(str)||!Number.isFinite(Number(str)))throw Error('Перевірте число у записі '+(i+1));
   values[j]=Number(str);
  }
  return values;
 });
}
let data=[], sort=0, direction=-1, estimateStatus='';
const isPaid=r=>r[5]==='Підтверджено'||(estimateStatus && r[5]===estimateStatus);
const isFuel=r=>/пальне|паливо|азс/i.test(r[1])&&r[4]>0;
const sum=(rows,key)=>rows.reduce((total,r)=>total+(r[key]??0),0);
function enrich(r){
 const station=(r[2]+' '+r[6]).match(/OKKO|ОККО|UKRNAFTA|УКРНАФТА/i)?.[0]||'';
 const type=/запчаст|шин/i.test(r[1])?'Деталі / матеріали':/СТО|обслуговування|ремонт/i.test(r[1])?'Сервіс':'';
 return [...r,isFuel(r)?station:'',isFuel(r)&&r[3]!=null?r[3]/r[4]:null,type];
}
function options(id,first,items){$(id).replaceChildren(new Option(first,''),...items.map(x=>new Option(x,x)));}
function load(rows,local){
 document.body.classList.remove("locked");
 data=rows.map(enrich);
 const statuses=[...new Set(data.map(r=>r[5]))].sort();
 const estimates=statuses.filter(s=>/^За оцінкою\s+\S+/u.test(s));
 estimateStatus=estimates.length===1?estimates[0]:'';
 options('cat','Усі категорії',[...new Set(data.map(r=>r[1]))].sort());
 options('month','Увесь період',[...new Set(data.map(r=>month(r)))].sort());
 options('status','Враховані витрати',statuses);
 $('status').add(new Option('Усі статуси','*'));$('search').value='';$('section').selectedIndex=0;
 for(const input of $('inputs').querySelectorAll('input'))input.value='';
 $('mode').textContent=local?'Відкрито локальний журнал':'Демонстраційні дані';render();
}
const month=r=>/^\d{4}-\d{2}/.test(r[0])?r[0].slice(0,7):'Без точного місяця';
const colors=['#ab4635','#456c70','#c08939','#75744b','#755e78','#447683'];
function groups(rows,key){
 const totals=new Map();for(const r of rows){const k=key(r);totals.set(k,(totals.get(k)||0)+(r[3]??0));}return [...totals];
}
function charts(rows){
 const byMonth=groups(rows,month).sort(([a],[b])=>a.localeCompare(b));
 const max=Math.max(1,...byMonth.map(x=>Math.abs(x[1])));
 const bars=$('bars');bars.replaceChildren();
 for(const [k,v] of byMonth){const line=el('div');line.className='bar';line.append(el('span',k),el('b',fmt(v)+' ₴'));const track=el('div');track.className='track';const bar=el('div');bar.className='fill';bar.style.width=Math.abs(v)/max*100+'%';track.append(bar);bars.append(line,track);}
 const pie=$('pie');pie.replaceChildren();const categories=groups(rows,r=>r[1]).sort((a,b)=>b[1]-a[1]);
 const total=categories.reduce((s,x)=>s+Math.max(0,x[1]),0);let offset=0;const stops=[];
 categories.forEach(([k,v],i)=>{const color=colors[i%colors.length];if(v>0){const end=offset+v/total*100;stops.push(color+' '+offset+'% '+end+'%');offset=end;}const line=el('div');line.className='legend';const label=el('span');const dot=el('span');dot.className='dot';dot.style.background=color;label.append(dot,k);line.append(label,el('b',fmt(v)+' ₴'));pie.append(line);});
 if(total){const ring=el('div');ring.className='donut';ring.style.background='conic-gradient('+stops.join(',')+')';pie.prepend(ring);}
 if(!rows.length){bars.textContent=pie.textContent='Немає записів за цими фільтрами.';}
}
function calc(){
 const [km,capacity,start,end]=['km','tank','start','end'].map(id=>$(id).value===''?NaN:Number($(id).value));
 const liters=sum(data.filter(r=>isPaid(r)&&isFuel(r)),4);
 const used=liters+capacity*(start-end)/100;
 $('estimate').textContent=km>0&&capacity>0&&[start,end].every(n=>n>=0&&n<=100)&&used>=0?
 'Придбано '+fmt(liters/km*100)+' л/100 км · Витрачено орієнтовно '+fmt(used)+' л, або '+fmt(used/km*100)+' л/100 км з урахуванням залишку.':'Заповніть чотири поля для розрахунку.';
}
function render(){
 const rows=data.filter(r=>(!$('cat').value||r[1]===$('cat').value)&&(!$('month').value||month(r)===$('month').value)&&($('status').value==='*'||($('status').value?r[5]===$('status').value:isPaid(r))));
 const fuel=rows.filter(isFuel);
 const metrics=[[$('status').value?'Сума вибраних записів':'Враховані витрати',fmt(sum(rows,3))+' ₴'],['Заправки',fuel.length],['Придбано пального',fmt(sum(fuel,4))+' л'],['Вартість пального',fmt(sum(fuel,3))+' ₴']];
 $('metrics').replaceChildren(...metrics.map(([label,value])=>{const card=el('article');card.append(el('small',label),el('b',value));return card;}));
 charts(rows);calc();
 const q=$('search').value.toLocaleLowerCase('uk');
 const shown=rows.filter(r=>(!$('section').selectedIndex||($('section').selectedIndex===1?isFuel(r):r[9]))&&r.join(' ').toLocaleLowerCase('uk').includes(q)).sort((a,b)=>{
 const x=a[sort],y=b[sort];if(x==null||x==='')return y==null||y===''?0:1;if(y==null||y==='')return -1;
 return direction*(typeof x==='number'?x-y:String(x).localeCompare(String(y),'uk',{numeric:true}));});
 $('head').replaceChildren(...columns.map((c,i)=>{const th=el('th');th.scope='col';const b=el('button',c+(sort===i?(direction===1?' ↑':' ↓'):''));if(sort===i)th.setAttribute('aria-sort',direction===1?'ascending':'descending');b.onclick=()=>{direction=sort===i?-direction:1;sort=i;render();};th.append(b);return th;}));
 $('rows').replaceChildren(...shown.map(r=>{const tr=el('tr');r.forEach((v,i)=>tr.append(el('td',[3,4,8].includes(i)?fmt(v):v||'—')));return tr;}));
 $('count').textContent='Записів у таблиці: '+shown.length;
}
for(const [id,title,max] of [['km','Відстань, км'],['tank','Місткість бака, л'],['start','Бак на початку, %',100],['end','Бак наприкінці, %',100]]){
 const label=el('label',title),input=el('input');input.id=id;input.type='number';input.step='any';input.min=0;if(max)input.max=max;input.oninput=calc;label.append(input);$('inputs').append(label);
}
for(const id of ['cat','month','status','section','search'])$(id).oninput=render;
$('demo').onclick=()=>load(demo,false);
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{load(parseCSV(await f.text()),true);}catch(err){$('mode').textContent='Імпорт не виконано. '+err.message;}finally{e.target.value='';}};

function decodeUrl64(value) {
 const base64=value.replace(/-/g,'+').replace(/_/g,'/');
 return Uint8Array.from(atob(base64), c=>c.charCodeAt(0));
}
async function unlock(value) {
 $('unlockKey').value='';
 try {
  if(!/^[A-Za-z0-9_-]{43}$/.test(value)) throw Error();
  const key=await crypto.subtle.importKey('raw',decodeUrl64(value),'AES-GCM',false,['decrypt']);
  const response=await fetch('./ledger.bin',{credentials:'omit',referrerPolicy:'no-referrer'});
  if(!response.ok) throw Error();
  const envelope=new Uint8Array(await response.arrayBuffer());
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:envelope.slice(0,12)},key,envelope.slice(12));
  const bundle=JSON.parse(new TextDecoder().decode(bytes));
  load(parseCSV(new TextDecoder().decode(decodeUrl64(bundle.csv))),true);
  ['km','tank','start','end'].forEach((id,i)=>$(id).value=bundle.drive[i]);
  calc();
  $('mode').textContent='Журнал розшифровано у цій вкладці.';
 } catch {
  $('mode').textContent='Не вдалося відкрити журнал. Перевірте ключ і з’єднання.';
 }
}
document.body.classList.add('locked');
$('mode').textContent='Журнал закрито. Введіть ключ або відкрийте власний CSV.';
$('unlock').onclick=()=>unlock($('unlockKey').value.trim());
$('unlockKey').onkeydown=e=>{if(e.key==='Enter')$('unlock').click();};
if(location.hash){
 const value=new URLSearchParams(location.hash.slice(1)).get('k');
 history.replaceState(null,'',location.pathname+location.search);
 if(value)unlock(value);
}
