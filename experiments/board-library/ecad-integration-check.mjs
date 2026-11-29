// One consolidated offline integration round, with caller-supplied fixtures.
// No network, model inference, onboarding job or writes to the user's catalog.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {readDeliveredECAD} from './ecad-reader-pipeline.mjs';
import {enrichCAD} from './enrichment.mjs';
import {completeDocumentedComponents} from './documented-components.mjs';
import {hash,inspectGLB} from './glb.mjs';
import {DIR,saveJSON} from './catalog.mjs';
import {subprocess} from './pipeline.mjs';

const input=JSON.parse(fs.readFileSync(process.argv[2])),base=path.dirname(process.argv[2]),out=input.output;
fs.mkdirSync(out,{recursive:true});
const report={schema:'delivered-ecad-integration/1',startedUTC:new Date().toISOString(),inferences:0,networkDownloads:0,cases:[],errors:[]};
const results=new Map();
for(const c of input.cases){
 const started=performance.now(),bytes=fs.readFileSync(c.source),sha256=hash(bytes);
 try{
  const result=await readDeliveredECAD(base,{file:path.relative(base,c.source),sha256,format:c.format==='gerber_excellon'?'gerber':c.format==='kicad_pcb'?'kicad_pcb':'ecad',role:'requested_board',asset:{kind:'cad',status:'downloaded',url:'urn:provided-ecad-backup',file:path.relative(base,c.source)}});
  assert.equal(result.data.geometry.units,'mm');assert.ok(result.data.geometry.outline.length>=3);assert.equal(hash(fs.readFileSync(c.source)),sha256);
  results.set(c.format,result);report.cases.push({format:c.format,status:'passed',...result.audit,elapsedMs:performance.now()-started});
 }catch(error){report.cases.push({format:c.format,status:'failed',error:error.message,elapsedMs:performance.now()-started});}
}
const altium=results.get('altium_pcbdoc');
if(altium){
 const started=performance.now(),d=path.join(out,'assembly');fs.mkdirSync(d,{recursive:true});
 try{
  await subprocess('python',[path.join(DIR,'assemble-ecad.py'),input.assembly.model,path.join(altium.output,'geometry.json'),path.join(altium.output,'top-full.png'),path.join(altium.output,'bottom-full.png'),d]);
  report.assembly=JSON.parse(fs.readFileSync(path.join(d,'assembly-report.json')));
  assert.equal(report.assembly.original_mesh_buffer_material_accessors_preserved,true);assert.equal(report.assembly.sourceProfileUsed,false);
  const reg=JSON.parse(fs.readFileSync(path.join(d,'registration.json')));assert.equal(reg.status,'verified');assert.ok(reg.fit>=3&&reg.heldout>=3);
  report.assembly.registration={fit:reg.fit,heldout:reg.heldout,maxHeldoutErrorMm:reg.maxHeldoutErrorMm,coverage:reg.coverage};
 }catch(error){report.assembly={status:'failed',error:error.message,elapsedMs:performance.now()-started};}
 const integration=path.join(out,'application');fs.mkdirSync(integration,{recursive:true});
 try{
  fs.copyFileSync(input.assembly.model,path.join(integration,'model.glb'));
  const source=input.cases.find(c=>c.format==='altium_pcbdoc').source;fs.copyFileSync(source,path.join(integration,'source.zip'));
  const inventory=inspectGLB(fs.readFileSync(path.join(integration,'model.glb'))),before=inventory.sourceHash;
  const enrichment=await enrichCAD(integration,inventory,[{kind:'cad',file:'source.zip',status:'downloaded',role:'requested_board',sha256:hash(fs.readFileSync(source)),url:input.assembly.sourceURL||'urn:provided-manufacturer-archive'}],{authority:'linked_publisher'});
  const bindings=completeDocumentedComponents(inventory,enrichment);
  assert.equal(hash(fs.readFileSync(path.join(integration,'model.glb'))),before);
  assert.equal(enrichment.surfaces?.registration.status,'verified');assert.equal(enrichment.surfaces?.presentationGeometry?.status,'source_ecad_supplement');
  assert.equal(enrichment.surfaces.files.filter(f=>f.kind==='copper').length,2);
  const audit=bindings.components.map(c=>({id:c.id,nodes:c.nodeIds,allNodesExist:c.nodeIds.every(id=>inventory.nodes.some(n=>n.id===id)),educationStatus:c.educationStatus}));assert.ok(audit.every(c=>c.allNodesExist));
  report.application={status:'passed',unchangedCADHash:before,surfaceLayers:enrichment.surfaces.files.length,bindings:audit,educationalCards:bindings.generatedCards,errors:enrichment.audit.errors,totalMs:enrichment.audit.totalMs,appearanceBasis:enrichment.surfaces.appearance};
  saveJSON(path.join(integration,'integration-bindings.json'),bindings);saveJSON(path.join(integration,'integration-inventory.json'),inventory);
 }catch(error){report.application={status:'failed',error:error.message};}
}
report.finishedUTC=new Date().toISOString();saveJSON(path.join(out,'report.json'),report);console.log(JSON.stringify(report,null,2));
if(report.cases.some(c=>c.status==='failed')||report.assembly?.status==='failed'||report.application?.status==='failed')process.exitCode=1;
