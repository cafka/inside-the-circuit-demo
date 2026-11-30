// Structured codes cross the browser/server boundary. Local availability is independent.
export const routeCodes={budget:'cloud_call_budget_exhausted',reserved:'cloud_budget_reserved_for_education',noRoute:'no_compatible_inference_route'};
const permanentCloud=new Set([routeCodes.budget,routeCodes.reserved,'quota_or_billing','authentication_or_permission','consent_required','cloud_disabled']);
export function inferenceCode(error){
 const code=error?.code||error?.errorCode||error?.errorDetails?.code;if(code)return code;
 const message=String(error?.message||error?.error||error||'');
 for(const c of permanentCloud)if(message.includes(c))return c;
 return /quota|billing|resource.exhausted|\b429\b/i.test(message)?'quota_or_billing':/permission|\b401\b|\b403\b/i.test(message)?'authentication_or_permission':null;
}
export const routeError=(code,routeState)=>Object.assign(Error(code),{code,routeState});
export function noInferenceRoutes(state){return !!state&&state.nano?.available===false&&state.cloud?.available===false;}
export function requestSize(parts,schema,options={}){
 const serialized=JSON.stringify({contents:[{role:'user',parts}],generationConfig:{responseSchema:schema,...options}});
 return {jsonBytes:new TextEncoder().encode(serialized).length,textCharacters:parts.reduce((n,p)=>n+(p.text?.length||0),0),imageBytes:parts.reduce((n,p)=>n+Math.floor((p.inlineData?.data.length||0)*3/4),0),images:parts.filter(p=>p.inlineData).length,scope:'application_generateContent_payload_before_SDK_transport'};
}
