import {Schema} from 'firebase/ai';
import {checkCancellation} from './abort-work.mjs';
import {inferHybrid} from './hybrid-inference.mjs';
import {SCENE_PROMPT,sceneResponseSchema,parseScene} from './photo-scene.mjs';
import {canResearchPhoto} from './identity-research.mjs';
import {photoIdentityEvidence} from './photo-identity-evidence.mjs';
import {planPhotoRegions,mapRegionProposal,mergePhotoProposals,photoRegionPolicy} from './photo-regions.mjs';
import {createCapture} from '../../src/identity/capture.mjs';

export async function inferPhotoScene(file,capture,observation,{config,cloudConsent,skipLocal=false,onCloudUse=()=>{},onProgress=()=>{},beforeCloudCall=()=>{},signal}){
 const start=performance.now(),capability={enabled:true,model:config.cloudModel,fallbackModels:config.photoFallbackModels||[]};
 let task='identity';const counted=new Set();
 const options={config,capability,cloudConsent,skipLocal,beforeCloudCall,signal,bilingual:false,maxOutputTokens:8192,onAttempt:a=>{if(a.source==='in_cloud'&&a.status==='running'&&!counted.has(a)){counted.add(a);onCloudUse();}if(a.source==='on_device'&&a.status==='failed')options.skipLocal=true;onProgress({...a,task:task});}};
 const fullSchema=sceneResponseSchema(Schema),identitySchema=Schema.object({properties:Object.fromEntries(Object.entries(fullSchema.properties).filter(([k])=>k!=='components'))});
 const image={inlineData:{mimeType:capture.mimeType,data:capture.base64}};
 const prompt='Identify only this board, not components. Return boardPresence, identity and identityEvidence. Use distinctive combinations of visible physical features, connector layout, shape, and any readable markings. A printed exact model name is helpful but not mandatory. Transcribe observedText only when actually readable and locate it with box [ymin,xmin,ymax,xmax] in 0..1000; otherwise use basis=layout_only or uncertain with null text/box. Use identified only for a well-supported unique manufacturer/model proposal and describe its discriminating visualEvidence; documents will be checked separately. A hidden revision may be null. Use unknown with null identity fields for absent or unknown boards, partial for supported but incomplete candidates, or ambiguous for competing models. Preserve uncertainty in limitations; never guess markings or choose a merely similar product. schemaVersion itc-board-identity/1.0.0.';
 const localColour=Schema.object({nullable:true,properties:{hex:Schema.string(),evidence:Schema.string()}});
 const localRequest={parts:[{text:prompt+' Also optionally report substrateAppearance {hex,evidence}: observed soldermask colour as #RRGGBB, ignoring components, print and reflections. Null if uncertain. This is visual appearance, not material composition.'},image],responseSchema:Schema.object({properties:{...identitySchema.properties,substrateAppearance:localColour},optionalProperties:['substrateAppearance']})};
 const initial=await inferHybrid(localRequest.parts,localRequest.responseSchema,{...options,localRequest,maxOutputTokens:1800,validate:v=>parseScene(JSON.stringify({...v,components:[]})),sufficient:v=>v.boardPresence==='absent'||(v.boardPresence==='present'&&v.identity?.status==='partial')||photoIdentityEvidence(v.identity,v.identityEvidence,{boardPresence:v.boardPresence}).researchable});
 observation.identityInference=initial;
 checkCancellation(signal);
 const colourAttempt=initial.attempts.findLast(a=>['completed','partial'].includes(a.status)&&/^#[a-f0-9]{6}$/i.test(a.parsed?.substrateAppearance?.hex||'')&&a.parsed?.substrateAppearance?.evidence?.trim());
 observation.substrateAppearance=colourAttempt?{...colourAttempt.parsed.substrateAppearance,source:'Firebase_AI_Logic_identity_appearance_observation',inferenceSource:colourAttempt.inferenceSource,callId:colourAttempt.callId,modelVersion:colourAttempt.modelVersion,captureSHA256:capture.sha256,composition:'undetermined'}:{status:'insufficient',reason:'hybrid_colour_unavailable_or_uncertain',composition:'undetermined'};
 const answer={...initial,parsed:initial.parsed?{...initial.parsed,components:[]}:null};
 if(answer.parsed)answer.outputLiteral=JSON.stringify(answer.parsed);
 Object.assign(observation,{attempts:answer.attempts,inferenceSource:answer.inferenceSource,raw:initial.outputLiteral,normalizedScene:answer.outputLiteral,usageMetadata:answer.usageMetadata,modelVersion:answer.modelVersion,modelCalls:answer.generationAttempts,actualGenerationAttempts:answer.generationAttempts,cloudCalls:answer.cloudGenerationAttempts,localCalls:answer.localGenerationAttempts,costUSD:answer.estimatedCostUSD,nanoGeneration:'UNVERIFIED',error:answer.error});
 if(answer.status!=='completed'){observation.status=answer.status;observation.route.reason=answer.error==='consent_required'?'photoAuto.consentMissing':answer.error;return observation;}
 observation.validation=parseScene(answer.outputLiteral);observation.proposals=observation.validation.components;observation.status=observation.validation.identity.status;
 if(observation.status==='identified'){observation.identityGate=photoIdentityEvidence(observation.validation.identity,observation.validation.identityEvidence,{boardPresence:observation.validation.boardPresence});if(!observation.identityGate.allowed)observation.status='needs_evidence';}
 if(!cloudConsent&&answer.partial){observation.route.reason='photoAuto.consentMissing';observation.pendingCloud=true;}
 if(observation.status!=='identified'&&!canResearchPhoto(observation))return observation;
 onProgress({task:'identity',status:observation.status,identity:observation.validation.identity,source:answer.inferenceSource});
 task='components';
 const componentSchema=Schema.object({properties:{components:fullSchema.properties.components}});
 const components=await inferHybrid([{text:SCENE_PROMPT.slice(SCENE_PROMPT.indexOf('Propose only'))+' Return only the components array; do not identify the board again.'},image],componentSchema,{...options,skipLocal:skipLocal||initial.attempts.some(a=>a.source==='on_device'&&a.status==='failed'),validate:v=>parseScene(JSON.stringify({...answer.parsed,components:v.components}))});
 observation.componentInference=components;observation.modelCalls+=components.generationAttempts;observation.cloudCalls+=components.cloudGenerationAttempts;observation.localCalls+=components.localGenerationAttempts;
 checkCancellation(signal);
 if(components.status==='completed'){const parsed=parseScene(JSON.stringify({...answer.parsed,components:components.parsed.components}));observation.proposals=parsed.components;}
 else observation.componentError=components.error;
 observation.regionRecovery={policy:photoRegionPolicy.version,attempts:[],deduplications:[],coordinates:'full_oriented_capture_normalized_0_1000'};
 if(components.routeState?.nano?.available===false&&components.routeState?.cloud?.available===false){observation.regionRecovery.pendingReason=components.routeState.cloud.code;return observation;}
 const regions=planPhotoRegions(observation.proposals);if(!regions.length)return observation;
 let bitmap;
 try{
  bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
  for(const region of regions){
   checkCancellation(signal);
   const [y,x,y1,x1]=region.box,sx=Math.floor(x*bitmap.width/1000),sy=Math.floor(y*bitmap.height/1000),width=Math.max(1,Math.ceil(x1*bitmap.width/1000)-sx),height=Math.max(1,Math.ceil(y1*bitmap.height/1000)-sy);
   const canvas=new OffscreenCanvas(width,height);canvas.getContext('2d').drawImage(bitmap,sx,sy,width,height,0,0,width,height);
   const blob=await canvas.convertToBlob({type:'image/png'}),roi=await createCapture(new Uint8Array(await blob.arrayBuffer()),'image/png');
   const schema=Schema.object({properties:{components:sceneResponseSchema(Schema).properties.components}});
   const prompt='Inspect only this crop of an electronic board. Propose distinct physical packages, not letters or shadows. No expected identities or CAD positions are supplied. Return components with id,name,marking,status (proposed/ambiguous),box [ymin,xmin,ymax,xmax] in 0..1000 within THIS CROP,evidence,visiblePolygon as {x,y} points or null. Describe shape and neighbouring evidence, never guess markings. No identity or PCB perimeter inference. Return an empty list if nothing is distinguishable. Up to 24 per response; this is a region batch, not an expected quantity.';
   const result=await inferHybrid([{text:prompt},{inlineData:{mimeType:'image/png',data:roi.base64}}],schema,{...options,sufficient:v=>v.components.every(p=>p.status==='proposed')});
   observation.regionRecovery.attempts.push({region,sourceSHA256:roi.sha256,...result});observation.modelCalls+=result.generationAttempts;observation.cloudCalls+=result.cloudGenerationAttempts;observation.localCalls+=result.localGenerationAttempts;observation.costUSD=observation.costUSD===null||result.estimatedCostUSD===null?null:0;
   if(result.status!=='completed'){if(result.attempts.some(a=>['quota_or_billing','authentication_or_permission','communication'].includes(a.failureKind)))break;continue;}
   const scene=parseScene(JSON.stringify({...answer.parsed,components:result.parsed.components}));if(!scene.valid){observation.regionRecovery.attempts.at(-1).validation=scene.errors;continue;}
   const merged=mergePhotoProposals(observation.proposals,scene.components.map(p=>mapRegionProposal(p,{...region,box:[sy*1000/bitmap.height,sx*1000/bitmap.width,(sy+height)*1000/bitmap.height,(sx+width)*1000/bitmap.width]})));
   observation.proposals=merged.proposals;observation.regionRecovery.deduplications.push(...merged.trace);
  }
 }catch(e){observation.regionRecovery.error=String(e.message);if(signal?.aborted)throw e;}
 finally{bitmap?.close();observation.timingsMs.hybridSceneAndRegions=performance.now()-start;}
 checkCancellation(signal);return observation;
}
