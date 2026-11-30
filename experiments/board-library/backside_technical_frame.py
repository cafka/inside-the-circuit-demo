"""Select an ECAD perimeter frame using independent front-image mounting holes.
No inferred component centres or fixed board coordinates. Ambiguity stays pending.
"""
import itertools
import cv2
import numpy as np

def select_frame(technical,board,policy):
 dest=np.array([[0,0],[board['widthMm'],0],[board['widthMm'],board['depthMm']],[0,board['depthMm']]],np.float32)
 F=cv2.getPerspectiveTransform(np.array(board['corners'],np.float32),dest)
 front=cv2.perspectiveTransform(np.array([h['center'] for h in board.get('holes',[])],np.float32).reshape(1,-1,2),F)[0] if board.get('holes') else np.empty((0,2))
 audit={'status':'pending','candidates':[]};matches=[]
 if len(front)<3 or np.linalg.matrix_rank(front-front.mean(0))<2:return None,{**audit,'reason':'insufficient_front_holes_to_orient_technical_frame'}
 for source in technical:
  points=np.asarray(source['outline'],float);holes=np.asarray([h['center'] for h in source['holes']],float)
  if len(holes)<3:continue
  # Enumerate orientations, never assume the document and photograph share one.
  for swap,sx,sy in itertools.product([False,True],[-1,1],[-1,1]):
   T=np.diag([sx,sy])@ (np.array([[0,1],[1,0]]) if swap else np.eye(2));q=points@T.T;lo=q.min(0);extent=q.max(0)-lo;targets=holes@T.T-lo
   if np.any(extent<=0):continue
   if np.max(abs(extent/np.array([board['widthMm'],board['depthMm']])-1))>policy['maxBackAspectError']:continue
   remaining=set(range(len(targets)));errors=[]
   for p in front:
    if not remaining:break
    idx=min(remaining,key=lambda i:np.linalg.norm(targets[i]-p));errors.append(float(np.linalg.norm(targets[idx]-p)));remaining.remove(idx)
   row={'sourceSHA256':source['sourceSHA256'],'orientation':T.tolist(),'holeErrorsMm':errors};audit['candidates'].append(row)
   if len(errors)!=len(front) or max(errors)>policy['maxHoleRegistrationErrorMm']:continue
   matches.append({'outlineMm':(q-lo).tolist(),'holesMm':targets.tolist(),'widthMm':float(extent[0]),'depthMm':float(extent[1]),'sourceSHA256':source['sourceSHA256'],'sourceId':source['sourceId'],'frontHoleErrorsMm':errors})
 unique={str((m['sourceSHA256'],sorted(tuple(np.round(p,5)) for p in m['holesMm']),sorted(tuple(np.round(p,5)) for p in m['outlineMm']))):m for m in matches}
 if len(unique)!=1:return None,{**audit,'reason':'technical_frame_ambiguous' if unique else 'technical_frame_not_supported_by_front_holes'}
 selected=next(iter(unique.values()));return selected,{**audit,'status':'supported','selected':selected}
