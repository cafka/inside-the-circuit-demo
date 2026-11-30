// Follow an existing job only. This module never creates/restarts onboarding.
const delays=[750,1500,3000,6000];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const transientCommunication=error=>[408,429,500,502,503,504].includes(error?.http?.status)||error?.http?.status===200&&error?.code==='unexpected_api_response'||!error?.http?.status&&['TypeError','TimeoutError','AbortError'].includes(error?.name);
const running=j=>['running','cancelling'].includes(j.status);
const completed=j=>['complete','completed'].includes(j.status);

export async function followExistingJob(job,{api,execute,onProgress=()=>{},onRecovery=()=>{},active=()=>true,transport={}}){
 // This state belongs to one job, not to a screen or connection attempt.
 const results=transport.results??=new Map(),claims=transport.claims??=new Map();
 const read=async evidenceId=>{
  for(let attempt=0;;attempt++){
   if(!active())return null;
   try{return await api('/api/jobs/'+job.id+(evidenceId?'?evidenceId='+encodeURIComponent(evidenceId):''),undefined,{timeoutMs:20000});}
   catch(error){if(!transientCommunication(error))throw error;if(attempt>=delays.length)throw Object.assign(Error('job_communication_interrupted'),{stage:'preparation',cause:error,jobId:job.id});onRecovery('job_status_retry',{jobId:job.id,attempt:attempt+1,error});await wait(delays[attempt]);}
  }
 };
 // Only these two existing evidence operations have an idempotent contract:
 // claim is bound to a claim ID + exact work ID, and completion has a receipt.
 // Reconcile with GET before re-delivery; never retry a general POST or inference.
 const exchange=async(kind,work,data)=>{
  let failure=null,allowSend=true;
  for(let attempt=0;attempt<=delays.length;attempt++){
   if(!active())return null;
   if(allowSend)try{return {value:await api('/api/jobs/'+job.id+'/'+(kind==='claim'?'claim-evidence':'evidence'),data,{timeoutMs:20000})};}
   catch(error){if(!transientCommunication(error))throw error;failure=error;onRecovery('evidence_transport_recovery',{jobId:job.id,workId:work.id,operation:kind,error});}
   const state=await read(work.id);if(!state)return null;onProgress(state);
   if(!running(state))return {job:state};
   if(kind==='result'&&state.evidenceState?.acknowledged)return {value:{saved:true},job:state};
   if(state.evidenceState?.id!==work.id){
    if(kind==='claim')return {job:state};
    throw Object.assign(Error('evidence_delivery_unconfirmed'),{stage:'persistence',cause:failure,jobId:job.id,workId:work.id});
   }
   allowSend=kind==='claim'||!state.evidenceState.completionPending;
   if(attempt<delays.length)await wait(delays[attempt]);
  }
  throw Object.assign(Error('job_communication_interrupted'),{stage:kind==='result'?'persistence':'preparation',cause:failure,jobId:job.id,workId:work.id});
 };
 let next=null;
 while(active()){
  const j=next||await read();next=null;if(!j||!active())return;
  onProgress(j);
  if(!running(j)){
   if(completed(j)||j.status==='cancelled')return j;
   // Never substitute a prior board version for the result of this job.
   if(j.boardId&&j.persistence?.status==='persisted'){
    try{const saved=await api('/api/boards/'+j.boardId,undefined,{timeoutMs:20000});if(saved.run?.id===j.id){onRecovery('persisted_job_result_recovered',{jobId:j.id,boardId:j.boardId,originalStatus:j.status,modelAvailable:saved.modelAvailable!==false});return {...j,status:'complete',recovered:true,originalStatus:j.status,modelAvailable:saved.modelAvailable!==false,preparationStatus:saved.preparationStatus};}}
    catch(error){onRecovery('persisted_result_unavailable',{jobId:j.id,error});}
   }
   throw Object.assign(Error(j.error||j.status),{stage:j.persistence?.status==='pending'?'persistence':'preparation',jobId:j.id});
  }
  if(j.status==='cancelling'){await wait(350);continue;}
  const state=j.evidenceState;
  if(state?.id&&(!state.claimed||claims.has(state.id))){
   const claimId=claims.get(state.id)||crypto.randomUUID();claims.set(state.id,claimId);
   const claim=await exchange('claim',state,{claimId,workId:state.id});
   if(!claim||!active())return;
   if(claim.job&&!running(claim.job)){next=claim.job;continue;}
   const work=claim.value;
   if(work){
    // A lost acknowledgement may repeat delivery of this result, never its computation.
    if(!results.has(work.id))results.set(work.id,await execute(work,j));
    if(!active())return;const delivered=await exchange('result',work,{id:work.id,result:results.get(work.id)});
    if(delivered){claims.delete(work.id);results.delete(work.id);}
    if(delivered?.job)next=delivered.job;
   }
  }
  if(!next)await wait(350);
 }
}
