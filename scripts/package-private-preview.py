"""Small source-only deployment, using installed dependencies and read-only seed assets.
No Git history, credentials, catalogues, photos, old results or Python environments.
"""
from pathlib import Path
import subprocess,json,hashlib,zipfile,sys
root=Path(__file__).resolve().parents[1]
target=Path(sys.argv[1]).resolve()
if target.exists():raise SystemExit('Output already exists; preserve it.')
sha=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root).decode().strip()
tracked=subprocess.check_output(['git','ls-files'],cwd=root).decode().splitlines()
files=[]
for name in tracked:
 p=Path(name)
 if name in ['package.json','package-lock.json','requirements-release.txt','LICENSE'] or name.startswith(('config/','src/')) or (name.startswith('experiments/') and len(p.parts)==3 and p.suffix in ['.mjs','.py','.json','.txt','.html','.css']) or name.startswith(('experiments/board-library/assets/','experiments/board-library/locales/','experiments/board-library/ecad-readers/','experiments/board-library/physical_recovery/','patches/')) or name in ['experiments/fixtures-manifest.json','scripts/start-cloudshell-preview.mjs','scripts/configure-private-preview.mjs']:
  if '/results/' not in name and not name.endswith('.test.mjs'):files.append(name)
# Compilation is performed locally; Linux reuses its installed modules for the backend.
files += [str(p.relative_to(root)).replace('\\','/') for p in (root/'experiments/board-library/public').glob('*') if p.is_file()]
manifest={'schema':'private-preview-source/1','commit':sha,'files':[],'includesModels':False,'includesCredentials':False}
target.parent.mkdir(parents=True,exist_ok=True)
with zipfile.ZipFile(target,'x',zipfile.ZIP_DEFLATED) as z:
 for name in sorted(set(files)):
  data=(root/name).read_bytes();z.writestr(name,data);manifest['files'].append({'path':name,'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)})
 z.writestr('PREVIEW_SOURCE.json',json.dumps(manifest,indent=2))
print(json.dumps({'path':str(target),'commit':sha,'files':len(manifest['files']),'compressedBytes':target.stat().st_size,'expandedBytes':sum(f['bytes'] for f in manifest['files'])}))
