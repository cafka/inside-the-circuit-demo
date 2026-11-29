import crypto from 'node:crypto';
import path from 'node:path';
import {hash} from './glb.mjs';
import {saveJSON} from './catalog.mjs';
export function persistedWork(directory,request,{persist=async()=>{}}={}){
 // Write-only receipts in this new job's workspace. Never read a past result.
 const root=path.join(directory,'inference-receipts');
 const inFlight=new Map();
 async function run(payload,key,file){
  const entry={requestSHA256:key,kind:payload.kind,type:payload.type,status:'queued',startedUTC:new Date().toISOString()};saveJSON(file,entry);
  let committed=false;
  const commit=async result=>{entry.result=result;entry.status=result.status;entry.finishedUTC=new Date().toISOString();saveJSON(file,entry);await persist(file);committed=true;};
  try{const result=await request(payload,commit);if(!committed)await commit(result);return result;}
  catch(e){if(!entry.result)entry.status='result_unavailable';entry.error=e.message;entry.finishedUTC=new Date().toISOString();saveJSON(file,entry);throw e;}
 }
 // Concurrent delivery of the same pending work is protected only within this
 // active job. Once settled, even identical inputs produce a new invocation.
 return payload=>{const key=hash(JSON.stringify(payload));if(inFlight.has(key))return inFlight.get(key);const work=run(payload,key,path.join(root,crypto.randomUUID()+'.json'));inFlight.set(key,work);work.then(()=>inFlight.delete(key),()=>inFlight.delete(key));return work;};
}
