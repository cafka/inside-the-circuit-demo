// One geometry index for the menu and raycasting. Educational coverage is unrelated.
export function selectionIndex(components,meshes){
 const byId=new Map(),byNode=new Map(),issues=[];
 for(const component of components){
  const targets=meshes.filter(m=>component.nodeIds?.includes(m.userData.catalogNodeId)&&m.visible);
  const missing=(component.nodeIds||[]).filter(id=>!targets.some(m=>m.userData.catalogNodeId===id));
  byId.set(component.id,{component,targets,missing});
  for(const node of component.nodeIds||[]){if(byNode.has(node)){issues.push({node,reason:'ambiguous_component_binding'});byNode.set(node,null);}else byNode.set(node,component.id);}
 }
 return {byId,byNode,issues};
}

export function tapTracker({distance=7,duration=700}={}){
 const pointers=new Set();let start=null,moved=false,multiple=false;
 return {
  down(e){pointers.add(e.pointerId);if(pointers.size===1){start={x:e.clientX,y:e.clientY,at:e.timeStamp,id:e.pointerId};moved=e.button!==0;multiple=false;}else multiple=true;},
  move(e){if(start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)>distance)moved=true;},
  up(e){pointers.delete(e.pointerId);const tap=!!start&&!pointers.size&&!moved&&!multiple&&e.pointerId===start.id&&e.timeStamp-start.at<=duration;if(!pointers.size)start=null;return tap;},
  cancel(){pointers.clear();start=null;multiple=false;}
 };
}

// Compatibility hook: selection is drawn only by the depth-tested outline.
// Do not clone, tint, replace, dispose or illuminate the selected materials.
export function illuminateSelection(meshes){return {count:0,restore(){}};}
