import fs from 'node:fs';
import path from 'node:path';
import {DIR,saveJSON} from './catalog.mjs';
import {hash,inspectGLB} from './glb.mjs';
import {subprocess} from './pipeline.mjs';
import {resourceRole,hasPublisherEvidence,mergeResourceEvidence} from './discovery.mjs';
import {recoverTechnicalSources,resolveTechnicalCorrespondence} from './technical-recovery.mjs';
import {readDeliveredECAD} from './ecad-reader-pipeline.mjs';
import {searchPublicWeb} from './web-discovery.mjs';

export const technicalPolicy=JSON.parse(fs.readFileSync(path.join(DIR,'technical-policy.json')));
const read=f=>JSON.parse(fs.readFileSync(f));
const relative=(root,file)=>path.relative(root,file).replaceAll('\\','/');
const threeD=new Set(['iges','gltf','collada','3mf','vrml','stl','obj','ply','fbx','brep','parasolid','solidworks','freecad']);
const electronic=new Set(['ecad','kicad_pcb','gerber']);
const priority=f=>f==='glb'?0:f==='step'?1:threeD.has(f)?2:electronic.has(f)?3:4;
const run=(tool,args,commands)=>subprocess(tool,args,()=>{},{timeoutMs:technicalPolicy.conversionTimeoutMs,onComplete:receipt=>commands?.push(receipt)});
const python=(file,args,client,commands)=>client.withoutDeadline(()=>run('python',[path.join(DIR,file),...args],commands));
const kicad=()=>process.env.ITC_KICAD_CLI||'kicad-cli';

