import {throwIfStopped} from './operation-control.mjs';
import fs from 'node:fs';import path from 'node:path';import sharp from 'sharp';
import {links,discoveryPolicy} from './discovery.mjs';import {createPublicFetcher} from './public-fetch.mjs';import {hash} from './glb.mjs';
export async function recoverBacksideOriginals(work,sources,{client}={}){
 const audit={added:[],rejected:[]};const originals=[...sources];
 for(const page of originals.filter(s=>s.mimeType==='text/html')){
  const file=path.resolve(work,'..',page.file),bytes=fs.readFileSync(file);if(hash(bytes)!==page.sha256){audit.rejected.push({sourceId:page.id,reason:'document_hash_mismatch'});continue;}
  const rows=links(bytes.toString(),page.url);
  for(const s of originals.filter(s=>s.mimeType==='image/png')){
   const full=rows.find(r=>r.url===s.url&&r.thumbnailOf)?.thumbnailOf;
   if(!full||sources.some(v=>v.url===full))continue;
   try{client??=createPublicFetcher(path.join(work,'originals'),discoveryPolicy);const response=await client.get(full);const image=await sharp(response.bytes).rotate().png().toBuffer(),meta=await sharp(image).metadata(),old=await sharp(path.resolve(work,'..',s.file)).metadata();
    if(!(meta.width>old.width&&meta.height>old.height)){audit.rejected.push({url:full,reason:'not_higher_resolution'});continue;}
    const id='original-'+hash(image).slice(0,16),relative='reconstruction/'+id+'.png';fs.writeFileSync(path.resolve(work,'..',relative),image);
    sources.push({...s,id,url:full,sha256:response.sha256,decodedSHA256:hash(image),file:relative,thumbnailOf:undefined,originalLinkEvidence:{pageURL:page.url,pageSHA256:page.sha256,thumbnail:s.url}});s.thumbnailOf=full;audit.added.push({sourceId:id,url:full,width:meta.width,height:meta.height});
   }catch(e){throwIfStopped();audit.rejected.push({url:full,reason:e.message});}
  }
 }
 return audit;
}
