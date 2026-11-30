import fs from 'node:fs';import path from 'node:path';
import sharp from 'sharp';
import {recoverDocumentedScale} from './documented-board-scale.mjs';
import {DIR,saveJSON} from './catalog.mjs';
import {hash} from './glb.mjs';
import {subprocess} from './pipeline.mjs';

export async function prepareDocumentedScale(data,sources,directory,work){
 const recovered=recoverDocumentedScale(data,sources,null);
 if(recovered.audit.status==='preserved'||recovered.audit.dimensions?.status!=='documented')return recovered;
 saveJSON(path.join(work,'documented-dimensions.json'),recovered.audit.dimensions);
 const source=sources.find(s=>s.id===data.referenceImageId&&s.mimeType?.startsWith('image/')&&s.referenceEligible!==false);
 if(!source)return recovered;
 const image=path.resolve(directory,source.file);
 if(!image.startsWith(path.resolve(directory)+path.sep)||hash(fs.readFileSync(image))!==source.decodedSHA256)throw Error('scale_reference_image_mismatch');
 // Preserve the prior accepted near-orthographic axis route and its tolerances.
 // Pixel recovery complements it only when that proposed frame was insufficient.
 const existing=recoverDocumentedScale(data,sources,await sharp(fs.readFileSync(image)).metadata());
 if(existing.audit.status==='recovered')return existing;
 // Do not replace irregular, genuinely observed outlines with rectangles.
 if(JSON.stringify(data.board?.outline)!==JSON.stringify(data.board?.corners)){
  recovered.audit.reason='nonrectangular_outline_requires_existing_registration';return recovered;
 }
 const input=path.join(work,'documented-scale-input.json'),output=path.join(work,'documented-scale-geometry.json');
 saveJSON(input,{image,sourceSHA256:source.decodedSHA256,dimensions:recovered.audit.dimensions.measurement});
 try{await subprocess('python',[path.join(DIR,'documented_scale_geometry.py'),input,output]);}
 catch(error){recovered.audit.reason='local_scale_geometry_unavailable';recovered.audit.geometry={status:'pending',reason:error.message};return recovered;}
 const geometry=JSON.parse(fs.readFileSync(output));
 if(geometry.status==='supported'&&geometry.sourceSHA256!==source.decodedSHA256)throw Error('scale_geometry_source_mismatch');
 return recoverDocumentedScale(data,sources,null,{geometry});
}