async function componentResources(directory,input,out,document,client,audit,commands){
 const mapping={},evidence={models:[],documentation:[],search:[],errors:[]},seen=new Set();
 for(const model of document.geometry.models){
  if(model.status==='available'||seen.has(model.uri))continue;seen.add(model.uri);
  if(evidence.models.length>=technicalPolicy.maxComponentResourceSearches)break;
  // KiCad's library token is a format-level reference, not a board-specific URL.
  const match=model.uri.match(/^\$\{KICAD\d+_3DMODEL_DIR\}\/([^?#]+\.(?:step|stp|wrl))$/i);
  if(!match||match[1].split('/').some(x=>x==='..'))continue;
  const libraryMember=match[1].replace(/\.wrl$/i,'.step');
  const url=technicalPolicy.componentLibrary.baseURL+libraryMember.split('/').map(encodeURIComponent).join('/');
  try{
   const r=await client.get(url);if(!r.bytes.subarray(0,200).toString().includes('ISO-10303-21'))throw Error('referenced_library_model_not_STEP');
   const target=path.join(out,'models',hash(model.uri)+path.extname(libraryMember));fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(directory,r.file),target);mapping[model.uri]=target;
   evidence.models.push({uri:model.uri,url:r.url,sha256:r.sha256,file:relative(directory,target),license:technicalPolicy.componentLibrary.license,licenseURL:technicalPolicy.componentLibrary.licenseURL,authority:'referenced_footprint_library',physicalVerification:'library_geometry_not_manufacturer_measurement'});
  }catch(e){evidence.models.push({uri:model.uri,url,status:'missing',reason:e.message});}
 }
 // Missing dimensions remain unknown. Search leads are retained for subsequent
 // document/evidence processing; snippets never become height measurements.
 const missing=document.components.filter((c,i)=>!document.geometry.models.some(m=>m.component===i&&m.status==='available')&&!document.geometry.models.some(m=>m.component===i&&mapping[m.uri]));
 const queries=[...new Set(missing.map(c=>c.SOURCELIBREFERENCE).filter(v=>typeof v==='string'&&v.length>=4&&!/^[0-9.]+\s*[uµnpkMΩFHVW%]*$/i.test(v)))].slice(0,Math.max(0,technicalPolicy.maxComponentResourceSearches-evidence.models.length));
 for(const part of queries){try{
  const leads=await searchPublicWeb(part+' package mechanical drawing dimensions',client,evidence,{webResultsPerQuery:3});
  evidence.documentation.push({part,status:'unverified_search_leads',leads});
 }catch(e){evidence.errors.push({part,reason:e.message});}}
 if(Object.keys(mapping).length){const mapFile=path.join(out,'model-map.json');saveJSON(mapFile,mapping);await python('kicad-data.py',[input,out,directory,'--models',mapFile,...(document.imported?['--imported']:[])],client,commands);}
 saveJSON(path.join(out,'component-resources.json'),evidence);audit.componentResources.push(evidence);
 return read(path.join(out,'ecad.json'));
}

export async function prepareTechnicalModel(directory,discovery,assets,client,{onEvent=()=>{}}={}){
 const started=performance.now(),audit={schema:technicalPolicy.version,priority:technicalPolicy.priority,files:[],archives:[],licenses:[],deduplications:[],attempts:[],errors:[],componentResources:[],readers:[],selected:null,sourceGeometryChanged:false};
 audit.tools=fs.existsSync('/opt/itc-cad-tools.json')?read('/opt/itc-cad-tools.json'):{status:'local_tool_versions_not_provisioned'};
 const candidates=[],normalized=[],delivered=new Map(),inspections=new Map(),members=new Map(),eligibleByTier=[[],[],[],[]];let chosen=null;
 const persist=()=>{audit.totalMs=performance.now()-started;saveJSON(path.join(directory,'technical-processing.json'),audit);};
 async function inspect(resources){
  for(const asset of resources.filter(a=>a.status==='downloaded'&&!a.normalizedECAD)){
   try{
    const source=path.join(directory,asset.file);if(hash(fs.readFileSync(source))!==asset.sha256)throw Error('technical_source_hash_mismatch');
    const filename=decodeURIComponent(new URL(asset.url).pathname.split('/').at(-1))||'resource.bin';
    const out=path.join(directory,'technical',asset.sha256.slice(0,24));
    let report=inspections.get(asset.sha256);
    if(!report){await python('inspect-technical.py',[source,filename,out],client);report=read(path.join(out,'inspection.json'));inspections.set(asset.sha256,report);}
    else audit.deduplications.push({kind:'container',sha256:asset.sha256,sourceURL:asset.url,decision:'reuse_inspection_preserve_all_origins_and_licenses'});
    audit.archives.push(...report.archives.map(a=>({...a,sourceURL:asset.url})));audit.licenses.push(...report.licenses.map(l=>({...l,sourceURL:asset.url})));audit.errors.push(...report.errors);
    for(const file of report.files){
     const member=file.name.split('!/').at(-1),specificRole=resourceRole({url:'https://archive.invalid/'+member,kind:asset.kind},discovery.identity);
     const inParts=/\/(parts|components|3dmodels|footprints|packages3d|templates)\//i.test('/'+member);
     // An internal drawing name/revision is not a different commercial product.
     // Verified container scope is inherited; multiple distinct board designs
     // still face the existing ambiguity check after conversion.
     const requested=specificRole==='requested_board'||(asset.role==='requested_board'||asset.productScoped)&&!inParts;
     const archiveLicenses=report.licenses.filter(l=>file.name.startsWith(l.name.slice(0,l.name.lastIndexOf('/')+1))).map(l=>({name:l.name,sha256:l.sha256,sourceURL:asset.url,containerSHA256:asset.sha256,scope:'enclosing_archive_directory',redistributionAuthorized:false}));
     const license=asset.license?.id?asset.license:archiveLicenses.length?{id:null,status:'archive_declaration_requires_review',redistributionAuthorized:false,evidence:archiveLicenses}:asset.license||{status:'undetermined',redistributionAuthorized:false};
     const origin={url:asset.url,requestedUrl:asset.requestedUrl,parent:asset.parent,parentSHA256:asset.parentSHA256,containerSHA256:asset.sha256,member:file.name,correspondence:asset.correspondence,productScoped:!!asset.productScoped,license:asset.license};
     const item={...file,file:relative(directory,path.join(out,file.file)),sourceURL:asset.url,sourceSHA256:asset.sha256,role:inParts?'part_or_template':requested?'requested_board':specificRole,productScoped:!!asset.productScoped,license,archiveLicenses,provenance:{origins:[...(asset.provenance?.origins||[]),origin]},correspondence:{status:requested&&!inParts?'supported':'undetermined',basis:asset.productScoped?'verified_product_container_member':'resource_name',documentary:asset.correspondence,internalDrawingName:member,physicalRevision:discovery.identity?.hardwareRevision??null},decision:'file_found'};
     const prior=members.get(item.sha256);
     if(prior){const merged=mergeResourceEvidence(prior,item);Object.assign(prior,merged,{asset:mergeResourceEvidence(prior.asset,asset)});if(requested&&!inParts)prior.role='requested_board';audit.deduplications.push({kind:'member',sha256:item.sha256,sourceURL:asset.url,name:item.name,decision:'merge_documentary_evidence_and_licenses',retainedRole:prior.role});}
     else{const candidate={...item,asset};members.set(item.sha256,candidate);audit.files.push(candidate);if(priority(item.format)<4&&(item.format!=='gerber'||fs.readFileSync(path.join(directory,item.file),'utf8').includes('TF.FileFunction,Profile')))candidates.push(candidate);}
    }
   }catch(e){audit.errors.push({url:asset.url,reason:e.message});}
  }
  persist();
 }
 const attempted=new Set();
 async function normalizeECAD(c,out,attempt,{dataOnly=false}={}){
  try{
   const result=await readDeliveredECAD(directory,c,{run:(tool,args)=>client.withoutDeadline(()=>run(tool,args,attempt.commands))});delivered.set(c.sha256,result);normalized.push(result.asset);audit.readers.push(result.audit);
   if(dataOnly&&c.format==='gerber')return result.data;
  }catch(error){audit.readers.push({sourceSHA256:c.sha256,status:'partial_or_unsupported',reason:error.message});}
  if(c.format==='gerber')throw Error('manufacturing_layers_have_no_assembly_or_documented_thickness');
  const input=path.join(directory,c.file),native=c.format==='kicad_pcb'?input:path.join(out,'imported.kicad_pcb');
  if(c.format!=='kicad_pcb')await client.withoutDeadline(()=>run(kicad(),['pcb','import','--format','auto','--report-format','json','--report-file',path.join(out,'import-report.json'),'--output',native,input],attempt.commands));
  await python('kicad-data.py',[native,out,directory,...(c.format!=='kicad_pcb'?['--imported']:[])],client,attempt.commands);
  let document=read(path.join(out,'ecad.json'));document.imported=c.format!=='kicad_pcb';
  document=await componentResources(directory,native,out,document,client,audit,attempt.commands);
  const file=path.join(out,'ecad.json');
  const asset={...c.asset,file:relative(directory,file),sha256:hash(fs.readFileSync(file)),kind:'cad',normalizedECAD:true,normalizedFrom:c,role:'requested_board'};
  const partial=normalized.indexOf(delivered.get(c.sha256)?.asset);if(partial>=0)normalized.splice(partial,1);
  normalized.push(asset);
  return document;
 }
 async function convert(c,{dataOnly=false}={}){
  const at=performance.now(),out=path.join(directory,'technical-conversions',c.sha256),output=path.join(out,'model.glb');fs.mkdirSync(out,{recursive:true});
  const attempt={name:c.name,format:c.format,sourceSHA256:c.sha256,status:'running',license:c.license,licenses:c.licenses,provenance:c.provenance,correspondence:c.correspondence,converterExecuted:false,commands:[],operation:dataOnly?'ecad_metadata':'base_model'};audit.attempts.push(attempt);
  try{
   if(c.role!=='requested_board')throw Error('board_correspondence_not_established');
   const input=path.join(directory,c.file);let conversion=null;
   if(c.format==='glb'){attempt.tool='direct_glb';fs.copyFileSync(input,output);}
   else if(['step','iges'].includes(c.format)){
    attempt.tool='OpenCascade_XCAF';attempt.converterExecuted=true;attempt.decision='converter_invoked';await python('convert-step.py',[input,output,'--format',c.format,'--sha256',c.sha256,'--allow-incomplete-preview'],client);conversion=read(path.join(out,'model.conversion.json'));
   }else if(electronic.has(c.format)){
    attempt.tool='KiCad_auto_import_and_native_export';attempt.decision='converter_invoked';const doc=await normalizeECAD(c,out,attempt,{dataOnly});attempt.converterExecuted=attempt.commands.some(c=>c.spawned&&(c.command===kicad()||c.args?.some?.(a=>String(a).endsWith('build-ecad-base.py'))));
    attempt.layerAudit=doc.geometry.exportLayerAudit;
    if(attempt.layerAudit?.blocked)throw Error('unresolved_electrical_layer_assignment');
    attempt.recovered={components:doc.components.length,pads:doc.geometry.pads.length,drillPads:doc.geometry.pads.filter(p=>p.hole>0).length,tracks:doc.geometry.copperPrimitives.length,silkscreen:doc.geometry.texts.length,outlinePrimitives:doc.geometry.outlinePrimitives.length,models:doc.geometry.models.filter(m=>m.status==='available').length,thicknessMm:doc.geometry.thicknessMm,thicknessBasis:doc.geometry.thicknessBasis};
    attempt.nativeDesign=relative(directory,path.join(out,'safe.kicad_pcb'));
    if(dataOnly){attempt.status='normalized';return null;}
    if(!doc.geometry.outlinePrimitives.length)throw Error('no_documented_board_outline');
    // Optional layer export failure must not discard otherwise usable source geometry.
    const args=['pcb','export','glb','--force','--no-extra-pad-thickness','--user-origin','0x0mm','--output',output];
    const layers=['--cut-vias-in-body','--include-tracks','--include-pads','--include-zones','--include-silkscreen','--include-soldermask'];
    try{await client.withoutDeadline(()=>run(kicad(),[...args,...layers,path.join(out,'safe.kicad_pcb')],attempt.commands));attempt.layers='native_top_and_bottom';}
    catch(e){attempt.layerExportFailure=e.message;await client.withoutDeadline(()=>run(kicad(),[...args,path.join(out,'safe.kicad_pcb')],attempt.commands));attempt.layers='not_exported_source_layers_retained';}
    conversion={converter:'KiCad CLI',format:c.format,sourceSHA256:c.sha256,geometryComplete:false,completenessReason:'native_ECAD_export_not_independently_verified_complete_assembly',missingComponentModels:doc.geometry.models.filter(m=>m.status!=='available'),componentsWithoutModel:doc.geometry.components.filter(x=>!doc.geometry.models.some(m=>m.component===x.index&&m.status==='available')).map(x=>x.designator),thicknessBasis:doc.geometry.thicknessBasis,exportLayerAudit:doc.geometry.exportLayerAudit,units:'meters',layers:attempt.layers,derivedFromElectricalDesign:true};
   }else{
    attempt.tool='Assimp';const contractFile=path.join(out,'input-contract.json');await python('technical-geometry.py',['contract',input,contractFile,'--format',c.format,'--workspace',directory],client);attempt.scale=read(contractFile);
    attempt.converterExecuted=true;attempt.decision='converter_invoked';await client.withoutDeadline(()=>run(process.env.ITC_ASSIMP_CLI||'assimp',['export',input,output,'-fglb2','-tri']));
    if(attempt.scale.assimpOutputMetersPerUnit!==1)throw Error('importer_scale_requires_independent_validation');
    conversion={converter:'Assimp',format:c.format,sourceSHA256:c.sha256,geometryComplete:null,scale:attempt.scale};
   }
   const inventory=inspectGLB(fs.readFileSync(output));if(!inventory.meshes||!inventory.triangles)throw Error('empty_model');
   if(conversion?.nativeTriangles&&conversion.nativeTriangles!==inventory.triangles)throw Error('export_triangle_loss');
   const bounds=path.join(out,'geometry-validation.json');await python('technical-geometry.py',['bounds',output,bounds],client,attempt.commands);attempt.geometry=read(bounds);
   attempt.status='eligible';attempt.decision='technical_model_generated';attempt.outputSHA256=inventory.sourceHash;
   return {inventory,conversion,output,source:{...c.asset,file:c.file,kind:c.format,member:c.name,sha256:c.sha256,license:c.license,licenses:c.licenses,archiveLicenses:c.archiveLicenses,provenance:c.provenance,correspondence:c.correspondence},attempt};
  }catch(e){
   const deliveredResult=delivered.get(c.sha256);
   // A partial reader supplements, never displaces, the richer native ECAD
   // normalization when it is available. Keep the subset if the tool fails.
   if(dataOnly&&deliveredResult){attempt.nativeFailure=e.message;attempt.status='normalized_partial';attempt.decision='delivered_metadata_retained';return null;}
   if(!dataOnly&&deliveredResult?.data.geometry.thicknessMm>0){
    try{
     attempt.nativeFailure=e.message;await python('build-ecad-base.py',[path.join(deliveredResult.output,'ecad.json'),out],client,attempt.commands);
     const inventory=inspectGLB(fs.readFileSync(output)),geometryFile=path.join(out,'geometry-validation.json');
     await python('technical-geometry.py',['bounds',output,geometryFile],client,attempt.commands);attempt.geometry=read(geometryFile);
     if(!inventory.meshes||!inventory.triangles)throw Error('empty_ecad_substrate');
     attempt.status='eligible';attempt.tool='delivered_ECAD_outline_existing_OCP_builder';attempt.converterExecuted=true;attempt.outputSHA256=inventory.sourceHash;
     const conversion={converter:attempt.tool,geometryComplete:false,completenessReason:'source_substrate_only_missing_component_volumes',units:'meters',sourceSHA256:c.sha256,thicknessBasis:deliveredResult.data.geometry.thicknessBasis,reader:deliveredResult.audit};
     return {inventory,conversion,output,source:{...c.asset,file:c.file,kind:c.format,sha256:c.sha256,member:c.name,license:c.license,provenance:c.provenance,correspondence:c.correspondence},attempt};
    }catch(fallbackError){attempt.readerFallbackFailure=fallbackError.message;}
   }
   if(electronic.has(c.format))attempt.converterExecuted=attempt.commands.some(c=>c.spawned&&(c.command===kicad()||c.args?.some?.(a=>String(a).endsWith('build-ecad-base.py'))));attempt.status='rejected';attempt.decision=attempt.converterExecuted?'conversion_failed':'rejected_before_conversion';attempt.reason=e.message;return null;}
  finally{if(electronic.has(c.format))attempt.converterExecuted=attempt.commands.some(c=>c.spawned&&(c.command===kicad()||c.args?.some?.(a=>String(a).endsWith('build-ecad-base.py'))));attempt.ms=performance.now()-at;persist();}
 }
 async function select(){
  for(let tier=0;tier<4;tier++){
   const eligible=eligibleByTier[tier];const unique=[...new Map(candidates.filter(c=>priority(c.format)===tier&&!attempted.has(c.sha256)).map(c=>[c.sha256,c])).values()];
   for(const c of unique){attempted.add(c.sha256);onEvent('technical_'+(tier===3?'ecad_import':'conversion'));const result=await convert(c);if(result)eligible.push(result);}
   // Several independent representations are not silently treated as one revision.
   const complete=eligible.filter(x=>x.conversion?.geometryComplete!==false),pool=complete.length?complete:eligible;
   const distinct=[...new Map(pool.map(r=>[r.inventory.sourceHash,r])).values()];
   if(distinct.length===1)return distinct[0];
   if(distinct.length>1){for(const r of distinct){r.attempt.status='ambiguous';r.attempt.reason='multiple_distinct_valid_board_representations';}persist();}
  }
  return null;
 }
 await inspect(assets);
 if(!hasPublisherEvidence(discovery)){audit.errors.push({reason:'publisher_authority_not_correlated'});persist();return {model:null,audit,normalized};}
 chosen=await select();
 const unresolved=candidates.filter(c=>['linked_document','related_variant'].includes(c.role));
 if(!chosen&&unresolved.length){
  audit.correspondenceReview=await client.withoutDeadline(()=>resolveTechnicalCorrespondence(directory,discovery,unresolved,onEvent));
  for(const c of unresolved)if(c.role==='requested_board')attempted.delete(c.sha256);
  persist();chosen=await select();
 }
 if(!chosen&&candidates.length+audit.files.filter(x=>['unknown','7z','rar','dxf','gerber','schematic'].includes(x.format)).length){
  audit.recovery=await client.withoutDeadline(()=>recoverTechnicalSources(directory,discovery,audit,client,technicalPolicy,onEvent));
  for(const a of audit.recovery.assets||[])a.role=resourceRole(a,discovery.identity);
  assets.push(...(audit.recovery.assets||[]));await inspect(audit.recovery.assets||[]);
  // A second, better documented source for identical bytes may establish scope.
  // Only a pre-conversion rejection can be reconsidered; failed conversions are
  // not rerun merely because their provenance gained another URL.
  for(const c of candidates)if(c.role==='requested_board'&&audit.attempts.some(a=>a.sourceSHA256===c.sha256&&a.reason==='board_correspondence_not_established')&&!audit.attempts.some(a=>a.sourceSHA256===c.sha256&&a.converterExecuted))attempted.delete(c.sha256);
  chosen=await select();
 }
 // CAD-first does not mean throwing away an electrical design that can enrich it.
 for(const c of candidates.filter(c=>electronic.has(c.format)&&!attempted.has(c.sha256))){attempted.add(c.sha256);await convert(c,{dataOnly:true});}
 if(chosen){
  fs.copyFileSync(chosen.output,path.join(directory,'model.glb'));
  if(chosen.conversion)saveJSON(path.join(directory,'model.conversion.json'),chosen.conversion);
  audit.selected={decision:'technical_model_selected',sourceSHA256:chosen.source.sha256,sourceURL:chosen.source.url,format:chosen.source.kind,geometry:chosen.attempt.geometry,license:chosen.source.license,licenses:chosen.source.licenses,archiveLicenses:chosen.source.archiveLicenses,provenance:chosen.source.provenance,correspondence:chosen.source.correspondence,revision:discovery.identity?.hardwareRevision??'not_determined'};
  delete chosen.output;delete chosen.attempt;
 }
 audit.normalizedECAD=normalized.map(a=>({file:a.file,sha256:a.sha256,url:a.url}));persist();
 return {model:chosen,audit,normalized};
}
