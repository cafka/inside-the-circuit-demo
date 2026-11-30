// Presentation contract: a CAD/electrical association is not an educational card.
// Unknown education states remain technical references until explicitly reviewed.
const comparable=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function technicalDescriptionOnly(owner,supplement=owner.educationalSupplement){
 if(!supplement||!comparable(owner.description))return false;
 const technical=owner.educationStatus==='technical_record_function_pending'||owner.sources?.some(s=>['publisher_ecad_record','publisher_ecad_registered_geometry'].includes(s.status));
 if(!technical)return false;
 const original=comparable(owner.description),rows=[supplement,...Object.values(supplement.translations||{})],descriptions=rows.map(r=>comparable(r.description)).filter(Boolean);
 const explanations=rows.flatMap(r=>['detail','characteristics','example','relationships'].map(f=>comparable(r[f]))).filter(Boolean);
 return descriptions.length>0&&descriptions.every(text=>text===original)&&explanations.every(text=>text===original);
}
export function componentAvailability(component,{profileCard=false,manual=false}={}){
 if(component.educationalSupplement&&!manual&&!profileCard){if(technicalDescriptionOnly(component))return {kind:'technical',review:null,reason:'electrical_description_only'};return componentAvailability(component.educationalSupplement);}
 const text=String(component.description||'').trim()||Object.values(component.translations||{}).some(v=>v.description?.trim());
 const state=component.educationStatus;
 const explicitlyPending=state==='technical_record_function_pending';
 const educational=(!!text||profileCard)&&!explicitlyPending&&(profileCard||manual||state==='documented_function_bilingual'||state==='ai_source_grounded_pending_review');
 const proposed=educational&&(state==='ai_source_grounded_pending_review'||manual||component.status==='provisional');
 const reference=!!text||!!component.sources?.length||!!component.facts?.length;
 return {kind:educational?'educational':reference?'technical':'none',review:educational?(proposed?'pending':'documented'):null};
}
