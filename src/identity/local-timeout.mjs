export const DEFAULT_LOCAL_TIMEOUT_SECONDS=180;
const KEY='itc-local-inference-timeout-seconds';
export function localTimeoutSeconds(){
 try{const n=Number(globalThis.localStorage?.getItem(KEY));if(Number.isInteger(n)&&n>0&&n<=2147483)return n;}catch{}
 return DEFAULT_LOCAL_TIMEOUT_SECONDS;
}
export function saveLocalTimeoutSeconds(value){
 const n=Number(value);if(!Number.isInteger(n)||n<1||n>2147483)throw Error('invalid_local_timeout');
 try{globalThis.localStorage?.setItem(KEY,String(n));}catch{}
 return n;
}
// One deadline for local initialization and generation. Cloud deadlines are unchanged.
export function localInferenceDeadline(parentSignal){
 const controller=new AbortController(),seconds=localTimeoutSeconds();
 const timer=setTimeout(()=>controller.abort(new DOMException('Local inference timeout','TimeoutError')),seconds*1000);
 const signal=parentSignal?AbortSignal.any([controller.signal,parentSignal]):controller.signal;
 return {signal,seconds,clear:()=>clearTimeout(timer),run:async operation=>{
  signal.throwIfAborted();let rejectAbort;
  const aborted=new Promise((_,reject)=>{rejectAbort=()=>reject(signal.reason);signal.addEventListener('abort',rejectAbort,{once:true});});
  try{return await Promise.race([Promise.resolve().then(operation),aborted]);}
  finally{signal.removeEventListener('abort',rejectAbort);}
 }};
}
