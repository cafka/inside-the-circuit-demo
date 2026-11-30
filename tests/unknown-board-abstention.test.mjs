import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIdentity,SCHEMA_VERSION} from '../src/identity/schema.mjs';
import {resolvePhotoIdentity} from '../experiments/board-library/photo-onboarding.mjs';

const observed=()=>({schemaVersion:SCHEMA_VERSION,status:'unknown',manufacturer:null,model:null,hardwareRevision:null,boardId:null,family:'perfboard',visualEvidence:['Perforated substrate and hand-wired parts; no product markings.'],alternatives:[],limitations:['No readable manufacturer or model markings.']});
test('unknown board may retain an observed generic family without becoming a product',async()=>{
 const validation=parseIdentity(JSON.stringify(observed()));assert.equal(validation.valid,true);
 let calls=0;const fail=()=>{calls++;throw Error('must not identify or prepare a product');};
 const result=await resolvePhotoIdentity({status:'unknown',validation},{identify:fail,open:fail,prepareKnown:fail,prepareNew:fail});
 assert.equal(result.status,'needs_evidence');assert.equal(calls,0);assert.equal(validation.identity.model,null);
 assert.equal(validation.identity.family,'perfboard');
});
test('unknown retains no commercial identity and descriptive family needs visual support',()=>{
 for(const field of ['manufacturer','model','hardwareRevision','boardId'])assert.equal(parseIdentity(JSON.stringify({...observed(),[field]:'unsupported'})).valid,false);
 assert.equal(parseIdentity(JSON.stringify({...observed(),visualEvidence:[]})).valid,false);
});
