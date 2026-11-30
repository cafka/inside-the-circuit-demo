export function createWaitingFacts({facts,onChange,setTimer=setInterval,clearTimer=clearInterval}){
 const seen=new Set(),available=facts.filter(f=>f?.id&&!seen.has(f.id)&&seen.add(f.id)&&typeof f.es==='string'&&typeof f.en==='string');
 let operation=null,timer=null,index=-1;
 const show=()=>onChange(available[index]||null);
 return {
  start(id){
   if(!id||!available.length)return;
   if(operation!==id){if(timer!==null)clearTimer(timer);timer=null;operation=id;index=0;}
   if(timer!==null)return;
   show();timer=setTimer(()=>{if(index+1<available.length){index++;show();}},15000);
  },
  stop(id){if(id&&id!==operation)return;if(timer!==null)clearTimer(timer);timer=null;onChange(null);},
  refresh(){if(timer!==null)show();}
 };
}
