import test from 'node:test';
import assert from 'node:assert/strict';
import {resolvePhotoIdentity} from '../experiments/board-library/photo-onboarding.mjs';
import {identityResearchName} from '../experiments/board-library/identity-research.mjs';

test('new photo documentary handoff uses the same identity query as the server',async()=>{
 for(const identity of [
  {manufacturer:'Example',model:'Example Board 7',hardwareRevision:null},
  {manufacturer:'Example',model:'Board 7',hardwareRevision:'Rev B'},
 ]){
  let submitted;
  const result=await resolvePhotoIdentity({status:'identified',validation:{identity}}, {
   identify:async()=>({status:'unknown',candidates:[]}),open:()=>assert.fail('No saved model'),
   prepareNew:async name=>{submitted=name;},
  });
  assert.equal(submitted,identityResearchName(identity));assert.equal(result.name,submitted);
 }
});
