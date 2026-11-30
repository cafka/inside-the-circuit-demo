import fs from 'node:fs';
import path from 'node:path';
import policy from './adaptive-education-policy.json' with {type:'json'};
import {componentAvailability} from './component-availability.mjs';
import {materialize} from '../educational-cad/materialize.mjs';
import {hash} from './glb.mjs';
export {policy as adaptiveEducationPolicy};

export function coverageDecision(record,groups={},rules=policy,majorIds=null){
 const cards=(record.components||[]).filter(c=>c.bindingStatus==='bound'&&componentAvailability(c,{profileCard:c.status==='documented'&&!c.educationStatus}).kind==='educational');
 const all=Object.values(groups),known=new Set(cards.flatMap(c=>c.nodeIds||[]));
 const relevantNodes=new Set(all.flat()),relevantCards=all.length?cards.filter(c=>(c.nodeIds||[]).some(n=>relevantNodes.has(n))).length:null;
 const covered=all.filter(ids=>ids.some(id=>known.has(id))).length;
 const relevant=all.length||null,target=relevant===null?rules.minimumEducationalCards:Math.min(rules.minimumEducationalCards,relevant);
 const ratio=relevant?covered/relevant:null;
 const major=majorIds?.length?majorIds.filter(id=>groups[id]):Object.keys(groups),majorCovered=major.filter(id=>groups[id].some(n=>known.has(n))).length,majorTarget=Math.min(rules.minimumEducationalCards,major.length),majorCoverage=major.length?majorCovered/major.length:null;
 return {educationalCards:cards.length,documentedEducationWithoutGeometry:(record.components||[]).filter(c=>c.bindingStatus!=='bound'&&componentAvailability(c).kind==='educational').length,relevantEducationalCards:relevantCards,relevantGroups:relevant,coveredGroups:covered,coverage:ratio,target,
  majorGroups:major.length,majorCoveredGroups:majorCovered,majorCoverage,majorTarget,
  additionalEvidenceNeeded:covered<target||(ratio!==null&&ratio<rules.minimumRelevantCoverage)||majorCovered<majorTarget||(majorCoverage!==null&&majorCoverage<rules.minimumRelevantCoverage),
  denominatorBasis:relevant?'native_hierarchy_relative_extent_excludes_tiny_meshes':'unknown_not_all_CAD_associations'};
}

