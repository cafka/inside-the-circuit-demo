import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Schema} from 'firebase/ai';
import {inferHybrid,failureKind,probeLocal,jsonConstraint,parseDocumentaryJSON,parseDocumentarySources} from '../experiments/board-library/hybrid-inference.mjs';
import {documentedIdentityMatch,discoverByName} from '../experiments/board-library/discovery.mjs';
import {parseSearchResults,searchQueries} from '../experiments/board-library/web-discovery.mjs';
import {mapRegionProposal,mergePhotoProposals,planPhotoRegions} from '../experiments/board-library/photo-regions.mjs';
import {sceneResponseSchema} from '../experiments/board-library/photo-scene.mjs';
import {persistedWork} from '../experiments/board-library/inference-cache.mjs';
import {storeCapture,readCapture,attachCapture,lookupCapture} from '../experiments/board-library/capture-store.mjs';
import {hash} from '../experiments/board-library/glb.mjs';
import {enrichEducationalCoverage} from '../experiments/board-library/adaptive-education.mjs';

let sessionNumber=0;test.beforeEach(()=>{config.firebase.appId='1:970731928304:web:abcdef'+(++sessionNumber).toString(16);});
const config={firebase:{apiKey:'test-key',appId:'1:970731928304:web:abcdef',projectId:'itc-nano-lab-20261121'},appCheck:{siteKey:'test-site'},cloudEnabled:true,cloudModel:'gemini-configured-flash'};
const capability={enabled:true,model:'gemini-configured-advanced'},schema=Schema.object({properties:{value:Schema.string()}});
function harness(answers,availability='available'){
 const calls=[],sdk={initializeApp:()=>({}),deleteApp:async()=>{},initializeAppCheck:()=>({}),getToken:async()=>({token:'mock-not-credential'}),ReCaptchaV3Provider:class{async getToken(){return {token:"controlled-token"};}},GoogleAIBackend:class{},getAI:()=>({}),InferenceMode:{ONLY_ON_DEVICE:'local',ONLY_IN_CLOUD:'cloud'},getGenerativeModel:(_ai,p)=>({initializeDeviceModel:async()=>{},generateContent:async()=>{calls.push(p);const answer=answers.shift();if(answer instanceof Error)throw answer;return {response:{inferenceSource:p.mode==='local'?'on_device':'in_cloud',modelVersion:p.mode==='local'?null:p.inCloudParams.model,text:()=>JSON.stringify(answer)}};}})};
 return {calls,options:{config,capability,cloudConsent:true,loadSDK:async()=>sdk,probe:async()=>({availability,createOptions:{expectedInputs:[{type:'text'}]}})}};
}
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'itc-hybrid-'));
test('local result uses ONLY_ON_DEVICE; model generation stays unverified',async()=>{
 const h=harness([{value:'ok'}]);const r=await inferHybrid([{text:'test'}],schema,h.options);
 assert.equal(r.inferenceSource,'on_device');assert.equal(r.cloudGenerationAttempts,0);assert.equal(r.localGenerationAttempts,1);assert.equal(r.nanoGeneration,'UNVERIFIED');assert.equal(h.calls.length,1);
 assert.deepEqual(jsonConstraint(sceneResponseSchema(Schema)).properties.components.type,'array');
});
test('missing native API and missing consent never invoke Cloud',async()=>{
 const h=harness([], 'api_not_exposed');const r=await inferHybrid([],schema,{...h.options,cloudConsent:false});assert.equal(r.status,'blocked');assert.equal(h.calls.length,0);
 assert.equal((await probeLocal([],{languageModel:null})).availability,'api_not_exposed');
});
test('documentary grounding uses configured Cloud Search with local validation, without probing Nano',async()=>{
 const h=harness([{value:'official sources'}]);
 const r=await inferHybrid([{text:'Find official sources'}],schema,{...h.options,grounding:'google_search',diagnosticContext:{stage:'documentation_inference'},probe:async()=>{throw Error('unexpected_local_probe');}});
 assert.equal(r.status,'completed');assert.equal(r.localGenerationAttempts,0);assert.equal(r.cloudGenerationAttempts,1);
 assert.equal(r.fallbackReason.code,'google_search_requires_cloud');
 assert.deepEqual(h.calls[0].inCloudParams.tools,[{googleSearch:{}}]);
 assert.equal(h.calls[0].inCloudParams.model,config.cloudModel);
 assert.equal(h.calls[0].inCloudParams.generationConfig.responseMimeType,undefined);
 assert.equal(h.calls[0].inCloudParams.generationConfig.responseSchema,undefined);
 assert.equal(r.parsed.value,'official sources');
});
test('grounded text is parsed without discarding local JSON contract validation',async()=>{
 const plain=parseDocumentarySources('Manufacturer: Example\nPublisher homepage: https://example.com/\nCandidate name: null\nUncertainty: revision not observed\n- [Technical portal](https://example.com/board) provides designs.');
 assert.equal(plain.manufacturer,'Example');assert.equal(plain.homepage,'https://example.com/');assert.equal(plain.pages[0].url,'https://example.com/board');assert.equal(plain.candidateName,null);
 assert.equal(parseDocumentarySources('Search could not be performed.').status,'uncertain');
 assert.deepEqual(parseDocumentaryJSON('Sources:\n```json\n{"value":"braces { in text }"}\n```'),{value:'braces { in text }'});
 assert.deepEqual(parseDocumentaryJSON('Search result: {"value":"ok"} trailing citations'),{value:'ok'});
 assert.throws(()=>parseDocumentaryJSON('{"value":'));
 const h=harness([{wrong:'not the contract'}]);
 const r=await inferHybrid([],schema,{...h.options,grounding:'google_search',diagnosticContext:{stage:'documentation_inference'}});
 assert.equal(r.status,'failed');assert.match(r.error,/invalid_response_contract/);
});
test('grounding still requires consent and cannot be enabled for other tasks',async()=>{
 const h=harness([]);
 const denied=await inferHybrid([],schema,{...h.options,grounding:'google_search',cloudConsent:false,diagnosticContext:{stage:'documentation_inference'}});
 assert.equal(denied.status,'blocked');assert.equal(h.calls.length,0);
 const wrong=await inferHybrid([],schema,{...h.options,grounding:'google_search',diagnosticContext:{stage:'component_association'}});
 assert.equal(wrong.status,'failed');assert.match(wrong.error,/grounding_requires_documentary_task/);assert.equal(h.calls.length,0);
});
test('valid partial local result is retained without replaying the whole batch in Cloud',async()=>{
 const h=harness([{value:'partial'}, {value:'unrequested'}]);const r=await inferHybrid([],schema,{...h.options,sufficient:()=>false});
 assert.equal(r.status,'completed');assert.equal(r.partial,true);assert.equal(r.inferenceSource,'on_device');assert.equal(r.cloudGenerationAttempts,0);assert.equal(h.calls.length,1);
 assert.equal(r.parsed.value,'partial');assert.equal(r.attempts[0].continuation,'pending_targets_require_additional_evidence');
});
test('model unavailability can fall back, quota errors cannot',async()=>{
 const h=harness([Error('404 model not found'),{value:'ok'}],'api_not_exposed');const r=await inferHybrid([],schema,h.options);
 assert.equal(r.status,'completed');assert.equal(r.cloudGenerationAttempts,2);
 assert.equal(failureKind(Error('429 RESOURCE_EXHAUSTED quota')),'quota_or_billing');
 assert.equal(failureKind(Error('503 network unavailable')),'communication');assert.equal(failureKind(Error('App Check 403')),'authentication_or_permission');
});
test('document identity accepts manufacturer omission and revision aliases, not a different revision',()=>{
 assert.equal(documentedIdentityMatch('Example Vector M8 R2','Vector M8','Example'),false);
 assert.equal(documentedIdentityMatch('Example Vector M8 R2','Vector M8 Rev2','Example manufacturer'),true);
 assert.equal(documentedIdentityMatch('Example Vector M8 R2','Vector M8 Rev3','Example R2'),false);
 assert.equal(documentedIdentityMatch('Example Vector M8','Vector M8','Unrelated vendor'),false);
});
test('public search extracts HTTPS results without making snippets authority',()=>{
 const xml='<rss><item><title>Vector &amp; docs</title><link>https://manufacturer.example/board</link></item><item><title>local</title><link>file:///private</link></item></rss>';
 assert.deepEqual(parseSearchResults(xml,'https://www.bing.com'),[{url:'https://manufacturer.example/board',text:'Vector & docs'}]);assert.equal(searchQueries('Vector M8').length,3);
});
test('generic public search can reach independently verified publisher without Gemini',async()=>{
 const pages=new Map([
  ['https://example.com/hardware/m8','<h1>Vector M8 Rev2</h1><script type="application/ld+json">{"@type":"Organization","name":"Example"}</script><a href="https://example.com/">Home</a><a href="/m8.step">CAD</a>'],
  ['https://example.com/','Example manufacturer <a href="https://example.com/hardware/m8">Documentation</a>']]);
 const client={log:[],get:async url=>{if(url.includes('api.github.com/search/'))return {url,bytes:Buffer.from('{"items":[]}')};assert.ok(pages.has(url),url);const bytes=Buffer.from(pages.get(url));return {url,bytes,file:'fixture',sha256:hash(bytes),status:200};}};
 const d=await discoverByName('Example Vector M8 R2',client,()=>{},{webSearch:async()=>[{url:'https://example.com/hardware/m8',text:'Example Vector M8 R2 documentation'}]});
 assert.equal(d.identity.model,'Vector M8 Rev2');assert.equal(d.authority.status,'publisher_page_links');assert.ok(d.resources.some(r=>r.kind==='step'));assert.equal(d.cloudProposal,undefined);
});
test('ROI coordinate mapping and conflicting duplicate identities retain ambiguity',()=>{
 const p={id:'p',name:'port',status:'proposed',box:[0,0,1000,1000],visiblePolygon:[[0,0],[1000,0],[1000,1000]]},region={id:'r',box:[100,200,600,700]};
 const mapped=mapRegionProposal(p,region);assert.deepEqual(mapped.box,region.box);assert.deepEqual(mapped.visiblePolygon[1],[700,100]);
 const merged=mergePhotoProposals([mapped],[{...mapped,id:'other',name:'chip'}]);assert.equal(merged.proposals.length,2);assert.deepEqual(merged.proposals.map(p=>p.name).sort(),['chip','port']);
 assert.ok(planPhotoRegions([p]).length);assert.equal(planPhotoRegions(Array.from({length:10},()=>p)).length,0);
});
test('capture handoff verifies bytes, preserves all evidence and updates without duplicate image',()=>{
 const root=temp();try{const bytes=Buffer.from('synthetic fixture, no private photo'),sha256=hash(bytes),observation={status:'identified',validation:{valid:true,identity:{manufacturer:'Example',model:'Vector'}},identityGate:{allowed:true},savedBoardId:'board',proposals:[{id:'a'}],verification:{valid:1},inferenceSource:'on_device'};
 const data={mimeType:'image/png',base64:bytes.toString('base64'),sha256,observation},saved=storeCapture(root,data);storeCapture(root,{...data,captureId:saved.id});assert.equal(fs.readdirSync(path.join(root,'_captures')).length,1);
 const captured=readCapture(root,saved.id),e=attachCapture(path.join(root,'dossier'),captured);assert.equal(hash(fs.readFileSync(path.join(root,'dossier',e.file))),sha256);assert.deepEqual(e.verification,observation.verification);assert.equal(e.metricScale,'unknown');assert.equal(lookupCapture(root,sha256,()=>true).modelCalls,0);assert.equal(lookupCapture(root,hash('different'),()=>true),null);
 assert.throws(()=>storeCapture(root,{...data,captureId:saved.id,sha256:hash('bad')}));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('resume uses exact complete evidence but retries partial or changed inputs',async()=>{
 const root=temp();let calls=0;try{const run=persistedWork(root,async p=>({status:'completed',partial:p.partial,generationAttempts:1,inferenceSource:'on_device',localGenerationAttempts:1,estimatedCostUSD:0,parsed:{calls:++calls}}));
 await run({type:'infer',input:'a'});const cached=await run({type:'infer',input:'a'});assert.equal(cached.cacheHit,true);assert.equal(cached.reuse.kind,'exact_request_successful_receipt');assert.equal(cached.generationAttempts,0);await run({type:'infer',input:'b'});assert.equal(calls,2);
 await run({type:'infer',input:'p',partial:true});await run({type:'infer',input:'p',partial:true});assert.equal(calls,4);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('verified education survives a later CAD geometric blocker without inflating denominator',async()=>{
 const record={inventory:{meshes:1},components:[{id:'owner',description:'Function supported by a verified electrical source.',nodeIds:['n'],bindingStatus:'bound',educationStatus:'technical_record_function_pending'}],coverage:{}};
 const r=await enrichEducationalCoverage(record,{adapter:{localEnabled:true,prepare:async()=>({groups:{},geometryBlocked:'support_missing'}),educateVerified:async out=>{out.components[0].educationStatus='documented_function_bilingual';return {accepted:['owner']};},evaluate:async()=>{throw Error('support_missing');}}});
 assert.equal(r.adaptiveEducation.status,'partial');assert.equal(r.adaptiveEducation.after.coverage,null);assert.equal(r.adaptiveEducation.after.educationalCards,1);assert.equal(r.adaptiveEducation.reason,'support_missing');assert.equal(record.components[0].educationStatus,'technical_record_function_pending');
});


test('hybrid fallback records actual local capability and never labels Cloud as Nano',async()=>{
 for(const [availability,code] of [['api_not_exposed','local_unavailable'],['unsupported_modality','local_modality_unsupported'],['requires_smaller_evidence_batch','local_context_unsupported']]){
  config.firebase.appId='1:970731928304:web:abcdef'+(++sessionNumber).toString(16);
  const h=harness([{value:'ok'}],availability),r=await inferHybrid([],schema,h.options);
  assert.equal(r.inferenceSource,'in_cloud');assert.equal(r.localGenerationAttempts,0);assert.equal(r.fallbackReason.code,code);assert.equal(r.attempts[0].fallbackReason.availability,availability);
 }
});
test('hybrid fallback records failed local call and current-operation skip separately',async()=>{
 const h=harness([Error('local model unsupported'),{value:'ok'}]),r=await inferHybrid([],schema,h.options);
 assert.equal(r.localGenerationAttempts,1);assert.equal(r.cloudGenerationAttempts,1);assert.equal(r.fallbackReason.code,'local_attempt_failed');assert.equal(r.fallbackReason.callId,r.attempts[0].callId);
 config.firebase.appId='1:970731928304:web:abcdef'+(++sessionNumber).toString(16);
 const skipped=harness([{value:'ok'}]),s=await inferHybrid([],schema,{...skipped.options,skipLocal:true});
 assert.equal(s.localGenerationAttempts,0);assert.equal(s.fallbackReason.code,'local_skipped_after_operation_failure');
});
