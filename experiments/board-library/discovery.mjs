import fs from 'node:fs';
import path from 'node:path';
import {searchPublicWeb} from './web-discovery.mjs';
import {documentationQuery} from './documentation-query.mjs';
import {DIR} from './catalog.mjs';
export const hasPublisherEvidence=d=>['reciprocal_publisher_links','publisher_page_links'].includes(d?.authority?.status);
export const discoveryPolicy=JSON.parse(fs.readFileSync(path.join(DIR,'discovery-policy.json')));
export const normalizeName=s=>String(s).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const words=s=>normalizeName(s).split(' ').filter(Boolean);
// Coverage alone accepts a longer, incompatible product variant. Every heading
// token must belong to the requested identity; omitted manufacturer is allowed.
export const identityWords=s=>words(String(s||'').replace(/\b(?:revision|rev|r)\s*[.-]?\s*(\d+(?:\.\d+)*)\b/gi,' revision$1 '));
export const compatibleProductHeading=(name,heading)=>{const requested=new Set(identityWords(name)),actual=identityWords(heading.replace(/\s+(?:data\s*sheet|technical specifications|technical reference)\s*$/i,''));return actual.length>=2&&actual.every(w=>requested.has(w));};
export function documentedIdentityMatch(name,heading,context){
 const requested=identityWords(name),actual=identityWords(heading.replace(/\s+(?:data\s*sheet|technical specifications|technical reference)\s*$/i,'')),start=requested.indexOf(actual[0]),missing=requested.slice(0,start),contextTokens=new Set(identityWords(context));
 // Omitted manufacturer words must occur in the retrieved page/host. Missing
 // model/revision tokens containing digits can never be excused by footer text.
 return start>=0&&start+actual.length===requested.length&&actual.every((w,i)=>w===requested[start+i])&&compatibleProductHeading(name,heading)&&missing.every(w=>!/[0-9]/.test(w)&&contextTokens.has(w));
}
export const coverage=(name,text)=>{const tokens=words(name),hay=new Set(words(text));return tokens.filter(t=>hay.has(t)).length/tokens.length;};
export function matchedModel(name,heading){
  if(compatibleProductHeading(name,heading))return heading.replace(/\s+(?:data\s*sheet|technical specifications|technical reference)\s*$/i,'').trim();
  const tokens=name.trim().split(/\s+/),h=' '+normalizeName(heading)+' ';
  for(let length=tokens.length;length>=2;length--)for(let start=0;start<=tokens.length-length;start++){
    const phrase=tokens.slice(start,start+length).join(' ');if(h.includes(' '+normalizeName(phrase)+' '))return phrase;
  }
  return null;
}
const decode=s=>s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ').replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n));
export const plain=s=>decode(s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());
// Only known tracking parameters are immaterial. Product/revision query values
// are preserved unless an observed redirect or a corroborated canonical says so.
export function documentURL(value){try{const u=new URL(value);u.hash='';for(const key of [...u.searchParams.keys()])if(/^utm_|^(gclid|fbclid|msclkid)$/i.test(key))u.searchParams.delete(key);u.searchParams.sort();u.pathname=u.pathname.replace(/\/$/,'')||'/';return u.href;}catch{return null;}}
const uniqueEvidence=items=>[...new Map(items.filter(Boolean).map(x=>[JSON.stringify(x),x])).values()];
export function mergeResourceEvidence(a,b){
 const rank=x=>Number(x.productScoped||x.role==='requested_board')*4+Number(!!x.license?.id)*2+Number(!!x.archiveLicenses?.length);
 const preferred=rank(b)>rank(a)?b:a;
 const origin=x=>({url:x.url,requestedUrl:x.requestedUrl,parent:x.parent,parentSHA256:x.parentSHA256,text:x.text,productScoped:!!x.productScoped,correspondence:x.correspondence,license:x.license});
 const origins=uniqueEvidence([...(a.provenance?.origins||[origin(a)]),...(b.provenance?.origins||[origin(b)])]);
 const licenses=uniqueEvidence([...(a.licenses||[]),a.license,...(b.licenses||[]),b.license]);
 return {...a,...preferred,productScoped:!!(a.productScoped||b.productScoped),license:licenses.find(l=>l?.id)||preferred.license,licenses,provenance:{...preferred.provenance,origins},archiveLicenses:uniqueEvidence([...(a.archiveLicenses||[]),...(b.archiveLicenses||[])])};
}
function canonicalURL(html,base){for(const m of html.matchAll(/<link\b[^>]*>/gi)){if(!/\brel=["'][^"']*\bcanonical\b/i.test(m[0]))continue;try{return new URL(decode(m[0].match(/\bhref=["']([^"']+)/i)?.[1]||''),base).href;}catch{}}return null;}
function pageAliases(html,name,url){const product=documentProduct(html,name,url);return [product].filter(Boolean).flatMap(p=>['name','alternateName','sku','mpn','productID'].flatMap(field=>[p[field]].flat().filter(x=>typeof x==='string'&&x.length>=3).map(value=>({value,field,basis:'publisher_product_metadata'}))));}
// A store may put Search before its product heading and append a functional
// subtitle. Only structured Product metadata with the exact observed URL/model
// slug can supply that shortened identity; it never overrides a variant URL.
function documentProduct(html,name,url){
 const context=plain(html)+' '+new URL(url).hostname.replaceAll('.',' ');
 for(const p of structuredData(html).filter(p=>[p['@type']].flat().includes('Product'))){
  if(compatibleProductHeading(name,p.name||''))return {...p,identityHeading:p.name};
  const parts=String(p.name||'').split(/\s+[|–—-]\s+/),heading=parts[0];if(parts.length<2||!documentedIdentityMatch(name,heading,context))continue;
  // Explicit revisions and one-word variant qualifiers are not subtitles.
  if(parts.slice(1).some(s=>identityWords(s).length<2||/\b(?:rev(?:ision)?\s*\d|[rv]\d)/i.test(s)))continue;
  try{const u=new URL(p.url);if(u.search||documentURL(u.href)!==documentURL(url)||normalizeName(decodeURIComponent(u.pathname.split('/').filter(Boolean).at(-1)))!==normalizeName(heading))continue;}catch{continue;}
  return {...p,identityHeading:heading,identityBasis:'structured_product_title_and_exact_model_url'};
 }
 return null;
}
const technicalLink=s=>/cad|schematic|pinout|mechanic|design|download|3d|eagle|kicad|layout|board files|hardware files/i.test(s||'');
const accessoryLink=s=>/accessor|add.on|replacement|enclosure|template/i.test(s||'');
function observedURLs(client,requested,final){
 const urls=new Set([requested].filter(Boolean));
 for(let pass=0;pass<5;pass++)for(const row of client.log||[])if(row.redirect&&urls.has(row.url))urls.add(row.redirect);
 if(final===requested||urls.has(final))urls.add(final);
 return [...urls];
}
export function publisherDocument(discovery,page){
 if(!hasPublisherEvidence(discovery)||!page?.url)return false;
 try{
  if((discovery.authority.documentURLs||[]).some(u=>documentURL(u)===documentURL(page.url)))return true;
  const host=new URL(discovery.authority.requestedHomepage||discovery.authority.homepage||discovery.selectedPage).hostname.replace(/^www\./,''),trusted=url=>{const actual=new URL(url).hostname;return actual===host||actual.endsWith('.'+host);};
  if(trusted(page.url))return true;
  // Only an observed redirect from the verified publisher grants this exact document.
  const chain=page.observedURLs||[];
  return !!page.requestedUrl&&trusted(page.requestedUrl)&&chain.includes(page.requestedUrl)&&chain.includes(page.url);
 }catch{return false;}
}
function productDocumentPath(page,name){
 const u=new URL(page.url),parts=u.pathname.split('/').filter(Boolean),at=parts.findIndex(p=>documentedIdentityMatch(name,p,plain(page.html||'')+' '+u.hostname.replaceAll('.',' ')));
 return at>=0?u.origin+'/'+parts.slice(0,at+1).join('/')+'/':null;
}
export function qualifyPages(discovery){
 const primary=discovery.pages.find(p=>p.url===discovery.selectedPage);if(!primary)return;
 const name=discovery.input;
 for(const p of discovery.pages){
  const identityMatch=p.identityMatch??documentedIdentityMatch(name,p.heading||p.title,plain(p.html||'')+' '+new URL(p.url).hostname.replaceAll('.',' '));
  const equivalent=[p.url,p.requestedUrl,p.canonicalURL].filter(Boolean).some(u=>[primary.url,primary.requestedUrl,primary.canonicalURL].filter(Boolean).some(v=>documentURL(u)===documentURL(v)));
  // A canonical hint cannot override a different explicit product heading.
  const linkedBack=p.links?.some(l=>documentURL(l.url)===documentURL(primary.url)&&coverage(discovery.identity.model,l.text)===1);
  const productPath=productDocumentPath(primary,name),scopedPath=productPath&&p.url.startsWith(productPath);
  const genericHeading=!p.h1||/^(?:technical |hardware |product )?(?:documentation|downloads?|resources?|design files|technical specifications)$/i.test(p.h1);
  const navigationHeading=String(p.heading||p.h1||'').replace(/^(?:get(?:ting)? started(?: with)?|using|quick start(?: for)?)\s+(?:the\s+)?/i,'');
  const contextualIdentity=documentedIdentityMatch(name,navigationHeading,plain(p.html||'')+' '+new URL(p.url).hostname.replaceAll('.',' '));
  const supported=publisherDocument(discovery,p)&&(identityMatch||(equivalent&&genericHeading&&linkedBack)||(p.relatedFrom===primary.url&&scopedPath&&linkedBack&&(genericHeading||contextualIdentity)));
  p.productScope={status:supported?'supported':'undetermined',basis:identityMatch?'documented_product_identity':equivalent?'observed_equivalent_page':'product_scoped_document_links',productPage:primary.url,documentURL:p.url,documentSHA256:p.sha256,physicalRevision:discovery.identity.hardwareRevision??null};
  p.aliases=pageAliases(p.html||'',name,p.url);
 }
}
export function scopeTechnicalResource(resource,discovery){
 const kind=resource.kind||assetKind(resource.url,resource.text),parents=discovery.pages?.filter(p=>[p.url,p.requestedUrl,p.canonicalURL].filter(Boolean).some(u=>[resource.parent,resource.publisherDocumentURL].filter(Boolean).some(v=>documentURL(u)===documentURL(v))))||[],parent=parents.find(p=>p.productScope?.status==='supported')||parents[0];
 const aliases=[discovery.identity?.model,...(parent?.aliases||[]).map(x=>x.value)].filter(Boolean);
 const label=resource.text||'',context=resource.context||label;
 const aliasInLink=aliases.some(alias=>normalizeName(alias).length>=3&&coverage(alias,decodeURIComponent(resource.url)+' '+label)===1);
 const scoped=(parent?.productScope?.status==='supported'||resource.parentProductScope?.status==='supported')&&(!resource.repository||resource.productFileScope?.status==='supported');
 const supported=scoped&&['step','glb','cad','schematic','pinout'].includes(kind)&&!accessoryLink(label)&&!resource.partsOnly&&(technicalLink(context)||aliasInLink||['step','glb'].includes(kind));
 return {...resource,kind,productScoped:!!supported,correspondence:{status:supported?'supported':'undetermined',basis:supported?'observed_technical_link_in_verified_product_document':'product_document_or_link_scope_missing',parent:resource.parent,parentSHA256:resource.parentSHA256,productScope:parent?.productScope||resource.parentProductScope,linkText:label,linkContext:resource.context,aliases:parent?.aliases||[],commercialIdentity:discovery.identity,physicalRevision:discovery.identity?.hardwareRevision??null}};
}
export function links(text,base){
  // Script templates are not observed document links. Nested <img> elements
  // are scanned independently so an enclosing gallery anchor cannot swallow them.
  text=text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ');
  const items=[],imageParents=new Map();
  for(const m of text.matchAll(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
    try{const url=new URL(decode(m[1]),base),nested=m[2].match(/<img\b[^>]*>/i)?.[0],caption=plain(m[2]||'')||plain(nested?.match(/alt=["']([^"']*)/i)?.[1]||'');if(url.protocol==='https:'){items.push({url:url.href,text:caption,context:plain(text.slice(Math.max(0,m.index-240),m.index+m[0].length+100)),type:nested&&assetKind(url.href)==='image'?'img':'a',documentOffset:m.index});
     if(nested&&assetKind(url.href)==='image'){const src=nested.match(/\bsrc=["']([^"']+)/i)?.[1];if(src)imageParents.set(new URL(decode(src),base).href,url.href);}
    }}catch{}
  }
  for(const m of text.matchAll(/<img\b[^>]*>/gi)){
    const tag=m[0],caption=plain(tag.match(/\balt=["']([^"']*)/i)?.[1]||''),src=tag.match(/\bsrc=["']([^"']+)["']/i)?.[1];
    // Select an actual publisher-supplied high-resolution alternative. Never
    // synthesize CDN URLs or resize a thumbnail and call it a better source.
    const variants=(tag.match(/\bsrcset=["']([^"']+)["']/i)?.[1]||'').split(',').map(value=>{const v=value.trim().match(/^(\S+)\s+(\d+(?:\.\d+)?)([wx])$/);if(!v)return null;try{const url=new URL(decode(v[1]),base);return url.protocol==='https:'?{url:url.href,size:Number(v[2]),unit:v[3]}:null;}catch{return null;}}).filter(Boolean);
    const unit=variants.some(v=>v.unit==='w')?'w':'x',largest=variants.filter(v=>v.unit===unit).sort((a,b)=>b.size-a.size)[0];
    if(largest)items.push({url:largest.url,text:caption,type:'img',sourceAttribute:'srcset',sourceResolution:{value:largest.size,unit:largest.unit},documentOffset:m.index});
    try{if(!src)continue;const url=new URL(decode(src),base);if(url.protocol==='https:')items.push({url:url.href,text:caption,type:'img',thumbnailOf:imageParents.get(url.href)||(largest?.url!==url.href?largest?.url:null)||null,documentOffset:m.index});}catch{}
  }
  for(const m of text.matchAll(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g))items.push({url:m[2],text:m[1],type:'a',documentOffset:m.index});
  for(const m of text.matchAll(/https:\/\/[^\s)<>"\]]+/g))if(!items.some(x=>x.url===decode(m[0])))items.push({url:decode(m[0]),text:'',type:'a',documentOffset:m.index});
  // Preserve differently labelled occurrences: a footer link must not replace a
  // well documented download link to the same URL.
  return uniqueEvidence(items.sort((a,b)=>a.documentOffset-b.documentOffset).map(({documentOffset,...x})=>({...x,url:x.url.split('#')[0]})));
}
export function assetKind(url,label=''){
  const s=decodeURIComponent(new URL(url).pathname),context=s+' '+label;
  if(/\.(step|stp)$/i.test(s))return 'step';if(/\.glb$/i.test(s))return 'glb';
  if(/\.(zip|7z|rar|tar|tgz|gz|bz2|xz|kicad_pcb|pcbdoc|pcb|brd|asc|lay|cad|cpa|sch|schdoc|kicad_sch|dxf|iges|igs|gltf|obj|stl|ply|dae|fbx|3mf|wrl|vrml|brep|x_t|sldprt|sldasm|fcstd|gbr|ger|drl)$/i.test(s))return 'cad';
  if(/\.pdf$/i.test(s))return /schematic|sch[_.-]/i.test(context)?'schematic':/pinout/i.test(context)?'pinout':/layout/i.test(context)?'layout':'documentation';
  if(/\.(png|jpe?g|webp|svg)$/i.test(s))return /pinout/i.test(context)?'pinout':'image';return null;
}
export function resourceRole(resource,identity){
 if(resource.kind==='image'||resource.kind==='pinout')return 'linked_document'; // A product gallery suffix is not a hardware revision.
 const file=decodeURIComponent(new URL(resource.url).pathname.split('/').at(-1)),base=normalizeName(file.replace(/\.[^.]+$/,'').replace(/([a-z0-9])([A-Z])/g,'$1 $2'));
 const model=normalizeName(identity.model),manufacturer=normalizeName(identity.manufacturer||'');
 let remainder=base.replace(model,' ').replace(manufacturer||/^$/,' ').trim();
 remainder=remainder.replace(/\b(cad|altium|schematic|schematics|layout|datasheet|pinout|files|model|models|3d|pcb|gerber)\b/g,'').replace(/\s+/g,' ').trim();
 if(/\/(3dmodels|footprints|parts|components|templates)\//i.test(resource.url))return 'part_or_template';
 if(resource.productScoped&&['step','glb','cad','schematic','pinout'].includes(resource.kind)){
  // Publisher scope authorizes a source, not every accessory/variant in its folder.
  const tail=base.includes(model)?base.slice(base.indexOf(model)+model.length).replace(/\b(cad|altium|schematic|schematics|layout|datasheet|pinout|files|model|models|3d|pcb|gerber)\b/g,'').trim():'';
  if(tail||/\b(case|enclosure|accessory|accessories|add[ -]?on|template)\b/i.test(base))return 'related_variant';
  return 'requested_board';
 }
 if(base.includes(model))return remainder?'related_variant':'requested_board';
 return 'linked_document';
}
export const structuredData=html=>[...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(m=>{try{const j=JSON.parse(m[1]);return Array.isArray(j)?j:j['@graph']||[j];}catch{return[];}});
export function publishedSearchLinks(html,base,name){
 const out=[];
 for(const data of structuredData(html))for(const action of [data.potentialAction].flat().filter(Boolean)){
  if(action['@type']!=='SearchAction')continue;
  const template=typeof action.target==='string'?action.target:action.target?.urlTemplate;
  if(typeof template!=='string'||!template.includes('{search_term_string}'))continue;
  try{const url=new URL(template.replaceAll('{search_term_string}',encodeURIComponent(name)),base);if(url.protocol==='https:'&&url.origin===new URL(base).origin)out.push({url:url.href,text:name,type:'a',basis:'publisher_declared_search_action'});}catch{}
 }
 return out;
}
export function documentPublisherEvidence(name,candidate,document){
 const lines=(document.pages?.[0]?.text||'').split(/\r?\n/).map(s=>s.trim());
 if(![document.metadata?.title,...lines].some(s=>s&&documentedIdentityMatch(name,s,lines.join(' '))))return null;
 const all=(document.pages||[]).flatMap(p=>String(p.text||'').split(/\r?\n/));
 const statement=all.map(s=>s.trim().match(/^(.+?) is a (?:registered )?trademark of (.+?)\.?$/i)).find(Boolean);
 if(!statement)return null;
 const [,brand,manufacturer]=statement,compact=s=>normalizeName(s).replaceAll(' ','');
 if(!new URL(candidate.url).hostname.split('.').slice(0,-1).some(part=>compact(part)===compact(brand)))return null;
 if(!lines.some(s=>normalizeName(s)===normalizeName(manufacturer)))return null;
 const observed=[candidate.url,...(candidate.navigationEvidence||[]).map(p=>p.url)];
 const back=(document.links||[]).find(l=>{try{return new URL(l.url).origin===new URL(candidate.url).origin&&observed.some(u=>documentURL(u)===documentURL(l.url));}catch{return false;}});
 if(!back)return null;
 return {status:'supported',manufacturer,brand,homepage:back.url,statement:statement[0],basis:'exact_product_document_trademark_publisher_and_reciprocal_portal_links',documentSHA256:document.sha256};
}
// A publisher/repository can document somebody else's hardware. Domain links
// prove who publishes a page, not who manufactures its subject.
function manufacturerEvidence(html,url,product,hint,lead,observed=[]){
 const brand=product?.manufacturer?.name||product?.manufacturer||product?.brand?.name||product?.brand;
 const expected=hint?.manufacturer,compact=v=>normalizeName(v).replaceAll(' ','');
 const matches=(a,b)=>a&&b&&compact(a)===compact(b);
 const host=new URL(url).hostname.replace(/^www\./,'');
 const hostMatches=name=>name&&[url,...observed].some(u=>new URL(u).hostname.split('.').some(label=>compact(label)===compact(name)));
 if(typeof brand==='string'&&(!expected||matches(brand,expected)))return {status:'supported',manufacturer:brand,basis:'product_structured_manufacturer_or_brand'};
 if(expected&&hostMatches(expected)&&coverage(expected,plain(html))===1)return {status:'supported',manufacturer:expected,basis:'visual_manufacturer_corroborated_by_publisher_domain_and_page'};
 if(lead?.status==='proposed'&&lead.homepage&&(!expected||matches(expected,lead.manufacturer))){
  try{const home=new URL(lead.homepage).hostname.replace(/^www\./,'');if((host===home||host.endsWith('.'+home))&&coverage(lead.manufacturer,plain(html))===1)return {status:'supported',manufacturer:lead.manufacturer,basis:'proposed_publisher_domain_and_retrieved_brand_pending_homepage_check'};}catch{}
 }
 return {status:'undetermined',reason:typeof brand==='string'&&expected?'manufacturer_conflicts_with_visual_evidence':'page_publisher_is_not_product_manufacturer',observedBrand:typeof brand==='string'?brand:null};
}
const repoURL=url=>{const u=new URL(url),p=u.pathname.split('/').filter(Boolean);return u.hostname==='github.com'&&p.length>=2?{owner:p[0],repo:p[1],path:p.slice(4).join('/'),ref:p[3]||null}:null;};
export async function discoverByName(name,client,onProgress=()=>{},options={}){
 if(typeof name!=='string'||name.trim().length<4||name.length>140||/[<>\r\n]/.test(name))throw Error('invalid_board_name');
 const query=documentationQuery(name,options.identityHint),budget={candidates:0,linked:0,documents:0,relatedDocuments:0};
 const proposalContext={query,originalName:name,identityHint:options.identityHint||null};
 const first=await discoverPass(query,client,onProgress,{...options,navigationBudget:budget,propose:options.propose?()=>options.propose(proposalContext):null});
 first.originalInput=name;first.query=query;first.identityHint=options.identityHint||null;
 const sufficient=d=>!!d.identity&&hasPublisherEvidence(d)&&d.pages.some(p=>p.productScope?.status==='supported')&&d.resources.length>0;
 const failures=[...first.errors,...first.search.filter(s=>s.status==='failed'||s.status==='blocked').map(s=>({url:s.url,error:s.reason})),...first.candidates.filter(c=>c.decision==='rejected').map(c=>({url:c.url,error:c.rejectionReason}))];
 const stats=client.stats?.();
 if(sufficient(first)||!options.propose||first.cloudProposal?.status==='unavailable'||budget.candidates>=discoveryPolicy.maxCandidatePages||stats?.requests>=discoveryPolicy.maxRequests||stats?.bytes>=discoveryPolicy.maxTotalBytes||failures.some(f=>/discovery_budget_exhausted|download_size_limit/.test(f.error||'')))return first;
 const rejectedURLs=[...new Map(failures.filter(f=>f.url).map(f=>[f.url,{url:f.url,error:f.error,httpStatus:Number(String(f.error).match(/http[_\s]+(\d{3})/i)?.[1])||null}])).values()];
 onProgress('hybrid_source_proposal');
 const recover=()=>options.propose({...proposalContext,recovery:true,rejectedURLs,reason:first.reason||'documentary_evidence_insufficient'});
 const proposal=await (client.withoutDeadline?client.withoutDeadline(recover):recover());
 first.documentRecovery={attempts:1,proposal,rejectedURLs,initialReason:first.reason||null};
 if(proposal?.status!=='proposed')return first;
 const failed=new Set(first.errors.map(e=>documentURL(e.url)));
 const leads=(proposal.pages||[]).filter(p=>{try{return new URL(p.url).protocol==='https:'&&!failed.has(documentURL(p.url));}catch{return false;}}).map(p=>({url:p.url,text:p.reason,via:'Gemini_recovery_lead_not_verified'}));
 if(!leads.length){first.documentRecovery.reason='no_new_accessible_leads_proposed';return first;}
 const next=await discoverPass(query,client,onProgress,{...options,propose:null,initialProposal:proposal,seedLeads:leads,navigationBudget:budget});
 const result=sufficient(next)?next:first;
 result.documentRecovery={...first.documentRecovery,status:sufficient(next)?'supported':'insufficient',initial:first===result?undefined:{...first,documentRecovery:undefined},alternative:next===result?undefined:next};
 if(result===next){result.originalInput=name;result.query=query;result.identityHint=options.identityHint||null;result.errors=[...first.errors,...next.errors];result.search=[...first.search,...next.search];result.cloudProposal=first.cloudProposal;}
 return result;
}

async function discoverPass(name,client,onProgress=()=>{},{propose=null,webSearch=searchPublicWeb,identityHint=null,inspectDocument=null,seedLeads=null,initialProposal=null,navigationBudget=null}={}){
  if(typeof name!=='string'||name.trim().length<4||name.length>140||/[<>\r\n]/.test(name))throw Error('invalid_board_name');
  const evidence={input:name,provider:discoveryPolicy.searchProvider,search:[],candidates:[],pages:[],repositories:[],resources:[],errors:[],authority:{status:'unverified'}};
  const budget=navigationBudget||{candidates:0,linked:0,documents:0,relatedDocuments:0};
  if(initialProposal)evidence.cloudProposal=initialProposal;
  const request=async url=>{try{return await client.get(url,8*1024*1024);}catch(e){evidence.errors.push({url,error:e.message});return null;}};
  onProgress('search');
  const webSeeds=seedLeads||await webSearch(name,client,evidence,discoveryPolicy,{propose});
  const seeds=webSeeds.map(s=>({...s,score:coverage(name,decodeURIComponent(s.url)+' '+s.text)}));
  const candidateLimit=seedLeads?discoveryPolicy.maxCandidatePages:discoveryPolicy.maxCandidatePages-discoveryPolicy.recoveryReservedCandidatePages;
  const unique=[...new Map(seeds.sort((a,b)=>b.score-a.score).map(x=>[x.url,x])).values()].filter(x=>seedLeads||evidence.cloudProposal||x.score>=.5).slice(0,discoveryPolicy.maxCandidatePages);
  onProgress('authority');
  const pendingPages=[...unique],visited=new Set(),preliminaryLinks=[],retrievedPages=[];
  let proposalUsed=!!evidence.cloudProposal;
  for(let pageIndex=0;pageIndex<pendingPages.length||(!evidence.pages.some(p=>p.manufacturerEvidence?.status==='supported')&&propose&&!proposalUsed&&budget.candidates<candidateLimit);pageIndex++){
    if(pageIndex>=pendingPages.length){
      proposalUsed=true;evidence.cloudProposal=await (client.withoutDeadline?client.withoutDeadline(propose):propose());
      if(evidence.cloudProposal.status==='proposed')for(const p of evidence.cloudProposal.pages||[])try{const u=new URL(p.url);if(u.protocol==='https:')pendingPages.push({url:u.href,text:p.reason,via:'Gemini_URL_proposal_not_verified'});}catch{}
      if(pageIndex>=pendingPages.length)break;
    }
    const seed=pendingPages[pageIndex];
    if(visited.has(seed.url))continue;visited.add(seed.url);
    if(!seed.linkedIdentity){if(budget.candidates>=candidateLimit)continue;budget.candidates++;}
    const page=await request(seed.url);
    if(!page){
     // A missing document can still have a live portal. This is one navigation
     // lead on the same origin, not a retry of a challenge or publisher proof.
     if(/^http_(404|410)$/.test(evidence.errors.at(-1)?.error||'')){
      const home=new URL(seed.url).origin+'/';
      if(!visited.has(home)&&!pendingPages.some(p=>p.url===home))pendingPages.splice(pageIndex+1,0,{url:home,text:name,via:'missing_document_portal_navigation',rejectedDocument:seed.url});
     }
     continue;
    }
    const html=page.bytes.toString(),title=plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||''),markup=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''),headings=[...markup.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m=>plain(m[1])),h1=headings.find(h=>documentedIdentityMatch(name,h,plain(html)))||headings[0]||'';
    const product=documentProduct(html,name,page.url);
    const heading=compatibleProductHeading(name,h1)?h1:product?.identityHeading||title.split(/\s+[|–—]\s+/)[0];
    const score=coverage(name,title+' '+heading),ls=links(html,page.url);
    // A portal's declared search is navigation, never product identity evidence.
    if(!documentedIdentityMatch(name,heading,plain(html)))ls.push(...publishedSearchLinks(html,page.url,name));
    const redirects=observedURLs(client,seed.url,page.url),manufacturer=manufacturerEvidence(html,page.url,product,identityHint,evidence.cloudProposal,redirects);
    const candidate={manufacturerEvidence:manufacturer,...seed,requestedUrl:seed.url,url:page.url,observedURLs:redirects,canonicalURL:canonicalURL(html,page.url),title,h1,heading,nameCoverage:score,sha256:page.sha256,file:page.file,hasProductResources:ls.some(l=>assetKind(l.url)||/schematic|datasheet/i.test(l.text)),html,links:ls};
    retrievedPages.push(candidate);evidence.candidates.push({...candidate,html:undefined,links:undefined});
    // Follow observed publisher links to a precise datasheet within a fixed
    // budget. Candidate ranking uses the full requested identity; variants
    // still need the strict product-heading check below.
    let navigationOffset=1;
    for(const l of ls.filter(l=>{const context=identityWords(decodeURIComponent(l.url)+' '+l.text);return l.type==='a'&&!accessoryLink(l.text)&&!assetKind(l.url)&&(new URL(l.url).origin===new URL(page.url).origin||/datasheet|technical specifications|design files/i.test(l.text))&&identityWords(name).filter(w=>/[0-9]/.test(w)).every(w=>context.includes(w))&&identityWords(name).filter(w=>context.includes(w)).length/identityWords(name).length>=.66;}).sort((a,b)=>Number(/datasheet|specifications|design files/i.test(b.url+' '+b.text))-Number(/datasheet|specifications|design files/i.test(a.url+' '+a.text))||coverage(name,decodeURIComponent(b.url)+' '+b.text)-coverage(name,decodeURIComponent(a.url)+' '+a.text))){
      if(budget.linked>=(discoveryPolicy.maxLinkedIdentityPages||0))break;
      if(!pendingPages.some(p=>p.url===l.url)){pendingPages.splice(pageIndex+navigationOffset++,0,{...l,via:page.url,parentSHA256:page.sha256,linkedIdentity:true});budget.linked++;}
    }
    if(identityHint?.manufacturer)for(const link of ls){
      const host=new URL(link.url).hostname.split('.'),brand=normalizeName(identityHint.manufacturer).replaceAll(' ','');
      if(link.type==='a'&&!assetKind(link.url)&&host.some(part=>normalizeName(part).replaceAll(' ','')===brand)&&coverage(identityHint.model||identityHint.family,link.url+' '+link.text)>=discoveryPolicy.minimumNameCoverage&&budget.linked<(discoveryPolicy.maxLinkedIdentityPages||0)&&!pendingPages.some(p=>p.url===link.url)){pendingPages.push({...link,via:page.url,parentSHA256:page.sha256,linkedIdentity:true});budget.linked++;}
    }
    const identityMatch=documentedIdentityMatch(name,heading,plain(html)+' '+new URL(page.url).hostname.replaceAll('.',' '));
    candidate.identityMatch=identityMatch;
    Object.assign(evidence.candidates.at(-1),{identityMatch,decision:identityMatch&&candidate.hasProductResources&&manufacturer.status==='supported'?'candidate':'rejected',rejectionReason:!identityMatch?'heading_identity_or_revision_not_corroborated':!candidate.hasProductResources?'product_resources_missing':manufacturer.status!=='supported'?manufacturer.reason:null});
    if(identityMatch&&candidate.hasProductResources&&!evidence.pages.some(p=>p.url===candidate.url))evidence.pages.push(candidate);
  }
  // Preserve actual navigation from a publisher migration to an exact product page.
  for(const candidate of evidence.pages){
   const chain=[],seen=new Set([candidate.url]);let current=candidate;
   while(current.via){
    const parent=retrievedPages.find(p=>p.url===current.via||p.requestedUrl===current.via);
    const link=parent?.links.find(l=>documentURL(l.url)===documentURL(current.requestedUrl));
    if(!parent||!link||seen.has(parent.url))break;
    chain.push({url:parent.url,requestedUrl:parent.requestedUrl,sha256:parent.sha256,observedURLs:parent.observedURLs,link:{url:link.url,text:link.text,context:link.context}});seen.add(parent.url);current=parent;
   }
   candidate.navigationEvidence=chain;
  }
  // A confirmed product wrapper can link a PDF containing the design links.
  // Inspect that existing document reader before deciding publisher authority;
  // this is provenance research, not permission to use its CAD resources.
  if(inspectDocument)for(const candidate of evidence.pages){
   candidate.technicalDocuments=[];
   for(const link of candidate.links.filter(l=>['documentation','schematic','pinout'].includes(assetKind(l.url,l.text)))){
    if(budget.documents>=discoveryPolicy.maxDocumentPages)break;
    budget.documents++;
    try{
     const response=await request(link.url);if(!response||response.bytes.subarray(0,5).toString()!=='%PDF-')continue;
     const document=await inspectDocument(response);
     if(document.type!=='pdf'||document.sha256!==response.sha256)throw Error('document_inspection_hash_mismatch');
     const source={url:response.url,requestedUrl:link.url,sha256:response.sha256,parent:candidate.url,parentSHA256:candidate.sha256,linkText:link.text};
     const extracted=(document.links||[]).filter(l=>{try{return new URL(l.url).protocol==='https:';}catch{return false;}});
     candidate.technicalDocuments.push({...source,links:extracted});
     const publisher=documentPublisherEvidence(name,candidate,document);
     if(publisher){candidate.manufacturerEvidence=publisher;evidence.authority={status:'publisher_page_links',publisher:publisher.manufacturer,homepage:publisher.homepage,productPage:candidate.url,productSHA256:candidate.sha256,documentURLs:candidate.observedURLs,document:source,basis:publisher.basis};const audit=evidence.candidates.find(p=>p.url===candidate.url);if(audit)Object.assign(audit,{manufacturerEvidence:publisher,decision:'candidate',rejectionReason:null});}
     candidate.links.push(...extracted.map(l=>({...l,type:'a',documentSource:source,documentPage:l.page})));
    }catch(error){evidence.errors.push({url:link.url,error:error.message,stage:'provenance_document_inspection'});}
   }
  }
  // Reconsider earlier candidate pages after receiving the existing AI proposal;
  // it is a lead checked against retrieved content, never authority by itself.
  for(const candidate of evidence.pages)if(candidate.manufacturerEvidence?.status!=='supported'){
    const product=documentProduct(candidate.html,name,candidate.url);
    candidate.manufacturerEvidence=manufacturerEvidence(candidate.html,candidate.url,product,identityHint,evidence.cloudProposal,candidate.observedURLs);
  }
  // A product with an explicit publisher and a reciprocal homepage can establish
  // provenance without a repository or an AI manufacturer hint.
  for(const candidate of evidence.pages){
   const org=structuredData(candidate.html).find(p=>[p['@type']].flat().some(t=>['Organization','Corporation'].includes(t)));
   const brand=candidate.manufacturerEvidence.manufacturer||candidate.manufacturerEvidence.observedBrand||org?.name;
   const homeLink=candidate.links.find(l=>{const u=new URL(l.url),host=new URL(candidate.requestedUrl).hostname;return u.pathname==='/'&&!u.search&&(host===u.hostname||host.endsWith('.'+u.hostname.replace(/^www\./,'')));});
   if(!brand||typeof brand!=='string'||!homeLink)continue;
   const home=await request(homeLink.url);
   if(home&&coverage(brand,plain(home.bytes.toString()))===1&&links(home.bytes.toString(),home.url).some(l=>[candidate.url,candidate.requestedUrl].some(u=>documentURL(l.url)===documentURL(u)))){
    candidate.manufacturerEvidence={status:'supported',manufacturer:brand,basis:'explicit_publisher_and_reciprocal_product_homepage'};
    evidence.authority={status:'publisher_page_links',publisher:brand,homepage:home.url,requestedHomepage:homeLink.url,homepageSHA256:home.sha256,productPage:candidate.url,productSHA256:candidate.sha256,documentURLs:candidate.observedURLs};break;
   }
  }
  // Research reciprocal publication before requiring manufacturer authority.
  // These metadata/tree reads do not authorize downloading or using CAD assets.
  for(const candidate of evidence.pages){
   evidence.selectedPage=candidate.url;evidence.identity={model:matchedModel(name,candidate.heading)||name,manufacturer:candidate.manufacturerEvidence.manufacturer||candidate.manufacturerEvidence.observedBrand||identityHint?.manufacturer||null};
   const incoming=candidate.links.filter(l=>repoURL(l.url)).map(l=>({...l,parent:candidate.url}));
   const preliminary=await repositoryResources(evidence,client,incoming);
   if(hasPublisherEvidence(evidence)&&publisherDocument(evidence,candidate))candidate.manufacturerEvidence={...candidate.manufacturerEvidence,status:'supported',manufacturer:candidate.manufacturerEvidence.manufacturer||candidate.manufacturerEvidence.observedBrand||evidence.authority.publisher,basis:'product_identity_and_reciprocal_publisher_relationship',publisher:evidence.authority.publisher};
   if(hasPublisherEvidence(evidence)&&publisherDocument(evidence,candidate)){preliminaryLinks.push(...preliminary);break;}
  }
  evidence.unverifiedPages=evidence.pages.filter(p=>p.manufacturerEvidence?.status!=='supported').map(({html,links,...p})=>p);
  evidence.pages=evidence.pages.filter(p=>p.manufacturerEvidence?.status==='supported');
  // Prefer the product page over tutorials, without making the first search result authoritative.
  evidence.pages.sort((a,b)=>Number(/\/products?\/|\/hardware\//i.test(b.url))-Number(/\/products?\/|\/hardware\//i.test(a.url))||b.nameCoverage-a.nameCoverage);
  const page=evidence.pages[0];if(!page){delete evidence.identity;delete evidence.selectedPage;evidence.reason=evidence.unverifiedPages.length?'manufacturer_relationship_not_verified':'no_matching_documented_product_page';return evidence;}
  const structured=[...page.html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(m=>{try{const j=JSON.parse(m[1]);return Array.isArray(j)?j:j['@graph']||[j];}catch{return[];}});
  const product=documentProduct(page.html,name,page.url);
  const titleParts=page.title.split(/\s+[|–—]\s+/);evidence.identity={model:matchedModel(name,page.heading)||matchedModel(name,page.h1)||matchedModel(name,page.title)||page.heading,manufacturer:page.manufacturerEvidence.manufacturer,hardwareRevision:null,basis:'name_matches_document_heading',probability:null};
  const origin=new URL(page.url).origin;const candidateRepoLinks=page.links.filter(l=>repoURL(l.url));
  const productPath=productDocumentPath(page,name),scope=productPath?.split('/').filter(Boolean).at(-1);
  evidence.documentScope=scope;
  // One bounded related-document crawl; all resource downloads retain their parent link.
  const homeHost=page.links.map(l=>new URL(l.url)).find(u=>u.pathname==='/'&&!u.search&&new URL(page.url).hostname.endsWith('.'+u.hostname.replace(/^www\./,'')))?.hostname.replace(/^www\./,'')||new URL(page.url).hostname;
  const more=[...new Map(page.links.filter(l=>{const u=new URL(l.url);return (u.origin===origin||u.hostname===homeHost||u.hostname.endsWith('.'+homeHost))&&!assetKind(l.url)&&!accessoryLink(l.text)&&/doc|spec|design|download|started/i.test(l.url+' '+l.text);}).sort((a,b)=>Number(!!productPath&&b.url.startsWith(productPath))-Number(!!productPath&&a.url.startsWith(productPath))||Number(/datasheet|design|schematic/i.test(b.url+' '+b.text))-Number(/datasheet|design|schematic/i.test(a.url+' '+a.text))).map(l=>[documentURL(l.url),l])).values()].slice(0,Math.max(0,discoveryPolicy.maxDocumentPages-budget.relatedDocuments));
  for(const link of more){if(evidence.pages.some(p=>documentURL(p.url)===documentURL(link.url)))continue;budget.relatedDocuments++;const p=await request(link.url);if(!p||evidence.pages.some(v=>v.url===p.url))continue;const html=p.bytes.toString(),title=plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||''),h1=plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'');evidence.pages.push({url:p.url,requestedUrl:link.url,observedURLs:observedURLs(client,link.url,p.url),canonicalURL:canonicalURL(html,p.url),relatedFrom:page.url,title,h1,heading:h1||title.split(/\s+[|–—]\s+/)[0],sha256:p.sha256,file:p.file,html,links:links(html,p.url)});}
  const allLinks=evidence.pages.flatMap(p=>p.links.map(l=>({...l,parent:p.url,parentSHA256:p.sha256})));
  candidateRepoLinks.push(...allLinks.filter(l=>repoURL(l.url)&&/schematic|layout|mechanic|design|hardware|electrical|cad/i.test(l.text+' '+l.url)));
  evidence.selectedPage=page.url;
  // A retrieved product page can identify its own publisher without an AI lead.
  if(!hasPublisherEvidence(evidence)){
   const org=structuredData(page.html).find(p=>[p['@type']].flat().some(t=>['Organization','Corporation'].includes(t)));
   const omitted=identityWords(name).filter(w=>!identityWords(page.heading).includes(w));
   const hostWords=new Set(identityWords(new URL(page.url).hostname.replaceAll('.',' ')));
   const observedPublisher=omitted.length&&omitted.every(w=>!/[0-9]/.test(w)&&hostWords.has(w))?omitted.join(' '):null;
   const brand=product?.brand?.name||(typeof product?.brand==='string'?product.brand:null)||page.manufacturerEvidence.manufacturer||observedPublisher;
   const homeLink=page.links.find(l=>{try{const u=new URL(l.url);return u.pathname==='/'&&!u.search&&(u.hostname===new URL(page.url).hostname||new URL(page.url).hostname.endsWith('.'+u.hostname.replace(/^www\./,'')));}catch{return false;}});
   const home=homeLink?await request(homeLink.url):null;
   if(home&&brand&&coverage(brand,plain(home.bytes.toString()))===1&&links(home.bytes.toString(),home.url).some(l=>new URL(l.url).hostname===new URL(page.url).hostname)){
    evidence.identity.manufacturer=brand;evidence.authority={status:'publisher_page_links',publisher:brand,homepage:home.url,homepageSHA256:home.sha256,productPage:page.url,productSHA256:page.sha256,basis:'retrieved_brand_and_reciprocal_domain_links'};
   }
  }
  allLinks.push(...preliminaryLinks,...await repositoryResources(evidence,client,candidateRepoLinks));
  if(!hasPublisherEvidence(evidence)&&!evidence.cloudProposal&&propose)evidence.cloudProposal=await (client.withoutDeadline?client.withoutDeadline(propose):propose());
  // A primary product page need not publish a GitHub repository. Corroborate a
  // proposed publisher through actually fetched homepage links and brand metadata.
  const lead=evidence.cloudProposal;
  if(!hasPublisherEvidence(evidence)&&lead?.status==='proposed'&&lead.homepage){
    const home=await request(lead.homepage);
    if(home){const body=home.bytes.toString(),homeLinks=links(body,home.url),pageURL=new URL(page.url),homeURL=new URL(home.url);
      const family=pageURL.hostname===homeURL.hostname||pageURL.hostname.endsWith('.'+homeURL.hostname.replace(/^www\./,''));
      const linked=homeLinks.some(l=>new URL(l.url).hostname===pageURL.hostname)||page.links.some(l=>new URL(l.url).hostname===homeURL.hostname);
      const brand=product?.brand?.name||product?.brand||evidence.identity.manufacturer;
      if(family&&linked&&typeof brand==='string'&&coverage(lead.manufacturer,brand)===1&&coverage(lead.manufacturer,plain(body))===1){
        evidence.identity.manufacturer=lead.manufacturer;evidence.authority={status:'publisher_page_links',publisher:brand,homepage:home.url,homepageSHA256:home.sha256,productPage:page.url,productSHA256:page.sha256,note:'Retrieved publisher-domain links and page brand; AI URL proposal alone is not authority.'};
      }
    }
  }

  const productImages=new Set([product?.image].flat().filter(Boolean).map(i=>typeof i==='string'?i:i.url).filter(Boolean));
  for(const image of productImages)try{const u=new URL(image,page.url);allLinks.push({url:u.href,text:page.heading,parent:page.url,parentSHA256:page.sha256,type:'img'});}catch{}
  qualifyPages(evidence);
  const relevant=allLinks.filter(l=>l.kind==='license'||assetKind(l.url)).filter(l=>assetKind(l.url,l.text)!=='image'||productImages.has(l.url)||coverage(name,l.text)>=discoveryPolicy.minimumNameCoverage||(l.parent===page.url&&/dimension(?:al|s)?|mechanical drawing/i.test(l.text))||(l.type==='img'&&evidence.pages.some(p=>p.url===l.parent&&p.productScope?.status==='supported')&&!/logo|icon|avatar|badge/i.test(l.url+' '+l.text)));
  const resources=new Map();
  for(const link of relevant){const resource=scopeTechnicalResource({...link,license:{id:link.repositoryLicense==='NOASSERTION'?null:link.repositoryLicense||null,status:link.repositoryLicense&&link.repositoryLicense!=='NOASSERTION'?'repository_declaration':'undetermined',redistributionAuthorized:false}},evidence);resources.set(resource.url,resources.has(resource.url)?mergeResourceEvidence(resources.get(resource.url),resource):resource);}
  evidence.resources=[...resources.values()];
  evidence.resourceDecisions=evidence.resources.map(r=>({url:r.url,kind:r.kind,productScoped:r.productScoped,correspondence:r.correspondence,origins:r.provenance?.origins}));
  // Hardware files and documents precede gallery images within the download cap.
  evidence.resources.sort((a,b)=>Number(a.kind==='image')-Number(b.kind==='image'));
  evidence.selectedPage=page.url;
  evidence.pages=evidence.pages.map(({html,links,...p})=>p);
  return evidence;
}

export function repositoryFileScope(evidence,source,repository,folder,file){
 const identity=evidence.input||evidence.identity?.model||'',context=plain(source?.html||'')+' '+(source?.heading||'')+' '+(evidence.identity?.manufacturer||'');
 const aliases=(source?.aliases||pageAliases(source?.html||'',identity,source?.url||evidence.selectedPage||'https://publisher.example/')).map(a=>normalizeName(a.value));
 const parts=value=>String(value||'').split('/').filter(Boolean).map(s=>s.replace(/\.[^.]+$/,'').replace(/([a-z0-9])([A-Z])/g,'$1 $2'));
 const matches=value=>parts(value).some(p=>documentedIdentityMatch(identity,p,context)||normalizeName(p)===normalizeName(evidence.identity?.model||identity)||aliases.some(a=>a.length>=4&&a===normalizeName(p)));
 // A link to a publisher-wide repository is not a product-specific folder.
 // Only the observed linked folder/repository name or this file's own path
 // can establish scope; another product's path must not inherit it.
 const scopedFolder=matches(folder)||matches(repository.split('/').at(-1)),scopedFile=matches(file);
 return {status:scopedFolder||scopedFile?'supported':'undetermined',basis:scopedFolder?'observed_product_repository_or_folder':scopedFile?'documented_product_in_repository_path':'repository_membership_only',path:file,folder:folder||null};
}

export async function repositoryResources(evidence,client,incoming){
 const allLinks=[];
 const request=async url=>{try{return await client.get(url,8*1024*1024);}catch(e){evidence.errors.push({url,error:e.message});return null;}};
  const seenRepos=new Set(evidence.repositories.map(r=>r.name));
  for(const link of incoming){
    const r=repoURL(link.url);if(!r)continue;const key=r.owner+'/'+r.repo;if(seenRepos.has(key)||seenRepos.size>=discoveryPolicy.maxRepositoryTrees)continue;seenRepos.add(key);
    const metaResponse=await request(`https://api.github.com/repos/${key}`);if(!metaResponse)continue;const meta=JSON.parse(metaResponse.bytes);
    const requestedRef=r.ref||meta.default_branch,commitResponse=await request(`https://api.github.com/repos/${key}/commits/${encodeURIComponent(requestedRef)}`);if(!commitResponse)continue;const commit=JSON.parse(commitResponse.bytes).sha;
    if(!/^[a-f0-9]{40}$/.test(commit)){evidence.errors.push({url:link.url,error:'invalid_commit_revision'});continue;}
    const treeResponse=await request(`https://api.github.com/repos/${key}/git/trees/${commit}?recursive=1`);if(!treeResponse)continue;const tree=JSON.parse(treeResponse.bytes);
    const repository={name:key,via:link.url,linkedFrom:link.parent||evidence.selectedPage,defaultBranch:meta.default_branch,requestedRef,commit,treeResponseSHA:tree.sha,license:meta.license,treeTruncated:!!tree.truncated,treeSHA256:treeResponse.sha256,files:tree.tree.filter(x=>x.type==='blob').map(x=>({path:x.path,sha:x.sha,size:x.size}))};
    evidence.repositories.push(repository);
    const ownerResponse=await request(`https://api.github.com/users/${r.owner}`);
    if(ownerResponse){
     const owner=JSON.parse(ownerResponse.bytes),blog=owner.blog?.replace(/\/$/,'');
     if(owner.type==='Organization'&&blog){
      const blogURL=blog.startsWith('http')?blog.replace(/^http:/,'https:'):'https://'+blog,orgHome=await request(blogURL);
      const source=evidence.pages.find(p=>p.url===(link.parent||evidence.selectedPage))||evidence.pages.find(p=>p.url===evidence.selectedPage);
      const documentURLs=[...new Set([...(source?.observedURLs||[source?.requestedUrl,source?.url].filter(Boolean)),...(source?.navigationEvidence||[]).flatMap(p=>p.observedURLs||[p.requestedUrl,p.url])])],sourceHosts=new Set(documentURLs.map(u=>new URL(u).hostname));
      const returnLinks=orgHome?links(orgHome.bytes.toString(),orgHome.url):[];
      const returnsToSource=orgHome&&(sourceHosts.has(new URL(orgHome.url).hostname)||sourceHosts.has(new URL(blogURL).hostname)||returnLinks.some(l=>sourceHosts.has(new URL(l.url).hostname)));
      const linkedRepository=source?.links?.some(l=>{const v=repoURL(l.url);return v&&v.owner===r.owner&&v.repo===r.repo;});
      if(returnsToSource&&linkedRepository){
       evidence.authority={status:'reciprocal_publisher_links',publisher:owner.name||owner.login,organization:owner.html_url,homepage:orgHome.url,requestedHomepage:blogURL,organizationSHA256:ownerResponse.sha256,homepageSHA256:orgHome.sha256,documentURLs,productPage:source.url,productSHA256:source.sha256,repository:key,note:'Observed product-to-repository and organization-to-publisher links; brand and publishing organization need not have identical names. Redirect destinations are authorized as exact documents, not as entire external hosts.'};
      }
     }
    }
    const folder=r.path,productDocument=evidence.pages?.find(p=>p.url===(link.parent||evidence.selectedPage));
    const files=repository.files.filter(x=>assetKind('https://placeholder.example/'+x.path)&&(folder?(x.path===folder||x.path.startsWith(folder+'/')):coverage(evidence.identity.model,x.path)>=.5));
    for(const file of files){const productFileScope=repositoryFileScope(evidence,productDocument,key,folder,file.path);if(productFileScope.status!=='supported')continue;allLinks.push({url:`https://raw.githubusercontent.com/${key}/${commit}/${file.path}`,text:file.path,parent:link.url,parentContext:link.context||link.text,publisherDocumentURL:link.parent||evidence.selectedPage,parentProductScope:link.parentProductScope,productFileScope,parentSHA256:treeResponse.sha256,repository:key,commit,repositoryLicense:meta.license?.spdx_id||null,gitBlob:file.sha});}
    // Save license links as evidence; repository-level declarations are not applied to unrelated assets.
    for(const file of repository.files.filter(x=>/^(license|copying|notice)(\.|$)/i.test(x.path)))allLinks.push({url:`https://raw.githubusercontent.com/${key}/${commit}/${file.path}`,text:file.path,parent:link.url,kind:'license',repository:key});
  }
 return allLinks;
}
