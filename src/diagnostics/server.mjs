import {AsyncLocalStorage} from 'node:async_hooks';
import {sanitize,validCorrelationID,newCorrelationID} from './sanitize.mjs';
const scope=new AsyncLocalStorage(),version=process.env.ITC_BUILD_SHA||'unknown';
let diagnosticSink=null;
export const setServerDiagnosticSink=fn=>{diagnosticSink=fn;};
export const serverContext=()=>scope.getStore()||{};
export function serverLog(stage,event,details={},severity='INFO',context=serverContext()){
 try{
  const record={timestamp:new Date().toISOString(),severity,version,stage,event,operationId:context.operationId||null,requestId:context.requestId||null,details:sanitize(details)};
  try{diagnosticSink?.({...record,details});}catch{}
  if(context.trace)record['logging.googleapis.com/trace']=context.trace;
  if(JSON.stringify(record).length>24000)record.details={truncated:true,summary:JSON.stringify(record.details).slice(0,16000)};
  const line=JSON.stringify(record)+'\n';(severity==='ERROR'?process.stderr:process.stdout).write(line);
 }catch{}
}
export function requestLogging(req,res,handler){
 const operationId=validCorrelationID(req.headers['x-itc-operation-id'])||newCorrelationID(),requestId=validCorrelationID(req.headers['x-itc-request-id'])||newCorrelationID(),start=Date.now();
 const traceID=String(req.headers['x-cloud-trace-context']||'').split('/')[0];
 const context={operationId,requestId,...(/^[a-f0-9]{32}$/.test(traceID)&&process.env.GOOGLE_CLOUD_PROJECT?{trace:'projects/'+process.env.GOOGLE_CLOUD_PROJECT+'/traces/'+traceID}:{})};
 req.itcLogContext=context;
 res.setHeader('X-ITC-Operation-ID',operationId);res.setHeader('X-ITC-Request-ID',requestId);
 const path=String(req.url||'/').split('?')[0].slice(0,250);
 res.once('finish',()=>serverLog('http','request_completed',{method:req.method,path,status:res.statusCode,elapsedMs:Date.now()-start},res.statusCode>=500?'ERROR':res.statusCode>=400?'WARNING':'INFO',context));
 res.once('error',error=>serverLog('http','response_error',{error},'ERROR',context));
 return scope.run(context,handler);
}
// Observe fatal errors without overriding Node's normal termination/restart policy.
const hooks=Symbol.for('itc.server.diagnostics');
if(!globalThis[hooks]){
 globalThis[hooks]=true;
 process.on('uncaughtExceptionMonitor',(error,origin)=>serverLog('server',origin==='unhandledRejection'?'unhandled_rejection':'uncaught_exception',{error},'ERROR'));
 process.on('warning',warning=>serverLog('server','process_warning',{error:warning},'WARNING'));
}
