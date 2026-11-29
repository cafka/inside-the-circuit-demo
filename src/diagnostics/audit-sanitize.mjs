import {safeText} from './sanitize.mjs';

// Administrative evidence, unlike the small public UI journal: preserve full
// errors, prompts, answers and arrays. Credentials and binary media never enter it.
const secret=/^(authorization|cookie|set-cookie|x-firebase-appcheck|access[_-]?token|refresh[_-]?token|id[_-]?token|debugToken|token|api[_-]?key|password|secret|credential.*|email)$/i;
const binary=/^(base64|glb|buffer|bytes|imageBytes)$/i;
export function auditSanitize(value,seen=new WeakSet()){
 if(value==null||typeof value==='boolean')return value??null;
 if(typeof value==='number')return Number.isFinite(value)?value:null;
 if(typeof value==='string')return safeText(value,Infinity);
 if(typeof value!=='object')return String(value);
 if(seen.has(value))return '[circular]';seen.add(value);
 try{
  if(ArrayBuffer.isView(value)||value instanceof ArrayBuffer)return {omitted:'binary_or_private_media',byteLength:value.byteLength};
  if(value instanceof Date)return value.toISOString();
  if(Array.isArray(value))return value.map(v=>auditSanitize(v,seen));
  const out={};
  const keys=[...new Set([...(value instanceof Error?['name','message','code','stack','cause']:[]),...Object.keys(value)])];
  for(const key of keys){
   let v;try{v=value[key];}catch{v='[unreadable]';}if(v===undefined)continue;
   if(secret.test(key)){out[key]='[REDACTED]';continue;}
   if(key==='inlineData'){out[key]={mimeType:v?.mimeType,encodedCharacters:v?.data?.length||0,omitted:'private_media'};continue;}
   if(binary.test(key)&&typeof v!=='number'){out[key]={omitted:'binary_or_private_media',characters:typeof v==='string'?v.length:null};continue;}
   Object.defineProperty(out,key,{value:auditSanitize(v,seen),enumerable:true,writable:true,configurable:true});
  }
  return out;
 }finally{seen.delete(value);}
}

export function inputSections(parts=[]){
 return parts.map((part,index)=>part.inlineData?{index,type:part.inlineData.mimeType,encodedCharacters:part.inlineData.data?.length||0,content:'omitted_private_media'}:{index,type:'text',characters:part.text?.length||0,utf8Bytes:new TextEncoder().encode(part.text||'').length});
}
