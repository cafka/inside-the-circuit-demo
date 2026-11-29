import {build} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {DIR,ROOT} from './catalog.mjs';
const temp=path.join(ROOT,'.local/nano-education/geometry-module.mjs');
const THREE=createRequire(path.join(ROOT,'experiments/cad-viewer/package.json'))('three');
await build({entryPoints:[path.join(DIR,'presentation-geometry.mjs')],outfile:temp,nodePaths:[path.join(ROOT,'experiments/cad-viewer/node_modules')],bundle:true,platform:'node',format:'esm'});
const {loadPresentationGeometry}=await import(pathToFileURL(temp)),registry=JSON.parse(fs.readFileSync(path.join(DIR,'presentation-geometry.json'))),entry=registry.assets[0];
const record={inventory:{sourceHash:entry.baseGLBSHA256},review:{materials:{}}},mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({color:0x008000}));mesh.userData.catalogNodeId=entry.replacesNodeIds[0];
const bytes=fs.readFileSync(path.join(DIR,'assets/presentation-geometry',entry.file)),savedFetch=globalThis.fetch,report={checks:[]};let calls=0;
function check(name,ok){assert.ok(ok,name);report.checks.push(name);}
try{
 globalThis.fetch=async()=>{calls++;return new Response(bytes);};
 check('Unknown asset stays untouched without fetching',await loadPresentationGeometry({inventory:{sourceHash:'unknown'}},[],{})===null&&calls===0);
 const result=await loadPresentationGeometry(record,[mesh],{texture:null});
 check('Loading does not prematurely hide source geometry',mesh.visible);
 result.activate();check('Verified supplement replaces only registered source node',!mesh.visible);
 check('Supplement has manufacturer-derived substrate and contacts',result.object.children.length===2);
 const blue=result.object.children.find(m=>m.name==='substrate');check('Source green is replaced with profile blue',blue.material.color.b>blue.material.color.g&&blue.material.color.g>blue.material.color.r);
 result.dispose();mesh.visible=true;
 const manual=await loadPresentationGeometry({...record,review:{materials:{[mesh.userData.catalogNodeId]:{finish:'unknown'}}}},[mesh],{texture:null});
 check('Explicit manual material review has priority',manual.object.children.find(m=>m.name==='substrate').material.color.equals(mesh.material.color));manual.dispose();
 globalThis.fetch=async()=>new Response(new Uint8Array([1,2,3]));
 await assert.rejects(loadPresentationGeometry(record,[mesh],{}),/hash_mismatch/);check('Bad hash never hides source',mesh.visible);
 await assert.rejects(loadPresentationGeometry(record,[],{}),/target_mismatch/);check('Mismatched target is refused',mesh.visible);
 report.passed=true;
}finally{globalThis.fetch=savedFetch;mesh.geometry.dispose();mesh.material.dispose();}
fs.writeFileSync(path.join(DIR,'results/nano-education/presentation-contract.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
