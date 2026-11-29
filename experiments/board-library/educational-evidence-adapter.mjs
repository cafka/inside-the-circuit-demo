import fs from 'node:fs';import path from 'node:path';import sharp from 'sharp';
import {GLTFLoader} from '../multimodal-cad/dependencies.mjs';
import {selectCandidates} from '../multimodal-cad/prepare.mjs';
import candidatePolicy from '../multimodal-cad/policy.json' with {type:'json'};
import workflowPolicy from '../cad-semantic-fallback/workflow-policy.json' with {type:'json'};
import {nativeOwnership} from '../cad-semantic-fallback/application-adapter.mjs';
import {buildBundle} from '../cad-semantic-fallback/build-bundle.mjs';
import {prepare as prepareReviews} from '../educational-cad/prepare.mjs';
import {subprocess} from './pipeline.mjs';import {ROOT,saveJSON} from './catalog.mjs';
import {hash} from './glb.mjs';import {plain} from './discovery.mjs';
import {acquireEnrichmentSources} from './enrichment.mjs';
import {enrichTechnicalOwners} from './technical-education.mjs';
import policy from './adaptive-education-policy.json' with {type:'json'};
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const safeFile=(d,file)=>{const p=path.resolve(d,file);if(!p.startsWith(path.resolve(d)+path.sep))throw Error('evidence_path_outside_record');return p;};

