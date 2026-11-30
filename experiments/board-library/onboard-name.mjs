import {photoNeedsDocumentResearch} from './photo-identity-evidence.mjs';
import {finalizeAppearance,improvementSummary} from './final-appearance.mjs';
import {onboardingOutcome} from './operation-registry.mjs';
import {auditSanitize} from '../../src/diagnostics/audit-sanitize.mjs';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import {verifyPhotoDocumentation} from './photo-document-research.mjs';
import {DIR,boardDir,saveJSON,classifyMaterials} from './catalog.mjs';
import {hash} from './glb.mjs';
import {prepareTechnicalModel} from './technical-model.mjs';
import {subprocess} from './pipeline.mjs';
import {discoverByName,discoveryPolicy,normalizeName,assetKind,repositoryResources,resourceRole,hasPublisherEvidence,scopeTechnicalResource,mergeResourceEvidence,coverage} from './discovery.mjs';
import {createPublicFetcher} from './public-fetch.mjs';
import {completeDocumentedComponents} from './documented-components.mjs';
import {reconstructPhoto,photoAppearanceEvidence} from './reconstruct-photo.mjs';
import {enrichCAD} from './enrichment.mjs';
import {semanticFallback} from './semantic-fallback.mjs';
import {enrichEducationalCoverage} from './adaptive-education.mjs';
import {operationDocuments} from './operation-documents.mjs';
import {validateAccumulation} from './accumulative-validation.mjs';

