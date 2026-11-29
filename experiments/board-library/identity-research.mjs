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
 return parsed.valid&&parsed.identity.status==='partial'&&identityResearchName(parsed.identity).length>=4;
}
