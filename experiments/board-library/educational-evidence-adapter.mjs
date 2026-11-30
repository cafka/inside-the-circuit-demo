import {candidateDocumentTerms} from './association-request.mjs';
import {operationDocuments} from './operation-documents.mjs';
import {productResource} from './product-evidence.mjs';
import {noInferenceRoutes,routeError} from './inference-routes.mjs';
import {indexDocuments,selectDocumentContext} from './document-context.mjs';
import {adaptiveCADBatches,selectCADQuery,inferenceLimitReached,additionalQueryEvidence,assertCADQueryBudget} from './cad-query-context.mjs';
import fs from 'node:fs';import path from 'node:path';import sharp from 'sharp';
import {loadNodeGLB} from './node-gltf.mjs';
import {selectCandidates} from '../multimodal-cad/prepare.mjs';
import candidatePolicy from '../multimodal-cad/policy.json' with {type:'json'};
import {nativeOwnership} from '../cad-semantic-fallback/application-adapter.mjs';
import {buildBundle} from '../cad-semantic-fallback/build-bundle.mjs';
import {prepare as prepareReviews} from '../educational-cad/prepare.mjs';
import {subprocess} from './pipeline.mjs';import {ROOT,saveJSON} from './catalog.mjs';
import {hash} from './glb.mjs';import {plain} from './discovery.mjs';
import {acquireEnrichmentSources} from './enrichment.mjs';
import {enrichTechnicalOwners} from './technical-education.mjs';
import {acquireEducationalDocuments} from './educational-documents.mjs';
import {componentAvailability} from './component-availability.mjs';
import reviewPolicy from '../educational-cad/policy.json' with {type:'json'};
import policy from './adaptive-education-policy.json' with {type:'json'};
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const safeFile=(d,file)=>{const p=path.resolve(d,file);if(!p.startsWith(path.resolve(d)+path.sep))throw Error('evidence_path_outside_record');return p;};

