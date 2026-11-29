import fs from 'node:fs';
import path from 'node:path';
import {STORE,boardDir,safeId,saveJSON} from './catalog.mjs';

const markerFile=id=>{boardDir(id);return path.join(STORE,'_deletions',id+'.json');};
export function deletionRecord(id){const file=markerFile(id);return fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;}

// Deletion is a separate catalog lifecycle operation, never a recognition input.
// A durable intent survives restarts and suppresses immutable deployment seeds.
export function catalogDeletion({persistence,jobs,quiesce,archive=async()=>{}}){
 const tasks=new Map();
 const persist=async marker=>{saveJSON(markerFile(marker.id),marker);await persistence.checkpoint('_deletions/'+marker.id+'.json','explicit_model_deletion');};
 const localCaptureIds=()=>{const dir=path.join(STORE,'_captures');return fs.existsSync(dir)?fs.readdirSync(dir).filter(id=>/^[a-f0-9-]{36}$/.test(id)):[];};
 async function purge(marker){
  await quiesce(marker.id);
  const ownedJobs=[...jobs.values()].filter(j=>j.boardId===marker.id);
  for(const job of ownedJobs)await archive(job); // independent audit survives removal of catalog/capture/job files
  const wanted=new Set(ownedJobs.map(j=>j.request?.captureId).filter(Boolean));
  const shared=new Set([...jobs.values()].filter(j=>j.boardId!==marker.id).map(j=>j.request?.captureId).filter(Boolean));
  const scopes=new Set([marker.id,...(marker.scopes||[]),...ownedJobs.map(j=>'_jobs/'+j.id+'.json')]);
  const observations=new Map(),ownedHashes=new Set(),sharedHashes=new Set();
  // Inspect only observation metadata, not photographs or models belonging to
  // other boards. Capture records can exist even when onboarding never started.
  for(const name of persistence.paths().filter(n=>/^_captures\/[a-f0-9-]{36}\/observation\.json$/.test(n)))await persistence.ensure(name);
  for(const id of localCaptureIds()){
   const file=path.join(STORE,'_captures',id,'observation.json');if(!fs.existsSync(file))continue;
   const observation=JSON.parse(fs.readFileSync(file));
   observations.set(id,observation);
   if(observation.savedBoardId===marker.id)wanted.add(id);
   else if(observation.savedBoardId)shared.add(id);
  }
  for(const [id,o] of observations){if(wanted.has(id))ownedHashes.add(o.captureSHA256);if(shared.has(id))sharedHashes.add(o.captureSHA256);}
  for(const [id,o] of observations)if(ownedHashes.has(o.captureSHA256)&&!shared.has(id))wanted.add(id);
  for(const id of wanted)if(!shared.has(id))scopes.add('_captures/'+id);
  for(const hash of ownedHashes)if(/^[a-f0-9]{64}$/.test(hash||'')&&!sharedHashes.has(hash))for(const extension of ['json','jpg','png'])scopes.add('_photo-evidence/'+hash+'.'+extension);
  // Persist the exact removal scope before removing any references. Shared
  // captures remain on disk but cannot replay the deleted board's identity.
  marker.scopes=[...scopes];marker.captureIds=[...new Set([...(marker.captureIds||[]),...wanted])];
  await persist(marker);
  marker.removal=await persistence.removeScopes(marker.scopes);
  for(const job of ownedJobs)jobs.delete(job.id);
  marker.status='deleted';marker.completedUTC=new Date().toISOString();delete marker.error;await persist(marker);
 }
 function schedule(marker){
  const work=purge(marker).catch(async error=>{
   marker.status='failed';marker.error=error.message;
   try{await persist(marker);}catch(storageError){console.error(JSON.stringify({event:'deletion_checkpoint_pending',id:marker.id,error:storageError.message}));}
   console.error(JSON.stringify({event:'model_deletion_failed',id:marker.id,error:error.message}));
  }).finally(()=>tasks.delete(marker.id));
  tasks.set(marker.id,work);return work;
 }
 return {
  busy:()=>tasks.size>0,
  blocks:id=>{const m=deletionRecord(id);return !!m&&m.status!=='deleted';},
  captureDeleted(id){const dir=path.join(STORE,'_deletions');return fs.existsSync(dir)&&fs.readdirSync(dir).filter(n=>n.endsWith('.json')).some(n=>JSON.parse(fs.readFileSync(path.join(dir,n))).captureIds?.includes(id));},
  status(id){const m=deletionRecord(id);return m?{id,status:m.status,error:m.error||null}:null;},
  async start(id,actor){
   if(!safeId(id))throw Error('invalid_board_id');
   if(tasks.has(id))return this.status(id);
   if(tasks.size)throw Error('model_deletion_pending');
   const previous=deletionRecord(id);
   const marker=previous?.status!=='deleted'&&previous?previous:{schema:'catalog-deletion/1',id,requestedUTC:new Date().toISOString(),requestedBy:actor.uid};
   marker.status='deleting';delete marker.error;
   // Reserve synchronously so no incorporation can start while intent is saved.
   tasks.set(id,Promise.resolve());
   try{await persist(marker);}catch(error){tasks.delete(id);throw error;}
   schedule(marker);return {id,status:'deleting'};
  },
  async resume(){
   const dir=path.join(STORE,'_deletions');if(!fs.existsSync(dir))return;
   for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json'))){const m=JSON.parse(fs.readFileSync(path.join(dir,f)));if(safeId(m.id)&&m.status!=='deleted'){m.status='deleting';await schedule(m);}}
  }
 };
}
