// Electrical primitives are preserved for rendering/education collectively,
// never treated as thousands of independently packaged components.
export function discreteComponent(entity){
 const role=String(entity?.entityKind||entity?.geometryEvidence?.entityKind||entity?.primitiveType||'').toLowerCase();
 if(['track','trace','segment','copper','zone','via','net','artwork','substrate'].includes(role))return false;
 if(entity?.net!==undefined&&entity?.start&&entity?.end&&!entity?.designator)return false;
 if(entity?.notPopulated===true)return false;
 return true;
}
