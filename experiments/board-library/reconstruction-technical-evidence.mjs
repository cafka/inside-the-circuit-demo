import fs from 'node:fs';
import path from 'node:path';
import {hash} from './glb.mjs';

// Retain usable technical measurements even when no complete 3D conversion exists.
// XY design positions are not transferred to photographs without registration.
export function reconstructionTechnicalEvidence(directory,assets){
 const result=[];
 for(const a of assets.filter(a=>a.normalizedECAD&&a.status==='downloaded'&&a.role==='requested_board')){
  try{
   const bytes=fs.readFileSync(path.join(directory,a.file));if(hash(bytes)!==a.sha256)continue;
   const data=JSON.parse(bytes).geometry;
   if(data?.units!=='mm'||data.outline?.length<3)continue;
   const points=data.outline;if(!points.every(p=>p.length===2&&p.every(Number.isFinite)))continue;
   const low=[0,1].map(i=>Math.min(...points.map(p=>p[i]))),high=[0,1].map(i=>Math.max(...points.map(p=>p[i])));
   const holes=(data.pads||[]).filter(p=>p.hole>0&&p.layer===74&&p.component==null).map(p=>({center:p.center,diameterMm:p.hole}));
   result.push({file:a.file,fileSHA256:a.sha256,sourceSHA256:data.sha256,url:a.url,units:'mm',outline:points,extentMm:high.map((n,i)=>n-low[i]),holes,thicknessMm:data.thicknessMm??null,thicknessBasis:data.thicknessBasis,frame:'source_design_not_registered_to_photo',licence:a.license});
  }catch{}
 }
 return result;
}
