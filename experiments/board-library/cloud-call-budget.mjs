// Same-origin accounting with atomic Web Locks across tabs. Not a billing cap.
import {routeError} from './inference-routes.mjs';
import {budgetState,reserveCall,startCall,settleCall} from './cloud-budget-ledger.mjs';
const KEY='itc-cloud-allowances-v2';let memory={calls:{},sessions:{},workflows:{},plans:{}},sessionID=null;
function session(){if(sessionID)return sessionID;try{sessionID=sessionStorage.getItem('itc-cloud-session-id');if(!sessionID){sessionID=crypto.randomUUID();sessionStorage.setItem('itc-cloud-session-id',sessionID);}}catch{sessionID=crypto.randomUUID();}return sessionID;}
function load(workflow){
 let data;try{data=JSON.parse(localStorage.getItem(KEY));}catch{}data=data||structuredClone(memory);data.calls??={};data.sessions??={};data.workflows??={};data.plans??={};
 // Preserve counters consumed before this version, without inventing call IDs.
 try{data.sessions[session()]=Math.max(data.sessions[session()]||0,Number(sessionStorage.getItem('itc-cloud-count'))||0);const old=JSON.parse(sessionStorage.getItem('itc-cloud-workflows')||'{}');data.workflows[workflow]=Math.max(data.workflows[workflow]||0,old[workflow]||0);}catch{}
 return data;
}
function save(data){try{localStorage.setItem(KEY,JSON.stringify(data));memory=data;}catch{throw routeError('cloud_budget_storage_unavailable');}}
async function atomic(workflow,fn){
 if(!globalThis.navigator?.locks?.request)throw routeError('cloud_budget_coordination_unavailable');
 return navigator.locks.request(KEY,()=>{const data=load(workflow),result=fn(data);save(data);return result;});
}
export function cloudBudgetSnapshot(config,workflow){return budgetState(load(workflow),session(),workflow,config);}
export function cloudCallGuard(config,workflow){
 let educationPlan=null,planVersion=0;
 const state=kind=>{const data=load(workflow);if(educationPlan)data.plans[workflow]=educationPlan;return budgetState(data,session(),workflow,config,kind);};
 const guard=async route=>atomic(workflow,data=>{if(educationPlan)data.plans[workflow]=educationPlan;return reserveCall(data,{session:session(),workflow,callId:route.callId,kind:route.kind},config);});
 guard.availability=state;
 guard.started=callId=>atomic(workflow,data=>startCall(data,callId));
 guard.settle=attempt=>attempt.source==='in_cloud'?atomic(workflow,data=>settleCall(data,attempt.callId,attempt)):undefined;
 guard.setEducationPlan=plan=>{educationPlan={pendingCalls:Math.max(0,Math.ceil(Number(plan?.pendingCalls)||0)),basis:plan?.basis||'pending_education_batches'};const version=++planVersion;void atomic(workflow,data=>{if(version===planVersion)data.plans[workflow]=educationPlan;}).catch(()=>{});};
 return guard;
}
