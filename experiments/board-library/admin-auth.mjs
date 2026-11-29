import {createRequire} from 'node:module';
import {operatorCredential} from './local-operator-credential.mjs';
import {serverLog} from '../../src/diagnostics/server.mjs';

// App Check attests the app, not the person. Destructive operations also require
// a verified Firebase user explicitly authorized by the deployment operator.
export async function authorizeModelDeletion(req){
 const allowed=new Set((process.env.ITC_CATALOG_ADMIN_EMAILS||'').split(',').map(v=>v.trim().toLowerCase()).filter(Boolean));
 const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1];
 const deny=(code,status)=>{throw Object.assign(Error(code),{status});};
 if(!allowed.size)deny('admin_not_configured',403);
 if(!token||token.length>8192)deny('admin_sign_in_required',401);
 const require=createRequire(new URL('../../deployment/verification/package.json',import.meta.url));
 const {getApps,initializeApp,applicationDefault}=require('firebase-admin/app');
 const {getAuth}=require('firebase-admin/auth');
 const app=getApps().find(a=>a.name==='catalog-admin')||initializeApp({credential:operatorCredential(applicationDefault),projectId:process.env.GOOGLE_CLOUD_PROJECT},'catalog-admin');
 let user;try{user=await getAuth(app).verifyIdToken(token,true);}catch(error){serverLog('authentication','administrator_token_verification_failed',{error},'WARNING');deny('admin_sign_in_required',401);}
 if(user.email_verified!==true||user.firebase?.sign_in_provider!=='google.com'||!allowed.has(user.email?.toLowerCase()))deny('admin_not_authorized',403);
 return {uid:user.uid,email:user.email};
}
