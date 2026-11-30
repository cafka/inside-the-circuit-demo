import {configureAuditTransport,flushAudit,auditStorageStatus} from '../../src/diagnostics/outbox.mjs';
import {logEvent,logError,logWebGL,beginOperation,useOperation,operationContext,newCorrelationID,setDiagnosticVersion,exportDiagnostics,sanitize,safeErrorDetails} from '../../src/diagnostics/browser.mjs';
import {localTimeoutSeconds,saveLocalTimeoutSeconds} from '../../src/identity/local-timeout.mjs';

import {cloudCallGuard,cloudBudgetSnapshot} from './cloud-call-budget.mjs';
import {executeEvidenceWork} from './evidence-worker.mjs';
import {recordAttempt,summarizeUsage} from './inference-usage.mjs';
import {cancellationError,checkCancellation} from './abort-work.mjs';
import {followExistingJob,transientCommunication} from './job-follow.mjs';
import {createOperationRegistry,completionKind} from './operation-registry.mjs';
const operations=createOperationRegistry();

import {compatibleBook as findCompatibleBook, libraryDestination, screenURL} from './navigation.mjs';

import {inspectEnvironment} from '../../src/identity/environment.mjs';

import {initTheme} from './theme.mjs';

import libraryConfig from '../../config/library.json';

import {identifyHostedName} from './hosted-catalog.mjs';

import {t,locale,message,clearMessage,onLocaleChange,initLanguage,localize,componentText,errorText,errorMessage,translationIssues,normalizeStageStatus,resources} from './i18n.mjs';

import {createSelectionOutline} from './selection-outline.mjs';
import {signInAdministrator,administratorToken,signOutAdministrator} from './admin-session.mjs';

import {createEducationalOutline} from './educational-outline.mjs';

import {educationalSurface} from './educational-surfaces.mjs';

import {partitionGeometry} from './geometry-partitions.mjs';

import {frameInViewport} from './viewer-framing.mjs';

import {createComponentHover} from './component-hover.mjs';

import {selectionIndex,tapTracker,illuminateSelection} from './selection-state.mjs';

import {POINTER_POLICY,orbitGestureGate,nearbyChoices} from './selection-pointer.mjs';

import baseRepresentation from './base-representation.json';

import * as THREE from 'three';

import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWaitingFacts} from './waiting-facts.mjs';
import waitingFacts from './locales/waiting-facts.json';
import componentFacts from './locales/component-facts.json';
import {relevantFacts} from './component-facts.mjs';

import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';

import {appearance} from './appearance.mjs';

import {fitDepthRange} from './viewer-depth.mjs';

import {loadSurfaceMarkings} from './surface-markings.mjs';

import {loadPresentationGeometry} from './presentation-geometry.mjs';

import {createPadTraces} from './pad-traces.mjs';

import {onboardingReason,onboardingStage,onboardingStatus} from './onboarding-ui.mjs';

import {renderBoardEducation,componentHeading,educationalCard,componentEvidence,componentInfo} from './education.mjs';
import {componentTitleGroups} from './education-group.mjs';

import {createFirebaseAdapter} from '../../src/identity/firebase-adapter.mjs';

import {createCapture} from '../../src/identity/capture.mjs';

import {canResearchPhoto,identityResearchName} from './identity-research.mjs';
import {identifyPhotoAutomatically,resolvePhotoIdentity} from './photo-onboarding.mjs';

import {bindPhotoComponents} from './photo-scene.mjs';

import {photoEvidenceTrace} from './photo-evidence-trace.mjs';

import {photoOutcome} from './photo-outcome.mjs';

import {displayText} from './display-text.mjs';

import {createExplorerUI} from './explorer-ui.mjs';

import {createCameraExperience} from './camera-experience.mjs';

import visual from './visual-profile.json';

const $=s=>document.querySelector(s),el=(tag,text)=>{const n=document.createElement(tag);n.textContent=displayText(text);return n;};

let selectionMap={byId:new Map(),byNode:new Map(),issues:[]},selectionLight=null;

let educationalOutline=null,noInfoTimer=null,hoverHint=null,frameLayout=null;

let lastError=null;
function diagnostic(error,stage='preparation',target='#capture-status'){
 logError(stage,'operation_error',error);lastError={stage,...safeErrorDetails(error),at:new Date().toISOString()};
 const anchor=typeof target==='string'?$(target):target;if(!anchor)return;
 let button=anchor.nextElementSibling;if(!button?.classList.contains('error-details-button')){button=el('button','');button.type='button';button.className='error-details-button';anchor.after(button);}
 button.hidden=false;message(button,'error.details');button.onclick=()=>{message('#copy-error','error.copy');const data={...exportDiagnostics(),current:sanitize({error:lastError,translationIssues:translationIssues(),job:lastJob,photo:photoObservation,cloudBudget:cloudBudgetSnapshot(runtimeConfig,operationContext().operationId)})};$('#error-json').value=JSON.stringify(data,null,2);ui.open('error-dialog');};
}
function safePresentation(fn){try{return fn();}catch(error){console.error('presentation_failed',error);try{diagnostic(error,'presentation');}catch{}}}
function clearErrorDetails(){lastError=null;for(const button of document.querySelectorAll('.error-details-button'))button.hidden=true;}
const fail=e=>{lastError=e;$('#error').textContent=errorText(e);ui.error(errorText(e));for(const anchor of document.querySelectorAll('#error,.panel-error'))diagnostic(e,e.stage||'preparation',anchor);};

let hostedCapabilities=null,hostedAttestation=null;

async function api(url,data,{timeoutMs=null,requestOperationId=null,binary=false}={}){

 if(data!==undefined&&(['/api/onboard','/api/import','/api/manual'].includes(url)||/^\/api\/boards\/[^/]+\/(update|regenerate)$/.test(url))){
  const busy=operations.running()[0];if(busy){showOperation(busy);throw Object.assign(Error('job.alreadyRunning'),{jobId:busy.jobId,stage:'preparation'});}
  const granted=data.educationConsent===true;data={...data,educationConsent:granted,consent:{operationId:requestOperationId||operationContext().operationId,granted,recordedUTC:new Date().toISOString()}};
  logEvent('consent','onboarding_consent_submitted',data.consent);
 }

 if(data!==undefined&&hostedCapabilities?.readOnlyCatalog){

  if(url==='/api/identify')return identifyHostedName(data.name,(await api('/api/catalog')).boards);

  if(url!=='/api/photo/verify')throw Error('hosted.preparationPending');

  if(!hostedCapabilities.photoVerification)throw Error('hosted.verificationPending');

 }

 const context={operationId:requestOperationId||operationContext().operationId,requestId:newCorrelationID()},started=performance.now();
 const headers={'Content-Type':'application/json','X-ITC-Local':'1','X-ITC-Operation-ID':context.operationId,'X-ITC-Request-ID':context.requestId};
 try{
 if(url==='/api/diagnostics/export'||url==='/api/admin/session'||/^\/api\/boards\/[^/]+\/(delete|deletion-status|regenerate|restore)$/.test(url))headers.Authorization='Bearer '+await administratorToken();

 if(data!==undefined&&(runtimeConfig.requireAppCheck||url==='/api/photo/verify'&&hostedCapabilities?.photoVerification)){

  hostedAttestation??=createFirebaseAdapter(runtimeConfig);

  headers['X-Firebase-AppCheck']=await hostedAttestation.appCheckToken();

 }

 const r=await fetch(url,{...(data===undefined?{headers}:{method:'POST',headers,body:JSON.stringify(data)}),...(timeoutMs?{signal:AbortSignal.timeout(timeoutMs)}:{})});
 const http={status:r.status,url,method:data===undefined?'GET':'POST',contentType:r.headers.get('Content-Type'),requestId:r.headers.get('X-ITC-Request-ID'),operationId:r.headers.get('X-ITC-Operation-ID'),cloudTrace:r.headers.get('X-Cloud-Trace-Context'),traceparent:r.headers.get('traceparent')};
 if(binary&&r.ok&&r.headers.get('Content-Type')?.includes('application/zip'))return r.blob();
 const text=await r.text(),unexpected=cause=>{const excerpt=sanitize(text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'[script omitted]').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'[style omitted]'));logEvent('http','unexpected_response',{...http,excerpt,elapsedMs:performance.now()-started},'ERROR',context);return Object.assign(Error('unexpected_api_response'),{code:'unexpected_api_response',http,excerpt,cause});};
 if(!/\bapplication\/(?:[a-z0-9.-]+\+)?json\b/i.test(http.contentType||''))throw unexpected();
 let b;try{b=JSON.parse(text);}catch(cause){throw unexpected(cause);}
 if(!r.ok)throw Object.assign(Error(b?.error||'request_failed'),{http,response:b,stage:/catalog_storage|checkpoint|persist/i.test(b?.error||'')?'persistence':undefined});if(data!==undefined&&!url.startsWith('/api/diagnostics/'))logEvent('http','request_completed',{...http,elapsedMs:performance.now()-started},'INFO',context);return b;
 }catch(error){if(!url.startsWith('/api/diagnostics/'))logError(error.stage||'http','request_failed',error,{path:url,elapsedMs:performance.now()-started},context);throw error;}

}

function sourceLabel(s){const label=s.translations?.[locale()]?.locator||localize(s.label)||localize(s.locator);if(label&&!/^source-\d+$/i.test(label))return label;try{const u=new URL(s.url),file=decodeURIComponent(u.pathname.split('/').at(-1)||'').replace(/[-_]/g,' ');return u.hostname.replace(/^www\./,'')+(file&&!/^\w{24,}$/.test(file)?' · '+file:'');}catch{return t('technicalSource');}}

function link(source,label){const a=el('a',label||source);if(/^https:\/\//.test(source)){a.href=source;a.target='_blank';a.rel='noopener noreferrer';}return a;}

let record,model,meshes=[],selected=null,originals=new Map(),metrics={ready:false,errors:[]},generation=0,environment,decoration,markings,markingIssue=null,pcbDetails,pcbIssue=null,cameraExperience,outline,explorationEpoch=0,catalogBoards=[],catalogLimit=50,lastIdentity=null,lastJob=null;

initLanguage();initTheme();

$('#local-inference-timeout').value=localTimeoutSeconds();

$('#local-inference-timeout').onchange=event=>{const input=event.currentTarget;if(!input.checkValidity()){input.reportValidity();return;}saveLocalTimeoutSeconds(input.value);};

let libraryReturn=null;

let runtimeConfig=await api('/api/runtime-config').catch(()=>({cloudEnabled:false}));hostedCapabilities=runtimeConfig.hostedCapabilities||null;let capturedBoardId=null;setDiagnosticVersion(runtimeConfig.deploymentCommit);logEvent('application','runtime_config_loaded',{requireAppCheck:runtimeConfig.requireAppCheck,firebaseConfigured:!!runtimeConfig.firebase?.apiKey,appCheckConfigured:!!runtimeConfig.appCheck?.siteKey,cloudEnabled:runtimeConfig.cloudEnabled===true});$('#photo-consent').hidden=true;
let administratorAuthorized=false,deletingModel=false;
configureAuditTransport((operationId,records)=>api('/api/diagnostics/events',{records},{requestOperationId:operationId}));
globalThis.itcDiagnosticActions={
 signIn:()=>$('#admin-sign-in').onclick(),
 authStatus:()=>$('#admin-auth-status').textContent,
 signingIn:()=>$('#admin-sign-in').disabled,
 authorized:()=>administratorAuthorized,
 async download(){
  if(!administratorAuthorized)throw Error('admin_sign_in_required');
  await flushAudit();const operationId=operationContext().operationId;
  const storage=auditStorageStatus();if(storage.error)throw Error('diagnostic_pending_persistence: '+storage.error);
  const browserEvidence={journal:exportDiagnostics(),storage};
  const blob=await api('/api/diagnostics/export',{operationId,browserEvidence},{binary:true});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='inside-the-circuit-'+operationId+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
 }
};

function renderDeleteControls(){
 $('#delete-model').disabled=!record||record.deleted===true||record.deletionProtected===true||!administratorAuthorized||deletingModel;
 $('#admin-sign-in').hidden=administratorAuthorized;
 $('#admin-sign-out').hidden=!administratorAuthorized;
 $('#regenerate-saved').disabled=!record||!administratorAuthorized||deletingModel;$('#restore-saved').disabled=!record?.update?.version||!administratorAuthorized||deletingModel;
 renderCatalog();globalThis.dispatchEvent(new Event('itc-admin-session'));
}
$('#admin-sign-in').onclick=async()=>{
 const button=$('#admin-sign-in'),context=operationContext();button.disabled=true;let phase='google_sign_in';
 message('#admin-auth-status','delete.signingIn');globalThis.dispatchEvent(new Event('itc-admin-session'));
 logEvent('authentication','administrator_sign_in_started',{provider:'google'},'INFO',context);
 try{
  await signInAdministrator(runtimeConfig);logEvent('authentication','google_sign_in_completed',{},'INFO',context);
  phase='backend_authorization';const session=await api('/api/admin/session',{});administratorAuthorized=session.canDelete===true;
  logEvent('authentication','administrator_authorization_completed',{canDelete:administratorAuthorized},'INFO',context);
  phase='presentation';message('#admin-auth-status','delete.signedIn',{email:session.email});
 }catch(error){
  administratorAuthorized=false;
  logError('authentication','administrator_sign_in_failed',error,{phase},context);
  // Preserve the original exception before attempting cleanup or presentation.
  safePresentation(()=>{errorMessage('#admin-auth-status',error);diagnostic(error,'authentication','#admin-auth-status');});
  try{logEvent('authentication','administrator_cleanup_started',{},'INFO',context);await signOutAdministrator();logEvent('authentication','administrator_cleanup_completed',{},'INFO',context);}
  catch(cleanupError){logError('authentication','administrator_cleanup_failed',cleanupError,{originalError:safeErrorDetails(error)},context);}
 }finally{button.disabled=false;safePresentation(renderDeleteControls);}
};
$('#admin-sign-out').onclick=async()=>{
 const context=operationContext();logEvent('authentication','administrator_sign_out_started',{},'INFO',context);
 try{await signOutAdministrator();administratorAuthorized=false;logEvent('authentication','administrator_sign_out_completed',{},'INFO',context);safePresentation(()=>message('#admin-auth-status','delete.signInHelp'));}
 catch(error){logError('authentication','administrator_sign_out_failed',error,{},context);safePresentation(()=>{errorMessage('#admin-auth-status',error);diagnostic(error,'authentication','#admin-auth-status');});}
 finally{safePresentation(renderDeleteControls);}
};
let deleteCandidate=null;
let deletionNoticeTimer=null;
function showDeletionNotice(name){
 let notice=$('#deletion-notice');if(!notice){notice=document.createElement('div');notice.id='deletion-notice';notice.setAttribute('role','status');document.body.append(notice);}
 clearTimeout(deletionNoticeTimer);message(notice,'delete.success',{name});notice.hidden=false;deletionNoticeTimer=setTimeout(()=>{notice.hidden=true;},5000);
}
function requestModelDeletion(board,fromCatalog=false){
 if(!administratorAuthorized||deletingModel||!board||board.deletionProtected===true)return;
 deleteCandidate={id:board.id,name:board.identity.model,fromCatalog};
 $('#delete-confirm-name').textContent=t('delete.confirm',{name:deleteCandidate.name});$('#delete-confirm-status').textContent='';
 $('#delete-confirm-submit').disabled=false;$('#delete-confirm-cancel').disabled=false;$('#delete-confirm-dialog').showModal();
}
$('#delete-model').onclick=()=>requestModelDeletion(record);
$('#delete-confirm-cancel').onclick=()=>$('#delete-confirm-dialog').close();
$('#delete-confirm-dialog').addEventListener('cancel',event=>{if(deletingModel)event.preventDefault();});
$('#delete-confirm-dialog').addEventListener('close',()=>{if(!deletingModel)deleteCandidate=null;});
$('#delete-confirm-submit').onclick=async()=>{
 if(!deleteCandidate||deletingModel||!administratorAuthorized)return;
 const target={...deleteCandidate},id=target.id;deletingModel=true;renderDeleteControls();
 $('#delete-confirm-submit').disabled=true;$('#delete-confirm-cancel').disabled=true;message('#delete-confirm-status','delete.working');
 logEvent('administration','model_deletion_confirmed',{boardId:id,name:target.name});
 try{
  let state=await api('/api/boards/'+id+'/delete',{confirmed:true});
  while(state?.status==='deleting'){await new Promise(resolve=>setTimeout(resolve,1500));state=await api('/api/boards/'+id+'/deletion-status',{});}
  if(state?.status!=='deleted')throw Object.assign(Error('model_deletion_failed'),{response:state});
  if(photoObservation?.savedBoardId===id||capturedBoardId===id||lastJob?.boardId===id){explorationEpoch++;invalidatePhoto();photoObservation=null;lastJob=null;lastIdentity=null;clearErrorDetails();}
  $('#education-consent').checked=false;$('#update-consent').checked=false;
  const deletedCurrent=record?.id===id;
  logEvent('administration','model_deletion_completed',{boardId:id,diagnosticsRetained:true});
  $('#delete-confirm-dialog').close();deleteCandidate=null;
  ui.closeMenus();if(deletedCurrent)setScreen('home');
  catalogBoards=catalogBoards.filter(b=>b.id!==id);renderCatalog();
  showDeletionNotice(target.name);
  await refreshCatalog().catch(error=>logError('presentation','catalog_refresh_after_deletion_failed',error));
 }catch(error){
  logError('administration','model_deletion_failed',error,{boardId:id});
  if(!$('#delete-confirm-dialog').open)$('#delete-confirm-dialog').showModal();message('#delete-confirm-status','delete.failed');
  safePresentation(()=>diagnostic(error,'administration','#delete-confirm-status'));
 }finally{deletingModel=false;$('#delete-confirm-submit').disabled=false;$('#delete-confirm-cancel').disabled=false;renderDeleteControls();}
};
renderDeleteControls();

// Optional illustrations have existing CAD contacts at both ends; never a netlist.

const viewerContextId=newCorrelationID();
function createViewerRenderer(canvas){try{const value=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});logWebGL('created',viewerContextId,{purpose:'board_viewer'});return value;}catch(error){logError('rendering','webgl_creation_failed',error,{purpose:'board_viewer'});throw error;}}
const canvas=$('#viewer'),renderer=createViewerRenderer(canvas);
let viewerContextLost=false;

renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=visual.exposure;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.info.autoReset=false;

const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,.00001,100),controls=new OrbitControls(camera,canvas);

const ui=createExplorerUI({onAdminOpen:()=>{renderDeleteControls();safePresentation(()=>{if(record)renderRecord();});},getSelectedBounds:()=>document.body.dataset.screen==='camera'?cameraExperience?.selectedBounds():selectedBounds(),getBoardBounds:()=>document.body.dataset.screen==='explorer'&&model?projectedBounds(new THREE.Box3().setFromObject(model)):null,onCloseCard:closeCard});

cameraExperience=createCameraExperience({onCard:(card,refresh)=>{if(photoObservation&&card.photoProposalId){const row=photoObservation.evidenceTrace?.rows.find(r=>r.id===card.photoProposalId);if(row)row.cardOpened=true;if(photoObservation.evidenceTrace)photoObservation.evidenceTrace.counts.opened=photoObservation.evidenceTrace.rows.filter(r=>r.cardOpened).length;publishPhotoObservation();}presentCard(card,refresh);},onClear:closeCard,onLayout:()=>ui.placeCard(),onCapture:processCapturedPhoto,onInvalidate:invalidatePhoto});

controls.enableDamping=false;let dirty=true;controls.addEventListener('change',()=>{dirty=true;hoverHint?.clear();$('#nearby-selection').hidden=true;});

const room=new RoomEnvironment(),gen=new THREE.PMREMGenerator(renderer),env=gen.fromScene(room,.04);scene.environment=env.texture;scene.environmentIntensity=visual.environmentIntensity;gen.dispose();room.dispose();

scene.add(new THREE.HemisphereLight(0xe7f1ff,0x182233,visual.hemisphereIntensity));const key=new THREE.DirectionalLight(0xfff5df,visual.keyIntensity);key.position.fromArray(visual.keyDirection);key.castShadow=true;key.shadow.mapSize.setScalar(visual.shadowMapSize);key.shadow.autoUpdate=false;scene.add(key);scene.add(key.target);const fill=new THREE.DirectionalLight(0xc5ddff,visual.fillIntensity);fill.position.fromArray(visual.fillDirection);scene.add(fill);

const testObservation=new URLSearchParams(location.search).has('diagnostic')?Object.assign(document.createElement('output'),{id:'execution-observation',hidden:true}):null;if(testObservation)document.body.append(testObservation);

let frameSamples=null;

new ResizeObserver(()=>{const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;const aspect=r.width/r.height,changed=Math.abs(camera.aspect-aspect)>.01;renderer.setSize(r.width,r.height,false);outline?.resize(r.width,r.height);educationalOutline?.resize(r.width,r.height);camera.aspect=aspect;camera.updateProjectionMatrix();if(model&&changed)fit(false,true);dirty=true;}).observe(canvas);

canvas.addEventListener('webglcontextrestored',()=>logWebGL('restored',viewerContextId,{purpose:'board_viewer',reloadRequired:viewerContextLost}));

function drawViewer(){
 if(viewerContextLost||renderer.getContext().isContextLost())throw Error('viewer_webgl_context_lost');
 const target=renderer.getRenderTarget(),colour=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha(),autoClear=renderer.autoClear,shadowAutoUpdate=renderer.shadowMap.autoUpdate,background=scene.background,override=scene.overrideMaterial;
 try{fitDepthRange(camera,model);renderer.info.reset();renderer.render(scene,camera);educationalOutline?.render(renderer);outline?.render(renderer);}
 finally{
  // OutlinePass temporarily clears to white and overrides scene materials. A
  // failed pass must not leave that state on the main canvas or the next board.
  scene.background=background;scene.overrideMaterial=override;renderer.autoClear=autoClear;renderer.shadowMap.autoUpdate=shadowAutoUpdate;
  renderer.setRenderTarget(target);renderer.setClearColor(colour,alpha);
 }
}

function viewerFailed(error){
 metrics.ready=false;if(!metrics.errors.includes(error.message))metrics.errors.push(error.message);
 safePresentation(cleanup);dirty=false;
 if(!renderer.getContext().isContextLost()){renderer.setRenderTarget(null);renderer.clear();}
 ui.loadFailed(false);$('#view-controls').hidden=true;$('#components-toggle').disabled=true;$('#viewer-message').hidden=false;
 message('#viewer-message',error.message==='viewer_webgl_context_lost'?'viewer.graphicsUnavailable':'modelFailed');
 renderDeleteControls();error.stage='presentation';fail(error);diagnostic(error,'presentation','#viewer-message');
}

// Record an actual browser event; a failed GLB fetch is not a WebGL diagnosis.
canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();viewerContextLost=true;logWebGL('lost',viewerContextId,{purpose:'board_viewer',statusMessage:event.statusMessage||null});const error=Error('viewer_webgl_context_lost');error.response={event:'webglcontextlost',statusMessage:event.statusMessage||null,boardId:record?.id||null};safePresentation(()=>viewerFailed(error));});

function loop(at){requestAnimationFrame(loop);if(document.body.dataset.screen==='explorer'&&metrics.ready&&dirty){try{const start=performance.now();drawViewer();ui.placeCard();if(frameSamples&&at<=frameSamples.until)frameSamples.samples.push({at,cpuMs:performance.now()-start});if(testObservation&&window.boardLibraryDiagnostic)testObservation.textContent=JSON.stringify({state:window.boardLibraryDiagnostic.state(),bindings:window.boardLibraryDiagnostic.selectionAudit(),renderCpuMs:performance.now()-start,at});dirty=false;}catch(error){safePresentation(()=>viewerFailed(error));}}}requestAnimationFrame(loop);

function allComponents(){if(!record)return[];const manual=record.review.components;return [...record.components.filter(c=>!manual.some(m=>m.id===c.id)),...manual];}

function closeCard(){$('#nearby-selection').hidden=true;selectionLight?.restore();selectionLight=null;if(outline){outline.dispose();outline=null;}for(const m of meshes){if(originals.has(m)&&m.material!==originals.get(m)){for(const a of Array.isArray(m.material)?m.material:[m.material])a.dispose();m.material=originals.get(m);}}selected=null;cameraExperience?.clearSelection();$('#card').hidden=true;refreshEducationalOutline();dirty=true;}

function presentCard({label,description,example='',technicalReference='',statusText='',facts=[],sources=[],original=null,confidence=null,informationKind=null,reviewStatus=null,detail='',relationships='',curiosities=[]},refresh=false){

  $('#component-availability').hidden=informationKind!=='technical'&&reviewStatus!=='pending';delete $('#card').dataset.informationKind;if(!$('#component-availability').hidden)message('#component-availability',informationKind==='technical'?'discovery.pending':'discovery.proposed');

  $('#card').hidden=false;$('#selection-legend').hidden=true;$('#component-title').textContent=displayText(label);$('#component-description').textContent=displayText(description);

  const sentences=String(description||'').match(/[^.!?]+[.!?](?:\s|$)|[^.!?]+$/g)||[];const long=String(description||'').length>500&&sentences.length>1;const summary=long?sentences.slice(0,2).join('').trim():description;$('#component-description').textContent=displayText(summary);$('#component-detail').textContent=displayText([long?description:'',detail].filter(Boolean).join('\n\n'));$('#component-relationships').textContent=displayText(relationships);const expandable=long||!!detail||!!relationships||facts.length>0||curiosities.length>0;$('#card').dataset.expandable=String(expandable);$('#read-more').hidden=!expandable;$('#expand-card').hidden=!expandable;

  $('#component-example').textContent=example;$('#component-example').hidden=!example;$('#component-reference').textContent=technicalReference;$('#component-reference').hidden=!technicalReference;

  $('#component-confidence').textContent=statusText;$('#component-confidence').hidden=!statusText;

  const evidence=confidence||{identity:t('confidence.cameraIdentity'),association:t('confidence.cameraGeometry')};

  $('#confidence-identity').textContent=t('confidence.identity')+': '+evidence.identity;

  $('#confidence-geometry').textContent=t('confidence.geometry')+': '+evidence.association;

  $('#confidence-basis').textContent=t('card.uncalibrated');

  const curiosity=$('#component-curiosity');curiosity.hidden=!curiosities.length;curiosity.replaceChildren(...(curiosities.length?[el('strong',t('componentFacts.title')),...curiosities.map(f=>el('p',f[locale()]||f.en)),el('small',t('componentFacts.scope'))]:[]));
  $('#facts').replaceChildren(...facts.map(f=>el('li',f)));$('#sources').replaceChildren(...sources.map(s=>link(s.url,sourceLabel(s))));

  $('#original-content').hidden=!original;$('#original-content p').textContent=original||'';

  if(!refresh)ui.selected();else ui.placeCard();dirty=true;

}

function selectComponent(id,refresh=false,source='model'){

  const selectionStarted=performance.now();hoverHint?.clear();

  const entry=selectionMap.byId.get(id);if(!entry)return;const {component:c,targets}=entry;const info=componentInfo(record,c);clearTimeout(noInfoTimer);if(info.kind==='none'){closeCard();notifyNoInfo();return;}message('#viewer-message','viewerHelp');

  if(!refresh){closeCard();if(!targets.length){message('#viewer-message','selection.noGeometry');return;}

    selectionLight=illuminateSelection(targets);outline=createSelectionOutline(targets,canvas.clientWidth,canvas.clientHeight,scene,camera);selected=id;

  }

  presentCard({sources:c.sources,...educationalCard(record,c),curiosities:relevantFacts(c,componentFacts),confidence:componentEvidence(record,c),facts:(c.facts||[]).map(f=>`${f.translations?.[locale()]?.text||localize(f.text)} · ${t(f.status==='documented'?'documented':'provisional')}`)},refresh);

  const badge=$('#component-availability');badge.hidden=info.kind==='educational'&&info.review!=='pending';if(!badge.hidden)message(badge,info.kind==='technical'?'discovery.pending':'discovery.proposed');badge.dataset.kind=info.kind;$('#card').dataset.informationKind=info.kind;

  refreshEducationalOutline();

  $('#selection-legend').hidden=false;

  // Selection never writes to the camera, OrbitControls or model transform.

  dirty=true;

  if(!refresh){metrics.selectionWorkMs=performance.now()-selectionStarted;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(selected===id){metrics.selectionToFrameMs=performance.now()-selectionStarted;if(testObservation){const o=JSON.parse(testObservation.textContent||'{}');o.state=window.boardLibraryDiagnostic.state();testObservation.textContent=JSON.stringify(o);}}}));}

}

function refreshEducationalOutline(){

 educationalOutline?.dispose();educationalOutline=null;

 const entries=[...selectionMap.byId.values()].filter(e=>record&&componentInfo(record,e.component).kind!=='none'&&e.targets.length);

 if(!model||!metrics.ready||!$('#show-educational').checked)return;

 const targets=[...new Set(entries.filter(e=>e.component.id!==selected).flatMap(e=>e.targets.filter(m=>selectionMap.byNode.get(m.userData.catalogNodeId)===e.component.id&&educationalSurface(m,e.component))))];

 if(targets.length)educationalOutline=createEducationalOutline(targets,canvas.clientWidth,canvas.clientHeight,scene,camera);

 dirty=true;

}

