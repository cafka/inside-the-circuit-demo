import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {AsyncLocalStorage} from 'node:async_hooks';

// Converter paths are independent of catalogue nesting and manufacturer names.
// This is temporary storage for ONE operation, never a source of prior results.
const context=new AsyncLocalStorage(),active=new Set();
const inside=(base,file)=>file===base||file.startsWith(base+path.sep);
export function modelWorkRoot(){
 let root=path.resolve(process.env.ITC_WORK_ROOT||path.join(os.tmpdir(),'itc-work'));
 // Packaged Windows apps can inherit an exceptionally long sandbox TEMP.
 if(!process.env.ITC_WORK_ROOT&&process.platform==='win32'&&root.length>96)root=path.join(os.homedir(),'.itc-work');
 if(process.platform==='win32'&&root.length>96)throw Error('ITC_WORK_ROOT_too_long_choose_a_short_writable_directory');
 return root;
}
export function modelProcessEnvironment(){
 const current=context.getStore(),installed=fileURLToPath(new URL('../../.local/discovery-python',import.meta.url));
 const env={...process.env};if(fs.existsSync(installed))env.PYTHONPATH=[installed,env.PYTHONPATH].filter(Boolean).join(path.delimiter);
 return current?{...env,TEMP:current.temp,TMP:current.temp,TMPDIR:current.temp}:env;
}
export function catalogArtifactPath(file){
 file=path.resolve(file);
 for(const work of active)if(inside(work.directory,file))return path.join(work.destination,path.relative(work.directory,file));
 return file;
}
async function copyFile(source,target){
 const stat=await fsp.lstat(source);if(!stat.isFile()||stat.isSymbolicLink())throw Error('workspace_regular_file_required');
 await fsp.mkdir(path.dirname(target),{recursive:true});
 // Completed files are copied atomically. Unchanged bytes need no new write.
 const previous=await fsp.stat(target).catch(()=>null);
 if(previous?.size===stat.size&&Math.abs(previous.mtimeMs-stat.mtimeMs)<.01)return;
 const temp=target+'.tmp-work';
 try{await fsp.copyFile(source,temp);await fsp.utimes(temp,stat.atime,stat.mtime);await fsp.rename(temp,target);}
 finally{await fsp.rm(temp,{force:true}).catch(()=>{});}
}
export async function checkpointModelWorkspaces(scope,file=null){
 scope=path.resolve(scope);
 // A receipt may already be in the persistent catalogue while an update owns
 // a nested temporary workspace. Only copy files owned by that workspace.
 for(const work of active)if(inside(scope,work.destination)&&(!file||inside(work.directory,path.resolve(file)))){
  await work.checkpoint(file);
 }
 return file?catalogArtifactPath(file):null;
}
export function createModelWorkspace(destination){
 destination=path.resolve(destination);const base=modelWorkRoot();fs.mkdirSync(base,{recursive:true});
 const root=fs.mkdtempSync(path.join(base,'w-')),directory=path.join(root,'d'),temp=path.join(root,'t');
 fs.mkdirSync(directory);fs.mkdirSync(temp);let queue=Promise.resolve();
 const work={root,directory,temp,destination,checkpoint(file=null){
  const task=async()=>{
   if(file){const source=path.resolve(file);if(!inside(directory,source))throw Error('workspace_file_outside_operation');await copyFile(source,path.join(destination,path.relative(directory,source)));return;}
   async function walk(from,to){
    for(const entry of await fsp.readdir(from,{withFileTypes:true})){
     if(entry.name.includes('.tmp-'))continue;
     if(entry.isSymbolicLink())throw Error('workspace_symlink_not_supported');
     const source=path.join(from,entry.name),target=path.join(to,entry.name);
     if(entry.isDirectory())await walk(source,target);else if(entry.isFile())await copyFile(source,target);
    }
   }
   await walk(directory,destination);
   await fsp.mkdir(destination,{recursive:true});
   await fsp.writeFile(path.join(destination,'workspace-paths.json'),JSON.stringify({schema:'model-workspace/1',temporaryRoot:directory,catalogRoot:destination,files:'same_relative_paths',sourceNames:'technical inspection.json member manifests',scope:'this_operation_only',priorResultsReused:false},null,2));
  };
  const next=queue.then(task);queue=next.catch(()=>{});return next;
 },run:fn=>context.run(work,fn),async close(){
  await queue;
  // Delete only the exact mkdtemp directory created above, never a supplied root.
  if(path.dirname(root)!==base||!path.basename(root).startsWith('w-')||fs.lstatSync(root).isSymbolicLink())throw Error('unsafe_workspace_cleanup');
  active.delete(work);await fsp.rm(root,{recursive:true,force:true});
 }};
 active.add(work);return work;
}
