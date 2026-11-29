import {serverLog} from '../../src/diagnostics/server.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';

const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const validRelative=s=>typeof s==='string'&&s.length>0&&!s.includes('\\')&&!s.includes('\0')&&!s.startsWith('/')&&s.split('/').every(p=>p&&p!=='.'&&p!=='..');
const inScope=(file,scope)=>file===scope||file.startsWith(scope+'/');
const transient=error=>[408,429,500,502,503,504].includes(error.status)||['TimeoutError','AbortError','TypeError'].includes(error.name);

// No FUSE and no network I/O in saveJSON. This adapter uses the existing service
// account, asynchronous HTTP, immutable objects and bounded retries only.
export function gcs(bucket){
 const require=createRequire(new URL('../../deployment/verification/package.json',import.meta.url));
 const credential=require('firebase-admin/app').applicationDefault();
 const base='https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(bucket)+'/o';
 async function request(url,{method='GET',body,create=false,json=false}={}){
  for(let attempt=0;attempt<4;attempt++){
   try{
    const {access_token}=await credential.getAccessToken();
    const res=await fetch(url,{method,body,headers:{Authorization:'Bearer '+access_token,...(body?{'Content-Type':'application/octet-stream'}:{})},signal:AbortSignal.timeout(30000)});
    if(create&&res.status===412){await res.body?.cancel();return null;}
    if(method==='DELETE'&&res.status===404){await res.body?.cancel();return null;}
    if(!res.ok){await res.body?.cancel();throw Object.assign(Error('catalog_storage_http_'+res.status),{status:res.status});}
    return json?await res.json():Buffer.from(await res.arrayBuffer());
   }catch(error){
    if(attempt===3||!transient(error))throw Object.assign(Error('catalog_storage_unavailable'),{cause:error,retryable:transient(error),storage:true});
    serverLog('persistence','catalog_storage_retry',{attempt:attempt+1,status:error.status||error.name,error},'WARNING');
    await delay(500*2**attempt+Math.floor(Math.random()*250));
   }
  }
 }
 return {
  async list(prefix){const all=[];let token='';do{const u=new URL(base);u.searchParams.set('prefix',prefix);u.searchParams.set('fields','items(name,generation,size),nextPageToken');if(token)u.searchParams.set('pageToken',token);const r=await request(u,{json:true});all.push(...(r.items||[]));token=r.nextPageToken||'';}while(token);return all;},
  read(entry){const u=new URL(base+'/'+encodeURIComponent(entry.object));u.searchParams.set('alt','media');if(entry.generation)u.searchParams.set('generation',entry.generation);return request(u);},
  put(name,bytes){const u=new URL('https://storage.googleapis.com/upload/storage/v1/b/'+encodeURIComponent(bucket)+'/o');u.searchParams.set('uploadType','media');u.searchParams.set('name',name);u.searchParams.set('ifGenerationMatch','0');return request(u,{method:'POST',body:bytes,create:true,json:true});},
  remove(entry){const u=new URL(base+'/'+encodeURIComponent(entry.object));if(entry.generation)u.searchParams.set('ifGenerationMatch',entry.generation);return request(u,{method:'DELETE'});}
 };
}

