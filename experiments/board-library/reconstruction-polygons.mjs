import fs from 'node:fs';
import path from 'node:path';
import {DIR,saveJSON} from './catalog.mjs';
import {subprocess} from './pipeline.mjs';
import {hash} from './glb.mjs';

export async function prepareReconstructionPolygons(data,sources,directory,work,stem){
 const source=sources.find(s=>s.id===data?.referenceImageId&&s.mimeType?.startsWith('image/'));
 if(!source)return data; // The existing contract reports the missing reference.
 const image=path.resolve(directory,source.file);
 if(!image.startsWith(path.resolve(directory)+path.sep)||hash(fs.readFileSync(image))!==source.decodedSHA256)throw Error('polygon_reference_image_mismatch');
 const request=path.join(work,stem+'-polygon-input.json'),out=path.join(work,stem+'-polygons.json');
 saveJSON(request,{observations:data,image});
 await subprocess('python',[path.join(DIR,'photo_polygons.py'),request,out]);
 const normalized=JSON.parse(fs.readFileSync(out));
 if(normalized.sourceSHA256!==source.decodedSHA256)throw Error('polygon_normalization_source_changed');
 return normalized.observations;
}