// One shared additive step for name, photo->name, registered and manual CAD routes.
// A saved catalogue is never refreshed implicitly. Call this only on a new record.
export async function enrichEducationalCoverage(record,{directory,adapter,onEvent=()=>{},onCheckpoint=async()=>{},rules=policy,allowEducation=true,allowAssociations=true}={}){
 const out=structuredClone(record),start=performance.now();
 const audit=out.adaptiveEducation={policy:rules.version,status:'pending',before:coverageDecision(record,{},rules),attempts:[],preservedComponents:record.components?.length||0};
 const emit=(stage,status,detail,extra={})=>onEvent({stage,status,detail,elapsedMs:performance.now()-start,algorithm:stage,...extra});
 const finish=async()=>{adapter?.releaseEducationPlan?.();audit.elapsedMs=performance.now()-start;audit.after=coverageDecision(out,audit.groups||{},rules,audit.majorIds);delete audit.groups;
  if(directory){fs.mkdirSync(path.join(directory,'adaptive-education'),{recursive:true});fs.writeFileSync(path.join(directory,'adaptive-education','audit.json'),JSON.stringify(audit,null,2));}
  await onCheckpoint(out);emit('adaptive_education',audit.status,audit.reason||null,{added:audit.added||0});return out;};
 emit('coverage','running');
 if(!record.inventory?.meshes||record.modelAvailable===false){audit.reason='requires_3d_asset';return finish();}
 if(record.reconstruction){audit.status='preserved';audit.reason='photo_reconstruction_retained_not_native_CAD';return finish();}
 if(!adapter){
  if(!directory){audit.reason='automatic_evidence_adapter_unavailable';return finish();}
  const {createEducationalEvidenceAdapter}=await import('./educational-evidence-adapter.mjs');
  adapter=createEducationalEvidenceAdapter({directory,consent:false,blockedReason:'browser_firebase_session_required'});
 }
 try{
  const prepared=await adapter.prepare(record);audit.groups=prepared.groups;audit.majorIds=prepared.majorGroups;audit.before=coverageDecision(record,prepared.groups,rules,prepared.majorGroups);
  emit('coverage','complete',null,{...audit.before});
  if(!audit.before.additionalEvidenceNeeded){audit.status='not_needed';return finish();}
  if(!adapter.consent&&!adapter.localEnabled){audit.reason=adapter.blockedReason||'consent_required';return finish();}
  if(allowEducation&&adapter.educateVerified){audit.technical=await adapter.educateVerified(out,prepared,emit,async()=>{out.coverage.educationalCards=coverageDecision(out,prepared.groups,rules).educationalCards;await onCheckpoint(out);});audit.enrichedTechnical=audit.technical.accepted.length;}
  if(!allowAssociations){audit.status=audit.enrichedTechnical?'partial':'pending';audit.reason='education_only_geometry_preserved';const usage=adapter.metrics?.();if(usage)out.cloud={...out.cloud,adaptive:usage,requests:(out.cloud?.requests||0)+(usage.newRequests||0),costUSD:null};return finish();}
  await onCheckpoint(out);const afterTechnical=coverageDecision(out,prepared.groups,rules,prepared.majorGroups);
  if(!afterTechnical.additionalEvidenceNeeded){audit.status='partial';audit.reason='verified_electrical_lessons_pending_review';out.coverage.educationalCards=afterTechnical.educationalCards;const usage=adapter.metrics?.();if(usage)out.cloud={...out.cloud,adaptive:usage,requests:(out.cloud?.requests||0)+(usage.newRequests||0),costUSD:null};return finish();}
  const protectedKeys=['inventory','materials','appearance','automaticSurfaces','enrichment','conversion','reconstruction','source','identity'];
  const invariants=hash(JSON.stringify(protectedKeys.map(k=>record[k])));
  const evidence=await adapter.evaluate(prepared,emit);audit.attempts=evidence.attempts||[];
  let result=await materialize({...prepared,record:out},evidence.verification);
  if(invariants!==hash(JSON.stringify(protectedKeys.map(k=>result[k]))))throw Error('adaptive_base_mutated');
  if((out.components||[]).some((c,i)=>JSON.stringify(c)!==JSON.stringify(result.components[i])))throw Error('adaptive_existing_association_mutated');
  // materialize retains all source data; it never replaces an existing owner.
  // Add educational text to exactly one existing technical owner without changing
  // its ID, mesh binding, designator, original label or source evidence.
  const free=await materialize({...prepared,record:{...out,components:[],coverage:{}}},evidence.verification);
  audit.enrichedTechnical=audit.enrichedTechnical||0;
  for(const proposal of free.components){
   const owners=result.components.filter(c=>(c.nodeIds||[]).some(n=>proposal.nodeIds.includes(n)));
   if(owners.length!==1)continue;
   const owner=owners[0];if(componentAvailability(owner,{profileCard:owner.status==='documented'&&!owner.educationStatus}).kind==='educational')continue;
   if(proposal.nodeIds.length!==owner.nodeIds.length||!proposal.nodeIds.every(n=>owner.nodeIds.includes(n)))continue;
   owner.educationalSupplement={...proposal,associationBasis:'exact_existing_native_node_set',originalComponentId:owner.id};audit.enrichedTechnical++;
  }
  out.components=result.components;out.coverage=result.coverage;out.semanticFallback=result.semanticFallback;
  audit.added=out.components.length-(record.components?.length||0);audit.status=(audit.added||audit.enrichedTechnical)?'partial':'pending';
  audit.reason=(audit.added||audit.enrichedTechnical)?'supported_proposals_pending_review':evidence.reason||'no_additional_supported_associations';
  audit.verification=evidence.verification;out.coverage.educationalCards=coverageDecision(out,prepared.groups,rules).educationalCards;
  if(evidence.cloud){out.cloud={...out.cloud,adaptive:evidence.cloud,requests:(out.cloud?.requests||0)+(evidence.cloud.newRequests||0),costUSD:out.cloud?.costUSD===null||evidence.cloud.estimatedCostUSD===null?null:(out.cloud?.costUSD||0)+(evidence.cloud.estimatedCostUSD||0)};}
 }catch(e){if(audit.enrichedTechnical){audit.status='partial';out.coverage.educationalCards=coverageDecision(out,audit.groups||{},rules).educationalCards;}audit.reason=String(e.message).replace(/AIza[\w-]+/g,'[REDACTED]');
  const usage=adapter.metrics?.();if(usage?.newRequests||usage?.unknownAttempts){out.cloud={...out.cloud,adaptive:usage,requests:usage.unknownAttempts?null:(out.cloud?.requests||0)+usage.newRequests,costUSD:null};}
  emit('adaptive_education','blocked',audit.reason);}
 return finish();
}
