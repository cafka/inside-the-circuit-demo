import {photoIdentityEvidence} from './photo-identity-evidence.mjs';
import {parseIdentity} from '../../src/identity/schema.mjs';

// Shared by browser and server. A research query is not a confirmed identity.
export function identityResearchName(identity){
 const parts=[...new Map([identity?.manufacturer,identity?.model||identity?.family,identity?.hardwareRevision].filter(Boolean).map(s=>[s.toLowerCase(),s])).values()];
 return parts.filter((s,i)=>!parts.some((other,j)=>j!==i&&other.toLowerCase().includes(s.toLowerCase()))).join(' ').trim();
}
export function canResearchPhoto(observation){
 const v=observation?.validation;
 if(v?.boardPresence!=='present'||!v?.valid)return false;
 const parsed=parseIdentity(JSON.stringify(v.identity));
 if(!parsed.valid||identityResearchName(parsed.identity).length<4)return false;
 const gate=photoIdentityEvidence(parsed.identity,v.identityEvidence,{boardPresence:v.boardPresence});
 return gate.researchable&&(parsed.identity.status==='partial'||gate.requiresDocumentation);
}
