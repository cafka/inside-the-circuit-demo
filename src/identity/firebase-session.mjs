import {logEvent,logError,operationContext} from '../diagnostics/browser.mjs';
// One Firebase/App Check provider per web app for the whole page. Adapters do
// not own it and must not delete it after an inference or recreate it on error.
const sessions=new Map(),BACKOFF_KEY='itc-appcheck-backoff-v1',DAY=86400000;
export const loadFirebaseSDK=async()=>({...await import('firebase/app'),...await import('firebase/app-check'),...await import('firebase/ai')});
function savedBackoffs(){
 try{const value=JSON.parse(globalThis.localStorage?.getItem(BACKOFF_KEY)||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}
}
function savedBackoff(key){return savedBackoffs()[key];}
function persistBackoff(key,value){
 try{
  const all=savedBackoffs();all[key]=value;
  const entries=Object.entries(all).filter(([,v])=>Number.isFinite(v?.until)&&v.until>Date.now()).slice(-8);
  globalThis.localStorage?.setItem(BACKOFF_KEY,JSON.stringify(Object.fromEntries(entries)));
 }catch{}
}
function throwIfBlocked(key,state){
 const persisted=savedBackoff(key);
 if(persisted?.until>(state.backoff?.until||0))state.backoff=persisted;
 if(state.backoff?.until>Date.now()){
  const error=Object.assign(Error('App Check retries blocked until '+new Date(state.backoff.until).toISOString()),{code:'appCheck/throttled',customData:{httpStatus:state.backoff.httpStatus,retryAt:new Date(state.backoff.until).toISOString()}});
  logError('app_check','retry_blocked',error);throw error;
 }
}
function rememberBackoff(key,state,error){
 const status=Number(error?.customData?.httpStatus||error?.status),time=String(error?.customData?.time||'');
 const duration=[...time.matchAll(/(\d+)([dhms])/g)].reduce((n,m)=>n+Number(m[1])*({d:86400000,h:3600000,m:60000,s:1000}[m[2]]),0);
 // Mirror the installed Firebase SDK's reported throttle. 403/404 receive one
 // day in Firebase 13.4; this is not a new inference budget or a retry override.
 if(/appCheck\/(?:initial-throttle|throttled)/.test(error?.code||'')||[403,404].includes(status)){
  const until=Date.now()+(duration||([403,404].includes(status)?DAY:0));
  if(until>Date.now()&&!(state.backoff?.until>Date.now())){
   state.backoff={until,httpStatus:status||null};persistBackoff(key,state.backoff);
  }
 }
}
export function getFirebaseSession(config,{loadSDK=loadFirebaseSDK}={}){
 const key=config?.firebase?.appId;
 if(!key)return Promise.reject(Object.assign(Error('configuration_missing'),{code:'configuration_missing'}));
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)])):value;
 const signature=JSON.stringify(canonical([config.firebase,config.appCheck]));
 let state=sessions.get(key);
 if(state){
  if(state.signature!==signature)return Promise.reject(Object.assign(Error('firebase_session_configuration_changed_reload_required'),{code:'configuration_missing'}));
  try{throwIfBlocked(key,state);}catch(error){return Promise.reject(error);}
  return state.promise;
 }
 state={signature,backoff:savedBackoff(key),tokenPromise:null};
 // Check persisted SDK backoff BEFORE initializing reCAPTCHA on a reloaded page.
 try{throwIfBlocked(key,state);}catch(error){return Promise.reject(error);}
 sessions.set(key,state);
 state.promise=(async()=>{
  const sdk=await loadSDK(),name='itc-shared-'+key;
  const app=sdk.getApps?.().find(a=>a.name===name)||sdk.initializeApp(config.firebase,name);
  if(config.appCheck.debugToken)globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN=config.appCheck.debugToken;
  const Provider=config.appCheck.provider==='recaptcha-enterprise'?sdk.ReCaptchaEnterpriseProvider:sdk.ReCaptchaV3Provider;
  const provider=new Provider(config.appCheck.siteKey),providerToken=provider.getToken.bind(provider);
  // Covers SDK-initiated token requests too; never resets the provider's own
  // backoff and never forces refresh. The same rejection/cause reaches callers.
  provider.getToken=async(...args)=>{
   throwIfBlocked(key,state);const context=operationContext();
   logEvent('app_check','token_exchange_started',{provider:config.appCheck.provider},'INFO',context);
   try{const token=await providerToken(...args);logEvent('app_check','token_exchange_completed',{},'INFO',context);return token;}
   catch(error){rememberBackoff(key,state,error);logError('app_check','token_exchange_failed',error,{retryAt:state.backoff?.until?new Date(state.backoff.until).toISOString():null},context);throw error;}
  };
  // Explicit getToken calls supply current tokens. No duplicate background
  // refresh workers are needed for this shared session.
  const check=sdk.initializeAppCheck(app,{provider,isTokenAutoRefreshEnabled:false});
  const ai=sdk.getAI(app,{backend:new sdk.GoogleAIBackend()});
  logEvent('firebase','session_initialized',{projectId:config.firebase.projectId,appId:key,provider:config.appCheck.provider});
  async function token(){
   throwIfBlocked(key,state);
   if(!state.tokenPromise){
    const pending=Promise.resolve().then(async()=>{
     try{const value=await sdk.getToken(check,false);if(!value.token)throw Object.assign(Error('app_check_failed'),{code:'app_check_failed'});return value.token;}
     catch(error){rememberBackoff(key,state,error);logError('app_check','attestation_failed',error);throw error;}
    });
    state.tokenPromise=pending.finally(()=>{state.tokenPromise=null;});
   }
   return state.tokenPromise;
  }
  return {sdk,app,check,ai,token};
 })().catch(error=>{logError('firebase','session_initialization_failed',error);throw error;});
 return state.promise;
}
