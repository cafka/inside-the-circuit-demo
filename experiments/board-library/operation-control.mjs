import {AsyncLocalStorage} from 'node:async_hooks';

// Cancellation is scoped to a job; persistence/cleanup deliberately run outside it.
const operations=new AsyncLocalStorage();
export const cancelledError=()=>Object.assign(Error('operation_cancelled'),{name:'AbortError',code:'operation_cancelled'});
export const operationSignal=()=>operations.getStore()?.signal;
export function throwIfStopped(){if(operationSignal()?.aborted)throw operationSignal().reason||cancelledError();}
export const withOperation=(signal,fn)=>operations.run({signal},fn);
export const operationTimeout=ms=>operationSignal()?AbortSignal.any([operationSignal(),AbortSignal.timeout(ms)]):AbortSignal.timeout(ms);
