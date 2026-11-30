// Search retrieves leads; neither ranking nor a snippet establishes publisher identity.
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
export async function searchPublicWeb(name,client,evidence,policy){
 const found=[];
 for(const query of policy.queries||searchQueries(name)){
  const url='https://www.bing.com/search?format=rss&q='+encodeURIComponent(query),at=performance.now(),row={provider:'bing-public-rss',query,url};evidence.search.push(row);
  try{
   const response=await client.get(url,2*1024*1024),text=response.bytes.toString();Object.assign(row,{httpStatus:response.status,sha256:response.sha256,file:response.file});
   if(/anomaly\.js|challenge-form|bots use DuckDuckGo|captcha/i.test(text)){row.status='blocked';row.reason='provider_challenge_no_bypass';break;}
   const results=parseSearchResults(text,response.url).slice(0,policy.webResultsPerQuery||8);Object.assign(row,{status:results.length?'complete':'empty',results});
   found.push(...results.map(x=>({...x,via:url,query,searchSHA256:response.sha256})));
  }catch(e){row.status='failed';row.reason=e.message;if(/429|403|202|ENOTFOUND/.test(e.message))break;}
  finally{row.ms=performance.now()-at;}
 }
 return [...new Map(found.map(x=>[x.url,x])).values()];
}
