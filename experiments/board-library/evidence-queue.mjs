import crypto from 'node:crypto';
import policy from './adaptive-education-policy.json' with {type:'json'};
// Ephemeral same-origin browser work; no model-supplied filenames or executable code.
export function evidenceQueue(){
 const pending=new Map(),receipts=new Set(),cancelled=new Set();
 const stopped=()=>Object.assign(Error('operation_cancelled'),{code:'operation_cancelled'});
 return {
  request(jobId,payload,{onResult=async()=>{}}={}){if(cancelled.has(jobId))throw stopped();if(pending.has(jobId))throw Error('evidence_work_already_pending');return new Promise((resolve,reject)=>{
   const id=crypto.randomUUID(),timer=setTimeout(()=>{pending.delete(jobId);reject(Error('evidence_browser_disconnected'));},policy.workTimeoutMs);timer.unref();pending.set(jobId,{id,payload,resolve,reject,timer,claimed:false,onResult});
  });},
  claim(jobId,{claimId=null,workId=null}={}){const p=pending.get(jobId);if(cancelled.has(jobId)||!p||workId&&workId!==p.id)return null;if(p.claimed&&(!claimId||p.claimId!==claimId))return null;p.claimed=true;p.claimId=claimId;return {id:p.id,...p.payload};},
  status(jobId,evidenceId=null){const p=pending.get(jobId);return {id:p?.id||null,claimed:!!p?.claimed,completionPending:!!p?.completion,acknowledged:!!evidenceId&&receipts.has(jobId+':'+evidenceId)};},
  touch(jobId){const p=pending.get(jobId);if(p?.claimed)p.timer.refresh();},
  async complete(jobId,id,result){if(cancelled.has(jobId))return {ignored:true,reason:'operation_cancelled'};const receipt=jobId+':'+id;if(receipts.has(receipt))return {saved:true};const p=pending.get(jobId);if(!p||!p.claimed||p.id!==id)throw Error('unknown_evidence_work');if(p.completion)return p.completion;clearTimeout(p.timer);
   p.completion=(async()=>{try{await p.onResult(result);if(cancelled.has(jobId))throw stopped();receipts.add(receipt);pending.delete(jobId);p.resolve(result);return {saved:true};}catch(error){pending.delete(jobId);p.reject(error);if(cancelled.has(jobId))return {ignored:true,reason:'operation_cancelled'};throw error;}})();return p.completion;
  },
  waiting(jobId){return pending.has(jobId);},
  cancel(jobId){cancelled.add(jobId);const p=pending.get(jobId);if(p){clearTimeout(p.timer);if(!p.completion){pending.delete(jobId);p.reject(stopped());}}return {cancelled:true,externalRequestMayContinue:!!p?.claimed,waitingForWriter:!!p?.completion};}
 };
}
