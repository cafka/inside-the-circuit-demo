import {logEvent,logError,safeErrorDetails} from '../../src/diagnostics/browser.mjs';
import {renderEvidence} from './evidence-renderer.mjs';
import {schema as associationSchema} from '../cad-semantic-fallback/contract.mjs';
import {schema as educationSchema} from '../educational-cad/contract.mjs';
import {inferHybrid,safeError} from './hybrid-inference.mjs';
import {compactDocuments} from './document-fragments.mjs';
import {recordAttempt,summarizeUsage} from './inference-usage.mjs';
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const encode=async blob=>{const b=new Uint8Array(await blob.arrayBuffer());let s='';for(let i=0;i<b.length;i+=16384)s+=String.fromCharCode(...b.subarray(i,i+16384));return btoa(s);};
export async function executeEvidenceWork(work,config,{onAttempt=()=>{},beforeCloudCall=()=>{}}={}){
 const start=performance.now(),calls={},notify=onAttempt;
 onAttempt=async a=>{recordAttempt(calls,a,work.kind);await notify(a);};
 logEvent('preparation','evidence_work_started',{workId:work.id,kind:work.kind,type:work.type});
 try{
  if(work.type==='render'){
   const bytes=decode(work.glb);if(await digest(bytes)!==work.inventory.inputSHA256)throw Error('CAD_hash_mismatch');const files={};
   const metadata=await renderEvidence(work.inventory,bytes.buffer,async(name,blob)=>{files[name]=await encode(blob);});return {status:'completed',files,metadata,route:'local_render_not_Nano',elapsedMs:performance.now()-start};
  }
  const capability=work.kind==='reconstruction'?config.reconstruction:config.educationalEnrichment;
  if(work.type!=='infer'||work.model!==capability?.model)throw Error('inference_work_configuration_mismatch');
  const {Schema}=await import('firebase/ai'),custom=work.kind==='reconstruction'||work.kind==='technical-education';
  const request=work.request,reduction=custom?{documents:[],attempts:[]}:await compactDocuments(request.documents,{config,capability,onAttempt});
  const inventory=request?.inventory?{...request.inventory,candidates:request.inventory.candidates?.filter(c=>!work.targetIds||work.targetIds.includes(c.id)),neighbourGeometry:request.inventory.candidates?.map(c=>({id:c.id,centerMm:c.centerMm,boundsMm:c.boundsMm,side:c.side}))}:undefined;
  let customParts=work.parts,customReduction={attempts:[]};
  if(custom&&work.kind==='reconstruction'){
   const documents=[],keep=[];
   for(const p of work.parts){let doc;try{doc=JSON.parse(p.text);}catch{}
    if(doc?.sourceId&&typeof doc.text==='string')documents.push({id:doc.sourceId,url:doc.url,lines:doc.text.split(/\n|(?<=[.!?])\s+/).map((text,i)=>({id:doc.sourceId+'-L'+(i+1),text}))});else keep.push(p);
   }
   if(documents.length){customReduction=await compactDocuments(documents,{config,capability,onAttempt});customParts=[...keep,...customReduction.documents.map(d=>({text:JSON.stringify({sourceId:d.id,url:d.url,lines:d.lines})}))];}
  }
  const parts=custom?[...customParts]:[{text:request.prompt},{text:JSON.stringify({inventory,documents:reduction.documents,targetIds:work.targetIds})}];
  for(const i of request?.images||[]){const b=decode(i.base64);if(await digest(b)!==i.sha256)throw Error('image_hash');parts.push({text:i.role},{inlineData:{mimeType:i.mimeType||'image/png',data:i.base64}});}
  const responseSchema=custom?work.responseSchema:work.kind==='education'?educationSchema(Schema,work.targetIds):associationSchema(Schema,work.targetIds||request.inventory.candidates.map(c=>c.id));
  const result=await inferHybrid(parts,responseSchema,{config,capability,onAttempt,beforeCloudCall,diagnosticContext:{workId:work.id,jobId:work.jobId||null,kind:work.kind},cloudConsent:work.cloudConsent===true,maxOutputTokens:custom?work.maxOutputTokens:32768,
   sufficient:v=>v.status!=='uncertain'&&(!Array.isArray(v.items)||v.items.length>0&&v.items.every(i=>!['insufficient','ambiguous','unknown'].includes(i.status)))});
  reduction.attempts.push(...customReduction.attempts);result.documentExtraction=reduction.attempts;
  const usage=summarizeUsage(calls,work.operationId);Object.assign(result,{inferenceUsage:usage,localGenerationAttempts:usage.localCalls,cloudGenerationAttempts:usage.cloudCalls,generationAttempts:usage.calls.length,inferenceMs:usage.inferenceMs,estimatedCostUSD:usage.estimatedCostUSD});return result;
 }catch(e){logError('preparation','evidence_work_failed',e,{workId:work.id,kind:work.kind});const usage=summarizeUsage(calls,work.operationId);return {status:'failed',error:safeError(e),errorDetails:safeErrorDetails(e),inferenceUsage:usage,generationAttempts:usage.calls.length,localGenerationAttempts:usage.localCalls,cloudGenerationAttempts:usage.cloudCalls,inferenceMs:usage.inferenceMs,estimatedCostUSD:usage.estimatedCostUSD,totalMs:performance.now()-start};}
}
