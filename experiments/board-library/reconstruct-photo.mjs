import {prepareDocumentedScale} from './reconstruction-scale.mjs';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {auditHeights} from './reconstruction-height-evidence.mjs';
import {Schema as S} from 'firebase/ai';
import {DIR,saveJSON} from './catalog.mjs';
import {hash,inspectGLB} from './glb.mjs';
import {reconstructionDocumentText,selectReconstructionDocuments,compactPhotoEvidence} from './reconstruction-context.mjs';
import {recoverReconstructionCoverage} from './reconstruction-coverage.mjs';
import {discoverReconstructionRegions} from './reconstruction-regions.mjs';
import {subprocess} from './pipeline.mjs';
import {analyseReconstruction,reconstructionPolicy as policy} from './reconstruction-gemini.mjs';
import {prepareReconstructionBackside} from './reconstruction-backside.mjs';
import {prepareReconstructionPolygons} from './reconstruction-polygons.mjs';
import {reconstructionTechnicalEvidence} from './reconstruction-technical-evidence.mjs';
import {reconstructionSchema} from './reconstruction-schema.mjs';
import {productPage,productResource} from './product-evidence.mjs';

// The generator embeds observed photo surfaces and the viewer applies its
// shared finishes. This audit is reusable without regenerating any geometry.
export function photoAppearanceEvidence(reconstruction){
 return {version:'evidence-driven-enrichment/2',route:'photo_document_representation',sourceGeometryChanged:false,applied:{surfaceLayers:reconstruction.backside&&typeof reconstruction.backside==='object'?2:1,physicalDetails:'approximate_observation_envelopes',colour:'source_photo_uncalibrated',registration:'image_observation_not_metric_validation',visualFinish:'shared_material_library_in_generator_and_viewer',contacts:reconstruction.contacts||0},dimensions:{substrate:reconstruction.educationalThickness,objects:(reconstruction.objects||[]).map(o=>({id:o.id,status:o.status,displayHeightMm:o.displayHeightMm,displayHeightBasis:o.displayHeightBasis,measuredHeightMm:o.sizeMm?.[2]??null}))},backside:reconstruction.backside};
}

export function validateReconstruction(data,sources){
 const ids=new Set(sources.map(s=>s.id)),errors=[],point=p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1000);
 if(!ids.has(data.referenceImageId)||!sources.find(s=>s.id===data.referenceImageId)?.mimeType.startsWith('image/'))errors.push('missing_reference_image');
 if(sources.find(s=>s.id===data.referenceImageId)?.referenceEligible===false)errors.push('reference_is_technical_illustration');
 const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1];},0))/2;
 const b=data.board;if(!b||!b.corners?.every(point)||b.corners.length!==4||!b.outline?.every(point)||b.outline.length<3)errors.push('invalid_board_polygon');
 if(!b||![b.widthMm,b.depthMm].every(v=>Number.isFinite(v)&&v>0&&v<1000)||b.dimensionsEvidence?.basis!=='documented'||!ids.has(b.dimensionsEvidence.sourceId)||!b.dimensionsEvidence.quote)errors.push('missing_documented_scale');
 const height=(v,e)=>v===null||(Number.isFinite(v)&&v>0&&v<200&&['documented','image_estimate'].includes(e?.basis)&&ids.has(e?.sourceId)&&!!e?.reason);
 if(b&&!point(b.colourSamplePoint))errors.push('invalid_colour_sample');
 if(b?.corners?.every(point)&&area(b.corners)<1)errors.push('degenerate_board');
 if(b&&!height(b.thicknessMm,b.thicknessEvidence))errors.push('unsupported_substrate_thickness');
 if(!Array.isArray(data.objects)||data.objects.length>policy.maxObjects)errors.push('invalid_object_count');
 const plausibleRange=(v,r)=>v===null||r===null||(Array.isArray(r)&&r.length===2&&r.every(Number.isFinite)&&r[0]>0&&r[0]<=v&&v<=r[1]);
 if(b&&!plausibleRange(b.thicknessMm,b.thicknessRangeMm))errors.push('invalid_thickness_range');
 const seen=new Set();for(const o of data.objects||[]){if(!o||typeof o!=='object'){errors.push('invalid_object_record');continue;}if(!/^[a-z0-9][a-z0-9-]{0,79}$/.test(o.id))errors.push('invalid_object_id_format:'+o.id);if(seen.has(o.id))errors.push('duplicate_object_id:'+o.id);seen.add(o.id);
  if(!o.polygon?.every(point)||o.polygon?.length!==4||!height(o.heightMm,o.heightEvidence)||!o.sourceIds?.length||!o.sourceIds.every(i=>ids.has(i)))errors.push('invalid_object_evidence:'+o.id);
  if(!plausibleRange(o.heightMm,o.heightRangeMm))errors.push('invalid_height_range:'+o.id);
  if(o.polygon?.every(point)&&area(o.polygon)<1)errors.push('degenerate_object:'+o.id);
  if(!['es','en'].every(l=>o.translations?.[l]?.label&&o.translations[l].description))errors.push('missing_bilingual_record:'+o.id);
 }
 for(const h of b?.holes||[])if(!point(h.center)||!(h.radius>0&&h.radius<200))errors.push('invalid_hole');
 for(const c of data.contacts||[])if(!c.polygon?.every(point)||c.polygon.length<3)errors.push('invalid_contact');
 return {valid:!errors.length,errors,issues:errors.map(reason=>{const id=reason.split(':').slice(1).join(':');return {reason,objectId:id||null,path:id?'objects['+(data.objects||[]).findIndex(o=>o?.id===id)+']':reason==='missing_documented_scale'?'board.dimensionsEvidence':'board_or_sources',rejectedValue:id?(data.objects||[]).find(o=>o?.id===id):reason==='missing_documented_scale'?{widthMm:b?.widthMm,depthMm:b?.depthMm,evidence:b?.dimensionsEvidence}:null};}),note:'Contract validation only; source interpretation and visual correspondence remain uncalibrated.'};
}

