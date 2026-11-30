import fs from 'node:fs';
import path from 'node:path';
import {hash} from './glb.mjs';
import {ROOT,saveJSON} from './catalog.mjs';
import {subprocess} from './pipeline.mjs';
import {plain} from './discovery.mjs';
import {indexDocuments} from './document-context.mjs';
import {operationSignal} from './operation-control.mjs';
import {productPage,productResource} from './product-evidence.mjs';
const operationIndexes=new WeakMap();
export const currentDocumentIndex=()=>operationIndexes.get(operationSignal())?.index||null;
// One operation's authorized sources, not a cache of earlier board results.
export async function operationDocuments(record,directory,additional=[],{extracted=new Map()}={}){
 const signal=operationSignal();let state=signal&&operationIndexes.get(signal);
 if(!state&&signal){state={extracted:new Map(),sources:new Set(),index:null};operationIndexes.set(signal,state);}
 if(state)extracted=state.extracted;
 const componentDocument=a=>a.role==='documented_component'&&a.componentDocumentVerification?.status==='supported'&&a.componentDocumentVerification.parts?.length&&a.componentDocumentVerification.evidence?.basis;
 const started=performance.now(),pages=record.onboarding?.discovery?.pages||[],items=[...pages.filter(p=>productPage(p,record.source.pageUrl)).map(p=>({...p,kind:'html',status:'downloaded'})),...[...(record.onboarding?.resources||[]),...(record.enrichment?.acquisition?.resources||[]),...(record.educationalDocumentEvidence?.resources||[]),...additional].filter(a=>componentDocument(a)||(a.kind==='html'?productPage(a,record.source.pageUrl):!a.parent||productResource(a,pages,record.source.pageUrl)||a.role==='requested_board'))],documents=[],audit={errors:[],extractionMs:0,reused:0};
 const extractor=path.join(ROOT,'experiments/multimodal-cad/documents.py'),version=hash(fs.readFileSync(extractor));
 const hashes=new Set();const unique=items.filter(a=>{if(a.status!=='downloaded'||!a.file||!a.sha256||['related_variant','part_or_template'].includes(a.role)||hashes.has(a.sha256)||state?.sources.has(a.sha256))return false;hashes.add(a.sha256);return true;});
 async function extract(a){
  const file=path.resolve(directory,a.file);if(!file.startsWith(path.resolve(directory)+path.sep))throw Error('source_outside_operation');const bytes=fs.readFileSync(file);if(hash(bytes)!==a.sha256)throw Error('source_changed');
  const pdf=bytes.subarray(0,5).toString()==='%PDF-',html=a.kind==='html'||/^\s*(?:<!doctype html|<html)/i.test(bytes.subarray(0,512).toString());if(!pdf&&!html)return null;
  const key=a.sha256+':'+(html?'html-plain/1':version);
  if(extracted.has(key)){audit.reused++;return extracted.get(key);}
  const work=(async()=>{const t=performance.now();let lines;if(html)lines=plain(bytes.toString()).split(/\n|(?<=[.!?])\s+/).map(text=>({text}));else{const saved=a.inspection&&path.resolve(directory,a.inspection);if(saved&&saved.startsWith(path.resolve(directory)+path.sep)&&fs.existsSync(saved)){const inspection=JSON.parse(fs.readFileSync(saved));if(inspection.type==='pdf')lines=inspection.pages?.map((p,i)=>({text:p.text||'',page:p.page??i+1}));}
   if(!lines){const dest=path.join(directory,'adaptive-education','extract-'+a.sha256.slice(0,20)+'.json');await subprocess('python',[extractor,file,a.url,dest]);lines=JSON.parse(fs.readFileSync(dest)).documents[0].lines;}}
   audit.extractionMs+=performance.now()-t;return lines;})();extracted.set(key,work);return work;
 }
 for(let at=0;at<unique.length;at+=2){const batch=unique.slice(at,at+2),results=await Promise.allSettled(batch.map(extract));for(const [i,r] of results.entries()){const a=batch[i];if(r.status==='rejected'){audit.errors.push({url:a.url,error:r.reason.message});continue;}if(!r.value?.length)continue;const id='D'+documents.length;documents.push({id,url:a.url,sha256:a.sha256,license:a.license,authority:a.authority||record.source?.authority,componentDocumentVerification:a.componentDocumentVerification,extractionVersion:version,lines:r.value.map((l,i)=>({...l,id:id+'-L'+(i+1)}))});}}
 if(state?.index)for(const [i,d] of documents.entries()){const old=d.id;d.id='D'+(state.index.documents.length+i);d.lines=d.lines.map(l=>({...l,id:l.id.replace(old+'-',d.id+'-')}));}
 const index=documents.length||!state?.index?indexDocuments(documents,state?.index):state.index;
 if(state){state.index=index;for(const d of documents)state.sources.add(d.sha256);}
 audit.indexMs=index.indexMs;audit.totalMs=performance.now()-started;audit.documents=index.documents.length;audit.newDocuments=documents.length;saveJSON(path.join(directory,'adaptive-education','document-extraction.json'),audit);return {documents:index.documents,index,audit};
}
