import {finalizeAppearance,improvementSummary} from './final-appearance.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {DIR,STORE,boardDir,readBoardDir,readBoard,saveJSON} from './catalog.mjs';
import {hash,inspectGLB} from './glb.mjs';
import {enrichCAD,acquireEnrichmentSources} from './enrichment.mjs';
import {completeDocumentedComponents} from './documented-components.mjs';
import {enrichEducationalCoverage} from './adaptive-education.mjs';
import {prepareReconstructionBackside} from './reconstruction-backside.mjs';
import {subprocess} from './pipeline.mjs';
import {photoAppearanceEvidence} from './reconstruct-photo.mjs';
import {createModelWorkspace} from './model-workspace.mjs';

export function updateStages(value=['appearance','components','education']){
 if(!Array.isArray(value)||!value.length||value.some(s=>!['appearance','components','education'].includes(s)))throw Error('invalid_update_stages');
 return [...new Set(value)];
}

// Source directories and earlier versions are never edited or deleted.
// Updates use the existing enrichers. Publication is an atomic pointer switch.
export async function updateSavedBoard(id,{adapterFactory,onEvent=()=>{},stages}={}){
 const requested=updateStages(stages),wants=s=>requested.includes(s),reconciled=new Set();
 const started=performance.now();
 const source=readBoardDir(id),base=readBoard(id),version=crypto.randomUUID(),destination=path.join(boardDir(id),'versions',version);
 if(base.modelAvailable===false)throw Error('resume_documentation_by_name');
 const ignored=new Set(['versions','active-version.json']);
 const files=[];
 function walk(d,relative=''){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(!relative&&ignored.has(e.name))continue;const r=path.join(relative,e.name),p=path.join(d,e.name);if(e.isSymbolicLink())throw Error('catalogue_symlink_not_supported');if(e.isDirectory())walk(p,r);else if(e.isFile())files.push({relative:r,bytes:fs.statSync(p).size});}}
 walk(source);fs.mkdirSync(boardDir(id),{recursive:true});
 const required=files.reduce((n,f)=>n+f.bytes,0)+64*1024*1024,disk=fs.statfsSync(STORE),available=disk.bavail*disk.bsize;
 if(available<required)throw Error('insufficient_disk_space_additional_bytes:'+Math.ceil(required-available));
 const workspace=createModelWorkspace(destination),directory=workspace.directory;
 try{return await workspace.run(async()=>{
 onEvent({stage:'version_snapshot',status:'running'});
 for(const f of files){const out=path.join(directory,f.relative);fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(path.join(source,f.relative),out,fs.constants.COPYFILE_FICLONE);}
 let record=structuredClone(base);record.catalogueMaterialized=true;
 const previous=fs.existsSync(path.join(boardDir(id),'active-version.json'))?JSON.parse(fs.readFileSync(path.join(boardDir(id),'active-version.json'))).version:null;
 record.update={version,previousVersion:previous,createdUTC:new Date().toISOString(),status:'running',sourceModelSHA256:base.inventory.sourceHash,stages:requested,limitations:[]};
 saveJSON(path.join(directory,'record.json'),record);onEvent({stage:'version_snapshot',status:'complete'});
 try{
  if(record.reconstruction&&wants('appearance')){
   const work=path.join(directory,'reconstruction'),manifest=path.join(work,'input-manifest.json');
   if(fs.existsSync(manifest)&&fs.existsSync(path.join(work,'observations.json'))){
    onEvent({stage:'backside_selection',status:'running'});
    const audit=await prepareReconstructionBackside(work,JSON.parse(fs.readFileSync(manifest)).sources);
    if(audit.status==='applied'){
     const candidate=path.join(directory,'updated-model.glb');
     await subprocess('python',[path.join(DIR,'generate-photo-model.py'),work,candidate]);
     const inventory=inspectGLB(fs.readFileSync(candidate));
     // A new rear texture must not reassign any previously selectable object.
     const same=[...(record.components||[]),...(record.review?.components||[])].every(c=>(c.nodeIds||[]).every(n=>{const old=base.inventory.nodes.find(v=>v.id===n),now=inventory.nodes.find(v=>v.id===n);return old&&now&&old.index===now.index&&JSON.stringify(old.path)===JSON.stringify(now.path)&&old.extras?.componentId===now.extras?.componentId;}));
     if(!same)throw Error('updated_geometry_binding_changed');
     fs.copyFileSync(candidate,path.join(directory,'model.glb'));record.inventory=inventory;
     record.reconstruction={...record.reconstruction,backside:audit.registration,backsideAudit:audit};
    }else record.update.limitations.push(audit.reason||'backside_pending');
    onEvent({stage:'backside_selection',status:audit.status==='applied'?'complete':'pending',detail:audit.reason});
   }else record.update.limitations.push('original_reconstruction_sources_unavailable');
   record.enrichment={...record.enrichment,...photoAppearanceEvidence(record.reconstruction)};
  }else if(!record.reconstruction&&record.modelAvailable!==false&&(wants('appearance')||wants('components'))){
   let resources=record.onboarding?.resources||record.enrichment?.acquisition?.resources||[];
   if(!resources.length){onEvent({stage:'enrichment_sources',status:'running'});const acquired=await acquireEnrichmentSources(directory,record);resources=acquired.resources;record.enrichment={...record.enrichment,acquisition:acquired};}
   onEvent({stage:'appearance',status:'running'});
   const extra=await enrichCAD(directory,record.inventory,resources,{authority:record.source.authority,baseSource:record.source,onEvent});
   // No failed optional enhancement may erase an existing layer or appearance.
   if(extra.surfaces&&wants('appearance')){
    const old=record.automaticSurfaces,oldFiles=old?.files||[],added=(extra.surfaces.files||[]).filter(f=>!oldFiles.some(o=>o.file===f.file));
    record.automaticSurfaces=old?{...extra.surfaces,...old,files:[...oldFiles,...added],presentationGeometry:old.presentationGeometry||extra.surfaces.presentationGeometry}:extra.surfaces;
    if(extra.surfaces.registration?.status==='verified')record.automaticSurfaces.registration=extra.surfaces.registration;
    for(const f of oldFiles){const src=path.join(source,'surfaces',f.file);if(fs.existsSync(src))fs.copyFileSync(src,path.join(directory,'surfaces',f.file));}
    if(old?.presentationGeometry?.file){const f=old.presentationGeometry.file;fs.copyFileSync(path.join(source,'surfaces',f),path.join(directory,'surfaces',f));}
   }
   for(const f of [...(base.automaticSurfaces?.files||[]),base.automaticSurfaces?.presentationGeometry].filter(f=>f?.file)){fs.mkdirSync(path.join(directory,'surfaces'),{recursive:true});fs.copyFileSync(path.join(source,'surfaces',f.file),path.join(directory,'surfaces',f.file));}
   if(wants('components')){
    const failedSources=extra.audit.errors.filter(e=>/converter_failed|source_hash_mismatch|ENOENT|FileNotFoundError/i.test(e.reason||''));
    if(failedSources.length&&extra.surfaces?.registration?.status!=='verified'){
     // An unreadable original design must not downgrade a registered catalogue
     // to a second list of unbound document identities.
     record.update.componentCompletion={route:'pending_source_recovery',preserved:record.components.length,added:0,reconciled:[],errors:failedSources};
     record.update.limitations.push('component_sources_unavailable_existing_associations_preserved');
    }else{
    if(extra.surfaces?.registration?.status==='verified')record.automaticSurfaces={...record.automaticSurfaces,registration:extra.surfaces.registration};
    const reviewNodes=new Set((record.review?.components||[]).flatMap(c=>c.nodeIds||[]));
    const bindings=completeDocumentedComponents(record.inventory,extra,record.components);
    record.components=bindings.components.filter(c=>base.components.some(o=>o.id===c.id)||!(c.nodeIds||[]).some(n=>reviewNodes.has(n)));
    for(const row of bindings.completion.reconciled)reconciled.add(row.id);
    record.update.componentCompletion=bindings.completion;
    }
   }
   record.update.enrichment=extra.audit;
   onEvent({stage:'appearance',status:'complete'});
  }
  if(wants('education'))record=await enrichEducationalCoverage(record,{directory,adapter:adapterFactory?.(directory),onEvent,allowEducation:wants('education'),allowAssociations:wants('components')});
  if(base.components.some(c=>{const v=record.components.find(v=>v.id===c.id);return !v||(!reconciled.has(c.id)&&(JSON.stringify(c.nodeIds)!==JSON.stringify(v.nodeIds)||JSON.stringify(c.translations)!==JSON.stringify(v.translations)));}))throw Error('saved_association_changed');
  if(JSON.stringify(base.materials)!==JSON.stringify(record.materials))throw Error('saved_material_changed');
  const bytes=fs.readFileSync(path.join(directory,'model.glb'));
  if(!record.reconstruction&&hash(bytes)!==base.inventory.sourceHash)throw Error('saved_CAD_changed');
  fs.writeFileSync(path.join(directory,'model.glb.gz'),zlib.gzipSync(bytes));
  if(wants('appearance'))finalizeAppearance(record);
  record.update.improvements=improvementSummary(base,record);
  record.update.status='available';record.update.finishedUTC=new Date().toISOString();record.update.totalMs=performance.now()-started;
  record.coverage={...record.coverage,boundComponents:record.components.filter(c=>c.nodeIds?.length).length};
  saveJSON(path.join(directory,'record.json'),record);
  await workspace.checkpoint();
  saveJSON(path.join(boardDir(id),'active-version.json'),{version});
  onEvent({stage:'store',status:'complete'});return record;
 }catch(e){record.update.status='failed';record.update.reason=e.message;saveJSON(path.join(directory,'update-failure.json'),record.update);await workspace.checkpoint();throw e;}
 });}finally{await workspace.close();}
}

export function restorePreviousBoard(id){
 const current=readBoard(id);if(!current.update?.version)throw Error('no_previous_version');
 const pointer=path.join(boardDir(id),'active-version.json');
 // null means the immutable base. Retain the pointer history as evidence.
 saveJSON(path.join(boardDir(id),'restore-'+crypto.randomUUID()+'.json'),{from:current.update.version,to:current.update.previousVersion,at:new Date().toISOString()});
 saveJSON(pointer,{version:current.update.previousVersion});return {restored:true};
}