export function createEducationalEvidenceAdapter({directory,requestWork,consent=false,blockedReason,model,localEnabled=false}){
 const work=path.join(directory,'adaptive-education'),calls=[];
 const metrics=()=>({newRequests:calls.some(c=>c.generationAttempts===null)?null:calls.reduce((s,c)=>s+((c.cloudGenerationAttempts??(c.inferenceSource==='on_device'?0:c.generationAttempts))||0),0),unknownAttempts:calls.filter(c=>c.generationAttempts===null).length,estimatedCostUSD:calls.some(c=>(c.generationAttempts||c.generationAttempts===null)&&c.estimatedCostUSD==null)?null:calls.reduce((s,c)=>s+(c.estimatedCostUSD||0),0),inferenceMs:calls.reduce((s,c)=>s+(c.inferenceMs||0),0),model,route:'Firebase_AI_Logic_hybrid',localRequests:calls.reduce((s,c)=>s+(c.localGenerationAttempts||0),0),inferenceSources:[...new Set(calls.map(c=>c.inferenceSource).filter(Boolean))],countBasis:'SDK_invocations_transport_retries_not_observed'});
 const infer=async(type,request,targets,dir,id)=>{
  const images=request.images.map(i=>{const b=fs.readFileSync(safeFile(dir,i.name));if(hash(b)!==i.sha256)throw Error('evidence_image_changed');return {...i,base64:b.toString('base64')};});
  const saved={type,job:id,board:'case-0',requestSHA256:hash(JSON.stringify(request)),status:'queued',generationAttempts:null,estimatedCostUSD:null};
  const file=path.join(work,'calls',id+'.json');calls.push(saved);saveJSON(file,saved);
  try{Object.assign(saved,await requestWork({type:'infer',kind:type,model,request:{...request,images},targetIds:targets}));}
  catch(e){saved.status='result_unavailable';saved.error=String(e.message);throw e;}
  finally{saveJSON(file,saved);}
  if(saved.status!=='completed'||!['on_device','in_cloud'].includes(saved.inferenceSource)||!Array.isArray(saved.parsed?.items))throw Error(saved.error||'inference_not_completed');
  return saved;
 };
 return {enabled:true,consent,localEnabled,blockedReason,metrics,
  async educateVerified(record,prepared,emit){
   return enrichTechnicalOwners(record,{directory,groups:prepared.groups,emit,infer:async(parts,responseSchema,id)=>{
    const saved={status:'queued',generationAttempts:null,estimatedCostUSD:null};calls.push(saved);
    const file=path.join(work,'calls',id+'.json');saveJSON(file,{...saved,parts});
    try{Object.assign(saved,await requestWork({type:'infer',kind:'technical-education',model,parts,responseSchema:JSON.parse(JSON.stringify(responseSchema)),maxOutputTokens:24576}));}
    finally{saveJSON(file,{...saved,parts});}
    if(saved.status!=='completed'||!['on_device','in_cloud'].includes(saved.inferenceSource))throw Error(saved.error||'inference_not_completed');return saved;
   }});
  },
  async prepare(record){
   fs.mkdirSync(work,{recursive:true});const bytes=fs.readFileSync(path.join(directory,'model.glb'));if(hash(bytes)!==record.inventory.sourceHash)throw Error('native_CAD_changed');
   const scene=(await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'')).scene;
   // glTF coordinates are metres. Existing importer has already normalized CAD units.
   scene.scale.multiplyScalar(1000);scene.updateMatrixWorld(true);
   let selected;try{selected=selectCandidates(scene,candidatePolicy);}catch(error){
    // Missing support geometry blocks new CAD identities, not education of
    // identities whose ECAD/MCAD correspondence was verified previously.
    const blocked={record,inventory:record.inventory,groups:{},bounds:{},geometryBlocked:error.message};saveJSON(path.join(work,'candidate-capability.json'),{status:'blocked',reason:error.message});return blocked;
   }
   selected.candidates.sort((a,b)=>b.footprintRatio-a.footprintRatio);
   const cad={schema:'anonymous-cad-candidates/1',...selected,units:'mm',gltfScale:1000,inputSHA256:hash(bytes),policy:candidatePolicy,historicalTableRead:false};
   const {groups,inventory}=await nativeOwnership(bytes,cad.candidates);saveJSON(path.join(work,'candidates.json'),cad);fs.writeFileSync(path.join(work,'geometry.glb'),bytes);
   return {record,inventory,cad,groups:Object.fromEntries(groups),bounds:Object.fromEntries(cad.candidates.map(c=>[c.id,c.boundsMm]))};
  },
  async evaluate(prepared,emit){
   if(prepared.geometryBlocked)throw Error(prepared.geometryBlocked);
   const record=prepared.record,resources=[...(record.onboarding?.resources||[]),...(record.enrichment?.acquisition?.resources||[])],pages=record.onboarding?.discovery?.pages||[];
   if(!['official','linked_publisher'].includes(record.source.authority))throw Error('manufacturer_authority_unverified');
   emit('evidence_sources','running');
   if(!resources.some(r=>r.kind==='image'&&r.status==='downloaded')||(!pages.length&&!resources.some(r=>['html','documentation','schematic'].includes(r.kind)&&r.status==='downloaded'))){const recovered=await acquireEnrichmentSources(directory,record);resources.push(...recovered.resources);saveJSON(path.join(work,'additional-sources.json'),recovered);}
   const documents=[],photos=[],seen=new Set();let characters=0;
   for(const a of [...pages.map(p=>({...p,kind:'html',status:'downloaded'})),...resources.filter(r=>r.status==='downloaded'&&!['related_variant','part_or_template'].includes(r.role))]){
    if(seen.has(a.sha256))continue;seen.add(a.sha256);const f=safeFile(directory,a.file),bytes=fs.readFileSync(f);if(hash(bytes)!==a.sha256)throw Error('manufacturer_source_changed');
    if(a.kind==='image'){
     try{const m=await sharp(bytes).metadata();if(!['png','jpeg','webp'].includes(m.format)||Math.min(m.width,m.height)<200)continue;photos.push({asset:a,bytes:await sharp(bytes).rotate().png().toBuffer(),pixels:m.width*m.height});}catch{}
    }else if(bytes.subarray(0,5).toString()==='%PDF-'||a.kind==='html'){
     let lines;
     if(a.kind==='html')lines=plain(bytes.toString()).split(/\n|(?<=[.!?])\s+/).map(text=>({text}));
     else{const dest=path.join(work,'document-'+documents.length+'.json');await subprocess('python',[path.join(ROOT,'experiments/multimodal-cad/documents.py'),f,a.url,dest]);lines=read(dest).documents[0].lines;}
     const id='D'+(documents.length+1);lines=lines.filter(l=>{if(characters+l.text.length>policy.maximumDocumentCharacters)return false;characters+=l.text.length;return true;}).map((l,i)=>({...l,id:id+'-L'+(i+1)}));
     if(lines.length)documents.push({id,url:a.url,sha256:a.sha256,lines});
    }
   }
   if(!photos.length||!documents.length)throw Error(!photos.length?'official_reference_photo_missing':'manufacturer_document_text_missing');
   saveJSON(path.join(work,'documents.json'),{documents});photos.sort((a,b)=>b.pixels-a.pixels);emit('evidence_sources','complete',null,{photos:photos.length,documents:documents.length});
   emit('cad_views','running',null,{route:'local',algorithm:'native_CAD_visibility_and_ID_render'});
   const render=await requestWork({type:'render',inventory:prepared.cad,glb:fs.readFileSync(path.join(work,'geometry.glb')).toString('base64')});
   if(render.status!=='completed'||render.metadata?.inputSHA256!==prepared.inventory.sourceHash)throw Error(render.error||'render_failed');
   const names=['front','back','oblique'].flatMap(s=>['cad','ids','labelled'].map(k=>s+'-'+k+'.png'));
   for(const n of names){if(typeof render.files?.[n]!=='string')throw Error('missing_render_artifact');fs.writeFileSync(path.join(work,n),Buffer.from(render.files[n],'base64'));}
   saveJSON(path.join(work,'render.json'),render.metadata);emit('cad_views','complete');
   const attempts=[];let chosen=null;
   for(const [index,photo] of photos.slice(0,policy.maximumReferencePhotos).entries()){
    fs.writeFileSync(path.join(work,'reference.png'),photo.bytes);const request=buildBundle(work),items=[],responses=[];
    emit('component_proposals','running',null,{route:'hybrid_pending',model,reference:index+1,algorithm:'Firebase_AI_Logic_multimodal'});
    const ids=request.inventory.candidates.map(c=>c.id);
    for(let at=0;at<ids.length;at+=workflowPolicy.targetObjectsPerResponse){const targetIds=ids.slice(at,at+workflowPolicy.targetObjectsPerResponse),subset={...request,documents:request.documents.map(d=>({...d,text:d.lines.map(l=>l.id+' '+l.text).join('\n')})),targetIds,prompt:request.prompt+'\nReturn ONLY these candidate IDs: '+targetIds.join(', ')};
     const call=await infer('associate',subset,targetIds,work,'photo-'+index+'-associate-'+at);responses.push(call);items.push(...call.parsed.items.filter(i=>targetIds.includes(i.candidateId)));
    }
    const proposal=path.join(work,'proposal-'+index+'.json');saveJSON(proposal,{status:'completed',parsed:{boardRelation:responses.every(r=>r.parsed.boardRelation==='consistent')?'consistent':'uncertain',items}});
    emit('component_geometry','running',null,{route:'local',algorithm:'global_neighbors_held_objects_leave_one_out'});
    const geometry=path.join(work,'geometry-'+index+'.json');await subprocess('python',[path.join(ROOT,'experiments/educational-cad/geometry.py'),work,proposal,geometry],()=>{},{timeoutMs:360000});
    const result=read(geometry);attempts.push({sourceURL:photo.asset.url,sourceSHA256:photo.asset.sha256,decodedSHA256:hash(photo.bytes),proposals:items.length,structurallySupported:result.eligible,geometryMs:result.elapsedMs});
    // Each attempt is independently checked. Never combine conflicting photo frames.
    if(result.eligible){chosen={directory:work,proposal,geometry};break;}
   }
   if(!chosen)return {attempts,verification:{associations:[]},reason:'no_reference_with_supported_geometry',cloud:metrics()};
   emit('educational_review','running',null,{route:'hybrid_pending',model,algorithm:'paired_neutral_views_and_manufacturer_citations'});
   const reviewDir=path.join(work,'review');await prepareReviews([chosen],reviewDir);const jobs=read(path.join(reviewDir,'jobs.json')),callDir=path.join(work,'calls');
   for(const j of jobs){const r=await infer('education',j.request,j.targetIds,path.join(reviewDir,j.board),j.id);saveJSON(path.join(callDir,j.id+'.json'),r);}
   emit('educational_verification','running',null,{route:'local',algorithm:'literal_citation_functional_scope_and_conflict_safe_merge'});
   const output=path.join(work,'verification.json');await subprocess('python',[path.join(ROOT,'experiments/educational-cad/verify.py'),work,chosen.geometry,path.join(reviewDir,'case-0','mapping.json'),callDir,'case-0',output]);
   return {attempts,verification:read(output),cloud:metrics()};
  }
 };
}