function notifyNoInfo(){clearTimeout(noInfoTimer);message('#viewer-message','discovery.none');noInfoTimer=setTimeout(()=>{if(!selected&&$('#nearby-selection').hidden)message('#viewer-message','viewerHelp');},4000);}

$('#show-educational').onchange=()=>{refreshEducationalOutline();dirty=true;};

function selectedBounds(){if(!selected||!record)return null;const c=allComponents().find(c=>c.id===selected);if(!c)return null;const box=new THREE.Box3();for(const m of meshes.filter(m=>c.nodeIds.includes(m.userData.catalogNodeId)))box.expandByObject(m);return projectedBounds(box);}

function projectedBounds(box){const points=[];

  for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){const p=new THREE.Vector3(x,y,z).project(camera);points.push([(p.x+1)*canvas.clientWidth/2,(1-p.y)*canvas.clientHeight/2]);}

  return{left:Math.min(...points.map(p=>p[0])),right:Math.max(...points.map(p=>p[0])),top:Math.min(...points.map(p=>p[1])),bottom:Math.max(...points.map(p=>p[1]))};

}

function fit(top=false,preserveDirection=false){if(!model)return;

  // Consume and clear residual orbit/pan damping before a deliberate reframe.

  // Otherwise the new board inherits tiny rotations from the previous one.

  const damping=controls.enableDamping;controls.enableDamping=false;controls.update();controls.enableDamping=damping;

  const direction=camera.position.clone().sub(controls.target).normalize(),box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3()),radius=size.length()/2;controls.target.set(0,0,0);

  // Reuse the existing viewer's corner-based camera fit, scaled by this model's bounds.

  const outward=preserveDirection?direction:new THREE.Vector3(...(top?[0,1,.00001]:[.65,2,1])).normalize();camera.position.copy(outward);camera.lookAt(controls.target);camera.updateMatrixWorld(true);

  const rect=canvas.getBoundingClientRect(),heading=$('.board-heading').getBoundingClientRect();

  const obstacles=['#view-controls','#model-warning','#viewer-message'].map(s=>$(s)).filter(n=>!n.hidden).map(n=>n.getBoundingClientRect());

  const insetTop=Math.max(16,heading.bottom-rect.top+16),bottom=Math.max(insetTop+80,Math.min(rect.height-16,...obstacles.map(r=>r.top-rect.top-16)));

  frameLayout=frameInViewport(camera,box,outward,{width:rect.width,height:rect.height,left:16,right:rect.width-16,top:insetTop,bottom});

  controls.minDistance=radius*.7;controls.maxDistance=radius*20;controls.update();hoverHint?.clear();dirty=true;

}

function cleanup(){if(!model)return;closeCard();educationalOutline?.dispose();educationalOutline=null;hoverHint?.clear();clearTimeout(noInfoTimer);if(markings){model.remove(markings.object);markings.dispose();markings=null;}markingIssue=null;if(pcbDetails){model.remove(pcbDetails.object);pcbDetails.dispose();pcbDetails=null;}pcbIssue=null;if(decoration){if(decoration.object)model.remove(decoration.object);decoration.dispose();decoration=null;}scene.remove(model);const geometries=new Set(),materials=new Set(),textures=new Set();model.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)for(const m of Array.isArray(o.material)?o.material:[o.material]){materials.add(m);if(m.envMap&&m.envMap!==env.texture)textures.add(m.envMap);}});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());environment?.dispose();originals.clear();meshes=[];selectionMap=selectionIndex([],[]);model=null;if(!renderer.getContext().isContextLost()){renderer.setRenderTarget(null);renderer.clear();}}

async function openBoard(id,{administrationOnly=false,catalogEntry=null}={}){const context=operationContext(),openId=newCorrelationID(),start=performance.now();let result='cancelled',phase='initialization',failure=null;const token=++generation;logEvent('loading','board_open_started',{boardId:id,openId},'INFO',context);try{setScreen('explorer');$('#board-experiments').hidden=true;$('#explorer-library').disabled=true;lastError=null;$('#error').textContent='';ui.error('');ui.loading();cleanup();record=null;renderDeleteControls();clearMessage('#delete-status');$('#provenance').replaceChildren();clearMessage('#coverage');$('#technical-component-list').replaceChildren();$('#admin-board-context').textContent='';$('#update-saved').disabled=true;$('#restore-saved').disabled=true;metrics={ready:false,errors:[]};message($('#viewer-message'),'loadingSaved');phase='metadata';const loaded=await api('/api/boards/'+id);if(token!==generation)return;
    // Administration belongs to the dossier, not to the success of GLTFLoader.
    record=loaded;metrics.id=id;renderDeleteControls();const operation=operations.board(id);if(operation)showOperation(operation,{expand:false});$('#admin-board-context').textContent=record.identity.model+' · '+(record.update?.version||record.preparedAt||'');
    if(administrationOnly){result='administration';$('#loading-state').hidden=true;safePresentation(renderRecord);ui.open('details-dialog','tab-info');return;}
    if(loaded.modelAvailable===false){cleanup();$('#model-warning').hidden=true;record=loaded;metrics={ready:false,id,documentationOnly:true,errors:[]};message('#viewer-stats','ui.no_model_loaded');$('#loading-state').hidden=true;$('#empty-state').hidden=false;$('.board-heading').hidden=true;$('#view-controls').hidden=true;$('#viewer-message').hidden=true;$('#components-toggle').disabled=true;renderRecord();ui.open('board-dialog');result='documentation_opened';return {status:result,boardId:id};}if(viewerContextLost)throw Error('viewer_webgl_context_lost');phase='model_download_and_parse';logEvent('loading','board_open_phase',{boardId:id,openId,phase},'INFO',context);const before=performance.now();const gltf=await new GLTFLoader().loadAsync('/models/'+id);if(token!==generation)return;cleanup();record=loaded;model=gltf.scene;const loadMs=performance.now()-before;

    phase='mesh_association';logEvent('loading','board_open_phase',{boardId:id,openId,phase},'INFO',context);model.traverse(o=>{if(!o.isMesh)return;let p=o,association;while(p&&association===undefined){association=gltf.parser.associations.get(p)?.nodes;p=p.parent;}

      const n=record.inventory.nodes.find(n=>n.index===association);if(!n)throw Error('mesh_node_mapping_missing');o.userData.catalogNodeId=n.id;o.userData.catalogNodeIndex=n.index;meshes.push(o);

    });

    const presentation=baseRepresentation.assets.find(a=>a.sha256===record.inventory.sourceHash);const hidden=new Set(presentation?.optionalNodeIds||[]);for(const mesh of meshes)mesh.visible=!hidden.has(mesh.userData.catalogNodeId);

    phase='materials_and_details';environment=appearance(model,renderer,record,meshes);

    try{const details=await loadPresentationGeometry(record,meshes,environment);if(token!==generation){details?.dispose();return;}pcbDetails=details;if(details){details.activate();model.add(details.object);}}catch(error){if(token!==generation)return;pcbIssue=error.message;}

    meshes=partitionGeometry(meshes,record.geometryPartitions);

    for(const m of meshes)originals.set(m,m.material);

    const box=new THREE.Box3().setFromObject(model);model.position.sub(box.getCenter(new THREE.Vector3()));scene.add(model);fit();model.updateMatrixWorld(true);

    const radius=box.getSize(new THREE.Vector3()).length()/2;key.position.fromArray(visual.keyDirection).normalize().multiplyScalar(radius*6);key.shadow.camera.left=key.shadow.camera.bottom=-radius*1.2;key.shadow.camera.right=key.shadow.camera.top=radius*1.2;key.shadow.camera.near=radius*.1;key.shadow.camera.far=radius*15;key.shadow.camera.updateProjectionMatrix();key.shadow.bias=-.0003;key.shadow.normalBias=radius*.003;for(const m of meshes)m.castShadow=true;key.shadow.needsUpdate=true;

    phase='surface_markings';const targetModel=model;try{const artwork=await loadSurfaceMarkings(record,renderer);if(token!==generation){artwork?.dispose();return;}markings=artwork;if(markings)targetModel.add(markings.object);}catch(error){if(token!==generation)return;markingIssue=error.message;}

    decoration=createPadTraces(record);if(decoration?.object)model.add(decoration.object);

    phase='first_frame';drawViewer();

    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(token!==generation)return;if(viewerContextLost)throw Error('viewer_webgl_context_lost');

    metrics={ready:true,id,loadMs,firstFrameMs:performance.now()-start,meshes:meshes.length,triangles:renderer.info.render.triangles,drawCalls:renderer.info.render.calls,modelBytes:record.inventory.bytes,selection:null,errors:[],hiddenOptionalMeshCount:meshes.filter(m=>hidden.has(m.userData.catalogNodeId)).length,hiddenOptionalNodes:[...hidden],pcbDetails:pcbDetails?.audit||{status:pcbIssue?'unavailable':'not_registered',reason:pcbIssue},boundsMeters:box.getSize(new THREE.Vector3()).toArray(),decoration:decoration?.audit||{status:'disabled'},surfaceMarkings:markings?.audit||{status:markingIssue?'unavailable':'not_registered',reason:markingIssue},presentation:environment?.presentation};

    phase='educational_presentation';renderModelText();

    renderRecord();ui.loaded();fit();result='model_opened';return {status:result,boardId:id};

  }catch(e){failure=e;result='failed';logError('loading','board_open_failed',e,{boardId:id,openId,phase},context);if(token===generation)safePresentation(()=>viewerFailed(e));return {status:result,boardId:id,error:e.message};}
  finally{logEvent('loading','board_open_finished',{boardId:id,openId,result,phase,elapsedMs:performance.now()-start,error:failure},failure?'ERROR':'INFO',context);if(token===generation){$('#explorer-library').disabled=false;if(lastJob)renderJob(lastJob);}}
}


function renderModelText(){if(!record)return;$('#board-experiments').hidden=!metrics.ready||!compatibleBook(record.identity);$('#model-warning').hidden=true;$('#title').textContent=displayText(record.identity.model);message('#authority',record.reconstruction?'reconstruction.authority':record.source.authority==='official'?'manufacturerCAD':record.source.authority==='linked_publisher'?'onboard.linkedCAD':'manualCAD');message('#viewer-message',record.onboarding&&!record.coverage.boundComponents?'onboard.viewerNoComponents':'viewerHelp');

  $('#viewer-stats').removeAttribute('data-i18n');$('#viewer-stats').textContent=t('viewerStats',{size:(record.inventory.bytes/1048576).toFixed(2),time:(metrics.firstFrameMs/1000).toFixed(2),count:meshes.filter(m=>m.visible).length})+(decoration?.object?' · '+t('decorative'):'');

}

function renderRecord(){if(!record?.inventory?.nodes)return;selectionMap=selectionIndex(allComponents(),meshes);const bound=allComponents().filter(c=>c.nodeIndices.length),unassigned=record.inventory.nodes.filter(n=>n.mesh!==null&&!bound.some(c=>c.nodeIndices.includes(n.index))).length;message('#coverage','coverage',{groups:bound.filter(c=>componentInfo(record,c).kind==='educational').length,nodes:unassigned});

  message($('#components-dialog .subtle'),record.reconstruction?'reconstruction.components':'education.components');message($('#components-dialog .local-note'),record.reconstruction?'reconstruction.tap':'ui.you_can_also_tap_a_documented_part_directly_on_the_model');

  const componentButton=c=>{const b=el('button',componentHeading(record,c)||c.label||c.id),info=componentInfo(record,c),status=el('span',t(info.kind==='technical'?'discovery.pending':info.kind==='none'?'discovery.none':info.review==='pending'?'discovery.proposed':'discovery.available'));status.className='component-availability';if(info.kind!=='educational')b.append(status);b.dataset.informationKind=info.kind;b.dataset.componentId=c.id;b.onclick=()=>selectComponent(c.id,false,'menu');return b;};

  const groupedMenu=(target,components)=>{
   const list=$(target),scroll=list.scrollTop,expanded=new Set([...list.querySelectorAll('details[open]')].map(n=>n.dataset.presentationGroup));
   list.replaceChildren(...componentTitleGroups(components,c=>componentHeading(record,c)).map(({key,title,instances})=>{
    if(instances.length===1)return componentButton(instances[0]);
    const group=el('details','');group.className='component-explanation-group';group.dataset.presentationGroup=key;group.open=expanded.has(key);group.append(el('summary',title+' · '+instances.length));
    const labels=instances.map(c=>c.designator||c.label||c.id);
    for(const [index,c] of instances.entries()){
     const button=componentButton(c),label=labels[index];
     button.firstChild.textContent=label===title||labels.filter(v=>v===label).length>1?label+' · '+c.id:label;
     button.title=title+' · '+c.id;group.append(button);
    }
    return group;
   }));list.scrollTop=scroll;
  };
  groupedMenu('#component-list',bound.filter(c=>componentInfo(record,c).kind==='educational'));
  groupedMenu('#technical-component-list',bound.filter(c=>componentInfo(record,c).kind!=='educational'));

  $('#admin-board-context').textContent=record.identity.model+' · '+(record.update?.version||record.preparedAt||'');
  let versions=$('#saved-version-comparison');if(!versions){versions=el('details','');versions.id='saved-version-comparison';$('.saved-update').append(versions);}
  versions.hidden=!record.attemptHistory?.length;versions.replaceChildren(el('summary',t('versions.compare')));
  const snapshots=[{version:t('versions.current'),preparedAt:record.preparedAt,counts:record.storedVersionCounts},...(record.attemptHistory||[])];
  for(const v of snapshots){const counts=v.counts||{};versions.append(el('p',t('versions.summary',{version:v.version,date:v.preparedAt||t('unknown'),nodes:counts.nodes??'—',components:counts.components??'—',cards:counts.cards??'—'})));}
  versions.append(el('small',t('versions.explanation')));
  renderDeleteControls();

  for(const control of document.querySelectorAll('#review-panel input,#review-panel select,#review-panel textarea,#review-panel button'))control.disabled=!metrics.ready;

  $('#update-saved').disabled=record.modelAvailable===false;$('#restore-saved').disabled=!record.update?.version||!administratorAuthorized;$('#regenerate-saved').disabled=!administratorAuthorized;

  refreshEducationalOutline();renderCatalog();

  renderBoardEducation(record,metrics);

  const p=$('#provenance');p.replaceChildren(el('p',t('provenanceIdentity',{manufacturer:record.identity.manufacturer,model:record.identity.model,revision:record.identity.hardwareRevision||t('undetermined')})),el('p',localize(record.source.coverage)),el('p',t('license',{id:record.source.license.id||t('unknownLicense'),status:localize(record.source.license.status)})),el('p',t('materialsReview',{provisional:record.coverage.materialProvisional,unknown:record.coverage.materialUnknown})));

  if(markings){p.append(el('p',t(markings.audit.labelKey)),link(markings.audit.source,t('marks.source')));}else p.append(el('p',t(markingIssue?'marks.failed':'marks.absent')));

  if(pcbDetails)p.append(el('p',t('presentation.pcb')));else if(pcbIssue)p.append(el('p',t('presentation.failed')));

  if(decoration)p.append(el('p',t(decoration.object?'traces.contactIllustration':'traces.insufficientContacts')));

  if(metrics.hiddenOptionalNodes?.length)p.append(el('p',t('baseVariant',{count:metrics.hiddenOptionalMeshCount})));

  if(record.cadAudit||record.conversion?.justifiedDegenerateFaces)p.append(el('p',t('cad.degenerateDetails')));

  if(record.source.url)p.append(link(record.source.url,t('sourceModel')));for(const l of record.limitations)p.append(el('p',localize(l)));

  p.append(el('p',t('review.counts',{associations:bound.length,cards:bound.filter(c=>componentInfo(record,c).kind==='educational').length})));

  if(record.adaptiveEducation){const a=record.adaptiveEducation;p.append(el('p',t('review.recovery',{state:a.status,reason:onboardingReason(a.reason),cards:a.after?.educationalCards??0,covered:a.after?.coveredGroups??0,total:a.after?.relevantGroups??t('undetermined')})));}

  else p.append(el('p',t('review.noRecoveryAudit')));

  const node=$('#node-select').value,group=$('#component-group').value;

  $('#node-select').replaceChildren(...record.inventory.nodes.filter(n=>n.mesh!==null).map(n=>{const o=el('option',n.path.join(' / '));o.value=n.id;return o;}));

  const none=el('option',t('ui.use_selected_node'));none.value='';$('#component-group').replaceChildren(none,...record.inventory.nodes.filter(n=>n.mesh===null).map(n=>{const o=el('option',n.path.join(' / '));o.value=String(n.index);return o;}));

  if([...$('#node-select').options].some(o=>o.value===node))$('#node-select').value=node;if([...$('#component-group').options].some(o=>o.value===group))$('#component-group').value=group;

}

