import {withOperation,throwIfStopped,cancelledError} from './operation-control.mjs';
import {compatibleSavedIdentity} from './catalog-reuse.mjs';
import {noInferenceRoutes} from './inference-routes.mjs';
import {exportDiagnosticOffThread} from './diagnostic-export.mjs';
import {requestLogging,serverLog,serverContext,setServerDiagnosticSink} from '../../src/diagnostics/server.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {publicRuntimeConfig} from './runtime-config.mjs';
import {serverOrigins} from './server-origin.mjs';
import {DIR,ROOT,STORE,SEED_STORE,profiles,safeId,boardDir,readBoardDir,saveJSON,readBoard,listBoards,identifyName,saveReview} from './catalog.mjs';
import {createEducationalEvidenceAdapter} from './educational-evidence-adapter.mjs';
import {withBrowserInference} from './inference-context.mjs';
import {updateSavedBoard,restorePreviousBoard,updateStages} from './saved-update.mjs';
import {evidenceQueue} from './evidence-queue.mjs';
import {canResearchPhoto,identityResearchName} from './identity-research.mjs';
import {storeCapture,readCapture} from './capture-store.mjs';
import {mergeUsage,recordAttempt,summarizeUsage} from './inference-usage.mjs';
import {persistedWork} from './inference-cache.mjs';
import {diagnosticStore} from './diagnostic-store.mjs';
import {auditSanitize} from '../../src/diagnostics/audit-sanitize.mjs';
import {observeSavedJSON} from './catalog.mjs';
import {catalogPersistence} from './catalog-persistence.mjs';
import {catalogDeletion,deletionRecord} from './catalog-deletion.mjs';
import {authorizeModelDeletion} from './admin-auth.mjs';
import {verifyLocalAppCheck} from './local-app-check.mjs';
import {createModelWorkspace,checkpointModelWorkspaces,catalogArtifactPath} from './model-workspace.mjs';
const evidenceWork=evidenceQueue();
import {prepareBoard} from './pipeline.mjs';
import {normalizeName} from './discovery.mjs';
import {onboardName,nameID} from './onboard-name.mjs';
import {applyLibraryPatch} from './library-patch.mjs';
import {verifyPhotoProposals} from './photo-verification-server.mjs';
const surfaceRegistry=JSON.parse(fs.readFileSync(path.join(DIR,'surface-markings.json'))),surfaceFiles=new Set(surfaceRegistry.assets.flatMap(a=>a.layers.map(l=>l.file)));
const geometryRegistry=JSON.parse(fs.readFileSync(path.join(DIR,'presentation-geometry.json'))),geometryFiles=new Set(geometryRegistry.assets.map(a=>a.file));
const port=Number(process.env.PORT||4188),origin=`http://127.0.0.1:${port}`,jobs=new Map();let active=null;
const access=serverOrigins(port,process.env.ITC_TRUSTED_PROXY_ORIGIN||'');
const libraryLock=JSON.parse(fs.readFileSync(path.join(ROOT,'config/library-lock.json')));
const libraryRoot=path.join(ROOT,'.local/library',libraryLock.commit);
const libraryConfig=JSON.parse(fs.readFileSync(path.join(ROOT,'config/library.json')));
const libraryPatch=libraryConfig.localPatch?JSON.parse(fs.readFileSync(path.join(ROOT,libraryConfig.localPatch))):null;
if(libraryPatch&&libraryPatch.baseCommit!==libraryLock.commit)throw Error('library_patch_revision_mismatch');
const cameraProfiles=JSON.parse(fs.readFileSync(path.join(DIR,'camera-profiles.json'))),cameraAssets=Object.assign({},...cameraProfiles.profiles.map(p=>p.assets));
const fixtureManifest=JSON.parse(fs.readFileSync(path.join(ROOT,'experiments/fixtures-manifest.json')));
const persistence=catalogPersistence(STORE);await persistence.init();
const diagnostics=diagnosticStore(STORE);
setServerDiagnosticSink(entry=>{if(!String(entry.details?.path||'').startsWith('/api/diagnostics/'))diagnostics.log(entry);});
observeSavedJSON((file,data)=>{
 const relative=path.relative(STORE,catalogArtifactPath(file)).split(path.sep).join('/'),context=serverContext();
 if(relative.startsWith('../')||relative.startsWith('_diagnostics/'))return;
 void diagnostics.artifact(data.run?.operationId||data.operationId||context.operationId,relative,data,{requestId:context.requestId||null}).catch(()=>{});
});
process.once('SIGTERM',()=>{void diagnostics.flush().catch(()=>{});});
const runningJobs=new Map(),jobControllers=new Map();
const jobsDir=path.join(STORE,'_jobs');fs.mkdirSync(jobsDir,{recursive:true});
for(const f of fs.readdirSync(jobsDir).filter(f=>f.endsWith('.json'))){try{const j=JSON.parse(fs.readFileSync(path.join(jobsDir,f)));if(['running','cancelling'].includes(j.status)){const cancelled=j.cancelRequested===true||fs.existsSync(path.join(jobsDir,'.cancel-'+j.id));j.status=cancelled?'cancelled':'interrupted';j.error=cancelled?'operation_cancelled':'server_restarted';j.endedAt=new Date().toISOString();j.recovery={automaticRelaunch:false,temporaryWorkspaceRetained:j.execution?.temporaryWorkspace||null};j.completion={...j.completion,processing:j.status};if(j.modelReady)j.modelReady.educationPending=false;saveJSON(path.join(jobsDir,f),j);await persistence.checkpointFile(path.join(jobsDir,f));}jobs.set(j.id,j);}catch(error){serverLog('persistence','invalid_legacy_job',{error},'ERROR');}}
const deletions=catalogDeletion({persistence,jobs,archive:job=>diagnostics.captureJob(job,persistence,{strict:true}),quiesce:async id=>{
 for(const job of jobs.values())if(job.boardId===id&&job.status==='running'){job.deletionRequested=true;evidenceWork.cancel(job.id);}
 // Finish file writers before removing their output. Other boards' work is not
 // cancelled; a new incorporation waits while the explicit purge is active.
 await Promise.all([...runningJobs.values()]);await persistence.flush();
}});
await deletions.resume();
const json=(res,code,value)=>{if(code>=400)serverLog('http','request_rejected',{status:code,reason:value?.error},code>=500?'ERROR':'WARNING');res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
async function body(req){const chunks=[];let size=0;for await(const b of req){size+=b.length;if(size>110*1024*1024)throw Error('upload_size_limit');chunks.push(b);}return JSON.parse(Buffer.concat(chunks).toString());}
function operationConsent(data){
 if(data.educationConsent!==true)return false;
 if(data.consent?.granted!==true||data.consent.operationId!==serverContext().operationId)throw Error('operation_cloud_consent_required');
 return true;
}
function launch(profile,options={}){
  if(deletions.busy()||deletions.blocks(profile.id))throw Error('model_deletion_pending');
  if(active)throw Error('another_import_running');if(!safeId(profile.id))throw Error('invalid_board_id');
  const previousVersion=options.regenerate?readBoard(profile.id):null;
  const previousPointer=options.regenerate&&fs.existsSync(path.join(boardDir(profile.id),'active-version.json'))?JSON.parse(fs.readFileSync(path.join(boardDir(profile.id),'active-version.json'))).version:null;
  const job={id:crypto.randomUUID(),operationId:serverContext().operationId||crypto.randomUUID(),boardId:profile.id,flow:options.discoverName?'name':'profile',status:'running',events:[],startedAt:new Date().toISOString(),request:{name:options.discoverName||null,profileId:options.discoverName?null:profile.id,update:!!options.update,regenerate:!!options.regenerate,captureId:options.capture?.id||null}};
  const catalogDirectory=options.update?boardDir(profile.id):path.join(boardDir(profile.id),'versions',job.id);
  if(!options.update&&fs.existsSync(catalogDirectory)&&fs.readdirSync(catalogDirectory).length)throw Error('new_onboarding_requires_empty_workspace');
  const controller=new AbortController();jobControllers.set(job.id,controller);
  const workspace=options.update?null:createModelWorkspace(catalogDirectory),workDirectory=workspace?.directory||catalogDirectory;
  job.execution={mode:options.update?'explicit_update':'fresh',priorResultsReused:!!options.update,cacheHit:false,workDirectory:path.relative(STORE,catalogDirectory),temporaryWorkspace:workspace?.directory||null};
  job.consent={operationId:job.operationId,granted:options.educationConsent===true,recordedUTC:new Date().toISOString()};
  const calls={};mergeUsage(calls,options.capture?.observation?.inferenceUsage);
  job.inferenceUsage=summarizeUsage(calls,job.operationId);
  const jobStarted=performance.now(),photoElapsedMs=options.capture&&Number.isFinite(options.photoElapsedMs)&&options.photoElapsedMs>=0?options.photoElapsedMs:0;
  job.photoElapsedMs=photoElapsedMs;
  jobs.set(job.id,job);active=job.id;serverLog('preparation','job_started',{jobId:job.id,boardId:job.boardId,flow:job.flow});
  const jobFile=path.join(jobsDir,job.id+'.json');let checkpointTimer=null,persistChain=Promise.resolve();
  const storageFailure=error=>{job.persistence={status:'error',error:auditSanitize(error)};serverLog('persistence','job_checkpoint_pending',{jobId:job.id,error},'ERROR');};
  const persist=(reason,data=job)=>{const next=persistChain.catch(()=>{}).then(async()=>{if(job.deletionRequested)return;saveJSON(jobFile,data);await checkpointModelWorkspaces(boardDir(profile.id));await persistence.checkpoint(profile.id,reason);await persistence.checkpoint(persistence.relative(jobFile),reason);job.persistence={status:'persisted',location:persistence.status().mode};try{await diagnostics.artifact(job.operationId,'job.json',data);await diagnostics.flush();job.diagnostics={status:'persisted',...diagnostics.status()};}catch(error){job.diagnostics={status:'error',error:auditSanitize(error),...diagnostics.status()};}});persistChain=next;return next;};
  // Heartbeats and progress remain exclusively in memory. Coalesce completed
  // stage boundaries; a final awaited checkpoint is required before completion.
  const emit=e=>{throwIfStopped();serverLog(e.stage||'preparation','stage_progress',{jobId:job.id,status:e.status,reason:e.reason,durationMs:e.durationMs});job.events.push({...e,timestamp:new Date().toISOString()});if(['complete','completed','partial','blocked','pending','preserved'].includes(e.status)){clearTimeout(checkpointTimer);checkpointTimer=setTimeout(()=>{checkpointTimer=null;persist('completed_stage:'+e.stage).catch(storageFailure);},1500);checkpointTimer.unref();}};
  const routeStates=new Map();let cloudRoute=null,educationPlan={pendingCalls:0,basis:'no_pending_educational_work'};
  const persistedRequest=persistedWork(workDirectory,(payload,onResult)=>{throwIfStopped();if(job.deletionRequested)throw Error('model_deleted');void diagnostics.artifact(job.operationId,'requests/'+crypto.randomUUID()+'.json',payload).catch(()=>{});return evidenceWork.request(job.id,{...payload,educationPlan,operationId:job.operationId,cloudConsent:job.consent.granted&&publicRuntime.cloudEnabled},{onResult:async result=>{if(result.routeState){routeStates.set(payload.kind,result.routeState);if(result.routeState.cloud?.code!=='cloud_budget_reserved_for_education')cloudRoute=result.routeState.cloud;job.inferenceRoutes={tasks:Object.fromEntries(routeStates),cloud:cloudRoute};}mergeUsage(calls,job.inferenceUsage);mergeUsage(calls,result.inferenceUsage);job.inferenceUsage=summarizeUsage(calls,job.operationId);await onResult(result);}});},{persist:async file=>persistence.checkpointFile(await checkpointModelWorkspaces(boardDir(profile.id),file))});
  const availability=async kind=>{throwIfStopped();
   if(!routeStates.has(kind)){const result=await evidenceWork.request(job.id,{type:'availability',kind,educationPlan,operationId:job.operationId,cloudConsent:job.consent.granted&&publicRuntime.cloudEnabled});if(result.routeState){routeStates.set(kind,result.routeState);if(result.routeState.cloud?.code!=='cloud_budget_reserved_for_education')cloudRoute=result.routeState.cloud;}}
   const state=routeStates.get(kind);return state?{...state,cloud:cloudRoute?.available===false?cloudRoute:state.cloud}:null;
  };
  const requestWork=async payload=>{throwIfStopped();if(payload.type==='infer'){const state=await availability(payload.kind);if(noInferenceRoutes(state)){job.requestsAvoided=(job.requestsAvoided||0)+1;return {status:'blocked',routeState:state,errorCode:state.cloud.code||'no_compatible_inference_route',error:state.cloud.code||'no_compatible_inference_route',generationAttempts:0,requestsAvoided:1};}}return persistedRequest(payload);};
  requestWork.availability=availability;
  requestWork.checkpointFile=async file=>{throwIfStopped();return persistence.checkpointFile(await checkpointModelWorkspaces(boardDir(profile.id),file));};
  requestWork.setEducationPlan=plan=>{const next={pendingCalls:Math.max(0,Math.ceil(Number(plan.pendingCalls)||0)),basis:plan.basis};if(JSON.stringify(next)!==JSON.stringify(educationPlan)){educationPlan=next;job.educationPlan=next;for(const [kind,state] of routeStates)if(state.cloud?.available!==false||state.cloud?.code==='cloud_budget_reserved_for_education')routeStates.delete(kind);}};
  const publishModel=async record=>{throwIfStopped();
   if(options.update||job.deletionRequested||record.modelAvailable===false||!fs.existsSync(path.join(workDirectory,'model.glb')))return;
   try{
    const ready={...record,id:profile.id,run:{id:job.id,operationId:job.operationId,...job.execution,consent:job.consent},completion:{processing:'enriching',persistence:'persisted'}};
    if(options.regenerate)ready.update={version:job.id,previousVersion:previousPointer,status:'available',regenerated:true};
    saveJSON(path.join(workDirectory,'record.json'),ready);await workspace?.checkpoint();await persistence.checkpoint(profile.id,'model_ready_artifacts');
    saveJSON(path.join(boardDir(profile.id),'active-version.json'),{version:job.id});await persistence.checkpointFile(path.join(boardDir(profile.id),'active-version.json'));
    job.timeUntilModelAvailableMs??=photoElapsedMs+performance.now()-jobStarted;job.modelReady={persisted:true,boardId:profile.id,version:job.id,updatedUTC:new Date().toISOString(),educationPending:true};job.modelAvailable=true;saveJSON(jobFile,job);
    serverLog('persistence','model_available_during_enrichment',{jobId:job.id,boardId:profile.id});
   }catch(error){job.modelReadyError=auditSanitize(error);storageFailure(error);}
  };
  const adapterFactory=directory=>createEducationalEvidenceAdapter({directory,requestWork,localEnabled:true,consent:options.educationConsent===true&&publicRuntime.educationalEnrichment.enabled,blockedReason:publicRuntime.educationalEnrichment.enabled?'consent_required':'educational_cloud_not_configured',model:publicRuntime.educationalEnrichment.model});
  const work=(async()=>{
   let outcome='complete';
   try{
    if(options.update)await persistence.ensure(profile.id);
    saveJSON(jobFile,job);await persistence.checkpoint(persistence.relative(jobFile),'job_started');
    const educationalAdapter=adapterFactory(workDirectory);
    const execute=()=>withOperation(controller.signal,()=>withBrowserInference({requestWork,enabled:true,consent:options.educationConsent===true,model:publicRuntime.reconstruction.model,onEvent:emit,getUsage:()=>job.inferenceUsage},()=>
     options.update?updateSavedBoard(profile.id,{adapterFactory,onEvent:emit,stages:options.stages}):options.discoverName?onboardName(options.discoverName,{educationalAdapter,capture:options.capture,onEvent:emit,workDirectory,runId:job.id,onModelReady:publishModel}):prepareBoard(profile,{...options,educationalAdapter,onEvent:emit,workDirectory,onModelReady:publishModel})));
    const result=await (workspace?workspace.run(execute):execute());
    if(controller.signal.aborted)throw cancelledError();
    if(!options.update&&result.cacheHit)throw Error('fresh_operation_returned_prior_result');
    job.requestReuse=persistedRequest.metrics();result.inferenceUsage={...job.inferenceUsage,requestReuse:job.requestReuse,requestsAvoided:job.requestsAvoided||0,timeUntilModelAvailableMs:job.timeUntilModelAvailableMs,totalOperationMs:photoElapsedMs+performance.now()-jobStarted,timingBoundary:'processing_complete_before_final_storage_checkpoint',preparationMs:result.totalMs,photoElapsedMs,stageTimesMs:result.timingsMs,photoTimingsMs:options.capture?.observation?.timingsMs||null};
    result.cloud={...result.cloud,requests:result.inferenceUsage.cloudCalls,costUSD:result.inferenceUsage.estimatedCostUSD,inferenceMs:result.inferenceUsage.calls.filter(c=>c.source==='in_cloud').reduce((n,c)=>n+(c.inferenceMs||0),0),scope:'current_operation'};
    if(options.regenerate){result.id=profile.id;result.update={version:job.id,previousVersion:previousPointer,status:result.modelAvailable!==false?'available':'failed',regenerated:true};job.regeneration={requested:true,generatedModelAvailable:result.modelAvailable!==false,previousModelRetained:result.modelAvailable===false&&previousVersion.modelAvailable!==false};}
    if(!options.update&&!job.deletionRequested){result.run={id:job.id,operationId:job.operationId,...job.execution,consent:job.consent};saveJSON(path.join(workDirectory,'record.json'),result);await workspace?.checkpoint();if(!options.regenerate||result.modelAvailable!==false)saveJSON(path.join(boardDir(profile.id),'active-version.json'),{version:job.id});}
    if(job.modelReady)job.modelReady.educationPending=false;Object.assign(job,{boardId:result.id,improvements:result.update?.improvements,preparationStatus:result.preparationStatus||'ready',onboardingOutcome:result.completion?.onboarding,modelAvailable:result.modelAvailable!==false,onboardingStages:result.onboarding?.stages,cacheHit:!!result.cacheHit,totalMs:options.update?result.update?.totalMs:result.cacheHit?result.openPreparationMs:result.totalMs});
    if(!job.modelAvailable&&['failed','blocked'].includes(job.onboardingOutcome)){
     outcome=job.onboardingOutcome;
     const root=result.onboarding?.stages?.find(s=>s.error||s.status==='failed')||result.onboarding?.stages?.find(s=>s.status==='blocked');
     job.error=root?.reason||job.onboardingOutcome;job.errorDetails=root?.error||{stage:root?.name,reason:root?.reason};
    }
   }catch(error){serverLog('preparation','job_failed',{jobId:job.id,error},'ERROR');outcome=controller.signal.aborted?'cancelled':'failed';job.error=error.message;job.errorDetails=auditSanitize(error);}
   finally{
    clearTimeout(checkpointTimer);if(job.modelReady)job.modelReady.educationPending=false;job.educationPlan={pendingCalls:0,basis:'operation_terminal_surplus_released'};job.totalProcessingMs=photoElapsedMs+performance.now()-jobStarted;job.endedAt=new Date().toISOString();job.completion={processing:outcome==='cancelled'?'cancelled':'finished',onboarding:outcome==='cancelled'?'partial':outcome==='failed'?'failed':job.onboardingOutcome|| (job.modelAvailable?job.preparationStatus==='ready'?'successful':'partial':job.preparationStatus==='documentation_only'?'documentation_only':'failed'),persistence:'pending'};
    try{await persist('job_'+outcome,{...job,status:outcome,completion:{...job.completion,persistence:'persisted'},persistence:{status:'persisted'}});job.status=outcome;job.completion.persistence='persisted';}
    catch(error){job.status='failed';job.completion.persistence='error';job.persistenceError=auditSanitize(error);job.error??='catalog_checkpoint_pending';storageFailure(error);try{saveJSON(jobFile,job);}catch(localError){serverLog('persistence','job_local_write_failed',{error:localError},'ERROR');}}
    finally{if(workspace&&(job.deletionRequested||job.completion.persistence==='persisted'))try{await workspace.close();}catch(error){serverLog('persistence','workspace_cleanup_failed',{error},'WARNING');}serverLog('preparation','job_finished',{jobId:job.id,status:job.status,modelAvailable:job.modelAvailable,totalMs:job.totalMs});active=null;void diagnostics.artifact(job.operationId,'job.json',job).then(()=>diagnostics.flush()).catch(()=>{});}
   }
  })().catch(error=>{job.status='failed';job.error=error.message;active=null;serverLog('preparation','job_failure',{jobId:job.id,error},'ERROR');});
  runningJobs.set(job.id,work);void work.finally(()=>(runningJobs.delete(job.id),jobControllers.delete(job.id)));
  return job;
}
const runtime=process.env.ITC_RUNTIME_CONFIG?JSON.parse(fs.readFileSync(process.env.ITC_RUNTIME_CONFIG)):{};
const privateTesting=process.env.ITC_PRIVATE_TESTING==='1';
if(privateTesting&&process.env.ITC_TRUSTED_PROXY_ORIGIN&&!(process.env.ITC_AUTHENTICATED_PREVIEW==='1'&&/^https:\/\/\d+-cs-[a-z0-9.-]+\.cloudshell\.dev$/.test(process.env.ITC_TRUSTED_PROXY_ORIGIN)))throw Error('private_testing_requires_authenticated_preview');
if(privateTesting&&!process.env.ITC_BOARD_STORE)throw Error('isolated_catalogue_required');
const configuredRuntime={...runtime};
for(const [field,env] of [['maxCloudCallsPerSession','ITC_MAX_CLOUD_CALLS_PER_SESSION'],['maxCloudCallsPerOnboarding','ITC_MAX_CLOUD_CALLS_PER_ONBOARDING']])if(process.env[env]!==undefined){const value=Number(process.env[env]);if(!Number.isInteger(value)||value<0)throw Error('invalid_cloud_call_limit');configuredRuntime[field]=value;}
const publicRuntime=publicRuntimeConfig(configuredRuntime,{privateTesting});
const privatePhotoTest=!!process.env.ITC_TEST_PHOTO&&(!process.env.ITC_TRUSTED_PROXY_ORIGIN||(process.env.ITC_AUTHENTICATED_PREVIEW==='1'&&/^https:\/\/\d+-cs-[a-z0-9.-]+\.cloudshell\.dev$/.test(process.env.ITC_TRUSTED_PROXY_ORIGIN)));
const server=http.createServer((req,res)=>requestLogging(req,res,async()=>{
  try{
    if(!access.acceptsHost(req.headers.host))return json(res,403,{error:'invalid_host'});
    const url=new URL(req.url,origin),parts=url.pathname.split('/').filter(Boolean);
    if(req.method==='POST'){
      if(req.headers['x-itc-local']!=='1'||!access.acceptsOrigin(req.headers.origin))return json(res,403,{error:'same_origin_required'});
      await verifyLocalAppCheck(req);
      const b=await body(req);
      if(url.pathname==='/api/diagnostics/events'){
       const op=serverContext().operationId;const result=await diagnostics.appendBrowser(op,b.records);return json(res,200,{persisted:true,operationId:op,location:result.location,ids:b.records.map(r=>r.id)});
      }
      if(url.pathname==='/api/diagnostics/export'){
       await authorizeModelDeletion(req);
       const op=b.operationId;for(const job of jobs.values())if(job.operationId===op)await diagnostics.captureJob(job,persistence);
       await diagnostics.flush().catch(()=>{});const bytes=await exportDiagnosticOffThread(STORE,op,b.browserEvidence);res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="inside-the-circuit-diagnostic.zip"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(bytes);return;
      }
      if(url.pathname==='/api/admin/session'){const actor=await authorizeModelDeletion(req);return json(res,200,{canDelete:true,email:actor.email});}
      if(parts[0]==='api'&&parts[1]==='boards'&&parts.length===4&&['delete','deletion-status'].includes(parts[3])){
       const actor=await authorizeModelDeletion(req);if(!safeId(parts[2]))throw Error('invalid_board_id');
       if(parts[3]==='deletion-status')return json(res,200,deletions.status(parts[2]));
       if(b.confirmed!==true)return json(res,400,{error:'deletion_confirmation_required'});
       return json(res,202,await deletions.start(parts[2],actor));
      }
      if(parts[0]==='api'&&parts[1]==='jobs'&&parts[3]==='cancel'){
       const job=jobs.get(parts[2]);if(!job)return json(res,404,{error:'job_not_found'});
       if(serverContext().operationId!==job.operationId)await authorizeModelDeletion(req);
       if(['running','cancelling'].includes(job.status)){
        if(!job.cancelRequested){job.cancelRequested=true;job.status='cancelling';job.cancellation={requestedUTC:new Date().toISOString(),...evidenceWork.cancel(job.id)};jobControllers.get(job.id)?.abort(cancelledError());const ledger={};mergeUsage(ledger,job.inferenceUsage);for(const c of Object.values(ledger))if(c.status==='running'){c.status='cancelled';c.externalRequestMayContinue=c.source==='in_cloud';}job.inferenceUsage=summarizeUsage(ledger,job.operationId);saveJSON(path.join(jobsDir,job.id+'.json'),job);serverLog('preparation','cancellation_requested',{jobId:job.id,...job.cancellation});}
        return json(res,202,job);
       }
       return json(res,200,job);
      }
      if(parts[0]==='api'&&parts[1]==='jobs'&&parts[3]==='resume'){
       // Historical jobs remain readable. A new incorporation needs new inputs,
       // not the previous capture's identity/proposals or cached inference.
       return json(res,409,{error:'new_onboarding_required'});
      }
      if(parts[0]==='api'&&parts[1]==='jobs'&&parts[3]==='evidence'){const receipt=await evidenceWork.complete(parts[2],b.id,b.result);serverLog('gemini','evidence_result_received',{jobId:parts[2],workId:b.id,status:b.result?.status,route:b.result?.route,inferenceSource:b.result?.inferenceSource,generationAttempts:b.result?.generationAttempts,cloudGenerationAttempts:b.result?.cloudGenerationAttempts,localGenerationAttempts:b.result?.localGenerationAttempts,error:b.result?.errorDetails||b.result?.error});return json(res,200,receipt||{saved:true});}
      if(parts[0]==='api'&&parts[1]==='jobs'&&parts[3]==='claim-evidence')return json(res,200,evidenceWork.claim(parts[2],{claimId:typeof b.claimId==='string'?b.claimId:null,workId:typeof b.workId==='string'?b.workId:null}));
      if(parts[0]==='api'&&parts[1]==='jobs'&&parts[3]==='evidence-trace'){
       const job=jobs.get(parts[2]);if(!job||!evidenceWork.waiting(job.id)&&!job.cancelRequested)throw Error('unknown_evidence_work');
       if(job.cancelRequested){const ledger={};mergeUsage(ledger,job.inferenceUsage);recordAttempt(ledger,{...b.trace,status:'cancelled',externalRequestMayContinue:b.trace?.source==='in_cloud'&&b.trace?.generationAttempts===1},b.trace?.stage);job.inferenceUsage=summarizeUsage(ledger,job.operationId);saveJSON(path.join(jobsDir,job.id+'.json'),job);return json(res,200,{saved:true,late:true,operationRemainsCancelled:true});}
       evidenceWork.touch(job.id);const ledger={};mergeUsage(ledger,job.inferenceUsage);recordAttempt(ledger,b.trace,b.trace?.stage||'preparation');job.inferenceUsage=summarizeUsage(ledger,job.operationId);job.events.push({stage:'hybrid_inference',...b.trace});serverLog('gemini','browser_inference_progress',{jobId:job.id,route:b.trace?.route,model:b.trace?.model,status:b.trace?.status,inferenceSource:b.trace?.inferenceSource,inferenceMs:b.trace?.inferenceMs,error:b.trace?.error},b.trace?.status==='failed'?'ERROR':'INFO');return json(res,200,{saved:true});
      }
      if(url.pathname==='/api/photo/lookup')return json(res,409,{error:'fresh_capture_required'});
      if(url.pathname==='/api/photo/verify')return json(res,200,await verifyPhotoProposals(b,{root:ROOT,store:STORE,evidenceDirectory:(privateTesting||privatePhotoTest)?path.join(STORE,'_photo-evidence'):null}));
      if(url.pathname==='/api/photo/save'){
        if(b.observation?.operation?.id!==serverContext().operationId)throw Error('capture_operation_mismatch');
        if(b.captureId&&deletions.captureDeleted(b.captureId))return json(res,410,{error:'deleted_capture_requires_new_photo'});
        const linked=b.observation?.savedBoardId;
        if(linked&&safeId(linked)&&deletionRecord(linked)){try{readBoard(linked);}catch{return json(res,410,{error:'deleted_capture_requires_new_photo'});}}
        if(b.captureId){if(!/^[a-f0-9-]{36}$/.test(b.captureId))throw Error('invalid_capture_id');await persistence.ensure('_captures/'+b.captureId);if(readCapture(STORE,b.captureId).observation.operation?.id!==serverContext().operationId)throw Error('capture_operation_mismatch');}const saved=storeCapture(STORE,b);await persistence.checkpoint('_captures/'+saved.id,'capture_saved');return json(res,200,saved);
      }
      if(parts[0]==='api'&&parts[1]==='boards'&&parts[3]==='update'){
        if(!privateTesting)throw Error('private_catalogue_required');return json(res,202,launch({id:parts[2]},{update:true,stages:updateStages(b.stages),educationConsent:operationConsent(b)}));
      }
      if(parts[0]==='api'&&parts[1]==='boards'&&parts[3]==='regenerate'){
        await authorizeModelDeletion(req);if(!safeId(parts[2]))throw Error('invalid_board_id');await persistence.ensure(parts[2]);const existing=[...jobs.values()].find(j=>j.operationId===serverContext().operationId&&j.boardId===parts[2]&&j.request.regenerate);if(existing)return json(res,200,existing);const current=readBoard(parts[2]);let capture=null;
        if(b.captureId){
          if(!/^[a-f0-9-]{36}$/.test(b.captureId))throw Error('invalid_capture_id');await persistence.ensure('_captures/'+b.captureId);capture=readCapture(STORE,b.captureId);
          if(capture.observation.operation?.id!==serverContext().operationId)throw Error('capture_operation_mismatch');
          const identity=capture.observation.validation?.identity;
          if(capture.observation.status!=='identified'||!capture.observation.identityGate?.allowed||!compatibleSavedIdentity(identity,{...current.identity,saved:true,id:current.id,modelAvailable:current.modelAvailable!==false}))throw Error('capture_identity_mismatch');
        }
        const name=current.onboarding?.input||[current.identity.manufacturer,current.identity.model].filter(Boolean).join(' ');return json(res,202,launch({id:parts[2]},{discoverName:name,regenerate:true,capture,photoElapsedMs:b.photoElapsedMs,educationConsent:operationConsent(b)}));
      }
      if(parts[0]==='api'&&parts[1]==='boards'&&parts[3]==='restore'){
        if(deletions.blocks(parts[2]))throw Error('model_deletion_pending');
        await authorizeModelDeletion(req);if(active)throw Error('catalogue_update_unavailable');if(!safeId(parts[2]))throw Error('invalid_board_id');await persistence.ensure(parts[2]);const restored=restorePreviousBoard(parts[2]);await persistence.checkpoint(parts[2],'catalogue_restored');return json(res,200,restored);
      }
      if(url.pathname==='/api/identify'){const result=identifyName(b.name),name=normalizeName(b.name);const previous=[...jobs.values()].filter(j=>normalizeName(j.request?.name||'')===name).sort((a,b)=>String(b.startedAt).localeCompare(String(a.startedAt)))[0];return json(res,200,{...result,...(previous?{previousJob:{id:previous.id,status:previous.status,boardId:previous.boardId,modelAvailable:previous.modelAvailable,request:previous.request}}:{})});}
      if(url.pathname==='/api/onboard'){
        if(b.captureId&&deletions.captureDeleted(b.captureId))return json(res,410,{error:'deleted_capture_requires_new_photo'});
        if(typeof b.name!=='string'||b.name.trim().length<4||b.name.length>140||/[<>\r\n]/.test(b.name))throw Error('invalid_board_name');
        if(b.captureId){if(!/^[a-f0-9-]{36}$/.test(b.captureId))throw Error('invalid_capture_id');await persistence.ensure('_captures/'+b.captureId);}const capture=b.captureId?readCapture(STORE,b.captureId):null;
        if(capture){const identity=capture.observation.validation?.identity;const partial=canResearchPhoto(capture.observation),query=identityResearchName(identity);if((!partial&&(capture.observation.status!=='identified'||!capture.observation.identityGate?.allowed))||normalizeName(b.name)!==normalizeName(query))throw Error('capture_identity_mismatch');}
        if(capture&&capture.observation.operation?.id!==serverContext().operationId)throw Error('capture_operation_mismatch');
        const existing=[...jobs.values()].find(j=>j.operationId===serverContext().operationId&&j.boardId===nameID(b.name)&&j.request.captureId===(b.captureId||null));if(existing)return json(res,200,existing);
        return json(res,202,launch({id:nameID(b.name)},{discoverName:b.name.trim(),capture,photoElapsedMs:b.photoElapsedMs,educationConsent:operationConsent(b)}));
      }
      if(url.pathname==='/api/import'){
        const p=profiles.find(p=>p.id===b.profileId);if(!p)throw Error('source_not_registered_use_manual_import');
        const name=[p.identity.manufacturer,p.identity.model].filter(Boolean).join(' ');return json(res,202,launch({id:nameID(name)},{discoverName:name,educationConsent:operationConsent(b)}));
      }
      if(url.pathname==='/api/manual'){
        if(!safeId(b.id)||!b.model?.trim()||!['step','glb'].includes(b.kind)||typeof b.base64!=='string')throw Error('manual_fields_required');
        if(fs.existsSync(path.join(readBoardDir(b.id),'record.json')))throw Error('board_already_exists');
        const bytes=Buffer.from(b.base64,'base64');if(!bytes.length||bytes.length>80*1024*1024)throw Error('upload_size_limit');
        if(b.kind==='step'&&!bytes.subarray(0,100).toString().includes('ISO-10303-21'))throw Error('not_step');
        const p={id:b.id,profileVersion:1,identity:{manufacturer:String(b.manufacturer||'Desconocido').slice(0,120),model:b.model.slice(0,120),hardwareRevision:b.revision?.slice(0,120)||null,confidence:'user_supplied_unverified'},
          source:{authority:'manual_unverified',url:b.sourceUrl?.startsWith('https://')?b.sourceUrl:null,license:{id:b.license?.slice(0,120)||null,status:'user_supplied_unverified'},coverage:'Archivo aportado manualmente; alcance y revisiÃ³n pendientes de verificar.'},components:[]};
        return json(res,202,launch(p,{manualFile:{kind:b.kind,bytes},educationConsent:operationConsent(b)}));
      }
      if(parts[0]==='api'&&parts[1]==='boards'&&parts[3]==='review'){if(!safeId(parts[2]))throw Error('invalid_board_id');await persistence.ensure(parts[2]);const review=saveReview(parts[2],b);await persistence.checkpoint(parts[2],'review_saved');return json(res,200,review);}
      return json(res,404,{error:'not_found'});
    }
    if(!['GET','HEAD'].includes(req.method))return json(res,405,{error:'method_not_allowed'});
    if(url.pathname==='/api/runtime-config')return json(res,200,{...publicRuntime,requireAppCheck:process.env.ITC_REQUIRE_APP_CHECK==='1',testPhotoAvailable:privatePhotoTest,deploymentCommit:/^[a-f0-9]{40}$/.test(process.env.ITC_BUILD_SHA||'')?process.env.ITC_BUILD_SHA:null});
    if(url.pathname==='/api/test-photo'&&privatePhotoTest){const bytes=fs.readFileSync(process.env.ITC_TEST_PHOTO);res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store'});res.end(bytes);return;}
    if(url.pathname==='/api/catalog')return json(res,200,{boards:listBoards(),registeredSources:profiles.map(p=>({id:p.id,identity:p.identity})),cloud:{billingActivation:false,reconstructionSessionConfigured:publicRuntime.reconstruction.enabled,usageLocation:'per-board record.cloud and private session ledger'},activeJob:active});
    if(parts[0]==='api'&&parts[1]==='jobs')return json(res,jobs.has(parts[2])?200:404,jobs.has(parts[2])?{...jobs.get(parts[2]),evidenceState:evidenceWork.status(parts[2],url.searchParams.get('evidenceId'))}:{error:'job_not_found'});
    if(parts[0]==='api'&&parts[1]==='boards'&&parts.length===3)return json(res,200,readBoard(parts[2]));
    if(['models','board-assets'].includes(parts[0])&&safeId(parts[1]))await persistence.ensure(parts[1]);
    if(cameraAssets[url.pathname]){const relative=cameraAssets[url.pathname],entry=fixtureManifest.assets.find(a=>a.localPath===relative);if(!entry)throw Error('unknown_local_recognition_asset');const bytes=fs.readFileSync(path.join(ROOT,'.local/fixtures',relative));if(crypto.createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('local_recognition_asset_hash_mismatch');res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'});res.end(req.method==='HEAD'?undefined:bytes);return;}
    let file,contentType,gzip=false;
    const checks={'/release-check/':['experiments/board-library/release-check.html','text/html; charset=utf-8'],'/release-check.js':['experiments/board-library/public/release-check.js','text/javascript; charset=utf-8'],'/release-check.js.LEGAL.txt':['experiments/board-library/public/release-check.js.LEGAL.txt','text/plain'],'/release-check/reference.jpg':['docs/readme-assets/pi5-explorer.jpg','image/jpeg']};
    if(checks[url.pathname]){const [relative,type]=checks[url.pathname];res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});fs.createReadStream(path.join(ROOT,relative)).pipe(res);return;}
    if(parts[0]==='library-assets'){
      const relative=parts.slice(2).join('/'),entry=libraryLock.files.find(f=>f.path===relative);
      if(![libraryLock.commit,libraryPatch?.variant].includes(parts[1])||!entry)return json(res,404,{error:'unknown_library_asset'});
      const target=path.resolve(libraryRoot,relative);if(!target.startsWith(libraryRoot+path.sep))return json(res,403,{error:'invalid_library_path'});
      if(!fs.existsSync(target))return json(res,503,{error:'run_npm_library_sync'});
      let bytes=fs.readFileSync(target);const hash=crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
      if(hash!==entry.sha)return json(res,503,{error:'library_integrity_failed'});
      if(parts[1]===libraryPatch?.variant&&relative===libraryPatch.path)bytes=applyLibraryPatch(bytes,libraryPatch,libraryLock.commit);
      res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'}[path.extname(target)]||'text/plain; charset=utf-8'),'Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff','Content-Length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes);return;
    }
    if(parts[0]==='board-assets'&&parts.length===3&&safeId(parts[1])&&/^(?:(top|bottom)-(silk|contacts|copper)\.png|official-marks-[a-f0-9]{12}-[0-9]+\.png|pcb-details\.glb)$/.test(parts[2])){const r=readBoard(parts[1]),a=r.automaticSurfaces,asset=[...(a?.files||[]),a?.presentationGeometry].find(a=>a?.file===parts[2]);if(!asset)throw Error('unknown_board_asset');file=path.join(readBoardDir(parts[1]),'surfaces',asset.file);if(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==asset.sha256)throw Error('board_asset_hash_mismatch');contentType=parts[2].endsWith('.glb')?'model/gltf-binary':'image/png';}
    else if(parts[0]==='surface-markings'&&parts.length===2&&surfaceFiles.has(parts[1])){file=path.join(DIR,'assets/surface-markings',parts[1]);contentType='image/png';}
    else if(parts[0]==='presentation-geometry'&&parts.length===2&&geometryFiles.has(parts[1])){file=path.join(DIR,'assets/presentation-geometry',parts[1]);contentType='model/gltf-binary';}
    else if(parts[0]==='models'&&parts.length===2&&safeId(parts[1])){file=path.join(readBoardDir(parts[1]),'model.glb');contentType='model/gltf-binary';if(/\bgzip\b/.test(req.headers['accept-encoding']||'')&&fs.existsSync(file+'.gz')){file+='.gz';gzip=true;}}
    else {const routes={'/':'index.html','/library/':'index.html','/themes.css':'themes.css','/app.js':'public/app.js','/diagnostics.js':'public/diagnostics.js','/diagnostics-format-worker.js':'public/diagnostics-format-worker.js','/style.css':'style.css','/experience.css':'experience.css','/local-worker.js':'public/local-worker.js','/roboto-latin.woff2':'assets/roboto-latin.woff2','/Roboto-OFL.txt':'assets/Roboto-OFL.txt','/app.js.LEGAL.txt':'public/app.js.LEGAL.txt'};if(routes[url.pathname])file=path.join(DIR,routes[url.pathname]);contentType={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8'}[path.extname(file||'')];}
    if(!file||!fs.existsSync(file))return json(res,404,{error:'not_found'});
    res.writeHead(200,{'Content-Type':contentType,'Content-Length':fs.statSync(file).size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',...(gzip?{'Content-Encoding':'gzip','Vary':'Accept-Encoding'}:{})});
    if(req.method==='HEAD')res.end();else fs.createReadStream(file).pipe(res);
  }catch(error){serverLog(error.storage?'persistence':'server','request_exception',{error},'ERROR');if(error.storage){res.setHeader('Retry-After','5');json(res,503,{error:'catalog_storage_unavailable',retryable:true});}else json(res,error.status||400,{error:error.message.slice(0,800)});}
}));
server.listen(port,'127.0.0.1',()=>{serverLog('server','application_ready',{origin});process.send?.({type:'application_ready'});});
process.on('SIGTERM',()=>{server.close();const timer=setTimeout(()=>process.exit(0),8000);timer.unref();Promise.allSettled([persistence.flush(),diagnostics.flush()]).finally(()=>process.exit(0));});
