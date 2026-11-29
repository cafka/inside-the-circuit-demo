import fs from 'node:fs';
import path from 'node:path';
import {searchPublicWeb} from './web-discovery.mjs';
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
 const requested=identityWords(name),actual=identityWords(heading),missing=requested.filter(w=>!actual.includes(w)),contextTokens=new Set(identityWords(context));
 // Omitted manufacturer words must occur in the retrieved page/host. Missing
 // model/revision tokens containing digits can never be excused by footer text.
 return compatibleProductHeading(name,heading)&&missing.every(w=>!/[0-9]/.test(w)&&contextTokens.has(w));
}
export const coverage=(name,text)=>{const tokens=words(name),hay=new Set(words(text));return tokens.filter(t=>hay.has(t)).length/tokens.length;};
export function matchedModel(name,heading){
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
function pageAliases(html,name){return structuredData(html).filter(p=>[p['@type']].flat().includes('Product')&&compatibleProductHeading(name,p.name||'')).flatMap(p=>['name','alternateName','sku','mpn','productID'].flatMap(field=>[p[field]].flat().filter(x=>typeof x==='string'&&x.length>=3).map(value=>({value,field,basis:'publisher_product_metadata'}))));}
const technicalLink=s=>/cad|schematic|pinout|mechanic|design|download|3d|eagle|kicad|layout|board files|hardware files/i.test(s||'');
const accessoryLink=s=>/accessor|add.on|replacement|enclosure|template/i.test(s||'');
export function publisherDocument(discovery,page){
 if(!hasPublisherEvidence(discovery)||!page?.url)return false;
 try{const host=new URL(discovery.authority.homepage||discovery.selectedPage).hostname.replace(/^www\./,'');const actual=new URL(page.url).hostname;return actual===host||actual.endsWith('.'+host);}catch{return false;}
}
function qualifyPages(discovery){
 const primary=discovery.pages.find(p=>p.url===discovery.selectedPage);if(!primary)return;
 const name=discovery.input;
 for(const p of discovery.pages){
  const identityMatch=p.identityMatch??documentedIdentityMatch(name,p.heading||p.title,plain(p.html||'')+' '+new URL(p.url).hostname.replaceAll('.',' '));
  const equivalent=[p.url,p.requestedUrl,p.canonicalURL].filter(Boolean).some(u=>[primary.url,primary.requestedUrl,primary.canonicalURL].filter(Boolean).some(v=>documentURL(u)===documentURL(v)));
  // A canonical hint cannot override a different explicit product heading.
  const linkedBack=p.links?.some(l=>documentURL(l.url)===documentURL(primary.url)&&coverage(discovery.identity.model,l.text)===1);
  const scopedPath=new URL(p.url).pathname.startsWith(new URL(primary.url).pathname.replace(/\/$/,'')+'/');
  const genericHeading=!p.h1||/^(?:technical |hardware |product )?(?:documentation|downloads?|resources?|design files|technical specifications)$/i.test(p.h1);
  const supported=publisherDocument(discovery,p)&&(identityMatch||(equivalent&&genericHeading&&linkedBack)||(p.relatedFrom===primary.url&&scopedPath&&linkedBack&&genericHeading));
  p.productScope={status:supported?'supported':'undetermined',basis:identityMatch?'documented_product_identity':equivalent?'observed_equivalent_page':'product_scoped_document_links',productPage:primary.url,documentURL:p.url,documentSHA256:p.sha256,physicalRevision:discovery.identity.hardwareRevision??null};
  p.aliases=pageAliases(p.html||'',name);
 }
}
export function scopeTechnicalResource(resource,discovery){
 const kind=resource.kind||assetKind(resource.url,resource.text),parents=discovery.pages?.filter(p=>[p.url,p.requestedUrl,p.canonicalURL].filter(Boolean).some(u=>documentURL(u)===documentURL(resource.parent)))||[],parent=parents.find(p=>p.productScope?.status==='supported')||parents[0];
 const aliases=[discovery.identity?.model,...(parent?.aliases||[]).map(x=>x.value)].filter(Boolean);
 const label=resource.text||'',context=resource.context||label;
 const aliasInLink=aliases.some(alias=>normalizeName(alias).length>=3&&coverage(alias,decodeURIComponent(resource.url)+' '+label)===1);
 const scoped=parent?.productScope?.status==='supported'||resource.parentProductScope?.status==='supported';
 const supported=scoped&&['step','glb','cad','schematic','pinout'].includes(kind)&&!accessoryLink(label)&&!resource.partsOnly&&(technicalLink(context)||aliasInLink||['step','glb'].includes(kind));
 return {...resource,kind,productScoped:!!supported,correspondence:{status:supported?'supported':'undetermined',basis:supported?'observed_technical_link_in_verified_product_document':'product_document_or_link_scope_missing',parent:resource.parent,parentSHA256:resource.parentSHA256,productScope:parent?.productScope||resource.parentProductScope,linkText:label,linkContext:resource.context,aliases:parent?.aliases||[],commercialIdentity:discovery.identity,physicalRevision:discovery.identity?.hardwareRevision??null}};
}
export function links(text,base){
  const items=[];
  for(const m of text.matchAll(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>|<img\b[^>]*?src=["']([^"']+)["'][^>]*>/gi)){
    try{const url=new URL(decode(m[1]||m[3]),base);if(url.protocol==='https:')items.push({url:url.href,text:plain(m[2]||m[0].match(/alt=["']([^"']*)/)?.[1]||''),context:plain(text.slice(Math.max(0,m.index-240),m.index+m[0].length+100)),type:m[3]?'img':'a'});}catch{}
  }
  for(const m of text.matchAll(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g))items.push({url:m[2],text:m[1],type:'a'});
  for(const m of text.matchAll(/https:\/\/[^\s)<>"\]]+/g))if(!items.some(x=>x.url===decode(m[0])))items.push({url:decode(m[0]),text:'',type:'a'});
  // Preserve differently labelled occurrences: a footer link must not replace a
  // well documented download link to the same URL.
  return uniqueEvidence(items.map(x=>({...x,url:x.url.split('#')[0]})));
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
 const file=decodeURIComponent(new URL(resource.url).pathname.split('/').at(-1)),base=normalizeName(file.replace(/\.[^.]+$/,''));
 const model=normalizeName(identity.model),manufacturer=normalizeName(identity.manufacturer||'');
 let remainder=base.replace(model,' ').replace(manufacturer||/^$/,' ').trim();
 remainder=remainder.replace(/\b(cad|altium|schematic|schematics|layout|datasheet|pinout|files|model|models|3d|pcb|gerber)\b/g,'').replace(/\s+/g,' ').trim();
 if(/\/(3dmodels|footprints|parts|components|templates)\//i.test(resource.url))return 'part_or_template';
 if(resource.productScoped&&['step','glb','cad','schematic','pinout'].includes(resource.kind))return 'requested_board';
 if(base.includes(model))return remainder?'related_variant':'requested_board';
 return 'linked_document';
}
export const structuredData=html=>[...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(m=>{try{const j=JSON.parse(m[1]);return Array.isArray(j)?j:j['@graph']||[j];}catch{return[];}});
// A publisher/repository can document somebody else's hardware. Domain links
// prove who publishes a page, not who manufactures its subject.
function manufacturerEvidence(html,url,product,hint,lead){
 const brand=product?.manufacturer?.name||product?.manufacturer||product?.brand?.name||product?.brand;
 const expected=hint?.manufacturer,compact=v=>normalizeName(v).replaceAll(' ','');
 const matches=(a,b)=>a&&b&&compact(a)===compact(b);
 const host=new URL(url).hostname.replace(/^www\./,'');
 const hostMatches=name=>name&&host.split('.').some(label=>compact(label)===compact(name));
 if(typeof brand==='string'&&(!expected||matches(brand,expected)))return {status:'supported',manufacturer:brand,basis:'product_structured_manufacturer_or_brand'};
 if(expected&&hostMatches(expected)&&coverage(expected,plain(html))===1)return {status:'supported',manufacturer:expected,basis:'visual_manufacturer_corroborated_by_publisher_domain_and_page'};
 if(lead?.status==='proposed'&&lead.homepage&&(!expected||matches(expected,lead.manufacturer))){
  try{const home=new URL(lead.homepage).hostname.replace(/^www\./,'');if((host===home||host.endsWith('.'+home))&&coverage(lead.manufacturer,plain(html))===1)return {status:'supported',manufacturer:lead.manufacturer,basis:'proposed_publisher_domain_and_retrieved_brand_pending_homepage_check'};}catch{}
 }
 return {status:'undetermined',reason:typeof brand==='string'&&expected?'manufacturer_conflicts_with_visual_evidence':'page_publisher_is_not_product_manufacturer',observedBrand:typeof brand==='string'?brand:null};
}
const repoURL=url=>{const u=new URL(url),p=u.pathname.split('/').filter(Boolean);return u.hostname==='github.com'&&p.length>=2?{owner:p[0],repo:p[1],path:p.slice(4).join('/'),ref:p[3]||null}:null;};
export async function discoverByName(name,client,onProgress=()=>{},{propose=null,webSearch=searchPublicWeb,identityHint=null}={}){
  if(typeof name!=='string'||name.trim().length<4||name.length>140||/[<>\r\n]/.test(name))throw Error('invalid_board_name');
  const evidence={input:name,provider:discoveryPolicy.searchProvider,search:[],candidates:[],pages:[],repositories:[],resources:[],errors:[],authority:{status:'unverified'}};
  const request=async url=>{try{return await client.get(url,8*1024*1024);}catch(e){evidence.errors.push({url,error:e.message});return null;}};
  onProgress('search');
  const webSeeds=await webSearch(name,client,evidence,discoveryPolicy);
  const searchURL='https://api.github.com/search/repositories?q='+encodeURIComponent('"'+name.replace(/"/g,'')+'" in:readme')+'&per_page='+discoveryPolicy.maxRepositories+'&sort=stars';
  const search=await request(searchURL);
  const data=search?JSON.parse(search.bytes):{items:[]};if(search)evidence.search.push({url:searchURL,sha256:search.sha256,total:data.total_count});
  const seeds=webSeeds.map(s=>({...s,score:coverage(name,decodeURIComponent(s.url)+' '+s.text)}));
  for(const repo of data.items||[]){
    const readme=await request(`https://api.github.com/repos/${repo.full_name}/readme`);if(!readme)continue;
    const meta=JSON.parse(readme.bytes),text=Buffer.from(meta.content||'','base64').toString();
    for(const l of links(text,repo.html_url))if(new URL(l.url).hostname!=='github.com'&&!assetKind(l.url))seeds.push({...l,via:repo.html_url,readmeSHA256:readme.sha256,score:coverage(name,decodeURIComponent(l.url)+' '+l.text)});
  }
  const unique=[...new Map(seeds.sort((a,b)=>b.score-a.score).map(x=>[x.url,x])).values()].filter(x=>x.score>=.5).slice(0,discoveryPolicy.maxCandidatePages);
  onProgress('authority');
  const pendingPages=[...unique],visited=new Set();let linkedIdentityPages=0;
  let proposalUsed=false;
  for(let pageIndex=0;pageIndex<pendingPages.length||(!evidence.pages.some(p=>p.manufacturerEvidence?.status==='supported')&&propose&&!proposalUsed);pageIndex++){
    if(pageIndex>=pendingPages.length){
      proposalUsed=true;evidence.cloudProposal=await (client.withoutDeadline?client.withoutDeadline(propose):propose());
      if(evidence.cloudProposal.status==='proposed')for(const p of evidence.cloudProposal.pages||[])try{const u=new URL(p.url);if(u.protocol==='https:')pendingPages.push({url:u.href,text:p.reason,via:'Gemini_URL_proposal_not_verified'});}catch{}
      if(pageIndex>=pendingPages.length)break;
    }
    const seed=pendingPages[pageIndex];
    if(visited.has(seed.url))continue;visited.add(seed.url);
    const page=await request(seed.url);if(!page)continue;const html=page.bytes.toString(),title=plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||''),h1=plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'');
    const product=structuredData(html).find(p=>[p['@type']].flat().includes('Product')&&compatibleProductHeading(name,p.name||''));
    const heading=compatibleProductHeading(name,h1)?h1:product?.name||title.split(/\s+[|–—]\s+/)[0];
    const score=coverage(name,title+' '+heading),ls=links(html,page.url);
    const manufacturer=manufacturerEvidence(html,page.url,product,identityHint,evidence.cloudProposal);
    const candidate={manufacturerEvidence:manufacturer,...seed,requestedUrl:seed.url,url:page.url,canonicalURL:canonicalURL(html,page.url),title,h1,heading,nameCoverage:score,sha256:page.sha256,file:page.file,hasProductResources:ls.some(l=>assetKind(l.url)||/schematic|datasheet/i.test(l.text)),html,links:ls};
    evidence.candidates.push({...candidate,html:undefined,links:undefined});
    // Follow observed publisher links to a precise datasheet within a fixed
    // budget. Candidate ranking uses the full requested identity; variants
    // still need the strict product-heading check below.
    for(const l of ls.filter(l=>{const context=identityWords(decodeURIComponent(l.url)+' '+l.text);return l.type==='a'&&new URL(l.url).origin===new URL(page.url).origin&&!assetKind(l.url)&&identityWords(name).filter(w=>/[0-9]/.test(w)).every(w=>context.includes(w))&&identityWords(name).filter(w=>context.includes(w)).length/identityWords(name).length>=.66;}).sort((a,b)=>coverage(name,decodeURIComponent(b.url)+' '+b.text)-coverage(name,decodeURIComponent(a.url)+' '+a.text))){
      if(linkedIdentityPages>=(discoveryPolicy.maxLinkedIdentityPages||0))break;
      if(!pendingPages.some(p=>p.url===l.url)){pendingPages.push({...l,via:page.url,parentSHA256:page.sha256});linkedIdentityPages++;}
    }
    if(identityHint?.manufacturer)for(const link of ls){
      const host=new URL(link.url).hostname.split('.'),brand=normalizeName(identityHint.manufacturer).replaceAll(' ','');
      if(link.type==='a'&&!assetKind(link.url)&&host.some(part=>normalizeName(part).replaceAll(' ','')===brand)&&coverage(identityHint.model||identityHint.family,link.url+' '+link.text)>=discoveryPolicy.minimumNameCoverage&&linkedIdentityPages<(discoveryPolicy.maxLinkedIdentityPages||0)&&!pendingPages.some(p=>p.url===link.url)){pendingPages.push({...link,via:page.url,parentSHA256:page.sha256});linkedIdentityPages++;}
    }
    const identityMatch=documentedIdentityMatch(name,heading,plain(html)+' '+new URL(page.url).hostname.replaceAll('.',' '));
    candidate.identityMatch=identityMatch;
    Object.assign(evidence.candidates.at(-1),{identityMatch,decision:identityMatch&&candidate.hasProductResources&&manufacturer.status==='supported'?'candidate':'rejected',rejectionReason:!identityMatch?'heading_identity_or_revision_not_corroborated':!candidate.hasProductResources?'product_resources_missing':manufacturer.status!=='supported'?manufacturer.reason:null});
    if(identityMatch&&candidate.hasProductResources&&!evidence.pages.some(p=>p.url===candidate.url))evidence.pages.push(candidate);
  }
  // Reconsider earlier candidate pages after receiving the existing AI proposal;
  // it is a lead checked against retrieved content, never authority by itself.
  for(const candidate of evidence.pages)if(candidate.manufacturerEvidence?.status!=='supported'){
    const product=structuredData(candidate.html).find(p=>[p['@type']].flat().includes('Product')&&compatibleProductHeading(name,p.name||''));
    candidate.manufacturerEvidence=manufacturerEvidence(candidate.html,candidate.url,product,identityHint,evidence.cloudProposal);
  }
  evidence.unverifiedPages=evidence.pages.filter(p=>p.manufacturerEvidence?.status!=='supported').map(({html,links,...p})=>p);
  evidence.pages=evidence.pages.filter(p=>p.manufacturerEvidence?.status==='supported');
  // Prefer the product page over tutorials, without making the first search result authoritative.
  evidence.pages.sort((a,b)=>Number(/\/products?\/|\/hardware\//i.test(b.url))-Number(/\/products?\/|\/hardware\//i.test(a.url))||b.nameCoverage-a.nameCoverage);
  const page=evidence.pages[0];if(!page){evidence.reason=evidence.unverifiedPages.length?'manufacturer_relationship_not_verified':'no_matching_documented_product_page';return evidence;}
  const structured=[...page.html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(m=>{try{const j=JSON.parse(m[1]);return Array.isArray(j)?j:j['@graph']||[j];}catch{return[];}});
  const product=structured.find(p=>[p['@type']].flat().includes('Product')&&compatibleProductHeading(name,p.name||''));
  const titleParts=page.title.split(/\s+[|–—]\s+/);evidence.identity={model:compatibleProductHeading(name,page.heading)?page.heading:matchedModel(name,page.h1)||matchedModel(name,page.title)||page.heading,manufacturer:page.manufacturerEvidence.manufacturer,hardwareRevision:null,basis:'name_matches_document_heading',probability:null};
  const origin=new URL(page.url).origin;const candidateRepoLinks=page.links.filter(l=>repoURL(l.url));
  const scope=new URL(page.url).pathname.split('/').filter(Boolean).find(part=>coverage(evidence.identity.model,part)===1);
  evidence.documentScope=scope;
  // One bounded related-document crawl; all resource downloads retain their parent link.
  const homeHost=page.links.map(l=>new URL(l.url)).find(u=>u.pathname==='/'&&!u.search&&new URL(page.url).hostname.endsWith('.'+u.hostname.replace(/^www\./,'')))?.hostname.replace(/^www\./,'')||new URL(page.url).hostname;
  const more=[...new Map(page.links.filter(l=>{const u=new URL(l.url);return (u.origin===origin||u.hostname===homeHost||u.hostname.endsWith('.'+homeHost))&&!assetKind(l.url)&&!accessoryLink(l.text)&&/doc|spec|design|download|started/i.test(l.url+' '+l.text);}).sort((a,b)=>Number(/datasheet|design|schematic/i.test(b.url+' '+b.text))-Number(/datasheet|design|schematic/i.test(a.url+' '+a.text))).map(l=>[documentURL(l.url),l])).values()].slice(0,discoveryPolicy.maxDocumentPages);
  for(const link of more){if(evidence.pages.some(p=>documentURL(p.url)===documentURL(link.url)))continue;const p=await request(link.url);if(!p||evidence.pages.some(v=>v.url===p.url))continue;const html=p.bytes.toString(),title=plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||''),h1=plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'');evidence.pages.push({url:p.url,requestedUrl:link.url,canonicalURL:canonicalURL(html,p.url),relatedFrom:page.url,title,h1,heading:h1||title.split(/\s+[|–—]\s+/)[0],sha256:p.sha256,file:p.file,html,links:links(html,p.url)});}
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
  allLinks.push(...await repositoryResources(evidence,client,candidateRepoLinks));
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
  const relevant=allLinks.filter(l=>l.kind==='license'||assetKind(l.url)).filter(l=>assetKind(l.url,l.text)!=='image'||productImages.has(l.url)||coverage(name,l.text)>=discoveryPolicy.minimumNameCoverage||(l.type==='img'&&l.parent===page.url&&!/logo|icon|avatar|badge/i.test(l.url+' '+l.text)));
  qualifyPages(evidence);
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
    const ownerResponse=await request(`https://api.github.com/users/${r.owner}`);if(ownerResponse){const owner=JSON.parse(ownerResponse.bytes),blog=owner.blog?.replace(/\/$/,'');if(blog){const blogURL=blog.startsWith('http')?blog.replace(/^http:/,'https:'):'https://'+blog,orgHome=await request(blogURL);const sourceHost=new URL(evidence.selectedPage).hostname;const redirectedSource=client.log.some(row=>new URL(row.url).hostname===new URL(blogURL).hostname&&(row.redirect===evidence.selectedPage||evidence.candidates.some(c=>c.url===row.redirect&&c.nameCoverage>=discoveryPolicy.minimumNameCoverage&&new URL(c.url).hostname===sourceHost)));if(owner.type==='Organization'&&orgHome&&normalizeName(owner.name||owner.login)===normalizeName(evidence.identity.manufacturer)&&(new URL(orgHome.url).hostname===sourceHost||redirectedSource||links(orgHome.bytes.toString(),orgHome.url).some(l=>new URL(l.url).hostname===sourceHost)||[...orgHome.bytes.toString().matchAll(/(?:document|window)\.location\s*=\s*["'](https?:\/\/[^"']+)["']/g)].some(m=>new URL(m[1]).hostname===sourceHost))){evidence.authority={status:'reciprocal_publisher_links',publisher:owner.name||owner.login,organization:owner.html_url,homepage:orgHome.url,organizationSHA256:ownerResponse.sha256,note:'Document links repository; organization links source domain, including recorded publisher redirects. Provenance evidence, not a universal authenticity certificate.'};}}}
    const folder=r.path;
    const files=repository.files.filter(x=>assetKind('https://placeholder.example/'+x.path)&&(folder?(x.path===folder||x.path.startsWith(folder+'/')):coverage(evidence.identity.model,x.path)>=.5));
    for(const file of files)allLinks.push({url:`https://raw.githubusercontent.com/${key}/${commit}/${file.path}`,text:file.path,parent:link.url,parentContext:link.context||link.text,parentSHA256:treeResponse.sha256,repository:key,commit,repositoryLicense:meta.license?.spdx_id||null,gitBlob:file.sha});
    // Save license links as evidence; repository-level declarations are not applied to unrelated assets.
    for(const file of repository.files.filter(x=>/^(license|copying|notice)(\.|$)/i.test(x.path)))allLinks.push({url:`https://raw.githubusercontent.com/${key}/${commit}/${file.path}`,text:file.path,parent:link.url,kind:'license',repository:key});
  }
 return allLinks;
}
