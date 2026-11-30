// Photograph proposals and documentary support are distinct evidence levels.
const words=s=>String(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const region=r=>Array.isArray(r)&&r.length===4&&r.every(n=>Number.isFinite(n)&&n>=0&&n<=1000)&&r[0]<r[2]&&r[1]<r[3];
export function photoIdentityEvidence(identity,evidence,{boardPresence='present',documentary=null}={}){
 const result={policy:'photo-identity-evidence/2',allowed:false,researchable:false,requiresDocumentation:false,observedText:evidence?.observedText??null,box:evidence?.box??null,independentOCRVerification:false,probability:null,originalStatus:identity?.status,limitations:[...(identity?.limitations||[])]};
 if(boardPresence!=='present')return {...result,reason:'board_not_present'};
 if(!['identified','partial'].includes(identity?.status)||identity?.alternatives?.length)return {...result,reason:identity?.status==='ambiguous'?'competing_identity_candidates':'model_not_identified'};
 if((identity.limitations||[]).some(s=>/multiple models|(?:model|modelo|manufacturer|fabricante).{0,35}(?:uncertain|ambiguous|unclear|not confirmed|could be|may be|incierto|ambiguo)|(?:cannot distinguish|can't distinguish|could be|may be|no se puede distinguir).{0,50}(?:models?|modelos?|manufacturer|fabricante)/i.test(s)))return {...result,reason:'competing_identity_candidates'};
 const full=words(identity.model),manufacturer=words(identity.manufacturer),model=full.startsWith(manufacturer+' ')?full.slice(manufacturer.length+1):full;
 const printed=words(evidence?.observedText),hasModel=!!model&&(' '+printed+' ').includes(' '+model+' '),validMarking=evidence?.basis==='readable_model_marking'&&hasModel&&region(evidence.box);
 const printedTokens=printed.split(' '),knownWords=new Set(words([identity.manufacturer,identity.family,identity.model,identity.hardwareRevision].filter(Boolean).join(' ')).split(' '));
 const competingMarking=evidence?.basis==='readable_model_marking'&&region(evidence.box)&&!!printed&&!hasModel&&printedTokens.some(t=>!knownWords.has(t))&&(printedTokens.some(t=>knownWords.has(t))||printedTokens.length>=2);
 if(competingMarking||documentary?.contradictions?.length)return {...result,reason:'contradictory_identity_evidence',contradictions:documentary?.contradictions||['different_readable_model_marking']};
 const features=[...new Set((identity.visualEvidence||[]).map(words).filter(Boolean))];
 const visualProposal=!!identity.manufacturer&&!!model&&features.length>=2;
 const researchable=!!(identity.model||identity.family)&&features.length>0;
 const supported=documentary?.status==='supported'&&(visualProposal||validMarking);
 const allowed=supported||identity.status==='identified'&&(validMarking||visualProposal);
 return {...result,allowed,researchable,requiresDocumentation:!supported&&!validMarking,
  reason:supported?'visual_features_and_publisher_documents':validMarking?'model_text_proposed_with_image_region':visualProposal?'visual_model_proposal_documentation_required':'visual_candidate_needs_documentation',
  assurance:supported?'documented_visual_candidate':validMarking?'model_reported_marking':'unconfirmed_visual_candidate',
  meaning:'Visual observations and printed text are model proposals. Documentary corroboration supports the model, not an unseen physical revision.'};
}
export function photoNeedsDocumentResearch(photo){
 if(!photo)return false;
 if(photo.identity?.status==='partial')return true;
 const v=photo.observation?.validation;
 return photo.identityGate?.requiresDocumentation===true||photoIdentityEvidence(photo.identity,v?.identityEvidence,{boardPresence:v?.boardPresence}).requiresDocumentation;
}
