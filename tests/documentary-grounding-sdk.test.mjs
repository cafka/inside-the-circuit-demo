import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase/app';
import {getAI,getGenerativeModel,GoogleAIBackend,InferenceMode} from 'firebase/ai';

test('installed Firebase SDK serializes Search tools and retains returned grounding metadata',async()=>{
 const original=globalThis.fetch,requests=[];
 const metadata={webSearchQueries:['controlled query'],groundingChunks:[{web:{uri:'https://example.com/technical',title:'Technical portal'}}],searchEntryPoint:{renderedContent:'<div>Search suggestions</div>'}};
 globalThis.fetch=async(url,init)=>{
  requests.push({url:String(url),body:JSON.parse(init.body)});
  return new Response(JSON.stringify({candidates:[{content:{role:'model',parts:[{text:'{"status":"uncertain"}'}]},groundingMetadata:metadata}],modelVersion:'controlled-model'}),{status:200,headers:{'Content-Type':'application/json'}});
 };
 const app=initializeApp({apiKey:'controlled-not-a-credential',projectId:'controlled-project',appId:'controlled-app'},'grounding-sdk-controlled');
 try{
  const ai=getAI(app,{backend:new GoogleAIBackend()});
  const model=getGenerativeModel(ai,{mode:InferenceMode.ONLY_IN_CLOUD,inCloudParams:{model:'gemini-3.5-flash-lite',tools:[{googleSearch:{}}],generationConfig:{maxOutputTokens:1024}}});
  const result=await model.generateContent('Controlled request, intercepted locally');
  assert.equal(requests.length,1);assert.deepEqual(requests[0].body.tools,[{googleSearch:{}}]);
  assert.equal(requests[0].body.generationConfig.responseSchema,undefined);
  assert.deepEqual(result.response.candidates[0].groundingMetadata,metadata);
  assert.equal(result.response.inferenceSource,'in_cloud');
 }finally{await deleteApp(app);globalThis.fetch=original;}
});
