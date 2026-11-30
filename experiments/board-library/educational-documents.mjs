import path from 'node:path';
import fs from 'node:fs';
import {componentAvailability} from './component-availability.mjs';
import {discreteComponent} from './physical-entity.mjs';
import {componentPublisher,electricalValue} from './mechanical-dimensions.mjs';
import {createPublicFetcher} from './public-fetch.mjs';
import {searchPublicWeb} from './web-discovery.mjs';
import {discoveryPolicy,links} from './discovery.mjs';
import {hash} from './glb.mjs';
import {saveJSON} from './catalog.mjs';
import {throwIfStopped} from './operation-control.mjs';

const normalized=s=>String(s||'').normalize('NFKC').trim();
const fractionalRating=s=>/^\d+(?:\.\d+)?\/\d+(?:\.\d+)?\s*(?:[pnumkµ]?(?:W|V|A|F|H|OHM)|Ω)$/i.test(s);
const packageName=s=>/^(?:[A-Z]*QF[NPT]|[A-Z]*BGA|[A-Z]*LGA|[A-Z]*SO[IJP]?C?|[A-Z]*SOP|DIP|SMD|SMT|SOT|TO|DO|CONN|USB|DDR|SDRAM|CORTEX)[-_]?\d/i.test(s);
const partLike=s=>s.length>=4&&s.length<=80&&/[a-z]/i.test(s)&&/\d/.test(s)&&!electricalValue(s)&&!packageName(s)&&!/^\d+(?:[.,]\d+)?(?:[a-zµΩ%]+|[- ]*pins?|(?:x\d+(?:[.,]\d+)?)+(?:mm)?)$/i.test(s)&&/^[a-z0-9][a-z0-9._/-]*$/i.test(s);
export function documentedPartCandidates(component){
 const explicit=[component.partNumber,component.value].map(normalized).filter(s=>partLike(s)&&!fractionalRating(s));
 if(explicit.length)return [...new Set(explicit)];
 // Tokens already in a verified electrical record are search leads, not newly
 // inferred identities. Package codes, ratings and designators are not leads.
 return [...new Set((normalized(component.description).match(/\b[A-Z0-9][A-Z0-9._/-]*\d{2,}[A-Z0-9._/-]*\b/gi)||[]).filter(s=>partLike(s)&&!fractionalRating(s)))];
}
export function educationalDocumentQueries(record,{priority=()=>0}={}){
 const groups=new Map(),pending=[];
 for(const component of record.components||[]){
  if(!discreteComponent(component)||componentAvailability(component).kind==='educational')continue;
  const sources=(component.sources||[]).filter(s=>['publisher_ecad_registered_geometry','publisher_ecad_record'].includes(s.status)&&s.sha256);
  if(!sources.length)continue;
  const parts=documentedPartCandidates(component);
  if(!parts.length){pending.push({id:component.id,reason:'documented_part_identifier_missing_no_value_or_frequency_search'});continue;}
  for(const part of parts){const query={part,manufacturer:component.manufacturer||null,footprint:component.footprint||null,components:[component.id],sources, datasheets:component.datasheet?[component.datasheet]:[]};
   const key=JSON.stringify([query.manufacturer,part,query.footprint].map(s=>normalized(s).toLowerCase()));
   if(groups.has(key)){const prior=groups.get(key);prior.components.push(component.id);prior.sources.push(...sources);prior.datasheets.push(...query.datasheets);}else groups.set(key,query);
  }
 }
 const scores=new Map((record.components||[]).map(c=>[c.id,priority(c)]));
 return {queries:[...groups.values()].sort((a,b)=>Math.max(0,...b.components.map(id=>scores.get(id)||0))-Math.max(0,...a.components.map(id=>scores.get(id)||0))),pending};
}

