"""Bounded, non-executing resource inspection. Archive paths never leave the workspace."""
import argparse, hashlib, json, re, stat, tarfile, zipfile, gzip, bz2, lzma
from pathlib import Path, PurePosixPath

POLICY=json.loads(Path(__file__).with_name('technical-policy.json').read_text())
EXT={
 '.glb':'glb','.gltf':'gltf','.step':'step','.stp':'step','.iges':'iges','.igs':'iges',
 '.stl':'stl','.obj':'obj','.ply':'ply','.dae':'collada','.fbx':'fbx','.3mf':'3mf','.wrl':'vrml','.vrml':'vrml',
 '.kicad_pcb':'kicad_pcb','.pcbdoc':'ecad','.brd':'ecad','.pcb':'ecad','.asc':'ecad','.lay':'ecad','.cad':'ecad','.cpa':'ecad',
 '.sch':'schematic','.schdoc':'schematic','.kicad_sch':'schematic','.gbr':'gerber','.ger':'gerber','.drl':'drill','.dxf':'dxf',
 '.brep':'brep','.x_t':'parasolid','.sldprt':'solidworks','.sldasm':'solidworks','.fcstd':'freecad',
 '.zip':'zip','.7z':'7z','.rar':'rar','.tar':'tar','.tgz':'gzip','.gz':'gzip','.bz2':'bzip2','.xz':'xz',
 '.pdf':'pdf','.png':'image','.jpg':'image','.jpeg':'image','.svg':'image','.webp':'image'}

def identify(data,name):
 head=data[:4096];text=head.decode('utf-8',errors='replace').lstrip('\ufeff \r\n\t')
 if head[:4]==b'glTF':return 'glb','magic'
 if 'ISO-10303-21' in text[:200]:return 'step','magic'
 if text.startswith('(kicad_pcb'):return 'kicad_pcb','magic'
 if '%FS' in text and ('%MOMM*%' in text or '%MOIN*%' in text):return 'gerber','rs274x_header'
 if text.startswith('M48') and ('METRIC' in text or 'INCH' in text):return 'drill','excellon_header'
 if text.startswith('(kicad_sch'):return 'schematic','magic'
 if '<eagle' in text and (b'<board' in data or b'<drawing' in data):return ('ecad' if b'<board' in data else 'schematic'),'xml'
 if head.startswith(b'\xd0\xcf\x11\xe0'):return ('ecad' if Path(name).suffix.lower()=='.pcbdoc' else EXT.get(Path(name).suffix.lower(),'compound_document')),'compound_magic_and_extension'
 if head.startswith(b'PK'):return ('3mf' if Path(name).suffix.lower()=='.3mf' else 'zip'),'magic'
 if head.startswith(b'7z\xbc\xaf\x27\x1c'):return '7z','magic'
 if head.startswith(b'Rar!'):return 'rar','magic'
 if head.startswith(b'\x1f\x8b'):return 'gzip','magic'
 if head[257:262]==b'ustar':return 'tar','magic'
 if head.startswith(b'%PDF-'):return 'pdf','magic'
 if '<COLLADA' in text:return 'collada','xml'
 if text.startswith('{'):
  try:
   g=json.loads(data)
   if isinstance(g,dict) and 'asset' in g and ('meshes' in g or 'scenes' in g):return 'gltf','json_contract'
  except (ValueError,UnicodeError):pass
 return EXT.get(Path(name).suffix.lower(),'unknown'),'extension_only'

