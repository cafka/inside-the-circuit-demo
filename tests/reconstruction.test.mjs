import {validateReconstruction} from '../experiments/board-library/reconstruct-photo.mjs';
import {resourceRole} from '../experiments/board-library/discovery.mjs';
import {auditHeights} from '../experiments/board-library/reconstruction-height-evidence.mjs';
import assert from 'node:assert/strict';import test from 'node:test';
const sources=[{id:'s',mimeType:'image/png'}];
const sample=()=>({referenceImageId:'s',board:{corners:[[0,0],[1000,0],[1000,1000],[0,1000]],outline:[[0,0],[1000,0],[1000,1000],[0,1000]],widthMm:40,depthMm:20,dimensionsEvidence:{sourceId:'s',basis:'documented',quote:'40 x 20 mm'},thicknessMm:null,thicknessEvidence:{basis:'unknown'},colourSamplePoint:[500,500],holes:[]},objects:[],contacts:[]});
test('a source explicitly labelled a technical drawing is dimensional evidence, never a photograph texture',()=>{
 const drawing={id:'s',mimeType:'image/png',caption:'Dimensional drawing',referenceEligible:false};
 assert.ok(validateReconstruction(sample(),[drawing]).errors.includes('reference_is_technical_illustration'));
 assert.ok(validateReconstruction({...sample(),referenceImageId:'photo'},[drawing,{id:'photo',mimeType:'image/png',referenceEligible:true}]).valid);
});
test('unknown heights remain acceptable; invented scale and unsupported heights rejected',()=>{const a=sample();assert.ok(validateReconstruction(a,sources).valid);a.board.dimensionsEvidence.sourceId='invented';assert.equal(validateReconstruction(a,sources).valid,false);a.board.dimensionsEvidence.sourceId='s';a.board.thicknessMm=1.6;assert.equal(validateReconstruction(a,sources).valid,false);});
test('out of image coordinates rejected',()=>{const a=sample();a.board.corners[0]=[-5,0];assert.equal(validateReconstruction(a,sources).valid,false);});
test('photo suffix does not imply another hardware variant; CAD variant protection stays',()=>{const id={model:'Test Board',manufacturer:'Maker'};assert.equal(resourceRole({url:'https://example.org/test-board-2_ab123.jpg',kind:'image'},id),'linked_document');assert.equal(resourceRole({url:'https://example.org/test-board-pro.step',kind:'step'},id),'related_variant');});
test('a model cannot certify its own typical height; original response is preserved',()=>{const a=sample();a.board.thicknessMm=1.6;a.board.thicknessRangeMm=[1.5,1.7];a.board.thicknessEvidence={sourceId:'s',basis:'image_estimate',reason:'standard thickness',measurement:{independentlyChecked:true}};const r=auditHeights(a);assert.equal(r.observations.board.thicknessMm,null);assert.equal(r.audit[0].proposedValue,1.6);assert.equal(a.board.thicknessMm,1.6);});
test('degenerate object polygon is rejected regardless of its semantic name',()=>{const a=sample();a.objects=[{id:'arbitrary-region',polygon:[[12,14],[12,14],[12,14],[12,14]],heightMm:null,heightRangeMm:null,sourceIds:['s'],translations:{es:{label:'Región',description:'Desconocida'},en:{label:'Region',description:'Unknown'}}}];assert.ok(validateReconstruction(a,sources).errors.includes('degenerate_object:arbitrary-region'));});
