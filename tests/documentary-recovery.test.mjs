import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash} from '../experiments/board-library/glb.mjs';
import {documentationQuery} from '../experiments/board-library/documentation-query.mjs';
import {discoverByName,discoveryPolicy,publishedSearchLinks,documentPublisherEvidence} from '../experiments/board-library/discovery.mjs';
import {proposeDocumentation} from '../experiments/board-library/discovery-proposal.mjs';
import {withBrowserInference} from '../experiments/board-library/inference-context.mjs';
import {searchPublicWeb} from '../experiments/board-library/web-discovery.mjs';

// All network/AI responses in this file are controlled; no actual inference.
const blocked='https://shop.example.com/products/vector-m8';
const portal='https://example.com/technical/vector-m8';
const cad='https://example.com/files/vector-m8.step';
const name='Example Vector M8';
function clientFor(pages=new Map()){
 const requests=[];
 return {requests,log:[],withoutDeadline:fn=>fn(),get:async url=>{
  requests.push(url);
  if(url.startsWith('https://api.github.com/search/'))return {url,bytes:Buffer.from('{"items":[]}')};
  const value=pages.get(url);
  if(value instanceof Error)throw value;
  if(value===undefined)throw Error('fixture_missing:'+url);
  const bytes=Buffer.from(value);return {url,bytes,sha256:hash(bytes),file:'controlled'};
 }};
}
function verifiedPages(model='Vector M8'){
 return new Map([
  [blocked,Error('http_403')],
  [portal,'<h1>'+model+'</h1><script type="application/ld+json">'+JSON.stringify({'@type':'Product',name:model,brand:'Example'})+'</script><a href="/">Home</a><a href="'+cad+'">CAD design</a><a href="/files/vector-m8.pdf">Mechanical drawing</a>'],
  ['https://example.com/','Example manufacturer <a href="'+portal+'">Documentation</a>']
 ]);
}
const proposal=urls=>({status:'proposed',manufacturer:'Example',homepage:'https://example.com/',candidateName:null,pages:urls.map(url=>({url,reason:'Technical portal or design file'})),uncertainty:'Revision remains unverified'});
const options=(propose,extra={})=>({webSearch:async()=>[],propose,...extra});

test('publisher-declared search stays on its observed origin and remains navigation only',()=>{
 const html=target=>'<script type="application/ld+json">'+JSON.stringify({'@type':'WebSite',potentialAction:{'@type':'SearchAction',target:{urlTemplate:target}}})+'</script>';
 assert.equal(publishedSearchLinks(html('https://example.com/search?q={search_term_string}'),'https://example.com/',name)[0].url,'https://example.com/search?q=Example%20Vector%20M8');
 assert.deepEqual(publishedSearchLinks(html('https://other.example/search?q={search_term_string}'),'https://example.com/',name),[]);
});
test('exact product PDF can corroborate its publisher through documented brand ownership and reciprocal links',()=>{
 const candidate={url:portal,navigationEvidence:[{url:'https://example.com/'}]};
 const document={sha256:'fixture',metadata:{title:'Vector M8'},pages:[{text:'Vector M8\nExample Ltd'},{text:'Example is a trademark of Example Ltd'}],links:[{url:'https://example.com/'}]};
 assert.equal(documentPublisherEvidence(name,candidate,document).manufacturer,'Example Ltd');
 assert.equal(documentPublisherEvidence(name,{...candidate,url:'https://reseller.example/board'},document),null);
 assert.equal(documentPublisherEvidence(name,candidate,{...document,links:[]}),null);
 assert.equal(documentPublisherEvidence(name,candidate,{...document,metadata:{title:'Vector M9'},pages:[{text:'Vector M9\nExample Ltd'},document.pages[1]]}),null);
});
test('production search invokes one grounded proposal first, with no Bing or GitHub search requests',async()=>{
 const client=clientFor(verifiedPages());let calls=0;
 const result=await discoverByName(name,client,()=>{},{propose:async()=>{calls++;return {...proposal([portal]),grounding:{requested:true,executed:true,metadata:{webSearchQueries:[name],groundingChunks:[{web:{uri:portal,title:name}}]}}};}});
 assert.equal(calls,1);assert.equal(result.identity.model,'Vector M8');
 assert.equal(result.search[0].provider,'Gemini_Google_Search_Grounding');
 assert.equal(result.search[0].grounding.executed,true);
 assert.equal(client.requests.some(u=>u.includes('bing.com')||u.includes('/search/repositories')),false);
});
test('generic technical searches use grounded source proposals without HTTP search provider',async()=>{
 const audit={},client={get:()=>{throw Error('unexpected_network');}};
 const found=await searchPublicWeb('Part A package dimensions',client,audit,{}, {propose:async()=>proposal([portal])});
 assert.equal(found[0].url,portal);assert.equal(audit.search.length,1);
});

