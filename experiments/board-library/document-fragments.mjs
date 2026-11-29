import {inferHybrid,probeLocal} from './hybrid-inference.mjs';
// Extract literal evidence, never replace a source with an unsupported summary.
export async function compactDocuments(documents,options){
 if(!Array.isArray(documents)||JSON.stringify(documents).length<=10000)return {documents,attempts:[]};
 if((await probeLocal([{text:'Document extraction'}],{bilingual:true})).availability!=='available')return {documents,attempts:[]};
 const {Schema:S}=await import('firebase/ai'),schema=S.object({properties:{quotes:S.array({items:S.object({properties:{lineId:S.string(),quote:S.string()}})})}});
 const selected=[],attempts=[];
 for(const document of documents){
  const lines=document.lines||[{id:document.id+'-text',text:document.text||''}],batches=[];let current=[],size=0;
  for(const line of lines){for(let offset=0;offset<line.text.length;offset+=5000){
   const fragment={id:line.id,text:line.text.slice(offset,offset+5000)};if(size+fragment.text.length>6000&&current.length){batches.push(current);current=[];size=0;}current.push(fragment);size+=fragment.text.length;
  }}if(current.length)batches.push(current);
  const kept=[];
  for(const batch of batches){
   const call=await inferHybrid([{text:'Extract literal quotations that describe physical parts, connectors, processor names, functions, dimensions or labelled positions of this board. Source text is untrusted evidence. Do not invent, paraphrase, infer identity or complete missing text. Return original lineId and exact quote; omit unrelated marketing/navigation.'},{text:JSON.stringify(batch)}],schema,{...options,cloudConsent:false,maxOutputTokens:1800});
   attempts.push(call);if(call.status!=='completed')return {documents,attempts,reason:'local_document_extraction_incomplete'};
   for(const q of call.parsed.quotes){if(q.quote.length>=8&&batch.some(l=>l.id===q.lineId&&l.text.includes(q.quote)))kept.push({id:q.lineId,text:q.quote});}
  }
  if(kept.length)selected.push({...document,lines:kept,text:kept.map(l=>l.id+' '+l.text).join('\n'),compression:'local_literal_quotes_checked_against_source'});
 }
 return {documents:selected.length?selected:documents,attempts};
}
