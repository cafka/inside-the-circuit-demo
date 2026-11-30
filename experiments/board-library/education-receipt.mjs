import {hash} from './glb.mjs';
import {technicalDescriptionOnly} from './component-availability.mjs';
// Recovery belongs to the current saved record/workspace, never a photo/name cache.
const ownerHash=c=>hash(JSON.stringify({id:c.id,label:c.label,description:c.description,partNumber:c.partNumber,value:c.value,nodeIds:c.nodeIds,nodeIndices:c.nodeIndices,sources:c.sources,bindingEvidence:c.bindingEvidence}));
export const educationReceipt=c=>({schema:'accepted-educational-owner/1',componentId:c.id,ownerSHA256:ownerHash(c),supplement:c.educationalSupplement});
export function installEducationalSupplement(c,supplement){
 if(technicalDescriptionOnly(c,supplement))return false;
 if(c.educationalSupplement){if(!technicalDescriptionOnly(c))return false;(c.educationalSupplementHistory??=[]).push({reason:'technical_description_replaced_by_evidenced_explanation',supplement:structuredClone(c.educationalSupplement)});}
 c.educationalSupplement=structuredClone(supplement);return true;
}
export function restoreEducationReceipt(c,receipt){
 if((c.educationalSupplement&&!technicalDescriptionOnly(c))||receipt?.schema!=='accepted-educational-owner/1'||receipt.componentId!==c.id||receipt.ownerSHA256!==ownerHash(c)||receipt.supplement?.id!==c.id)return false;
 if(!receipt.supplement.translations?.en?.description||!receipt.supplement.translations?.es?.description)return false;
 return installEducationalSupplement(c,receipt.supplement);
}
