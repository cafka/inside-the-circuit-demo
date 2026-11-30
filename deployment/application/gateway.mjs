import {requestLogging,serverLog} from '../../src/diagnostics/server.mjs';
// Public deployment boundary. The existing application stays on loopback.
import http from 'node:http';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
const require=createRequire(new URL('../verification/package.json',import.meta.url));
const {initializeApp,applicationDefault}=require('firebase-admin/app');
const {getAppCheck}=require('firebase-admin/app-check');
const port=Number(process.env.PORT||8080),origin=process.env.ITC_TRUSTED_PROXY_ORIGIN,appId=process.env.ITC_FIREBASE_APP_ID;
if(!/^https:\/\/[^/]+$/.test(origin||'')||!appId)throw Error('deployment_configuration_required');
initializeApp({projectId:process.env.GOOGLE_CLOUD_PROJECT,credential:applicationDefault()});
let child,ready=false,listening=false,stopping=false,restarts=0,readyAt=0;
const reply=(res,code,error,details={})=>{serverLog('gateway','request_rejected',{reason:error,status:code,...details},code>=500?'ERROR':'WARNING');res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store',...(code===503?{'Retry-After':'5'}:{})});res.end(JSON.stringify({error}));};
const server=http.createServer((req,res)=>requestLogging(req,res,async()=>{
 try{
  if(req.method==='POST'){
   if(req.headers.origin!==origin)return reply(res,403,'same_origin_required');
   const token=req.headers['x-firebase-appcheck'];if(typeof token!=='string'||token.length>8192)return reply(res,401,'app_check_required');
   let claims;try{claims=await getAppCheck().verifyToken(token);}catch(error){return reply(res,401,'app_check_failed',{error});}
   if(claims.appId!==appId)return reply(res,403,'unexpected_app',{receivedAppId:claims.appId});
  }
  if(!ready)return reply(res,503,'application_recovering');
  const proxy=http.request({hostname:'127.0.0.1',port:8081,path:req.url,method:req.method,headers:{...req.headers,'x-itc-operation-id':req.itcLogContext.operationId,'x-itc-request-id':req.itcLogContext.requestId,host:'127.0.0.1:8081'}},upstream=>{
   res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);
  });
  // Never replay a POST: claim/evidence and catalogue writes are not all safely
  // repeatable. Storage retries happen below this boundary, before acknowledgement.
  proxy.on('error',error=>{serverLog('gateway','application_proxy_error',{error,workerReady:ready},'ERROR',req.itcLogContext);if(!res.headersSent)reply(res,503,'application_unavailable');else res.destroy();});
  req.on('aborted',()=>proxy.destroy());req.pipe(proxy);
 }catch(error){if(!res.headersSent)reply(res,500,'application_gateway_error',{error});else serverLog('gateway','gateway_error_after_headers',{error},'ERROR');}
}));
function start(){
 child=spawn(process.execPath,['experiments/board-library/server.mjs'],{env:{...process.env,PORT:'8081',ITC_REQUIRE_APP_CHECK:'1'},stdio:['ignore','pipe','inherit','ipc']});
 child.stdout.on('data',bytes=>process.stdout.write(bytes));
 child.on('message',message=>{if(message?.type==='application_ready'){ready=true;readyAt=Date.now();if(!listening){listening=true;server.listen(port,'0.0.0.0');}}});
 child.on('error',error=>serverLog('server','application_spawn_error',{error},'ERROR'));
 child.on('exit',(code,signal)=>{
  if(stopping){server.close();process.exit(0);return;}
  if(ready&&Date.now()-readyAt>60000)restarts=0;ready=false;
  serverLog('server','application_worker_exit',{code,signal,restarts},'ERROR');
  if(++restarts<=3)setTimeout(start,1000*2**(restarts-1));else{server.close();process.exit(code||1);}
 });
}
start();
process.on('SIGTERM',()=>{stopping=true;ready=false;server.close();child?.kill('SIGTERM');setTimeout(()=>process.exit(0),9000).unref();});
