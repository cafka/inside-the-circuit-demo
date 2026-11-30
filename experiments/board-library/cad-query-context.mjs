import {inferenceCode,noInferenceRoutes} from './inference-routes.mjs';
import {associationTextCharacters,compactAssociationDocuments} from './association-request.mjs';
import {selectDocumentContext} from './document-context.mjs';
// Budgets bound a request's context, never candidate coverage or call count.
export const queryContextPolicy={version:'cad-query-context/3',initialDocumentCharacters:12000,expandedDocumentCharacters:30000,targetContextCharacters:36000,localTextCharacters:16000,imageCharacterEstimate:1800};
export function additionalQueryEvidence(previous,next){
 const keys=q=>new Set([...(q.images||[]).map(i=>'image:'+i.sha256),...(q.documents||[]).flatMap(d=>(d.lines||[]).map(l=>'text:'+String(l.text).normalize('NFKC').replace(/\s+/g,' ').trim()))]);
 const known=keys(previous),pertinent=next.contextAudit?.pertinentTextKeys;return [...keys(next)].filter(k=>!known.has(k)&&(k.startsWith('image:')||!pertinent||pertinent.includes(k)));
}
function associationEvidence(index,terms,budget) {
 const grouped=terms.some(t=>Array.isArray(t?.terms))?terms:terms.length?[{terms}]:[];
 const relevant=grouped.map(g=>({candidateId:g.candidateId,selection:selectDocumentContext(index,g.terms,budget,{categories:g.terms.length?['dimensions','package','function']:[]})}));
 // Compact board overview, shared once per batch. Candidate-specific rows take
 // priority; unknown native names do not cause a full generic document refill.
 const overview=selectDocumentContext(index,[],Math.min(budget,1200),{categories:['dimensions','function']});
 const queue=s=>s.documents.flatMap(d=>d.lines.map(l=>({document:d,line:l})));
 const queues=relevant.map(r=>queue(r.selection)),selected=[],seen=new Set(),documents=[],pertinentTextKeys=[],requiredFragments=[...new Set(grouped.flatMap(g=>g.requiredFragments||[]))];
 const add=({document:d,line:l})=>{
  const key=JSON.stringify([d.id,l.id,l.text]);if(seen.has(key))return;
  let doc=documents.find(x=>x.id===d.id);if(!doc){doc={id:d.id,lines:[]};documents.push(doc);}
  doc.lines.push({id:l.id,text:l.text});
  if(JSON.stringify(documents).length>budget){doc.lines.pop();if(!doc.lines.length)documents.splice(documents.indexOf(doc),1);return;}
  seen.add(key);selected.push({documentIndex:index.documents.findIndex(x=>x.id===d.id),...l});
 };
 for(const id of requiredFragments){const f=index.fragments.find(f=>f.id===id);if(f)add({document:index.documents[f.documentIndex],line:{...f,id:f.lineId,fragmentId:f.id}});}
 // Round-robin prevents the first large manual from displacing the remaining
 // candidates' source rows. All original documents stay in the local index.
 for(let at=0;queues.some(q=>at<q.length);at++)for(const q of queues)if(q[at])add(q[at]);
 for(const l of selected)pertinentTextKeys.push('text:'+String(l.text).normalize('NFKC').replace(/\s+/g,' ').trim());
 for(const row of queue(overview))add(row);
 return {documents,audit:{method:'per_candidate_literal_BM25_compact_shared_board',characterBudget:budget,serializedDocumentCharacters:JSON.stringify(documents).length,
  pertinentTextKeys,requiredFragments,requiredEvidenceMissing:requiredFragments.filter(id=>!selected.some(l=>l.fragmentId===id)),selectedCharacters:selected.reduce((n,l)=>n+l.text.length,0),originalsPreserved:true,
  candidates:relevant.map(r=>({candidateId:r.candidateId,...r.selection.audit})),
  selectedFragments:selected.map(({text,...audit})=>audit),
  sources:documents.map(d=>({id:d.id,...Object.fromEntries(['url','sha256','license','authority'].map(k=>[k,index.documents.find(x=>x.id===d.id)?.[k]])),lineIds:d.lines.map(l=>l.id)}))}};
}
export function selectCADQuery(request,targetIds,index,{expanded=false,terms=[],localCompatible=false,documentBudget=null}={}){
 const targets=(request.inventory?.candidates||[]).filter(c=>targetIds.includes(c.id));
 const reduction=associationEvidence(index,terms,documentBudget??(expanded?queryContextPolicy.expandedDocumentCharacters:queryContextPolicy.initialDocumentCharacters));
 const unknownVisibility=targets.filter(c=>!c.visibleIn?.length).map(c=>c.id),views=new Set();
 if(expanded||unknownVisibility.length)for(const i of request.images.filter(i=>i.role.startsWith('CAD_')))views.add(i.role.slice(4));
 else{const remaining=new Set(targetIds);while(remaining.size){const scores=['front','back','oblique'].map(view=>({view,ids:targets.filter(c=>remaining.has(c.id)&&c.visibleIn.some(v=>v.view===view)).map(c=>c.id)})).sort((a,b)=>b.ids.length-a.ids.length);if(!scores[0]?.ids.length)break;views.add(scores[0].view);scores[0].ids.forEach(id=>remaining.delete(id));}}
 const seenImages=new Set();const images=request.images.filter(i=>!i.role.startsWith('CAD_')||views.has(i.role.slice(4))).filter(i=>{const key=[i.sha256,i.region||'',i.orientation||''].join(':');if(seenImages.has(key))return false;seenImages.add(key);return true;});
 const inventory=request.inventory?{...request.inventory,candidates:targets,candidateEvidence:terms.filter(t=>targetIds.includes(t.candidateId)).map(t=>({candidateId:t.candidateId,nativeNames:t.nativeNames||[],documentHints:(t.requiredFragments||[]).map(id=>index.fragments.find(f=>f.id===id)).filter(Boolean).map(f=>({sourceId:f.sourceId,lineId:f.lineId})),status:'retrieval_hypothesis_not_verified_ownership'})),neighbourGeometry:request.inventory.candidates.map(c=>({id:c.id,centerMm:c.centerMm,side:c.side,footprintRatio:c.footprintRatio}))}:null;
 const out={...request,documents:compactAssociationDocuments(reduction.documents),inventory,images,targetIds,prompt:request.prompt+'\nReturn ONLY these candidate IDs: '+targetIds.join(', ')+'. Missing recorded CAD visibility is unknown, not physical absence. Other IDs are global spatial context, not requested identifications.',contextPrepared:true,contextAudit:{...reduction.audit,policy:queryContextPolicy.version,level:expanded?'expanded':'initial',targetIds,unknownVisibility,selectedImages:images.map(i=>({name:i.name,sha256:i.sha256,role:i.role})),globalGeometryPreservedForVerifier:true,neighbourContext:inventory?.neighbourGeometry?.length}};
 out.contextAudit.textCharacters=associationTextCharacters(out);
 const limit=localCompatible?queryContextPolicy.localTextCharacters:queryContextPolicy.targetContextCharacters-images.length*queryContextPolicy.imageCharacterEstimate;
 if(targetIds.length===1&&out.contextAudit.textCharacters>limit&&out.documents.length){
  const nextBudget=Math.max(0,reduction.audit.serializedDocumentCharacters-(out.contextAudit.textCharacters-limit));
  if(documentBudget===null||nextBudget<documentBudget)return selectCADQuery(request,targetIds,index,{expanded,terms,localCompatible,documentBudget:nextBudget});
 }
 out.contextAudit.localCompatibilityTarget=localCompatible?queryContextPolicy.localTextCharacters:null;
 out.contextAudit.estimatedContextCharacters=out.contextAudit.textCharacters+images.length*queryContextPolicy.imageCharacterEstimate;return out;
}
export function* adaptiveCADBatches(request,ids,index,termsFor,{localCompatible=false,expanded=false}={}){
 let batch=[];for(const id of ids){const next=[...batch,id],query=selectCADQuery(request,next,index,{terms:termsFor(next),localCompatible,expanded});const exceeds=query.contextAudit.requiredEvidenceMissing.length>0||(localCompatible?query.contextAudit.textCharacters>queryContextPolicy.localTextCharacters:query.contextAudit.estimatedContextCharacters>queryContextPolicy.targetContextCharacters);if(batch.length&&exceeds){yield batch;batch=[id];}else batch=next;}if(batch.length)yield batch;
}
export const inferenceLimitReached=error=>error?.routeState?noInferenceRoutes(error.routeState):!!inferenceCode(error);

export function assertCADQueryBudget(query){const a=query.contextAudit,limit=a.localCompatibilityTarget||queryContextPolicy.targetContextCharacters-query.images.length*queryContextPolicy.imageCharacterEstimate;if(a.textCharacters>limit||a.requiredEvidenceMissing.length){const e=Error('association_context_budget_exceeded');e.targetIds=query.targetIds;e.textCharacters=a.textCharacters;e.limit=limit;e.requiredEvidenceMissing=a.requiredEvidenceMissing;throw e;}}
