import {inputSections} from '../diagnostics/audit-sanitize.mjs';
import {getFirebaseSession,loadFirebaseSDK} from './firebase-session.mjs';
import {logEvent,logError,logModelCall,operationContext} from '../diagnostics/browser.mjs';
import {localInferenceDeadline} from './local-timeout.mjs';
import {JSON_SCHEMA,firebaseResponseSchema} from './schema.mjs';
import {PROMPT} from './prompt.mjs';
import {redactText} from './trace.mjs';
export const PROJECT_ID='itc-nano-lab-20261121';
export const CLOUD_MODEL='gemini-3.5-flash-lite';
const fail=(code,cause)=>Object.assign(new Error(code,cause?{cause}:undefined),{code});
export function validateConfig(config) {
  if(!config?.firebase?.apiKey || !config.firebase.appId || /REPLACE/.test(config.firebase.apiKey+config.firebase.appId))throw fail('configuration_missing');
  if(config.firebase.projectId!==PROJECT_ID)throw fail('wrong_project');
  if(!/^1:970731928304:web:[0-9a-f]+$/i.test(config.firebase.appId))throw fail('wrong_project');
  if(!config.appCheck?.siteKey || /REPLACE/.test(config.appCheck.siteKey))throw fail('app_check_missing');
  if(config.appCheck.debugToken && !/^[a-f0-9-]{36}$/i.test(config.appCheck.debugToken))throw fail('app_check_missing');
}
export function errorCode(e) {
  const known=['configuration_missing','wrong_project','app_check_missing','app_check_failed','request_limit','timeout','cancelled','capture_changed','camera_resumed','unexpected_inference_source','lane_busy','unavailable'];
  if(known.includes(e?.code))return e.code;
  if(e?.name==='AbortError')return 'cancelled';
  if(e?.name==='TimeoutError')return 'timeout';
  if(e?.code==='ai/api-not-enabled')return 'unavailable';
  if(typeof e?.code==='string' && /^(ai|appCheck)\/[a-z-]{1,80}$/.test(e.code))return e.code;
  return 'technical_error';
}
export function createFirebaseAdapter(config,{sdkLoader=loadFirebaseSDK,hasLanguageModel=()=>typeof globalThis.LanguageModel!=='undefined',prompt=PROMPT,responseSchema=firebaseResponseSchema,jsonSchema=JSON_SCHEMA,maxOutputTokens=1400}={}) {
  // Capture settings in memory, not localStorage or exported evidence.
  const settings=config ? structuredClone(config) : null;
  const cloudModel=/^gemini-[a-z0-9.-]+$/.test(settings?.cloudModel||'')?settings.cloudModel:CLOUD_MODEL;
  const busy=new Set();
  const secrets=[settings?.firebase?.apiKey,settings?.appCheck?.debugToken,settings?.appCheck?.siteKey].filter(Boolean);
  async function context(){validateConfig(settings);return getFirebaseSession(settings,{loadSDK:sdkLoader});}
  return {
    evidenceKind:'real_firebase',cloudModel,preflight:()=>validateConfig(settings),errorCode,
    redact:text=>redactText(text,secrets),
    async appCheckToken(){
      return (await context()).token();
    },
    async infer({lane,capture,signal,onTiming=()=>{},beforeGenerate=()=>{}}) {
      const logContext=operationContext(),callId=crypto.randomUUID();
      validateConfig(settings); signal.throwIfAborted();
      // SDK 13.4.0 creates no Chrome adapter when LanguageModel is absent.
      // In that case ONLY_ON_DEVICE can still reach the cloud transport.
      // Reject before loading the SDK; only the controller's explicit Cloud
      // opt-in may make a cloud request. Source validation remains in place.
      if(lane==='nano'&&!hasLanguageModel())throw fail('unavailable');
      if(busy.has(lane))throw fail('lane_busy'); busy.add(lane);const deadline=lane==='nano'?localInferenceDeadline(signal):null;if(deadline)signal=deadline.signal;
      try {
        const initStart=performance.now(), {sdk,token,ai}=await context(); signal.throwIfAborted();
        try {await token();}
        catch (error) {onTiming('appCheckErrorCode',errorCode(error));throw fail('app_check_failed',error);}
        signal.throwIfAborted();
        onTiming('firebaseMs',performance.now()-initStart);
        const params={mode:lane==='nano'?sdk.InferenceMode.ONLY_ON_DEVICE:sdk.InferenceMode.ONLY_IN_CLOUD,
          inCloudParams:{model:cloudModel,generationConfig:{responseMimeType:'application/json',responseSchema:responseSchema(sdk.Schema),maxOutputTokens,temperature:0}}};
        if(lane==='nano')params.onDeviceParams={
          createOptions:{signal,expectedInputs:[{type:'text',languages:['en']},{type:'image'}],expectedOutputs:[{type:'text',languages:['en']}]},
          promptOptions:{responseConstraint:jsonSchema,signal}};
        const model=sdk.getGenerativeModel(ai,params,{timeout:45000});
        if(lane==='nano'){
          let first=null,last=null;
          // SDK exposes progress events, not transfer start/end. Report an
          // observed event span, not an exact download duration.
          const deviceStart=performance.now();logEvent('gemini','local_initialization_started',{source:'on_device'},'INFO',logContext);
          try {await deadline.run(()=>model.initializeDeviceModel(progress=>{const t=performance.now();if(first===null)first=t;if(progress>=1)last=t;}));}
          finally {onTiming('deviceInitializationMs',performance.now()-deviceStart);}
          if(first!==null){onTiming('downloadMs',last===null?null:last-first);onTiming('downloadMeasurement','progress_event_span_within_initialization');}
        }
        onTiming('initializationMs',performance.now()-initStart);signal.throwIfAborted();
        const inferStart=performance.now();
        // SDK 13.4 RequestOptions has timeout, but no public AbortSignal for
        // generateContent. Initializing Nano is cancellable via createOptions.
        // Cloud transport keeps its SDK timeout. The local deadline is also
        // forwarded to the native prompt and ignores any late response.
        let result;const parts=[{text:prompt},{inlineData:{mimeType:capture.mimeType,data:capture.base64}}];const generate=async()=>{await beforeGenerate();signal.throwIfAborted();logEvent('gemini','inference_request',{callId,source:lane==='nano'?'on_device':'in_cloud',model:lane==='cloud'?cloudModel:null,parts,sections:inputSections(parts),responseSchema:jsonSchema},'INFO',logContext);logModelCall({callId,source:lane==='nano'?'on_device':'in_cloud',model:lane==='cloud'?cloudModel:null},logContext);return model.generateContent([prompt,{type:'inlineData',inlineData:{mimeType:capture.mimeType,data:capture.base64}}]);};
        try {result=await (deadline?deadline.run(generate):generate());}
        finally {onTiming('inferenceMs',performance.now()-inferStart);}
        signal.throwIfAborted();
        logEvent('gemini','inference_response',{attempt:{callId,source:lane==='nano'?'on_device':'in_cloud',status:'completed',inferenceSource:result.response.inferenceSource,modelVersion:result.response.modelVersion,usageMetadata:result.response.usageMetadata,inferenceMs:performance.now()-inferStart,outputLiteral:result.response.text(),responseOriginal:JSON.parse(JSON.stringify(result.response))}},'INFO',logContext);
        return {text:result.response.text(),inferenceSource:result.response.inferenceSource,usageMetadata:result.response.usageMetadata??null,modelVersion:result.response.modelVersion??null};
      } catch(error){logError('gemini','generation_failed',error,{callId,source:lane==='nano'?'on_device':'in_cloud'},logContext);throw error;} finally {deadline?.clear();busy.delete(lane);}
    },
    // Session ownership is page-wide; completing an adapter must not destroy it.
    async dispose(){}
  };
}
