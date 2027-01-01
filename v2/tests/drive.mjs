import assert from "node:assert/strict";
import { googleDrive,tokens,scope } from "../supabase/functions/drive-sync/google.ts";
import { csv } from "../src/csv.ts";
const calls=[];
const responses=[];
globalThis.fetch=async(url,init)=>{
 calls.push({url,init});
 return Response.json(responses.shift());
};
const drive=googleDrive("test","account");
const content=csv([{kind:"expense",title:"=1+2",tags:[],comments:[],parts:[],paid:12.34}]);
assert.ok(content.startsWith("\uFEFF"));
assert.ok(content.includes("'=1+2") && content.includes("12,34"));
responses.push({files:[]},{id:"folder"},{files:[]},{id:"file"});
await drive.write("car","Demo",content);
assert.equal(calls[3].init.method,"POST");
assert.ok(calls[3].init.body.includes(content));
assert.equal(JSON.parse(calls[1].init.body).name,"Відмітка");
responses.push({files:[{id:"file",ownedByMe:true,shared:false}]},{id:"file"});
await drive.write("car","Demo",content);
assert.equal(calls[5].init.method,"PATCH");
responses.push({files:[{id:"file",ownedByMe:true,shared:true}]});
await assert.rejects(drive.write("car","Demo",content));
for (const page of [{files:[],incompleteSearch:true},{files:[],nextPageToken:"more"},{files:[{id:"file",ownedByMe:true}]}]) {
  responses.push(page);
  await assert.rejects(drive.write("car","Demo",content));
}
responses.push({access_token:"test",scope:"profile"});
await assert.rejects(tokens("test","test",{}));
responses.push({access_token:"test",scope});
assert.equal((await tokens("test","test",{})).access_token,"test");
console.log("PASS Drive scopes, private folder, create/update, CSV equality");
await import("./drive-flow.mjs");
