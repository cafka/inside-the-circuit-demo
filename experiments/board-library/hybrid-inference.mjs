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
const sdkLoader=loadFirebaseSDK;
export async function inferHybrid(parts,responseSchema,{config,capability,cloudConsent=false,skipLocal=false,bilingual=true,maxOutputTokens=8192,validate=v=>conforms(v,responseSchema),sufficient=()=>true,loadSDK=sdkLoader,probe=probeLocal,onAttempt=()=>{},beforeCloudCall=()=>{},diagnosticContext={}}={}){
 const started=performance.now(),result={status:'failed',provider:'Firebase AI Logic',attempts:[],generationAttempts:0,cloudGenerationAttempts:0,localGenerationAttempts:0,estimatedCostUSD:0,nanoGeneration:'UNVERIFIED'};
 let sdk,ai;const candidateResults=[],logContext=operationContext();
 try{
  validateConfig(config);result.environment=await probe(parts,{bilingual});
  const routes=[];if(!skipLocal&&result.environment.availability==='available')routes.push({source:'on_device',model:null});
  if(cloudConsent&&config.cloudEnabled&&capability?.enabled)for(const model of configuredModels(config,capability))routes.push({source:'in_cloud',model});
  if(!routes.length){result.status='blocked';result.error=cloudConsent?'no_compatible_inference_route':'consent_required';return result;}
  const session=await getFirebaseSession(config,{loadSDK});({sdk,ai}=session);
  await session.token();result.appCheckTokenReceived=true;
  for(const route of routes){
   const a={...route,callId:crypto.randomUUID(),status:'running',startedUTC:new Date().toISOString(),generationAttempts:0};result.attempts.push(a);await onAttempt(a);const at=performance.now(),deadline=route.source==='on_device'?localInferenceDeadline():null;let inferenceStarted=null;if(deadline)a.timeoutSeconds=deadline.seconds;
   try{
    // ONLY_ON_DEVICE is never invoked without a successful native availability probe.
    const params={mode:route.source==='on_device'?sdk.InferenceMode.ONLY_ON_DEVICE:sdk.InferenceMode.ONLY_IN_CLOUD,
     inCloudParams:{model:route.model||configuredModels(config,capability)[0],generationConfig:{responseMimeType:'application/json',responseSchema,maxOutputTokens}}};
    if(route.source==='on_device')params.onDeviceParams={createOptions:{...result.environment.createOptions,signal:deadline.signal},promptOptions:{responseConstraint:jsonConstraint(responseSchema),signal:deadline.signal}};
    const model=sdk.getGenerativeModel(ai,params,{timeout:300000});
    if(route.source==='on_device'){logEvent('gemini','local_initialization_started',{source:route.source},'INFO',logContext);const t=performance.now();a.phase='initialization';await onAttempt(a);await deadline.run(()=>model.initializeDeviceModel());a.initializationMs=performance.now()-t;}
    if(route.source==='in_cloud')await beforeCloudCall(route);
    a.phase='inference';await onAttempt(a);
    const generate=()=>{inferenceStarted=performance.now();a.generationAttempts=1;result.generationAttempts++;result[route.source==='in_cloud'?'cloudGenerationAttempts':'localGenerationAttempts']++;if(route.source==='in_cloud')result.estimatedCostUSD=null;logModelCall({callId:a.callId,source:route.source,model:route.model},logContext);logEvent('gemini','inference_request',{...diagnosticContext,callId:a.callId,source:route.source,model:route.model,cloudConsent,environment:result.environment,parts,responseSchema,sections:inputSections(parts),maxOutputTokens},'INFO',logContext);return model.generateContent(parts);};
    const t=performance.now(),response=(await (deadline?deadline.run(generate):generate())).response;a.inferenceMs=performance.now()-t;
    a.inferenceSource=response.inferenceSource;a.modelVersion=response.modelVersion??null;a.outputLiteral=response.text();a.responseOriginal=JSON.parse(JSON.stringify(response));a.usageMetadata=response.usageMetadata??null;
    if(a.inferenceSource!==route.source)throw Error('unexpected_inference_source');
    a.parsed=JSON.parse(a.outputLiteral.trim().replace(/^\x60\x60\x60(?:json)?\s*|\x60\x60\x60$/g,''));const verdict=validate(a.parsed);a.validationErrors=verdict?.errors||[];if(verdict===false||verdict?.valid===false)throw Error('invalid_response_contract'+(a.validationErrors.length?': '+a.validationErrors.join(', '):''));
    logEvent('gemini','generation_completed',{inferenceSource:a.inferenceSource,modelVersion:a.modelVersion,usageMetadata:a.usageMetadata,inferenceMs:a.inferenceMs},'INFO',logContext);
    a.status=sufficient(a.parsed)?'completed':'partial';candidateResults.push(a);if(a.status==='completed')break;
   }catch(e){logError('gemini','generation_failed',e,{source:route.source,model:route.model},logContext);a.errorDetails=safeErrorDetails(e);a.status='failed';a.error=safeError(e);a.failureKind=failureKind(e);if(a.failureKind==='authentication_or_permission'||route.source==='in_cloud'&&['quota_or_billing','communication'].includes(a.failureKind))break;}
   finally{deadline?.clear();if(inferenceStarted!==null&&a.inferenceMs===undefined)a.inferenceMs=performance.now()-inferenceStarted;a.totalMs=performance.now()-at;logEvent('gemini','inference_response',{...diagnosticContext,attempt:a,estimatedCostUSD:a.source==='on_device'?0:null},a.status==='failed'?'ERROR':'INFO',logContext);await onAttempt(a);}
  }
  const answer=candidateResults.findLast(a=>a.status==='completed')||candidateResults.at(-1);
  if(answer)Object.assign(result,{status:'completed',partial:answer.status==='partial',inferenceSource:answer.inferenceSource,modelRequested:answer.model,modelVersion:answer.modelVersion,outputLiteral:answer.outputLiteral,responseOriginal:answer.responseOriginal,parsed:answer.parsed,usageMetadata:answer.usageMetadata});
  else result.error=result.attempts.at(-1)?.error||'no_supported_result';
 }catch(e){logError('firebase','inference_setup_failed',e,{},logContext);result.errorDetails=safeErrorDetails(e);result.error=safeError(e);result.failureKind=failureKind(e);}
 finally{result.totalMs=performance.now()-started;result.inferenceMs=result.attempts.reduce((n,a)=>n+(a.inferenceMs||0),0);}
 return result;
}
