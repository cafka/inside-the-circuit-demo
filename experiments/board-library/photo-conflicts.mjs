import {validVisiblePolygon} from './photo-shape.mjs';
const normal=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const families={connector:/connector|port|socket|header|usb|ethernet|hdmi|jack/,switch:/switch|button/,oscillator:/crystal|oscillator|resonator/,capacitor:/capacitor/,resistor:/resistor/,ic:/processor|controller|memory|chip|integrated|regulator/};
const family=p=>Object.entries(families).find(([,r])=>r.test(normal(p.name)))?.[0]||null;
const area=poly=>Math.abs(poly.reduce((n,a,i)=>{const b=poly[(i+1)%poly.length];return n+a[0]*b[1]-a[1]*b[0];},0))/2;
const rectangle=b=>[[b[1],b[0]],[b[3],b[0]],[b[3],b[2]],[b[1],b[2]]];
const hull=points=>{const pts=[...new Map(points.map(p=>[p.join(','),p])).values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);const half=ps=>{const out=[];for(const p of ps){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=0)out.pop();out.push(p);}return out;};return [...half(pts).slice(0,-1),...half([...pts].reverse()).slice(0,-1)];};
export function recoverProposalShape(proposal){
 const p={...proposal},trace=[];let points=Array.isArray(p.visiblePolygon)?p.visiblePolygon.map(v=>Array.isArray(v)?v:[v?.x,v?.y]):p.visiblePolygon?[]:null;
 if(points&&!validVisiblePolygon(points,p.box)){
  const finite=points.length>=3&&points.length<=12&&points.every(v=>v.length===2&&v.every(Number.isFinite));const recovered=finite?hull(points):null;
  if(recovered&&validVisiblePolygon(recovered,p.box)){points=recovered;trace.push({id:p.id,reason:'cyclic_convex_order_recovered_from_same_vertices'});}else{points=null;trace.push({id:p.id,reason:'invalid_polygon_valid_box_provisional',rawPolygon:p.visiblePolygon});}
 }
 p.visiblePolygon=points||null;return {proposal:p,trace};
}
function intersect(poly,clip){
 let out=poly;const winding=Math.sign(clip.reduce((n,a,i)=>{const b=clip[(i+1)%clip.length];return n+a[0]*b[1]-a[1]*b[0];},0));
 for(let j=0;j<clip.length&&out.length;j++){const a=clip[j],b=clip[(j+1)%clip.length],dist=p=>winding*((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])),next=[];for(let i=0;i<out.length;i++){const p=out[i],q=out[(i+1)%out.length],dp=dist(p),dq=dist(q);if(dp>=0)next.push(p);if((dp>=0)!==(dq>=0)){const t=dp/(dp-dq);next.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);}}out=next;}return out;
}
export function proposalOverlap(a,b){
 const pa=a.visiblePolygon||rectangle(a.box),pb=b.visiblePolygon||rectangle(b.box),aa=area(pa),ab=area(pb),intersection=area(intersect(pa,pb)),center=p=>[(p.box[1]+p.box[3])/2,(p.box[0]+p.box[2])/2],ca=center(a),cb=center(b),distance=Math.hypot(ca[0]-cb[0],ca[1]-cb[1]),fa=family(a),fb=family(b);
 return {iou:intersection/Math.max(1,aa+ab-intersection),intersectionOverSmaller:intersection/Math.max(1,Math.min(aa,ab)),areaRatio:Math.min(aa,ab)/Math.max(1,aa,ab),centerDistance:distance,relativeCenterDistance:distance/Math.max(1,Math.sqrt(Math.min(aa,ab))),familyCompatible:!!fa&&fa===fb||normal(a.name)===normal(b.name),families:[fa,fb],markingConflict:!!a.marking&&!!b.marking&&normal(a.marking)!==normal(b.marking)};
}
export function resolvePhotoConflicts(proposals){
 const trace=[],candidates=proposals.map(p=>{const r=recoverProposalShape(p);trace.push(...r.trace);return r.proposal;}),cells=new Map(),active=new Map();
 const keys=p=>{const out=[];for(let y=Math.floor(p.box[0]/100);y<=Math.floor(p.box[2]/100);y++)for(let x=Math.floor(p.box[1]/100);x<=Math.floor(p.box[3]/100);x++)out.push(x+','+y);return out;};
 const score=p=>(p.status==='proposed'?4:0)+(p.marking?2:0)+(p.visiblePolygon?1:0)+(p.cropTruncated?-3:0)+(p.evidence?.length?1:0);
 for(const p of candidates.sort((a,b)=>score(b)-score(a)||String(a.id).localeCompare(String(b.id)))){
  const neighbours=new Set(keys(p).flatMap(k=>cells.get(k)||[]));let duplicate=null;
  for(const id of neighbours){const q=active.get(id);if(!q)continue;const m=proposalOverlap(p,q);if(m.iou<=0)continue;
   // Not one family-wide IoU cutoff: require compatible semantics, near centres,
   // comparable extents or documented crop truncation, and no conflicting marking.
   const same=m.familyCompatible&&!m.markingConflict&&m.relativeCenterDistance<.35&&(m.iou>=.65||m.intersectionOverSmaller>=.9&&(m.areaRatio>=.7||p.cropTruncated||q.cropTruncated));
   trace.push({id:p.id,other:q.id,...m,decision:same?'duplicate_keep_better_supported':'retain_distinct_or_ambiguous_for_pixel_verification',context:{neighbourCount:neighbours.size,cropTruncated:!!p.cropTruncated,otherTruncated:!!q.cropTruncated}});
   if(same){duplicate=q;break;}
  }
  if(duplicate){duplicate.corroboratingObservations=[...(duplicate.corroboratingObservations||[]),{id:p.id,name:p.name,marking:p.marking,evidence:p.evidence,box:p.box,regionSource:p.regionSource}];continue;}
  active.set(p.id,p);for(const k of keys(p)){if(!cells.has(k))cells.set(k,[]);cells.get(k).push(p.id);}
 }
 return {proposals:[...active.values()],trace};
}
