import {bindComponents} from './glb.mjs';

// Exact, unique designators only. Never guess from colour, position or a part category.
export function bindDocumentedDesignators(inventory,documents){
 let candidates=documents.flatMap(({data,asset})=>data.components.map(c=>{
  // The normalized reader keeps electrical values separately from package
  // descriptions. Join only the unique designator from this same document;
  // a library/package name alone is not an electrical part number.
  const matches=(data.geometry?.components||[]).filter(g=>g.designator===c.SOURCEDESIGNATOR),g=matches.length===1?matches[0]:{};
  return {reference:c.SOURCEDESIGNATOR,description:c.SOURCEDESCRIPTION||g.description||g.value||null,footprint:c.PATTERN||g.footprint||null,value:g.value||null,partNumber:g.partNumber||null,manufacturer:g.manufacturer||null,datasheet:g.datasheet||null,layer:c.LAYER,source:asset.url,resourceSHA256:asset.sha256,sourceSHA256:data.sha256,member:data.member,nativeSameSource:inventory.asset?.extras?.nativeECADSourceSHA256===data.sha256};
 }));
 if(candidates.some(c=>c.nativeSameSource))candidates=candidates.filter(c=>c.nativeSameSource);
 const counts=new Map();for(const c of candidates)counts.set(c.reference,(counts.get(c.reference)||0)+1);
 const definitions=[],audit=[],unbound=[];
 for(const c of candidates){
  const electrical={value:c.value,partNumber:c.partNumber,manufacturer:c.manufacturer,footprint:c.footprint,datasheet:c.datasheet};
  const nodes=inventory.nodes.filter(n=>c.nativeSameSource?n.extras?.ecadDesignator===c.reference:n.name===c.reference);
  const reason=!c.reference||counts.get(c.reference)!==1?'duplicate_or_missing_document_designator':!c.description?'missing_document_description':(!nodes.length||!c.nativeSameSource&&nodes.length!==1)?'cad_designator_missing_or_ambiguous':null;
  audit.push({...c,matchingNodeIndices:nodes.map(n=>n.index),status:reason?'unbound':'exact_designator',reason});
  if(reason){
   if(reason==='cad_designator_missing_or_ambiguous')unbound.push({id:'document-'+c.reference.toLowerCase().replace(/[^a-z0-9]/g,'-'),label:c.reference,description:c.description,...electrical,sourceLanguage:'en',status:'documented',bindingStatus:'unbound',nodeIds:[],nodeIndices:[],geometryEvidence:null,educationStatus:'technical_source_only_not_bilingual_lesson',sources:[{url:c.source,locator:c.member+' / '+c.reference,sha256:c.resourceSHA256,status:'publisher_ecad_record'}],bindingPendingReason:reason});
   continue;
  }
  definitions.push({id:'document-'+c.reference.toLowerCase().replace(/[^a-z0-9]/g,'-'),label:c.reference,description:c.description,...electrical,sourceLanguage:'en',status:'documented',selector:c.nativeSameSource?{extrasComponentId:'ecad:'+c.reference}:{path:nodes[0].path},
   sources:[{url:c.source,locator:c.member+' / '+c.reference,sha256:c.resourceSHA256,status:c.nativeSameSource?'publisher_ecad_registered_geometry':'publisher_ecad_record'}],facts:[],geometryEvidence:c.nativeSameSource?{basis:'same_source_native_ECAD_designator_and_export',sourceSHA256:c.sourceSHA256,photoDetection:false}:null,bindingEvidence:'Unique exact CAD/ECAD designator; source file hash '+c.sourceSHA256,educationStatus:'technical_source_only_not_bilingual_lesson'});
 }
 // Overlap is rejected by the same binder used by existing boards.
 let components=[];try{components=bindComponents(inventory,definitions);}catch(error){return {components:unbound,audit,error:error.message};}
 return {components:[...components,...unbound],audit,error:null};
}
