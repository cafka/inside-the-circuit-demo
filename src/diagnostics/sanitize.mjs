// Shared by browser export and stdout logging. Never persist request bodies,
// image contents, model prompts/answers, authentication headers or credentials.
const sensitive=/^(?:authorization|cookie|set-cookie|x-firebase-appcheck|.*token|api.?key|siteKey|password|secret|credential.*|email|base64|inlineData|glb|bytes|buffer|prompt|parts|contents|outputLiteral|responseOriginal|raw|requestBody|photo|photograph|image|images|file|files)$/i;
export function safeText(value,limit=4096){
 return String(value??'')
  .replace(/data:[^\s"'<>]+/gi,'[image/data omitted]')
  .replace(/blob:[^\s"'<>]+/gi,'[blob omitted]')
  .replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]')
  .replace(/AIza[\w-]+/g,'[REDACTED]')
  .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,'[REDACTED JWT]')
  .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g,'[IP omitted]')
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED email]')
  .replace(/(?:[A-Z]:[\\/]|\/(?:home|Users|root)\/)[^\s"'<>]+/gi,'[local path omitted]')
  .replace(/https?:\/\/[^\s"'<>]+/gi,url=>{try{const u=new URL(url);u.username='';u.password='';u.search='';u.hash='';return u.href;}catch{return '[URL]';}})
  .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|password|secret)\s*[=:]\s*)[^\s,;]+/gi,'$1[REDACTED]')
  .replace(/[A-Za-z0-9+/=_-]{160,}/g,'[encoded content omitted]')
  .slice(0,limit);
}
export function sanitize(value,{depth=0,seen=new WeakSet()}={}){
 if(value===null||value===undefined||typeof value==='boolean')return value??null;
 if(typeof value==='number')return Number.isFinite(value)?value:null;
 if(typeof value==='string')return safeText(value);
 if(typeof value!=='object')return '['+typeof value+']';
 if(depth>7)return '[depth limit]';
 if(seen.has(value))return '[circular]';seen.add(value);
 if(ArrayBuffer.isView(value)||value instanceof ArrayBuffer)return '[binary omitted]';
 if(typeof Blob!=='undefined'&&value instanceof Blob)return {type:value.type,size:value.size,content:'omitted'};
 if(value instanceof Date)return value.toISOString();
 const next=v=>sanitize(v,{depth:depth+1,seen});
 if(Array.isArray(value))return value.slice(0,60).map(next);
 const output={};
 // Error.message/stack/cause are usually non-enumerable.
 const keys=[...new Set([...(value instanceof Error?['name','message','code','stack','cause','status','http','response','customData']:[]),...Object.keys(value)])].slice(0,80);
 for(const key of keys){
  try{if(value[key]===undefined)continue;output[safeText(key,120)]=sensitive.test(key)?'[REDACTED]':next(value[key]);}
  catch{output[safeText(key,120)]='[unreadable]';}
 }
 return output;
}
export const safeErrorDetails=error=>sanitize(error instanceof Error?error:{message:String(error)});
export const validCorrelationID=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{8,80}$/.test(value)?value:null;
export const newCorrelationID=()=>globalThis.crypto?.randomUUID?.()||('op-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
