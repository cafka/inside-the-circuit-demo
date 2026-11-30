export function generationLimitations(record){
 const c=record.conversion||{},rows=[];
 const missing=record.cadAudit?.unresolvedMissingFaces??c.unresolvedMissingFaces??c.missingFaces;
 if(Number.isFinite(missing)&&missing>0)rows.push({key:'generation.missingFaces',count:missing});
 const components=c.componentsWithoutModel||c.missingComponentModels;
 if(components?.length)rows.push({key:'generation.missingBodies',count:components.length});
 if(c.exportLayerAudit?.count)rows.push({key:'generation.unresolvedLayers',count:c.exportLayerAudit.count});
 if(c.geometryComplete===false&&!rows.length)rows.push({key:'generation.completenessUnverified'});
 return rows;
}
