import policy from './reconstruction-presentation-policy.json' with {type:'json'};

// Physical document axes are recovered BEFORE looking at any photograph.
// Sources are qualified for this product by the existing acquisition flow.
export function documentedBoardDimensions(sources){
 const candidates=[];
 for(const s of sources.filter(s=>s.sha256&&s.text&&s.authority==='qualified_product_document')){
  const re=/\b(?:measurements|dimensions|size)\s*:\s*(\d+(?:\.\d+)?)\s*mm\s*[x×]\s*(\d+(?:\.\d+)?)\s*mm(?:\s*[x×]\s*(\d+(?:\.\d+)?)\s*mm)?\s*\(L\s*[x×]\s*W(?:\s*[x×]\s*(H))?\)/gi;
  for(const m of s.text.matchAll(re)){
   if(!!m[3]!==!!m[4])continue;
   const lengthMm=+m[1],widthMm=+m[2],assemblyHeightMm=m[3]?+m[3]:null;
   if(![lengthMm,widthMm].every(n=>n>0&&n<1000)||assemblyHeightMm!==null&&!(assemblyHeightMm>0&&assemblyHeightMm<200))continue;
   // A mounting inset supplies a held-out geometric check, not invented holes.
   const following=s.text.slice(m.index+m[0].length,m.index+m[0].length+180);
   const holes=/^\s*\.?\s*(?:the\s+)?mounting holes.*?\b(\d+(?:\.\d+)?)\s*mm\s+in from each edge\b/i.exec(following);
   const holeInsetMm=holes?+holes[1]:null;
   candidates.push({lengthMm,widthMm,assemblyHeightMm,sourceId:s.id,sourceSHA256:s.sha256,sourceURL:s.url,quote:m[0],
    ...(holeInsetMm>0&&holeInsetMm<Math.min(lengthMm,widthMm)/2?{mountingInset:{valueMm:holeInsetMm,sourceId:s.id,sourceSHA256:s.sha256,quote:holes[0].trim()}}:{})});
  }
 }
 const sizes=new Set(candidates.map(c=>JSON.stringify([c.lengthMm,c.widthMm].sort((a,b)=>a-b)))),heights=new Set(candidates.map(c=>c.assemblyHeightMm).filter(n=>n!==null));
 if(!candidates.length)return {status:'pending',reason:'no_qualified_explicit_dimensions',candidates};
 if(sizes.size!==1||heights.size>1)return {status:'pending',reason:'conflicting_documented_dimensions',candidates};
 const insets=new Set(candidates.filter(c=>c.mountingInset).map(c=>c.mountingInset.valueMm));
 const measurement={...(candidates.find(c=>c.assemblyHeightMm!==null)||candidates[0])};
 if(insets.size===1)measurement.mountingInset=candidates.find(c=>c.mountingInset).mountingInset;
 else delete measurement.mountingInset;
 return {status:'documented',measurement,candidates,orientation:'not_determined_from_text',heightNotAppliedToSubstrate:true};
}

export function recoverDocumentedScale(data,sources,imageSize,{geometry=null}={}){
 if(data.board?.widthMm>0&&data.board?.depthMm>0)return {observations:data,audit:{status:'preserved'}};
 const dimensions=documentedBoardDimensions(sources),audit={status:'pending',reason:dimensions.reason||'photo_axes_not_verified',dimensions,candidates:[]};
 if(dimensions.status!=='documented')return {observations:data,audit};
 const out=structuredClone(data);out.board??={};out.board.documentedDimensions=dimensions;
 const b=out.board,document=dimensions.measurement;
 if(geometry){
  audit.geometry=geometry;
  if(geometry.status!=='supported'){audit.reason=geometry.reason;return {observations:out,audit};}
  // A pixel fit may only order the already established document axes.
  if(![[document.lengthMm,document.widthMm],[document.widthMm,document.lengthMm]].some(d=>d[0]===geometry.widthMm&&d[1]===geometry.depthMm)){
   audit.reason='geometric_dimensions_not_in_document';return {observations:out,audit};
  }
  b.originalCorners=b.corners;b.originalOutline=b.outline;
  b.corners=geometry.corners;b.outline=geometry.outline;
  audit.candidates=[{widthMm:geometry.widthMm,depthMm:geometry.depthMm}];
 }else{
  const c=b.corners;if(!Array.isArray(c)||c.length!==4||!c.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))||!imageSize?.width||!imageSize?.height)return {observations:out,audit};
  const vectors=c.map((a,i)=>[(c[(i+1)%4][0]-a[0])*imageSize.width,(c[(i+1)%4][1]-a[1])*imageSize.height]),e=vectors.map(v=>Math.hypot(...v));
  if(e.some(n=>n<=0)||Math.abs(e[0]/e[2]-1)>policy.maxBackAspectError||Math.abs(e[1]/e[3]-1)>policy.maxBackAspectError||vectors.some((v,i)=>Math.abs((v[0]*vectors[(i+1)%4][0]+v[1]*vectors[(i+1)%4][1])/(e[i]*e[(i+1)%4]))>policy.maxBackAspectError))return {observations:out,audit};
  for(const dims of [[document.lengthMm,document.widthMm],[document.widthMm,document.lengthMm]])if(Math.abs(((e[0]+e[2])/(e[1]+e[3]))/(dims[0]/dims[1])-1)<=policy.maxBackAspectError)audit.candidates.push({widthMm:dims[0],depthMm:dims[1]});
 }
 const unique=new Map(audit.candidates.map(c=>[JSON.stringify(c),c]));
 if(unique.size!==1){audit.reason='photo_axes_ambiguous_or_incompatible';return {observations:out,audit};}
 const chosen=[...unique.values()][0];Object.assign(b,chosen,{dimensionsEvidence:{basis:'documented',...document,...chosen}});
 audit.status='recovered';audit.reason=geometry?'documented_dimensions_with_independent_pixel_axes':'literal_dimensions_with_reference_edge_orientation';audit.heightNotAppliedToSubstrate=true;
 return {observations:out,audit};
}
