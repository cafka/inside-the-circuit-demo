import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {plain,links,documentURL,documentedIdentityMatch,identityWords,hasPublisherEvidence,publisherDocument} from './discovery.mjs';
import {parseIdentity} from '../../src/identity/schema.mjs';
import {photoIdentityEvidence} from './photo-identity-evidence.mjs';

// Navigation/footer mentions of other products are not feature corroboration.
export function photoDocumentBody(html){
 const article=html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1]||html;
 const heading=/<h1\b[^>]*>[\s\S]*?<\/h1>/i.exec(article);
 return plain((heading?article.slice(heading.index):article).split(/<footer\b/i)[0].replace(/<(?:nav|aside|script|style)\b[^>]*>[\s\S]*?<\/(?:nav|aside|script|style)>/gi,''));
}
export function loadPhotoIdentitySources(directory,discovery){
 const pages=(discovery.pages||[]).map((page,i)=>{
  const file=path.resolve(directory,page.file||'');if(!file.startsWith(path.resolve(directory)+path.sep))throw Error('document_outside_operation');
  const bytes=fs.readFileSync(file);if(createHash('sha256').update(bytes).digest('hex')!==page.sha256)throw Error('photo_identity_document_changed');
  const html=bytes.toString('utf8');return {...page,id:'document-'+i,html,links:links(html,page.url),text:photoDocumentBody(html).slice(0,24000)};
 });
 const name=[discovery.identity?.manufacturer,discovery.identity?.model].filter(Boolean).join(' ');
 const primary=pages.filter(p=>publisherDocument(discovery,p)&&documentedIdentityMatch(name,p.heading||p.title,p.text+' '+discovery.authority.publisher));
 return pages.map(p=>{
  // An observed reciprocal link to the verified product page authorizes this
  // exact product guide, including a redirected host, never the entire host.
  const heading=String(p.heading||p.title||'').replace(/^(?:get(?:ting)? started(?: with)?|using|quick start(?: for)?)\s+(?:the\s+)?/i,'');
  const via=primary.find(root=>documentedIdentityMatch(name,heading,p.text+' '+discovery.authority.publisher)&&new URL(p.url).origin===new URL(root.url).origin&&root.links.some(l=>documentURL(l.url)===documentURL(p.url))&&p.links.some(l=>documentURL(l.url)===documentURL(root.url)));
  return {id:p.id,url:p.url,heading:p.heading||p.title,sha256:p.sha256,text:p.text,supported:primary.includes(p)||!!via,
   provenance:{basis:primary.includes(p)?'verified_product_document':via?'observed_reciprocal_exact_product_guide':'unverified',productPage:via?.url||null}};
 });
}
const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[‐‑–—]/g,'-');
const tokens=s=>(normalized(s).match(/[a-z0-9]+(?:[-.][a-z0-9]+)*/g)||[]).flatMap(t=>[t,...t.split(/[-.]/)]);
const negates=(text,term)=>{const escaped=term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp('\\b(?:no|without|sin)\\s+(?:(?:a|an|any|visible|onboard|built-in)\\s+){0,2}'+escaped+'\\b|\\b'+escaped+'\\s+(?:(?:is|was|are|es|esta)\\s+)?(?:absent|missing|not present|ausente)','i').test(text);};
const descriptiveWords=new Set('the and with from this that through into onto under over between several other than its your their board pcb visible distinctive characteristic exact model name logo marking printed text main metal shield narrow form factor top bottom left right edge edges front back on at of to in a an is has have connector connectors module modules port ports rows row dual single black white green blue silver small large pads position layout shape arranged resembles similar generic photograph image placa modelo marca visible con en del los las'.split(' '));
export function evaluatePhotoDocuments(photo,discovery,sources){
 const identity=photo.identity,parsed=parseIdentity(JSON.stringify(identity)),evidence=photo.observation?.validation?.identityEvidence||photo.identityEvidence;
 const boardPresence=photo.observation?.validation?.boardPresence||photo.boardPresence;
 const audit={status:'pending',reason:'documented_identity_missing',source:'local_document_comparison_not_Nano',originalCandidates:identity,documentaryCandidate:discovery.identity||null,independentOCRVerification:false,independentPixelVerification:false,featureMethod:'literal_document_terms_for_reported_visual_features',contradictions:[],featureChecks:[],documentChecks:[],probability:null};
 const fail=reason=>({...audit,reason,identity:null});
 if(!parsed.valid||boardPresence!=='present'||!['identified','partial'].includes(identity.status)||identity.alternatives.length)return fail('photo_identity_unresolved');
 const gate=photoIdentityEvidence(identity,evidence,{boardPresence});if(gate.reason==='competing_identity_candidates')return fail(gate.reason);if(gate.reason==='contradictory_identity_evidence')return {...fail(gate.reason),contradictions:gate.contradictions};
 if(!hasPublisherEvidence(discovery)||!discovery.identity)return fail('documented_identity_missing');
 const name=[identity.manufacturer,identity.model].filter(Boolean).join(' '),authority=discovery.authority;
 const publisher=[discovery.identity.manufacturer,authority.publisher,authority.organization,authority.homepage,authority.requestedHomepage].filter(Boolean).join(' ');
 if(!identity.model)return fail('model_candidate_missing');
 if(!documentedIdentityMatch(name,discovery.identity.model,publisher))audit.contradictions.push('documented_model_differs');
 if(identity.manufacturer&&!identityWords(identity.manufacturer).every(w=>identityWords(publisher).includes(w)))audit.contradictions.push('documented_manufacturer_differs');
 if(identity.hardwareRevision&&discovery.identity.hardwareRevision&&identityWords(identity.hardwareRevision).join(' ')!==identityWords(discovery.identity.hardwareRevision).join(' '))audit.contradictions.push('documented_revision_differs');
 if(audit.contradictions.length)return fail('contradictory_identity_evidence');
 const verified=sources.filter(s=>s.supported),identityTokens=new Set(tokens([identity.manufacturer,identity.family,identity.model].filter(Boolean).join(' '))),used=new Set();
 for(const observation of identity.visualEvidence){
  const terms=[...new Set(tokens(observation))].filter(t=>t.length>2&&/[a-z]/.test(t)&&!identityTokens.has(t)&&!descriptiveWords.has(t));
  for(const source of verified){
   const choices=source.text.split(/(?<=[.!?])\s+/).flatMap(quote=>terms.filter(t=>!tokens(t).some(k=>used.has(k))&&tokens(quote).includes(t)).map(term=>({term,quote}))).sort((a,b)=>a.quote.length-b.quote.length);
   if(!choices.length)continue;
   const positive=choices.find(c=>!negates(c.quote,c.term)),{term,quote}=positive||choices[0];
   // Negation must concern the observed feature, not e.g. an unrelated
   // "cable not required" sentence elsewhere in a setup guide.
   if(negates(observation,term)||!positive){audit.contradictions.push('visual_document_feature_polarity_conflict');break;}
   tokens(term).forEach(t=>used.add(t));audit.featureChecks.push({observation,term,sourceId:source.id,url:source.url,sha256:source.sha256,quote,sourceScope:source.provenance});break;
  }
 }
 audit.documentChecks=verified.map(s=>({sourceId:s.id,url:s.url,sha256:s.sha256,provenance:s.provenance,accepted:true}));
 if(audit.contradictions.length)return fail('contradictory_identity_evidence');
 const sufficient=verified.length>0&&(gate.reason==='model_text_proposed_with_image_region'||audit.featureChecks.length>=2);
 if(!sufficient)return fail('discriminating_visual_document_evidence_missing');
 const revisionVerified=identity.hardwareRevision&&discovery.identity.hardwareRevision&&identityWords(identity.hardwareRevision).join(' ')===identityWords(discovery.identity.hardwareRevision).join(' ');
 // Do not upgrade the model's uncertainty or fill an unobserved revision.
 const supportedIdentity={...identity,manufacturer:identity.manufacturer||discovery.identity.manufacturer,hardwareRevision:revisionVerified?identity.hardwareRevision:null,boardId:null,basis:'visual_candidate_with_publisher_documentation',probability:null};
 return {...audit,status:'supported',reason:'visual_features_and_retrieved_publisher_documents',identity:supportedIdentity,unconfirmedRevision:revisionVerified?null:identity.hardwareRevision,
  visualGate:photoIdentityEvidence(supportedIdentity,evidence,{boardPresence,documentary:{status:'supported',identity:supportedIdentity}}),inferenceRequired:false};
}
