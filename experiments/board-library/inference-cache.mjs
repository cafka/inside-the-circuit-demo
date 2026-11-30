import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {hash} from './glb.mjs';
import {saveJSON} from './catalog.mjs';
export function persistedWork(directory,request,{persist=async()=>{}}={}){
 // Exact successful receipts in this operation's workspace. No cross-board lookup.
 const root=path.join(directory,'inference-receipts');const metrics={requests:0,reused:0,joined:0};
 const inFlight=new Map(),completed=new Map();
 for(const file of fs.existsSync(root)?fs.readdirSync(root):[]){if(!file.endsWith('.json'))continue;try{const entry=JSON.parse(fs.readFileSync(path.join(root,file)));if(entry.status==='completed'&&entry.result?.status==='completed'&&!entry.result.partial&&!entry.result.error&&entry.resultSHA256===hash(JSON.stringify(entry.result)))completed.set(entry.requestSHA256,entry);}catch{}}
 const reused=entry=>({...entry.result,cacheHit:true,priorResultsReused:true,reuse:{kind:'exact_request_successful_receipt',requestSHA256:entry.requestSHA256,originalFinishedUTC:entry.finishedUTC,originalInferenceUsage:entry.result.inferenceUsage},generationAttempts:0,localGenerationAttempts:0,cloudGenerationAttempts:0,inferenceMs:0,estimatedCostUSD:0,inferenceUsage:{calls:[],localCalls:0,cloudCalls:0,inferenceMs:0,estimatedCostUSD:0}});
 async function run(payload,key,file){
  const entry={keyVersion:'operation-request/2',requestIdentity:{task:payload.kind,targets:payload.targetIds||[],model:payload.model,enginePolicy:'Firebase_AI_Logic_hybrid',promptSchemaSHA256:hash(JSON.stringify([payload.request?.prompt,payload.responseSchema,payload.parts?.filter(p=>p.text)])),geometryRevision:payload.request?.inventory?.cadSHA256||payload.request?.inventory?.inputSHA256||null,sources:payload.request?.documents?.map(d=>({sha256:d.sha256,fragments:d.lines?.map(l=>l.fragmentHash||hash(l.text))})),images:payload.request?.images?.map(i=>i.sha256)},requestSHA256:key,kind:payload.kind,type:payload.type,status:'queued',startedUTC:new Date().toISOString()};saveJSON(file,entry);
  let committed=false;
  const commit=async result=>{entry.engine=result.inferenceSource;entry.actualModel=result.modelVersion||result.modelRequested;entry.result=result;entry.status=result.status;entry.finishedUTC=new Date().toISOString();entry.resultSHA256=hash(JSON.stringify(result));saveJSON(file,entry);await persist(file);committed=true;if(result.status==='completed'&&!result.partial&&!result.error)completed.set(key,entry);};
  try{const result=await request(payload,commit);if(!committed)await commit(result);return result;}
  catch(e){if(!entry.result)entry.status='result_unavailable';entry.error=e.message;entry.finishedUTC=new Date().toISOString();saveJSON(file,entry);throw e;}
 }
 // The operation retains its consent; request hashes include model/schema/evidence. Failed or
 // partial requests are never cached; receipt reuse is explicit in diagnostics.
 const stablePayload=value=>Array.isArray(value)?value.map(stablePayload):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([k])=>!['elapsedMs','contextAudit'].includes(k)).map(([k,v])=>[k,stablePayload(v)])):value;
 const runRequest=payload=>{metrics.requests++;const key=hash(JSON.stringify(stablePayload(payload)));if(completed.has(key)){metrics.reused++;return Promise.resolve(reused(completed.get(key)));}if(inFlight.has(key)){metrics.joined++;return inFlight.get(key).then(result=>({...result,reuse:{kind:'same_operation_in_flight_consumer',requestSHA256:key},generationAttempts:0,localGenerationAttempts:0,cloudGenerationAttempts:0,inferenceMs:0,inferenceUsage:{calls:[],localCalls:0,cloudCalls:0,inferenceMs:0,estimatedCostUSD:0}}));}const work=run(payload,key,path.join(root,crypto.randomUUID()+'.json'));inFlight.set(key,work);work.then(()=>inFlight.delete(key),()=>inFlight.delete(key));return work;};
 runRequest.metrics=()=>({...metrics});return runRequest;
}