const ray=new THREE.Raycaster(),mouse=new THREE.Vector2();function hit(x,y){const r=canvas.getBoundingClientRect();mouse.set((x-r.left)/r.width*2-1,-(y-r.top)/r.height*2+1);scene.updateMatrixWorld(true);ray.setFromCamera(mouse,camera);const physical=meshes.filter(m=>m.visible);pcbDetails?.object.traverse(m=>{if(m.isMesh&&m.visible)physical.push(m);});return ray.intersectObjects(physical,false)[0];}

hoverHint=createComponentHover({

 resolve(point){if(!record||!metrics.ready||document.querySelector('dialog[open]'))return null;const node=hit(point.x,point.y)?.object.userData.catalogNodeId,id=selectionMap.byNode.get(node),entry=selectionMap.byId.get(id);return entry&&componentInfo(record,entry.component).kind==='educational'?entry.component:null;},

 show(component,point){const label=$('#component-hover'),r=canvas.getBoundingClientRect();label.textContent=componentHeading(record,component)+' ⓘ';label.hidden=false;label.style.left=Math.max(8,Math.min(r.width-label.offsetWidth-8,point.x-r.left+14))+'px';label.style.top=Math.max(8,Math.min(r.height-label.offsetHeight-8,point.y-r.top-36))+'px';},

 hide(){$('#component-hover').hidden=true;}

});

canvas.addEventListener('pointermove',e=>hoverHint.move(e));

// A mouse released after orbiting may already be stationary over a piece.

// Re-arm the same raycast/dwell; a real click below clears it when opening a card.

canvas.addEventListener('pointerup',e=>hoverHint.move(e));

for(const event of ['pointerdown','pointerleave','pointercancel','wheel'])canvas.addEventListener(event,()=>hoverHint.clear(),{passive:true});

window.addEventListener('blur',()=>hoverHint.clear());

$('#viewer-options').addEventListener('toggle',()=>hoverHint.clear());

const gesture=tapTracker(),orbitGate=orbitGestureGate();

canvas.addEventListener('pointerdown',e=>orbitGate.down(e),true);

canvas.addEventListener('pointermove',e=>{gesture.move(e);if(orbitGate.move(e))e.stopImmediatePropagation();},true);

canvas.addEventListener('pointerup',e=>orbitGate.up(e),true);

canvas.addEventListener('pointercancel',()=>orbitGate.cancel(),true);

canvas.addEventListener('pointerdown',e=>gesture.down(e));

canvas.addEventListener('pointermove',e=>gesture.move(e));

canvas.addEventListener('pointerup',e=>{if(!gesture.up(e)||!record||!metrics.ready)return;lastPick=null;const h=hit(e.clientX,e.clientY),id=h?.object.userData.catalogNodeId;

 if($('#review-mode').checked&&id){$('#node-select').value=id;message('#review-state','selectedNode',{id});}

 else {const component=selectionMap.byNode.get(id);if(component)selectComponent(component);else {closeCard();showNearby(e);if(!lastPick?.candidates.length){if(h)notifyNoInfo();else message('#viewer-message','viewerHelp');}}}});

canvas.addEventListener('pointercancel',()=>gesture.cancel());

function showNearby(e){

 const started=performance.now();

 const r=canvas.getBoundingClientRect(),point={x:e.clientX,y:e.clientY},radius=e.pointerType==='touch'?POINTER_POLICY.touchRadius:POINTER_POLICY.mouseRadius;

 const entries=[...selectionMap.byId.values()].filter(v=>v.targets.length).map(v=>{const b=new THREE.Box3();v.targets.forEach(m=>b.expandByObject(m));const p=projectedBounds(b);return {id:v.component.id,bounds:{left:p.left+r.left,right:p.right+r.left,top:p.top+r.top,bottom:p.bottom+r.top}};});

 const candidates=nearbyChoices(entries,point,radius,id=>componentHitPoints(id,Infinity)),panel=$('#nearby-selection');lastPick={point,radius,candidates,searchMs:performance.now()-started};

 if(!candidates.length){panel.hidden=true;return;}

 message('#viewer-message','viewerHelp');

 $('#nearby-choices').replaceChildren(...candidates.map(c=>{const b=el('button',componentHeading(record,selectionMap.byId.get(c.id).component));b.dataset.nearbyId=c.id;b.onclick=()=>selectComponent(c.id);return b;}));panel.hidden=false;

 panel.style.left=Math.min(Math.max(12,e.clientX-r.left),Math.max(12,r.width-260))+'px';panel.style.top=Math.max(8,Math.min(e.clientY-r.top+20,r.height-220))+'px';

}

let lastPick=null;$('#close-nearby').onclick=()=>{$('#nearby-selection').hidden=true;};



$('#reset').onclick=()=>fit();$('#top-view').onclick=()=>fit(true);document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))closeCard();});

function zoom(factor){if(!model)return;const offset=camera.position.clone().sub(controls.target);offset.setLength(THREE.MathUtils.clamp(offset.length()*factor,controls.minDistance,controls.maxDistance));camera.position.copy(controls.target).add(offset);controls.update();dirty=true;}$('#zoom-in').onclick=()=>zoom(.82);$('#zoom-out').onclick=()=>zoom(1/.82);

function normalizeSearch(s){return s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();}
function catalogDeleteButton(board){
 const button=el('button','');button.type='button';button.className='catalog-delete';button.hidden=!administratorAuthorized||board.deletionProtected===true;button.disabled=deletingModel;
 button.setAttribute('aria-label',t('delete.button')+' · '+board.identity.model);button.title=t('delete.button');
 button.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 10v7M14 10v7"/></svg>';
 button.onclick=event=>{event.stopPropagation();event.preventDefault();requestModelDeletion(board,true);};return button;
}
function openNameEntry(name){$('#education-consent').checked=false;if(typeof name==='string')$('#board-name').value=name;ui.open('catalog-dialog','tab-add');$('#board-name').focus();}

function renderCatalog(){const query=normalizeSearch($('#saved-search').value),filtered=catalogBoards.filter(b=>b.modelAvailable!==false&&normalizeSearch(b.identity.manufacturer+' '+b.identity.model).includes(query)),shown=filtered.slice(0,catalogLimit);

 $('#catalog').replaceChildren(...shown.map(b=>{const d=el('button','');d.type='button';d.className='catalog-item';d.dataset.boardId=b.id;if(record?.id===b.id)d.setAttribute('aria-current','true');d.onclick=()=>openBoard(b.id);const icon=el('span','');icon.className='catalog-symbol';icon.innerHTML='<svg class="icon" aria-hidden="true"><use href="#i-chip"/></svg>';const text=el('span','');text.append(el('strong',b.identity.model));text.className='catalog-copy';text.append(el('span',b.identity.manufacturer||t('unknown')),el('span',b.modelAvailable===false?t('onboard.dossier'):t('savedCards',{count:b.coverage.educationalCards||0})));const arrow=el('span','›');arrow.className='catalog-arrow';arrow.setAttribute('aria-hidden','true');d.append(icon,text,arrow);d.style.width='100%';const row=el('div','');row.className='catalog-row';row.append(d,catalogDeleteButton(b));return row;}));

 const incomplete=catalogBoards.filter(b=>b.modelAvailable===false&&normalizeSearch(b.identity.model).includes(query));$('#incomplete-attempts').hidden=!incomplete.length;$('#attempt-list').replaceChildren(...incomplete.map(b=>{const row=el('div',''),info=el('button',b.identity.model+' · '+t('onboard.dossier')),retry=el('button',t('name.startFresh'));row.className='catalog-row';info.onclick=()=>openBoard(b.id);retry.onclick=()=>openNameEntry(b.requestedName||b.identity.model);row.append(info,retry,catalogDeleteButton(b));return row;}));

 for(const row of document.querySelectorAll('#catalog .catalog-row')){
  const entry=operations.board(row.querySelector('[data-board-id]')?.dataset.boardId);
  if(entry?.job.status==='running')row.append(operationBadge(entry));
 }
 let pending=$('#catalog-operations');if(!pending){pending=el('section','');pending.id='catalog-operations';$('#catalog').before(pending);}
 pending.replaceChildren(...operations.running().filter(e=>!shown.some(b=>b.id===e.boardId)&&normalizeSearch(jobName(e.job)).includes(query)).map(e=>operationBadge(e,true)));
 if(!shown.length&&!pending.childElementCount)$('#catalog').append(el('p',t(catalogBoards.length?'noSearchResults':'emptyCatalog')));message('#catalog-count','catalogCount',{shown:shown.length,total:filtered.length});$('#catalog-more').hidden=shown.length>=filtered.length;

}

function operationBadge(entry,includeName=false){
 const button=el('button',(includeName?jobName(entry.job)+' · ':'')+t('ui.view_progress'));button.type='button';button.className='operation-badge';
 const clock=el('small','');clock.dataset.jobClock=entry.jobId;button.append(clock);
 button.onclick=()=>{ui.closeMenus();showOperation(entry);if(!entry.promise&&entry.job.status==='running')void track(entry.job,explorationEpoch,{open:false}).catch(error=>logError('preparation','follow_resume_failed',error));};return button;
}

$('#saved-search').oninput=()=>{catalogLimit=50;$('#saved-list-scroll').scrollTop=0;renderCatalog();};$('#catalog-more').onclick=()=>{catalogLimit+=50;renderCatalog();};

async function refreshCatalog(){
 const c=await api('/api/catalog');catalogBoards=c.boards;
 for(const entry of operations.running().filter(e=>e.jobId!==c.activeJob&&!e.promise)){
  try{const j=await api('/api/jobs/'+entry.jobId,undefined,{requestOperationId:entry.operationId});operations.update(j);if(lastJob?.id===j.id)showOperation(entry,{expand:false});}
  catch(error){logError('preparation','job_state_unavailable',error,{jobId:entry.jobId});}
 }
 if(c.activeJob){const j=await api('/api/jobs/'+c.activeJob);const entry=operations.update(j);if(!entry.promise&&j.status==='running')void track(j,explorationEpoch,{open:false,show:false}).catch(error=>logError('preparation','background_follow_interrupted',error));}
 renderCatalog();return c;
}

