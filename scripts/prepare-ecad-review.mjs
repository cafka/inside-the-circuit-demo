// Package already-measured ECAD integration outputs into a separate review catalog.
// This is not discovery or onboarding; the source record supplies identity/license
// only, never its component table, review, geometry coordinates or materials.
import fs from 'node:fs';
import path from 'node:path';
import {inspectGLB,hash} from '../experiments/board-library/glb.mjs';
import {classifyMaterials} from '../experiments/board-library/catalog.mjs';
const [results,sourceRecord,catalog]=process.argv.slice(2);
if(!results||!sourceRecord||!catalog)throw Error('usage: results-directory source-record.json empty-review-catalog');
const input=JSON.parse(fs.readFileSync(sourceRecord)),report=JSON.parse(fs.readFileSync(path.join(results,'report.json')));
if(report.application?.status!=='passed'||report.assembly?.registration_status!=='verified')throw Error('successful_integration_evidence_required');
const source=path.join(results,'application'),inventory=inspectGLB(fs.readFileSync(path.join(source,'model.glb'))),id='ecad-review-'+inventory.sourceHash.slice(0,16),out=path.join(path.resolve(catalog),id);
if(fs.existsSync(out))throw Error('review_already_packaged_no_overwrite');
if(path.resolve(catalog)===path.dirname(path.resolve(sourceRecord)))throw Error('separate_review_catalog_required');
const {components,generatedCards}=JSON.parse(fs.readFileSync(path.join(source,'integration-bindings.json'))),surfaces=JSON.parse(fs.readFileSync(path.join(source,'surfaces','surfaces.json')));
const materials=classifyMaterials(inventory);
fs.mkdirSync(out,{recursive:true});fs.copyFileSync(path.join(source,'model.glb'),path.join(out,'model.glb'));fs.cpSync(path.join(source,'surfaces'),path.join(out,'surfaces'),{recursive:true});
// Metadata-only packaging of existing textures: copper is below ink/contacts.
surfaces.files.sort((a,b)=>Number(b.kind==='copper')-Number(a.kind==='copper'));
const record={schema:'board-onboarding/1',id,identity:input.identity,source:input.source,inventory,components,materials,appearance:'semantic-pbr',automaticSurfaces:surfaces,
 catalogueMaterialized:true,modelAvailable:true,preparationStatus:'partial',preparedAt:new Date().toISOString(),
 conversion:{geometryComplete:true,completenessReason:'provided_original_assembly_preserved_not_new_STEP_conversion',sourceSHA256:report.assembly.source_glb_sha256},
 coverage:{boundComponents:components.length,documentedComponents:components.length,educationalCards:generatedCards,meshNodes:inventory.meshes,unassignedMeshNodes:inventory.nodes.filter(n=>n.mesh!==null&&!components.some(c=>c.nodeIndices.includes(n.index))).length,materialProvisional:materials.filter(m=>m.status==='provisional').length,materialUnknown:materials.filter(m=>m.status==='unknown').length},
 enrichment:JSON.parse(fs.readFileSync(path.join(source,'enrichment.json'))),cloud:{requests:0,costUSD:null},
 limitations:['ECAD integration review, not a new name/photo identification. Partial reader coverage is documented in ECAD_READERS_INTEGRATION.md.','Educational counts use existing source-design rules, not visual confirmation of every component.'],
 reviewProvenance:{identitySource:hash(fs.readFileSync(sourceRecord)),componentSource:hash(fs.readFileSync(path.join(source,'integration-bindings.json'))),sourceComponentTableUsed:false}};
fs.writeFileSync(path.join(out,'record.json'),JSON.stringify(record,null,2));console.log(JSON.stringify({id,directory:out,modelSHA256:inventory.sourceHash,components:components.length,educationalCards:generatedCards}));
