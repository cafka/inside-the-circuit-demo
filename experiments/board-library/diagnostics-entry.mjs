// Deliberately independent of app.mjs, Three.js, Firebase and App Check.
import {exportDiagnostics,flushDiagnostics,logEvent,logError} from '../../src/diagnostics/browser.mjs';
const button=document.querySelector('#diagnostics-open'),dialog=document.querySelector('#session-diagnostics'),text=document.querySelector('#diagnostics-json'),copy=document.querySelector('#diagnostics-copy'),status=document.querySelector('#diagnostics-copy-status');
const words={
 en:{title:'Diagnostics',close:'Close',copy:'Copy JSON',copied:'JSON copied.',manual:'JSON selected. Copy it manually.',note:'ZIP for the latest operation: persistent administrative evidence, without photos or credentials. This JSON is only the short local history.',unavailable:'Browser storage is unavailable; this history currently exists only in memory.'},
 es:{title:'Diagnóstico',close:'Cerrar',copy:'Copiar JSON',copied:'JSON copiado.',manual:'JSON seleccionado. Copialo manualmente.',note:'ZIP de la última operación: evidencia administrativa persistente, sin fotografías ni credenciales. Este JSON es solo el historial local breve.',unavailable:'El almacenamiento del navegador no está disponible; este historial permanece solo en memoria.'}
};
const labels=()=>words[document.documentElement.lang==='es'?'es':'en'];
function translate(){
 const w=labels();button.title=w.title;button.setAttribute('aria-label',w.title);document.querySelector('#diagnostics-title').textContent=w.title;document.querySelector('#diagnostics-close').setAttribute('aria-label',w.close);copy.textContent=w.copy;document.querySelector('#diagnostics-note').textContent=w.note;document.querySelector('#diagnostics-download').textContent=document.documentElement.lang==='es'?'Descargar diagnóstico ZIP':'Download diagnostic ZIP';document.querySelector('#diagnostics-sign-in').textContent=document.documentElement.lang==='es'?'Acceder con Google':'Sign in with Google';document.querySelector('#diagnostics-sign-in').hidden=globalThis.itcDiagnosticActions?.authorized?.()===true;
}
let formatWorker,formatId=0,refreshTimer=null;
function refresh(){if(!dialog.open||refreshTimer)return;refreshTimer=setTimeout(()=>{refreshTimer=null;if(!dialog.open)return;const data=exportDiagnostics();document.querySelector('#diagnostics-storage').textContent=data.persistence?.error?data.persistence.error:data.storage==='available'?'':labels().unavailable;try{formatWorker??=new Worker('/diagnostics-format-worker.js',{type:'module'});formatWorker.onmessage=({data})=>{if(data.id===formatId&&!data.error){const top=text.scrollTop,left=text.scrollLeft,start=text.selectionStart,end=text.selectionEnd;text.value=data.text;text.setSelectionRange(start,end);text.scrollTop=top;text.scrollLeft=left;}};formatWorker.postMessage({id:++formatId,value:data});}catch{status.textContent=labels().unavailable;}},200);}

button.onclick=()=>{flushDiagnostics();status.textContent='';dialog.showModal();translate();refresh();};
document.querySelector('#diagnostics-close').onclick=()=>dialog.close();
copy.onclick=async()=>{
 flushDiagnostics();
 try{await navigator.clipboard.writeText(text.value);status.textContent=labels().copied;}
 catch(error){logError('diagnostics','clipboard_failed',error);refresh();text.focus();text.select();status.textContent=labels().manual;}
};
new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
globalThis.addEventListener('itc-diagnostic-record',refresh);translate();logEvent('browser','diagnostics_ready');

document.querySelector('#diagnostics-sign-in').onclick=()=>{if(globalThis.itcDiagnosticActions)globalThis.itcDiagnosticActions.signIn();else status.textContent=document.documentElement.lang==='es'?'La aplicación no terminó de inicializarse. Copiá el JSON disponible.':'The application did not finish initialization. Copy the available JSON.';};
document.querySelector('#diagnostics-download').onclick=async event=>{
 const button=event.currentTarget;button.disabled=true;status.textContent='';
 try{if(!globalThis.itcDiagnosticActions)throw Error('application_initialization_incomplete');await globalThis.itcDiagnosticActions.download();}
 catch(error){logError('diagnostics','download_failed',error);status.textContent=document.documentElement.lang==='es'?'No se pudo completar la descarga. El detalle está en el JSON; la evidencia pendiente permanece guardada.':'The download could not complete. Details are in the JSON; pending evidence is retained.';}
 finally{button.disabled=false;refresh();}
};
globalThis.addEventListener('itc-admin-session',()=>{translate();document.querySelector('#diagnostics-sign-in').disabled=globalThis.itcDiagnosticActions?.signingIn?.()===true;if(dialog.open)status.textContent=globalThis.itcDiagnosticActions?.authStatus?.()||'';});globalThis.addEventListener('itc-diagnostic-storage',refresh);
