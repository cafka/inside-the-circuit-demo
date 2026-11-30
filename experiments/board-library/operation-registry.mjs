// Browser-lifetime job registry. It never starts onboarding or reuses another job's answers.
export function createOperationRegistry(){
 const entries=new Map();
 return {
  update(job){
   let entry=entries.get(job.id);
   if(!entry){entry={jobId:job.id,transport:{},promise:null};entries.set(job.id,entry);}
   entry.job={...entry.job,...job};entry.operationId=entry.job.operationId;
   entry.boardId=entry.job.boardId;entry.version=entry.job.modelReady?.version||entry.job.id;
   return entry;
  },
  get:id=>entries.get(id),
  all:()=>[...entries.values()],
  running:()=>[...entries.values()].filter(e=>['running','cancelling'].includes(e.job.status)),
  board:id=>[...entries.values()].filter(e=>e.boardId===id).sort((a,b)=>String(b.job.startedAt).localeCompare(String(a.job.startedAt)))[0],
  elapsed(job){const start=Date.parse(job.startedAt),end=Date.parse(job.endedAt);return Number.isFinite(start)?Math.max(0,(Number.isFinite(end)?end:Date.now())-start):null;}
 };
}

export function completionKind(job){
 if(['running','cancelling','cancelled','blocked'].includes(job.status))return job.status;
 if(['failed','interrupted'].includes(job.status)&&!job.recovered)return 'failed';
 if(job.improvements?.status==='no_verified_improvements')return 'no_improvements';
 const outcome=job.completion?.onboarding||job.onboardingOutcome;
 if (job.regeneration?.previousModelRetained) return 'partial';
 if (['failed','blocked'].includes(outcome) && job.modelAvailable !== true) return outcome;
 if(job.modelAvailable===true&&outcome==='successful')return 'complete';
 if(job.modelAvailable===false&&(outcome==='documentation_only'||job.preparationStatus==='documentation_only'))return 'documentation_only';
 return job.modelAvailable===false||job.regeneration?.previousModelRetained||outcome&& !['complete','successful'].includes(outcome)||job.preparationStatus&&job.preparationStatus!=='ready'?'partial':'complete';
}

// Completion of a saved dossier is distinct from completion of a usable model.
export function onboardingOutcome({modelAvailable=false,stages=[],documentCount=0}={}){
 if(modelAvailable)return 'successful';
 if(stages.some(s=>s.status==='failed'||s.error))return 'failed';
 if(stages.some(s=>s.status==='blocked'))return 'blocked';
 return documentCount>0?'documentation_only':'blocked';
}
