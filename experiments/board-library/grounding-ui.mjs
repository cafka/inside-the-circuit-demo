import {t} from './i18n.mjs';
const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
export function renderGroundedSources(discovery,target){
 const proposals=[discovery?.cloudProposal,discovery?.documentRecovery?.proposal,...(discovery?.search||[]),...(discovery?.documentarySearches||[])],seen=new Set();
 for(const proposal of proposals){
  const g=proposal?.grounding;if(!g?.metadata)continue;
  const key=JSON.stringify(g);if(seen.has(key))continue;seen.add(key);
  const section=node('section','');section.append(node('h3','Google Search'),node('p',t('grounding.candidates')));
  // Keep the returned response beside its actual source segments and suggestions.
  const output=node('details','');output.append(node('summary',t('grounding.response')),node('pre',g.text||''));output.lastChild.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';section.append(output);
  const sources=node('ul',''),chunks=g.metadata.groundingChunks||[];
  for(const support of g.metadata.groundingSupports||[]){
   const li=node('li',support.segment?.text||'');
   for(const index of support.groundingChunkIndices||[]){const source=chunks[index]?.web;const a=sourceLink(source);if(a)li.append(' ',a);}
   sources.append(li);
  }
  for(const c of chunks){const a=sourceLink(c.web);if(a){const li=node('li','');li.append(a);sources.append(li);}}
  section.append(sources);
  if(g.metadata.searchEntryPoint?.renderedContent){
   const frame=document.createElement('iframe');frame.title=t('grounding.suggestions');
   frame.setAttribute('sandbox','allow-popups allow-popups-to-escape-sandbox');
   frame.srcdoc=g.metadata.searchEntryPoint.renderedContent;frame.style.cssText='border:0;width:100%;height:180px;color-scheme:light dark';section.append(frame);
  }
  target.append(section);
 }
}
function sourceLink(source){
 try{const url=new URL(source?.uri);if(url.protocol!=='https:')return null;const a=node('a',source.title||url.hostname);a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';return a;}catch{return null;}
}
