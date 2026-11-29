import fs from 'node:fs';
import path from 'node:path';
import {hash} from './glb.mjs';
import {saveJSON} from './catalog.mjs';
const idPattern=/^[a-f0-9-]{36}$/;
export function storeCapture(store,data){
 if(!['image/png','image/jpeg'].includes(data.mimeType)||typeof data.base64!=='string')throw Error('photoSize');
 const bytes=Buffer.from(data.base64,'base64');if(!bytes.length||bytes.length>8*1024*1024||hash(bytes)!==data.sha256)throw Error('capture_changed');
 if(data.captureId){const previous=readCapture(store,data.captureId);if(hash(previous.bytes)!==data.sha256)throw Error('capture_changed');}
 const id=data.captureId||crypto.randomUUID(),directory=path.join(store,'_captures',id),file=data.mimeType==='image/png'?'input.png':'input.jpg';
 fs.mkdirSync(directory,{recursive:true});if(!fs.existsSync(path.join(directory,file)))fs.writeFileSync(path.join(directory,file),bytes);
 saveJSON(path.join(directory,'observation.json'),{...data.observation,captureSHA256:data.sha256,captureMimeType:data.mimeType,storedUTC:new Date().toISOString()});
 return {id,stored:true};
}
export function readCapture(store,id){
 if(!idPattern.test(id||''))throw Error('invalid_capture_id');
 const directory=path.join(store,'_captures',id),observation=JSON.parse(fs.readFileSync(path.join(directory,'observation.json')));
 const file=path.join(directory,observation.captureMimeType==='image/png'?'input.png':'input.jpg'),bytes=fs.readFileSync(file);
 if(hash(bytes)!==observation.captureSHA256)throw Error('capture_changed');return {id,observation,file,bytes};
}
export function lookupCapture(store,sha256,modelExists,{excluded=()=>false}={}){
 if(!/^[a-f0-9]{64}$/.test(sha256||''))throw Error('invalid_capture_hash');
 const root=path.join(store,'_captures');if(!fs.existsSync(root))return null;
 const matches=[];
 for(const entry of fs.readdirSync(root)){
  if(!idPattern.test(entry)||excluded(entry))continue;
  try{const c=readCapture(store,entry),o=c.observation;
   if(o.captureSHA256===sha256&&o.status==='identified'&&o.identityGate?.allowed&&o.validation?.valid)
    matches.push({...o,storage:{id:entry,stored:true},cache:{kind:'exact_capture_SHA256',originalInferenceSource:o.inferenceSource,originalStoredUTC:o.storedUTC,modelAvailable:modelExists(o.savedBoardId)},modelCalls:0,actualGenerationAttempts:0,costUSD:0});
  }catch{}
 }return matches.sort((a,b)=>String(b.storedUTC).localeCompare(String(a.storedUTC)))[0]||null;
}
export function attachCapture(directory,capture){
 if(!capture)return null;
 const {observation:o,bytes}=capture,extension=o.captureMimeType==='image/png'?'.png':'.jpg',file='photo-evidence/'+o.captureSHA256+extension;
 fs.mkdirSync(path.join(directory,'photo-evidence'),{recursive:true});fs.writeFileSync(path.join(directory,file),bytes);
 const evidence={schema:'onboarding-photo-evidence/1',sha256:o.captureSHA256,file,mimeType:o.captureMimeType,identity:o.validation?.identity,identityGate:o.identityGate,proposals:o.proposals||[],verification:o.verification||null,observation:o,authority:'user_capture_not_manufacturer_documentation',metricScale:'unknown'};
 saveJSON(path.join(directory,'photo-evidence.json'),evidence);return evidence;
}
