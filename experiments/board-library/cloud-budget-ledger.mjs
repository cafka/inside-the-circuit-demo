// Pure accounting: planned allowance != reserved permission != a sent request.
export function budgetState(ledger,session,workflow,config,kind='',now=Date.now()){
 const calls=Object.values(ledger.calls||{}),live=calls.filter(c=>c.status!=='reserved'||c.expiresAt>now);
 const count=(key,value,sent)=>live.filter(c=>c[key]===value&&(sent?c.sent===true:c.status==='reserved')).length;
 const sessionCalls=(ledger.sessions?.[session]||0)+count('session',session,true),workflowCalls=(ledger.workflows?.[workflow]||0)+count('workflow',workflow,true);
 const sessionReserved=count('session',session,false),workflowReserved=count('workflow',workflow,false);
 const sl=config.maxCloudCallsPerSession===null?Infinity:config.maxCloudCallsPerSession??60,wl=config.maxCloudCallsPerOnboarding===null?Infinity:config.maxCloudCallsPerOnboarding??40;
 const remaining=Math.min(sl-sessionCalls-sessionReserved,wl-workflowCalls-workflowReserved),pending=Math.max(0,ledger.plans?.[workflow]?.pendingCalls||0),reservedForEducation=Math.min(Math.max(0,remaining),pending);
 const code=remaining<=0?'cloud_call_budget_exhausted':kind==='associate'&&remaining<=reservedForEducation?'cloud_budget_reserved_for_education':null;
 return {available:!code,code,sessionCalls,workflowCalls,sessionReserved,workflowReserved,remaining:Number.isFinite(remaining)?remaining:null,reservedForEducation,educationPlan:ledger.plans?.[workflow]||null,
  maxCloudCallsPerSession:Number.isFinite(sl)?sl:null,maxCloudCallsPerOnboarding:Number.isFinite(wl)?wl:null,
  active:live.filter(c=>c.workflow===workflow&&c.status==='running').length,completed:live.filter(c=>c.workflow===workflow&&['completed','partial'].includes(c.status)).length,failed:live.filter(c=>c.workflow===workflow&&c.status==='failed').length,cancelled:live.filter(c=>c.workflow===workflow&&c.status==='cancelled').length};
}
export function reserveCall(ledger,{session,workflow,callId,kind},config,now=Date.now()){
 ledger.calls??={};if(ledger.calls[callId])throw Error('duplicate_cloud_call_id');
 const state=budgetState(ledger,session,workflow,config,kind,now);if(!state.available)throw Object.assign(Error(state.code),{code:state.code,budget:state});
 ledger.calls[callId]={session,workflow,kind,status:'reserved',sent:false,expiresAt:now+60000};return state;
}
export function startCall(ledger,callId,now=Date.now()){
 const c=ledger.calls?.[callId];if(!c||c.status!=='reserved'||c.expiresAt<=now)throw Error('cloud_permission_expired');
 c.sent=true;c.status='running';c.startedUTC=new Date(now).toISOString();delete c.expiresAt;
}
export function settleCall(ledger,callId,attempt){
 const c=ledger.calls?.[callId];if(!c)return;
 c.status=['completed','partial','failed','cancelled'].includes(attempt.status)?attempt.status:'failed';c.endedUTC=new Date().toISOString();
 if(attempt.generationAttempts===0)c.sent=false;
 c.externalRequestMayContinue=attempt.externalRequestMayContinue===true;c.generationAttempts=attempt.generationAttempts||0;
 // No refund for a request marked sent: a transport error/abort does not prove
 // that the provider did no work. An unsent reservation does release capacity.
}
