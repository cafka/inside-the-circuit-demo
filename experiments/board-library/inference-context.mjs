import {AsyncLocalStorage} from 'node:async_hooks';
// The normal web job uses the user's current Firebase/App Check browser context.
// Scope it per job: never persist credentials or replace global fetch for this route.
const context=new AsyncLocalStorage();
export const withBrowserInference=(options,fn)=>context.run(options,fn);
export const browserInference=()=>context.getStore();
