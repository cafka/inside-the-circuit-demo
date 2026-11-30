// Explicit public web configuration allowlist; private operator/session fields never cross HTTP.
export function publicRuntimeConfig(runtime={}, {privateTesting=false}={}){
 const fields=['apiKey','authDomain','projectId','storageBucket','messagingSenderId','appId','measurementId'];
 const firebase=runtime.firebase?Object.fromEntries(fields.filter(k=>typeof runtime.firebase[k]==='string').map(k=>[k,runtime.firebase[k]])):null;
 const limit=(value,fallback)=>value===null?null:Number.isInteger(value)&&value>=0?value:fallback;
 const appCheck=typeof runtime.appCheck?.siteKey==='string'?{siteKey:runtime.appCheck.siteKey,...(runtime.appCheck.provider==='recaptcha-enterprise'?{provider:'recaptcha-enterprise'}:{})}:null;
 const education=runtime.educationalEnrichment||{},reconstruction=runtime.reconstruction||{};
 const model=value=>typeof value==='string'&&/^gemini-[a-z0-9.-]+$/.test(value)?value:null;
 return {privateTesting,educationCloudReserveMode:'pending_educational_batches',educationalEnrichment:{enabled:runtime.cloudEnabled===true&&education.enabled===true&&!!model(education.model),model:model(education.model),fallbackModels:(education.fallbackModels||[]).map(model).filter(Boolean)},reconstruction:{enabled:runtime.cloudEnabled===true&&reconstruction.enabled===true&&!!model(reconstruction.model),model:model(reconstruction.model),fallbackModels:(reconstruction.fallbackModels||[]).map(model).filter(Boolean)},cloudModel:model(runtime.cloudModel),photoFallbackModels:(runtime.photoFallbackModels||[]).map(model).filter(Boolean),firebase,appCheck,cloudEnabled:runtime.cloudEnabled===true,maxCloudCallsPerSession:limit(runtime.maxCloudCallsPerSession,60),maxCloudCallsPerOnboarding:limit(runtime.maxCloudCallsPerOnboarding,40),cloudConsentVersion:typeof runtime.cloudConsentVersion==='string'?runtime.cloudConsentVersion:'photo-upload-v1'};
}
