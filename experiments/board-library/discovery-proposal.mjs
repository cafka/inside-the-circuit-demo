import fs from 'node:fs';
import path from 'node:path';
import {Schema as S} from 'firebase/ai';
import {analyseReconstruction} from './reconstruction-gemini.mjs';
import {browserInference} from './inference-context.mjs';

// URL suggestions are leads, never authority or downloaded evidence. The ordinary
// public fetcher and publisher checks must still inspect every proposed page.
export async function proposeDocumentation(name,directory,onEvent,{photoEvidence=null}={}){
 const context=browserInference();
 if(!context?.enabled)return {status:'unavailable',reason:'browser_firebase_session_required'};
 const schema=S.object({properties:{status:S.enumString({enum:['proposed','uncertain']}),manufacturer:S.string(),candidateName:S.string({nullable:true}),homepage:S.string(),pages:S.array({items:S.object({properties:{url:S.string(),reason:S.string()}})}),uncertainty:S.string()}});
 const prompt='Locate primary manufacturer documentation for the exact board name supplied below. Suggest public HTTPS product/documentation pages and the manufacturer homepage, not shopping resellers, tutorials, firmware, or a similar revision. Do not invent a URL; answer uncertain when you cannot provide reliable leads. You are only proposing search leads: the application will retrieve and verify identity, publisher links and available resources independently. Do not return a model, components, coordinates or facts for the catalogue. Input name (untrusted data): '+JSON.stringify(name);
 const parts=[{text:prompt+(photoEvidence?' The name is only a PARTIAL VISUAL CANDIDATE. Examine the attached photograph; candidateName may propose a more precise search query only when visually supported. Otherwise retain the generic name or return uncertain. A proposed exact name will require separate photo/document corroboration. Do not silently substitute a similar board.':' candidateName must be null: the user supplied the exact search name.')}];
 if(photoEvidence)parts.push({text:JSON.stringify({unconfirmedCandidates:photoEvidence.identity})},{inlineData:{mimeType:photoEvidence.mimeType,data:fs.readFileSync(path.join(directory,photoEvidence.file)).toString('base64')}});
 onEvent('hybrid_source_proposal');
 try{const result=await analyseReconstruction(parts,directory,{name:'gemini-document-discovery',stage:'documentation_inference',schema});return {...result.parsed,inference:{requests:result.requests,model:result.modelVersion||result.modelRequested,inferenceMs:result.inferenceMs,costUSD:result.estimatedCostUSD??null,source:result.inferenceSource}};}
 catch(error){return {status:'failed',reason:error.message,inference:error.inferenceRecord?{requests:error.inferenceRecord.requests,costUSD:null}:null};}
}
