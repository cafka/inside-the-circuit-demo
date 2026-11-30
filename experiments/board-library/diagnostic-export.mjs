import {Worker} from 'node:worker_threads';
// Only concurrent downloads share work. No persistent export cache or new service.
const running=new Map();
export function exportDiagnosticOffThread(root,operationId,browserEvidence){
 if(running.has(operationId))return running.get(operationId);
 const task=new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./diagnostic-export-worker.mjs',import.meta.url),{workerData:{root,bucket:process.env.ITC_CATALOG_BUCKET,operationId,browserEvidence}});let settled=false;
  worker.once('message',result=>{settled=true;result.error?reject(Object.assign(Error(result.error.message),result.error)):resolve(Buffer.from(result.bytes.buffer,result.bytes.byteOffset,result.bytes.byteLength));void worker.terminate();});
  worker.once('error',reject);worker.once('exit',code=>{if(!settled)reject(Error('diagnostic_export_worker_exit_'+code));});
 });running.set(operationId,task);task.then(()=>running.delete(operationId),()=>running.delete(operationId));return task;
}
