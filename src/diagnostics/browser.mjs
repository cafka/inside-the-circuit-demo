import {enqueueAudit,auditStorageStatus,flushAudit} from './outbox.mjs';
import {sanitize,safeText,newCorrelationID,validCorrelationID} from './sanitize.mjs';
export {sanitize,safeErrorDetails} from './sanitize.mjs';
const KEY='itc-diagnostics-v1',MAX_RECORDS=400,MAX_CHARS=450000,MAX_AGE_MS=7*24*60*60*1000;
const slot=Symbol.for('itc.browser.diagnostics.v1');
function createJournal(){
 const state={records:[],storage:'available',version:typeof __ITC_BUILD_SHA__==='string'?__ITC_BUILD_SHA__:'unknown',pageId:newCorrelationID(),operationId:newCorrelationID(),modelCalls:{total:0,on_device:0,in_cloud:0},contexts:new Set(),timer:null};
 try{const prior=JSON.parse(globalThis.localStorage?.getItem(KEY)||'null');if(Array.isArray(prior?.records))state.records=prior.records.slice(-MAX_RECORDS).map(r=>sanitize(r));}
 catch{state.storage='unavailable';}
 function rotate(){
  const after=Date.now()-MAX_AGE_MS;
  state.records=state.records.filter(r=>Date.parse(r.timestamp)>after).slice(-MAX_RECORDS);
  while(state.records.length&&JSON.stringify(state.records).length>MAX_CHARS)state.records.shift();
 }
 function flush(){
  clearTimeout(state.timer);state.timer=null;rotate();
  try{if(!globalThis.localStorage)throw Error('storage_unavailable');globalThis.localStorage.setItem(KEY,JSON.stringify({schema:'itc-diagnostics/1',records:state.records}));state.storage='available';}
  catch{state.storage='unavailable';}
 }
 function log(stage,event,details={},severity='INFO',context={}){
  try{
   const entry={timestamp:new Date().toISOString(),operationId:validCorrelationID(context.operationId)||state.operationId,requestId:validCorrelationID(context.requestId),pageId:state.pageId,version:state.version,severity,stage:safeText(stage,80),event:safeText(event,120),details:sanitize(details)};
   enqueueAudit({...entry,details});
   // A diagnostic must never exhaust quota or interrupt the operation it reports.
   if(JSON.stringify(entry).length>24000)entry.details={truncated:true,summary:safeText(JSON.stringify(entry.details),16000)};
   state.records.push(entry);rotate();
   if(severity==='ERROR')flush();else if(!state.timer)state.timer=setTimeout(flush,200);
   globalThis.dispatchEvent?.(new Event('itc-diagnostic-record'));
  }catch{}
 }
 try{state.operationId=validCorrelationID(globalThis.localStorage?.getItem('itc-last-audit-operation'))||state.operationId;}catch{}
 const journal={
  log,flush,
  context:()=>({operationId:state.operationId}),
  begin(stage,details={}){state.operationId=newCorrelationID();try{globalThis.localStorage?.setItem('itc-last-audit-operation',state.operationId);}catch{}log(stage,'operation_started',details);return state.operationId;},
  useOperation(id){if(validCorrelationID(id)){state.operationId=id;try{globalThis.localStorage?.setItem('itc-last-audit-operation',id);}catch{}}},
  version(value){if(/^[a-f0-9]{7,40}$/.test(value||''))state.version=value;},
  export(){rotate();return {schema:'itc-diagnostics/1',exportedAt:new Date().toISOString(),version:state.version,pageId:state.pageId,operationId:state.operationId,persistence:auditStorageStatus(),storage:state.storage,limits:{records:MAX_RECORDS,characters:MAX_CHARS,retentionDays:7},modelCallsThisPage:{...state.modelCalls},records:state.records};},
  modelCall(details,context){state.modelCalls.total++;if(details.source in state.modelCalls)state.modelCalls[details.source]++;log('gemini','generation_requested',{...details,modelCalls:{...state.modelCalls}},'INFO',context);},
  webgl(kind,id,details={},context){if(kind==='created'||kind==='restored')state.contexts.add(id);if(kind==='released'||kind==='lost')state.contexts.delete(id);log('rendering','webgl_'+kind,{contextId:id,trackedApplicationContexts:state.contexts.size,scope:'application_owned_contexts_only',...details},kind==='lost'||kind==='creation_failed'?'ERROR':'INFO',context);}
 };
 if(globalThis.addEventListener){
  globalThis.addEventListener('error',event=>log('browser','global_error',{error:event.error||{message:event.message},source:event.filename||event.target?.src,line:event.lineno,column:event.colno},'ERROR'),true);
  globalThis.addEventListener('unhandledrejection',event=>log('browser','unhandled_rejection',{error:event.reason},'ERROR'));
  globalThis.addEventListener('pagehide',()=>{flush();void flushAudit();});
  globalThis.addEventListener('online',()=>{void flushAudit();});
  globalThis.document?.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flush();});
 }
 // The SDK turns exchange failures into status/throttle errors and can omit the
 // response body. Observe only failed App Check exchanges, never successful
 // token responses or request headers/bodies. Do not retry or alter transport.
 if(globalThis.document&&typeof globalThis.fetch==='function'){
  const fetch=globalThis.fetch;
  globalThis.fetch=function(...args){
   let url;try{url=new URL(typeof args[0]==='string'?args[0]:args[0]?.url||String(args[0]),globalThis.location?.href);}catch{}
   if(url?.hostname!=='firebaseappcheck.googleapis.com')return fetch.apply(this,args);
   const context={operationId:state.operationId,requestId:newCorrelationID()},at=Date.now(),path=url.origin+url.pathname;
   return fetch.apply(this,args).then(response=>{
    if(!response.ok){
     log('app_check','exchange_http_rejected',{http:{status:response.status,url:path},elapsedMs:Date.now()-at},'ERROR',context);
     void (async()=>{
     let body=null;
     try{
      const copy=response.clone(),reader=copy.body?.getReader();let size=0,buffer='',decoder=new TextDecoder();
      let timedOut=false;const timeout=reader?setTimeout(()=>{timedOut=true;void reader.cancel().catch(()=>{});},2000):null;
      try{if(reader)for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>16000){void reader.cancel().catch(()=>{});body={omitted:'response_size_limit'};break;}buffer+=decoder.decode(part.value,{stream:true});}}
      finally{clearTimeout(timeout);}
      if(timedOut)body={omitted:'diagnostic_body_timeout'};
      if(!body){const parsed=JSON.parse(buffer);body=parsed.error?{error:parsed.error}:{omitted:'unrecognized_error_payload'};}
     }catch{body={omitted:'error_body_unavailable_or_not_json'};}
     log('app_check','exchange_http_details',{http:{status:response.status,url:path},response:body,elapsedMs:Date.now()-at},'ERROR',context);
     })();
    }
    return response;
   },error=>{log('app_check','exchange_network_failed',{error,url:path},'ERROR',context);throw error;});
  };
 }
 return journal;
}
const journal=globalThis[slot]||(globalThis[slot]=createJournal());
export const logEvent=(...args)=>journal.log(...args);
export const logError=(stage,event,error,details={},context={})=>journal.log(stage,event,{...details,error},'ERROR',context);
export const operationContext=()=>journal.context();
export const beginOperation=(...args)=>journal.begin(...args);
export const useOperation=id=>journal.useOperation(id);
export const setDiagnosticVersion=version=>journal.version(version);
export const exportDiagnostics=()=>journal.export();
export const flushDiagnostics=()=>journal.flush();
export const logModelCall=(...args)=>journal.modelCall(...args);
export const logWebGL=(...args)=>journal.webgl(...args);
export {newCorrelationID};
