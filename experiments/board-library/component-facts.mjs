// Supplied educational copy is separate from identity inference and source cards.
// Only an explicit, documented class can select a fact; never guess from a label.
export function relevantFacts(component,catalogue){
 if(component?.status!=='documented'||component.bindingStatus!=='bound'||!component.educationRule||!component.educationPolicy)return [];
 if(!(component.sources||[]).some(s=>s.status==='publisher_ecad_registered_geometry'&&s.sha256))return [];
 return (catalogue.items||[]).filter(f=>f.componentType===component.educationRule);
}