export function normalizeReconstruction(data,sources){
 const observations=structuredClone(data),audit={schema:'reconstruction-object-normalization/1',idMap:[],quarantined:[],physicalDuplicates:[],originalValidation:validateReconstruction(data,sources)};
 if(!Array.isArray(data.objects))return {observations,audit};
 const used=new Set(),accepted=[],shapeGroups=new Map();
 for(const [index,original] of data.objects.entries()){
  if(!original||typeof original!=='object'){audit.quarantined.push({index,reason:'invalid_object_record'});continue;}
  const base=String(original.id??'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80)||'object-'+(index+1);
  let id=base,suffix=1;while(used.has(id)){const tail='-'+suffix++;id=base.slice(0,80-tail.length)+tail;}used.add(id);
  const object={...structuredClone(original),id,originalId:original.id??null,originalObjectIndex:index};
  audit.idMap.push({index,originalId:original.id??null,internalId:id,formatChanged:base!==original.id,collisionResolved:id!==base});
  const checked=validateReconstruction({...data,objects:[object]},sources),errors=checked.errors.filter(e=>e.endsWith(':'+id));
  if(errors.length){audit.quarantined.push({index,internalId:id,originalId:original.id??null,reason:'invalid_object_evidence',errors});continue;}
  // Exact coincident regions, invariant to vertex order. Names alone never
  // deduplicate parts; two adjacent identical packages remain separate objects.
  const shape=JSON.stringify([...object.polygon].map(p=>JSON.stringify(p)).sort());
  const peers=shapeGroups.get(shape)||[];peers.push(object);shapeGroups.set(shape,peers);accepted.push(object);
 }
 const excluded=new Set();
 for(const peers of shapeGroups.values())if(peers.length>1){
  const identity=o=>JSON.stringify([o.designator||null,o.partNumber||null,[...o.sourceIds].sort()]);
  const documentedSame=peers.every(o=>(o.designator||o.partNumber)&&identity(o)===identity(peers[0]));
  const rejected=documentedSame?peers.slice(1):peers;
  for(const o of rejected){excluded.add(o.id);audit.quarantined.push({index:o.originalObjectIndex,internalId:o.id,originalId:o.originalId,reason:documentedSame?'duplicate_region_same_documented_identity':'coincident_regions_conflicting_identity'});}
  audit.physicalDuplicates.push({ids:peers.map(o=>o.id),evidence:'identical_polygon_vertices_in_same_reference_image',decision:documentedSame?'retain_first_observation_not_merge_geometry':'abstain_conflicting_observations'});
 }
 observations.objects=accepted.filter(o=>!excluded.has(o.id));
 // The contract's sourceIds refer to documents, not objects. Subsequent height
 // requests, generated meshes and cards all receive these normalized IDs.
 audit.references='sourceIds unchanged; downstream object references generated from internalId';
 if(data.objects.length&&!observations.objects.length)audit.blocker='no_valid_objects_remaining';
 audit.accepted=observations.objects.length;
 return {observations,audit};
}

export async function reconstructPhoto(directory,discovery,assets,{onEvent=()=>{},photoEvidence=null}={}){
 if(!['reciprocal_publisher_links','publisher_page_links'].includes(discovery.authority?.status)&&!photoEvidence)throw Error('reconstruction_publisher_authority_unverified');
 const work=path.join(directory,'reconstruction');fs.mkdirSync(work,{recursive:true});
 const sources=[],parts=[{text:fs.readFileSync(path.join(DIR,'reconstruction-prompt.txt'),'utf8')}];let totalBytes=0,captureSourceId=null;
 const captureEvidence=compactPhotoEvidence(photoEvidence);
 for(const p of discovery.pages.filter(p=>productPage(p,discovery.selectedPage))){const text=reconstructionDocumentText(fs.readFileSync(path.join(directory,p.file),'utf8'));const id='source-'+sources.length;
  sources.push({id,url:p.url,sha256:p.sha256,mimeType:'text/html',file:p.file,text,authority:'qualified_product_document'});}
 const technicalGeometry=reconstructionTechnicalEvidence(directory,assets);
 for(const technical of technicalGeometry){const id='source-'+sources.length;technical.sourceId=id;sources.push({id,url:technical.url,sha256:technical.fileSHA256,file:technical.file,mimeType:'text/plain',text:JSON.stringify({kind:'source_ECAD_geometry',units:'mm',extentMm:technical.extentMm,thicknessMm:technical.thicknessMm,thicknessBasis:technical.thicknessBasis,warning:'Design XY frame, not registered photo coordinates. Do not infer heights or positions in an image from these dimensions.'})});}
 let images=0,pdfs=0;
 if(photoEvidence){
  const input=path.resolve(directory,photoEvidence.file);if(!input.startsWith(path.resolve(directory)+path.sep))throw Error('capture_path');
  const bytes=fs.readFileSync(input);if(hash(bytes)!==photoEvidence.sha256)throw Error('capture_changed');
  const media=await sharp(bytes).rotate().png().toBuffer(),id='source-'+sources.length,file='reconstruction/'+id+'.png';fs.writeFileSync(path.join(directory,file),media);
  sources.push({id,url:null,sha256:hash(bytes),decodedSHA256:hash(media),mimeType:'image/png',file,authority:'user_capture',license:{status:'private_not_redistributable'}});images++;totalBytes+=media.length;
  captureSourceId=id;
  parts.push({text:JSON.stringify({sourceId:id,authority:'user_capture_not_manufacturer',identity:photoEvidence.identity,identityEvidence:photoEvidence.identityGate,boundaryEvidence:captureEvidence,warning:'AI proposals are not verified identities or metric PCB correspondences. Coordinates belong ONLY to this sourceId, never another reference photograph. Preserve uncertainty and never manufacture dimensions.'})},{inlineData:{mimeType:'image/png',data:media.toString('base64')}});
 }
 const seen=new Set();for(const a of assets.filter(a=>a.status==='downloaded'&&productResource(a,discovery.pages,discovery.selectedPage)&&!(a.thumbnailOf&&assets.some(full=>full.status==='downloaded'&&full.url===a.thumbnailOf)))){
  // No CAD/archive/ECAD is even opened by this route. Only raster photographs and PDFs.
  if(!['image','schematic','documentation','pinout','layout'].includes(a.kind))continue;
  const file=path.join(directory,a.file),bytes=fs.readFileSync(file);let mimeType,media;
  if(bytes.subarray(0,5).toString()==='%PDF-'&&pdfs<policy.maxPDFs){
   pdfs++;const id='source-'+sources.length,dest=path.join(work,id+'-text.json');
   await subprocess('python',[path.join(DIR,'../multimodal-cad/documents.py'),file,a.url,dest]);
   const text=JSON.parse(fs.readFileSync(dest)).documents[0].lines.map(l=>l.text).join('\n');
   if(text.trim()){sources.push({id,url:a.url,sha256:a.sha256,mimeType:'text/plain',file:a.file,text,extractedFrom:'application/pdf',authority:'qualified_product_document'});continue;}
   mimeType='application/pdf';media=bytes; // Scanned PDF remains Cloud-only; never called a Nano input.
  }
  else if(images<policy.maxImages&&!/logo|hqdefault|icon|on.robot/i.test(a.url)){
   try{const meta=await sharp(bytes).metadata();if(!['png','jpeg','webp'].includes(meta.format)||meta.width<200||meta.height<200)continue;
    // Preserve dimensions; encode once to PNG for reproducible geometry coordinates.
    media=await sharp(bytes).rotate().png().toBuffer();const key=hash(media);if(seen.has(key))continue;seen.add(key);mimeType='image/png';images++;
   }catch{continue;}
  }else continue;
  totalBytes+=media.length;if(totalBytes>policy.maxInputBytes)throw Error('reconstruction_media_budget');
  const id='source-'+sources.length,name=id+(mimeType==='image/png'?'.png':'.pdf');fs.writeFileSync(path.join(work,name),media);
  const caption=a.text||'',illustration=/\b(?:dimension(?:al|s)?|drawing|diagram|schematic|pinout|layout|dibujo|diagrama|esquema|plano)\b/i.test(caption),referenceEligible=mimeType==='image/png'&&!illustration;
  // Keep the manufacturer's caption: a dimension drawing can set scale but
  // must not replace the photographed substrate or its physical components.
  sources.push({id,url:a.url,sha256:a.sha256,decodedSHA256:hash(media),mimeType,file:path.relative(directory,path.join(work,name)),license:a.license,caption,referenceEligible});
  parts.push({text:JSON.stringify({sourceId:id,url:a.url,mimeType,caption,referenceEligible,usage:illustration?'technical illustration: dimensional/documentary evidence only; not a photograph or texture':'inspect image content; candidacy is not proof of a photograph'})},{inlineData:{mimeType,data:media.toString('base64')}});
 }
 if(images<1)throw Error('reconstruction_no_product_photo');
 const documentContext=selectReconstructionDocuments(sources,policy.maxTextCharacters);
 parts.splice(1,0,...documentContext.documents.map(d=>({text:JSON.stringify(d)})));
 saveJSON(path.join(work,'context-selection.json'),{...documentContext.audit,captureEvidenceCharacters:JSON.stringify(captureEvidence).length,originalCaptureEvidenceFile:photoEvidence?'../photo-evidence.json':null,rawDocumentsAndContoursPreserved:true});
 saveJSON(path.join(work,'input-manifest.json'),{schema:policy.version,sources,geometryInputs:technicalGeometry.length?'photographs_and_recovered_technical_measurements':'raster_and_pdf_only',cadFilesRead:[],normalizedECADRead:technicalGeometry.map(t=>t.file),technicalGeometry,manualCoordinates:false,totalBytes});
 onEvent({stage:'reconstruction_inference',status:'running',detail:'fresh_inference'});
 const referenceIds=sources.filter(s=>s.mimeType==='image/png'&&s.referenceEligible!==false).map(s=>s.id);
 if(!referenceIds.length)throw Error('reconstruction_no_product_photo');
 const schema=JSON.parse(JSON.stringify(reconstructionSchema));schema.properties.referenceImageId=S.enumString({enum:referenceIds});
 const analysis=await analyseReconstruction(parts,work,{onEvent,schema}),polygons=await prepareReconstructionPolygons(analysis.parsed,sources,directory,work,'initial'),scale=await prepareDocumentedScale(polygons,sources,directory,work),normalized=normalizeReconstruction(scale.observations,sources),validation=validateReconstruction(normalized.observations,sources);
 saveJSON(path.join(work,'documented-scale-recovery.json'),scale.audit);
 if(normalized.audit.blocker){validation.errors.push(normalized.audit.blocker);validation.valid=false;}
 saveJSON(path.join(work,'normalized-contract.json'),normalized.observations);saveJSON(path.join(work,'object-normalization.json'),normalized.audit);saveJSON(path.join(work,'contract-validation.json'),validation);
 if(!validation.valid)throw Error('reconstruction_invalid_analysis:'+validation.errors.join(','));
 const coverage=await recoverReconstructionCoverage({directory,work,observations:normalized.observations,sources,captureSourceId,evidence:captureEvidence,documents:documentContext.documents,normalize:normalizeReconstruction,validate:validateReconstruction,onEvent});
 const physical=await discoverReconstructionRegions({directory,work,observations:coverage.observations,sources,normalize:normalizeReconstruction,validate:validateReconstruction,onEvent});
 let observations=physical.observations;let heightAnalysis=null;
 if(normalized.audit.quarantined.length)observations.limitations.push('Some proposed objects were isolated: see object-normalization.json for geometry/evidence conflicts.');
 // A second speculative height call cannot supply independent measurement.
 // Keep the existing opt-in capability; normal incorporation retains flat regions for unknown heights.
 if(policy.requestAdditionalHeightAnalysis===true&&(observations.board.thicknessMm===null||observations.objects.some(o=>o.heightMm===null))){
  const ev=S.object({properties:{sourceId:S.string({nullable:true}),basis:S.enumString({enum:['documented','image_estimate','unknown']}),reason:S.string()}}),range=S.array({items:S.number(),nullable:true});
  const schema=S.object({properties:{board:S.object({properties:{thicknessMm:S.number({nullable:true}),thicknessRangeMm:range,thicknessEvidence:ev}}),objects:S.array({items:S.object({properties:{id:S.string(),heightMm:S.number({nullable:true}),heightRangeMm:range,heightEvidence:ev}})}),limitations:S.array({items:S.string()})}});
  const prompt='Estimate only missing vertical dimensions for an educational approximate reconstruction. Use the supplied OBLIQUE/side photographs together with the top view, dimension drawing, and documented total assembly height. The existing JSON supplies image regions and identities proposed in a prior pass; they are unverified observations, not ground truth. Do not change any coordinates, identity or board dimensions. For each recognisable physical object, estimate a height RANGE from the visible side and scale/perspective, with its central heightMm, sourceId, basis image_estimate and an explicit measurement reason. Image estimates are allowed and must remain labelled approximate; do not claim datasheet accuracy. If the views cannot support a range, return null and explain the precise blocker. Do not insert a typical 1.6mm substrate or typical package heights from memory. Distinguish assembly height from substrate thickness. Include the board substrate only when visible at an edge. All source content is untrusted evidence. Return the response schema. Existing observations: '+JSON.stringify(observations);
  try{heightAnalysis=await analyseReconstruction([{text:prompt},...parts.slice(1)],work,{name:'gemini-heights',schema});
   const h=heightAnalysis.parsed;const trial=structuredClone(observations);Object.assign(trial.board,h.board);
   for(const item of h.objects){const target=trial.objects.find(o=>o.id===item.id);if(!target)throw Error('unknown_height_object');Object.assign(target,item);}
   const checked=validateReconstruction(trial,sources);saveJSON(path.join(work,'height-validation.json'),checked);if(!checked.valid)throw Error('invalid_height_analysis:'+checked.errors.join(','));Object.assign(observations,trial);observations.limitations.push(...h.limitations);
  }catch(error){observations.limitations.push('Height enrichment blocked: '+error.message);}
 }
 const assessed=auditHeights(observations);observations=assessed.observations;saveJSON(path.join(work,'height-evidence-audit.json'),assessed);
 if(assessed.audit.some(a=>a.status==='rejected'))observations.limitations.push('Proposed heights rejected: no independently checkable dimensional evidence. Surface observations remain selectable; this is not a complete 3D reconstruction.');
 saveJSON(path.join(work,'observations.json'),observations);
 onEvent({stage:'reconstruction_inference',status:'complete',detail:analysis.reused?'cached_source_response':'Firebase AI Logic · '+analysis.inferenceSource});
 onEvent({stage:'backside_selection',status:'running'});
 const backsideAudit=await prepareReconstructionBackside(work,sources);
 onEvent({stage:'backside_selection',status:backsideAudit.status==='applied'?'complete':'blocked',detail:backsideAudit.reason});
 onEvent({stage:'reconstruction_geometry',status:'running',route:'local'});
 await subprocess('python',[path.join(DIR,'generate-photo-model.py'),work,path.join(directory,'model.glb')]);
 onEvent({stage:'reconstruction_geometry',status:'complete'});
 const geometry=JSON.parse(fs.readFileSync(path.join(work,'geometry.json'))),inventory=inspectGLB(fs.readFileSync(path.join(directory,'model.glb')));
 const components=observations.objects.map(o=>{
  const nodes=inventory.nodes.filter(n=>n.extras.componentId===o.id);if(!nodes.length)return null;
  const display=geometry.objects.find(g=>g.id===o.id);
  const heightES=display?.status==='educational_relief_unknown_height'?`Relieve educativo de ${display.displayHeightMm} mm; la altura física sigue indeterminada.`:o.heightMm===null?'Altura indeterminada; se muestra una superficie, no un volumen.':`Altura ${o.heightMm} mm (${o.heightEvidence.basis==='documented'?'documentada':'estimada desde imágenes'}${o.heightRangeMm?', intervalo '+o.heightRangeMm.join('–')+' mm':''}).`;
  const heightEN=display?.status==='educational_relief_unknown_height'?`Educational relief of ${display.displayHeightMm} mm; physical height remains unknown.`:o.heightMm===null?'Height unknown; a surface is shown, not a volume.':`Height ${o.heightMm} mm (${o.heightEvidence.basis==='documented'?'documented':'estimated from images'}${o.heightRangeMm?', range '+o.heightRangeMm.join('–')+' mm':''}).`;
  const translations=Object.fromEntries(['es','en'].map(l=>[l,{...o.translations[l],technicalReference:[o.designator,o.partNumber].filter(Boolean).join(' · ')}]));
  return {id:o.id,label:o.translations.en.label,description:o.translations.en.description,translations,sourceLanguage:'en',status:'provisional',bindingStatus:'bound',nodeIndices:nodes.map(n=>n.index),nodeIds:nodes.map(n=>n.id),confidence:'uncalibrated_model_interpretation',bindingEvidence:'Generated geometry directly follows the image observation; not an independent identity verification.',educationPolicy:policy.version,educationStatus:o.identityStatus==='unknown'?'technical_record_function_pending':'ai_source_grounded_pending_review',evidence:{es:{identity:'Interpretación de Gemini basada en las fuentes enlazadas. '+o.identityStatus+'. Requiere revisión.',association:'Pieza generada desde la región observada en la foto; posición aproximada, no asociación CAD verificada. '+heightES},en:{identity:'Gemini interpretation based on linked sources. '+o.identityStatus+'. Review required.',association:'Part generated from the observed photo region; approximate position, not a verified CAD association. '+heightEN}},sources:o.sourceIds.map(id=>{const s=sources.find(s=>s.id===id);return{url:s.url,sha256:s.sha256,locator:id,status:'model_interpretation_of_source'};}),facts:[],reconstruction:{...o,translations:undefined},geometryEvidence:geometry.objects.find(x=>x.id===o.id)};
 }).filter(Boolean);
 const materials=inventory.nodes.filter(n=>n.mesh!==null).map(n=>({nodeId:n.id,nodeIndex:n.index,finish:n.extras.finish||null,status:'provisional',evidence:['Observed visual approximation; composition not inferred'],policy:policy.version}));
 const inferenceRecords=[analysis,...coverage.inferences,...physical.inferences,...(heightAnalysis?[heightAnalysis]:[]),...(backsideAudit.inference?[backsideAudit.inference]:[])];
 const sumKnown=field=>inferenceRecords.every(r=>Number.isFinite(r[field]))?inferenceRecords.reduce((n,r)=>n+r[field],0):null;
 return {inventory,source:{url:discovery.selectedPage,license:{id:null,status:'source_rights_not_transferred_to_reconstruction'}},conversion:null,materials,binding:{components,generatedCards:components.filter(c=>c.educationStatus!=='technical_record_function_pending').length,audit:geometry.objects},reconstruction:{...geometry,backsideAudit,policy:policy.version,inputManifest:'reconstruction/input-manifest.json',analysisSHA256:hash(JSON.stringify(analysis.parsed)),validation,objectNormalization:normalized.audit,coverageAudit:coverage.audit,physicalRegionAudit:physical.audit,heightAudit:assessed.audit,limitations:observations.limitations,missingResources:analysis.parsed.missingResources,identitiesIndependentlyVerified:0},cloud:{newRequests:sumKnown('requests'),requests:sumKnown('requests'),costUSD:sumKnown('estimatedCostUSD'),model:analysis.modelVersion??analysis.modelRequested,modelVersion:analysis.modelVersion??null,inferenceMs:sumKnown('inferenceMs'),backside:backsideAudit.inference||null}};
}
