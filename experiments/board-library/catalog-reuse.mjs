const normal=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function compatibleSavedIdentity(identity,candidate){
 if(!candidate.saved||candidate.modelAvailable!==true||normal(identity.model)!==normal(candidate.model))return false;
 if(identity.manufacturer&&normal(identity.manufacturer)!==normal(candidate.manufacturer))return false;
 const wanted=identity.hardwareRevision||identity.revision,known=candidate.hardwareRevision||candidate.revision;
 // An observed revision is not silently equated with an unversioned model.
 return !wanted||!!known&&normal(wanted)===normal(known);
}
