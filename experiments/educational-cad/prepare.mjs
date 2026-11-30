// Prepare neutral paired visual evidence from observed boxes and native renders.
// The caller supplies sources; no board/document registry or semantic answer table.
import fs from 'node:fs';import path from 'node:path';import sharp from 'sharp';import crypto from 'node:crypto';
import {prompt} from './contract.mjs';import policy from './policy.json' with {type:'json'};
const read=f=>JSON.parse(fs.readFileSync(f,'utf8')),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function crop(file,b,margin=.25){const s=sharp(file),m=await s.metadata();const [y,x,Y,X]=b;const dx=(X-x)*margin,dy=(Y-y)*margin,left=Math.max(0,Math.floor(x-dx)),top=Math.max(0,Math.floor(y-dy)),right=Math.min(m.width,Math.ceil(X+dx)),bottom=Math.min(m.height,Math.ceil(Y+dy));if(right<=left||bottom<=top)throw Error('empty_evidence_crop');return s.extract({left,top,width:right-left,height:bottom-top}).resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).png().toBuffer();}
export async function prepare(manifest,directory,{documentContext}={}){fs.mkdirSync(directory,{recursive:true});const jobs=[],cases=[];
 for(const [index,input] of manifest.entries()){
  const id='case-'+index,d=path.resolve(input.directory),out=path.join(directory,id);fs.mkdirSync(out,{recursive:true});const request=read(path.join(d,'request.json')),render=read(path.join(d,'render.json')),geometry=read(input.geometry),call=read(input.proposal),lookup=new Map(call.parsed.items.map(i=>[i.candidateId,i]));
  fs.copyFileSync(path.join(d,request.images[0].name),path.join(out,request.images[0].name));const imageMeta=await sharp(path.join(d,request.images[0].name)).metadata();const panels=[],mapping=[];
  for(const row of geometry.associations.filter(r=>r.geometryVerified)){
   const rid='E'+String(panels.length+1).padStart(3,'0'),item=lookup.get(row.id),photo=await crop(path.join(d,request.images[0].name),item.photoBox.map((v,i)=>v*(i%2?imageMeta.width:imageMeta.height)/1000));
   const face=render.views.find(v=>v.side===row.registrationView),oblique=render.views.find(v=>v.side==='oblique');const cadViews=[face,oblique].filter(v=>v?.objects.some(o=>o.id===row.id));const imgs=[photo];
   for(const view of cadViews){const obj=view.objects.find(o=>o.id===row.id);imgs.push(await crop(path.join(d,view.side+'-labelled.png'),obj.box));}
   const width=500*imgs.length,base=sharp({create:{width,height:530,channels:3,background:'#e5e9ee'}});const layers=[];
   for(let i=0;i<imgs.length;i++){const m=await sharp(imgs[i]).metadata();layers.push({input:imgs[i],left:i*500+Math.floor((500-m.width)/2),top:40});}
   const label=Buffer.from('<svg width="'+width+'" height="36"><style>text{font:18px sans-serif;fill:#152433}</style>'+imgs.map((_,i)=>'<text x="'+(i*500+12)+'" y="25">'+rid+' · '+(i===0?'PHOTO':i===1?'CAD FACE':'CAD OBLIQUE')+'</text>').join('')+'</svg>');layers.push({input:label,left:0,top:0});const name=rid+'.png',bytes=await base.composite(layers).png().toBuffer();fs.writeFileSync(path.join(out,name),bytes);panels.push({name,mimeType:'image/png',role:'Paired neutral region '+rid,sha256:sha(bytes)});mapping.push({regionId:rid,candidateId:row.id,sourceBox:item.photoBox,side:row.registrationView});
  }
  fs.writeFileSync(path.join(out,'mapping.json'),JSON.stringify(mapping,null,2));
  const docs=request.documents.map(x=>({url:x.url,sha256:x.sha256,text:x.lines.map(l=>l.id+' '+l.text).join('\n')}));
  for(let at=0;at<panels.length;at+=policy.targetObjectsPerResponse){const subset=panels.slice(at,at+policy.targetObjectsPerResponse),targetIds=mapping.slice(at,at+subset.length).map(m=>m.regionId);const selection=documentContext?.(targetIds,mapping,lookup);jobs.push({id:id+'-education-'+at,board:id,type:'education',targetIds,request:{prompt,inventory:null,documents:selection?.documents||docs,contextPrepared:!!selection,contextAudit:selection?.audit,images:[request.images[0],...subset],targetIds}});}
  cases.push({...input,id,geometry:path.resolve(input.geometry),proposal:path.resolve(input.proposal),directory:d,panels:panels.length});
 }
 fs.writeFileSync(path.join(directory,'jobs.json'),JSON.stringify(jobs,null,2));fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(cases,null,2));return {jobs:jobs.length,cases:cases.map(c=>({id:c.id,panels:c.panels}))};
}
if(process.argv[1]?.endsWith('prepare.mjs'))console.log(JSON.stringify(await prepare(read(process.argv[2]),path.resolve(process.argv[3]))));
