import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const file = (name) => readFile(new URL("../backend/" + name + ".sql", import.meta.url), "utf8");
const run = (sql, ...args) => db.query(sql, args).then((q) => q.rows);
const fail = (call, code) => assert.rejects(call, (e) => !code || e.code === code);
const [alice, bob, vehicle, id] = Array.from({ length: 4 }, () => randomUUID());
const login = (user) => db.exec(`reset role; set role authenticated; set test.user_id='${user}'`);
const write = (car, event, rev=0) => run("select public.write_event($1,$2,$3)",car,event,rev);
const remove = (car, key, rev) => run("select public.delete_event($1,$2,$3)",car,key,rev);
const create = (name, km=null, tank=null) => run("select public.create_vehicle($1,$2,$3) as car",name,km,tank);
const ledger = async (car) => (await run("select ledger from public.auto_ledgers where vehicle_id=$1",car))[0]?.ledger;
const sample = {
  id, date:"2024-02-29", kind:"expense", title:"Sample", status:"Підтверджено",
  category:"Тест", source:"Test", paid:12.34, tags:["tag A","tag B"], note:"", liters:null
};
const part = {name:"Part", quantity:2, unit:"unit", unit_price_uah:null, amount_uah:null};
const visit = {
  expense_id:"v", date:sample.date, service:"Workshop", description:"Notes", odometer_km:null,
  labor_total_uah:10, parts_total_uah:2.34, total_uah:sample.paid,
  parts:[part], labor:[{name:"Labor",amount_uah:10}], comments:["first","second"]
};
const {kind, ...base} = sample;
const source = {
  items:[
    {...base,id:"v",category:"СТО"},
    {...base,id:"f",title:"Example OKKO",category:"Пальне",liters:1.235},
    {...base,id:"p",date:"2023-12",category:"СТО",tags:["Запчастини"],parts:[part]},
    {...base,id:"r",date:"",category:"",source:"",paid:null,status:"На звірку",note:"Original"},
    {...base,id:"s",category:"СТО"}
  ],
  services:[visit], drive:[500,30,10,20],
};
try {
  await db.exec(`create role anon;create role authenticated;create schema auth;
    grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.user_id',true)::uuid$$;
    insert into auth.users values ('${alice}'),('${bob}')`);
  await db.exec(await file("schema"));
  await db.exec(await file("expenses"));
  const sql = await file("v3");
  const bad = {...source,services:[{...visit,expense_id:"absent"}]};
  await run("insert into public.auto_ledgers values ($1,$2,'Sample',$3)",alice,vehicle,bad);
  await assert.rejects(db.exec(sql),/roundtrip/);
  await db.exec("rollback");
  assert.deepEqual(await ledger(vehicle),bad);
  await run("update public.auto_ledgers set ledger=$1",source);
  await db.exec(sql);
  await assert.rejects(db.exec(sql));
  await db.exec("rollback");
  assert.deepEqual((await run("select ledger from autostat_private.auto_ledgers"))[0].ledger,source);
  assert.equal((await run("select to_regprocedure('public.save_expense(uuid,text,jsonb,jsonb)') as fn"))[0].fn,null);

  await db.exec("set role anon");
  await fail(ledger(vehicle),"42501");
  await fail(write(vehicle,sample),"42501");
  await fail(create("test"),"42501");
  await fail(remove(vehicle,"p",1),"42501");
  await login(bob);
  for (const t of ["vehicles","expenses","categories","payment_sources","tags","expense_tags",
    "expense_comments","expense_parts","service_visits","service_labor","fuel_entries","auto_ledgers"]) {
    assert.deepEqual(await run("select * from public."+t),[]);
    assert.equal((await run("select has_table_privilege(current_user,$1,'DELETE') as allowed","public."+t))[0].allowed,false);
  }
  await fail(run("select * from autostat_private.auto_ledgers"),"42501");
  await fail(run("select autostat_private.store_event($1,$2,$3,0,true)",alice,vehicle,sample),"42501");
  await fail(write(vehicle,sample),"42501");
  await fail(remove(vehicle,"v",1),"42501");
  await fail(create("  "));
  await fail(create("x",12,-1));
  const bobCar=(await create("Demo"))[0].car;
  assert.deepEqual(await ledger(bobCar),{items:[],services:[],drive:[null,null]});
  await write(bobCar,sample);
  assert.equal((await ledger(bobCar)).items.length,1);
  await login(alice);
  assert.equal(await ledger(bobCar),undefined);
  const restored=await ledger(vehicle);
  assert.deepEqual(restored.items.map(e=>e.kind),["visit","fuel","parts","expense","service"]);
  assert.deepEqual(restored.services,source.services);
  assert.deepEqual(restored.drive,source.drive);
  assert.equal(restored.items[1].station,"OKKO");
  assert.deepEqual(restored.items[0].comments,visit.comments);
  assert.deepEqual(restored.items[2].parts,[part]);
  await fail(run("update public.expenses set paid=1"),"42501");
  await fail(write(vehicle,{...sample,owner_id:bob}),"22023");
  for(const patch of [{source:" "},{title:null},{date:"2023-02-29"},{date:""},{date:"2024-13"},
    {paid:1.234},{paid:-1},{paid:"3"},{kind:"other"},{tags:["a","a"]},{comments:[null]},
    {kind:"fuel",category:"Пальне",station:"Test",liters:-1},{id:"legacy"},
    {kind:"visit",category:"СТО",visit:{...visit,expense_id:id,parts_total_uah:5}},
    {kind:"visit",category:"СТО",visit:{...visit,expense_id:id,labor_total_uah:null,parts_total_uah:100}},
    {comments:["x".repeat(4001)]},{comments:Array(101).fill("x")},{paid:null},
    {kind:"parts",category:"СТО",parts:[{...part,quantity:0}]}]) {
    await fail(write(vehicle,{...sample,...patch}));
  }
  await write(vehicle,{...sample,status:"На звірку"});
  await fail(write(vehicle,sample),"PT409");
  const saved=(await ledger(vehicle)).items.at(-1);
  assert.equal(saved.status,"Підтверджено");
  assert.equal(saved.version,1);
  const edit={...saved,category:"СТО",kind:"parts",parts:[part],comments:["ok"]};
  await write(vehicle,edit,1);
  await fail(write(vehicle,edit,1),"PT409");
  await fail(remove(vehicle,id,1),"PT409");
  await fail(write(vehicle,{...edit,parts:[{...part,amount_uah:-2}]},2));
  const readback=(await ledger(vehicle)).items.at(-1);
  assert.deepEqual(readback.parts,[part]);
  assert.equal(readback.version,2);
  const converted={...readback,kind:"visit",parts:[],visit:{...visit,expense_id:id,comments:["ok"]}};
  await write(vehicle,converted,2);
  assert.equal((await ledger(vehicle)).services.length,2);
  await write(vehicle,{...saved,kind:"fuel",station:"Station",liters:12.25,category:"Пальне"},3);
  assert.equal((await ledger(vehicle)).services.length,1);
  await remove(vehicle,id,4);
  assert.deepEqual(await ledger(vehicle),restored);
  await write(vehicle,{...restored.items[0],comments:["updated"],visit:{...visit,comments:["updated"]}},1);
  assert.deepEqual((await ledger(vehicle)).services[0].comments,["updated"]);
  await remove(vehicle,"v",2);
  assert.equal((await ledger(vehicle)).services.length,0);
  assert.deepEqual(await run("select * from public.service_labor"),[]);
  await write(vehicle,{...restored.items[3],comments:Array(100).fill("x")},1);
  await write(vehicle,{...restored.items[3],comments:["x".repeat(4000)]},2);
  const reviewed=(await ledger(vehicle)).items[2];
  assert.equal(reviewed.comments[0].length,4000);
  assert.equal(reviewed.paid,null);
  assert.equal(reviewed.source,"");
  assert.equal((await ledger(vehicle)).items[2].status,"На звірку");
  await login(bob);
  assert.equal((await ledger(bobCar)).items.length,1);
  await db.exec("reset role");
  const legacy={...sample,id:randomUUID(),category:"СТО",kind:"service",comments:["keep"]};
  await login(alice);
  await write(vehicle,legacy);
  const beforeUpgrade=await ledger(vehicle);
  await db.exec("reset role");
  await db.exec(await file("v4"));
  await login(alice);
  const upgraded=await ledger(vehicle);
  assert.deepEqual(upgraded.items,beforeUpgrade.items.map(e=>e.kind==="service"?{...e,kind:"visit",version:e.version+1}:e));
  assert.deepEqual(upgraded.services.filter(v=>beforeUpgrade.services.some(b=>b.expense_id===v.expense_id)),beforeUpgrade.services);
  assert.deepEqual(upgraded.services.find(v=>v.expense_id===legacy.id).comments,["keep"]);
  await fail(write(vehicle,{...legacy,id:randomUUID()}),"23514");
  await db.exec("reset role");
  await db.exec(await file("v5"));
  await login(alice);
  assert.deepEqual(await ledger(vehicle),upgraded);
  const reading={id:randomUUID(),kind:"mileage",date:"2025-02-03",odometer_km:0};
  await fail(write(vehicle,{...reading,paid:1}),"22023");
  await fail(write(vehicle,{...reading,odometer_km:1.2}),"22023");
  await write(vehicle,reading);
  await fail(write(vehicle,{...sample,id:reading.id},1),"22023");
  await write(vehicle,{...reading,odometer_km:90},1);
  await fail(write(vehicle,reading,1),"PT409");
  const check=(await ledger(vehicle)).items.find(i=>i.id===reading.id);
  assert.equal(check.odometer_km,90);
  assert.equal(check.paid,null);
  await login(bob);
  await fail(write(vehicle,reading,2),"42501");
  await login(alice);
  await remove(vehicle,reading.id,2);
  const pump={...sample,id:randomUUID(),kind:"fuel",category:"Пальне",station:"Station",liters:2};
  await write(vehicle,pump);
  await fail(write(vehicle,{...sample,id:pump.id},1),"22023");
  await write(vehicle,{...pump,liters:3},1);
  await db.exec("reset role");
  await db.exec(await file("v6"));
  const spec={make:"Demo",model:"Model",year:2023,tank_l:40,active:true};
  const saveCar=(key,rev,data,initial=null)=>run("select public.save_vehicle($1,$2,$3,$4) as id",key,rev,data,initial);
  await db.exec("set role anon");
  await fail(saveCar(null,0,spec),"42501");
  await login(alice);
  const count=async()=> (await run("select count(*) as n from public.vehicles"))[0].n;
  const before=await count();
  await fail(saveCar(null,0,spec,{date:sample.date,km:-1}),"22023");
  assert.equal(await count(),before);
  const [{id:created}]=await saveCar(null,0,spec,{date:sample.date,km:100});
  const first=(await ledger(created)).items;
  assert.equal(first.length,1);
  assert.equal(first[0].kind,"mileage");
  assert.equal(first[0].odometer_km,100);
  await login(bob);
  await fail(saveCar(created,1,spec),"PT409");
  await login(alice);
  await fail(saveCar(created,1,spec,{date:sample.date,km:101}),"22023");
  await saveCar(created,1,{...spec,active:false});
  assert.equal((await run("select active from public.vehicles where vehicle_id=$1",created))[0].active,false);
  await fail(saveCar(created,1,spec),"PT409");
  assert.deepEqual((await ledger(created)).items,first);
  await db.exec("reset role");
  await db.exec(await file("v7"));
  const dropCar=(key,rev,n)=>run("select public.delete_vehicle($1,$2,$3)",key,rev,n);
  await db.exec("set role anon");
  await fail(dropCar(created,2,1),"42501");
  await login(bob);
  await fail(dropCar(created,2,1),"PT409");
  await login(alice);
  await fail(dropCar(created,1,1),"PT409");
  await fail(dropCar(created,2,0),"PT409");
  assert.deepEqual((await ledger(created)).items,first);
  const entries=(await ledger(vehicle)).items.length;
  await dropCar(vehicle,1,entries);
  assert.equal(await ledger(vehicle),undefined);
  assert.deepEqual((await ledger(created)).items,first);
  await db.exec("reset role");
  for (const relation of ["autostat_private.auto_ledgers","public.expenses","public.expense_tags","public.expense_parts","public.expense_comments","public.fuel_entries","public.service_visits","public.service_labor"])
    assert.deepEqual(await run("select 1 from "+relation+" where vehicle_id=$1",vehicle),[]);
  await login(bob);
  assert.equal(await count(),1);
  await dropCar(bobCar,1,1);
  assert.equal(await count(),0);
  await login(alice);
  await dropCar(created,2,1);
  assert.equal(await count(),0);
  const replacement=(await create("New car"))[0].car;
  await db.exec(`reset role; create schema storage;
    create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated,anon;
    grant select,insert,update,delete on storage.objects to authenticated,anon;`);
  await db.exec(await file("v8"));
  const migration=await file("v10");
  await db.exec(migration.slice(migration.indexOf("create table autostat_private.chat_links"),migration.indexOf("-- Dedicated"))+migration.slice(migration.indexOf("-- One snapshot"),migration.indexOf("select cron.schedule")));
  assert.equal((await run("select * from autostat_private.snapshot($1)",alice)).length,1);
  assert.equal((await run("select * from autostat_private.snapshot($1)",bob)).length,0);
  await db.exec("update public.vehicles set active=false");
  assert.equal((await run("select * from autostat_private.snapshot($1)",alice)).length,0);
  await db.exec("update public.vehicles set active=true");
  await db.exec(await file("v9"));
  await login(alice);
  for (const plate of ["00AA1234","28AA1234","AA123AА","---","AA1234ЖЯ","T1AB12345"])
    await fail(saveCar(null,0,{...spec,plate}),"22023");
  for (const vin of ["ABCD123456789123X","ABCDE1234567","ABCDI234567891234"])
    await fail(saveCar(null,0,{...spec,vin}),"22023");
  let rev=1;
  for (const [plate,canonical] of [["АА 1234-ВК","AA1234BK"],["Т1 АН 0880","T1AH0880"],["27 AA 1234","27AA1234"],["DI1234ZA","DI1234ZA"],[null,null]]) {
    await saveCar(replacement,rev++,{...spec,plate,vin:"ABCDE234567891234"});
    assert.equal((await run("select plate from public.vehicles where vehicle_id=$1",replacement))[0].plate,canonical);
  }
  console.log("PASS VIN and permanent, EV and transit plates");
  const batch=(rows,n=0)=>run("select public.import_events($1,$2,$3::jsonb) as n",replacement,n,JSON.stringify(rows));
  const upload=key=>run("insert into storage.objects values ('vehicle-photos',$1)",key);
  const cover=alice+"/"+replacement+"/cover.webp";
  await db.exec("set role anon");
  await fail(batch([sample]),"42501");
  await fail(upload(cover),"42501");
  await login(alice);
  await upload(cover);
  await fail(upload(cover+"2"),"42501");
  await fail(upload(alice+"/"+randomUUID()+"/cover.webp"),"42501");
  await fail(run("update storage.objects set name='outside'"),"42501");
  await run("update storage.objects set name=$1",cover);
  await login(bob);
  await fail(batch([sample]),"42501");
  await fail(upload(cover),"42501");
  assert.deepEqual(await run("select * from storage.objects"),[]);
  assert.deepEqual(await run("delete from storage.objects returning name"),[]);
  await login(alice);
  await fail(batch([sample,{...reading,odometer_km:-5}]),"22023");
  assert.deepEqual((await ledger(replacement)).items,[]);
  assert.equal((await batch([sample,reading,pump]))[0].n,3);
  await fail(batch([sample]),"PT409");
  await fail(batch(Array(501).fill(sample),3),"22023");
  await fail(run("select * from autostat_private.snapshot($1)",alice),"42501");
  await fail(run("select * from autostat_private.cloud_exports"),"42501");
  await db.exec("reset role");
  const exported=(await run("select * from autostat_private.snapshot($1)",alice))[0].items;
  assert.equal(exported.length,3);
  assert.equal(exported[0].title,sample.title);
  await db.exec(await file("v12"));
  await db.exec(await file("v13"));
  await db.exec(await file("v14"));
  await db.exec(await file("v15"));
  await db.exec("insert into autostat_private.ai_device(secret_hash,pair_hash) values(encode(sha256('worker'),'hex'),encode(sha256('example'),'hex'))");
  await login(alice);
  const job=randomUUID();
  const task=async(op,entry=null)=> (await run("select public.ai_tasks($1,$2,$3,'fishka',$4,$5,'example') r",op,job,replacement,JSON.stringify(['x'.repeat(45)]),entry))[0].r;
  assert.equal((await task("pair")).paired,true);
  const chatId=randomUUID();
  const chat=async(msg=null,discard=false)=>(await run("select public.assistant_request($1,$2,$3) as r",chatId,msg,discard))[0].r;
  assert.equal((await chat("фарби")).state,"offline");
  await db.exec("reset role; set role anon");
  await fail(chat(),"42501");
  await fail(run("select public.assistant_work('bad')"),"42501");
  const take=async()=> (await run("select public.assistant_work('worker') r"))[0].r;
  assert.deepEqual(await take(),{});
  await login(alice);
  assert.equal((await chat("фарби")).state,"waiting");
  await login(bob);
  assert.equal((await chat()).state,"unavailable");
  await db.exec("reset role; set role anon");
  const req=await take();
  assert.equal(req.text,"фарби");
  assert.deepEqual(await take(),{});
  const respond=t=>run("select public.assistant_work('worker',$1,$2,$3)",chatId,t,{query:"фарби"});
  await respond(randomUUID());
  await login(alice);
  assert.equal((await chat()).state,"waiting");
  await db.exec("reset role; set role anon");
  await respond(req.ticket);
  await login(alice);
  assert.deepEqual((await chat()).result,{query:"фарби"});
  assert.equal((await chat()).state,"unavailable");
  await chat("test");
  await chat(null,true);
  assert.equal((await chat()).state,"unavailable");
  assert.equal((await task("submit")).jobs.length,1);
  assert.equal((await task("submit")).jobs.length,1);
  await login(bob);
  assert.equal((await task("list")).paired,false);
  await fail(task("pair"),"42501");
  await db.exec("reset role; set role anon");
  await fail(task("list"),"42501");
  await fail(run("select public.ai_work('wrong')"),"42501");
  const claim=async()=> (await run("select public.ai_work('worker') r"))[0].r;
  const lease=await take();
  assert.equal(lease.id,job);
  assert.deepEqual(await claim(),{});
  const finish=(ticket)=>run("select public.ai_work('worker',$1,$2,'{}')",job,ticket);
  await fail(finish(randomUUID()),"PT409");
  await finish(lease.ticket);
  await fail(finish(lease.ticket),"PT409");
  await login(alice);
  const fuelJob={...sample,id:job,category:"Пальне",kind:"fuel",station:"Example",liters:1,fuel_type:"Test",gross_uah:13};
  assert.equal((await task("draft",{id:job,kind:"fuel",source:"Test"})).jobs[0].draft.source,"Test");
  await fail(task("apply",{...fuelJob,gross_uah:5}),"22023");
  assert.equal((await task("list")).jobs[0].state,"review");
  assert.equal((await run("select public.event_photos($1,$2) p",replacement,job))[0].p.length,1);
  await task("apply",fuelJob);
  await task("apply",fuelJob);
  assert.deepEqual(await run("select fuel_type,gross_uah::text from public.fuel_entries where expense_id=$1",job),[{fuel_type:"Test",gross_uah:"13"}]);
  const photos=async()=> (await run("select public.event_photos($1,$2) p",replacement,job))[0].p;
  assert.equal((await photos()).length,1);
  const more=randomUUID();
  const attach=async(op,version=1)=>run("select public.ai_tasks($1,$2,$3,'paper',$4,$5)",op,more,replacement,JSON.stringify(["y".repeat(45)]),{attach:true,id:job,version});
  await attach("submit");
  await db.exec("reset role;set role anon");
  const extra=await claim();
  await run("select public.ai_work('worker',$1,$2,'{}')",more,extra.ticket);
  await login(alice);
  await fail(attach("attach",9),"PT409");
  await fail(attach("apply"),"PT409");
  await attach("attach");await attach("attach");
  assert.deepEqual(await photos(),["x".repeat(45),"y".repeat(45)]);
  assert.equal((await run("select version from public.expenses where id=$1",job))[0].version,1);
  await login(bob);
  assert.deepEqual(await photos(),[]);
  await login(alice);
  const counts=async()=> (await run("select public.photo_counts($1) r",replacement))[0].r;
  assert.equal((await counts())[job],2);
  const auto=randomUUID();
  const pics=['a','b','c'].map(x=>x.repeat(45));
  await run("select public.ai_tasks('submit',$1,$2,'auto',$3)",auto,replacement,JSON.stringify(pics));
  await db.exec("reset role;set role anon");
  const autoLease=await claim();
  const complete=pages=>run("select public.ai_work('worker',$1,$2,$3)",auto,autoLease.ticket,{groups:[{mode:'visit',pages,doc:{kind:'visit'}},{mode:'ukrnafta',pages:[2],doc:{kind:'fuel'}}]});
  await fail(complete([0,0]),'22023');
  await fail(complete([1]),'22023');
  await complete([0,1]);
  await fail(complete([0,1]),'PT409');
  await login(alice);
  const jobs=(await task("list")).jobs;
  assert.deepEqual(jobs.map(x=>x.mode),['visit','ukrnafta']);
  for(const [i,x] of jobs.entries()){
    const images=(await run('select public.event_photos($1,$2) p',replacement,x.id))[0].p;
    assert.deepEqual(images,i?pics.slice(2):pics.slice(0,2));
  }
  await login(bob);assert.deepEqual(await counts(),{});await login(alice);
  const manage=async(revision=null,keep=null,add=[])=> (await run(
    "select public.manage_photos($1,$2,$3,$4,$5) r",replacement,job,revision,keep,JSON.stringify(add)))[0].r;
  const jpeg=Buffer.from([255,216,255,...Array(64).fill(1),255,217]).toString("base64");
  const originalPhotos=await manage();
  const beforePhotos=await ledger(replacement);
  await login(bob);
  assert.deepEqual((await manage()).images,[]);
  await fail(manage(originalPhotos.revision,[]),"42501");
  await db.exec("reset role;set role anon");
  await fail(manage(),"42501");
  await login(alice);
  await fail(manage(originalPhotos.revision,[2]),"22023");
  await fail(manage(originalPhotos.revision,[0,0]),"22023");
  await fail(manage(originalPhotos.revision,[],["bogus"]),"22023");
  assert.equal((await manage(originalPhotos.revision,[1],[jpeg,jpeg])).count,2);
  assert.deepEqual(await photos(),[originalPhotos.images[1],jpeg]);
  await fail(manage(originalPhotos.revision,[]),"PT409");
  await manage((await manage()).revision,[]);
  assert.deepEqual(await photos(),[]);
  assert.equal((await counts())[job],undefined);
  await manage((await manage()).revision,[],[jpeg]);
  assert.deepEqual(await photos(),[jpeg]);
  assert.deepEqual(await ledger(replacement),beforePhotos);
  console.log("PASS independent photo add, remove, replace, duplicate, stale update, isolation and unchanged ledger");
  await remove(replacement,job,1);
  assert.deepEqual(await photos(),[]);
  console.log("PASS AI owner, leases, replay, atomic review and fuel");
  await login(alice);
  await dropCar(replacement,rev,3);
  assert.equal((await run("delete from storage.objects returning name"))[0].name,cover);
  console.log("PASS atomic import, size, conflict, storage RLS and cleanup");
  console.log("PASS delete vehicle: cascade, legacy, isolation, stale confirmation, last vehicle");
  console.log("PASS vehicles, owner isolation, activation, atomic mileage");
  console.log("PASS mileage and locked types");
  console.log("PASS relational upgrade, rollback, isolation, CRUD, validation, concurrency and visit links");
} catch (e) {
  console.error(e.message,e.where,e.detail,e.position);
  process.exitCode=1;
} finally {
  await db.close();
}
