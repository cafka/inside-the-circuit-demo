// Start the existing server in this process, with an explicit private runtime.
// No new listener, catalog copy, Firebase resource or credential file is created.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {modelWorkRoot} from '../experiments/board-library/model-workspace.mjs';
import {configureKiCadEnvironment} from '../experiments/board-library/kicad-environment.mjs';
const file=process.env.ITC_RUNTIME_CONFIG;
if(!file||!fs.existsSync(file))throw Error('ITC_RUNTIME_CONFIG_required_for_connected_review');
const runtime=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
if(!runtime.firebase?.projectId||!runtime.firebase?.apiKey||!runtime.firebase?.appId||!runtime.appCheck?.siteKey)throw Error('firebase_and_app_check_configuration_required');
if(!process.env.ITC_BOARD_STORE||!process.env.ITC_CATALOG_ADMIN_EMAILS)throw Error('isolated_catalog_and_authorized_admins_required');
if(process.env.ITC_CATALOG_BUCKET||process.env.ITC_BOARD_SEED_STORE)throw Error('review_requires_existing_isolated_local_catalog');
const require=createRequire(new URL('../deployment/verification/package.json',import.meta.url));require.resolve('firebase-admin/app');
process.env.ITC_RUNTIME_CONFIG=path.resolve(file);
process.env.GOOGLE_CLOUD_PROJECT=runtime.firebase.projectId;
process.env.GOOGLE_CLOUD_QUOTA_PROJECT=runtime.firebase.projectId;
process.env.ITC_FIREBASE_APP_ID=runtime.firebase.appId;
process.env.ITC_REQUIRE_APP_CHECK='1';process.env.ITC_VERIFY_APP_CHECK_LOCALLY='1';
// Fail at startup, before a paid operation, if the configured work root is unusable.
process.env.ITC_WORK_ROOT=modelWorkRoot();fs.mkdirSync(process.env.ITC_WORK_ROOT,{recursive:true});
console.log(JSON.stringify({event:'kicad_environment',...configureKiCadEnvironment()}));
console.log(JSON.stringify({event:'configured_review_start',projectId:runtime.firebase.projectId,runtimeConfigured:true,requireAppCheck:true,cloudEnabled:runtime.cloudEnabled===true,operatorCredential:process.env.ITC_LOCAL_GCLOUD_AUTH==='1'?'existing_gcloud_session':'application_default',inferencesStarted:0}));
await import('../experiments/board-library/server.mjs');
