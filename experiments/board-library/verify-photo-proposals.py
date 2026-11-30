"""Reuse the unchanged visible-region verifier; never load CAD coordinates or an oracle."""
import sys,json,time,importlib.util,hashlib,re
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'.local/discovery-python'))
import cv2
import numpy as np
from PIL import Image,ImageOps
cv2.setNumThreads(1)
spec=importlib.util.spec_from_file_location('parallax_visible_region',ROOT/'src/component-parallax/engine.py')
engine=importlib.util.module_from_spec(spec);spec.loader.exec_module(engine)
policy=json.loads((ROOT/'experiments/component-parallax/policy.json').read_text())
adapter=json.loads((ROOT/'experiments/board-library/photo-verification-policy.json').read_text())
start=time.perf_counter();request=json.loads(Path(sys.argv[1]).read_text());image=Path(request['image']);rgb=np.asarray(ImageOps.exif_transpose(Image.open(image)).convert('RGB'));h,w=rgb.shape[:2]
if w*h>16_000_000:raise ValueError('image_pixel_limit')
# Match the historical verifier's 640-pixel analysis budget, not the displayed
# capture or the image sent to Gemini. Record the reversible coordinate mapping.
analysis_scale=min(1.,adapter['maximumAnalysisLongSide']/max(w,h));aw,ah=max(1,round(w*analysis_scale)),max(1,round(h*analysis_scale))
analysis=cv2.resize(rgb,(aw,ah),interpolation=cv2.INTER_AREA) if analysis_scale<1 else rgb
sx,sy=aw/w,ah/h
rows=[]
experimental_shapes=request.get('experimentalVisibleShapeSeeds') is True
for p in request['proposals']:
 y0,x0,y1,x1=p['box'];quad=np.array([[x0*w/1000,y0*h/1000],[x1*w/1000,y0*h/1000],[x1*w/1000,y1*h/1000],[x0*w/1000,y1*h/1000]])
 use_shape=experimental_shapes and p.get('visiblePolygon') is not None
 if use_shape:
  quad=np.asarray(p['visiblePolygon'],dtype=float)*np.array([w/1000,h/1000])
 if p['status']!='proposed':region={'accepted':False,'reasons':['semantic_proposal_ambiguous']}
 else:
  region=engine.visible_region(analysis,quad*np.array([sx,sy]),policy)
  if region.get('contour'):region['contour']=(np.asarray(region['contour'])/np.array([sx,sy])).tolist()
 if region.get('accepted'):
  polygon=cv2.approxPolyDP(np.float32(region['contour']),1.0,True).reshape(-1,2)
  lo=polygon.min(0);hi=polygon.max(0)
  region['displayPolygon']=polygon.tolist();region['displayBox']=[float(lo[1]),float(lo[0]),float(hi[1]),float(hi[0])]
 rows.append({'id':p['id'],'proposalBox':p['box'],'seedSource':p.get('seedOrigin','experimental_gemini_visible_polygon') if use_shape else 'gemini_axis_aligned_box','shapeProposalUsed':use_shape,'verification':region})
# Resolve competing masks after independent pixel checks, preserving every decision.
# The spatial index prevents comparisons of disjoint regions; no CAD coordinates.
conflicts=[];cells={};proposals={p['id']:p for p in request['proposals']};masks={}
def quality(row):
 v=row['verification'];p=proposals[row['id']]
 return (v.get('boundaryEdgeSupport',0)+v.get('seedStabilityIoU',0),not p.get('cropTruncated'),bool(p.get('marking')),row['id'])
