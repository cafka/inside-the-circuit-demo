import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverByName,documentedIdentityMatch,mergeResourceEvidence,resourceRole,links} from '../experiments/board-library/discovery.mjs';
import * as transport from '../experiments/board-library/public-fetch.mjs';
import * as outcomes from '../experiments/board-library/operation-registry.mjs';
import {completionKind} from '../experiments/board-library/operation-registry.mjs';
import {hash} from '../experiments/board-library/glb.mjs';
const fixtureClient=pages=>({log:[],get:async url=>{if(url.includes('api.github.com/search/'))return {url,bytes:Buffer.from('{"items":[]}')};if(!pages.has(url)&&pages.has(new URL(url).href))url=new URL(url).href;if(!pages.has(url))throw Error('fixture_missing:'+url);const value=pages.get(url),bytes=Buffer.from(typeof value==='string'?value:JSON.stringify(value));return {url,bytes,sha256:hash(bytes),file:'fixture'};}});
test('linked gallery images and dimensional drawings remain reconstruction sources',async()=>{
 const url='https://example.com/products/vector-m8',body='<h1>Vector M8</h1><script type="application/ld+json">{"@type":"Product","name":"Vector M8","brand":"Example"}</script><a href="/">Home</a><a href="/gallery"><img src="/front.jpg" alt="Front view"></a><a href="/dimensions.png">Dimensional drawing</a><a href="/schematic.pdf">Schematic</a>';
 const parsed=links(body+'<script>const template="<img src=\'https://other.example/template.jpg\'>";</script>',url);
 assert.ok(parsed.some(l=>l.type==='img'&&l.url==='https://example.com/front.jpg'));
 assert.ok(!parsed.some(l=>l.url==='https://other.example/template.jpg'));
 const pages=new Map([[url,body],['https://example.com/','Example <a href="'+url+'">Product</a>']]);
 const d=await discoverByName('Example Vector M8',fixtureClient(pages),()=>{},{webSearch:async()=>[{url,text:'Example Vector M8'}]});
 assert.ok(d.resources.some(r=>r.url==='https://example.com/dimensions.png'));
 assert.ok(d.resources.some(r=>r.url==='https://example.com/front.jpg'));
});
test('store search heading does not hide the structured product with corroborated canonical model slug',async()=>{
 const url='https://example.com/products/vector-m8',html='<h1>Search</h1><h1>Vector M8 - Dual Motor Controller</h1><script type="application/ld+json">'+JSON.stringify({'@type':'Product',name:'Vector M8 - Dual Motor Controller',url,brand:{name:'Example'}})+'</script><a href="/">Home</a><a href="/vector-m8.pdf">Datasheet</a>';
 const pages=new Map([[url,html],['https://example.com/','Example manufacturer <a href="'+url+'">Vector M8</a>']]);
 const d=await discoverByName('Example Vector M8',fixtureClient(pages),()=>{},{webSearch:async()=>[{url,text:'Example Vector M8'}]});
 assert.equal(d.identity?.model,'Vector M8');assert.equal(d.authority.status,'publisher_page_links');
 for(const [wrongName,wrongURL] of [['Vector M8 Pro - Motor Controller',url+'-pro'],['Vector M8 - Rev3',url],['Vector M8 - Dual Motor Controller',url+'-wireless']]){
  pages.set(url,html.replaceAll('Vector M8 - Dual Motor Controller',wrongName).replace('"url":"'+url+'"','"url":"'+wrongURL+'"'));
  const rejected=await discoverByName('Example Vector M8',fixtureClient(pages),()=>{},{webSearch:async()=>[{url,text:'Example Vector M8'}]});assert.equal(rejected.identity,undefined);
 }
});
// Publisher/product fixtures describe relationships, never a production board profile.
test('confirmed product can establish its publisher before manufacturer filtering',async()=>{
 const pages=new Map([
 ['https://example.com/hardware/m8','<h1>Vector M8 Rev2</h1><script type="application/ld+json">{"@type":"Organization","name":"Example"}</script><a href="https://example.com/">Home</a><a href="/m8.step">CAD</a>'],
 ['https://example.com/','Example manufacturer <a href="https://example.com/hardware/m8">Documentation</a>']]);
 const d=await discoverByName('Example Vector M8 R2',fixtureClient(pages),()=>{},{webSearch:async()=>[{url:'https://example.com/hardware/m8',text:'Example Vector M8 R2 documentation'}]});
 assert.equal(d.identity?.model,'Vector M8 Rev2');assert.equal(d.authority.status,'publisher_page_links');assert.ok(d.resources.some(r=>r.productScoped&&r.kind==='step'));
});
test('family suffix cannot be borrowed from navigation or footer',()=>{
 assert.equal(documentedIdentityMatch('Example Vector Micro','Vector','Example Vector Micro Vector Pro'),false);
 assert.equal(documentedIdentityMatch('Example Dev Board Micro','Dev Board','Example Dev Board Micro'),false);
 assert.equal(documentedIdentityMatch('Example Dev Board Micro','Dev Board Micro','Example documentation'),true);
 assert.equal(documentedIdentityMatch('Example Dev Board R2','Dev Board R3','Example R2'),false);
});
test('literal HTML and JS migrations are parsed without evaluating remote code',()=>{
 assert.equal(typeof transport.documentRedirect,'function');
 for(const body of ['<meta http-equiv="refresh" content="0; url=https://docs.example.com/new">', '<script>window.location = "https://docs.example.com/new";</script>','<script>document.location.replace("https://docs.example.com/new");</script>'])assert.equal(transport.documentRedirect(body,'https://publisher.example/old')?.url,'https://docs.example.com/new');
 for(const body of ['<script>location = arbitraryCode()</script>','<script>window.location="http://127.0.0.1/private";</script>','<script>if (ad) window.location="https://ads.example.com";</script>','<meta http-equiv="refresh" content="0; url=javascript:alert(1)">'])assert.equal(transport.documentRedirect(body,'https://publisher.example/old'),null);
});
test('duplicate resource keeps both provenance and license records',()=>{
 const a={url:'https://a.example/board.zip',sha256:'same',parent:'https://a.example/board',license:{id:'MIT'},productScoped:true};
 const b={...a,url:'https://b.example/board.zip',parent:'https://b.example/docs',license:{id:'CC-BY-4.0'}};
 const r=mergeResourceEvidence(a,b);assert.equal(r.provenance.origins.length,2);assert.equal(r.licenses.length,2);
});
test('completion reports artifact availability independently from blocked and failed runs',()=>{
 assert.equal(completionKind({status:'completed',modelAvailable:true,onboardingOutcome:'successful'}),'complete');
 assert.equal(completionKind({status:'completed',modelAvailable:false,onboardingOutcome:'documentation_only'}),'documentation_only');
 assert.equal(completionKind({status:'blocked',modelAvailable:false,onboardingOutcome:'blocked'}),'blocked');
 assert.equal(completionKind({status:'failed',modelAvailable:false,onboardingOutcome:'failed'}),'failed');
 assert.equal(completionKind({status:'cancelled',modelAvailable:true}),'cancelled');
 assert.equal(completionKind({status:'completed',modelAvailable:true,regeneration:{previousModelRetained:true}}),'partial');
});