def inspect(source,name,out):
 out.mkdir(parents=True,exist_ok=True);report={'policy':POLICY['version'],'pathLayout':'compact-archive-members/1','files':[],'archives':[],'licenses':[],'errors':[]};total=0;entries=0;file_index=0;archive_index=0
 def safe_name(value):
  p=PurePosixPath(value.replace('\\','/'))
  if p.is_absolute() or '..' in p.parts or ':' in value or '\x00' in value or not p.parts:raise ValueError('unsafe_archive_path')
  return p
 def compact_target(data,original,directory):
  nonlocal file_index
  file_index+=1
  suffix=PurePosixPath(original).suffix.lower()
  if not re.fullmatch(r'\.[a-z0-9_]{1,12}',suffix):suffix='.bin'
  fmt,_=identify(data,original)
  suffix={'glb':'.glb','gltf':'.gltf','step':'.step','kicad_pcb':'.kicad_pcb'}.get(fmt,suffix)
  return directory/(f'f{file_index:05x}'+suffix)
 def write(data,target):
  nonlocal total,entries
  entries+=1;total+=len(data)
  if entries>POLICY['maxArchiveEntries'] or total>POLICY['maxExpandedBytes'] or len(data)>POLICY['maxMemberBytes']:raise ValueError('archive_expansion_budget')
  target.parent.mkdir(parents=True,exist_ok=True)
  if target.exists():raise ValueError('duplicate_archive_path')
  target.write_bytes(data)
 def visit(file,label,depth,archive_id=None,member_path=None,metadata=None):
  nonlocal archive_index
  data=file.read_bytes();fmt,detected=identify(data,label);sha=hashlib.sha256(data).hexdigest()
  row={'name':label,'originalName':label,'originalMetadata':metadata or {},'archiveId':archive_id,'memberPath':member_path or name,'file':str(file.relative_to(out)).replace('\\','/'),'sha256':sha,'bytes':len(data),'format':fmt,'detection':detected}
  report['files'].append(row)
  if re.search(r'(^|/)(license|licence|copying|notice)(\.|$)',label,re.I):
   report['licenses'].append({**row,'text':data[:100000].decode('utf-8',errors='replace')})
  if fmt not in ('zip','tar','gzip','bzip2','xz','7z','rar'):return
  if depth>=POLICY['maxArchiveDepth']:report['errors'].append({'name':label,'reason':'archive_depth_limit'});return
  archive_index+=1;scope=f'a{archive_index:05x}';dest=out/scope;dest.mkdir(exist_ok=False);archive={**row,'status':'inspecting','extractionId':scope};report['archives'].append(archive)
  directories={};seen_paths=set()
  children=[]
  def member(payload,original,metadata=None):
   p=safe_name(original);key=str(p).casefold()
   if key in seen_paths:raise ValueError('duplicate_archive_path')
   seen_paths.add(key)
   # Keep siblings together for Gerber/Excellon; never reproduce arbitrary depth
   # or long vendor names on disk. The manifest preserves every original path.
   parent=str(p.parent)
   if parent not in directories:directories[parent]=dest/f'd{len(directories):05x}'
   target=compact_target(payload,str(p),directories[parent]);write(payload,target)
   children.append((target,label+'!/'+str(p),scope,str(p),metadata))
  try:
   if fmt=='zip':
    with zipfile.ZipFile(file) as z:
     for item in z.infolist():
      if item.is_dir():continue
      try:
       p=safe_name(item.filename)
       if stat.S_ISLNK(item.external_attr>>16):raise ValueError('archive_symlink')
       if item.flag_bits&1:raise ValueError('encrypted_archive')
       if item.file_size>POLICY['maxMemberBytes'] or item.file_size>max(item.compress_size,1)*POLICY['maxCompressionRatio']:raise ValueError('archive_member_expansion_limit')
       member(z.read(item),item.filename,{'path':item.filename,'dateTime':item.date_time,'compressionMethod':item.compress_type,'compressedBytes':item.compress_size,'crc32':item.CRC,'attributes':item.external_attr})
      except Exception as e:
       report['errors'].append({'name':label+'!/'+item.filename,'reason':str(e)})
       if str(e)=='archive_expansion_budget':break
   elif fmt=='tar' or tarfile.is_tarfile(file):
    with tarfile.open(file) as z:
     for item in z:
      if item.isdir():continue
      try:
       if not item.isfile():raise ValueError('archive_non_regular_member')
       p=safe_name(item.name)
       if item.size>POLICY['maxMemberBytes']:raise ValueError('archive_member_size_limit')
       member(z.extractfile(item).read(POLICY['maxMemberBytes']+1),item.name,{'path':item.name,'mtime':item.mtime,'mode':item.mode,'bytes':item.size})
      except Exception as e:
       report['errors'].append({'name':label+'!/'+item.name,'reason':str(e)})
       if str(e)=='archive_expansion_budget':break
   elif fmt in ('gzip','bzip2','xz'):
    opener={'gzip':gzip.open,'bzip2':bz2.open,'xz':lzma.open}[fmt]
    with opener(file,'rb') as stream:payload=stream.read(POLICY['maxMemberBytes']+1)
    base=PurePosixPath(member_path or name).name.rsplit('.',1)[0];member(payload,base)
   else:
    import libarchive
    with libarchive.file_reader(str(file)) as z:
     for item in z:
      if item.isdir:continue
      if not item.isreg:raise ValueError('archive_non_regular_member')
      p=safe_name(item.pathname)
      if item.size>POLICY['maxMemberBytes']:raise ValueError('archive_member_size_limit')
      chunks=[];length=0
      for block in item.get_blocks():
       length+=len(block)
       if length>POLICY['maxMemberBytes'] or total+length>POLICY['maxExpandedBytes']:raise ValueError('archive_expansion_budget')
       chunks.append(block)
      member(b''.join(chunks),item.pathname,{'path':item.pathname,'bytes':item.size})
   archive['status']='expanded'
  except Exception as e:archive['status']='partial';report['errors'].append({'name':label,'reason':str(e)})
  for child,child_label,child_scope,child_member,child_metadata in children:visit(child,child_label,depth+1,child_scope,child_member,child_metadata)
 raw=source.read_bytes();root=compact_target(raw,name,out);write(raw,root);visit(root,name,0)
 report['expandedBytes']=total;return report

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('source');p.add_argument('name');p.add_argument('output');a=p.parse_args()
 out=Path(a.output);result=inspect(Path(a.source),a.name,out);(out/'inspection.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