const desktopProcessing=matchMedia('(min-width:900px)'),uploadAnchor=document.createComment('camera-upload-home');$('#camera-upload').before(uploadAnchor);
function placeDesktopUpload(){const upload=$('#camera-upload');if(!$('#camera-empty').hidden)$('#camera-empty').append(upload);else uploadAnchor.after(upload);}
new MutationObserver(placeDesktopUpload).observe($('#camera-empty'),{attributes:true,attributeFilter:['hidden']});desktopProcessing.addEventListener('change',placeDesktopUpload);placeDesktopUpload();
const operationElapsed=el('p','');operationElapsed.id='operation-elapsed';$('#preparation-panel h3').after(operationElapsed);
const modelElapsed=el('p','');modelElapsed.id='model-availability-elapsed';operationElapsed.after(modelElapsed);
const operationEngine=el('p','');operationEngine.id='operation-engine';operationEngine.className='subtle';modelElapsed.after(operationEngine);
const browserRequirement=el('p','');browserRequirement.className='subtle';browserRequirement.dataset.i18n='job.browserRequired';message(browserRequirement,'job.browserRequired');$('#preparation-panel').append(browserRequirement);
function tickOperationTimes(){
 if(lastJob){const elapsed=operations.elapsed(lastJob),ms=lastJob.totalProcessingMs??(elapsed===null?null:elapsed+(lastJob.photoElapsedMs||0));operationElapsed.textContent=ms===null?'':t(lastJob.status==='running'?'progress.totalRunning':'progress.totalFinished',{seconds:Math.floor(ms/1000)});const ready=lastJob.timeUntilModelAvailableMs;modelElapsed.hidden=!Number.isFinite(ready);modelElapsed.textContent=Number.isFinite(ready)?t('progress.modelAvailableTime',{seconds:(ready/1000).toFixed(1)}):'';}
 for(const node of document.querySelectorAll('[data-job-clock]')){const entry=operations.get(node.dataset.jobClock);if(entry){const ms=operations.elapsed(entry.job);node.textContent=ms===null?'':t('flow.elapsed',{seconds:Math.floor(ms/1000)});}}
}
setInterval(tickOperationTimes,1000);
function showOperation(entry,{expand=true}={}){if(!entry)return;lastJob=entry.job;renderJob(entry.job);if(expand)ui.showProgress();}
function jobName(j){return j.request?.name||catalogBoards.find(b=>b.id===j.boardId)?.identity?.model||t('ui.preparation');}
function renderJob(j){
 if(photoRunning&&j.operationId!==photoOperation?.id)return;
 const status=normalizeStageStatus(j.status),outcome=completionKind(j);ui.progress(status);const terminal=['complete','partial','blocked','pending','preserved','not_needed','failed','interrupted','cancelled'];
 if(!photoRunning){if(status==='running'&&!j.trackingError)jobFacts.start(j.operationId||j.id);else jobFacts.stop();}
 const latest=new Map((j.events||[]).map(e=>[e.stage,{...e,status:normalizeStageStatus(e.status)}])),done=[...latest.values()].filter(e=>terminal.includes(e.status)).length;
 if(status==='running'&&!j.trackingError)$('#progress').removeAttribute('value');else{$('#progress').max=Math.max(1,latest.size);$('#progress').value=done;}
 const current=j.events?.at(-1),label=j.trackingError?t('job.reconnecting'):status==='running'?(current?onboardingStage(current.stage):t('preparing')):t('job.'+outcome);
 $('#preparation-current').removeAttribute('data-i18n');$('#preparation-current').textContent=jobName(j)+' · '+label;
 $('#job-state').removeAttribute('data-i18n');$('#job-state').textContent=label;
 const desktop=matchMedia('(min-width:900px)').matches,stages=$('#stages'),scroll=stages.scrollTop;
 const anchor=desktop?[...stages.children].find(n=>n.offsetTop+n.offsetHeight>=scroll):null,anchorKey=anchor?.dataset.stage,anchorOffset=anchor?anchor.offsetTop-scroll:0;
 stages.replaceChildren(...[...latest.values()].map(e=>{
  const state=status!=='running'&&['running','progress'].includes(e.status)?'interrupted':e.status;
  if(!desktop){const li=el('li',`${onboardingStage(e.stage)} · ${onboardingStatus(state)}`);if(e.detail)li.append(el('small',onboardingReason(e.detail)));if(e.route&&status==='running'&&['running','progress'].includes(e.status))li.append(el('small',t(e.route==='in_cloud'?'progress.cloud':e.route==='on_device'?'progress.nano':e.route==='hybrid_pending'?'progress.hybridPending':'progress.local')));if(e.algorithm||e.model)li.append(el('code',[e.algorithm,e.model].filter(Boolean).join(' · ')));return li;}
  const li=el('li','');li.dataset.stage=e.stage;const heading=el('strong',onboardingStage(e.stage)),badge=el('span',onboardingStatus(state));badge.className='stage-status';li.append(heading,badge);
  if(e.detail){const detail=onboardingReason(e.detail);if(detail!==e.detail||! /^[a-z0-9_:/.-]+$/i.test(detail))li.append(el('p',detail));}
  if(e.route||e.model){const engine=el('small',[e.route?t(e.route==='in_cloud'?'progress.cloud':e.route==='on_device'?'progress.nano':e.route==='hybrid_pending'?'progress.hybridPending':'progress.local'):null,e.model].filter(Boolean).join(' · '));engine.className='stage-engine';li.append(engine);}
  if(resources['progress.algorithm.'+e.algorithm])li.append(el('small',t('progress.algorithm.'+e.algorithm)));
  return li;
 }));
 if(desktop){const retained=[...stages.children].find(n=>n.dataset.stage===anchorKey);stages.scrollTop=retained?retained.offsetTop-anchorOffset:scroll;}
 browserRequirement.hidden=status!=='running';if(status!=='running')operationEngine.textContent='';readyButton.hidden=!j.modelReady?.persisted||record?.id===j.boardId&&metrics.ready;readyButton.onclick=()=>openReadyJob(j);tickOperationTimes();
 for(const button of cancelJobButtons){button.hidden=!['running','cancelling'].includes(j.status);button.disabled=j.status==='cancelling';message(button,j.status==='cancelling'?'job.cancelling':'job.cancel');}
 if(j.trackingError||j.status!=='running')$('#preparation-status .spinner').hidden=true;
}

const cancelJobButton=el('button','');cancelJobButton.type='button';cancelJobButton.className='text-button';cancelJobButton.hidden=true;message(cancelJobButton,'job.cancel');$('#preparation-cancel-slot').append(cancelJobButton);
const cancelPanelButton=cancelJobButton.cloneNode(true);cancelPanelButton.id='cancel-processing';$('#preparation-panel h3').after(cancelPanelButton);
const cancelPhotoButton=cancelJobButton.cloneNode(true);cancelPhotoButton.id='cancel-photo-processing';$('.photo-panel-heading').append(cancelPhotoButton);const cancelJobButtons=[cancelJobButton,cancelPanelButton,cancelPhotoButton];
async function cancelTrackedJob(job,entry){
 entry.controller?.abort(cancellationError());
 let state=await api('/api/jobs/'+job.id+'/cancel',{}, {requestOperationId:entry.operationId});operations.update(state);lastJob=state;renderJob(state);
 while(['running','cancelling'].includes(state.status)){await new Promise(resolve=>setTimeout(resolve,600));state=await api('/api/jobs/'+job.id,undefined,{requestOperationId:entry.operationId});operations.update(state);lastJob=state;renderJob(state);}
 jobFacts.stop(entry.operationId);photoFacts.stop(entry.operationId);operationEngine.textContent='';ui.settle();await refreshCatalog();return state;
}
const cancelProcessing=async()=>{
 const photo=photoRunning?photoOperation:null,entry=photo?operations.all().find(e=>e.operationId===photo.id&&['running','cancelling'].includes(e.job.status)):lastJob&&operations.get(lastJob.id),job=entry?.job;if(!photo&&!entry)return;
 for(const button of cancelJobButtons)button.disabled=true;
 try{
  if(photo){photo.cancelled=true;photo.controller?.abort(cancellationError());photo.awaitingSavedChoice=false;message('#capture-status',job?'job.cancelling':'job.cancelled');photoFacts.stop(photo.id);logEvent('recognition','photo_operation_cancelled',{operationId:photo.id,externalCloudRequestMayContinue:Object.values(photo.calls).some(c=>c.source==='in_cloud'&&(c.status==='running'||c.externalRequestMayContinue)),consumedCallsRetained:true},'INFO',{operationId:photo.id});}
  if(job){if(photoOperation?.id===entry.operationId){photoOperation.cancelled=true;photoOperation.controller?.abort(cancellationError());}await cancelTrackedJob(job,entry);}
 }catch(error){logError('preparation','cancellation_failed',error,{jobId:job?.id});diagnostic(error,'preparation','#job-state');}
 finally{for(const button of cancelJobButtons)button.disabled=false;}
};
for(const button of cancelJobButtons)button.onclick=cancelProcessing;
const earlyOpenedJobs=new Set();
const readyButton=document.createElement('button');readyButton.type='button';readyButton.className='text-button';readyButton.hidden=true;readyButton.dataset.i18n='progress.openReadyModel';message(readyButton,'progress.openReadyModel');$('#preparation-open-slot').append(readyButton);
$('#show-preparation').onclick=()=>{if(photoOperation&&!operations.all().some(e=>e.operationId===photoOperation.id)){if(document.body.dataset.screen!=='camera')setScreen('camera',true,{startCamera:false});$('#camera-action-bar').hidden=false;collapsePhotoPanel(false);}else ui.showProgress();};
async function openReadyJob(j){if(!j?.modelReady?.persisted)return;earlyOpenedJobs.add(j.id);await openBoard(j.boardId);}
async function refreshEnrichedRecord(j){
 if(record?.id!==j.boardId||!metrics.ready)return;
 const expected=record,view=generation,fresh=await api('/api/boards/'+j.boardId,undefined,{requestOperationId:j.operationId});
 if(record!==expected||generation!==view||fresh.run?.id!==j.id||fresh.inventory?.sourceHash!==record.inventory?.sourceHash)return;
 const signature=JSON.stringify([fresh.components,fresh.review,fresh.completion]);if(signature===JSON.stringify([record.components,record.review,record.completion]))return;
 const id=selected,expanded=$('#card').classList.contains('expanded'),minimized=$('#card').classList.contains('minimized'),scroll=$('.card-scroll').scrollTop;
 record=fresh;renderRecord();if(id){selectComponent(id,true);$('#card').classList.toggle('expanded',expanded);$('#card').classList.toggle('minimized',minimized);$('#card-details').hidden=!expanded;$('.card-scroll').scrollTop=scroll;ui.placeCard();}dirty=true;
}
async function track(job,epoch=explorationEpoch,{open=true,onProgress=()=>{},workflow=null,show=true}={}){
 if(!job.operationId)job=await api('/api/jobs/'+job.id);
 const entry=operations.update(job);if(entry.promise){if(show)showOperation(entry);return entry.promise;}
 entry.controller??=new AbortController();entry.onProgress=onProgress;entry.show=show;entry.trackingError=null;let lastLoggedState=null,lastModelUpdate=null;
 const boundAPI=(url,data,options={})=>api(url,data,{...options,requestOperationId:entry.operationId});
 const progress=j=>{
  if(entry.controller.signal.aborted)return;
  operations.update(j);entry.trackingError=null;lastJob=j;
  const state=JSON.stringify([j.status,j.events?.at(-1),j.modelReady]),changed=state!==lastLoggedState;
  if(changed){lastLoggedState=state;logEvent('preparation','job_progress',{jobId:j.id,operationId:j.operationId,status:j.status,stage:j.events?.at(-1)?.stage,error:j.error},'INFO',{operationId:j.operationId});safePresentation(renderCatalog);}
  if(changed){safePresentation(()=>renderJob(j));if(epoch===explorationEpoch)safePresentation(()=>entry.onProgress(j));}
  if(j.modelReady?.persisted&&photoRunning&&photoOperation?.id===j.operationId){capturedBoardId=j.boardId;$('#open-capture-model').hidden=record?.id===j.boardId;message('#open-capture-model','progress.openReadyModel');}
  const revision=j.modelReady?.updatedUTC;
  if(revision&&revision!==lastModelUpdate&&!entry.refreshing){lastModelUpdate=revision;entry.refreshing=refreshEnrichedRecord(j).catch(error=>logError('presentation','enriched_cards_refresh_failed',error)).finally(()=>entry.refreshing=null);}
 };
 progress(entry.job);if(show){if(photoRunning&&photoOperation?.id===entry.operationId)$('#camera-action-bar').hidden=true;ui.showProgress();}
 const run=async()=>{
  try{
   let j;
   for(;;){
    try{j=await followExistingJob(entry.job,{api:boundAPI,transport:entry.transport,active:()=>!entry.controller.signal.aborted,onProgress:progress,onRecovery:(event,details)=>{logEvent('preparation',event,details,'WARNING',{operationId:entry.operationId});safePresentation(()=>message('#job-state','job.reconnecting'));},execute:(work,current)=>executeEvidenceWork(work,runtimeConfig,{signal:entry.controller.signal,beforeCloudCall:cloudCallGuard(runtimeConfig,workflow||entry.operationId||current.id),onAttempt:a=>{if(lastJob?.id===job.id){operationEngine.textContent=t(a.source==='on_device'?'progress.nano':'progress.cloud')+(a.model?' · '+a.model:'')+' · '+onboardingStatus(a.status==='completed'?'complete':a.status==='partial'?'partial':a.status==='failed'?'failed':'running');}return boundAPI('/api/jobs/'+job.id+'/evidence-trace',{trace:{callId:a.callId,generationAttempts:a.generationAttempts,source:a.source,route:a.source,model:a.model,modelVersion:a.modelVersion,startedUTC:a.startedUTC,status:a.status,error:a.error,failureKind:a.failureKind,inferenceSource:a.inferenceSource,inferenceMs:a.inferenceMs,initializationMs:a.initializationMs,totalMs:a.totalMs,stage:work.kind,usageMetadata:a.usageMetadata}}).catch(()=>{});}})});break;}
    catch(error){
     if(entry.controller.signal.aborted)return;
     if(error.message!=='job_communication_interrupted'&&!transientCommunication(error))throw error;
     entry.trackingError=error;safePresentation(()=>renderJob({...entry.job,trackingError:true}));await new Promise(resolve=>setTimeout(resolve,10000));
    }
   }
   if(!j||entry.controller.signal.aborted)return;progress(j);if(j.status==='cancelled')return j;
   await refreshEnrichedRecord(j);
   logEvent('persistence','job_result_available',{jobId:j.id,boardId:j.boardId,modelAvailable:j.modelAvailable,persistence:j.persistence,recovered:!!j.recovered},'INFO',{operationId:entry.operationId});
   try{await refreshCatalog();}catch(error){logError('presentation','catalog_refresh_unavailable',error,{boardId:j.boardId});}
   if(open&&!entry.controller.signal.aborted&&!earlyOpenedJobs.has(j.id)&&epoch===explorationEpoch){await openBoard(j.boardId);}
   return j;
  }catch(error){entry.trackingError=error;safePresentation(()=>{renderJob({...entry.job,trackingError:entry.job.status==='running'});diagnostic(error,error.stage||'preparation','#job-state');});throw error;}
  finally{entry.promise=null;jobFacts.stop(entry.operationId||job.id);if(entry.job.status!=='running')ui.settle();safePresentation(renderCatalog);}
 };
 entry.promise=run();return entry.promise;
}

function identityResult(r,name=$('#board-name').value){
 lastIdentity=r;const d=$('#identity-result');d.replaceChildren(el('p',r.status==='identified'?t('identifiedName'):r.status==='ambiguous'?t('ambiguousName'):t('unknownName')));
 const previous=r.previousJob,canResume=previous?.status==='running',add=(label,action)=>{const button=el('button',label);button.onclick=async()=>{const epoch=explorationEpoch;button.disabled=true;clearErrorDetails();try{await action(epoch);}catch(error){if(epoch===explorationEpoch){ui.open('catalog-dialog','tab-add');fail(error);}}finally{button.disabled=false;}};d.append(button);};
 if(canResume){
  add(t('name.followJob'),async epoch=>{await track(previous,epoch);});
 }
 for(const c of r.candidates||[]){
  if(c.saved&&c.modelAvailable===false&&canResume&&previous.boardId===c.id)continue;
  add(c.saved?t(c.modelAvailable===false?'name.startFresh':'onboard.openSaved'):t('prepareModel',{manufacturer:c.manufacturer,model:c.model}),async epoch=>{
   if(c.saved&&c.modelAvailable!==false)return openBoard(c.id);
   const job=await api('/api/onboard',{name:c.saved?c.requestedName||name:[c.manufacturer,c.model].filter(Boolean).join(' ')});await track(job,epoch);
  });
 }
 if(!(r.candidates||[]).length&&!canResume)for(const candidate of r.discoveredNames?.length?r.discoveredNames:[name])add(t('onboard.searchDocuments',{name:candidate}),async epoch=>track(await api('/api/onboard',{name:candidate}),epoch));
}
$('#name-form').onsubmit=async e=>{e.preventDefault();beginOperation('preparation',{entry:'name',mode:'fresh',priorResultsReused:false,cacheHit:false});const epoch=explorationEpoch,button=e.target.querySelector('button'),educationConsent=$('#education-consent').checked;lastIdentity=null;clearErrorDetails();try{button.disabled=true;const found=await api('/api/identify',{name:$('#board-name').value});if(found.status==='identified'&&found.candidates.length===1&&found.candidates[0].saved&&found.candidates[0].modelAvailable!==false){logEvent('catalog','saved_model_reused',{id:found.candidates[0].id,entry:'name',mode:'catalog_reuse',priorResultsReused:true,cacheHit:true});await openBoard(found.candidates[0].id);}else if(found.previousJob?.status==='running')await track(await api('/api/jobs/'+found.previousJob.id),epoch);else if(found.status==='ambiguous')identityResult(found);else await track(await api('/api/onboard',{name:$('#board-name').value,educationConsent}),epoch);}catch(e){if(epoch===explorationEpoch)fail(e);}finally{button.disabled=false;}};
$('#board-name').addEventListener('input',()=>{$('#education-consent').checked=false;});
$('#tab-add').addEventListener('click',()=>{$('#education-consent').checked=false;});

