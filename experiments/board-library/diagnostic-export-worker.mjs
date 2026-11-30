import {parentPort,workerData} from 'node:worker_threads';
import {diagnosticStore} from './diagnostic-store.mjs';
try{
 const bytes=await diagnosticStore(workerData.root,{bucket:workerData.bucket}).exportOperation(workerData.operationId,workerData.browserEvidence);
 const output=Uint8Array.from(bytes);parentPort.postMessage({bytes:output},[output.buffer]);
}catch(error){parentPort.postMessage({error:{message:error.message,code:error.code,stack:error.stack}});}
