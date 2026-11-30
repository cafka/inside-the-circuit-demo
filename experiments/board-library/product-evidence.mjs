// A publisher can document many incompatible boards. Its authority alone does
// not make every linked photograph or page evidence of the requested product.
export function productPage(page,selectedURL){
 return page.productScope?.status==='supported'||(!page.productScope&&page.url===selectedURL);
}
export function productResource(resource,pages,selectedURL){
 if(resource.correspondence?.productScope?.status==='supported'||resource.parentProductScope?.status==='supported')return true;
 const parents=[resource.parent,resource.publisherDocumentURL].filter(Boolean);
 return pages.some(p=>productPage(p,selectedURL)&&[p.url,p.requestedUrl,p.canonicalURL].filter(Boolean).some(u=>parents.includes(u)));
}
