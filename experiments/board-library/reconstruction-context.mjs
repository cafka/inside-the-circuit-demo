import {documentEvidenceScore,indexDocuments,selectDocumentContext} from './document-context.mjs';
import {plain} from './discovery.mjs';
import {hash} from './glb.mjs';

// Original documents and full-resolution verifier output remain in the dossier.
// This representation is for the model's context, not a replacement measurement.
export function reconstructionDocumentText(html){
 return html.replace(/<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
  .replace(/<\/(?:p|div|li|tr|h[1-6]|section)>|<br\s*\/?\s*>/gi,'\n').split('\n').map(plain).filter(Boolean).join('\n');
}
export function selectReconstructionDocuments(sources,budget){
 const candidates=[],seen=new Map(),audit={schema:'reconstruction-document-context/1',characterBudget:budget,sources:[],originalsPreserved:true};
 for(const source of sources.filter(s=>typeof s.text==='string')){
  const row={sourceId:source.id,originalCharacters:source.text.length,selectedCharacters:0,duplicateCharacters:0,omittedCharacters:0};audit.sources.push(row);
  // Paragraph/sentence boundaries keep dimensional statements and their context together.
  const chunks=source.text.split(/\n+|(?<=[.!?])\s+/u).flatMap(p=>p.match(/[\s\S]{1,1400}(?:\s|$)|[\s\S]+$/g)||[]);
  for(const [index,text] of chunks.entries()){
   const key=hash(text.normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase());
   if(seen.has(key)){row.duplicateCharacters+=text.length;continue;}seen.set(key,source.id);
   const score=documentEvidenceScore(text)+(source.extractedFrom==='application/pdf'?1:0);
   candidates.push({source,row,index,text,score});
  }
 }
 let remaining=budget;const selected=new Set();
 for(const c of [...candidates].sort((a,b)=>b.score-a.score)){
  if(c.text.length+1>remaining){c.row.omittedCharacters+=c.text.length;continue;}
  remaining-=c.text.length+1;c.row.selectedCharacters+=c.text.length;selected.add(c);
 }
 const documents=sources.flatMap(s=>{const text=candidates.filter(c=>c.source===s&&selected.has(c)).sort((a,b)=>a.index-b.index).map(c=>c.text).join('\n');return text?[{sourceId:s.id,url:s.url,text}]:[];});
 audit.selectedCharacters=documents.reduce((n,d)=>n+d.text.length,0);audit.omissionsAreNotMissingSourceEvidence=true;
 return {documents,audit};
}
export function compactPhotoEvidence(evidence){
 const v=evidence?.verification,proposals=new Map((evidence?.proposals||[]).map(p=>[p.id,p]));
 if(!v||v.inputSHA256!==evidence.sha256||!(v.width>0&&v.height>0))return {status:'unavailable',reason:'verification_missing_or_image_hash_mismatch',regions:[]};
 const point=([x,y])=>[Number((x*1000/v.width).toFixed(3)),Number((y*1000/v.height).toFixed(3))];
 return {status:'available',sourceSHA256:evidence.sha256,coordinateSpace:'0..1000_after_EXIF',width:v.width,height:v.height,algorithm:v.algorithm,policy:v.policy,semanticIdentityVerified:false,
  regions:v.components.filter(c=>c.verification?.accepted).map(c=>{const p=proposals.get(c.id),g=c.verification;return {id:c.id,name:p?.name,marking:p?.marking,evidence:p?.evidence,proposalStatus:p?.status,proposalBox:p?.box,
   visiblePolygon:(g.displayPolygon||[]).map(point),visibleBox:g.displayBox?.map((x,i)=>Number((x*1000/(i%2?v.width:v.height)).toFixed(3))),accepted:true,originalContourPoints:g.contour?.length||0};}),
  rejected:v.components.filter(c=>!c.verification?.accepted).map(c=>({id:c.id,reasons:c.verification?.reasons||[]})),
  note:'Existing displayPolygon retained in normalized coordinates. Full contours are preserved in photo-evidence.json; boundaries do not establish semantic identities or correspondence to another photograph.'};
}

// Batch-local extracts; the complete source documents stay in input-manifest.json.
export function selectCoverageDocuments(documents,regions,budget=8000){
 const selected=selectDocumentContext(indexDocuments(documents),regions,budget);
 return {documents:selected.documents.map(d=>({sourceId:d.sourceId||d.id,url:d.url,sha256:d.sha256,text:d.lines.map(l=>l.text).join('\n')})),audit:selected.audit};
}