def words(s):return set(re.findall(r'[a-z0-9]+',str(s or '').lower()))
for a in sorted(rows,key=quality,reverse=True):
 va=a['verification']
 if not va.get('accepted') or not va.get('displayPolygon'):continue
 poly=np.asarray(va['displayPolygon']);lo=poly.min(0);hi=poly.max(0);cell=max(1,max(h,w)//10)
 keys=[(x,y) for x in range(int(lo[0]//cell),int(hi[0]//cell)+1) for y in range(int(lo[1]//cell),int(hi[1]//cell)+1)]
 peers={i for key in keys for i in cells.get(key,[])}
 for bi in peers:
  b=rows[bi];vb=b['verification']
  if not vb.get('accepted'):continue
  if a['id'] not in masks:masks[a['id']]=engine.polygon_mask((h,w),va['displayPolygon'])
  if b['id'] not in masks:masks[b['id']]=engine.polygon_mask((h,w),vb['displayPolygon'])
  ma,mb=masks[a['id']],masks[b['id']];inter=int(np.logical_and(ma,mb).sum());aa=int(ma.sum());ab=int(mb.sum());iou=inter/max(1,aa+ab-inter);small=inter/max(1,min(aa,ab))
  if not inter:continue
  pa,pb=proposals[a['id']],proposals[b['id']];ca=np.mean(pa['box'][::2]),np.mean(pa['box'][1::2]);cb=np.mean(pb['box'][::2]),np.mean(pb['box'][1::2]);distance=float(np.linalg.norm(np.array(ca)-cb))
  same_mark=bool(pa.get('marking')) and words(pa['marking'])==words(pb.get('marking'))
  conflicting_marks=bool(pa.get('marking') and pb.get('marking')) and not same_mark
  similar=bool(words(pa.get('name'))&words(pb.get('name')))
  duplicate=(iou>=adapter['maximumOverlappingMaskIoU'] or small>=.92 and min(aa,ab)/max(aa,ab)>=.65) and distance<max(pa['box'][2]-pa['box'][0],pb['box'][2]-pb['box'][0])*.35
  decision='independent_or_partial_overlap_preserved'
  if duplicate:
   if conflicting_marks:
    # Geometry may be shared, but neither incompatible identity is confirmed.
    va['accepted']=False;va['reasons'].append('conflicting_markings_same_visible_region');vb['identityAlternatives']=list({pa.get('marking'),pb.get('marking')});vb['semanticConflict']=True;vb['accepted']=False;vb['reasons'].append('identity_requires_disambiguation');decision='same_region_conflicting_identity_pending'
   elif similar or same_mark:
    va['accepted']=False;va['duplicateOf']=b['id'];va['reasons'].append('duplicate_observation_better_boundary_retained');vb.setdefault('corroboratingObservations',[]).append(a['id']);decision='duplicate_keep_independently_stronger_boundary'
   else:
    va['accepted']=False;va['reasons'].append('overlap_identity_alternative_pending');vb.setdefault('unresolvedAlternatives',[]).append(a['id']);decision='retain_stronger_boundary_with_unresolved_alternative'
  conflicts.append(dict(ids=[a['id'],b['id']],iou=iou,intersectionOverSmaller=small,centerDistanceNormalized=distance,markingConflict=conflicting_marks,decision=decision))
  if not va.get('accepted'):break
 if va.get('accepted'):
  for key in keys:cells.setdefault(key,[]).append(rows.index(a))
print(json.dumps({'schema':'photo-proposal-verification/1','inputSHA256':hashlib.sha256(image.read_bytes()).hexdigest(),'width':w,'height':h,'analysis':{'width':aw,'height':ah,'scaleX':sx,'scaleY':sy,'edgeToleranceInOriginalPixels':[policy['segmentation']['edgeTolerancePixels']/sx,policy['segmentation']['edgeTolerancePixels']/sy],'basis':'historical component-parallax prepared long side 640; original capture and Gemini input unchanged'},'algorithm':'src/component-parallax/engine.py:visible_region','policy':policy['version'],'semanticIdentityVerified':False,'cadCoordinatesUsed':False,'components':rows,'overlapResolution':conflicts,'totalMs':(time.perf_counter()-start)*1000},allow_nan=False))