test('missing proposed document navigates its live portal within the existing budget',async()=>{
 const missing='https://example.com/old-document',pages=verifiedPages();pages.set(missing,Error('http_404'));
 const client=clientFor(pages);let calls=0;
 const d=await discoverByName(name,client,()=>{},{propose:async()=>{calls++;return proposal([missing]);}});
 assert.equal(calls,1);assert.equal(d.identity.model,'Vector M8');assert(d.resources.some(r=>r.url===cad));
 assert.equal(client.requests.filter(u=>u===missing).length,1);
 assert(d.candidates.some(c=>c.url==='https://example.com/'&&c.rejectedDocument===missing));
});

test('query removes overlapping manufacturer prefix without changing identity or revision',()=>{
 const identity={manufacturer:'Example Works Foundation',model:'Example Works M8',hardwareRevision:'Rev2'};
 const before=structuredClone(identity);
 assert.equal(documentationQuery('Example Works Foundation Example Works M8 Rev2',identity),'Example Works M8 Rev2');
 assert.equal(documentationQuery('Example Works Foundation Example Works M8',identity),'Example Works M8 Rev2');
 assert.equal(documentationQuery('  Example   Works M8 Rev2  ',identity),'Example Works M8 Rev2');
 assert.equal(documentationQuery('Example Vector M8',{manufacturer:'Example',model:'Vector M8'}),'Example Vector M8');
 assert.equal(documentationQuery('Example Vector M8 Wireless',identity),'Example Vector M8 Wireless');
 assert.equal(documentationQuery('Vector M8 R3'),'Vector M8 R3');
 assert.deepEqual(identity,before);
});

test('one hybrid recovery after HTTP 403 retrieves and verifies alternative portal and direct CAD',async()=>{
 const client=clientFor(verifiedPages()),calls=[],queries=[];
 const result=await discoverByName(name,client,()=>{},options(async context=>{
  calls.push(context);return proposal(context.recovery?[portal,cad]:[blocked]);
 },{webSearch:async query=>{queries.push(query);return [];}}));
 assert.equal(calls.length,2);
 assert.equal(calls.filter(c=>c.recovery).length,1);
 assert.deepEqual(calls[1].rejectedURLs.find(r=>r.url===blocked),{url:blocked,error:'http_403',httpStatus:403});
 assert.equal(result.identity.model,'Vector M8');
 assert.equal(result.authority.status,'publisher_page_links');
 assert.equal(result.documentRecovery.status,'supported');
 assert.ok(result.resources.some(r=>r.url===cad&&r.productScoped&&r.correspondence.status==='supported'));
 assert.ok(result.documentRecovery.initial.errors.some(e=>e.url===blocked&&e.error==='http_403'));
 assert.equal(client.requests.filter(u=>u===blocked).length,1);
 assert.equal(client.requests.filter(u=>u.includes('/search/repositories?')).length,0);
 assert.equal(queries.length,1);
 assert.doesNotThrow(()=>JSON.stringify(result));
});

test('normalized query is used by both searches and recovery while original identity remains available',async()=>{
 const identity={manufacturer:'Example Foundation',model:'Example M8',hardwareRevision:'R2'},input='Example Foundation Example M8 R2';
 const client=clientFor(),calls=[],queries=[];
 const d=await discoverByName(input,client,()=>{},options(async c=>{calls.push(c);return {status:'uncertain'};},{identityHint:identity,webSearch:async q=>{queries.push(q);return [];}}));
 assert.equal(d.query,'Example M8 R2');assert.equal(d.originalInput,input);assert.deepEqual(d.identityHint,identity);
 assert.deepEqual(queries,['Example M8 R2']);
 assert.equal(client.requests.length,0);
 assert.equal(calls.length,2);assert.ok(calls.every(c=>c.query==='Example M8 R2'&&c.originalName===input));
});

test('already verified discovery performs no recovery inference',async()=>{
 let calls=0;
 const result=await discoverByName(name,clientFor(verifiedPages()),()=>{},options(async()=>{calls++;throw Error('unexpected_proposal');},{webSearch:async()=>[{url:portal,text:name}]}));
 assert.equal(calls,0);assert.equal(result.identity.model,'Vector M8');assert.equal(result.documentRecovery,undefined);
});