function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}

$('#manual-form').onsubmit=async e=>{e.preventDefault();beginOperation('preparation',{entry:'manual',mode:'fresh'});const educationConsent=$('#education-consent').checked;$('#education-consent').checked=false;const epoch=explorationEpoch,button=e.target.querySelector('button');try{button.disabled=true;const form=new FormData(e.target),file=form.get('asset');if(file.size>80*1024*1024)throw Error('maxFile');const kind=file.name.toLowerCase().endsWith('.glb')?'glb':'step';const b=Object.fromEntries(form);delete b.asset;b.kind=kind;b.educationConsent=educationConsent;b.base64=base64(new Uint8Array(await file.arrayBuffer()));await track(await api('/api/manual',b),epoch);}catch(e){if(epoch===explorationEpoch)fail(e);}finally{button.disabled=false;}};

async function review(patch){if(!record||!metrics.ready)throw Error('openFirst');const id=record.id,epoch=explorationEpoch;try{await api(`/api/boards/${id}/review`,{revision:record.review.revision,...patch});if(epoch!==explorationEpoch)return;await openBoard(id);if(epoch===explorationEpoch)message('#review-state','reviewSaved');}catch(e){if(epoch===explorationEpoch)throw e;}}

$('#material-form').onsubmit=async e=>{e.preventDefault();try{await review({material:{...Object.fromEntries(new FormData(e.target)),nodeId:$('#node-select').value}});}catch(e){fail(e);}};

$('#component-form').onsubmit=async e=>{e.preventDefault();try{const c=Object.fromEntries(new FormData(e.target)),group=$('#component-group').value;

  const nodeIds=group===''?[$('#node-select').value]:record.inventory.nodes.filter(n=>n.mesh!==null&&n.chain.includes(Number(group))).map(n=>n.id);

  if(!c.description.trim()&&!c.descriptionEN.trim())throw Error('descriptionNote');await review({component:{id:c.id,label:c.label,description:c.description||c.descriptionEN,sourceLanguage:c.description?'es':'en',translations:{es:{label:c.label,description:c.description},en:{label:c.labelEN||c.label,description:c.descriptionEN}},nodeIds,sources:[{url:c.source,status:'user_supplied_unverified'}]}});}catch(e){fail(e);}};

let elapsedTimer=null,photoOperation=null,photoCloudPreference=null;
const cloudConfigured=()=>runtimeConfig.cloudEnabled===true&&!!runtimeConfig.firebase?.apiKey&&!!runtimeConfig.appCheck?.siteKey;
function resetPhotoCloudChoice(){$('#cloud-consent').checked=cloudConfigured()&&photoCloudPreference!==false;}

let photoObservation=null,photoGeneration=0,pendingPhoto=null,photoRunning=false,activePhotoInference=null,currentPhotoSHA=null;
function photoStageHeading(stage){
 const key=stage==='store'?'flow.stageSaving':['education','electrical_education','educational_review','educational_verification','region_identity'].includes(stage)?'flow.stageEducation':stage==='components'||stage==='component_proposals'||stage==='physical_regions'?'flow.stageComponents':['appearance','backside_selection','enrichment_sources'].includes(stage)?'flow.stageEnrichment':stage==='model'||stage.startsWith('reconstruction')||stage.startsWith('technical_')?'flow.stageGeneration':['discovery','documents','resources','evidence_sources','documentary_identity','identity_document_research'].includes(stage)?'flow.stageResearch':'flow.stageIdentification';
 message('#camera-action-bar .photo-panel-heading strong',key);
}

const savedPhotoChoice=el('p','');savedPhotoChoice.id='saved-photo-choice';savedPhotoChoice.hidden=true;message(savedPhotoChoice,'job.savedChoice');
const regenerateCapture=el('button','');regenerateCapture.type='button';regenerateCapture.id='regenerate-capture';regenerateCapture.hidden=true;message(regenerateCapture,'job.regeneratePhoto');$('#open-capture-model').after(savedPhotoChoice,regenerateCapture);

function photoBar(state){
 const bar=$('#camera-action-bar');bar.dataset.state=state;bar.hidden=state==='idle';
 const authorized=photoOperation?.consent===true;
 if(state==='consent'||state==='idle')message('#camera-action-bar .photo-panel-heading strong','flow.panelTitle');
 if(state==='processing'){photoStageHeading('identification');photoFacts.start(photoOperation?.id);}
 if(state==='result'){
  message('#camera-action-bar .photo-panel-heading strong',photoOperation?.resultHeading||'flow.resultFinished');
  if(Number.isFinite(photoOperation?.finalElapsedMs))message('#photo-elapsed','flow.finalElapsed',{seconds:(photoOperation.finalElapsedMs/1000).toFixed(2)});
 }
 const choose=state==='result'&&photoOperation?.awaitingSavedChoice===true;$('#regenerate-capture').hidden=!choose;$('#saved-photo-choice').hidden=!choose;if(choose){message('#open-capture-model','onboard.openSaved');ui.minimizeProgress();}
 $('#photo-consent').hidden=state!=='consent'&&(authorized||runtimeConfig.cloudEnabled!==true||state!=='result'||photoObservation?.status==='identified');
 $('#photo-consent .check').hidden=authorized;$('#cloud-consent').disabled=!cloudConfigured()||state==='processing';message('#authorize-photo','flow.startRecognition');
 $('.capture-controls').hidden=['consent','processing','result'].includes(state);$('#camera-upload').hidden=state!=='idle';
 if(state!=='processing'){$('#camera-busy').hidden=true;delete bar.dataset.phase;clearInterval(elapsedTimer);photoFacts.stop();}
 if(state==='consent')$('#photo-actions').hidden=true;
}
function collapsePhotoPanel(collapsed){
 $('#camera-action-bar').classList.toggle('minimized',collapsed);$('#photo-panel-content').hidden=collapsed;
 const button=$('#photo-panel-toggle');button.removeAttribute('data-i18n');button.setAttribute('aria-expanded',String(!collapsed));button.textContent=collapsed?'▢':'−';button.title=button.ariaLabel=t(collapsed?'flow.restorePanel':'flow.minimizePanel');
}
for(const id of ['photo-identity','photo-consent','photo-elapsed','capture-status','camera-busy','photo-actions','open-capture-model','photo-guidance','photo-manual','saved-photo-choice','regenerate-capture'])$('#photo-panel-content').append($('#'+id));
function waitingFactsPanel(parent){
 const panel=el('aside'),title=el('strong'),body=el('p');panel.className='waiting-facts';panel.hidden=true;panel.setAttribute('aria-live','off');panel.append(title,body);$(parent).append(panel);
 panel.dataset.factsFor=parent==='#preparation-panel'?'job':'photo';
 // Reuse the existing responsive reparenting mechanism: facts are independent
 // of the scrolling details on desktop and remain inline on small screens.
 const place=()=>{(desktopProcessing.matches?document.body:$(parent)).append(panel);};desktopProcessing.addEventListener('change',place);place();
 return createWaitingFacts({facts:waitingFacts.facts,onChange:fact=>{panel.hidden=!fact;if(fact){message(title,'flow.didYouKnow');body.textContent=fact[locale()]||fact.en;}}});
}
const photoFacts=waitingFactsPanel('#photo-panel-content'),jobFacts=waitingFactsPanel('#preparation-panel');
onLocaleChange(()=>{photoFacts.refresh();jobFacts.refresh();collapsePhotoPanel($('#camera-action-bar').classList.contains('minimized'));if(lastJob)renderJob(lastJob);});
$('#photo-panel-toggle').onclick=()=>collapsePhotoPanel(!$('#photo-panel-content').hidden);
function showPhotoIdentity(identity){if(!['identified','partial'].includes(identity?.status))return;logEvent('recognition','identity_received',{status:identity.status,manufacturer:identity.manufacturer,model:identity.model});$('#photo-identity').hidden=false;message('#photo-identity',identity.status==='partial'?'flow.candidate':'flow.identified',{board:identityResearchName(identity)});}

resetPhotoCloudChoice();photoBar('idle');collapsePhotoPanel(false);

function invalidatePhoto(){clearInterval(elapsedTimer);$('#camera-busy').hidden=true;$('#preparation-status').hidden=true;$('#photo-identity').hidden=true;$('#photo-elapsed').textContent='';currentPhotoSHA=null;photoOperation=null;resetPhotoCloudChoice();photoBar('idle');collapsePhotoPanel(false);photoGeneration++;pendingPhoto=null;photoRunning=false;capturedBoardId=null;$('#open-capture-model').hidden=true;$('#regenerate-capture').hidden=true;$('#saved-photo-choice').hidden=true;$('#photo-manual').hidden=true;}

function publishPhotoObservation(){if(photoObservation)$('#photo-result').textContent=JSON.stringify(photoObservation,null,2);}

