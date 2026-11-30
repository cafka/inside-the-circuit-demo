#!/bin/sh
# Build-time installation only. No board conversion, CAD generation or inference.
set -eu
apt-get update
apt-get install -y --no-install-recommends curl ca-certificates assimp-utils libarchive13t64 libegl1 libopengl0 libxkbcommon0 libnss3 libxcomposite1 libxdamage1 libxrandr2 libasound2t64
rm -rf /var/lib/apt/lists/*
/opt/venv/bin/pip install --no-cache-dir 'libarchive-c==5.3'
mkdir -p /opt/itc-kicad
cd /opt/itc-kicad
curl --fail --location --retry 2 --max-time 300 --silent --show-error 'https://mirrors.mit.edu/kicad/appimage/stable/kicad-10.0.8-x86_64-lite.AppImage.tar' -o package.tar
printf '%s\n' 'c3cee81ccec76cb79beb5f9fe090f7f06f3cb6f0  package.tar' | sha1sum -c -
printf '%s\n' 'abb59cee9f9782736c1b9a92e3ab08b31320ee01d72a6f9442a07fdef71b87d0  package.tar' | sha256sum -c -
sha256sum package.tar > package.sha256
tar -xf package.tar
appimage=$(find . -maxdepth 2 -type f -name '*.AppImage' -print -quit)
test -n "$appimage"
chmod +x "$appimage"
"$appimage" --appimage-extract >/dev/null
rm -f package.tar "$appimage"
cat > /usr/local/bin/itc-kicad-cli <<'SH'
#!/bin/sh
export QT_QPA_PLATFORM=offscreen
exec /opt/itc-kicad/squashfs-root/AppRun kicad-cli "$@"
SH
chmod 755 /usr/local/bin/itc-kicad-cli
/usr/local/bin/itc-kicad-cli version > /opt/itc-kicad/version.txt
/usr/local/bin/itc-kicad-cli pcb import --help > /opt/itc-kicad/import-help.txt
/usr/local/bin/itc-kicad-cli pcb export glb --help > /opt/itc-kicad/glb-help.txt
grep -q '10.0.8' /opt/itc-kicad/version.txt
grep -q -- '--format' /opt/itc-kicad/import-help.txt
assimp version > /opt/itc-kicad/assimp-version.txt
python3 - <<'PY'
from pathlib import Path
import json
p=Path('/opt/itc-kicad')
data={'kicad':(p/'version.txt').read_text().strip(),'assimp':(p/'assimp-version.txt').read_text().strip(),'kicadPackageSHA256':(p/'package.sha256').read_text().split()[0],'kicadSource':'https://www.kicad.org/download/linux/','libarchivePython':'5.3','functionalTests':False}
Path('/opt/itc-cad-tools.json').write_text(json.dumps(data,indent=2))
PY
