import {createRequire} from 'node:module';
import {operatorCredential} from './local-operator-credential.mjs';
const require=createRequire(new URL('../../deployment/verification/package.json',import.meta.url));
export async function verifyLocalAppCheck(req){
 if(process.env.ITC_VERIFY_APP_CHECK_LOCALLY!=='1')return;
 const expected=process.env.ITC_FIREBASE_APP_ID;
 const deny=(code,status)=>{throw Object.assign(Error(code),{status});};
 if(!expected)deny('app_check_not_configured',503);
 const token=req.headers['x-firebase-appcheck'];if(typeof token!=='string'||token.length>8192)deny('app_check_required',401);
 const {getApps,initializeApp,applicationDefault}=require('firebase-admin/app'),{getAppCheck}=require('firebase-admin/app-check');
 const app=getApps().find(a=>a.name==='local-app-check')||initializeApp({projectId:process.env.GOOGLE_CLOUD_PROJECT,credential:operatorCredential(applicationDefault)},'local-app-check');
 let claims;try{claims=await getAppCheck(app).verifyToken(token);}catch{deny('app_check_failed',401);}
 if(claims.appId!==expected)deny('unexpected_app',403);
}
