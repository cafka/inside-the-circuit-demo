import {componentAvailability} from './component-availability.mjs';
import {educationGroupKey} from './education-group.mjs';
export function validateAccumulation(record,baseInventory,initialComponents=[]){
 const nodes=new Map((record.inventory?.nodes||[]).map(n=>[n.id,n])),owners=new Map(),issues=[];
 if(baseInventory?.sourceHash!==record.inventory?.sourceHash)issues.push({reason:'base_geometry_changed'});
 for(const before of initialComponents){const after=record.components.find(c=>c.id===before.id);if(!after){issues.push({id:before.id,reason:'existing_component_removed'});continue;}
  for(const key of ['nodeIds','nodeIndices','geometryEvidence','bindingStatus','sources'])if(JSON.stringify(after[key])!==JSON.stringify(before[key]))issues.push({id:before.id,reason:'existing_evidence_changed',field:key});
 }
 for(const c of record.components||[])for(const id of c.nodeIds||[]){
  if(!nodes.has(id)||nodes.get(id).mesh===null)issues.push({id:c.id,nodeId:id,reason:'missing_selectable_mesh'});
  if(owners.has(id)&&owners.get(id)!==c.id)issues.push({id:c.id,nodeId:id,reason:'ambiguous_physical_owner',other:owners.get(id)});owners.set(id,c.id);
 }
 const bound=record.components.filter(c=>c.bindingStatus==='bound'&&c.nodeIds?.length),cards=bound.filter(c=>componentAvailability(c,{profileCard:c.status==='documented'&&!c.educationStatus}).kind==='educational');
 return {schema:'accumulative-validation/1',status:issues.length?'issues':'consistent',issues,baseGeometryPreserved:baseInventory?.sourceHash===record.inventory?.sourceHash,
  geometry:{meshNodes:record.inventory?.meshes||0,sourceHash:record.inventory?.sourceHash},selection:{boundComponents:bound.length,ownedMeshNodes:owners.size},identity:{geometryPending:record.components.filter(c=>c.bindingStatus!=='bound').length},education:{selectableCards:cards.length,explanationGroups:new Set(cards.map(c=>educationGroupKey(c.educationalSupplement||c))).size,pendingBound:bound.length-cards.length},
  appearance:{surfaceFiles:record.automaticSurfaces?.files?.length||0,backside:record.reconstruction?.backsideAudit?.status||record.automaticSurfaces?.registration?.status||'pending'},note:'Internal integrity, not a claim of independently calibrated photographic identity. Inference and visual acceptance remain separately recorded.'};
}
