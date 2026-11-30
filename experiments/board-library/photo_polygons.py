"""Deterministic image-space envelopes and winding; no semantic inference."""
import json, sys, hashlib
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'.local/discovery-python'))
import numpy as np
import cv2
from PIL import Image

def signed_area(p):
 return float(np.sum(p[:,0]*np.roll(p[:,1],-1)-p[:,1]*np.roll(p[:,0],-1))/2)

def ordered_polygon(points):
 p=np.asarray(points,dtype=np.float64)
 if p.ndim!=2 or p.shape[1]!=2 or not 3<=len(p)<=256 or not np.isfinite(p).all():raise ValueError('invalid_polygon_points')
 if np.allclose(p[0],p[-1],rtol=0,atol=1e-8):p=p[:-1]
 if len(p)<3 or len(np.unique(p,axis=0))!=len(p):raise ValueError('repeated_polygon_vertex')
 def cross(a,b,c):return float((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))
 def intersects(a,b,c,d):
  ab1,ab2,cd1,cd2=cross(a,b,c),cross(a,b,d),cross(c,d,a),cross(c,d,b)
  if ab1*ab2<0 and cd1*cd2<0:return True
  return any(abs(s)<1e-9 and np.all(x>=np.minimum(y,z)-1e-9) and np.all(x<=np.maximum(y,z)+1e-9) for s,x,y,z in [(ab1,c,a,b),(ab2,d,a,b),(cd1,a,c,d),(cd2,b,c,d)])
 for i in range(len(p)):
  for j in range(i+1,len(p)):
   if j==i+1 or i==0 and j==len(p)-1:continue
   if intersects(p[i],p[(i+1)%len(p)],p[j],p[(j+1)%len(p)]):raise ValueError('self_intersecting_polygon')
 area=signed_area(p)
 if abs(area)<1e-8:raise ValueError('degenerate_polygon')
 indices=np.arange(len(p))
 if area<0:p=p[::-1];indices=indices[::-1]
 return p,indices

def triangulate(points):
 """Positive image-plane winding; reverse each triangle for a +Y glTF face."""
 p,indices=ordered_polygon(points);left=list(range(len(p)));tri=[]
 cross=lambda a,b,c:float((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))
 while len(left)>3:
  ear=None
  for k,i in enumerate(left):
   a,b,c=left[k-1],i,left[(k+1)%len(left)]
   if cross(p[a],p[b],p[c])<=1e-9:continue
   if any(min(cross(p[a],p[b],p[j]),cross(p[b],p[c],p[j]),cross(p[c],p[a],p[j]))>=-1e-9 for j in left if j not in (a,b,c)):continue
   tri.append([a,c,b]);ear=k;break
  if ear is None:raise ValueError('polygon_triangulation_failed')
  left.pop(ear)
 tri.append([left[0],left[2],left[1]])
 return p,indices,np.asarray(tri,dtype=np.int32)

def envelope(points,width,height):
 p=np.asarray(points,dtype=np.float64)
 if p.ndim!=2 or p.shape[1]!=2 or not np.isfinite(p).all() or np.any(p<0) or np.any(p>1000):raise ValueError('polygon_outside_source_image')
 p,_=ordered_polygon(p*np.array([width,height])/1000)
 if abs(signed_area(p))<4:raise ValueError('polygon_area_below_four_pixels')
 if len(p)!=4 or not cv2.isContourConvex(p.astype(np.float32)):
  q=cv2.boxPoints(cv2.minAreaRect(p.astype(np.float32))).astype(np.float64)
 else:q=p.copy() # Preserve perspective for an already valid quadrilateral.
 q,_=ordered_polygon(q);start=int(np.lexsort((q[:,0],q[:,1]))[0]);q=np.roll(q,-start,axis=0)
 normalized=q/np.array([width,height])*1000
 if np.any(normalized < -1e-3) or np.any(normalized>1000+1e-3):raise ValueError('oriented_envelope_outside_source_image')
 return np.clip(normalized,0,1000).tolist()

def normalize_document(data,image):
 result=json.loads(json.dumps(data));audit=[]
 with Image.open(image) as im:width,height=im.size
 for i,o in enumerate(result.get('objects',[])):
  if not isinstance(o,dict):continue
  original=o.get('polygon');row={'index':i,'originalId':o.get('id'),'originalPolygon':original,'imageSize':[width,height]}
  try:
   q=envelope(original,width,height)
   method='ordered_source_quadrilateral' if len(original)==4 and cv2.isContourConvex(np.float32(original)) else 'minimum_area_rectangle_in_source_pixels'
   o.update(originalPolygon=o.get('originalPolygon',original),polygon=q,polygonNormalization={'method':method,'imageSize':[width,height]})
   row.update(status='normalized',envelope=q)
  except (ValueError,TypeError,cv2.error) as e:
   o['polygon']=None;row.update(status='quarantined',reason=str(e))
  audit.append(row)
 return {'observations':result,'audit':audit,'sourceSHA256':hashlib.sha256(Path(image).read_bytes()).hexdigest()}

if __name__=='__main__':
 request=json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
 Path(sys.argv[2]).write_text(json.dumps(normalize_document(request['observations'],request['image']),ensure_ascii=False),encoding='utf-8')