export function createEducationalEvidenceAdapter({directory,requestWork,consent=false,blockedReason,model,localEnabled=false}){
 const work=path.join(directory,'adaptive-education'),calls=[],extracted=new Map();let blockedByLimit=null,documentBundle=null,componentDocuments=null;
 const documentsFor=async record=>{if(!documentBundle){documentBundle=await operationDocuments(record,directory,[],{extracted});const missing=!documentBundle.index.facets.function?.length;if(missing&&['official','linked_publisher'].includes(record.source.authority)){const extra=await acquireEnrichmentSources(directory,record);documentBundle=await operationDocuments(record,directory,extra.resources,{extracted});saveJSON(path.join(work,'additional-sources.json'),extra);}}return documentBundle;};
 const requireRoute=async kind=>{const state=await requestWork.availability?.(kind);if(noInferenceRoutes(state))throw routeError(state.cloud.code||'no_compatible_inference_route',state);return state;};
 const metrics=()=>({newRequests:calls.some(c=>c.generationAttempts===null)?null:calls.reduce((s,c)=>s+((c.cloudGenerationAttempts??(c.inferenceSource==='on_device'?0:c.generationAttempts))||0),0),unknownAttempts:calls.filter(c=>c.generationAttempts===null).length,estimatedCostUSD:calls.some(c=>(c.generationAttempts||c.generationAttempts===null)&&c.estimatedCostUSD==null)?null:calls.reduce((s,c)=>s+(c.estimatedCostUSD||0),0),inferenceMs:calls.reduce((s,c)=>s+(c.inferenceMs||0),0),model,route:'Firebase_AI_Logic_hybrid',localRequests:calls.reduce((s,c)=>s+(c.localGenerationAttempts||0),0),inferenceSources:[...new Set(calls.map(c=>c.inferenceSource).filter(Boolean))],countBasis:'SDK_invocations_transport_retries_not_observed'});
 const infer=async(type,request,targets,dir,id)=>{
  if(type==='associate')assertCADQueryBudget(request);
  await requireRoute(type);
  const images=request.images.map(i=>{const b=fs.readFileSync(safeFile(dir,i.name));if(hash(b)!==i.sha256)throw Error('evidence_image_changed');return {...i,base64:b.toString('base64')};});
  const saved={contextAudit:request.contextAudit,type,job:id,board:'case-0',requestSHA256:hash(JSON.stringify(request)),status:'queued',generationAttempts:null,estimatedCostUSD:null};
  const file=path.join(work,'calls',id+'.json');calls.push(saved);saveJSON(file,saved);
  try{Object.assign(saved,await requestWork({type:'infer',kind:type,model,request:{...request,images},targetIds:targets}));}
  catch(e){saved.status='result_unavailable';saved.error=String(e.message);throw e;}
  finally{saveJSON(file,saved);}
  if(saved.status!=='completed'||!['on_device','in_cloud'].includes(saved.inferenceSource)||!Array.isArray(saved.parsed?.items))throw routeError(saved.errorCode||saved.error||'inference_not_completed',saved.routeState);
  return saved;
 };
 return {enabled:true,consent,localEnabled,blockedReason,metrics,releaseEducationPlan:()=>requestWork?.setEducationPlan?.({pendingCalls:0,basis:'education_pass_finished_surplus_released'}),
  async educateVerified(record,prepared,emit,onAccepted=async()=>{}){
   const priority=c=>Math.max(0,...Object.entries(prepared.groups).filter(([,nodes])=>nodes.some(n=>c.nodeIds?.includes(n))).map(([id])=>{const b=prepared.bounds[id];return b?b[1].map((x,i)=>x-b[0][i]).sort((a,b)=>b-a).slice(0,2).reduce((a,b)=>a*b,1):0;}));
   let bundle=await documentsFor(record);
   // Broad board documents cannot satisfy a missing part's educational evidence.
   // Search by verified electrical identity/package once within this operation.
   if(!componentDocuments){componentDocuments=await acquireEducationalDocuments(record,directory,{emit,priority});record.educationalDocumentEvidence=componentDocuments;}
   if(componentDocuments.resources.length){bundle=await operationDocuments(record,directory,componentDocuments.resources,{extracted});documentBundle=bundle;}
   const audit=await enrichTechnicalOwners(record,{directory,onAccepted:async(c,audit,file)=>{await requestWork.checkpointFile?.(file);},onBatchComplete:onAccepted,documentIndex:bundle.index,onPlan:plan=>requestWork.setEducationPlan?.(plan),groups:prepared.groups,emit,available:()=>requireRoute('technical-education'),priority,infer:async(parts,responseSchema,id)=>{
    const saved={status:'queued',generationAttempts:null,estimatedCostUSD:null};calls.push(saved);
    const file=path.join(work,'calls',id+'.json');saveJSON(file,{...saved,parts});
    try{Object.assign(saved,await requestWork({type:'infer',kind:'technical-education',model,parts,responseSchema:JSON.parse(JSON.stringify(responseSchema)),maxOutputTokens:24576}));}
    finally{saveJSON(file,{...saved,parts});}
    if(saved.status!=='completed'||!['on_device','in_cloud'].includes(saved.inferenceSource))throw routeError(saved.errorCode||saved.error||'inference_not_completed',saved.routeState);return saved;
   }});
   if(inferenceLimitReached(audit.error))blockedByLimit=audit.error;prepared.educatedNodes=new Set(record.components.filter(c=>componentAvailability(c).kind==='educational').flatMap(c=>c.nodeIds||[]));return audit;
  },
  async prepare(record){
   fs.mkdirSync(work,{recursive:true});const bytes=fs.readFileSync(path.join(directory,'model.glb'));if(hash(bytes)!==record.inventory.sourceHash)throw Error('native_CAD_changed');
   let selected,asset,ownership;try{
   asset=await loadNodeGLB(bytes);const scene=asset.scene;
   // glTF coordinates are metres. Existing importer has already normalized CAD units.
   scene.scale.multiplyScalar(1000);scene.updateMatrixWorld(true);
   selected=selectCandidates(scene,candidatePolicy);
   ownership=await nativeOwnership(bytes,selected.candidates,asset);
   }catch(error){
    // Missing support geometry blocks new CAD identities, not education of
    // identities whose ECAD/MCAD correspondence was verified previously.
    const blocked={record,inventory:record.inventory,groups:{},bounds:{},geometryBlocked:error.message};saveJSON(path.join(work,'candidate-capability.json'),{status:'blocked',reason:error.message});return blocked;
   }
   selected.candidates.sort((a,b)=>b.footprintRatio-a.footprintRatio);
   const cad={schema:'anonymous-cad-candidates/1',...selected,units:'mm',gltfScale:1000,inputSHA256:hash(bytes),policy:candidatePolicy,historicalTableRead:false};
   const {groups,inventory}=ownership;saveJSON(path.join(work,'candidates.json'),cad);fs.writeFileSync(path.join(work,'geometry.glb'),bytes);
   return {record,inventory,cad,majorGroups:cad.candidates.filter(c=>c.footprintRatio>=policy.minimumMajorFootprintRatio).map(c=>c.id),knownOwnerNodes:new Set(record.components.filter(c=>c.bindingStatus==='bound'&&c.geometryEvidence).flatMap(c=>c.nodeIds||[])),groups:Object.fromEntries(groups),bounds:Object.fromEntries(cad.candidates.map(c=>[c.id,c.boundsMm]))};
  },
  async evaluate(prepared,emit){
   try{await requireRoute('associate');}catch(error){return {attempts:[],verification:{associations:[]},reason:error.code,cloud:metrics()};}
   if(prepared.geometryBlocked)throw Error(prepared.geometryBlocked);
   const record=prepared.record,resources=[...(record.onboarding?.resources||[]),...(record.enrichment?.acquisition?.resources||[])],pages=record.onboarding?.discovery?.pages||[];
   if(!['official','linked_publisher'].includes(record.source.authority))throw Error('manufacturer_authority_unverified');
   emit('evidence_sources','running');
   if(!resources.some(r=>r.kind==='image'&&r.status==='downloaded')||(!pages.length&&!resources.some(r=>['html','documentation','schematic'].includes(r.kind)&&r.status==='downloaded'))){const recovered=await acquireEnrichmentSources(directory,record);resources.push(...recovered.resources);saveJSON(path.join(work,'additional-sources.json'),recovered);}
   const bundle=await documentsFor(record),documents=bundle.documents,photos=[],seen=new Set();
   for(const a of [...pages.map(p=>({...p,kind:'html',status:'downloaded'})),...resources.filter(r=>r.status==='downloaded'&&!['related_variant','part_or_template'].includes(r.role))]){
    if(seen.has(a.sha256))continue;seen.add(a.sha256);const f=safeFile(directory,a.file),bytes=fs.readFileSync(f);if(hash(bytes)!==a.sha256)throw Error('manufacturer_source_changed');
    if(a.kind==='image'&&productResource(a,pages,record.source.pageUrl)){
     try{const m=await sharp(bytes).metadata();if(!['png','jpeg','webp'].includes(m.format)||Math.min(m.width,m.height)<200)continue;photos.push({asset:a,bytes:await sharp(bytes).rotate().png().toBuffer(),pixels:m.width*m.height});}catch{}
    }
   }
   if(!photos.length||!documents.length)throw Error(!photos.length?'official_reference_photo_missing':'manufacturer_document_text_missing');
   const documentIndex=bundle.index;saveJSON(path.join(work,'document-index.json'),documentIndex);saveJSON(path.join(work,'documents.json'),{documents});photos.sort((a,b)=>b.pixels-a.pixels);emit('evidence_sources','complete',null,{photos:photos.length,documents:documents.length});
   emit('cad_views','running',null,{route:'local',algorithm:'native_CAD_visibility_and_ID_render'});
   const render=await requestWork({type:'render',inventory:prepared.cad,glb:fs.readFileSync(path.join(work,'geometry.glb')).toString('base64')});
   if(render.status!=='completed'||render.metadata?.inputSHA256!==prepared.inventory.sourceHash)throw Error(render.error||'render_failed');
   const names=['front','back','oblique'].flatMap(s=>['cad','ids','labelled'].map(k=>s+'-'+k+'.png'));
   for(const n of names){if(typeof render.files?.[n]!=='string')throw Error('missing_render_artifact');fs.writeFileSync(path.join(work,n),Buffer.from(render.files[n],'base64'));}
   saveJSON(path.join(work,'render.json'),render.metadata);emit('cad_views','complete');
   const attempts=[];let chosen=null,limitStop=null;
   for(const [index,photo] of photos.slice(0,policy.maximumReferencePhotos).entries()){
    fs.writeFileSync(path.join(work,'reference.png'),photo.bytes);const request={...buildBundle(work,{persist:false}),documents},items=[],responses=[],relations=new Map();saveJSON(path.join(work,'request.json'),request);
    emit('component_proposals','running',null,{route:'hybrid_pending',model,reference:index+1,algorithm:'Firebase_AI_Logic_multimodal'});
    const ids=request.inventory.candidates.filter(c=>!(prepared.groups[c.id]||[]).some(n=>prepared.educatedNodes?.has(n)||prepared.knownOwnerNodes?.has(n))).map(c=>c.id);
    const batchFailures=[];
    if(!ids.length){emit('component_proposals','not_needed','existing_verified_owners_educated');return {attempts,verification:{associations:[]},reason:'existing_verified_owners_educated',cloud:metrics()};}
    const termsFor=targetIds=>candidateDocumentTerms(prepared,targetIds,documentIndex);
    let batchNumber=0;const evaluated=new Set(),route=await requireRoute('associate'),localCompatible=route?.nano?.available===true;
    for(const targetIds of adaptiveCADBatches(request,ids,documentIndex,termsFor,{localCompatible})){
     try{await requireRoute('associate');}catch(error){limitStop=error.code;break;}
     const batchId='photo-'+index+'-associate-'+batchNumber++;
     try{
      const subset=selectCADQuery(request,targetIds,documentIndex,{terms:termsFor(targetIds),localCompatible}),call=await infer('associate',subset,targetIds,work,batchId);responses.push(call);
      const rows=call.parsed.items.filter(i=>targetIds.includes(i.candidateId));for(const row of rows)relations.set(row.candidateId,call.parsed.boardRelation);const uncertain=targetIds.filter(id=>!rows.some(i=>i.candidateId===id&&i.status==='matched'));
      if(uncertain.length){
       const terms=termsFor(uncertain).map(t=>{const row=rows.find(i=>i.candidateId===t.candidateId);return {...t,terms:[...t.terms,...(row?[row.name,row.partMarking,JSON.stringify(row.evidence)].filter(Boolean):[])]};});
       try{let followup=0;const expandedTerms=ids=>terms.filter(t=>ids.includes(t.candidateId));for(const reviewIds of adaptiveCADBatches(request,uncertain,documentIndex,expandedTerms,{expanded:true,localCompatible})){const query=selectCADQuery(request,reviewIds,documentIndex,{expanded:true,terms:expandedTerms(reviewIds),localCompatible}),additional=additionalQueryEvidence(subset,query);
        if(additional.length){query.contextAudit.additionalEvidenceCount=additional.length;const expanded=await infer('associate',query,reviewIds,work,batchId+'-expanded-'+followup++);responses.push(expanded);for(const row of expanded.parsed.items.filter(i=>reviewIds.includes(i.candidateId))){const old=rows.findIndex(i=>i.candidateId===row.candidateId);if(old>=0)rows[old]=row;else rows.push(row);relations.set(row.candidateId,expanded.parsed.boardRelation);}}
        else batchFailures.push({targetIds:reviewIds,level:'expanded',reason:'no_additional_evidence_no_repeat'});}
       }
       catch(error){batchFailures.push({targetIds:uncertain,error:error.message,level:'expanded'});if(inferenceLimitReached(error))limitStop=error.message;}
      }
      items.push(...rows);requestWork.setEducationPlan?.({pendingCalls:Math.ceil(items.filter(i=>i.status==='matched').length/reviewPolicy.targetObjectsPerResponse),basis:'provisional_review_batches_for_matched_candidates'});targetIds.forEach(id=>evaluated.add(id));
     }catch(error){batchFailures.push({targetIds,error:error.message});if(inferenceLimitReached(error))limitStop=error.message;}
     if(limitStop)break;
    }
    saveJSON(path.join(work,'pending-'+index+'.json'),{reason:limitStop,pending:ids.filter(id=>!evaluated.has(id)),uncertain:items.filter(i=>i.status!=='matched').map(i=>({id:i.candidateId,status:i.status})),knownOwnersSkipped:request.inventory.candidates.filter(c=>(prepared.groups[c.id]||[]).some(n=>prepared.knownOwnerNodes?.has(n))).map(c=>c.id)});
    const proposal=path.join(work,'proposal-'+index+'.json');saveJSON(proposal,{status:'completed',parsed:{boardRelation:relations.size&&[...relations.values()].every(r=>r==='consistent')?'consistent':'uncertain',items}});
    emit('component_proposals',batchFailures.length||limitStop?'partial':'complete',limitStop,{proposals:items.length,failures:batchFailures.length});
    emit('component_geometry','running',null,{route:'local',algorithm:'global_neighbors_held_objects_leave_one_out'});
    const geometry=path.join(work,'geometry-'+index+'.json');await subprocess('python',[path.join(ROOT,'experiments/educational-cad/geometry.py'),work,proposal,geometry],()=>{},{timeoutMs:360000});
    const result=read(geometry);emit('component_geometry',result.eligible?'complete':'pending',result.eligible?null:'no_reference_with_supported_geometry',{eligible:result.eligible});attempts.push({sourceURL:photo.asset.url,sourceSHA256:photo.asset.sha256,decodedSHA256:hash(photo.bytes),proposals:items.length,batchFailures,structurallySupported:result.eligible,geometryMs:result.elapsedMs});
    // Each attempt is independently checked. Never combine conflicting photo frames.
    if(result.eligible){chosen={directory:work,proposal,geometry};break;}requestWork.setEducationPlan?.({pendingCalls:0,basis:'no_geometrically_supported_review_targets'});if(limitStop==='cloud_budget_reserved_for_education')limitStop=null;else if(limitStop)break;
   }
   if(!chosen)return {attempts,verification:{associations:[]},reason:limitStop||'no_reference_with_supported_geometry',cloud:metrics()};
   emit('educational_review','running',null,{route:'hybrid_pending',model,algorithm:'paired_neutral_views_and_manufacturer_citations'});
   const reviewDir=path.join(work,'review');await prepareReviews([chosen],reviewDir,{documentContext:(ids,mapping,lookup)=>selectDocumentContext(documentIndex,mapping.filter(m=>ids.includes(m.regionId)).map(m=>lookup.get(m.candidateId)).filter(Boolean).map(p=>({name:p.name,marking:p.partMarking,evidence:JSON.stringify(p.evidence)})),12000)});const jobs=read(path.join(reviewDir,'jobs.json')),callDir=path.join(work,'calls');
   for(const [jobIndex,j] of jobs.entries()){requestWork.setEducationPlan?.({pendingCalls:jobs.length-jobIndex,basis:'actual_independent_review_jobs'});try{await requireRoute('education');const r=await infer('education',j.request,j.targetIds,path.join(reviewDir,j.board),j.id);saveJSON(path.join(callDir,j.id+'.json'),r);}catch(error){saveJSON(path.join(callDir,j.id+'.json'),{status:'failed',error:error.message,targetIds:j.targetIds});if(inferenceLimitReached(error))break;}}
   requestWork.setEducationPlan?.({pendingCalls:0,basis:'independent_reviews_finished_surplus_released'});
   emit('educational_review','complete');
   emit('educational_verification','running',null,{route:'local',algorithm:'literal_citation_functional_scope_and_conflict_safe_merge'});
   const output=path.join(work,'verification.json');await subprocess('python',[path.join(ROOT,'experiments/educational-cad/verify.py'),work,chosen.geometry,path.join(reviewDir,'case-0','mapping.json'),callDir,'case-0',output]);
   const verification=read(output);emit('educational_verification','complete',null,{associations:verification.associations?.length||0});
   return {attempts,verification,cloud:metrics()};
  }
 };
}
