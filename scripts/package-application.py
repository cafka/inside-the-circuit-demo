"""Build a source-only Cloud Run upload. Existing catalogue assets are added on Cloud Shell."""
from pathlib import Path
import json,subprocess,sys,zipfile
root=Path(__file__).resolve().parents[1]
target=Path(sys.argv[1]).resolve()
subprocess.run([sys.executable,str(root/'scripts/package-private-preview.py'),str(target)],check=True)
lock=json.loads((root/'config/library-lock.json').read_text())
with zipfile.ZipFile(target,'a',zipfile.ZIP_DEFLATED) as z:
    for folder in ['deployment/application','deployment/verification']:
        for p in (root/folder).iterdir():
            if p.is_file() and (p.suffix in ['.mjs','.json','.yaml','.sh'] or p.name=='Dockerfile'):z.write(p,p.relative_to(root).as_posix())
    for entry in lock['files']:
        p=root/'.local/library'/lock['commit']/entry['path'];z.write(p,p.relative_to(root).as_posix())
    for name in ['scripts/export-deployment-seed.mjs','scripts/package-application.py']:
        z.write(root/name,name)
    z.writestr('.gcloudignore','.git\nnode_modules\nfirebase-debug*.log\n')
print(json.dumps({'package':str(target),'bytes':target.stat().st_size,'testsRun':False}))
