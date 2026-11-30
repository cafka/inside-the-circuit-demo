import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import path from 'node:path';
import {DIR,ROOT} from './catalog.mjs';
let buildSHA=process.env.ITC_BUILD_SHA||'unknown';if(buildSHA==='unknown')try{buildSHA=execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{}
const define={__ITC_BUILD_SHA__:JSON.stringify(buildSHA)};
await build({entryPoints:[path.join(DIR,'diagnostics-entry.mjs')],outfile:path.join(DIR,'public/diagnostics.js'),define,bundle:true,format:'esm',minify:true,target:['es2022']});
await build({entryPoints:[path.join(DIR,'app.mjs')],outfile:path.join(DIR,'public/app.js'),define,nodePaths:[path.join(ROOT,'experiments/cad-viewer/node_modules')],bundle:true,format:'esm',minify:true,legalComments:'linked',target:['es2022']});
await build({entryPoints:[path.join(ROOT,'src/local/worker.mjs')],outfile:path.join(DIR,'public/local-worker.js'),bundle:true,format:'esm',minify:true,target:['es2022']});
await build({entryPoints:[path.join(DIR,'release-check.mjs')],outfile:path.join(DIR,'public/release-check.js'),bundle:true,format:'esm',minify:true,legalComments:'linked',target:['es2022']});
await build({entryPoints:[path.join(DIR,'diagnostics-format-worker.mjs')],outfile:path.join(DIR,'public/diagnostics-format-worker.js'),bundle:true,format:'esm',minify:true,target:['es2022']});
console.log('Board library built; shared existing Three.js and Firebase dependencies.');
