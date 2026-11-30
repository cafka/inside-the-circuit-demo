import {indexDocuments,selectDocumentContext} from './document-context.mjs';
// Deterministic fallback is always available. No Nano or Cloud call is needed.
export async function compactDocuments(documents,{evidence=[],characterBudget=12000}={}){
 if(!Array.isArray(documents))return {documents:[],attempts:[]};
 return {...selectDocumentContext(indexDocuments(documents),evidence,characterBudget),attempts:[],route:'local_document_processing_not_Nano'};
}
