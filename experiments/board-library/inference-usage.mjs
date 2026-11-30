// A ledger of actual SDK invocations, not inference results or a response cache.
// The same call ID may arrive in progress and completion receipts; count it once.
const validCallId=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
export function recordAttempt(ledger,attempt,stage=null){
 if(!validCallId(attempt?.callId)||attempt.generationAttempts!==1||!['on_device','in_cloud'].includes(attempt.source))return;
 const previous=ledger[attempt.callId]||{};
 if(previous.status&&previous.status!=='running'&&attempt.status==='running')return;
 ledger[attempt.callId]={...previous,callId:attempt.callId,source:attempt.source,model:attempt.modelVersion||attempt.model||previous.model||null,stage:stage||previous.stage||null,status:attempt.status,startedUTC:attempt.startedUTC,inferenceMs:attempt.inferenceMs??previous.inferenceMs??null,initializationMs:attempt.initializationMs??previous.initializationMs??null,totalMs:attempt.totalMs??previous.totalMs??null,usageMetadata:attempt.usageMetadata??previous.usageMetadata??null,estimatedCostUSD:attempt.source==='on_device'?0:Number.isFinite(attempt.estimatedCostUSD)?attempt.estimatedCostUSD:null,externalRequestMayContinue:attempt.externalRequestMayContinue===true,error:attempt.error||null};
}
export function mergeUsage(ledger,usage){
 for(const call of usage?.calls||[]){
  if(!validCallId(call?.callId)||!['on_device','in_cloud'].includes(call.source))continue;
  const previous=ledger[call.callId];
  // A delayed running notification must not replace a terminal receipt.
  if(previous&&previous.status!=='running'&&call.status==='running')continue;
  ledger[call.callId]={...previous,...call};
 }
}
export function summarizeUsage(ledger,operationId=null){
 const calls=Object.values(ledger),completed=calls.filter(c=>['completed','partial'].includes(c.status));
 return {schema:'operation-inference-usage/1',operationId,scope:'current_operation',calls,
  localCalls:calls.filter(c=>c.source==='on_device').length,cloudCalls:calls.filter(c=>c.source==='in_cloud').length,
  cancelled:calls.filter(c=>c.status==='cancelled').length,active:calls.filter(c=>c.status==='running').length,completed:completed.length,failed:calls.filter(c=>c.status==='failed').length,pending:calls.filter(c=>c.status==='running').length,
  models:[...new Set(calls.map(c=>c.model).filter(Boolean))],inferenceMs:calls.reduce((n,c)=>n+(c.inferenceMs||0),0),
  estimatedCostUSD:calls.every(c=>Number.isFinite(c.estimatedCostUSD))?calls.reduce((n,c)=>n+c.estimatedCostUSD,0):null,
  tokens:{prompt:calls.reduce((n,c)=>n+(c.usageMetadata?.promptTokenCount||0),0),output:calls.reduce((n,c)=>n+(c.usageMetadata?.candidatesTokenCount||0),0),total:calls.reduce((n,c)=>n+(c.usageMetadata?.totalTokenCount||0),0),complete:calls.every(c=>!!c.usageMetadata)},
  countBasis:'distinct_SDK_generateContent_invocation_ids; initialization_without_generation_excluded'};
}
