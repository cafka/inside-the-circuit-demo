import {hash} from './glb.mjs';
// Recovery belongs to the current saved record/workspace, never a photo/name cache.
const ownerHash=c=>hash(JSON.stringify({id:c.id,label:c.label,description:c.description,partNumber:c.partNumber,value:c.value,nodeIds:c.nodeIds,nodeIndices:c.nodeIndices,sources:c.sources,bindingEvidence:c.bindingEvidence}));
export const educationReceipt=c=>({schema:'accepted-educational-owner/1',componentId:c.id,ownerSHA256:ownerHash(c),supplement:c.educationalSupplement});
export function restoreEducationReceipt(c,receipt){
 if(c.educationalSupplement||receipt?.schema!=='accepted-educational-owner/1'||receipt.componentId!==c.id||receipt.ownerSHA256!==ownerHash(c)||receipt.supplement?.id!==c.id)return false;
 if(!receipt.supplement.translations?.en?.description||!receipt.supplement.translations?.es?.description)return false;
 c.educationalSupplement=structuredClone(receipt.supplement);return true;
}
