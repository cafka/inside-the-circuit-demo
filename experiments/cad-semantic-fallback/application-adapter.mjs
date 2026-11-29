import fs from 'node:fs';import path from 'node:path';
import {GLTFLoader} from '../multimodal-cad/dependencies.mjs';
import {inspectGLB,hash} from '../board-library/glb.mjs';import {semanticFallback} from '../board-library/semantic-fallback.mjs';
import {buildBundle} from './build-bundle.mjs';
// No historical semantic table. Recover native node ownership from the loader's
// glTF association map, including nodes containing several material primitives.
export async function nativeOwnership(bytes,candidates){
 const asset=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');const owners=[];
 asset.scene.traverse(o=>{if(!o.isMesh)return;let node=o,index;while(node){index=asset.parser.associations.get(node)?.nodes;if(index!==undefined)break;node=node.parent;}if(index===undefined)throw Error('native_node_ownership_missing');owners.push(index);});
 const inventory=inspectGLB(bytes),byIndex=new Map(inventory.nodes.map(n=>[n.index,n.id]));
 return {inventory,groups:new Map(candidates.map(c=>[c.id,[...new Set(c.meshIds.map(i=>{const id=byIndex.get(owners[i]);if(!id)throw Error('unknown_native_mesh');return id;}))]]))};
}
export async function createAdapter({directory,propose,verify,consent=false}){
 const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n))),cad=read('candidates.json'),bytes=fs.readFileSync(path.join(directory,'geometry.glb'));if(hash(bytes)!==cad.inputSHA256)throw Error('cad_changed');
 const ownership=await nativeOwnership(bytes,cad.candidates);
 return {enabled:true,consent,inventory:ownership.inventory,prepare:async()=>buildBundle(directory,{persist:false}),propose,verify:async(bundle,proposal)=>{
  const result=await verify(bundle,proposal);return {...result,associations:result.associations.map(r=>{
   if(!r.identityConfirmed)return r;const review=r.review,nodeIds=ownership.groups.get(r.id);if(!nodeIds)throw Error('candidate_ownership_missing');
   const educational=result.schema==='educational-cad-verification/1';
   return {...r,component:{id:'auto-'+r.id.toLowerCase(),label:review.nameEN,description:review.functionEN,translations:{es:{label:review.nameES,description:review.functionES,...(review.exampleES?{example:review.exampleES}:{})},en:{label:review.nameEN,description:review.functionEN,...(review.exampleEN?{example:review.exampleEN}:{})}},sourceLanguage:'en',educationStatus:'ai_source_grounded_pending_review',nodeIds,sources:r.sources,facts:[],educationalScope:r.identityLevel||'exact_part',uncertainties:review.uncertainties||review.missingEvidence||null,bindingEvidence:educational?'Native CAD ownership + reserved objects + unique global association + compatible physical extent + paired visual class + literal manufacturer citation':'Native CAD ownership + independent held objects + visible contour + blinded marking reading + literal manufacturer citation',geometryEvidence:{verificationSchema:result.schema,registrationView:r.registrationView,metricPCBValidated:false,exactVisibleContourValidated:!educational},evidence:{es:{identity:educational?'Clase o función educativa contrastada con apariencia y documentación; revisión pendiente. No acredita número de pieza, ordinal ni pinout.':'Propuesta de Gemini contrastada con inscripción y documentación; revisión pendiente.',association:'Geometría CAD contrastada con la fotografía oficial y objetos reservados.'},en:{identity:educational?'Educational class or function corroborated by appearance and documentation; review pending. Does not certify part number, instance ordinal or pinout.':'Gemini proposal corroborated with marking and documentation; review pending.',association:'Native CAD geometry checked against the official photograph and held-out objects.'}}}};
  })};}};
}
export async function applyFallback(record,options){const adapter=await createAdapter(options);if(record.inventory.sourceHash!==adapter.inventory.sourceHash)throw Error('catalog_and_native_CAD_differ');return semanticFallback(record,adapter);}
