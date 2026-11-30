import {t,localize,resources,normalizeStageStatus} from './i18n.mjs';
import {renderGroundedSources} from './grounding-ui.mjs';
const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
const readableDetail=value=>{
 const text=localize(value||'');
 if(!/^[a-z][a-z0-9_:-]*$/i.test(text))return text;
 const words=text.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_:-]+/g,' ').trim();
 return words.charAt(0).toUpperCase()+words.slice(1);
};
export const onboardingReason=reason=>resources['onboard.reason.'+reason]?t('onboard.reason.'+reason):resources['onboard.detail.'+reason]?t('onboard.detail.'+reason):readableDetail(reason);
export const onboardingStage=stage=>resources['onboard.stage.'+stage]?t('onboard.stage.'+stage):resources['stage.'+stage]?t('stage.'+stage):t('preparing');
export const onboardingStatus=status=>{const normalized=normalizeStageStatus(status);return resources['onboard.status.'+normalized]?t('onboard.status.'+normalized):resources[normalized]?t(normalized):t('onboard.status.unknown');};
export function renderOnboarding(record,target){
 if(record.enrichment){
  const details=node('details','');details.append(node('summary',t('enrichment.title')));
  const applied=record.enrichment.applied,geometry=record.automaticSurfaces?.presentationGeometry;
  details.append(node('p',t('enrichment.visual')),node('p',t('enrichment.details',{layers:applied?.surfaceLayers||0,drills:geometry?.status==='source_ecad_supplement'?geometry.drills:0})),node('p',t('enrichment.evidence')));
  if(record.automaticSurfaces?.sourceType==='step_graphics')details.append(node('p',t('enrichment.cadGraphics')));
  const url=record.automaticSurfaces?.sourceURL;if(url){const a=node('a',t('education.sources')+' ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';details.append(a);}
  target.append(details);
 }
 const onboarding=record.onboarding;if(!onboarding)return;
 if(record.attemptHistory?.length){const history=node('details','');history.append(node('summary',t('review.attemptHistory')));for(const a of record.attemptHistory){history.append(node('h4',a.preparedAt||a.version));for(const stage of a.stages)history.append(node('p',onboardingStage(stage.name)+' · '+onboardingReason(stage.reason)));}target.append(history);}
 if(record.reconstruction){
  const details=node('details','');details.id='generation-information';details.append(node('summary',t('generation.title')));
  const thickness=record.reconstruction.educationalThickness?.valueMm;
  const relief=[...new Set((record.reconstruction.objects||[]).map(o=>o.displayHeightMm).filter(v=>Number.isFinite(v)))].join('–');
  details.append(node('p',thickness&&relief?t('generation.illustrative',{thickness,relief}):t('reconstruction.warning')));
  const back=record.reconstruction.backsideAudit;
  if(back)details.append(node('p',t(back.status!=='applied'?'generation.backsidePending':back.selectionOrigin==='gemini_proposal'?'generation.backsideGemini':back.selectionOrigin==='verified_source_caption'?'generation.backsideSource':'generation.backsideReviewed')));
  target.append(details);
 }
 target.append(node('h3',t('onboard.summary')),node('p',t(record.reconstruction?'generation.photoModel':record.modelAvailable?'onboard.partialModel':'onboard.noModel')));
 if(record.automaticSurfaces)target.append(node('p',t('photoAuto.coverage',{bound:record.coverage.boundComponents,cards:record.coverage.educationalCards||0,texts:record.automaticSurfaces.details?.sourceTextLabels||0})),node('p',t('photoAuto.surfaceCaution')));
 const list=node('ul','');
 for(const s of onboarding.stages){const li=node('li',onboardingStage(s.name)+' · '+onboardingStatus(s.status)+' · '+(s.ms/1000).toFixed(2)+' s');li.append(node('p',onboardingReason(s.reason)));list.append(li);}
 target.append(list,node('h3',t('onboard.resources')));
 const files=node('ul','');
 for(const r of onboarding.resources.filter(r=>r.status==='downloaded')){const li=node('li',''),a=node('a',decodeURIComponent(new URL(r.url).pathname.split('/').at(-1))+' ↗');a.href=r.url;a.target='_blank';a.rel='noopener noreferrer';li.append(a,node('small',' · '+(r.license?.id||t('unknownLicense'))));files.append(li);}
 target.append(files);
 renderGroundedSources({...onboarding.discovery,documentarySearches:onboarding.documentarySearches},target);
 if(record.inferenceUsage){const u=record.inferenceUsage;
  target.append(node('p',t('usage.operation',{local:u.localCalls,cloud:u.cloudCalls,completed:u.completed,failed:u.failed,pending:u.pending,cost:Number.isFinite(u.estimatedCostUSD)?'US$ '+u.estimatedCostUSD.toFixed(5):t('usage.unavailable')})));
  const details=node('details','');details.append(node('summary',t('usage.details')));if(Number.isFinite(u.timeUntilModelAvailableMs))details.append(node('p',t('progress.modelAvailableTime',{seconds:(u.timeUntilModelAvailableMs/1000).toFixed(1)})));details.append(node('p',t('usage.times',{inference:(u.inferenceMs/1000).toFixed(2),total:Number.isFinite(u.totalOperationMs)?(u.totalOperationMs/1000).toFixed(2):t('usage.unavailable')})),node('p',u.models.join(' · ')));
  for(const call of u.calls)details.append(node('p',[onboardingStage(call.stage),t(call.source==='on_device'?'progress.nano':'progress.cloud'),call.model||t('usage.localModel'),onboardingStatus(call.status),Number.isFinite(call.inferenceMs)?(call.inferenceMs/1000).toFixed(2)+' s':t('usage.unavailable')].join(' · ')));
  target.append(details);
 }else target.append(node('p',(record.cloud?.requests||record.cloud?.requests===null)?t('reconstruction.cloud',{calls:record.cloud.requests,cost:record.cloud.costUSD?.toFixed(5)??t('usage.unavailable')}):t('onboard.noPaidServices')));
}
