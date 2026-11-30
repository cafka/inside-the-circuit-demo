import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withBrowserInference} from '../experiments/board-library/inference-context.mjs';
import {analyseReconstruction} from '../experiments/board-library/reconstruction-gemini.mjs';

test('shared inference adapter reports its actual task and closes successful or failed stages',async()=>{
 for(const succeeds of [true,false]){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'itc-stage-')),events=[],localEvents=[],requests=[];
  try{
   const run=()=>withBrowserInference({enabled:true,model:'configured',onEvent:e=>events.push(e),requestWork:async work=>{requests.push(work);return succeeds?{status:'completed',inferenceSource:'in_cloud',parsed:{},generationAttempts:1}:{status:'failed',error:'fixture_failure',generationAttempts:0};}},()=>analyseReconstruction([{text:'fixture'}],directory,{stage:'documentation_inference',onEvent:e=>localEvents.push(e)}));
   if(succeeds)await run();else await assert.rejects(run(),/fixture_failure/);
   assert.deepEqual(events.map(e=>[e.stage,e.status]),[['documentation_inference','running'],['documentation_inference',succeeds?'complete':'failed']]);
   assert.equal(requests[0].stage,'documentation_inference');assert.deepEqual(localEvents,events);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
 }
});
