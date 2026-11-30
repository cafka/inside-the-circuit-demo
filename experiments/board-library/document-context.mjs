// Operation-scoped literal evidence index, shared by browser and server. No embeddings.
export const normalizeEvidence=s=>String(s||'').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
const stop=new Set('the and with from this that board component region visible placa componente con para una del los las de la el of to in on is it a an'.split(' '));
const tokens=s=>(normalizeEvidence(s).match(/[\p{L}\p{N}]+(?:[._/-][\p{L}\p{N}]+)*/gu)||[]).filter(t=>t.length>1&&!stop.has(t));
// Fingerprints are index identifiers, never used as authenticity checks. Dedup also compares text.
const fingerprint=s=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.codePointAt(0),16777619);return (h>>>0).toString(16).padStart(8,'0');};
const categories={dimensions:/\b(?:mm|cm|inch|height|width|length|thickness|dimension|altura|espesor)\b/i,function:/function|operation|convert|control|regulat|processor|memory|interface|funci[oó]n/i,electrical:/\b(?:voltage|current|volt|ampere|MHz|GHz|mA|mW|V|A|supply|rating)\b/,pinout:/pinout|pin assignment|pin number|terminal/i,connectivity:/schematic|connect|net\b|signal|bus\b/i,package:/package|footprint|encapsul|mount|pitch|QFN|BGA|SOIC|DIP/i};
export const documentEvidenceScore=text=>Object.values(categories).filter(r=>r.test(text)).length;
const values=r=>typeof r==='string'?[r]:Object.entries(r||{}).filter(([k])=>!['id','candidateId','nodeIds'].includes(k)).flatMap(([,v])=>typeof v==='string'?[v]:[]);
const critical=s=>(normalizeEvidence(s).match(/\b(?:[\w.-]*\d[\w.-]*|not|no|without|except|revision|rev|mm|cm|v|a|ma|mhz|ghz)\b/g)||[]).join('|');
const shingles=s=>{const t=tokens(s);return new Set(t.slice(0,-4).map((_,i)=>t.slice(i,i+5).join(' ')));};
export function indexDocuments(documents,existing=null){
 const started=performance.now(),offset=existing?.documents.length||0,fragments=existing?.fragments||[],seen=new Map(),near=new Map(),inverted=existing?.inverted||{},facets=existing?.facets||{},sourceDuplicates=existing?.sourceDuplicates||[];let originalCharacters=existing?.originalCharacters||0,duplicateCharacters=existing?.duplicateCharacters||0;
 for(const [fi,f] of fragments.entries()){seen.set(normalizeEvidence(f.text),f);f.critical=critical(f.text);f.grams=shingles(f.text);for(const gram of f.grams){if(!near.has(gram))near.set(gram,[]);near.get(gram).push(fi);}}
 const sourceHashes=new Map();
 for(const [localIndex,d] of documents.entries()){const di=offset+localIndex;
  if(d.sha256&&sourceHashes.has(d.sha256))sourceDuplicates.push({source:di,identicalTo:sourceHashes.get(d.sha256),sha256:d.sha256});else if(d.sha256)sourceHashes.set(d.sha256,di);
  const id=d.id||d.sourceId||'D'+(di+1),lines=d.lines||[{id:id+'-text',text:d.text||''}];
  for(const [li,line] of lines.entries()){
   if(typeof line.text!=='string')continue;originalCharacters+=line.text.length;
   for(const match of line.text.matchAll(/[^\n]{1,1400}(?:\s|$)|[^\n]+/g)){
    const text=match[0].trim();if(!text)continue;const key=normalizeEvidence(text),origin={documentIndex:di,lineIndex:li,lineId:line.id||id+'-L'+(li+1),offset:match.index,sourceId:id,sourceSHA256:d.sha256||null};
    let duplicate=seen.get(key);const signature=critical(text),grams=shingles(text);
    if(!duplicate&&grams.size>=8){const candidates=new Set([...grams].flatMap(g=>near.get(g)||[]));for(const fi of candidates){const old=fragments[fi];if(old.critical!==signature)continue;const overlap=[...grams].filter(g=>old.grams.has(g)).length/Math.max(grams.size,old.grams.size);if(overlap>=.94){duplicate=old;break;}}}
    if(duplicate){duplicate.alsoAt.push({...origin,...(normalizeEvidence(duplicate.text)!==key?{variantText:text}:{} )});duplicateCharacters+=text.length;continue;}
    const fi=fragments.length,words=tokens(text),tf={};for(const word of words)tf[word]=(tf[word]||0)+1;
    const kinds=Object.entries(categories).filter(([,r])=>r.test(text)).map(([k])=>k);
    const fragment={...origin,id:'F'+fi,hash:fingerprint(key),text,score:kinds.length,alsoAt:[],categories:kinds,tf,length:words.length,critical:signature,grams};
    seen.set(key,fragment);fragments.push(fragment);
    for(const word of Object.keys(tf))(inverted[word]??=[]).push(fi);
    for(const kind of kinds)(facets[kind]??=[]).push(fi);
    for(const gram of grams){if(!near.has(gram))near.set(gram,[]);near.get(gram).push(fi);}
   }
  }
 }
 for(const f of fragments){delete f.grams;delete f.critical;}
 return Object.assign(existing||{},{version:'literal-bm25/2',documents:[...(existing?.documents||[]),...documents],fragments,inverted,facets,originalCharacters,duplicateCharacters,sourceDuplicates,averageLength:fragments.reduce((n,f)=>n+f.length,0)/Math.max(1,fragments.length),indexMs:(existing?.indexMs||0)+performance.now()-started,builds:1,extensions:(existing?.extensions||0)+(existing?1:0)});
}
export function selectDocumentContext(index,evidence=[],budget=12000,{categories:needs=[]}={}){
 const started=performance.now(),terms=new Set(evidence.flatMap(values).flatMap(tokens)),exact=new Set([...terms].filter(t=>/\d/.test(t))),scores=new Map(),count=index.fragments.length;
 for(const term of terms){const posting=index.inverted[term]||[],idf=Math.log(1+(count-posting.length+.5)/(posting.length+.5));for(const fi of posting){const f=index.fragments[fi],tf=f.tf[term];scores.set(fi,(scores.get(fi)||0)+idf*tf*2.2/(tf+1.2*(.25+.75*f.length/Math.max(1,index.averageLength)))+(exact.has(term)?4:0));}}
 // Category-only queries are explicit needs, never a licence to fill unused budget.
 for(const category of needs)for(const fi of index.facets[category]||[])if(!terms.size||scores.has(fi))scores.set(fi,(scores.get(fi)||0)+1);
 const ranked=[...scores].filter(([,score])=>score>0).map(([fi,relevance])=>({...index.fragments[fi],relevance})).sort((a,b)=>b.relevance-a.relevance||a.documentIndex-b.documentIndex||a.lineIndex-b.lineIndex||a.offset-b.offset);
 let used=0;const selected=[],covered=new Set(),added=new Set(),add=f=>{if(!f||added.has(f.id)||used+f.text.length>budget)return;selected.push(f);added.add(f.id);used+=f.text.length;f.categories.forEach(c=>covered.add(c));};
 for(const need of needs)add(ranked.find(f=>f.categories.includes(need)));
 for(const f of ranked)add(f);
 const documents=index.documents.flatMap((d,di)=>{const lines=selected.filter(f=>f.documentIndex===di).sort((a,b)=>a.lineIndex-b.lineIndex||a.offset-b.offset).map(f=>({id:f.lineId,fragmentId:f.id,fragmentHash:f.hash,text:f.text,offset:f.offset,alsoAt:f.alsoAt}));if(!lines.length)return [];const {text,lines:original,...metadata}=d;return [{...metadata,id:d.id||d.sourceId||'D'+(di+1),lines,compression:'literal_indexed_evidence'}];});
 return {documents,audit:{method:'exact_identifiers_and_BM25_positive_relevance',indexVersion:index.version,indexMs:index.indexMs,retrievalMs:performance.now()-started,originalCharacters:index.originalCharacters,duplicateCharacters:index.duplicateCharacters,selectedCharacters:used,characterBudget:budget,terms:[...terms],exactIdentifiers:[...exact],requestedCategories:needs,missingCategories:needs.filter(c=>!covered.has(c)),originalsPreserved:true,omissionMeans:'not_in_this_context_not_absent_evidence',sources:documents.map(d=>({id:d.id,url:d.url,sha256:d.sha256,lineIds:d.lines.map(l=>l.id)}))}};
}
