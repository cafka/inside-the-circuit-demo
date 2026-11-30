import {resolvePhotoConflicts} from './photo-conflicts.mjs';
export const photoRegionPolicy={version:'adaptive-photo-regions/1',minimumUsefulProposals:10,responseCapacity:24,maximumAxisPartitions:4,contextMargin:.12};
export function planPhotoRegions(proposals,rules=photoRegionPolicy){
 if(proposals.length>=rules.minimumUsefulProposals&&proposals.length<rules.responseCapacity&&!proposals.some(p=>p.status==='ambiguous'))return [];
 const boxes=proposals.map(p=>p.box).filter(b=>Array.isArray(b)&&b.length===4);
 const spans=boxes.map(b=>Math.max(b[2]-b[0],b[3]-b[1])).sort((a,b)=>b-a),span=spans[Math.floor(spans.length/2)]||500;
 const count=Math.min(rules.maximumAxisPartitions,Math.max(2,Math.ceil(1000/Math.max(250,span*2)))),regions=[];
 for(let y=0;y<count;y++)for(let x=0;x<count;x++){
  const margin=1000/count*rules.contextMargin,box=[Math.max(0,y*1000/count-margin),Math.max(0,x*1000/count-margin),Math.min(1000,(y+1)*1000/count+margin),Math.min(1000,(x+1)*1000/count+margin)];
  regions.push({id:'region-'+y+'-'+x,box,priority:boxes.filter(b=>b[0]<box[2]&&b[2]>box[0]&&b[1]<box[3]&&b[3]>box[1]).reduce((s,b)=>s+(b[2]-b[0])*(b[3]-b[1]),0)});
 }return regions.sort((a,b)=>b.priority-a.priority);
}
export function mapRegionProposal(p,region){
 const [y,x,bottom,right]=region.box,map=(xx,yy)=>[x+xx*(right-x)/1000,y+yy*(bottom-y)/1000],a=map(p.box[1],p.box[0]),b=map(p.box[3],p.box[2]);
 return {...p,cropTruncated:p.box.some((v,i)=>i<2?v<=1:v>=999),id:(region.id+'-'+p.id).slice(0,80),box:[a[1],a[0],b[1],b[0]],visiblePolygon:p.visiblePolygon?.map(([xx,yy])=>map(xx,yy))||null,regionSource:{id:region.id,box:region.box}};
}
export function mergePhotoProposals(existing,added){return resolvePhotoConflicts([...existing,...added]);}
