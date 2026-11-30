import {checkCancellation,cancellable} from './abort-work.mjs';
import {inferenceCode,requestSize} from './inference-routes.mjs';
import {inputSections} from '../../src/diagnostics/audit-sanitize.mjs';
import {getFirebaseSession,loadFirebaseSDK} from '../../src/identity/firebase-session.mjs';
import {logEvent,logError,logModelCall,operationContext,safeErrorDetails} from '../../src/diagnostics/browser.mjs';
import {localInferenceDeadline} from '../../src/identity/local-timeout.mjs';
import {validateConfig} from '../../src/identity/firebase-adapter.mjs';

export const safeError=e=>String(e?.message||e).replace(/AIza[\w-]+/g,'[REDACTED]').replace(/key=[^&\s)]+/g,'key=[REDACTED]');
export function failureKind(error){
 const s=String(error?.code||'')+' '+safeError(error);
 if(/quota|resource.exhausted|429|billing|payment|budget/i.test(s))return 'quota_or_billing';
 if(/app.?check|401|403|permission|unauthoriz|api.key/i.test(s))return 'authentication_or_permission';
 if(/fetch|network|timeout|disconnected|503|502/i.test(s))return 'communication';
 if(/model.*not.found|404|not.supported|unsupported|unavailable/i.test(s))return 'model_or_capability';
 return 'invalid_or_insufficient_result';
}
export function jsonConstraint(schema){
 if(Array.isArray(schema))return schema.map(jsonConstraint);
 if(!schema||typeof schema!=='object')return schema;
 const out={};for(const [k,v] of Object.entries(schema)){if(k==='nullable'||k==='optionalProperties')continue;out[k]=k==='type'?String(v).toLowerCase():jsonConstraint(v);}
 if(out.type==='object'&&out.properties){out.required=Object.keys(out.properties).filter(k=>!(schema.optionalProperties||[]).includes(k));}
 if(schema.nullable&&out.type)out.type=[out.type,'null'];return out;
}
export function conforms(value,schema){
 if(schema.nullable&&value===null)return true;
 const type=String(schema.type||'').toLowerCase();
 if(type==='object')return value&&typeof value==='object'&&!Array.isArray(value)&&Object.entries(schema.properties||{}).every(([k,s])=>(schema.optionalProperties||[]).includes(k)&&value[k]===undefined||conforms(value[k],s));
 if(type==='array')return Array.isArray(value)&&value.every(v=>conforms(v,schema.items));
 if(type==='string')return typeof value==='string'&&(!schema.enum||schema.enum.includes(value));
 if(type==='number'||type==='integer')return Number.isFinite(value)&&(type!=='integer'||Number.isInteger(value));
 if(type==='boolean')return typeof value==='boolean';return true;
}
export function parseDocumentaryJSON(text){
 const raw=String(text).trim(),block=raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]||raw;
 try{return JSON.parse(block);}catch(error){
  const start=block.indexOf('{');if(start<0)throw error;
  let depth=0,quoted=false,escaped=false;
  for(let i=start;i<block.length;i++){const c=block[i];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}if(c==='"')quoted=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0)return JSON.parse(block.slice(start,i+1));}
  throw error;
 }
}
export function parseDocumentarySources(text){
 try{return parseDocumentaryJSON(text);}catch{}
 const lines=String(text).split(/\r?\n/).map(s=>s.replace(/\*\*/g,'').trim());
 const field=name=>lines.find(s=>s.toLowerCase().startsWith(name.toLowerCase()+':'))?.slice(name.length+1).trim()||'';
 const urls=s=>[...s.matchAll(/https:\/\/[^\s<>"\])]+/g)].map(m=>m[0].replace(/[.,;]+$/,''));
 const homepage=urls(field('Publisher homepage'))[0]||'',manufacturer=field('Manufacturer');
 const pages=[...new Map(lines.filter(s=>!s.toLowerCase().startsWith('publisher homepage:')).flatMap(s=>urls(s).map(url=>[url,{url,reason:s}]))).values()];
 const candidate=field('Candidate name');
 return {status:pages.length?'proposed':'uncertain',manufacturer,homepage,candidateName:candidate&&!/^(none|null|unknown)$/i.test(candidate)?candidate:null,pages,uncertainty:field('Uncertainty')};
}
export function configuredModels(config,capability){
 // Only operator-configured models; no invented model names or paid providers.
 return [...new Set([config.cloudModel,...(capability?.fallbackModels||[]),capability?.model].filter(x=>/^gemini-[a-z0-9.-]+$/.test(x||'')))];
}
export async function probeLocal(parts,{bilingual=false,languageModel=globalThis.LanguageModel}={}){
 const images=parts.filter(p=>p.inlineData),text=parts.reduce((n,p)=>n+(p.text?.length||0),0),languages=bilingual?['en','es']:['en'];
 const createOptions={expectedInputs:[{type:'text',languages},...(images.length?[{type:'image'}]:[])],expectedOutputs:[{type:'text',languages}]};
 const result={apiPresent:!!languageModel,availability:'api_not_exposed',nanoGeneration:'UNVERIFIED',images:images.length,textCharacters:text,createOptions};
 if(!languageModel)return result;
 if(images.some(i=>!['image/png','image/jpeg'].includes(i.inlineData.mimeType))){result.availability='unsupported_modality';return result;}
 // Context guard, not a monetary quota. Callers split independent objects/documents.
 if(text>18000||images.length>4){result.availability='requires_smaller_evidence_batch';return result;}
 try{result.availability=await languageModel.availability(createOptions);}catch(e){result.availability='probe_error';result.error=safeError(e);}
 return result;
}
export function localFallbackReason(environment,skipLocal,attempts=[]){
 if(environment.availability==='google_search_requires_cloud')return {code:'google_search_requires_cloud',localToolSupported:false};
 const failed=attempts.findLast(a=>a.source==='on_device'&&a.status==='failed');
 if(failed)return {code:'local_attempt_failed',cause:failed.code||failed.failureKind,callId:failed.callId};
 if(skipLocal)return {code:'local_skipped_after_operation_failure'};
 return {code:environment.availability==='unsupported_modality'?'local_modality_unsupported':environment.availability==='requires_smaller_evidence_batch'?'local_context_unsupported':'local_unavailable',availability:environment.availability,probeError:environment.error||null};
}
const sdkLoader=loadFirebaseSDK;
export async function inferHybrid(parts,responseSchema,{config,capability,cloudConsent=false,skipLocal=false,bilingual=true,maxOutputTokens=8192,validate=v=>conforms(v,responseSchema),sufficient=()=>true,loadSDK=sdkLoader,probe=probeLocal,onAttempt=()=>{},beforeCloudCall=()=>{},diagnosticContext={},localRequest=null,signal=null,grounding=null}={}){
 const started=performance.now(),result={status:'failed',provider:'Firebase AI Logic',attempts:[],generationAttempts:0,cloudGenerationAttempts:0,localGenerationAttempts:0,estimatedCostUSD:0,nanoGeneration:'UNVERIFIED'};
 let sdk,ai;const candidateResults=[],logContext={...operationContext(),...(diagnosticContext.operationId?{operationId:diagnosticContext.operationId}:{})};
 try{
  checkCancellation(signal);validateConfig(config);
  if(grounding&&(grounding!=='google_search'||diagnosticContext.stage!=='documentation_inference'))throw Error('grounding_requires_documentary_task');
  result.environment=grounding?{availability:'google_search_requires_cloud',nanoGeneration:'UNVERIFIED'}:await probe(localRequest?.parts||parts,{bilingual});
  const budget=beforeCloudCall.availability?.(diagnosticContext.kind);result.routeState={nano:{available:!skipLocal&&result.environment.availability==='available',code:skipLocal?'local_skipped_after_operation_failure':result.environment.availability},cloud:{available:cloudConsent&&config.cloudEnabled&&capability?.enabled&&budget?.available!==false,code:budget?.code||(!cloudConsent?'consent_required':null),budget}};
  const routes=[];if(!skipLocal&&result.environment.availability==='available')routes.push({source:'on_device',model:null});
  if(result.routeState.cloud.available)for(const model of grounding?[config.cloudModel]:configuredModels(config,capability))routes.push({source:'in_cloud',model});
  if(!routes.length){result.status='blocked';result.errorCode=result.routeState.cloud.code||'no_compatible_inference_route';result.error=result.errorCode;return result;}
  const session=await getFirebaseSession(config,{loadSDK});({sdk,ai}=session);
  await session.token();result.appCheckTokenReceived=true;
  for(const route of routes){
   checkCancellation(signal);
   const a={...route,callId:crypto.randomUUID(),status:'running',startedUTC:new Date().toISOString(),generationAttempts:0};
   if(route.source==='in_cloud'){
    a.fallbackReason=localFallbackReason(result.environment,skipLocal,result.attempts);result.fallbackReason=a.fallbackReason;
    const previous=result.attempts.at(-1);if(previous?.source==='in_cloud'&&previous.status==='failed')a.retryReason={code:'configured_cloud_model_fallback',previousCallId:previous.callId,cause:previous.code||previous.failureKind};
   }
   result.attempts.push(a);await onAttempt(a);const at=performance.now(),deadline=route.source==='on_device'?localInferenceDeadline():null;let inferenceStarted=null;if(deadline)a.timeoutSeconds=deadline.seconds;
   try{
    // ONLY_ON_DEVICE is never invoked without a successful native availability probe.
    let requestParts=route.source==='on_device'&&localRequest?.parts||parts;
    const requestSchema=route.source==='on_device'&&localRequest?.responseSchema||responseSchema;
    const params={mode:route.source==='on_device'?sdk.InferenceMode.ONLY_ON_DEVICE:sdk.InferenceMode.ONLY_IN_CLOUD,
     inCloudParams:{model:route.model||configuredModels(config,capability)[0],generationConfig:{responseMimeType:'application/json',responseSchema:requestSchema,maxOutputTokens}}};
    if(grounding){
     params.inCloudParams.tools=[{googleSearch:{}}];
     // Real Firebase responses with forced JSON produced no Search metadata.
     // Keep the schema locally and let Search use its native text output.
     params.inCloudParams.generationConfig={maxOutputTokens};
     requestParts=[...requestParts,{text:'Search Google now and cite the retrieved sources. Do not answer from memory. Use ordinary text, not JSON. Include separate lines headed Manufacturer:, Publisher homepage:, Candidate name: (null unless explicitly requested), and Uncertainty:. Then list each source with its direct HTTPS URL and what it documents. Leave unknown fields empty. If Search cannot be performed, say so; do not invent links. The application will parse these leads and validate them independently.'}];
     a.groundingRequest={tool:'googleSearch',responseMode:'source_text_with_local_contract_validation'};
    }
    if(route.source==='on_device')params.onDeviceParams={createOptions:{...result.environment.createOptions,signal:signal?AbortSignal.any([deadline.signal,signal]):deadline.signal},promptOptions:{responseConstraint:jsonConstraint(requestSchema),signal:signal?AbortSignal.any([deadline.signal,signal]):deadline.signal}};
    const model=sdk.getGenerativeModel(ai,params,{timeout:300000});
    if(route.source==='on_device'){logEvent('gemini','local_initialization_started',{source:route.source},'INFO',logContext);const t=performance.now();a.phase='initialization';await onAttempt(a);await cancellable(deadline.run(()=>model.initializeDeviceModel()),signal);a.initializationMs=performance.now()-t;}
    if(route.source==='in_cloud')await beforeCloudCall({...route,callId:a.callId,kind:diagnosticContext.kind});
    a.requestSize=requestSize(requestParts,requestSchema,{maxOutputTokens,responseMimeType:'application/json'});a.phase='inference';await onAttempt(a);
    const generate=async()=>{checkCancellation(signal);if(route.source==='in_cloud')await beforeCloudCall.started?.(a.callId);checkCancellation(signal);inferenceStarted=performance.now();a.generationAttempts=1;result.generationAttempts++;result[route.source==='in_cloud'?'cloudGenerationAttempts':'localGenerationAttempts']++;if(route.source==='in_cloud')result.estimatedCostUSD=null;logModelCall({callId:a.callId,source:route.source,model:route.model},logContext);logEvent('gemini','inference_request',{...diagnosticContext,callId:a.callId,source:route.source,model:route.model,cloudConsent,environment:result.environment,parts:requestParts,responseSchema:requestSchema,sections:inputSections(requestParts),maxOutputTokens},'INFO',logContext);void Promise.resolve().then(()=>onAttempt({...a})).catch(error=>logError('gemini','inference_progress_unavailable',error,{callId:a.callId},logContext));return model.generateContent(requestParts);};
    const t=performance.now(),response=(await cancellable(deadline?deadline.run(generate):generate(),signal)).response;a.inferenceMs=performance.now()-t;
    a.inferenceSource=response.inferenceSource;a.modelVersion=response.modelVersion??null;a.outputLiteral=response.text();a.responseOriginal=JSON.parse(JSON.stringify(response));a.usageMetadata=response.usageMetadata??null;
    if(grounding){a.groundingMetadata=response.candidates?.[0]?.groundingMetadata||null;result.groundingMetadata=a.groundingMetadata;}
    if(a.inferenceSource!==route.source)throw Error('unexpected_inference_source');
    a.parsed=grounding?parseDocumentarySources(a.outputLiteral):JSON.parse(a.outputLiteral.trim().replace(/^\x60\x60\x60(?:json)?\s*|\x60\x60\x60$/g,''));const verdict=validate(a.parsed);a.validationErrors=verdict?.errors||[];if(verdict===false||verdict?.valid===false)throw Error('invalid_response_contract'+(a.validationErrors.length?': '+a.validationErrors.join(', '):''));
    logEvent('gemini','generation_completed',{inferenceSource:a.inferenceSource,modelVersion:a.modelVersion,usageMetadata:a.usageMetadata,inferenceMs:a.inferenceMs},'INFO',logContext);
    a.status=sufficient(a.parsed)?'completed':'partial';candidateResults.push(a);
    // A valid abstention/partial answer is evidence, not a transport failure.
    // Keep it intact. The caller can submit ONLY pending targets with additional
    // evidence; switching models with the same whole batch is not new evidence.
    if(a.status==='partial')a.continuation='pending_targets_require_additional_evidence';
    break;
   }catch(e){logError('gemini','generation_failed',e,{source:route.source,model:route.model},logContext);a.errorDetails=safeErrorDetails(e);a.status=signal?.aborted?'cancelled':'failed';a.externalRequestMayContinue=!!signal?.aborted&&route.source==='in_cloud'&&a.generationAttempts===1;a.error=safeError(e);a.failureKind=failureKind(e);a.code=inferenceCode(e)||a.failureKind;if(route.source==='in_cloud'){if(['quota_or_billing','authentication_or_permission'].includes(a.failureKind))result.routeState.cloud={...result.routeState.cloud,available:false,code:a.code};}else result.routeState.nano={available:false,code:a.code,task:diagnosticContext.kind||null};if(signal?.aborted||a.failureKind==='authentication_or_permission'||route.source==='in_cloud'&&['quota_or_billing','communication'].includes(a.failureKind))break;}
   finally{deadline?.clear();if(inferenceStarted!==null&&a.inferenceMs===undefined)a.inferenceMs=performance.now()-inferenceStarted;a.totalMs=performance.now()-at;try{await beforeCloudCall.settle?.(a);}catch(error){logError('gemini','cloud_budget_settlement_pending',error,{callId:a.callId},logContext);}logEvent('gemini','inference_response',{...diagnosticContext,attempt:a,estimatedCostUSD:a.source==='on_device'?0:null},a.status==='failed'?'ERROR':'INFO',logContext);await onAttempt(a);}
  }
  checkCancellation(signal);const answer=candidateResults.findLast(a=>a.status==='completed')||candidateResults.at(-1);
  if(answer)Object.assign(result,{status:'completed',partial:answer.status==='partial',inferenceSource:answer.inferenceSource,modelRequested:answer.model,modelVersion:answer.modelVersion,outputLiteral:answer.outputLiteral,responseOriginal:answer.responseOriginal,parsed:answer.parsed,usageMetadata:answer.usageMetadata});
  else{result.error=result.attempts.at(-1)?.error||'no_supported_result';result.errorCode=result.attempts.at(-1)?.code;}
  const finalBudget=beforeCloudCall.availability?.(diagnosticContext.kind);if(finalBudget?.available===false)result.routeState.cloud={available:false,code:finalBudget.code,budget:finalBudget};
 }catch(e){logError('firebase','inference_setup_failed',e,{},logContext);result.status=signal?.aborted?'cancelled':'failed';result.errorDetails=safeErrorDetails(e);result.error=safeError(e);result.failureKind=failureKind(e);}
 finally{result.totalMs=performance.now()-started;result.inferenceMs=result.attempts.reduce((n,a)=>n+(a.inferenceMs||0),0);}
 return result;
}
