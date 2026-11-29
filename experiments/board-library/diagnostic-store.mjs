import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {gcs} from './catalog-persistence.mjs';
import {auditSanitize} from '../../src/diagnostics/audit-sanitize.mjs';
import {validCorrelationID} from '../../src/diagnostics/sanitize.mjs';
import {diagnosticZip} from '../../src/diagnostics/zip.mjs';

const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
export function diagnosticStore(root,{bucket=process.env.ITC_CATALOG_BUCKET}={}){
 const remote=bucket?gcs(bucket):null,base=path.join(root,'_diagnostics'),prefix='itc-diagnostics/v1/';
 let queue=Promise.resolve(),failure=null;const buffered=[],pending=new Map(),snapshots=new Set();let timer=null;
 const location=key=>remote?'gs://'+bucket+'/'+key:path.join(base,key.slice(prefix.length));
 const chain=fn=>{const next=queue.then(fn);queue=next.catch(error=>{failure=auditSanitize(error);console.error(JSON.stringify({event:'diagnostic_persistence_failed',error:failure}));});return next;};
 async function put(operationId,kind,payload,id=crypto.randomUUID()){
  if(!validCorrelationID(operationId))throw Error('diagnostic_operation_required');
  const key=prefix+operationId+'/'+kind+'/'+id+'.json.gz',file=path.join(base,operationId,kind,id+'.json.gz');
  const value={schema:'itc-operation-evidence/1',operationId,recordedUTC:new Date().toISOString(),location:location(key),...auditSanitize(payload)};
  const bytes=gzipSync(Buffer.from(JSON.stringify(value)));
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,bytes);pending.set(key,bytes);
  if(remote)await remote.put(key,bytes);
  pending.delete(key);failure=null;return {key,location:location(key)};
 }
 function flush(){
  clearTimeout(timer);timer=null;
  const events=buffered.splice(0),groups=new Map();
  for(const event of events){const list=groups.get(event.operationId)||[];list.push(event);groups.set(event.operationId,list);}
  return chain(async()=>{
   try{
   // Retry unacknowledged audit writes, never inference or onboarding work.
   if(remote)for(const [key,bytes] of pending){await remote.put(key,bytes);pending.delete(key);}
   for(const [id,records] of groups)await put(id,'events',{origin:'server',records});
   }catch(error){buffered.unshift(...events);if(!timer){timer=setTimeout(()=>{void flush().catch(()=>{});},10000);timer.unref();}throw error;}
  });
 }
 function log(record){
  if(!validCorrelationID(record.operationId))return;
  buffered.push({id:crypto.randomUUID(),...auditSanitize(record)});if(!timer){timer=setTimeout(()=>{void flush().catch(()=>{});},1500);timer.unref();}
 }
 function artifact(operationId,relative,data,extra={}){
  if(!validCorrelationID(operationId))return Promise.resolve();
  const cleaned=auditSanitize(data),serialized=JSON.stringify(cleaned),digest=hash(serialized),key=operationId+':'+relative+':'+digest;
  if(snapshots.has(key))return Promise.resolve();snapshots.add(key);
  return chain(()=>put(operationId,'artifacts',{relativePath:relative,sanitizedSHA256:digest,data:cleaned,...extra},hash(relative+'\0'+digest))).catch(error=>{snapshots.delete(key);throw error;});
 }
 async function captureJob(job,persistence,{strict=false}={}){
  if(!job?.operationId)return;
  const workspace=job.execution?.workDirectory||job.boardId+'/versions/'+job.id;
  const paths=persistence.paths().filter(n=>n.startsWith(workspace+'/')||n==='_jobs/'+job.id+'.json'||n==='_captures/'+job.request?.captureId+'/observation.json');
  const manifest=[];
  for(const name of paths){
   const entry=persistence.location(name),item={path:name,source:entry?('gs://'+bucket+'/'+entry.object):null,sha256:entry?.sha256,bytes:entry?.bytes};manifest.push(item);
   if(!name.endsWith('.json')){item.included=false;item.reason='binary_media_or_source_document_excluded_from_diagnostic';continue;}
   try{await persistence.ensure(name);const bytes=await fs.readFile(path.join(root,name));await artifact(job.operationId,name,JSON.parse(bytes),{sourceSHA256:hash(bytes),sourceLocation:item.source});item.included=true;}
   catch(error){item.included=false;item.reason='evidence_unavailable';item.error=auditSanitize(error);}
  }
  await artifact(job.operationId,'evidence-index.json',{jobId:job.id,boardId:job.boardId,files:manifest,legacyEvidence:true,notAnInferenceInput:true});
  await artifact(job.operationId,'job.json',job);await flush();if(strict&&manifest.some(item=>item.reason==='evidence_unavailable'))throw Error('diagnostic_archive_incomplete_deletion_not_started');
 }
 async function exportOperation(operationId,browserEvidence=null){
  if(!validCorrelationID(operationId))throw Error('diagnostic_operation_required');
  try{await flush();}catch{} // Include the persistence failure and local evidence in the ZIP.
  const files={},objects=new Map(),missing=[],items=[],opPrefix=prefix+operationId+'/';
  if(remote)try{for(const item of await remote.list(opPrefix))objects.set(item.name,{object:item.name,generation:item.generation});}catch(error){missing.push({path:opPrefix,reason:'persistent_listing_failed',error:auditSanitize(error)});}
  async function walk(dir){for(const item of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){const p=path.join(dir,item.name);if(item.isDirectory())await walk(p);else if(item.name.endsWith('.json.gz')){const key=prefix+path.relative(base,p).split(path.sep).join('/');objects.set(key,{...objects.get(key),file:p});}}}
  await walk(path.join(base,operationId));
  for(const [key,entry] of objects)try{
   const bytes=entry.file?await fs.readFile(entry.file):await remote.read(entry),value=JSON.parse(gunzipSync(bytes));
   const relative=key.slice(opPrefix.length).replace(/\.gz$/,'');files[relative]=auditSanitize(value);items.push({path:relative,location:location(key),sha256:hash(bytes),kind:relative.split('/')[0]});
  }catch(error){missing.push({path:key,reason:'evidence_read_failed',error:auditSanitize(error)});}
  if(!items.length)missing.push({path:opPrefix,reason:'no_durable_evidence_recorded_for_this_operation'});
  const artifacts=Object.values(files).filter(v=>v.relativePath),jobs=artifacts.filter(v=>v.relativePath==='job.json'||v.relativePath.startsWith('_jobs/')).sort((a,b)=>b.recordedUTC.localeCompare(a.recordedUTC));
  const job=jobs[0]?.data||null;
  const records=[...new Map(Object.values(files).flatMap(v=>v.records||[]).map(r=>[r.id||hash(JSON.stringify(r)),r])).values()],calls=new Map();
  for(const event of records){const c=event.details?.attempt||event.details;if(event.event==='inference_response'&&c?.callId)calls.set(c.callId,c);}
  if(browserEvidence)files['browser-local.json']=auditSanitize(browserEvidence);
  files['summary.json']={schema:'itc-operation-diagnostic/1',operationId,exportedUTC:new Date().toISOString(),deploymentCommit:process.env.ITC_BUILD_SHA||null,job,callDetails:[...calls.values()],files:items,missing,persistence:{status:failure?'error':remote?'persistent':'local_only',location:location(opPrefix),error:failure,pendingWrites:pending.size},privacy:{photosIncluded:false,credentialsIncluded:false,binaryDocumentsIncluded:false,sanitized:true},purpose:'audit_only_never_onboarding_input',limitations:['Historical browser records already evicted or never persisted cannot be recovered.','Absence of a stage record means not recorded; it is not proof of execution.']};
  return diagnosticZip(files);
 }
 return {log,artifact,captureJob,flush,exportOperation,status:()=>({location:remote?'gs://'+bucket+'/'+prefix:base,error:failure,pending:pending.size}),
  appendBrowser(operationId,records){if(!Array.isArray(records)||records.some(r=>r.operationId!==operationId||!validCorrelationID(r.id)))throw Error('invalid_diagnostic_batch');return chain(()=>put(operationId,'browser',{origin:'browser_untrusted_observation',records},hash(records.map(r=>r.id).join('\n'))));}
 };
}