test('second failed source stops without third query or retrying a rejected URL',async()=>{
 const second='https://example.com/unavailable',client=clientFor(new Map([[blocked,Error('http_403')],[second,Error('http_404')]]));let calls=0;
 const result=await discoverByName(name,client,()=>{},options(async c=>{calls++;return proposal(c.recovery?[blocked,second]:[blocked]);}));
 assert.equal(calls,2);assert.equal(result.identity,undefined);assert.equal(result.documentRecovery.status,'insufficient');
 assert.equal(client.requests.filter(u=>u===blocked).length,1);
 assert.ok(result.documentRecovery.alternative.errors.some(e=>e.error==='http_404'));
});

test('incompatible revision and unsupported publisher are not authorized by Gemini suggestions',async()=>{
 for(const kind of ['revision','publisher']){
  const pages=verifiedPages(kind==='revision'?'Vector M8 Rev3':'Vector M8');
  if(kind==='publisher')pages.delete('https://example.com/');
  let calls=0;
  const result=await discoverByName(kind==='revision'?name+' Rev2':name,clientFor(pages),()=>{},options(async c=>{calls++;return proposal(c.recovery?[portal]:[blocked]);}));
  assert.equal(calls,2);assert.notEqual(result.documentRecovery.status,'supported');assert.equal(result.resources.filter(r=>r.productScoped).length,0);
 }
});

test('unlinked direct files remain unverified even when proposed as official',async()=>{
 const client=clientFor(new Map([[blocked,Error('http_403')],[cad,'ISO-10303-21; fake fixture bytes']]));
 const result=await discoverByName(name,client,()=>{},options(async c=>proposal(c.recovery?[cad]:[blocked])));
 assert.equal(result.identity,undefined);assert.equal(result.resources.length,0);
});

test('unavailable session skips recovery and initial pages leave budget for alternatives',async()=>{
 let calls=0;
 const noSession=await discoverByName(name,clientFor(),()=>{},options(async()=>{calls++;return {status:'unavailable',reason:'browser_firebase_session_required'};}));
 assert.equal(calls,1);assert.equal(noSession.documentRecovery,undefined);
 const pages=new Map(Array.from({length:discoveryPolicy.maxCandidatePages},(_,i)=>['https://example.com/failure/'+i,Error('http_403')]));
 calls=0;
 const result=await discoverByName(name,clientFor(pages),()=>{},options(async()=>{calls++;return proposal([portal]);},{webSearch:async()=>[...pages.keys()].map(url=>({url,text:name}))}));
 assert.equal(calls,1);assert.equal(result.documentRecovery.attempts,1);
 assert.equal(result.candidates.length,0);
 assert.equal(result.errors.filter(e=>e.url.includes('/failure/')).length,discoveryPolicy.maxCandidatePages-discoveryPolicy.recoveryReservedCandidatePages);
});

test('input validation and request budgets remain enforced before recovery',async()=>{
 const client=clientFor(new Map([[blocked,Error('discovery_budget_exhausted')]]));let calls=0;
 await assert.rejects(discoverByName('Example\nM8',client),/invalid_board_name/);
 assert.equal(client.requests.length,0);
 const result=await discoverByName(name,client,()=>{},options(async()=>{calls++;return proposal([blocked]);}));
 assert.equal(calls,1);assert.equal(result.documentRecovery,undefined);
});

test('source-recovery adapter forwards failures through existing hybrid worker and preserves initial receipt',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'itc-discovery-')),work=[];
 try{
  const initial=path.join(directory,'gemini-document-discovery.json');fs.writeFileSync(initial,'initial receipt');
  const result=await withBrowserInference({enabled:true,model:'controlled-model',requestWork:async request=>{
   work.push(request);return {status:'completed',inferenceSource:'on_device',parsed:proposal([portal]),cloudGenerationAttempts:0,generationAttempts:1,inferenceMs:4};
  }},()=>proposeDocumentation(name,directory,()=>{},{recovery:{reason:'no_matching_documented_product_page',rejectedURLs:[{url:blocked,error:'http_403',httpStatus:403}]}}));
  assert.equal(work.length,1);assert.equal(work[0].stage,'documentation_inference');
  assert.equal(work[0].grounding,'google_search');
  const text=work[0].parts.map(p=>p.text||'').join('\n');
  assert.ok(text.includes(blocked));assert.ok(text.includes('"httpStatus":403'));
  assert.match(text,/single additional source-recovery query/);assert.match(text,/official repositories/);
  assert.equal(result.inference.source,'on_device');assert.equal(result.inference.requests,0);
  assert.equal(fs.readFileSync(initial,'utf8'),'initial receipt');
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'gemini-document-discovery-recovery.json'))).status,'completed');
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