async function processCapturedPhoto(file,{source='uploaded_photo',explicitStart=false}={}){
 const busy=operations.running()[0];if(busy){showOperation(busy);message('#capture-status','job.alreadyRunning');return;}
 if(photoRunning){$('#show-preparation').click();return;}
 if(!explicitStart||!photoOperation||photoOperation.cancelled||photoOperation.id!==operationContext().operationId){photoOperation={id:beginOperation('recognition',{source,event:'photo_selected',mode:'fresh',priorResultsReused:false,cacheHit:false}),startedUTC:new Date().toISOString(),consent:false,decided:false,localFailed:false,calls:{}};resetPhotoCloudChoice();$('#photo-identity').hidden=true;$('#photo-elapsed').textContent='';photoObservation=null;collapsePhotoPanel(false);}
 const operation=photoOperation;operation.controller??=new AbortController();

 const consentCapture=await createCapture(new Uint8Array(await file.arrayBuffer()),file.type);pendingPhoto={file,source};
 if(currentPhotoSHA!==consentCapture.sha256){$('#photo-identity').hidden=true;$('#photo-elapsed').textContent='';photoObservation=null;collapsePhotoPanel(false);}currentPhotoSHA=consentCapture.sha256;

 if(!explicitStart||!operation.decided){photoBar('consent');message('#capture-status','flow.choose');return;}
 operation.processingStartedUTC??=new Date().toISOString();operation.processingStartedAt??=performance.now();logEvent('recognition','photo_processing_started',{source,operationId:operation.id,cloudConsent:operation.consent});

 clearInterval(elapsedTimer);const elapsedStart=performance.now();elapsedTimer=setInterval(()=>message('#photo-elapsed','flow.elapsed',{seconds:Math.floor((performance.now()-elapsedStart)/1000)}),1000);

 let phase='identification';clearErrorDetails();
 const epoch=explorationEpoch,photoToken=++photoGeneration,started=performance.now(),stale=()=>photoOperation!==operation||photoToken!==photoGeneration;pendingPhoto={file,source};photoBar('processing');photoObservation=null;photoRunning=true;$('#photo-actions').hidden=true;$('#photo-guidance').hidden=true;capturedBoardId=null;$('#open-capture-model').hidden=true;message('#capture-status','release.identifying');$('#camera-busy').hidden=false;

 $('#preparation-status').hidden=false;$('#preparation-status .spinner').hidden=false;readyButton.hidden=true;
 message('#preparation-current','release.identifying');for(const button of cancelJobButtons){button.hidden=false;button.disabled=false;message(button,'job.cancel');}
 const photoAPI=async(url,data)=>{checkCancellation(operation.controller.signal);const result=await api(url,data,{requestOperationId:operation.id});checkCancellation(operation.controller.signal);return result;};
 const startPhotoJob=async(url,data)=>{checkCancellation(operation.controller.signal);const job=await api(url,data,{requestOperationId:operation.id});const entry=operations.update(job);entry.controller=operation.controller;if(operation.cancelled){await cancelTrackedJob(job,entry);throw cancellationError();}return job;};
 try{

  // A retake may replace the UI while the SDK's bounded Cloud request settles.

  // Serialize transports and read the allowance afterwards; never spend twice

  // from the same stale session counter or run inference on live video frames.

  if(activePhotoInference)await activePhotoInference.catch(()=>{});checkCancellation(operation.controller.signal);if(stale())return;

  let config=runtimeConfig.firebase?runtimeConfig:null; // Operator-supplied public web configuration, not a user engine choice.

  if(!config){try{config=JSON.parse($('#firebase-config').value);}catch{}}

  const workflow=operation.id,inputCapture=await createCapture(new Uint8Array(await file.arrayBuffer()),file.type);const consent=operation.consent===true,used=cloudBudgetSnapshot(runtimeConfig,workflow).sessionCalls,allowance=runtimeConfig.privateTesting||runtimeConfig.maxCloudCallsPerSession===null?Infinity:(runtimeConfig.maxCloudCallsPerSession??60);

  const request=identifyPhotoAutomatically(file,{config,cloudConsent:runtimeConfig.cloudEnabled===true&&consent,cloudUsed:used>=allowance,withComponents:true,signal:operation.controller.signal,skipLocal:consent&&operation.localFailed,beforeCloudCall:cloudCallGuard(runtimeConfig,workflow),onProgress:a=>{recordAttempt(operation.calls,a,a.task);safePresentation(()=>{if(!stale()&&!operation.cancelled){if(a.task==='identity'&&['identified','partial'].includes(a.status)){showPhotoIdentity(a.identity);return;}if(a.source==='on_device'&&a.status==='failed')operation.localFailed=true;$('#camera-action-bar').dataset.phase=a.phase==='initialization'?'initialization':a.task||'identity';message('#capture-status','flow.stage',{stage:t(a.phase==='initialization'?'flow.initialization':a.task==='components'?'flow.components':'flow.identity'),engine:a.source==='on_device'?'Gemini Nano':a.model||'Gemini Cloud'});$('#preparation-current').removeAttribute('data-i18n');$('#preparation-current').textContent=$('#capture-status').textContent;}});}});activePhotoInference=request;

  let observation;try{observation=await request;checkCancellation(operation.controller.signal);}finally{if(activePhotoInference===request)activePhotoInference=null;}

  if(stale())return;showPhotoIdentity(observation.validation?.identity);observation.inputKind=source;observation.operation={id:operation.id,startedUTC:operation.startedUTC,processingStartedUTC:operation.processingStartedUTC,mode:'fresh',priorResultsReused:false,cacheHit:false,consent:{operationId:operation.id,granted:consent,recordedUTC:operation.consentUTC||null}};observation.inferenceUsage=summarizeUsage(operation.calls,operation.id);observation.cloudCalls=observation.inferenceUsage.cloudCalls;observation.localCalls=observation.inferenceUsage.localCalls;observation.costUSD=observation.inferenceUsage.estimatedCostUSD;photoObservation=observation;publishPhotoObservation();

  if(observation.status!=='identified'&&!canResearchPhoto(observation)){if(observation.error||observation.validation?.valid===false)diagnostic(Error(observation.error||'invalid_response_contract'),'identification');const needsConsent=observation.route.reason==='photoAuto.consentMissing';photoBar(needsConsent?'consent':'result');$('#photo-actions').hidden=needsConsent;message('#capture-status',photoOutcome(observation)|| (observation.route.reason==='photoAuto.consentMissing'?'delivery.consent':observation.status==='ambiguous'||observation.status==='partial'?'delivery.ambiguous':'release.photoBlocked'),{reason:observation.validation?.identity?.limitations?.join(' ')||errorText(observation.error||observation.route.reason)});$('#photo-manual').hidden=true;$('#photo-guidance').hidden=!observation.validation?.valid||observation.validation.boardPresence==='absent';return;}

  phase='preparation';const pixelAt=performance.now();observation.verification=await photoAPI('/api/photo/verify',{mimeType:inputCapture.mimeType,base64:inputCapture.base64,sha256:inputCapture.sha256,proposals:observation.proposals});observation.timingsMs.componentVerification=performance.now()-pixelAt;

  phase='persistence';const handoff=await photoAPI('/api/photo/save',{mimeType:inputCapture.mimeType,base64:inputCapture.base64,sha256:inputCapture.sha256,observation});observation.storage=handoff;

  $('#photo-actions').hidden=true;$('#photo-manual').hidden=true;message('#capture-status',canResearchPhoto(observation)?'flow.research':'delivery.catalogue');

  phase='preparation';const preparationStart=performance.now(),photoTrack=async job=>{checkCancellation(operation.controller.signal);const followed=await track(job,epoch,{open:false,workflow,onProgress:j=>{if(stale())return;observation.preparation=j;publishPhotoObservation();const e=j.events.at(-1);if(e){photoStageHeading(e.stage);$('#camera-action-bar').dataset.phase=e.stage;message('#capture-status','delivery.stage',{stage:e.detail?onboardingReason(e.detail):onboardingStage(e.stage),status:onboardingStatus(normalizeStageStatus(j.status)!=='running'&&['running','progress'].includes(e.status)?'interrupted':e.status)});}}});if(operation.cancelled||followed?.status==='cancelled')throw cancellationError();return followed;};

  observation.catalogue=await resolvePhotoIdentity(observation,{identify:async name=>photoAPI('/api/identify',{name}),open:async id=>{checkCancellation(operation.controller.signal);capturedBoardId=id;},prepareKnown:async id=>{capturedBoardId=(await photoTrack(await startPhotoJob('/api/import',{profileId:id,educationConsent:consent})))?.boardId;},prepareNew:async name=>{capturedBoardId=(await photoTrack(await startPhotoJob('/api/onboard',{name,captureId:observation.storage.id,educationConsent:consent,photoElapsedMs:performance.now()-operation.processingStartedAt})))?.boardId;}});

  if(observation.catalogue?.status==='cache'){operation.awaitingSavedChoice=true;operation.savedBoardId=capturedBoardId;observation.catalogue.status='saved_model_choice_pending';logEvent('catalog','saved_model_choice_offered',{boardId:capturedBoardId,operationId:operation.id});}
  observation.timingsMs.cataloguePreparation=performance.now()-preparationStart;observation.savedBoardId=capturedBoardId;

  if(stale())return;

  if(!capturedBoardId){message('#capture-status','delivery.ambiguous');$('#photo-actions').hidden=false;$('#photo-guidance').hidden=false;return;}

  phase='presentation';const saved=await photoAPI('/api/boards/'+capturedBoardId);observation.documentaryIdentity=saved.onboarding?.discovery?.photoResearch||null;if(observation.documentaryIdentity?.status==='supported')showPhotoIdentity(saved.identity);if(saved.modelAvailable===false){const cause=saved.onboarding?.stages?.find(s=>s.error)||saved.onboarding?.stages?.find(s=>s.status==='blocked');diagnostic(Object.assign(Error(cause?.reason||'preparation_incomplete'),{cause:cause?.error,stage:cause?.name,stages:saved.onboarding?.stages}),'preparation');}$('#open-capture-model').hidden=false;message('#open-capture-model',saved.modelAvailable===false?'delivery.openDocumentation':'release.exploreModel');

  operation.resultHeading=saved.modelAvailable===false?'flow.resultDocumentation':saved.completion?.onboarding==='complete'?'flow.resultAvailable':'flow.resultPartial';
  message('#capture-status','delivery.verifying');const verificationStart=performance.now(),capture=await createCapture(new Uint8Array(await file.arrayBuffer()),file.type);

  const verification=observation.verification;if(stale())return;

  const components=[...saved.components.filter(c=>!saved.review.components.some(m=>m.id===c.id)),...saved.review.components],bindings=bindPhotoComponents(observation.proposals,components),cards={};

  for(const p of bindings){const c=components.find(c=>c.id===p.componentId);if(!c||componentInfo(saved,c).kind==='none')continue;Object.defineProperty(cards,p.id,{enumerable:true,get:()=>({photoProposalId:p.id,...educationalCard(saved,c),label:componentHeading(saved,c),sources:c.sources,informationKind:componentInfo(saved,c).kind,reviewStatus:componentInfo(saved,c).review,statusText:t('delivery.proposal'),confidence:{identity:t('delivery.identityBasis'),association:t('delivery.pixelBasis')}})});}

  observation.verification=verification;observation.bindings=bindings;observation.evidenceTrace=photoEvidenceTrace(observation.proposals,verification,bindings,components,Object.keys(cards));$('#photo-guidance').hidden=observation.evidenceTrace.counts.displayed>0;observation.visibleCount=cameraExperience.applyProposals(verification,bindings,cards,observation);observation.timingsMs.cardBinding=performance.now()-verificationStart;logEvent('recognition','component_verification_completed',{counts:observation.evidenceTrace.counts,timingsMs:observation.timingsMs});

  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));if(stale())return;observation.timingsMs.captureToRectangles=performance.now()-started;publishPhotoObservation();message('#capture-status',saved.identity?.status==='partial'?'flow.researchPending':saved.modelAvailable===false?'delivery.documentationOnly':'delivery.finished',{board:saved.identity.model,count:observation.visibleCount,total:observation.proposals.length});

 }catch(e){if(!stale()){operation.resultHeading=operation.cancelled?'job.cancelled':'flow.resultFailed';$('#photo-actions').hidden=false;const stage=e.stage||phase;if(photoObservation){photoObservation.flowError=e.message;photoObservation.errorStage=stage;safePresentation(publishPhotoObservation);}safePresentation(()=>{if(operation.cancelled)message('#capture-status','job.cancelled');else{message('#capture-status','error.'+stage,{reason:errorText(e)});diagnostic(e,stage);}});}}

 finally{if(!stale()){

   $('#camera-busy').hidden=true;safePresentation(()=>ui.settle());
   if(!operation.cancelled&&!photoObservation?.flowError)photoStageHeading('store');

   if(photoObservation){try{const capture=await createCapture(new Uint8Array(await file.arrayBuffer()),file.type);photoObservation.storage=await api('/api/photo/save',{mimeType:capture.mimeType,base64:capture.base64,sha256:capture.sha256,captureId:photoObservation.storage?.id,observation:photoObservation});}catch(e){photoObservation.storageError=e.message;safePresentation(()=>{message('#capture-status','error.persistence',{reason:errorText(e)});diagnostic(e,'persistence');});}safePresentation(publishPhotoObservation);}

   clearInterval(elapsedTimer);elapsedTimer=null;photoRunning=false;
   operation.finalElapsedMs=performance.now()-operation.processingStartedAt;for(const button of cancelJobButtons)button.hidden=true;operationEngine.textContent='';
   if(!stale()){photoBar('result');$('#photo-actions').hidden=false;$('#preparation-current').removeAttribute('data-i18n');$('#preparation-current').textContent=$('#capture-status').textContent;if(operation.cancelled){message('#capture-status','job.cancelled');message('#preparation-current','job.cancelled');$('#open-capture-model').hidden=true;$('#regenerate-capture').hidden=true;}}
   if(!stale()&&epoch===explorationEpoch&&!operation.cancelled&&capturedBoardId&&!operation.awaitingSavedChoice&&!(earlyOpenedJobs.has(lastJob?.id)&&record?.id===capturedBoardId)){ $('#return-photo').hidden=false;try{const opened=await openBoard(capturedBoardId);logEvent('presentation',opened?.status==='failed'?'photo_result_open_failed':'photo_result_opened',{boardId:capturedBoardId,kind:record?.modelAvailable===false?'documentation':'model',photoDiagnosticPersisted:!photoObservation?.storageError});}catch(error){safePresentation(()=>{message('#capture-status','error.presentation',{reason:errorText(error)});diagnostic(error,'presentation');});}}

  }}

}

$('#local-only-photo').onclick=()=>{if(!pendingPhoto||photoRunning||!photoOperation)return;photoOperation.decided=true;photoOperation.consent=false;photoCloudPreference=false;$('#cloud-consent').checked=false;logEvent('consent','cloud_consent_decided',{operationId:photoOperation.id,granted:false});processCapturedPhoto(pendingPhoto.file,{source:pendingPhoto.source,explicitStart:true});};

$('#authorize-photo').onclick=()=>{if(!pendingPhoto||photoRunning||!photoOperation)return;photoOperation.decided=true;photoOperation.consent=$('#cloud-consent').checked;photoOperation.consentUTC=new Date().toISOString();logEvent('consent','cloud_consent_decided',{operationId:photoOperation.id,granted:photoOperation.consent});processCapturedPhoto(pendingPhoto.file,{source:pendingPhoto.source,explicitStart:true});};$('#cancel-photo').onclick=()=>{$('#cloud-consent').checked=false;if(photoOperation){photoOperation.consent=false;photoOperation.decided=false;}photoBar('result');$('#photo-actions').hidden=false;message('#capture-status','review.cancelled');};

$('#cloud-consent').onchange=()=>{photoCloudPreference=$('#cloud-consent').checked;if(photoOperation&&!photoRunning){photoOperation.consent=false;photoOperation.decided=false;}logEvent('consent','cloud_consent_changed',{operationId:photoOperation?.id,granted:$('#cloud-consent').checked,processingStarted:false});};

$('#photo-manual').onclick=$('#photo-search-name').onclick=()=>openNameEntry();

$('#photo-retry').onclick=()=>{if(pendingPhoto&&!photoRunning)processCapturedPhoto(pendingPhoto.file,{source:pendingPhoto.source});};

$('#photo-another').onclick=()=>$('#camera-photo').click();

$('#return-photo').onclick=()=>setScreen('camera',true,{startCamera:false});

$('#update-saved').hidden=!runtimeConfig.privateTesting;$('#regenerate-saved').hidden=false;

$('#restore-saved').hidden=false;$('.saved-update').hidden=false;

$('#update-saved').onclick=async()=>{if(!record)return;beginOperation('preparation',{entry:'explicit_update'});const educationConsent=$('#update-consent').checked;const selectedStage=$('#update-stage').value,stages=selectedStage==='all'?['appearance','components','education']:[selectedStage];$('#update-consent').checked=false;ui.closeMenus();const epoch=explorationEpoch;try{await track(await api('/api/boards/'+record.id+'/update',{educationConsent,stages}),epoch);}catch(e){fail(e);}};

$('#regenerate-saved').onclick=async()=>{if(!record||!administratorAuthorized||!confirm(t('generation.regenerateConfirm')))return;const id=record.id;beginOperation('preparation',{entry:'explicit_regeneration',mode:'fresh'});const educationConsent=$('#update-consent').checked;$('#update-consent').checked=false;ui.closeMenus();const epoch=explorationEpoch;try{await track(await api('/api/boards/'+id+'/regenerate',{educationConsent}),epoch);}catch(error){fail(error);}};
$('#restore-saved').onclick=async()=>{if(!record)return;try{const id=record.id;await api('/api/boards/'+id+'/restore',{});await refreshCatalog();await openBoard(id);}catch(e){fail(e);}};

async function runPhotoOnboarding(){const input=$('#photo'),file=input.files[0];input.value='';if(!file)return;ui.closeMenus();setScreen('camera',true,{startCamera:false});cameraExperience.suspend();try{await cameraExperience.loadFile(file);}catch(e){errorMessage('#capture-status',e);}}

async function trackWrapper(url,data,epoch){await track(await api(url,data),epoch);}

$('#identify-photo').onclick=runPhotoOnboarding;

$('#photo').onchange=()=>{if($('#photo').files.length)runPhotoOnboarding();};

$('#camera-upload').onclick=()=>$('#camera-photo').click();

if(runtimeConfig.testPhotoAvailable&&new URLSearchParams(location.search).has('diagnostic')){const b=el('button',locale()==='es'?'Prueba local: fotografía guardada':'Local test: saved photograph');b.id='delivery-test-photo';b.className='camera-upload';b.style.top='210px';$('#camera-stage').append(b);b.onclick=async()=>{b.disabled=true;try{const response=await fetch('/api/test-photo'),blob=await response.blob();await cameraExperience.loadFile(new File([blob],'input.jpg',{type:'image/jpeg'}));if(photoObservation){photoObservation.testInput='saved_photograph_not_live_camera';publishPhotoObservation();}}finally{b.disabled=false;}};}

$('#camera-photo').onchange=async()=>{const input=$('#camera-photo'),file=input.files[0];input.value='';if(!file)return;try{await cameraExperience.loadFile(file);}catch(e){errorMessage('#capture-status',e);}};

