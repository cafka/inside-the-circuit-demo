"""Local photo axes for documented dimensions; no inference or backside changes.

Reuses the uniform-background occupancy and independent circular-region checks
from prepare-reconstruction-back.py, and source-pixel winding from photo_polygons.
Only clean near-normal product photos with independently documented mounting
insets can repair an unsupported proposed rectangle. Other views abstain.
"""
import sys,json,hashlib,os
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'.local/discovery-python'))
import cv2
import numpy as np
from PIL import Image
from photo_polygons import ordered_polygon

def local_path(value):
 p=str(Path(value).resolve())
 return Path('\\\\?\\'+p if os.name=='nt' and not p.startswith('\\\\?\\') else p)

def resolve(request):
 p=json.loads(Path(__file__).with_name('reconstruction-presentation-policy.json').read_text())
 file=local_path(request['image']);raw=file.read_bytes()
 if hashlib.sha256(raw).hexdigest()!=request['sourceSHA256']:raise ValueError('scale_photo_hash_mismatch')
 image=np.array(Image.open(file).convert('RGB'));h,w=image.shape[:2]
 audit={'status':'pending','reason':'photo_axes_not_supported','sourceSHA256':request['sourceSHA256'],'imageSize':[w,h],
  'policy':'documented-photo-axes/1','maxAspectError':p['maxBackAspectError'],'maxHoleErrorMm':p['maxHoleRegistrationErrorMm'],
  'candidates':[],'scope':'near-normal foreground plus held-out documented mounting inset; not camera calibration'}
 corners=np.concatenate([image[:15,:15].reshape(-1,3),image[:15,-15:].reshape(-1,3),image[-15:,:15].reshape(-1,3),image[-15:,-15:].reshape(-1,3)])
 bg=np.median(corners,axis=0)
 if np.max(np.linalg.norm(np.median(corners.reshape(4,-1,3),axis=1)-bg,axis=1))>p['backgroundDistance']:
  audit['reason']='nonuniform_background';return audit
 mask=(np.linalg.norm(image.astype(float)-bg,axis=2)>p['backgroundDistance']).astype(np.uint8)
 n,labels,stats,_=cv2.connectedComponentsWithStats(mask)
 if n<2:audit['reason']='foreground_missing';return audit
 main=(labels==1+np.argmax(stats[1:,cv2.CC_STAT_AREA])).astype(np.uint8)
 rect=cv2.minAreaRect(cv2.findNonZero(main));angle=(rect[2]+45)%90-45
 rotation=cv2.getRotationMatrix2D(rect[0],angle,1);inverse=cv2.invertAffineTransform(rotation)
 a=cv2.warpAffine(image,rotation,(w,h),borderValue=tuple(map(float,bg)))
 mask=(np.linalg.norm(a.astype(float)-bg,axis=2)>p['backgroundDistance']).astype(np.uint8)
 n,labels,stats,_=cv2.connectedComponentsWithStats(mask);main=labels==1+np.argmax(stats[1:,cv2.CC_STAT_AREA])
 light=(np.linalg.norm(a.astype(float)-bg,axis=2)<50).astype(np.uint8)
 n,labels,stats,centres=cv2.connectedComponentsWithStats(light);circles=[]
 for i in range(1,n):
  x,y,bw,bh,area=stats[i]
  if .65<bw/max(1,bh)<1.5 and .0004*w*h<area<.01*w*h and area/(bw*bh)>=.55:circles.append(centres[i])
 d=request['dimensions'];inset=d.get('mountingInset',{}).get('valueMm')
 if not inset:audit['reason']='independent_documented_features_missing';return audit
 accepted=[];seen=set()
 for method,foreground in [('largest_connected_foreground',main),('all_observed_foreground',mask.astype(bool))]:
  cols=np.where(foreground.sum(0)>foreground.sum(0).max()*p['foregroundOccupancy'])[0];rows=np.where(foreground.sum(1)>foreground.sum(1).max()*p['foregroundOccupancy'])[0]
  if not len(cols) or not len(rows):continue
  x0,x1=int(cols.min()),int(cols.max());y0,y1=int(rows.min()),int(rows.max());bounds=(x0,y0,x1,y1)
  if bounds in seen:continue
  seen.add(bounds)
  for width,depth in dict.fromkeys([(d['lengthMm'],d['widthMm']),(d['widthMm'],d['lengthMm'])]):
   row={'method':method,'boundsPixels':list(bounds),'widthMm':width,'depthMm':depth,'status':'rejected'};audit['candidates'].append(row)
   if x0<=0 or y0<=0 or x1>=w-1 or y1>=h-1 or x1<=x0 or y1<=y0:row['reason']='clipped_or_degenerate_foreground';continue
   error=abs(((x1-x0)/(y1-y0))/(width/depth)-1);row['aspectError']=error
   if error>p['maxBackAspectError']:row['reason']='aspect_not_supported';continue
   # Fit the exterior only; all circular features are withheld from that fit.
   found=[]
   for center in circles:
    x=(center[0]-x0)*width/(x1-x0);y=(center[1]-y0)*depth/(y1-y0)
    if not (0<x<width and 0<y<depth):continue
    err=float(np.linalg.norm([min(x,width-x)-inset,min(y,depth-y)-inset]))
    if err<=p['maxHoleRegistrationErrorMm']:found.append({'pixel':center.tolist(),'mm':[float(x),float(y)],'errorMm':err,'quadrant':[bool(x>width/2),bool(y>depth/2)]})
   # Distinct, spatially distributed features, not several pixels in one hole.
   by_quadrant={}
   for item in sorted(found,key=lambda f:f['errorMm']):by_quadrant.setdefault(tuple(item['quadrant']),item)
   row['independentFeatures']=list(by_quadrant.values());row['insetEvidence']=d['mountingInset']
   if len(by_quadrant)<3:row['reason']='insufficient_independent_mounting_features';continue
   q=np.array([[x0,y0],[x1,y0],[x1,y1],[x0,y1]],float);q=np.c_[q,np.ones(4)]@inverse.T
   if np.any(q<0) or np.any(q>np.array([w,h])):row['reason']='measured_frame_outside_image';continue
   q,_=ordered_polygon(q);row.update(status='supported',corners=(q/[w,h]*1000).tolist(),rotationDeg=angle)
   accepted.append(row)
 # Different accepted boundaries remain ambiguous. Never choose by closeness
 # to the documentary ratio or to the model's original proposed corners.
 if len(accepted)!=1:audit['reason']='ambiguous_measured_frame' if accepted else 'photo_axes_not_supported';return audit
 chosen=accepted[0]
 audit.update(status='supported',reason='foreground_axes_verified_by_documented_mounting_inset',widthMm=chosen['widthMm'],depthMm=chosen['depthMm'],corners=chosen['corners'],outline=chosen['corners'],aspectError=chosen['aspectError'],independentFeatures=chosen['independentFeatures'],rotationDeg=angle)
 return audit

if __name__=='__main__':
 request=json.loads(local_path(sys.argv[1]).read_text(encoding='utf-8'))
 try:result=resolve(request)
 except (ValueError,cv2.error) as e:result={'status':'pending','reason':str(e)}
 local_path(sys.argv[2]).write_text(json.dumps(result,indent=2),encoding='utf-8')
