export const cancellationError=()=>Object.assign(Error('operation_cancelled'),{name:'AbortError',code:'operation_cancelled'});
export function checkCancellation(signal){if(signal?.aborted)throw signal.reason||cancellationError();}
// SDKs may not abort an already sent Cloud request. Stop waiting and all
// downstream work; its consumed call is retained in the ledger, never refunded.
export function cancellable(promise,signal){
 if(!signal)return promise;checkCancellation(signal);
 return new Promise((resolve,reject)=>{const abort=()=>reject(signal.reason||cancellationError());signal.addEventListener('abort',abort,{once:true});Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));});
}
