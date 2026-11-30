// Shared by the planner and the browser transport. Audit/provenance stays in
// the operation files; Gemini receives literal citations and physical context.
import {Schema} from 'firebase/ai';
import {schema as associationSchema} from '../cad-semantic-fallback/contract.mjs';
export const associationResponseSchema=(request,targetIds=request.targetIds)=>associationSchema(Schema,targetIds,(request.inventory.neighbourGeometry||request.inventory.candidates).map(c=>c.id));
export function associationTextParts(request, targetIds=request.targetIds) {
 return [{text:request.prompt},{text:JSON.stringify({inventory:request.inventory,documents:request.documents,targetIds})}];
}
export function associationTextCharacters(request) {
 // Count the serialized textual request, including escaping, keys and output
 // schema. Image bytes are separate and retain the existing image allowance.
 return JSON.stringify({contents:[{role:'user',parts:[...associationTextParts(request),...(request.images||[]).map(i=>({text:i.role}))]}],generationConfig:{responseMimeType:'application/json',responseSchema:associationResponseSchema(request),maxOutputTokens:32768}}).length;
}
export const compactAssociationDocuments=documents=>documents.map(d=>({id:d.id,lines:d.lines.map(l=>({id:l.id,text:l.text}))}));

// Names from CAD/ECAD are search clues, never verified ownership. In particular
// an unbound electrical record must not require a CAD binding to be searchable.
export function candidateDocumentTerms(prepared,targetIds,index) {
 const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 const rows=[];
 for(const candidate of prepared.cad.candidates.filter(c=>targetIds.includes(c.id))) {
  const names=(candidate.path||[]).filter(Boolean),nativeTerms=names.flatMap(n=>[n,...n.split(/[\s_]+/)]).filter(t=>/[a-z]/i.test(t)&&/\d/.test(t)),keys=nativeTerms.map(normalized).filter(k=>k.length>3);
  const components=(prepared.record.components||[]).filter(c=>{
   if(!c.sources?.some(s=>['publisher_ecad_registered_geometry','publisher_ecad_record'].includes(s.status)))return false;
   const hints=[c.footprint,c.partNumber].filter(Boolean).map(normalized);
   return hints.some(h=>h.length>3&&keys.some(k=>h.includes(k)||k.includes(h)));
  });
  // Require a term actually present in the document index; anonymous exporter
  // names with no source support cannot trigger generic document padding.
  const supported=nativeTerms.filter(t=>index.inverted[t.toLowerCase()]?.length);
  const plain=s=>String(s||'').normalize('NFKC').replace(/\s+/g,' ').trim();
  const requiredFragments=index.fragments.filter(f=>components.some(c=>c.description&&c.sources.some(s=>s.sha256===f.sourceSHA256)&&plain(f.text).startsWith(plain(c.label)+' ')&&plain(f.text).includes(plain(c.description)))).map(f=>f.id);
  rows.push({candidateId:candidate.id,nativeNames:names,terms:[...new Set([...supported,...components.flatMap(c=>[c.footprint,c.partNumber,c.label,c.description].filter(Boolean))])],requiredFragments,
   source:'native_CAD_names_and_compatible_ECAD_package_hypotheses',electricalCandidates:components.map(c=>c.id),missingEvidence:!supported.length&&!components.length?'no_documented_native_identifier_or_package':null});
 }
 return rows;
}