import {proposeDocumentation} from './discovery-proposal.mjs';
import {attachCapture} from './capture-store.mjs';
import {browserInference} from './inference-context.mjs';
export const onboardingVersion='name-onboarding/1';
export const nameID=name=>'discovered-'+hash(normalizeName(name)).slice(0,16);
export async function onboardName(name,{onEvent=()=>{},fetcherFactory=createPublicFetcher,refresh=false,semanticFallbackAdapter=null,educationalAdapter=null,capture=null,workDirectory=null,onModelReady=async()=>{},runId=crypto.randomUUID()}={}){
 if(typeof name!=='string'||name.trim().length<4||name.length>140||/[<>\r\n]/.test(name))throw Error('invalid_board_name');
 const id=nameID(name),directory=workDirectory||path.join(boardDir(id),'versions',runId),recordFile=path.join(directory,'record.json');
 if(fs.existsSync(directory)&&fs.readdirSync(directory).length)throw Error('new_onboarding_requires_empty_workspace');
 fs.mkdirSync(directory,{recursive:true});
 const photoEvidence=attachCapture(directory,capture),client=fetcherFactory(directory,discoveryPolicy),start=performance.now(),stages=[],events=[];
 const emit=(stage,status,detail)=>{const e={stage,status,detail,timestamp:new Date().toISOString(),elapsedMs:performance.now()-start};events.push(e);onEvent(e);};
 async function stage(name,fn){emit(name,'running');const at=performance.now(),startedUTC=new Date().toISOString();let result;try{result=await fn();}catch(error){result={status:'failed',reason:error.message,error:auditSanitize(error)};saveJSON(path.join(directory,'stage-errors',name+'.json'),{stage:name,startedUTC,error:auditSanitize(error)});}stages.push({name,startedUTC,endedUTC:new Date().toISOString(),origin:['discovery','acquisition'].includes(name)?'public_network':name==='identity_research'?'hybrid_research':name==='store'?'local_checkpoint':'local_pipeline',...result,ms:performance.now()-at,runId});emit(name,result.status,result.reason);return result;}
 let discovery={resources:[],repositories:[],pages:[],errors:[]},assets=[],model=null,documents=[],ecad=[],surfaces=null,physicalData=null,enrichment=null,technicalProcessing=null,binding={components:[],audit:[]};
 const partialPhoto=photoNeedsDocumentResearch(photoEvidence);let researchLead=null,searchName=name;
 if(partialPhoto&&!photoEvidence.identity?.model)await stage('identity_research',async()=>{
  researchLead=await client.withoutDeadline(()=>proposeDocumentation(name,directory,s=>emit('identity_research','progress',s),{photoEvidence}));
  const candidate=researchLead?.candidateName;
  if(researchLead?.status==='proposed'&&typeof candidate==='string'&&candidate.trim().length>=4&&candidate.length<=140&&!/[<>\r\n]/.test(candidate))searchName=candidate.trim();
  saveJSON(path.join(directory,'identity-research-lead.json'),researchLead);
  return {status:'partial',reason:'visual_identity_candidates_research',source:researchLead.inference?.source||'no_inference'};
 });
 await stage('discovery',async()=>{
  discovery=await discoverByName(searchName,client,s=>emit('discovery','progress',s),{identityHint:photoEvidence?.identity,propose:context=>(!context?.recovery&&researchLead)||proposeDocumentation(context?.query||searchName,directory,s=>emit('discovery','progress',s),{identityHint:photoEvidence?.identity,originalName:searchName,recovery:context?.recovery?context:null}),inspectDocument:async response=>{
   const out=path.join(directory,'inspection-'+response.sha256+'.json');
   await subprocess('python',[path.join(DIR,'inspect-documents.py'),path.join(directory,response.file),out]);
   return JSON.parse(fs.readFileSync(out));
  }});
  if(researchLead&&!discovery.cloudProposal)discovery.cloudProposal=researchLead;
  return {status:discovery.identity?'partial':'blocked',reason:discovery.identity?'revision_not_determined':discovery.reason||'search_failed',source:'retrieved_public_documents'};
 });
 if(partialPhoto)await stage('identity_research',async()=>{
  const audit=await client.withoutDeadline(()=>verifyPhotoDocumentation(directory,photoEvidence,discovery,onEvent));
  discovery.photoResearch=audit;
  if(audit.status==='supported')discovery.identity=audit.identity;
  else{
   // Keep all candidate evidence, but never feed a potentially different board's
   // dimensions, CAD or parts to reconstruction as established specimen data.
   saveJSON(path.join(directory,'candidate-documentation.json'),discovery);
   discovery={...discovery,candidateDocumentation:{identity:discovery.identity,pages:discovery.pages,resources:discovery.resources,authority:discovery.authority},identity:null,authority:{status:'unverified'},reason:audit.reason};
  }
  return {status:audit.status==='supported'?'complete':'pending',reason:audit.reason,source:audit.source,missingEvidence:audit.missingEvidence||[]};
 });
 saveJSON(path.join(directory,'discovery.json'),discovery);
 await stage('acquisition',async()=>{
   const resourceIdentity=discovery.identity||discovery.candidateDocumentation?.identity;
   if(!resourceIdentity)return {status:partialPhoto?'pending':'blocked',reason:partialPhoto?'photo_document_identity_not_corroborated':'no_documented_identity'};
   const queue=[...discovery.resources],seen=new Set(),inspections=new Map(),acquisitionMetrics={downloadMs:0,extractionMs:0,extractionsReused:0,concurrency:2};
   const processResource=async resource=>{if(seen.has(resource.url)){const existing=assets.find(a=>a.requestedUrl===resource.url||a.url===resource.url);if(existing)Object.assign(existing,mergeResourceEvidence(existing,resource),{role:resourceRole(mergeResourceEvidence(existing,resource),resourceIdentity)});return;}seen.add(resource.url);resource.role=resourceRole(resource,resourceIdentity);resource.identityStatus=discovery.identity?'documented':'unconfirmed_candidate';
     if(['related_variant','part_or_template'].includes(resource.role)){assets.push({...resource,status:'skipped',reason:'different_variant_or_individual_part'});return;}
     // Names such as "driver" can describe hardware. Inspect design archives;
     // exclude actual executable distributions, not words in a board's name.
     if(/\.(exe|msi|dmg|apk)(?:[?#]|$)/i.test(resource.url)||['firmware','software'].includes(resource.kind)){assets.push({...resource,status:'skipped',reason:'not_hardware_documentation'});return;}
     try{
       const downloadStart=performance.now(),response=await client.get(resource.url);acquisitionMetrics.downloadMs+=performance.now()-downloadStart;const kind=resource.kind||assetKind(resource.url,resource.text),asset={...resource,url:response.url,requestedUrl:resource.url,kind,file:response.file,sha256:response.sha256,bytes:response.bytes.length,status:'downloaded',license:resource.license||{id:resource.repositoryLicense||null,status:resource.repositoryLicense?'repository_declaration':'undetermined',redistributionAuthorized:false}};
       assets.push(asset);
       if(response.bytes.subarray(0,5).toString()==='%PDF-'||response.bytes.subarray(0,2).toString()==='PK'){
         const out=path.join(directory,'inspection-'+asset.sha256+'.json'),inspectionKey=asset.sha256+':'+hash(fs.readFileSync(path.join(DIR,'inspect-documents.py')));
         if(inspections.has(inspectionKey))acquisitionMetrics.extractionsReused++;else inspections.set(inspectionKey,(async()=>{const at=performance.now();await subprocess('python',[path.join(DIR,'inspect-documents.py'),path.join(directory,asset.file),out]);acquisitionMetrics.extractionMs+=performance.now()-at;return JSON.parse(fs.readFileSync(out));})());
         const inspection=await inspections.get(inspectionKey);asset.inspection=path.basename(out);
         if(inspection.type==='pdf'){
           documents.push({asset,inspection});
           const parentProductScope=asset.correspondence?.productScope?.status==='supported'&&coverage(resourceIdentity.model,inspection.pages?.[0]?.text||'')===1?asset.correspondence.productScope:null;
           const inherited=inspection.links.map(l=>scopeTechnicalResource({...l,parent:asset.url,parentSHA256:asset.sha256,parentProductScope,documentPage:l.page,provenance:{documentSource:asset.correspondence}},discovery.identity?discovery:{...discovery,identity:resourceIdentity}));
           const extra=await repositoryResources(discovery.identity?discovery:{...discovery,identity:resourceIdentity},client,inherited);queue.push(...extra);
           queue.push(...inherited.filter(l=>assetKind(l.url)));
         }
       }
     }catch(error){const existing=assets.find(a=>a.requestedUrl===resource.url);if(existing){existing.inspectionError=error.message;discovery.errors.push({url:resource.url,error:error.message});}else assets.push({...resource,status:'failed',reason:error.message});}
   };
   let cursor=0;while(cursor<queue.length&&assets.filter(a=>a.status==='downloaded').length<discoveryPolicy.maxAssets){const slots=Math.min(acquisitionMetrics.concurrency,discoveryPolicy.maxAssets-assets.filter(a=>a.status==='downloaded').length),wave=queue.slice(cursor,cursor+slots);cursor+=wave.length;await Promise.all(wave.map(processResource));}
   saveJSON(path.join(directory,'acquisition-metrics.json'),acquisitionMetrics);
   if(queue.length>seen.size)discovery.errors.push({reason:'bounded_download_limit',unvisited:queue.filter(x=>!seen.has(x.url)).map(x=>x.url)});
   return {status:assets.some(a=>a.status==='downloaded')?'partial':'blocked',downloaded:assets.filter(a=>a.status==='downloaded').length,failed:assets.filter(a=>a.status==='failed').length,reason:'license_and_revision_require_per_asset_evidence'};
 });
 await stage('documents',async()=>{
  if(!discovery.identity)return {status:'pending',reason:'no_documented_identity'};
  const bundle=await operationDocuments({source:{pageUrl:discovery.selectedPage,authority:hasPublisherEvidence(discovery)?'linked_publisher':'unverified'},onboarding:{discovery,resources:assets}},directory);
  return {status:bundle.documents.length?'complete':'pending',documents:bundle.documents.length,fragments:bundle.index.fragments.length,indexBuilds:bundle.index.builds,source:'current_operation_verified_sources'};
 });
 await stage('model',async()=>{
   if(partialPhoto&&discovery.photoResearch?.status!=='supported')return {status:'pending',reason:'photo_document_identity_not_corroborated'};
   let substrateAppearance=capture?.observation?.substrateAppearance||null;
   if(photoEvidence){try{const report=path.join(directory,'photo-evidence','substrate-colour.json');await subprocess('python',[path.join(DIR,'observe-pcb-colour.py'),path.join(directory,photoEvidence.file),path.join(directory,'photo-evidence.json'),report]);const observed=JSON.parse(fs.readFileSync(report));substrateAppearance=observed.status==='observed'?{...observed,hybridObservation:substrateAppearance,selectionBasis:'independent_pixel_observation_with_hybrid_provenance_retained'}:{...substrateAppearance,localObservation:observed};}catch(error){substrateAppearance={...substrateAppearance,localObservation:{status:'insufficient',reason:error.message}};}}
   const prepared=await prepareTechnicalModel(directory,discovery,assets,client,{onEvent:detail=>emit('model','progress',detail),substrateAppearance,previousVersions:path.join(boardDir(id),'versions')});
   model=prepared.model;technicalProcessing=prepared.audit;assets.push(...prepared.normalized);
   return {status:model?(model.conversion?.geometryComplete===false?'partial':'complete'):'blocked',reason:model?(model.conversion?.geometryComplete===false?'incomplete_cad_preview':undefined):'no_verified_technical_conversion',formats:[...new Set(prepared.audit.files.map(f=>f.format))],attempts:prepared.audit.attempts.length,rejectedBeforeConversion:prepared.audit.attempts.filter(a=>a.decision==='rejected_before_conversion').length,convertersExecuted:prepared.audit.attempts.filter(a=>a.converterExecuted).length,triangles:model?.inventory.triangles||0,meshNodes:model?.inventory.meshes||0};
 });
 if(!model&&(discovery.identity||photoEvidence))await stage('reconstruction',async()=>{
   if(partialPhoto&&discovery.photoResearch?.status!=='supported')return {status:'pending',reason:'photo_document_identity_not_corroborated'};
   if(technicalProcessing){technicalProcessing.fallback={status:'started',route:'photographic_reconstruction',reason:'no_eligible_technical_model_after_deterministic_ECAD_fallback',technicalAttempts:technicalProcessing.attempts.length,normalizedTechnicalResourcesRetained:assets.filter(a=>a.normalizedECAD).map(a=>({file:a.file,sha256:a.sha256}))};saveJSON(path.join(directory,'technical-processing.json'),technicalProcessing);}
   model=await reconstructPhoto(directory,discovery,assets,{photoEvidence,onEvent:e=>{events.push(e);onEvent(e);}});binding=model.binding;
   if(technicalProcessing){technicalProcessing.fallback.status='generated';saveJSON(path.join(directory,'technical-processing.json'),technicalProcessing);}
   return {status:'partial',reason:'photo_document_model_approximate',objects:binding.components.length,volumes:model.reconstruction.volumes,flatObservations:model.reconstruction.flatObservations};
 });
 await stage('appearance',async()=>{
   if(model?.reconstruction){
    // Photo surfaces already contain registered artwork and contacts; they
    // share the viewer's material library without applying unregistered CAD layers.
    enrichment=photoAppearanceEvidence(model.reconstruction);
    saveJSON(path.join(directory,'enrichment.json'),enrichment);
    return {status:'partial',reason:'observed_photo_appearance_uncalibrated',composition:'undetermined',visualFinish:enrichment.applied.visualFinish,registeredPhotoLayers:enrichment.applied.surfaceLayers,illustrativeReliefs:model.reconstruction.educationalReliefVolumes||0,technicalMeasurements:model.reconstruction.technicalGeometry?.length||0,backside:model.reconstruction.backsideAudit?.status,unregisteredCADOverlaysApplied:false};
   }
   if(model){const result=await enrichCAD(directory,model.inventory,assets,{authority:hasPublisherEvidence(discovery)?'linked_publisher':'unverified',onEvent,baseSource:model.source});surfaces=result.surfaces;ecad=result.ecad;physicalData=result.physicalData;enrichment=result.audit;}
   return {status:model?'partial':'blocked',reason:surfaces?.registration?.status==='verified'?'registered_surfaces_partial':model?'original_cad_colors_preserved_no_verified_surface_reconstruction':'requires_3d_asset',ecadObjects:ecad.reduce((n,e)=>n+e.data.components.length,0),contacts:surfaces?.files?.some(f=>f.kind==='contacts')?'documented_ecad_surfaces':model?'only_original_step_geometry':'not_available',silkscreen:surfaces?.details?.sourceTextLabels??(surfaces?.sourceType==='step_graphics'?'source_CAD_artwork':'not_reconstructed'),composition:'undetermined'};
 });
 await stage('components',async()=>{
   if(model&&!model.reconstruction)binding=completeDocumentedComponents(model.inventory,{surfaces,physicalData,ecad});
   saveJSON(path.join(directory,'binding-audit.json'),binding);
   return {status:binding.components.length?'partial':'blocked',reason:model?.reconstruction?'image_observations_not_verified_electrical_instances':surfaces?.registration?.status==='verified'?'registered_components_partial':model?'exact_designators_only_unresolved_geometry_kept_unknown':'requires_3d_asset_and_document_to_cad_correspondences',documentedObjects:ecad.reduce((n,e)=>n+e.data.components.length,0),bound:binding.components.filter(c=>c.bindingStatus==='bound').length,error:binding.error||null};
 });
 await stage('education',async()=>({status:binding.generatedCards?'partial':'blocked',reason:binding.generatedCards?'documented_lessons_partial':'no_bilingual_function_and_example_generation_adapter',generatedCards:binding.generatedCards||0,technicalRecords:binding.components.length,sourceDocuments:documents.length}));
 const emptyInventory={sourceHash:null,bytes:0,triangles:0,nodes:[],meshes:0};
 let record={schema:onboardingVersion,id,catalogueMaterialized:true,run:{id:runId,mode:'fresh',priorResultsReused:false},identity:discovery.identity||{...photoEvidence?.identity,manufacturer:photoEvidence?.identity?.manufacturer||null,model:photoEvidence?.identity?.model||name.trim(),hardwareRevision:photoEvidence?.identity?.hardwareRevision||null,status:partialPhoto?'partial':'unknown',confidence:'unresolved'},preparedAt:new Date().toISOString(),modelAvailable:!!model,preparationStatus:model?'model_partial':'documentation_only',
   source:{authority:hasPublisherEvidence(discovery)?'linked_publisher':'unverified',pageUrl:discovery.selectedPage||null,url:model?.source.url||discovery.selectedPage||null,license:model?.source.license||{id:null,status:'per_asset_see_resources'},coverage:'Automatically discovered documentation; missing stages remain explicit.'},
   technicalProcessing,inventory:model?.inventory||emptyInventory,components:binding.components,photoEvidence,materials:model?.materials||(model?classifyMaterials(model.inventory):[]),conversion:model?.conversion||null,appearance:'semantic-pbr',
   coverage:{boundComponents:binding.components.filter(c=>c.bindingStatus==='bound').length,documentedComponents:binding.components.filter(c=>c.bindingStatus==='bound').length,meshNodes:model?.inventory.meshes||0,unassignedMeshNodes:model?model.inventory.nodes.filter(n=>n.mesh!==null&&!binding.components.some(c=>c.nodeIndices.includes(n.index))).length:0,materialProvisional:0,materialUnknown:0},
   limitations:stages.filter(s=>s.status!=='complete').map(s=>s.name+': '+s.reason),onboarding:{version:onboardingVersion,input:name.trim(),policyVersion:discoveryPolicy.version,stages,resources:assets,discovery,network:client.stats()},cloud:{requests:0,costUSD:0},events,timingsMs:Object.fromEntries(stages.map(s=>[s.name,s.ms]))};
 const aiResult=path.join(directory,'reconstruction','gemini-reconstruction.json');
 if(model?.reconstruction&&fs.existsSync(aiResult)){const a=JSON.parse(fs.readFileSync(aiResult));record.cloud={requests:a.requests,costUSD:a.estimatedCostUSD??null,model:a.modelVersion??a.modelRequested,inferenceMs:a.inferenceMs??null,status:a.status};}
 record.automaticSurfaces=surfaces;record.enrichment=enrichment||(model?.reconstruction?{version:'evidence-driven-enrichment/1',route:'photo_document_representation',sourceGeometryChanged:false,applied:{surfaceLayers:0,physicalDetails:'approximate_observation_envelopes',colour:'source_photo_uncalibrated',registration:'image_observation_not_metric_validation'},dimensions:{substrate:model.reconstruction.educationalThickness,objects:model.reconstruction.objects.map(o=>({id:o.id,status:o.status,displayHeightMm:o.displayHeightMm,displayHeightBasis:o.displayHeightBasis,measuredHeightMm:o.sizeMm?.[2]??null}))},backside:model.reconstruction.backside}:null);record.coverage.educationalCards=binding.generatedCards||0;
 if(model?.reconstruction){record.reconstruction=model.reconstruction;record.cloud=model.cloud;record.source.kind='photo_document_reconstruction';record.source.coverage='ReconstrucciÃ³n educativa aproximada desde fotografÃ­as y documentos. No es CAD del fabricante. Alturas y detalles desconocidos permanecen pendientes.';record.coverage.documentedComponents=0;record.coverage.verifiedElectricalAssociations=0;}
 record.coverage.materialProvisional=record.materials.filter(m=>m.status==='provisional').length;record.coverage.materialUnknown=record.materials.filter(m=>m.status==='unknown').length;
 await stage('store',async()=>{if(model)fs.writeFileSync(path.join(directory,'model.glb.gz'),zlib.gzipSync(fs.readFileSync(path.join(directory,'model.glb'))));saveJSON(path.join(directory,'http-log.json'),client.log);return {status:'complete',reason:model?'model_and_dossier_saved':'dossier_saved_without_fabricated_model'};});
 if(model){record.completion={processing:'enriching',persistence:'local_only'};saveJSON(recordFile,record);await onModelReady(record);}
 if(model)record=await enrichEducationalCoverage(record,{directory,adapter:educationalAdapter,onCheckpoint:onModelReady,onEvent:e=>{events.push(e);onEvent(e);}});
 if(model&&semanticFallbackAdapter?.enabled)record=await semanticFallback(record,semanticFallbackAdapter);
 const educationStage=stages.find(s=>s.name==='education');if(record.adaptiveEducation){educationStage.status=record.adaptiveEducation.after.educationalCards?'partial':'blocked';educationStage.reason=record.adaptiveEducation.reason||record.adaptiveEducation.status;educationStage.generatedCards=record.adaptiveEducation.after.educationalCards;educationStage.ms+=record.adaptiveEducation.elapsedMs||0;emit('education',educationStage.status,educationStage.reason);}
 for(const [kind,c] of [['discovery',discovery.cloudProposal?.inference],['discoveryRecovery',discovery.documentRecovery?.proposal?.inference],['photoDocumentResearch',discovery.photoResearch?.inference],['technicalCorrespondence',technicalProcessing?.correspondenceReview?.inference],['technicalRecovery',technicalProcessing?.recovery?.inference]])if(c){record.cloud={...record.cloud,[kind]:c,requests:record.cloud.requests===null||c.requests===null?null:(record.cloud.requests||0)+(c.requests||0),costUSD:c.costUSD===null||record.cloud.costUSD===null?null:(record.cloud.costUSD||0)+(c.costUSD||0)};}
  if(browserInference()?.documentarySearches?.length)record.onboarding.documentarySearches=browserInference().documentarySearches;
  finalizeAppearance(record);onEvent({stage:'final_appearance',status:record.finalAppearance?.status||'pending'});
 record.integralValidation=validateAccumulation(record,model?.inventory||emptyInventory,binding.components);saveJSON(path.join(directory,'integral-validation.json'),record.integralValidation);
 const usage=browserInference()?.getUsage?.();if(usage){record.inferenceUsage=usage;record.cloud={...record.cloud,requests:usage.cloudCalls,costUSD:usage.estimatedCostUSD,scope:'current_operation'};}
 record.stageExecution=['identity_research','discovery','acquisition','documents','model','reconstruction','appearance','components','education','store'].map(name=>stages.find(s=>s.name===name)||{name,status:'not_executed',reason:name==='identity_research'?'visual_identity_not_partial':name==='reconstruction'?model?'technical_model_available':'no_documented_identity_or_capture':'not_reached'});record.completion={processing:'finished',onboarding:onboardingOutcome({modelAvailable:!!model,stages,documentCount:documents.length+discovery.pages.length}),persistence:'local_only'};record.onboarding.stages=stages;record.limitations=stages.filter(s=>s.status!=='complete').map(s=>s.name+': '+(s.reason||''));record.timingsMs=Object.fromEntries(stages.map(s=>[s.name,s.ms]));record.totalMs=performance.now()-start;saveJSON(recordFile,record);if(!workDirectory)saveJSON(path.join(boardDir(id),'active-version.json'),{version:runId});return record;
}
if(process.argv[1]===path.join(DIR,'onboard-name.mjs')){
 const args=process.argv.slice(2),refresh=args.includes('--refresh'),name=args.filter(a=>a!=='--refresh').join(' ');const r=await onboardName(name,{refresh,onEvent:e=>console.log(JSON.stringify(e))});console.log(JSON.stringify({id:r.id,modelAvailable:r.modelAvailable,cacheHit:!!r.cacheHit,totalMs:r.totalMs,stages:r.onboarding.stages}));
}
