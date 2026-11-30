"""Conservative photographic colour observation; no semantic AI or CAD registration."""
import sys,json,hashlib,time
from pathlib import Path
import cv2,numpy as np
from PIL import Image,ImageOps

def observe(image,evidence):
 start=time.perf_counter();raw=Path(image).read_bytes();v=evidence.get('verification') or {}
 out={'source':'local_photo_pixel_sampling','inferenceSource':None,'composition':'undetermined','status':'insufficient','captureSHA256':hashlib.sha256(raw).hexdigest(),'geometryChanged':False}
 if v.get('inputSHA256')!=out['captureSHA256']:return {**out,'reason':'verified_capture_hash_missing_or_mismatched'}
 rgb=np.array(ImageOps.exif_transpose(Image.open(image)).convert('RGB'));h,w=rgb.shape[:2]
 if [v.get('width'),v.get('height')]!=[w,h]:return {**out,'reason':'verified_image_frame_mismatch'}
 polygons=[np.array(c['verification']['displayPolygon'],np.int32) for c in v.get('components',[]) if c.get('verification',{}).get('accepted') and len(c['verification'].get('displayPolygon',[]))>=3]
 if len(polygons)<3:return {**out,'reason':'insufficient_distributed_verified_regions'}
 centers=np.array([p.mean(0) for p in polygons],np.float32);hull=cv2.convexHull(centers).astype(np.int32)
 area=cv2.contourArea(hull)
 if area<.03*w*h:return {**out,'reason':'verified_regions_spatially_concentrated'}
 mask=np.zeros((h,w),np.uint8);cv2.fillConvexPoly(mask,hull,255)
 exclusion=np.zeros_like(mask);cv2.fillPoly(exclusion,polygons,255)
 radius=max(1,round(min(w,h)*.003));exclusion=cv2.dilate(exclusion,np.ones((radius*2+1,radius*2+1),np.uint8));mask[exclusion>0]=0
 # The hull is only an interior sampling hypothesis, never a measured PCB outline.
 hsv=cv2.cvtColor(rgb,cv2.COLOR_RGB2HSV);samples=(mask>0)&(hsv[:,:,1]>=65)&(hsv[:,:,2]>=45)&(hsv[:,:,2]<=225)
 count=int(samples.sum());available=int((mask>0).sum())
 out.update(sampleRegion='interior_hull_of_verified_components_not_verified_PCB_outline',verifiedRegions=len(polygons),availablePixels=available,chromaticPixels=count)
 if count<max(100,available*.15):return {**out,'reason':'too_little_unshadowed_chromatic_substrate_evidence'}
 hist=np.bincount((hsv[:,:,0][samples]//10).ravel(),minlength=18);peak=int(hist.argmax());distance=np.abs(hsv[:,:,0].astype(float)-(peak*10+5));distance=np.minimum(distance,180-distance)
 chosen=samples&(distance<=12);dominance=float(chosen.sum()/count);ys,xs=np.where(chosen)
 # Use sampling-hull quadrants rather than image placement for the distribution.
 quadrants=set(zip((xs>centers[:,0].mean()).tolist(),(ys>centers[:,1].mean()).tolist()))
 if dominance<.55 or len(quadrants)<3:return {**out,'reason':'colour_not_dominant_or_spatially_distributed','dominance':dominance}
 colour=np.median(rgb[chosen],axis=0).astype(int)
 return {**out,'status':'observed','hex':'#'+''.join(f'{x:02x}' for x in colour),'evidence':'Dominant chromatic interior pixels after verified component exclusion; highlights, dark pixels and neutral markings excluded. Uncalibrated photographic estimate.','dominance':dominance,'selectedPixels':int(chosen.sum()),'elapsedMs':(time.perf_counter()-start)*1000}

if __name__=='__main__':
 image,document,output=sys.argv[1:4]
 result=observe(image,json.loads(Path(document).read_text(encoding='utf-8')))
 Path(output).write_text(json.dumps(result,indent=2),encoding='utf-8')
