// Shared key recovered from technical-education.mjs (7704972).
// It groups explanations, never physical instances or their geometry.
const normal=s=>String(s||'').normalize('NFKC').replace(/\s+/g,' ').trim();
export const educationGroupKey=c=>JSON.stringify([normal(c.manufacturer),normal(c.partNumber||c.value),normal(c.description),normal(c.footprint)]);

// Presentation groups may share a title while keeping different explanations.
// Members, IDs and bindings are never merged or replaced.
export function componentTitleGroups(components,heading){
 const groups=new Map();
 for(const component of components){
  const title=normal(heading(component)||component.label||component.id),key=title.toLocaleLowerCase();
  if(!groups.has(key))groups.set(key,{key,title,instances:[]});
  groups.get(key).instances.push(component);
 }
 return [...groups.values()];
}
