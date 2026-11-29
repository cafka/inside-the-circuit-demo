"""Last technical fallback: only source-dimensional substrate, not invented packages."""
import importlib.util,json,shutil,sys
from pathlib import Path
def build(source,out):
 doc=json.loads(Path(source).read_text(encoding='utf-8'));d=doc['geometry'];out=Path(out);out.mkdir(parents=True,exist_ok=True)
 if d.get('units')!='mm' or not d.get('thicknessMm') or d.get('thicknessBasis')=='not_documented':raise ValueError('documented_ECAD_thickness_required')
 if d.get('curvedOutline'):raise ValueError('unsupported_curved_outline')
 spec=importlib.util.spec_from_file_location('builder',Path(__file__).with_name('extract-pcb-presentation.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
 outline=d['outline'];outline=outline if outline[0]==outline[-1] else outline+[outline[0]]
 data=dict(outlineMm=outline,cutoutsMm=d.get('cutouts',[]),drillSlots=d.get('drillSlots',[]),pads=[dict(p,xy=p['center']) for p in d['pads']],regions=[])
 config=dict(thicknessMm=d['thicknessMm'],selection='documented_through_drills',substrateSRGB=[16/255,124/255,128/255],terminalSRGB=[.74,.76,.78],textureWidth=2048,silkLayers=[])
 result=m.build(config,data,out);shutil.copyfile(out/'pcb-details.glb',out/'model.glb')
 result.update(componentGeometryAdded=False,thicknessBasis=d['thicknessBasis'],colourBasis='illustrative_default_turquoise',limitations=d.get('omissions',[]))
 (out/'base-report.json').write_text(json.dumps(result,indent=2),encoding='utf-8');return result
if __name__=='__main__':print(json.dumps(build(*sys.argv[1:3])))