export function catalogPersistence(root,{bucket=process.env.ITC_CATALOG_BUCKET,remote=bucket?gcs(bucket):null}={}){
 root=path.resolve(root);
 const index=new Map(),fingerprints=new Map(),downloaded=new Map(),knownBlobs=new Set();
 let queue=Promise.resolve(),initialized=false,lastFailure=null;
 const local=relative=>{if(!validRelative(relative))throw Error('invalid_catalog_storage_path');const p=path.resolve(root,...relative.split('/'));if(!p.startsWith(root+path.sep))throw Error('invalid_catalog_storage_path');return p;};
 const relative=file=>{const r=path.relative(root,path.resolve(file)).split(path.sep).join('/');local(r);return r;};
 const serial=fn=>{const next=queue.then(fn);queue=next.catch(()=>{});return next;};
 async function ensureFile(name){
  const target=local(name);if(await fs.stat(target).then(()=>true,()=>false))return;
  if(downloaded.has(name))return downloaded.get(name);
  const entry=index.get(name);if(!entry)return;
  const work=(async()=>{const bytes=await remote.read(entry);if(entry.sha256&&digest(bytes)!==entry.sha256)throw Error('catalog_blob_integrity_failed');await fs.mkdir(path.dirname(target),{recursive:true});const tmp=target+'.tmp-'+crypto.randomUUID();await fs.writeFile(tmp,bytes);await fs.rename(tmp,target);})();
  downloaded.set(name,work);try{await work;}finally{downloaded.delete(name);}
 }
 async function ensure(scope){if(!remote)return;local(scope);for(const name of index.keys())if(inScope(name,scope))await ensureFile(name);}
 async function init(){
  if(initialized)return;await fs.mkdir(root,{recursive:true});if(!remote){initialized=true;return;}
  // Keep live/ untouched: these generation-pinned references are the legacy data.
  for(const file of await remote.list('live/')){const name=file.name.slice(5);if(validRelative(name)&&!file.name.endsWith('/')&&!/\.tmp(?:-|$)/.test(name))index.set(name,{object:file.name,generation:file.generation,bytes:Number(file.size)});}
  const latest=new Map();
  for(const file of await remote.list('itc-checkpoints/v1/')){const p=file.name.split('/');if(p.length!==4||!p[3].endsWith('.json'))continue;const previous=latest.get(p[2]);if(!previous||file.name>previous.name)latest.set(p[2],file);}
  for(const file of [...latest.values()].sort((a,b)=>a.name.split('/').at(-1).localeCompare(b.name.split('/').at(-1)))){
   const manifest=JSON.parse(await remote.read({object:file.name,generation:file.generation}));
   if(manifest.schema!=='itc-catalog-checkpoint/1'||!validRelative(manifest.scope))throw Error('invalid_catalog_checkpoint');
   for(const [name,entry] of Object.entries(manifest.files)){
    if(!validRelative(name)||!inScope(name,manifest.scope)||!(/^(live\/|itc-blobs\/sha256\/)/.test(entry.object)))throw Error('invalid_catalog_checkpoint_entry');
    index.set(name,entry);if(entry.sha256)knownBlobs.add(entry.sha256);
   }
  }
  // Catalogue metadata is small. Models, photographs and intermediate files are
  // restored lazily, only for a selected board, capture or resumed incorporation.
  for(const name of index.keys())if(/(^_(jobs|deletions)\/[^/]+\.json$|\/(record|review|cad-audit|active-version)\.json$)/.test(name))await ensureFile(name);
  initialized=true;serverLog('persistence','catalog_storage_ready',{fileCount:index.size,mode:'temporary_workspace_immutable_checkpoints'});
 }
 async function filesUnder(scope){
  const files=[];
  async function walk(name){let st;try{st=await fs.lstat(local(name));}catch(e){if(e.code==='ENOENT')return;throw e;}if(st.isSymbolicLink())throw Error('catalog_symlink_not_supported');if(st.isDirectory()){for(const child of await fs.readdir(local(name)))if(!/\.tmp(?:-|$)/.test(child))await walk(name+'/'+child);}else if(st.isFile())files.push({name,st});}
  await walk(scope);return files;
 }
 function checkpoint(scope,reason='completed_stage'){
  if(!remote)return Promise.resolve({status:'local'});local(scope);
  return serial(async()=>{
   try{
    let changed=false;const updates=new Map();
    for(const {name,st} of await filesUnder(scope)){
     const stamp=st.size+':'+st.mtimeMs+':'+st.ctimeMs,previous=index.get(name);
     if(previous&&fingerprints.get(name)===stamp)continue;
     const bytes=await fs.readFile(local(name)),after=await fs.stat(local(name));
     if(after.size!==st.size||after.mtimeMs!==st.mtimeMs||after.ctimeMs!==st.ctimeMs)continue; // a subsequent checkpoint captures this file
     const sha256=digest(bytes);
     if(previous?.sha256===sha256){fingerprints.set(name,stamp);continue;}
     const object='itc-blobs/sha256/'+sha256;
     if(!knownBlobs.has(sha256)){await remote.put(object,bytes);knownBlobs.add(sha256);}
     updates.set(name,{object,sha256,bytes:bytes.length});changed=true;
    }
    if(!changed){lastFailure=null;return {status:'unchanged'};}
    const files=Object.fromEntries([...index,...updates].filter(([name])=>inScope(name,scope)));
    const manifest={schema:'itc-catalog-checkpoint/1',scope,reason,createdUTC:new Date().toISOString(),files};
    const key='itc-checkpoints/v1/'+Buffer.from(scope).toString('base64url')+'/'+String(Date.now()).padStart(16,'0')+'-'+crypto.randomUUID()+'.json';
    await remote.put(key,Buffer.from(JSON.stringify(manifest)));
    for(const [name,entry] of updates)index.set(name,entry);
    lastFailure=null;return {status:'persisted',checkpoint:key,changedFiles:updates.size};
   }catch(error){lastFailure=error.message;serverLog('persistence','catalog_checkpoint_failed',{scope,reason,error},'ERROR');throw error;}
  });
 }
 // Only an explicit authorized deletion calls this. Normal checkpoint/recovery
 // semantics are unchanged. Shared content-addressed blobs are reference-counted
 // against ALL surviving manifests (including earlier versions), not just live data.
 function removeScopes(scopes){
  scopes=[...new Set(scopes)];scopes.forEach(local);
  const removed=name=>scopes.some(scope=>inScope(name,scope));
  return serial(async()=>{
   await Promise.all([...downloaded].filter(([name])=>removed(name)).map(([,work])=>work));
   const candidateBlobs=new Set(),retainedBlobs=new Set();let objectsRemoved=0;
   const journalKey='itc-deletions/v1/'+digest(JSON.stringify(scopes.slice().sort()))+'.json';
   if(remote){
    const journal=(await remote.list(journalKey)).find(f=>f.name===journalKey);
    if(journal){const saved=JSON.parse(await remote.read({object:journal.name,generation:journal.generation}));for(const object of saved.blobs||[])candidateBlobs.add(object);}
    const manifests=[];
    for(const file of await remote.list('itc-checkpoints/v1/')){
     if(!file.name.endsWith('.json'))continue;
     const manifest=JSON.parse(await remote.read({object:file.name,generation:file.generation}));
     if(manifest.schema!=='itc-catalog-checkpoint/1')throw Error('invalid_catalog_checkpoint');
     const files={};let changed=false;
     for(const [name,entry] of Object.entries(manifest.files)){
      if(removed(name)){changed=true;if(entry.object.startsWith('itc-blobs/sha256/'))candidateBlobs.add(entry.object);}
      else{files[name]=entry;if(entry.object.startsWith('itc-blobs/sha256/'))retainedBlobs.add(entry.object);}
     }
     manifests.push({file,manifest,files,changed});
    }
    for(const [name,entry] of index)if(entry.object.startsWith('itc-blobs/sha256/'))(removed(name)?candidateBlobs:retainedBlobs).add(entry.object);
    // Durable deletion journal: if the process stops after removing manifests,
    // the next attempt still knows which orphaned blobs must be removed.
    if(!journal)await remote.put(journalKey,Buffer.from(JSON.stringify({scopes,blobs:[...candidateBlobs]})));
    // Replace mixed manifests first, preserving their original ordering and all
    // other boards' references. Never delete a shared parent prefix wholesale.
    for(const {file,manifest,files,changed} of manifests){
     if(!changed)continue;
     if(Object.keys(files).length){const key=file.name.replace(/\.json$/, '-redacted-'+crypto.randomUUID()+'.json');await remote.put(key,Buffer.from(JSON.stringify({...manifest,files})));}
     await remote.remove({object:file.name,generation:file.generation});objectsRemoved++;
    }
    for(const file of await remote.list('live/'))if(removed(file.name.slice(5))){await remote.remove({object:file.name,generation:file.generation});objectsRemoved++;}
    for(const object of candidateBlobs)if(!retainedBlobs.has(object)){await remote.remove({object});knownBlobs.delete(object.split('/').at(-1));objectsRemoved++;}
   }
   for(const scope of scopes){await filesUnder(scope);await fs.rm(local(scope),{recursive:true,force:true});}
   for(const name of [...index.keys()])if(removed(name)){index.delete(name);fingerprints.delete(name);downloaded.delete(name);}
   if(remote)await remote.remove({object:journalKey});
   return {scopes:scopes.length,objectsRemoved};
  });
 }
 return {init,ensure,relative,checkpoint,removeScopes,location:name=>index.get(name)||null,paths:()=>[...index.keys()],checkpointFile:file=>checkpoint(relative(file),'inference_result'),flush:()=>queue,status:()=>({mode:remote?'temporary_workspace_immutable_checkpoints':'local',lastFailure})};
}
