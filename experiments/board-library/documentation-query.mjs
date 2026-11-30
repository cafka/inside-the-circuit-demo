// Query wording only: the original visual/user identity remains unchanged.
const text=value=>typeof value==='string'?value.trim().replace(/\s+/g,' '):'';
const words=value=>text(value).normalize('NFKD').toLowerCase().match(/[a-z0-9]+/g)||[];
const key=value=>words(value).join(' ');
export function documentationQuery(name,identity=null){
 const original=text(name),manufacturer=text(identity?.manufacturer),model=text(identity?.model),revision=text(identity?.hardwareRevision);
 if(!manufacturer||!model)return original;
 const withRevision=value=>revision&&!(' '+key(value)+' ').includes(' '+key(revision)+' ')?value+' '+revision:value;
 const full=withRevision(manufacturer+' '+model),modelOnly=withRevision(model);
 // Do not override a distinct, more precise documentary research query.
 if(![full,modelOnly,manufacturer+' '+model,model].map(key).includes(key(original)))return original;
 const m=words(manufacturer),p=words(model);let overlap=0;
 while(overlap<Math.min(m.length,p.length)&&m[overlap]===p[overlap]&&!/\d/.test(m[overlap]))overlap++;
 return overlap?modelOnly:full;
}