export async function acquireEducationalDocuments(record,directory,{client=null,search=searchPublicWeb,policy=discoveryPolicy,emit=()=>{},priority}={}){
 const started=performance.now(),work=path.join(directory,'adaptive-education','component-documents'),plan=educationalDocumentQueries(record,{priority}),audit={schema:'component-educational-document-acquisition/1',queries:plan.queries,search:[],pending:[...plan.pending],errors:[],sources:[],inferences:0},resources=[],seen=new Map();
 if(!plan.queries.length){audit.elapsedMs=performance.now()-started;saveJSON(path.join(work,'acquisition.json'),audit);return {resources,audit};}
 client??=createPublicFetcher(work,policy);
 const originalResources=[...(record.onboarding?.resources||[]),...(record.enrichment?.acquisition?.resources||[])];
 const sourceExists=source=>originalResources.some(a=>{if(a.sha256!==source.sha256||a.status!=='downloaded'||!a.file)return false;const file=path.resolve(directory,a.file);return file.startsWith(path.resolve(directory)+path.sep)&&fs.existsSync(file)&&hash(fs.readFileSync(file))===source.sha256;});
 const retain=(response,q,evidence)=>{
  const pdf=response.bytes.subarray(0,5).toString()==='%PDF-',html=/html/i.test(response.headers?.['content-type']||'')||/^\s*(?:<!doctype html|<html)/i.test(response.bytes.subarray(0,512).toString());if(!pdf&&!html)return false;
  const existing=seen.get(response.sha256);if(existing){existing.componentDocumentVerification.parts=[...new Set([...existing.componentDocumentVerification.parts,q.part])];return true;}
  const resource={url:response.url,sha256:response.sha256,file:path.relative(directory,path.resolve(work,response.file)).replaceAll('\\','/'),status:'downloaded',kind:pdf?'documentation':'html',role:'documented_component',authority:evidence.basis==='datasheet_link_in_verified_electrical_record'?'electrical_record_datasheet_link':'component_publisher',license:{status:'undetermined',redistributionAuthorized:false},componentDocumentVerification:{status:'supported',parts:[q.part],components:q.components,evidence}};
  seen.set(response.sha256,resource);resources.push(resource);return true;
 };
 for(const [at,q] of plan.queries.entries()){
  throwIfStopped();emit('evidence_sources','running',null,{route:'public_documents',algorithm:'component_identity_and_publisher_document_search',processed:at,total:plan.queries.length});
  if(!q.sources.some(sourceExists)){audit.pending.push({part:q.part,reason:'electrical_source_integrity_missing'});continue;}
  let direct=false;
  for(const url of new Set(q.datasheets))try{
   if(!url.startsWith('https://'))continue;const response=await client.get(url);direct=retain(response,q,{basis:'datasheet_link_in_verified_electrical_record',url,sourceSHA256:q.sources.map(s=>s.sha256)})||direct;
  }catch(error){throwIfStopped();audit.errors.push({part:q.part,url,reason:error.message});}
  if(direct)continue;
  const query=[q.manufacturer,q.part,'official datasheet function operation'].filter(Boolean).join(' ');
  try{
   const leads=await search(query,client,audit,{...policy,queries:[query]});let found=false;
   for(const lead of leads){
    throwIfStopped();try{
     const response=await client.get(lead.url);if(response.bytes.subarray(0,5).toString()==='%PDF-'){audit.pending.push({part:q.part,url:lead.url,reason:'search_PDF_issuer_requires_publisher_page'});continue;}
     const publisher=componentPublisher(q,response);if(!publisher){audit.pending.push({part:q.part,url:lead.url,reason:'component_publisher_relation_unverified'});continue;}
     found=retain(response,q,{...publisher,basis:'component_publisher_product_page',query})||found;
     const documents=links(response.bytes.toString(),response.url).filter(l=>/\.pdf(?:[?#]|$)/i.test(l.url)&&(/datasheet|data sheet|reference manual|technical|application/i.test(l.text+' '+l.url)||l.text.includes(q.part)));
     for(const link of documents.slice(0,policy.maxDocumentPages))try{const doc=await client.get(link.url);retain(doc,q,{...publisher,basis:'component_publisher_document_link',link,query});}catch(error){throwIfStopped();audit.errors.push({part:q.part,url:link.url,reason:error.message});}
     if(found)break;
    }catch(error){throwIfStopped();audit.errors.push({part:q.part,url:lead.url,reason:error.message});if(error.message==='discovery_budget_exhausted')throw error;}
   }
   if(!found)audit.pending.push({part:q.part,reason:'verified_component_document_unavailable'});
  }catch(error){throwIfStopped();audit.errors.push({part:q.part,reason:error.message});if(error.message==='discovery_budget_exhausted'){audit.pending.push(...plan.queries.slice(at+1).map(q=>({part:q.part,reason:'existing_document_budget_exhausted'})));break;}}
 }
 audit.sources=resources.map(({file,url,sha256,componentDocumentVerification})=>({file,url,sha256,componentDocumentVerification}));audit.elapsedMs=performance.now()-started;audit.transport=client.stats?.();saveJSON(path.join(work,'acquisition.json'),audit);
 emit('evidence_sources',resources.length?'complete':'pending',resources.length?null:'component_document_evidence_pending',{documents:resources.length,queries:plan.queries.length,elapsedMs:audit.elapsedMs});return {resources,audit};
}
