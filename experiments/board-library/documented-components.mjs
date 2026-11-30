import {bindRegisteredBodies} from './physical-binding.mjs';
import {bindDocumentedDesignators} from './document-binding.mjs';

// Shared by registered profiles and name-driven incorporation. Reviewed bindings
// retain precedence; automatic additions must occupy disjoint, verified meshes.
export function completeDocumentedComponents(inventory,enrichment,existing=[]){
 const start=performance.now(),{surfaces,ecad=[],physicalData}=enrichment||{};
 const physical=surfaces?.registration?.status==='verified'&&(surfaces.registration.bindings?.length||surfaces.registration.namedPairs?.length);
 const registered=!!(physical&&physicalData&&ecad.length===1);
 const proposed=registered
  ?bindRegisteredBodies(inventory,physicalData,surfaces,ecad[0].asset)
  :bindDocumentedDesignators(inventory,ecad);
 const merged=reconcileDocumentedOwners(existing,proposed.components),{components,skipped,added,reconciled}=merged;

 return {...proposed,components,generatedCards:components.filter(c=>c.educationStatus==='documented_function_bilingual').length,
  completion:{policy:'documented-component-completion/1',route:registered?'independently_registered_bodies':'unique_documented_designators',preserved:existing.length,added,skipped,reconciled,ms:performance.now()-start}};
}

// Existing verified/human-reviewed ownership is immutable. Only a pending AI
// hypothesis may yield to an independent exact ECAD/CAD association. Keep the
// old proposal and its original geometry in history instead of deleting it.
export function reconcileDocumentedOwners(existing,candidates){
 const components=structuredClone(existing),skipped=[],reconciled=[];let added=0;
 const pendingAI=c=>c.status==='proposed'&&c.review?.status==='pending'&&c.educationStatus==='ai_source_grounded_pending_review'&&c.geometryEvidence?.verificationSchema==='educational-cad-verification/1'&&!c.humanReviewed;
 const sameSource=(a,b)=>a.label===b.label&&(a.sources||[]).some(x=>(b.sources||[]).some(y=>x.memberSHA256&&x.memberSHA256===y.memberSHA256||x.sha256&&x.sha256===y.sha256));
 const verified=c=>c.confidence==='documented_geometry_correspondence'||c.geometryEvidence?.basis==='same_source_native_ECAD_designator_and_export';
 for(const candidate of candidates){
  const nodes=candidate.nodeIndices||[],old=components.find(c=>c.id===candidate.id),promotable=old&&old.bindingStatus==='unbound'&&nodes.length&&verified(candidate)&&sameSource(old,candidate);
  if(old&&!promotable){skipped.push({id:candidate.id,reason:old.bindingStatus==='bound'?'existing_geometry_association_preserved':'component_identifier_conflict',nodeIndices:nodes});continue;}
  const overlap=components.filter(c=>c!==old&&(c.nodeIndices||[]).some(n=>nodes.includes(n)));
  if(overlap.length&&(!verified(candidate)||overlap.some(c=>!pendingAI(c)))){skipped.push({id:candidate.id,reason:'existing_geometry_association_preserved',nodeIndices:nodes});continue;}
  for(const previous of overlap){
   const history={nodeIds:previous.nodeIds,nodeIndices:previous.nodeIndices,geometryEvidence:previous.geometryEvidence,bindingEvidence:previous.bindingEvidence,reason:'superseded_by_verified_electrical_owner',replacement:candidate.id};
   previous.bindingHistory=[...(previous.bindingHistory||[]),history];previous.nodeIds=[];previous.nodeIndices=[];previous.bindingStatus='unbound';previous.geometryEvidence=null;previous.bindingPendingReason=history.reason;
   reconciled.push({id:previous.id,action:'pending_visual_owner_detached',replacement:candidate.id});
  }
  if(promotable){const history={nodeIds:old.nodeIds,nodeIndices:old.nodeIndices,reason:'same_source_electrical_owner_promoted'};const supplement=old.educationalSupplement;Object.assign(old,candidate);if(supplement)old.educationalSupplement={...supplement,nodeIds:[...candidate.nodeIds],nodeIndices:[...candidate.nodeIndices]};old.bindingHistory=[...(old.bindingHistory||[]),history];reconciled.push({id:old.id,action:'unbound_electrical_owner_promoted'});}
  else{components.push(candidate);added++;}
 }
 return {components,skipped,added,reconciled};
}
