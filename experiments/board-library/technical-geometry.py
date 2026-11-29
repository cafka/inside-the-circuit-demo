"""Generic format/scale checks. Never infer physical units from object size."""
import argparse, json, importlib.util, math, re, xml.etree.ElementTree as ET
from pathlib import Path

def glb_bounds(file):
 spec=importlib.util.spec_from_file_location('ecad',Path(__file__).with_name('ecad-geometry.py'));ec=importlib.util.module_from_spec(spec);spec.loader.exec_module(ec)
 nodes=ec.read_glb(file)
 if not nodes:raise ValueError('empty_geometry')
 import numpy as np
 points=np.concatenate([n['points'] for n in nodes]);
 if not np.isfinite(points).all():raise ValueError('nonfinite_geometry')
 extent=np.ptp(points,axis=0)
 if sum(extent>0)<2:raise ValueError('degenerate_geometry')
 return {'units':'mm','scaleBasis':'glTF_meters','boundsMm':[points.min(0).tolist(),points.max(0).tolist()],'extentMm':extent.tolist(),'meshNodes':len(nodes),'finite':True}

def input_contract(file,fmt,root):
 data=file.read_bytes();refs=[];meters=None
 if fmt=='gltf':
  g=json.loads(data);meters=1
  refs=[x['uri'] for key in ('buffers','images') for x in g.get(key,[]) if 'uri' in x]
 elif fmt=='collada':
  if b'<!DOCTYPE' in data or b'<!ENTITY' in data:raise ValueError('external_xml_entities')
  doc=ET.fromstring(data);ns={'c':doc.tag.split('}')[0][1:]};unit=doc.find('c:asset/c:unit',ns)
  if unit is not None:meters=float(unit.get('meter','nan'))
  refs=[x.text for x in doc.findall('.//c:image/c:init_from',ns) if x.text]
 elif fmt=='3mf':
  import zipfile
  with zipfile.ZipFile(file) as z:
   members=[n for n in z.namelist() if n.lower().endswith('.model')]
   if len(members)!=1:raise ValueError('ambiguous_3mf_model')
   if z.getinfo(members[0]).file_size>67108864:raise ValueError('3mf_size_limit')
   raw=z.read(members[0]);
   if b'<!DOCTYPE' in raw or b'<!ENTITY' in raw:raise ValueError('external_xml_entities')
   unit=ET.fromstring(raw).get('unit','millimeter');meters={'micron':1e-6,'millimeter':.001,'centimeter':.01,'inch':.0254,'foot':.3048,'meter':1}.get(unit)
 elif fmt=='vrml':meters=1;refs=re.findall(r'url\s*\[?\s*"([^"\n]+)"',data.decode(errors='replace'))
 else:raise ValueError('physical_units_not_documented_'+fmt)
 if meters is None or not math.isfinite(meters) or meters<=0:raise ValueError('physical_units_not_documented')
 for uri in refs:
  if uri.startswith('data:'):continue
  if re.search(r'^[A-Za-z]:|^/|://|\$',uri):raise ValueError('external_model_resource')
  resolved=(file.parent/uri).resolve()
  if not resolved.is_relative_to(root.resolve()) or not resolved.is_file():raise ValueError('missing_or_unsafe_model_resource')
 # Assimp applies COLLADA unit metadata in its root transform; 3MF uses millimeters internally.
 return {'format':fmt,'sourceMetersPerUnit':meters,'assimpOutputMetersPerUnit':.001 if fmt=='3mf' else 1,'unitBasis':'format_specification_or_explicit_metadata','resourcesChecked':len(refs)}

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('mode',choices=['bounds','contract']);p.add_argument('source');p.add_argument('output');p.add_argument('--format');p.add_argument('--workspace');a=p.parse_args()
 result=glb_bounds(Path(a.source)) if a.mode=='bounds' else input_contract(Path(a.source),a.format,Path(a.workspace))
 Path(a.output).write_text(json.dumps(result,indent=2),encoding='utf-8')
