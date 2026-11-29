import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

// Explicit local-development opt-in. Reuses the operator's existing gcloud
// session; never writes a key or changes IAM. Production retains normal ADC.
const execute=promisify(execFile);
export function operatorCredential(applicationDefault){
 if(process.env.ITC_LOCAL_GCLOUD_AUTH!=='1')return applicationDefault();
 if(process.env.K_SERVICE)throw Error('local_operator_credentials_not_allowed_in_cloud_run');
 return {async getAccessToken(){
  const options={windowsHide:true,timeout:30000,maxBuffer:65536};
  const {stdout}=process.platform==='win32'
   ?await execute(process.env.ComSpec||'cmd.exe',['/d','/s','/c','gcloud auth print-access-token --quiet'],options)
   :await execute('gcloud',['auth','print-access-token','--quiet'],options);
  const access_token=stdout.trim();if(!access_token||/\s/.test(access_token))throw Error('local_operator_access_token_unavailable');
  return {access_token,expires_in:300};
 }};
}
