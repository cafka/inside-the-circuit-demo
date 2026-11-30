import {chromium} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import {ROOT} from './catalog.mjs';
import {prepareBaseline} from './prepare-finish-baseline.mjs';
const base='8cabbec78f41600c6347a187a1664b8de20a36e7',out=path.join(ROOT,'.local/photo-onboarding/review');fs.mkdirSync(out,{recursive:true});await prepareBaseline({base,output:path.join(out,'before-app.js')});
const browser=await chromium.launch({channel:'chrome',headless:true}),report={checks:[],pixelComparisons:[],errors:[]};
try{
 for(const mode of ['before','after']){
  const page=await browser.newPage({viewport:{width:1366,height:768},locale:'es-UY'});page.on('pageerror',e=>report.errors.push(e.message));
  if(mode==='before'){await page.route('**/app.js',r=>r.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(out,'before-app.js'))}));for(const f of ['index.html','experience.css'])await page.route(f==='index.html'?'http://127.0.0.1:4186/?view=explorer':'**/'+f,r=>r.fulfill({contentType:f.endsWith('.html')?'text/html':'text/css',body:execFileSync('git',['show',base+':experiments/board-library/'+f],{cwd:ROOT,maxBuffer:2e6})}));}
  await page.goto('http://127.0.0.1:4186/?view=explorer');
  for(const [id,c]of [['raspberry-pi-5','bcm2712'],['arduino-nano-esp32','j1'],['discovered-303d5ef190ffa846',null]]){
   await page.locator('#catalog-toggle').click();await page.locator(`[data-board-id="${id}"]`).click();await page.waitForFunction(id=>boardLibraryDiagnostic.state().ready&&boardLibraryDiagnostic.state().id===id,id);await page.locator('#top-view').click();await page.waitForTimeout(400);await page.locator('#viewer').screenshot({path:path.join(out,mode+'-'+id+'.png')});
   if(c){const xy=await page.evaluate(c=>boardLibraryDiagnostic.componentScreen(c),c);await page.mouse.click(xy.x,xy.y);assert.equal(await page.evaluate(()=>boardLibraryDiagnostic.state().selection),c);assert.ok((await page.locator('#component-example').innerText()).length>25);report.checks.push(mode+' '+id+' actual selection and educational card');await page.locator('#close-card').click();}
  }
  await page.close();
 }
 for(const id of ['raspberry-pi-5','arduino-nano-esp32']){
  const a=await sharp(path.join(out,'before-'+id+'.png')).raw().toBuffer(),b=await sharp(path.join(out,'after-'+id+'.png')).raw().toBuffer();let changed=0,max=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i]){changed++;max=Math.max(max,Math.abs(a[i]-b[i]));}report.pixelComparisons.push({id,changedChannels:changed,maxChannelDelta:max,totalChannels:a.length});
 }
 const page=await browser.newPage({viewport:{width:1366,height:768},locale:'es-UY'});await page.goto('http://127.0.0.1:4188/?view=explorer');await page.locator('#catalog-toggle').click();await page.locator('[data-board-id="discovered-303d5ef190ffa846"]').click();await page.waitForFunction(()=>boardLibraryDiagnostic.state().ready);await page.locator('#top-view').click();await page.waitForTimeout(400);await page.locator('#viewer').screenshot({path:path.join(out,'coral-after-same-view.png')});
 await page.evaluate(()=>boardLibraryDiagnostic.measureFrames(1400));await page.mouse.move(950,500);await page.mouse.down();for(let i=0;i<30;i++){await page.mouse.move(950+i,500+i);await page.waitForTimeout(35);}await page.mouse.up();await page.waitForTimeout(250);const frames=await page.evaluate(()=>boardLibraryDiagnostic.frames());report.coralfps=frames.length>1?(frames.length-1)*1000/(frames.at(-1).at-frames[0].at):null;
 // Orbit through the underside with the real control, without changing model coordinates.
 await page.locator('#top-view').click();await page.mouse.move(950,550);await page.mouse.down();await page.mouse.move(950,150,{steps:60});await page.mouse.up();await page.waitForTimeout(500);await page.screenshot({path:path.join(out,'coral-underside.png')});
 await page.close();report.passed=report.errors.length===0;
}finally{await browser.close();fs.writeFileSync(path.join(out,'review.json'),JSON.stringify(report,null,2));}
console.log(JSON.stringify(report));
