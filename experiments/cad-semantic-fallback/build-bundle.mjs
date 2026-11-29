import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import policy from './policy.json' with {type:'json'};import {prompt} from './contract.mjs';
export const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
export function buildBundle(directory,{persist=true}={}){
 const start=performance.now(),read=n=>JSON.parse(fs.readFileSync(path.join(directory,n),'utf8'));
 const cad=read('candidates.json'),render=read('render.json'),docs=read('documents.json');let chars=0,omitted=0;
 const documents=docs.documents.map(d=>({...d,lines:d.lines.filter(l=>{if(chars+l.text.length>policy.maximumDocumentChars){omitted++;return false;}chars+=l.text.length;return true;})}));
 const inventory={units:cad.units,axes:cad.axes,support:cad.support,boundsMm:cad.boundsMm,cadSHA256:cad.inputSHA256,
 candidates:cad.candidates.map(c=>({id:c.id,boundsMm:c.boundsMm,centerMm:c.centerMm,side:c.side,footprintRatio:c.footprintRatio,visibleIn:render.views.filter(v=>v.objects.some(o=>o.id===c.id)).map(v=>({view:v.side,...v.objects.find(o=>o.id===c.id)}))}))};
 const reference=fs.existsSync(path.join(directory,'reference.jpg'))?'reference.jpg':'reference.png';
 const images=[reference,'front-labelled.png','back-labelled.png','oblique-labelled.png'];
 const request={schema:'cad-semantic-request/1',prompt,inventory,documents,documentLinesOmitted:omitted,images:images.map((name,i)=>({name,mimeType:name.endsWith('.jpg')?'image/jpeg':'image/png',role:['official_reference','CAD_front','CAD_back','CAD_oblique'][i],sha256:sha(fs.readFileSync(path.join(directory,name)))})),historicalAnswersRead:false,elapsedMs:performance.now()-start};
 if(persist)fs.writeFileSync(path.join(directory,'request.json'),JSON.stringify(request,null,2));return request;
}
if(process.argv[1]?.endsWith('build-bundle.mjs')){const r=buildBundle(path.resolve(process.argv[2]));console.log(JSON.stringify({candidates:r.inventory.candidates.length,images:r.images.length,documentLines:r.documents.reduce((n,d)=>n+d.lines.length,0),omitted:r.documentLinesOmitted,elapsedMs:r.elapsedMs}));}
