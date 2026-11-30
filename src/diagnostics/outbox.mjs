import {auditSanitize} from './audit-sanitize.mjs';
const slot=Symbol.for('itc.diagnostics.outbox.v1');
function createOutbox(){
 let dbPromise,transport=null,busy=false,draining=null,timer=null,error=null,writes=Promise.resolve(),retryMs=2000;
 const memory=new Map();
 const database=()=>dbPromise??=new Promise((resolve,reject)=>{
  if(!globalThis.indexedDB)return reject(Error('diagnostic_indexeddb_unavailable'));
  const r=indexedDB.open('itc-operation-audit-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('pending',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
 async function transaction(mode,action){const db=await database();return new Promise((resolve,reject)=>{const tx=db.transaction('pending',mode),request=action(tx.objectStore('pending'));tx.oncomplete=()=>resolve(request?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('diagnostic_storage_aborted'));});}
 function changed(){globalThis.dispatchEvent?.(new Event('itc-diagnostic-storage'));}
 function schedule(){if(transport&&!timer)timer=setTimeout(()=>{timer=null;void flush();},retryMs);}
 function enqueue(record){
  const row={...auditSanitize(record),id:record.id||crypto.randomUUID()};memory.set(row.id,row);
  writes=writes.then(()=>transaction('readwrite',store=>store.put(row))).then(()=>{memory.delete(row.id);},e=>{error=String(e.message);changed();});schedule();
 }
 function flush(){if(draining)return draining;draining=drain().finally(()=>{draining=null;});return draining;}
 async function drain(){
  if(busy||!transport)return;busy=true;clearTimeout(timer);timer=null;
  try{
   await writes;
   for(;;){
    // Bounded IndexedDB cursor, not getAll of multi-megabyte inference history.
    let stored=[];try{const db=await database();stored=await new Promise((resolve,reject)=>{const rows=[],tx=db.transaction('pending','readonly'),cursor=tx.objectStore('pending').openCursor();let bytes=0;cursor.onsuccess=()=>{const c=cursor.result;if(!c||rows.length>=20||bytes>=1024*1024){resolve(rows);return;}rows.push(c.value);bytes+=JSON.stringify(c.value).length;c.continue();};cursor.onerror=()=>reject(cursor.error);});}catch(e){if(!memory.size)throw e;error=String(e.message);}
    const all=[...new Map([...stored,...[...memory.values()].slice(0,20)].map(r=>[r.id,r])).values()];if(!all.length)break;
    const operationId=all[0].operationId,batch=all.filter(r=>r.operationId===operationId).slice(0,20);
    const result=await transport(operationId,batch);
    if(result?.persisted!==true||batch.some(r=>!result.ids?.includes(r.id)))throw Error('diagnostic_persistence_not_acknowledged');
    await transaction('readwrite',store=>{for(const r of batch)store.delete(r.id);}).catch(e=>{if(stored.length)throw e;});
    for(const r of batch)memory.delete(r.id);
    await new Promise(resolve=>setTimeout(resolve,0));
   }
   error=null;retryMs=2000;
  }catch(e){error=String(e.message);retryMs=Math.min(30000,retryMs*2);schedule();}
  finally{busy=false;changed();}
 }
 return {enqueue,flush,async pending(){await writes;let stored=[];try{stored=await transaction('readonly',store=>store.getAll());}catch{}return [...new Map([...stored,...memory.values()].map(r=>[r.id,r])).values()];},configure(fn){transport=fn;schedule();},status:()=>({storage:'indexeddb_until_server_acknowledgement',error,memoryOnlyRecords:memory.size,persistentPrefix:'itc-diagnostics/v1/',silentEviction:false})};
}
const box=globalThis[slot]||(globalThis[slot]=createOutbox());
export const enqueueAudit=record=>box.enqueue(record);
export const flushAudit=()=>box.flush();
export const configureAuditTransport=fn=>box.configure(fn);
export const auditStorageStatus=()=>box.status();

export const pendingAudit=()=>box.pending();
