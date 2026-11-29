import {t,locale,componentText,localizedFields} from './i18n.mjs';
import content from './board-education.json';
import {renderOnboarding} from './onboarding-ui.mjs';
import {componentAvailability} from './component-availability.mjs';
import {educationProfileMatches} from './education-profile.mjs';

// Presentation data only: no influence on identification, CAD import or bindings.
const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e;};
function profile(record){return content.boards.find(b=>educationProfileMatches(record,b));}
export function componentInfo(record,c){return componentAvailability(c,{profileCard:!!profile(record)?.componentCards?.[c.id],manual:record.review.components.some(m=>m.id===c.id)});}
export function componentHeading(record,c){return c.educationalSupplement?.translations?.[locale()]?.label||profile(record)?.componentHeadings?.[c.id]?.[locale()]||componentText(c).label;}
export function educationalCard(record,c){
 if(c.educationalSupplement&&!record.review.components.some(m=>m.id===c.id)){const s=c.educationalSupplement;return {...componentText(s),...localizedFields(s.translations),sources:s.sources};}
 const entry=profile(record)?.componentCards?.[c.id];
 if(c.educationPolicy&&!record.review.components.some(m=>m.id===c.id))return {...componentText(c),...localizedFields(c.translations),sources:c.sources};
 // Reviewed/manual overrides retain their own text and evidence.
 if(!entry||record.review.components.some(m=>m.id===c.id))return {...componentText(c),...localizedFields(c.translations),sources:c.sources};
 return {...localizedFields(entry),sources:entry.sources||c.sources};
}
export function componentEvidence(record,c){
 if(c.educationalSupplement&&!record.review.components.some(m=>m.id===c.id))return c.educationalSupplement.evidence?.[locale()]||c.educationalSupplement.evidence?.en||componentConfidence(c);
 const entry=profile(record)?.componentCards?.[c.id];
 if(entry&&!record.review.components.some(m=>m.id===c.id))return entry.evidence?.[locale()]||entry.evidence?.en||componentConfidence(c);
 return c.evidence?.[locale()]||c.evidence?.en||componentConfidence(c);
}
export function componentConfidence(c){
 return {identity:t(c.status==='documented'?'confidence.documented':'confidence.manual'),association:t(c.bindingEvidence?'confidence.binding':'confidence.bindingUnknown')};
}
export function renderBoardEducation(record,metrics){
 const target=document.querySelector('#board-education');target.removeAttribute('data-i18n');target.replaceChildren();
 target.append(node('h3',record.identity.model));target.firstChild.className='education-model';
 target.append(node('p',record.identity.manufacturer));
 const p=profile(record),text=p?.[locale()]||p?.en;
 if(text){
  target.append(node('p',text.description),node('h3',t('education.processor')),node('p',text.processor));
  for(const [key,values]of [['education.specs',text.features],['education.uses',text.applications]]){const list=node('ul','');for(const v of values)list.append(node('li',v));target.append(node('h3',t(key)),list);}
  target.append(node('h3',t('education.sources')));
  for(const source of p.sources){const a=node('a',(source.label[locale()]||source.label.en)+' ↗');a.href=source.url;a.target='_blank';a.rel='noopener noreferrer';target.append(a);}
 }else if(!record.onboarding)target.append(node('p',t('education.unknown')));
 renderOnboarding(record,target);
 if(record.conversion?.geometryComplete===false){const resolved=(record.cadAudit?.unresolvedMissingFaces??record.conversion?.unresolvedMissingFaces)===0;target.append(node('p',t(resolved?'cad.degenerateWarning':'onboard.incompleteGeometry',{count:record.conversion.missingFaces})));if(resolved)target.append(node('p',t('cad.degenerateDetails')));}
 target.append(node('p',t('selection.legend')));
 const caution=node('p',t('education.caution'));caution.className='accuracy-note';target.append(caution);
 if(metrics.hiddenOptionalNodes?.length)target.append(node('p',t('education.optional')));
}
