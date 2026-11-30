// Copy only existing render assets and reviewed records; no source photos, private jobs or inference logs.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {STORE,readBoardDir,readBoard,listBoards} from '../experiments/board-library/catalog.mjs';
const dest=path.resolve(process.argv[2]);if(fs.existsSync(dest))throw Error('seed_output_must_be_new');
fs.mkdirSync(dest,{recursive:true});const manifest=[],excluded=[];
const clean=v=>typeof v==='string'?v.replace(/(?:[A-Z]:[\\/]|\/(?:home|Users|tmp)\/)[^\s"<>]*/g,'[local path omitted]'):Array.isArray(v)?v.map(clean):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([k])=>!/(?:token|secret|privateConfig|authorization|sessionFile)/i.test(k)).map(([k,x])=>[k,clean(x)])):v;
for(const b of listBoards().filter(b=>b.modelAvailable)){
 const src=readBoardDir(b.id),out=path.join(dest,b.id),r=readBoard(b.id);
 const allowed=r.source?.license?.redistributionAuthorized===true||['MIT','Apache-2.0'].includes(r.source?.license?.id);
 if(!allowed){excluded.push({id:b.id,reason:'redistribution_unconfirmed'});continue;}fs.mkdirSync(out,{recursive:true});
 const files=['model.glb','model.glb.gz','review.json','cad-audit.json',...(r.automaticSurfaces?.files||[]).map(a=>'surfaces/'+a.file),...(r.automaticSurfaces?.presentationGeometry?.file?['surfaces/'+r.automaticSurfaces.presentationGeometry.file]:[])];
 fs.writeFileSync(path.join(out,'record.json'),JSON.stringify(clean({...r,catalogueMaterialized:true}),null,2));
 for(const f of files){const source=path.resolve(src,f),target=path.resolve(out,f);if(!source.startsWith(path.resolve(src)+path.sep)||!target.startsWith(out+path.sep))throw Error('unsafe_seed_asset');if(!fs.existsSync(source))continue;fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);manifest.push({board:b.id,file:f,sha256:crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')});}
}
fs.writeFileSync(path.join(dest,'MANIFEST.json'),JSON.stringify({sourceCataloguePreserved:true,excluded,files:manifest},null,2));console.log(JSON.stringify({boards:new Set(manifest.map(x=>x.board)).size,files:manifest.length,excluded,sourceCatalogue:STORE}));