regenerateCapture.onclick=async()=>{
 const operation=photoOperation,observation=photoObservation,id=operation?.savedBoardId;if(!id||!observation?.storage?.id||photoRunning)return;
 try{
  if(!administratorAuthorized)await $('#admin-sign-in').onclick();if(!administratorAuthorized){message(savedPhotoChoice,'delete.signInHelp');return;}
  if(!confirm(t('generation.regenerateConfirm')))return;
  regenerateCapture.disabled=true;useOperation(operation.id);const epoch=explorationEpoch;
  const job=await api('/api/boards/'+id+'/regenerate',{captureId:observation.storage.id,educationConsent:operation.consent,photoElapsedMs:operation.finalElapsedMs},{requestOperationId:operation.id});
  operation.awaitingSavedChoice=false;observation.catalogue={status:'regenerating_from_current_photo',id,jobId:job.id};observation.operation.mode='fresh';observation.operation.priorResultsReused=false;observation.operation.cacheHit=false;photoBar('result');
  await track(job,epoch,{workflow:operation.id});
 }catch(error){diagnostic(error,error.stage||'preparation',savedPhotoChoice);savedPhotoChoice.hidden=false;savedPhotoChoice.textContent=errorText(error);}
 finally{regenerateCapture.disabled=false;}
};
$('#open-capture-model').onclick=()=>{
 if(photoOperation?.awaitingSavedChoice&&photoObservation){photoOperation.awaitingSavedChoice=false;photoObservation.catalogue.status='cache';Object.assign(photoObservation.operation,{mode:'fresh_photo_inference_saved_model',priorResultsReused:true,cacheHit:true,reuseScope:'saved_3d_model_only_new_photo_inference'});publishPhotoObservation();logEvent('catalog','saved_model_reused',{boardId:capturedBoardId,entry:'explicit_photo_choice'});photoBar('result');}
 if(lastJob?.modelReady?.persisted&&lastJob.boardId===capturedBoardId)openReadyJob(lastJob);else if(capturedBoardId)openBoard(capturedBoardId);
};



function componentHitPoints(id,maxPoints=3){

 const entry=selectionMap.byId.get(id);if(!entry)return [];scene.updateMatrixWorld(true);const r=canvas.getBoundingClientRect(),found=[];

 for(const m of entry.targets){const p=m.geometry.attributes.position,indices=m.geometry.index,limit=indices?.count||p.count;

  for(let j=0;j<limit;j+=Math.max(3,Math.floor(limit/POINTER_POLICY.maxTriangleSamplesPerMesh/3)*3)){

   const v=new THREE.Vector3();for(let k=0;k<3&&j+k<limit;k++)v.add(new THREE.Vector3().fromBufferAttribute(p,indices?indices.getX(j+k):j+k));v.multiplyScalar(1/3).applyMatrix4(m.matrixWorld).project(camera);

   const x=r.left+(v.x+1)*r.width/2,y=r.top+(1-v.y)*r.height/2;if(v.z<-1||v.z>1||x<r.left||x>r.right||y<r.top||y>r.bottom)continue;

   if(hit(x,y)?.object.userData.catalogNodeId===m.userData.catalogNodeId&&document.elementFromPoint(x,y)===canvas){found.push({x,y,node:m.userData.catalogNodeId});if(found.length>=maxPoints)return found;}

  }

 }return found;

}

function outlinePixelEvidence(){

 if(!outline||!selected)return {changedPixels:0};const b=selectedBounds(),ratio=renderer.getPixelRatio(),W=canvas.width,H=canvas.height;

 const x=Math.max(0,Math.floor((b.left-10)*ratio)),y=Math.max(0,H-Math.ceil((b.bottom+10)*ratio)),w=Math.min(W-x,Math.ceil((b.right+10)*ratio)-x),h=Math.min(H-y,H-Math.floor((b.top-10)*ratio)-y);

 if(w<=0||h<=0)return {changedPixels:0,outside:true};const gl=renderer.getContext(),a=new Uint8Array(w*h*4),c=new Uint8Array(w*h*4);renderer.render(scene,camera);gl.readPixels(x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);outline.render(renderer);gl.readPixels(x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,c);let changed=0,yellow=0;

 for(let i=0;i<a.length;i+=4)if(Math.max(...[0,1,2,3].map(k=>Math.abs(a[i+k]-c[i+k])))>8){changed++;if(c[i]>140&&c[i+1]>95&&c[i+2]<c[i+1]*.8)yellow++;}

 return {changedPixels:changed,yellowPixels:yellow,rectangle:[x,y,w,h]};

}

window.boardLibraryDiagnostic={lastPick:()=>lastPick,componentBounds:id=>{const e=selectionMap.byId.get(id);if(!e)return null;const b=new THREE.Box3();e.targets.forEach(m=>b.expandByObject(m));return projectedBounds(b);},surfaceRayAudit:()=>({layers:markings?.object.children.map(m=>{const hits=[];m.raycast(ray,hits);return {name:m.name,hits:hits.length,nativeSelectionTarget:meshes.includes(m)};})||[],presentationOccluders:(()=>{let count=0;pcbDetails?.object.traverse(m=>{if(m.isMesh)count++;});return count;})()}),outlinePixelEvidence,componentHitPoints,materialLibrary:()=>{const out=[];model?.traverse(m=>{if(m.material)for(const v of Array.isArray(m.material)?m.material:[m.material])if(v.userData.library)out.push({mesh:m.name,...v.userData.library});});return out;},selectionAudit:()=>({issues:selectionMap.issues,bindings:[...selectionMap.byId.values()].map(e=>({id:e.component.id,nodes:e.targets.map(m=>m.userData.catalogNodeId),missing:e.missing,education:e.component.educationStatus||'catalogue'})),light:selectionLight?.count||0}),materialAudit:()=>meshes.map(m=>({node:m.userData.catalogNodeId,materials:(Array.isArray(m.material)?m.material:[m.material]).map(v=>({uuid:v.uuid,color:v.color.toArray(),emissive:v.emissive?.toArray(),emissiveIntensity:v.emissiveIntensity,roughness:v.roughness,metalness:v.metalness,clearcoat:v.clearcoat,library:v.userData.library}))})),photoObservation:()=>photoObservation,surfaceLayers:()=>markings?.object.children.map(m=>({name:m.name,positions:Array.from(m.geometry.attributes.position.array),uv:Array.from(m.geometry.attributes.uv.array),matrixWorld:m.matrixWorld.toArray()}))||[],state:()=>({...metrics,frameLayout,modelScreenBounds:model?projectedBounds(new THREE.Box3().setFromObject(model)):null,educationalDiscovery:{enabled:$('#show-educational').checked,markedNodes:educationalOutline?.nodeIds||[],components:[...selectionMap.byId.values()].map(e=>({id:e.component.id,...componentInfo(record,e.component),nodes:e.targets.map(m=>m.userData.catalogNodeId)}))},selection:selected,selectedBounds:selectedBounds(),camera:camera.position.toArray(),target:controls.target.toArray(),cameraQuaternion:camera.quaternion.toArray(),cameraZoom:camera.zoom,cameraProjection:camera.projectionMatrix.toArray(),modelMatrix:model?.matrix.toArray(),controlLimits:[controls.minDistance,controls.maxDistance],calls:renderer.info.render.calls,outline:outline?{kind:outline.kind,nodeIds:outline.nodeIds}:null,depthRange:[camera.near,camera.far],antialias:renderer.getContext().getContextAttributes().antialias,locale:locale(),explorationEpoch}),measureFrames:ms=>{frameSamples={until:performance.now()+Math.min(ms,10000),samples:[]};},frames:()=>frameSamples?.samples||[],componentScreen:id=>{const c=allComponents().find(c=>c.id===id),box=new THREE.Box3();for(const m of meshes.filter(m=>c.nodeIds.includes(m.userData.catalogNodeId)))box.expandByObject(m);const v=box.getCenter(new THREE.Vector3()).project(camera),r=canvas.getBoundingClientRect();return{x:r.x+(v.x+1)*r.width/2,y:r.y+(1-v.y)*r.height/2};},hit:(x,y)=>hit(x,y)?.object.userData.catalogNodeId};

function clearExploration(){$('#return-photo').hidden=true;$('#explorer-library').disabled=false;$('#board-experiments').hidden=true;hoverHint?.clear();explorationEpoch++;generation++;cleanup();$('#model-warning').hidden=true;record=null;metrics={ready:false,errors:[]};lastIdentity=null;lastError=null;if(!photoRunning){lastJob=null;invalidatePhoto();cameraExperience.reset();}
 renderDeleteControls();

 for(const id of ['component-list','provenance','coverage','identity-result','photo-result','node-select','component-group','stages','error','review-state','component-title','component-description','component-example','component-reference','component-confidence','facts','sources','board-education','confidence-identity','confidence-geometry','confidence-basis'])clearMessage('#'+id);

 message('#board-education','education.empty');message('#provenance','ui.open_a_board_to_see_its_sources_license_and_limitations');message('#viewer-stats','ui.no_model_loaded');message('#job-state','ui.no_preparation_in_progress');message('#photo-state','ui.no_inference_has_run_does_not_activate_billing_or_services');message('#title','ui.choose_a_board');

 $('#original-content').hidden=true;$('#original-content p').textContent='';$('#photo').value='';$('#board-name').value='';$('#component-form').reset();$('#material-form').reset();$('#review-mode').checked=false;$('#components-toggle').disabled=true;$('.board-heading').hidden=true;$('#view-controls').hidden=true;$('#viewer-message').hidden=true;$('#preparation-panel').hidden=true;$('#preparation-status').hidden=true;$('#loading-state').hidden=true;$('#empty-state').hidden=false;ui.error('');const active=operations.running()[0];if(active&&!photoRunning){showOperation(active,{expand:false});ui.minimizeProgress();}else if(photoRunning){$('#preparation-status').hidden=false;$('#preparation-status .spinner').hidden=photoOperation.cancelled;collapsePhotoPanel(true);}

}

function placePreferences(screen){

 const slot=document.querySelector(`[data-preferences="${screen}"]`);

 (slot||document.body).append($('#language-control'));

}

function route(screen,book=null){

 const index=(history.state?.itcIndex||0)+1;

 history.pushState({screen,itcIndex:index,bookId:book?.id||null},'',screenURL(screen,location.href,book));

}

function hideLibrary(){

 $('#library-screen').hidden=true;

 // replace avoids creating an extra browser-history step for the embedded page.

 $('#library-frame').contentWindow.location.replace('about:blank');

}

function setScreen(screen,push=true,{startCamera=true}={}){

 if(!['home','camera','explorer'].includes(screen))screen='home';

 const previous=document.body.dataset.screen;

 if(previous==='library')hideLibrary();

 closeCard();ui.closeMenus();hoverHint?.clear();

 if(previous==='camera'&&screen!=='camera')cameraExperience.suspend();

 if(screen==='home'||(screen==='camera'&&previous!=='camera'&&!cameraExperience.state().capture))clearExploration();

 document.body.dataset.screen=screen;placePreferences(screen);

 (screen==='camera'?$('#camera-stage'):$('#stage')).append($('#card'));

 if(screen==='camera'&&startCamera)cameraExperience.start();

 if(push&&(previous!==screen||location.pathname==='/library/'))route(screen);

 dirty=true;

}

function back(){

 if(history.state?.itcIndex>0)history.back();

 else if(document.body.dataset.screen==='library')closeLibrary(true);

 else setScreen('home');

}

for(const button of document.querySelectorAll('[data-home]'))button.onclick=()=>setScreen('home');

for(const link of document.querySelectorAll('a[href="#home"]'))link.onclick=event=>{event.preventDefault();setScreen('home');};

$('#enter-camera').onclick=()=>ui.open('explore-dialog');

$('#explore-camera').onclick=()=>setScreen('camera');

$('#explore-photo').onclick=()=>{setScreen('camera',true,{startCamera:false});$('#camera-photo').click();};

$('#explore-name').onclick=()=>openNameEntry();
$('#copy-error').onclick=async()=>{try{await navigator.clipboard.writeText($('#error-json').value);message('#copy-error','error.copied');}catch{$('#error-json').focus();$('#error-json').select();}};
$('#explore-catalog').onclick=()=>{ui.open('catalog-dialog');refreshCatalog().catch(fail);};

$('#camera-back').onclick=$('#explorer-back').onclick=back;

$('#explorer-library').onclick=()=>openLibrary();

$('#home-library').onclick=()=>openLibrary();

$('#camera-catalog').onclick=()=>{ui.open('catalog-dialog');refreshCatalog().catch(fail);};

$('#camera-settings').onclick=()=>ui.open('details-dialog');

function restoreRoute(){

 const screen=location.pathname==='/library/'?'library':location.hash.slice(1)||'home';

 if(screen==='library')openLibrary(libraryConfig.books.find(b=>b.id===new URLSearchParams(location.search).get('book')),false);

 else if(document.body.dataset.screen==='library'&&screen===(libraryReturn?.screen||'home'))closeLibrary(false);

 else if(screen!==document.body.dataset.screen)setScreen(screen,false);

}

window.addEventListener('popstate',restoreRoute);

window.addEventListener('hashchange',restoreRoute);

history.replaceState({screen:location.pathname==='/library/'?'library':location.hash.slice(1)||'home',itcIndex:0},'',location.href);

window.cameraExperienceDiagnostic={state:()=>cameraExperience.state()};

if(location.pathname==='/library/')openLibrary(libraryConfig.books.find(b=>b.id===new URLSearchParams(location.search).get('book')),false);else setScreen(new URLSearchParams(location.search).get('view')==='explorer'?'explorer':location.hash.slice(1)||'home',false);

await refreshCatalog();



onLocaleChange(()=>{renderCatalog();if(record){if(record.modelAvailable===false)renderRecord();else {renderModelText();renderRecord();}if(selected)selectComponent(selected,true);}if(lastIdentity)identityResult(lastIdentity);if(lastJob)renderJob(lastJob);if(lastError)fail(lastError);dirty=true;});



function compatibleBook(identity){return findCompatibleBook(identity,libraryConfig.books);}

function openLibrary(book=null,push=true){

 if(document.body.dataset.screen!=='library')libraryReturn={screen:document.body.dataset.screen||'home',url:location.pathname+location.search+location.hash};

 cameraExperience.suspend();ui.closeMenus();hoverHint?.clear();

 document.body.dataset.screen='library';placePreferences('library');$('#library-screen').hidden=false;

 const url=libraryDestination(libraryConfig.url,location.origin,book);

 $('#library-external').href=libraryDestination(libraryConfig.localPatch?libraryConfig.url:(libraryConfig.externalUrl||libraryConfig.url),location.origin,book);

 $('#library-frame').contentWindow.location.replace(url);

 if(push)route('library',book);

}

function closeLibrary(replace=false){

 hideLibrary();const screen=libraryReturn?.screen||'home';

 // Do not unload the model, reset OrbitControls, reselect or collapse the card.

 document.body.dataset.screen=screen;placePreferences(screen);

 if(replace)history.replaceState({screen,itcIndex:0},'',libraryReturn?.url||screenURL(screen,location.href));

 if(screen==='camera')cameraExperience.start();dirty=true;

}

$('#library-back').onclick=back;

$('#board-experiments').onclick=()=>{const book=compatibleBook(record?.identity);if(book)openLibrary(book);};



$('#check-ai').onclick=async()=>{const environment=await inspectEnvironment();$('#ai-status').textContent=JSON.stringify({environment,configurationPresent:!!runtimeConfig.firebase,cloudEnabled:runtimeConfig.cloudEnabled,modelCalls:0},null,2);};