// A product wrapper may expose its technical links only inside the linked PDF.
test('unverified migrated product researches PDF repository links before rejecting provenance',async()=>{
 const pageURL='https://archive.example.net/docs/vector-m8/',pdfURL='https://archive.example.net/files/vector-m8.pdf',commit='a'.repeat(40);
 const pages=new Map([
  [pageURL,'<h1>Vector M8</h1><p>Example documentation</p><a href="/files/vector-m8.pdf">Download datasheet</a>'],
  ['https://api.github.com/repos/editor/hardware',{default_branch:'main',license:{spdx_id:'MIT'}}],
  ['https://api.github.com/repos/editor/hardware/commits/main',{sha:commit}],
  ['https://api.github.com/repos/editor/hardware/git/trees/'+commit+'?recursive=1',{sha:'b'.repeat(40),tree:[{type:'blob',path:'Vector-M8.step',sha:'blob',size:1}]}],
  ['https://api.github.com/users/editor',{type:'Organization',name:'Example',blog:'https://example.com/',html_url:'https://github.com/editor'}],
  ['https://example.com/','Example <a href="'+pageURL+'">Vector M8 documentation</a>']]);
 const client=fixtureClient(pages),get=client.get;client.get=async url=>url===pdfURL?{url,bytes:Buffer.from('%PDF-fixture'),sha256:hash('%PDF-fixture'),file:'fixture.pdf'}:get(url);
 let inspections=0;
 const result=await discoverByName('Example Vector M8',client,()=>{},{webSearch:async()=>[{url:pageURL,text:'Example Vector M8 datasheet'}],inspectDocument:async response=>{inspections++;return {type:'pdf',sha256:response.sha256,links:[{url:'https://github.com/editor/hardware',page:1,text:'Mechanical design files'}]};}});
 assert.equal(inspections,1);assert.equal(result.authority.status,'reciprocal_publisher_links');assert.ok(result.resources.some(r=>r.kind==='step'&&r.productScoped));
 assert.equal(result.pages[0].technicalDocuments[0].sha256,hash('%PDF-fixture'));
});

test('terminal outcome is derived from artifacts and root cause, not saving a dossier',()=>{
 assert.equal(typeof outcomes.onboardingOutcome,'function');
 assert.equal(outcomes.onboardingOutcome({modelAvailable:true,stages:[{status:'blocked',name:'education'}]}),'successful');
 assert.equal(outcomes.onboardingOutcome({modelAvailable:false,stages:[{status:'failed',error:{message:'converter_exit'}}],documentCount:1}),'failed');
 assert.equal(outcomes.onboardingOutcome({modelAvailable:false,stages:[{status:'blocked',reason:'dependency_missing'}]}),'blocked');
 assert.equal(outcomes.onboardingOutcome({modelAvailable:false,stages:[],documentCount:2}),'documentation_only');
});

test('verified repository folder does not authorize accessories or different variants as the base board',()=>{
 const identity={manufacturer:'Example publishing group',model:'Vector M8'};
 for(const filename of ['VectorM8AddOn.kicad_pcb','Vector M8 Case.step','Vector M8 Wireless.step','Vector M8 PoE schematic.pdf'])assert.equal(resourceRole({url:'https://publisher.example/'+encodeURIComponent(filename),kind:'step',productScoped:true},identity),'related_variant');
 assert.equal(resourceRole({url:'https://publisher.example/Example-Vector-M8-Altium.zip',kind:'cad',productScoped:true},identity),'requested_board');
});
