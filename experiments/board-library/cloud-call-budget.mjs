// Application allowances, not a billing cap. Cached/local work consumes no calls.
// Reserve immediately before each SDK generation, including configured fallbacks.
let memorySession=0,memoryWorkflows={};
const read=(key,fallback)=>{try{return JSON.parse(sessionStorage.getItem(key))??fallback;}catch{return fallback;}};
const write=(key,value)=>{try{sessionStorage.setItem(key,JSON.stringify(value));}catch{}};
export function cloudBudgetSnapshot(config,workflow){
 const session=Number(read('itc-cloud-count',memorySession))||0,workflows=read('itc-cloud-workflows',memoryWorkflows);
 return {sessionCalls:session,workflowCalls:workflows[workflow]||0,maxCloudCallsPerSession:config.maxCloudCallsPerSession===null?null:config.maxCloudCallsPerSession??60,maxCloudCallsPerOnboarding:config.maxCloudCallsPerOnboarding===null?null:config.maxCloudCallsPerOnboarding??40};
}
export function cloudCallGuard(config,workflow){return ()=>{
 const state=cloudBudgetSnapshot(config,workflow);
 if(state.maxCloudCallsPerSession!==null&&state.sessionCalls>=state.maxCloudCallsPerSession||state.maxCloudCallsPerOnboarding!==null&&state.workflowCalls>=state.maxCloudCallsPerOnboarding)throw Object.assign(Error('cloud_call_budget_exhausted'),{budget:state});
 memorySession=state.sessionCalls+1;memoryWorkflows={...read('itc-cloud-workflows',memoryWorkflows),[workflow]:state.workflowCalls+1};
 write('itc-cloud-count',memorySession);write('itc-cloud-workflows',memoryWorkflows);
};}
