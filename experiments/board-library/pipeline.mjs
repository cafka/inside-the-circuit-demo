import {finalizeAppearance,improvementSummary} from './final-appearance.mjs';
import {operationSignal,operationTimeout,throwIfStopped} from './operation-control.mjs';
import crypto from 'node:crypto';
import {serverLog} from '../../src/diagnostics/server.mjs';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {spawn} from 'node:child_process';
import {modelProcessEnvironment} from './model-workspace.mjs';
import {hash,inspectGLB,bindComponents} from './glb.mjs';
import {DIR,ROOT,STORE,profiles,boardDir,saveJSON,readBoard,classifyMaterials,materialPolicy} from './catalog.mjs';
import {acquireEnrichmentSources,enrichCAD,enrichmentPolicy} from './enrichment.mjs';
import {completeDocumentedComponents} from './documented-components.mjs';
import {semanticFallback} from './semantic-fallback.mjs';
import {enrichEducationalCoverage} from './adaptive-education.mjs';
export const PIPELINE_VERSION='board-onboarding/2';
const pythonCapabilities=new Map();
export async function subprocess(command,args,onLine=()=>{},{timeoutMs=180000,onComplete=()=>{}}={}) {
  throwIfStopped();
  if(command==='python'&&String(args[0]).endsWith('.py')&&fs.existsSync(args[0])&&/(?:import|from)[^\n]*\bcv2\b/.test(fs.readFileSync(args[0],'utf8'))){
   const key=(process.env.ITC_PYTHON||'python')+'|'+modelProcessEnvironment().PYTHONPATH;
   if(!pythonCapabilities.has(key))pythonCapabilities.set(key,subprocess('python',['-c','import sys,json,cv2; print(json.dumps({"executable":sys.executable,"cv2Version":cv2.__version__,"cv2File":cv2.__file__}))'],()=>{},{timeoutMs:15000}).then(text=>{serverLog('conversion','python_vision_dependency_ready',JSON.parse(text));return true;}).catch(error=>{pythonCapabilities.delete(key);throw Object.assign(Error('python_opencv_unavailable: '+error.message),{cause:error});}));
   await pythonCapabilities.get(key);
  }
  throwIfStopped();const signal=operationSignal();
  return new Promise((resolve,reject)=>{
    const runtimeCommand=command==='python'&&process.env.ITC_PYTHON?process.env.ITC_PYTHON:command;
    const commandId=crypto.randomUUID();serverLog('conversion','process_started',{commandId,command:runtimeCommand,args});
    const child=spawn(runtimeCommand,args,{cwd:ROOT,env:modelProcessEnvironment(),windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});let output='',err='',stderrTruncated=false,spawned=false,finished=false;const started=performance.now();
    const receipt=(code,error=null,timedOut=false)=>{if(finished)return;finished=true;signal?.removeEventListener('abort',abort);serverLog('conversion','process_finished',{commandId,command:runtimeCommand,args,spawned,exitCode:code,error,timedOut,ms:performance.now()-started});onComplete({command:runtimeCommand,args,spawned,exitCode:code,error,timedOut,ms:performance.now()-started,stdout:output.slice(-16384),stderr:err,stdoutTruncated:output.length>16384,stderrTruncated});};
    let killPromise=Promise.resolve();const killTree=()=>{if(!child.pid)return;if(process.platform==='win32')killPromise=new Promise(resolve=>{const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.on('close',resolve);killer.on('error',()=>{child.kill();resolve();});});else {try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}};
    const abort=()=>killTree();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    child.on('spawn',()=>{spawned=true;});
    let timedOut=false;const timer=setTimeout(()=>{timedOut=true;killTree();},timeoutMs);
    child.stdout.on('data',b=>{serverLog('conversion','process_output',{commandId,stream:'stdout',text:b.toString()});output+=b;for(const l of b.toString().split('\n'))if(l.trim())onLine(l.trim());});child.stderr.on('data',b=>{serverLog('conversion','process_output',{commandId,stream:'stderr',text:b.toString()});stderrTruncated||=err.length+b.length>16384;err=(err+b).slice(-16384);});
    child.on('error',e=>{clearTimeout(timer);receipt(null,e.message);reject(e);});child.on('close',async code=>{clearTimeout(timer);await killPromise;receipt(code,timedOut?'conversion_timeout':null,timedOut);signal?.aborted?reject(signal.reason):timedOut?reject(Error('conversion_timeout')):code===0?resolve(output):reject(Error(`converter_failed_${code}: ${err.slice(-500)}`));});
  });
}
const sourcePolicy=JSON.parse(fs.readFileSync(path.join(DIR,'source-policy.json')));
const allowedHost=h=>sourcePolicy.allowedHosts.includes(h);
export async function download(url,maxBytes=32*1024*1024,redirects=0) {
  throwIfStopped();const u=new URL(url);if(u.protocol!=='https:'||!allowedHost(u.hostname)||u.port||u.username||u.password||redirects>3)throw Error('source_host_not_registered');
  const response=await fetch(u,{redirect:'manual',signal:operationTimeout(30000)});
  if(response.status>=300&&response.status<400)return download(new URL(response.headers.get('location'),u).href,maxBytes,redirects+1);
  if(!response.ok)throw Error(`source_http_${response.status}`);
  if(Number(response.headers.get('content-length'))>maxBytes)throw Error('source_size_limit');
  const chunks=[];let count=0;for await(const b of response.body){count+=b.length;if(count>maxBytes){await response.body.cancel().catch(()=>{});throw Error('source_size_limit');}chunks.push(b);}
  return Buffer.concat(chunks);
}
export async function prepareBoard(profile,{onEvent=()=>{},manualFile=null,semanticFallbackAdapter=null,educationalAdapter=null,workDirectory=null,onModelReady=async()=>{}}={}) {
  const started=performance.now(),d=workDirectory||boardDir(profile.id),timings={},events=[],notes=[];
  fs.mkdirSync(d,{recursive:true});
  const fingerprint=hash(JSON.stringify({profile,version:PIPELINE_VERSION,materialPolicy,enrichment:enrichmentPolicy.version,manualHash:manualFile?hash(manualFile.bytes):null}));
  const emit=(stage,status,detail)=>{const event={stage,status,detail,elapsedMs:performance.now()-started};events.push(event);onEvent(event);};
  if(fs.existsSync(path.join(d,'record.json'))){const saved=readBoard(profile.id);
    if(saved.fingerprint===fingerprint&&fs.existsSync(path.join(d,'model.glb'))&&hash(fs.readFileSync(path.join(d,'model.glb')))===saved.inventory.sourceHash){emit('cache','complete','Modelo y catÃ¡logo existentes verificados; sin descarga, conversiÃ³n ni IA.');return{...saved,cacheHit:true,openPreparationMs:performance.now()-started};}
    throw Error('catalog_version_conflict_import_as_new_id');
  }
  async function stage(name,fn){emit(name,'running',null);const t=performance.now();const result=await fn();timings[name]=performance.now()-t;emit(name,'complete',null);return result;}
  try {
    const identity=await stage('identity',()=>({...profile.identity,basis:manualFile?'user_supplied_manual':'registered_name',probability:null}));
    let source={...profile.source},conversion=null,bytes,sourcePage=null;
    await stage('source',async()=>{
      if(manualFile){source={...source,authority:'manual_unverified',inputSHA256:hash(manualFile.bytes)};fs.writeFileSync(path.join(d,manualFile.kind==='step'?'input.step':'model.glb'),manualFile.bytes);return;}
      if(profile.preparedAsset){const file=path.resolve(ROOT,profile.preparedAsset.path);bytes=fs.readFileSync(file);if(hash(bytes)!==profile.preparedAsset.sha256)throw Error('prepared_asset_hash_mismatch');fs.copyFileSync(file,path.join(d,'model.glb'));source.acquisition='reused_verified_existing_asset';return;}
      const page=await download(source.pageUrl,6*1024*1024);sourcePage=page;const html=page.toString();
      const links=[...html.matchAll(/(?:href|url)\s*[=:]\s*["']([^"']+\.(?:zip|step|stp)(?:\?[^"']*)?)["']/gi)].map(m=>new URL(m[1].replace(/&amp;/g,'&'),source.pageUrl).href);
      // The registered manufacturer/model mapping is reviewed data, not guessed from an archive filename.
      if(!links.includes(source.url)&&!html.includes(new URL(source.url).pathname))throw Error('official_cad_link_no_longer_present');
      source.discovery={pageSHA256:hash(page),cadLinks:[...new Set(links)],selectedUrl:source.url,modelVerification:'reviewed_source_registry',revisionVerified:false};
      const archive=await download(source.url);if(hash(archive)!==source.archiveSHA256)throw Error('official_asset_changed_review_required');
      fs.writeFileSync(path.join(d,'source.zip'),archive);
      await subprocess('python',[path.join(DIR,'extract-step.py'),path.join(d,'source.zip'),source.stepMember,path.join(d,'input.step'),source.stepSHA256]);
      source.acquisition='official_page_link_and_archive_download';
    });
    await stage('conversion',async()=>{
      const input=path.join(d,'input.step');
      if(manualFile?.kind==='glb'||profile.preparedAsset){notes.push('Se reutilizÃ³ GLB: no se ejecutÃ³ conversiÃ³n STEP.');return;}
      await subprocess('python',[path.join(DIR,'convert-step.py'),input,path.join(d,'model.glb'),'--sha256',hash(fs.readFileSync(input))],line=>{try{const v=JSON.parse(line);emit('conversion','progress',v.stage);}catch{}});
      conversion=JSON.parse(fs.readFileSync(path.join(d,'model.conversion.json')));
    });
    const inventory=await stage('inventory',()=>inspectGLB(fs.readFileSync(path.join(d,'model.glb'))));
    if(conversion&&inventory.triangles!==conversion.nativeTriangles)throw Error('export_triangle_loss');
    const reviewed=await stage('documentation',()=>bindComponents(inventory,profile.components||[]));
    const acquired=manualFile?{resources:[],errors:['manual_source_authority_unverified']}:await stage('enrichment_sources',()=>acquireEnrichmentSources(d,profile,{pageBytes:sourcePage}));
    const enriched=await stage('appearance',()=>enrichCAD(d,inventory,acquired.resources,{authority:source.authority,onEvent,baseSource:source,baseProvenance:profile.preparedAsset?.report?JSON.parse(fs.readFileSync(path.resolve(ROOT,profile.preparedAsset.report))):null}));
    const binding=await stage('components',()=>completeDocumentedComponents(inventory,enriched,reviewed));
    const components=binding.components;saveJSON(path.join(d,'binding-audit.json'),binding);
    const materials=profile.preparedAsset?.appearance?[]:classifyMaterials(inventory);
    let record={schema:PIPELINE_VERSION,id:profile.id,identity,source,fingerprint,preparedAt:new Date().toISOString(),profileVersion:profile.profileVersion,
      appearance:profile.preparedAsset?.appearance||'semantic-pbr',inventory,components,materials,conversion,automaticSurfaces:enriched.surfaces,enrichment:{...enriched.audit,acquisition:acquired},
      coverage:{boundComponents:components.filter(c=>c.bindingStatus==='bound').length,documentedComponents:components.filter(c=>c.bindingStatus==='bound'&&c.status==='documented').length,educationalCards:binding.generatedCards,
        meshNodes:inventory.meshes,unassignedMeshNodes:inventory.nodes.filter(n=>n.mesh!==null&&!components.some(c=>c.nodeIndices.includes(n.index))).length,
        materialProvisional:materials.filter(m=>m.status==='provisional').length,materialUnknown:materials.filter(m=>m.status==='unknown').length},
      limitations:[...(profile.limitations||[]),...notes],cloud:{requests:0,costUSD:0},timingsMs:timings,events};
    await stage('store',()=>{fs.writeFileSync(path.join(d,'model.glb.gz'),zlib.gzipSync(fs.readFileSync(path.join(d,'model.glb'))));saveJSON(path.join(d,'record.json'),record);});await onModelReady(record);
    record=await enrichEducationalCoverage(record,{directory:d,adapter:educationalAdapter,onCheckpoint:onModelReady,onEvent:e=>{events.push(e);onEvent(e);}});
    if(semanticFallbackAdapter?.enabled)record=await stage('semantic_fallback',()=>semanticFallback(record,semanticFallbackAdapter));

    finalizeAppearance(record);onEvent({stage:'final_appearance',status:record.finalAppearance?.status||'pending'});
    record.totalMs=performance.now()-started;saveJSON(path.join(d,'record.json'),record);return record;
  }catch(error){saveJSON(path.join(d,'failure.json'),{error:error.message,events,timings,totalMs:performance.now()-started});throw error;}
}
if(process.argv[1]===fileURL()){
  const p=profiles.find(p=>p.id===process.argv[2]);if(!p)throw Error('unknown_profile');
  const r=await prepareBoard(p,{onEvent:e=>console.log(JSON.stringify(e))});console.log(JSON.stringify({id:r.id,cacheHit:!!r.cacheHit,coverage:r.coverage,totalMs:r.totalMs,conversion:r.conversion}));
}
function fileURL(){return path.join(DIR,'pipeline.mjs');}
