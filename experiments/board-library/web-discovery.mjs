import {proposeDocumentation} from './discovery-proposal.mjs';
import {hash} from './glb.mjs';
// Search retrieves leads; neither ranking nor a citation establishes publisher identity.
const decode=s=>s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
export function searchQueries(name){return [name+' official hardware documentation',name+' schematic pinout dimensions CAD STEP',name+' board front back photographs'];}
export function parseSearchResults(html,base){
 const result=[];
 for(const item of html.matchAll(/<item>([\s\S]*?)<\/item>/gi)){
  try{const value=item[1].match(/<link>([\s\S]*?)<\/link>/i)?.[1],u=new URL(decode(value||''));if(u.protocol==='https:')result.push({url:u.href,text:decode(item[1].match(/<title>([\s\S]*?)<\/title>/i)?.[1]||'')});}catch{}
 }
 for(const m of html.matchAll(/<a\b([^>]*\bhref=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi)){
  if(!/result__a|result-link/.test(m[1]))continue;
  try{let u=new URL(decode(m[2]),base);const target=u.searchParams.get('uddg');if(target)u=new URL(target);
   if(u.protocol==='https:'&&!/duckduckgo\.com$/.test(u.hostname))result.push({url:u.href,text:decode(m[3])});
  }catch{}
 }
 return [...new Map(result.map(r=>[r.url,r])).values()];
}
export async function searchPublicWeb(name,client,evidence,policy,{propose=null}={}){
 const at=performance.now(),row={provider:'Gemini_Google_Search_Grounding',query:name};(evidence.search||=[]).push(row);
 try{
  const request=propose||(()=>client.directory?proposeDocumentation(name,client.directory,()=>{},{researchQuery:true,receiptName:'document-search-'+hash(name).slice(0,16)}):{status:'unavailable',reason:'document_search_context_missing'});
  const proposal=await (client.withoutDeadline?client.withoutDeadline(request):request());
  if(propose)evidence.cloudProposal=proposal; // Reuse the initial proposal within this discovery.
  Object.assign(row,{status:proposal.status,reason:proposal.reason,grounding:proposal.grounding,inference:proposal.inference});
  const leads=proposal.status==='proposed'?(proposal.pages||[]):[];
  const results=leads.filter(p=>{try{return new URL(p.url).protocol==='https:';}catch{return false;}}).map(p=>({url:p.url,text:p.reason,via:'grounded_proposal_not_verified'}));
  row.results=results;return [...new Map(results.map(r=>[r.url,r])).values()];
 }catch(error){row.status='failed';row.reason=error.message;return [];}
 finally{row.ms=performance.now()-at;}
}
