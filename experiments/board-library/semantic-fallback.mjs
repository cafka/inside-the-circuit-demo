// Opt-in experimental application route. Existing bindings are immutable.
// prepare/propose/verify are trusted application adapters, never model-returned
// functions. The provider handles Firebase/App Check/consent/budget explicitly.
export function pendingGeometry(record){
 const owned=new Set((record.components||[]).flatMap(c=>c.nodeIds||[]));
 return (record.inventory?.nodes||[]).filter(n=>n.mesh!==null&&!owned.has(n.id)).map(n=>n.id);
}
export async function semanticFallback(record,adapter){
 if(!adapter?.enabled)return record;
 const start=performance.now(),out=structuredClone(record),pending=pendingGeometry(record);
 const conflicts=(record.components||[]).filter(c=>c.bindingStatus!=='bound'||c.status==='ambiguous'||c.geometryEvidence?.contradictory).map(c=>c.id);
 const unlinked=(adapter.photoObservations||record.photoObservations?.components||[]).filter(p=>!p.componentId);
 out.semanticFallback={version:'cad-semantic-fallback/1',pendingNodeIds:pending,conflictingComponentIds:conflicts,unlinkedPhotoObservationIds:unlinked.map(p=>p.id),status:'pending',promoted:0,preservedExisting:record.components?.length||0};
 if(!pending.length&&!conflicts.length&&!unlinked.length){out.semanticFallback.status='not_needed';return out;}
 if(!adapter.consent){out.semanticFallback.reason='consent_required';return out;}
 try{
  const bundle=await adapter.prepare({inventory:record.inventory,source:record.source,pendingNodeIds:pending,unlinkedPhotoObservations:unlinked});
  const proposal=await adapter.propose(bundle);
  const verification=await adapter.verify(bundle,proposal);
  out.semanticFallback.proposal=proposal;out.semanticFallback.verification=verification;
  out.semanticFallback.status='evaluated';
  const occupied=new Set((out.components||[]).flatMap(c=>c.nodeIds||[]));
  const known=new Set((out.inventory?.nodes||[]).filter(n=>n.mesh!==null).map(n=>n.id));
  for(const match of verification.associations||[]){
   if(match.status!=='supported'||match.identityConfirmed!==true||!match.documentVerified||!match.geometryVerified||!match.component)continue;
   const c=match.component,nodes=c.nodeIds||[];
   if(!nodes.length||nodes.some(id=>!known.has(id)||occupied.has(id))||(out.components||[]).some(old=>old.id===c.id)){match.mergeReason='existing_binding_or_invalid_geometry';continue;}
   out.components??=[];out.components.push({...c,nodeIndices:nodes.map(id=>out.inventory.nodes.find(n=>n.id===id).index),status:'proposed',bindingStatus:'bound',review:{status:'pending',method:'automated_multimodal_with_geometry_and_documents',humanReviewed:false},confidence:{identification:null,geometry:null,calibrated:false}});nodes.forEach(n=>occupied.add(n));out.semanticFallback.promoted++;
  }
 }catch(e){out.semanticFallback.status='pending';out.semanticFallback.reason=e.message;}
 if(out.coverage){out.coverage.boundComponents=out.components.filter(c=>c.bindingStatus==='bound').length;out.coverage.unassignedMeshNodes=pendingGeometry(out).length;}
 out.semanticFallback.elapsedMs=performance.now()-start;return out;
}
