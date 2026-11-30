import {build} from 'esbuild';
import {chromium} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
const root=process.cwd(),dir=path.join(root,'experiments/board-library'),out=path.join(root,'.local/landing-v7');
const control=await build({entryPoints:[path.join(dir,'app.mjs')],nodePaths:[path.join(root,'experiments/cad-viewer/node_modules')],bundle:true,format:'esm',minify:true,target:['es2022'],write:false,plugins:[{name:'trace-control',setup(b){b.onLoad({filter:/pad-traces\.mjs$/},()=>({contents:'export function createPadTraces(){return null;}',loader:'js'}));}}]});
const browser=await chromium.launch({channel:'chrome',headless:true});
for(const mode of ['off','on']){const page=await browser.newPage({viewport:{width:1366,height:768},locale:'es-UY'});if(mode==='off')await page.route('**/app.js',r=>r.fulfill({contentType:'text/javascript',body:control.outputFiles[0].text}));await page.goto('http://127.0.0.1:4186/?view=explorer');await page.locator('#catalog-toggle').click();await page.locator('[data-board-id="raspberry-pi-5"]').click();await page.waitForFunction(()=>boardLibraryDiagnostic.state().ready);await page.locator('#top-view').click();await page.waitForTimeout(500);for(let i=0;i<3;i++){await page.locator('#zoom-in').click();await page.waitForTimeout(120);}await page.waitForTimeout(500);await page.screenshot({path:path.join(out,'trace-closeup-'+mode+'.png')});await page.close();}
await browser.close();const a=await sharp(path.join(out,'trace-closeup-off.png')).removeAlpha().raw().toBuffer(),b=await sharp(path.join(out,'trace-closeup-on.png')).removeAlpha().raw().toBuffer();let changed=0;for(let i=0;i<a.length;i+=3)if(Math.max(...[0,1,2].map(k=>Math.abs(a[i+k]-b[i+k])))>3)changed++;
fs.writeFileSync('experiments/board-library/results/landing-v7/trace-pixel-control.json',JSON.stringify({scope:'Same current code, model, light, camera and zoom; control build returns null only in createPadTraces. No shader or material changes.',changedPixels:changed,passed:changed>0},null,2)+'\n');console.log({changedPixels:changed});
