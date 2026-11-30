// Configuration only. No inference, dependency installation or catalogue mutation.
import fs from 'node:fs';
import path from 'node:path';
import {publicRuntimeConfig} from '../experiments/board-library/runtime-config.mjs';
import {validateConfig,CLOUD_MODEL} from '../src/identity/firebase-adapter.mjs';
import reconstruction from '../experiments/board-library/reconstruction-policy.json' with {type:'json'};
const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error('Usage: node scripts/configure-private-preview.mjs EXISTING_RUNTIME NEW_RUNTIME');
if(path.resolve(input)===path.resolve(output)||fs.existsSync(output))throw Error('output_must_be_new');
const current=JSON.parse(fs.readFileSync(input,'utf8'));
const runtime={...publicRuntimeConfig(current),cloudEnabled:true,cloudModel:current.cloudModel||CLOUD_MODEL,
 educationalEnrichment:{enabled:true,model:current.educationalEnrichment?.model||reconstruction.model},
 reconstruction:{enabled:true,model:current.reconstruction?.model||reconstruction.model}};
validateConfig(runtime);
fs.mkdirSync(path.dirname(path.resolve(output)),{recursive:true});fs.writeFileSync(output,JSON.stringify(runtime,null,2),{mode:0o600,flag:'wx'});
console.log(JSON.stringify({configured:true,output,project:runtime.firebase.projectId,appCheckProvider:runtime.appCheck.provider||'recaptcha-v3',models:{photo:runtime.cloudModel,education:runtime.educationalEnrichment.model,reconstruction:runtime.reconstruction.model},inferences:0,nanoVersion:'not_verified'}));
