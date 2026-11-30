import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {hash} from '../experiments/board-library/glb.mjs';
import {prepareReconstructionBackside} from '../experiments/board-library/reconstruction-backside.mjs';
import {selectCoverageDocuments} from '../experiments/board-library/reconstruction-context.mjs';
import {configureKiCadEnvironment} from '../experiments/board-library/kicad-environment.mjs';

test('known rear face with failed geometry never requests another inference',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'itc-back-check-')),work=path.join(dir,'reconstruction');fs.mkdirSync(work);
 const html='<img src="https://manufacturer.example/rear.png" alt="Rear view of the board">';fs.writeFileSync(path.join(dir,'source.html'),html);
 fs.writeFileSync(path.join(work,'observations.json'),JSON.stringify({referenceImageId:'front'}));
 const sources=[{id:'document',mimeType:'text/html',url:'https://manufacturer.example/',file:'source.html',sha256:hash(html)},{id:'front',mimeType:'image/png'},{id:'back',mimeType:'image/png',url:'https://manufacturer.example/rear.png',decodedSHA256:'fixture'}];let calls=0;
 try{
  const audit=await prepareReconstructionBackside(work,sources,{propose:async()=>{calls++;throw Error('unexpected_inference');},verify:async()=>({status:'rejected',reason:'back_aspect_not_supported'})});
  assert.equal(calls,0);assert.equal(audit.sourceCandidates.length,1);assert.equal(audit.status,'pending');assert.equal(audit.attempts.length,4);assert.equal(JSON.parse(fs.readFileSync(path.join(work,'presentation.json'))).backside,null);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('coverage context retains pertinent extracts and omits repeated generic documents',()=>{
 const docs=[{sourceId:'s1',url:'https://manufacturer.example',text:'Package ZX42 width 7 mm, two mounting tabs.\nUnrelated software setup instructions.'},{sourceId:'s2',text:'Unrelated software setup instructions.\nPackage ZX42 width 7 mm, two mounting tabs.'}];
 const c=selectCoverageDocuments(docs,[{name:'ZX42',marking:'ZX42'}]);
 assert.equal(c.documents.length,1);assert.ok(c.documents[0].text.includes('7 mm'));assert.ok(!c.documents[0].text.includes('software'));assert.equal(c.audit.sources.length,1);assert.equal(docs[1].text.length>0,true);
});

test('explicit KiCad executable derives installed library paths without changing credentials',()=>{
 const cli=process.env.ITC_KICAD_CLI;if(!cli)return;
 const env={ITC_KICAD_CLI:cli},report=configureKiCadEnvironment(env);assert.equal(report.status,'configured');assert.equal(report.modelsAvailable,true);assert.equal(report.footprintsAvailable,true);assert.ok(path.isAbsolute(env.ITC_KICAD_CLI));assert.equal(Object.keys(env).length,3);
});
